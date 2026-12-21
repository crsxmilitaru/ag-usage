import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { HISTORY_STORAGE_DIR_NAME, HISTORY_STORAGE_FILE_NAME, HISTORY_WATCH_DEBOUNCE_MS } from './constants';
import { canMergeNegativeDeltaEntry, mergeNegativeDeltaEntry, QuotaHistoryEntry } from './history';
import { DailyUsageEntry } from './types';
import { delay, getGeminiDir, isMissingPathError } from './utils';

const RENAME_RETRY_COUNT = 3;
const RENAME_RETRY_DELAY_MS = 50;

function isTransientRenameError(error: unknown): boolean {
	if (!error || typeof error !== 'object' || !('code' in error)) {
		return false;
	}
	const code = (error as NodeJS.ErrnoException).code;
	return code === 'EPERM' || code === 'EACCES';
}

async function renameWithRetry(sourcePath: string, targetPath: string): Promise<void> {
	for (let attempt = 0; ; attempt++) {
		try {
			await fs.promises.rename(sourcePath, targetPath);
			return;
		} catch (error) {
			if (!isTransientRenameError(error) || attempt >= RENAME_RETRY_COUNT - 1) {
				throw error;
			}
			await delay(RENAME_RETRY_DELAY_MS * (attempt + 1));
		}
	}
}

type StorageLogger = (message: string, error?: unknown) => void;

export interface StoredHistoryData {
	entries: QuotaHistoryEntry[];
	dailyUsage: DailyUsageEntry[];
}

export interface HistorySaveResult {
	data: StoredHistoryData;
	serialized: string;
}

export type HistorySaveMode = 'merge' | 'replace';

function getEntryKey(entry: QuotaHistoryEntry): string {
	return `${entry.category}:${entry.window ?? ''}:${entry.timestamp}`;
}

function getDailyUsageKey(entry: DailyUsageEntry): string {
	return `${entry.date}:${entry.category}`;
}

function parseStoredHistory(raw: string): StoredHistoryData {
	const parsed = JSON.parse(raw) as Partial<StoredHistoryData> | null;
	if (!parsed || typeof parsed !== 'object') {
		return { entries: [], dailyUsage: [] };
	}
	return {
		entries: Array.isArray(parsed.entries) ? parsed.entries : [],
		dailyUsage: Array.isArray(parsed.dailyUsage) ? parsed.dailyUsage : []
	};
}

function mergeHistoryData(existing: StoredHistoryData, incoming: StoredHistoryData): StoredHistoryData {
	const entriesByKey = new Map<string, QuotaHistoryEntry>();
	for (const entry of existing.entries) {
		entriesByKey.set(getEntryKey(entry), entry);
	}
	for (const entry of incoming.entries) {
		entriesByKey.set(getEntryKey(entry), { ...entry });
	}
	const sortedEntries = Array.from(entriesByKey.values()).sort((a, b) => a.timestamp - b.timestamp);
	const entries: QuotaHistoryEntry[] = [];
	const lastBySeries = new Map<string, QuotaHistoryEntry>();
	for (const entry of sortedEntries) {
		const seriesKey = `${entry.category}:${entry.window ?? ''}`;
		const prev = lastBySeries.get(seriesKey);
		if (canMergeNegativeDeltaEntry(prev, entry.delta, entry.timestamp, entry.isInitial)) {
			mergeNegativeDeltaEntry(prev, entry.currentQuota, entry.timestamp, entry.resetTime);
			continue;
		}
		entries.push(entry);
		lastBySeries.set(seriesKey, entry);
	}

	const dailyByKey = new Map<string, DailyUsageEntry>();
	for (const entry of existing.dailyUsage) {
		dailyByKey.set(getDailyUsageKey(entry), entry);
	}
	for (const entry of incoming.dailyUsage) {
		const key = getDailyUsageKey(entry);
		const prev = dailyByKey.get(key);
		if (prev) {
			dailyByKey.set(key, {
				date: entry.date,
				category: entry.category,
				consumed: Math.max(prev.consumed, entry.consumed)
			});
		} else {
			dailyByKey.set(key, { ...entry });
		}
	}
	const dailyUsage = Array.from(dailyByKey.values()).sort((a, b) => a.date.localeCompare(b.date));

	return { entries, dailyUsage };
}

export class HistoryStorage implements vscode.Disposable {
	private readonly dirPath: string;
	private readonly filePath: string;
	private watcher?: fs.FSWatcher;
	private debounceTimer?: ReturnType<typeof setTimeout>;
	private saveQueue: Promise<void> = Promise.resolve();
	private lastSerialized = '';
	private disposed = false;

	constructor(private readonly log: StorageLogger) {
		this.dirPath = path.join(getGeminiDir(), HISTORY_STORAGE_DIR_NAME);
		this.filePath = path.join(this.dirPath, HISTORY_STORAGE_FILE_NAME);
	}

	loadSync(): StoredHistoryData {
		try {
			const raw = fs.readFileSync(this.filePath, 'utf-8');
			this.lastSerialized = raw;
			return parseStoredHistory(raw);
		} catch (error) {
			if (!isMissingPathError(error)) {
				this.log('Failed to read shared quota history file', error);
			}
			return { entries: [], dailyUsage: [] };
		}
	}

	async save(
		entries: QuotaHistoryEntry[],
		dailyUsage: DailyUsageEntry[],
		mode: HistorySaveMode = 'merge'
	): Promise<HistorySaveResult> {
		let result: StoredHistoryData = { entries, dailyUsage };
		let serialized = '';
		const run = async (): Promise<void> => {
			if (this.disposed) {
				return;
			}
			const incoming: StoredHistoryData = { entries, dailyUsage };
			result = mode === 'merge'
				? mergeHistoryData(await this.readAsync(), incoming)
				: incoming;

			serialized = JSON.stringify(result);
			if (serialized === this.lastSerialized) {
				return;
			}

			await fs.promises.mkdir(this.dirPath, { recursive: true });
			const tempPath = path.join(
				this.dirPath,
				`${HISTORY_STORAGE_FILE_NAME}.${process.pid}.${Date.now()}.tmp`
			);
			try {
				await fs.promises.writeFile(tempPath, serialized, 'utf-8');
				await renameWithRetry(tempPath, this.filePath);
				this.lastSerialized = serialized;
			} catch (error) {
				try {
					await fs.promises.unlink(tempPath);
				} catch (cleanupError) {
					if (!isMissingPathError(cleanupError)) {
						this.log('Failed to clean up temporary history file', cleanupError);
					}
				}
				throw error;
			}
		};

		const chained = this.saveQueue.then(run, run);
		this.saveQueue = chained.then(
			() => undefined,
			() => undefined
		);
		await chained;
		return { data: result, serialized };
	}

	watch(onExternalChange: (data: StoredHistoryData) => void): void {
		if (this.disposed || this.watcher) {
			return;
		}
		try {
			fs.mkdirSync(this.dirPath, { recursive: true });
			this.watcher = fs.watch(this.dirPath, { persistent: false }, (_eventType, filename) => {
				if (this.disposed) {
					return;
				}
				const name = typeof filename === 'string' ? filename : filename ? String(filename) : null;
				if (name !== null && name !== HISTORY_STORAGE_FILE_NAME) {
					return;
				}
				if (this.debounceTimer) {
					clearTimeout(this.debounceTimer);
				}
				this.debounceTimer = setTimeout(() => {
					this.debounceTimer = undefined;
					void this.handleExternalChange(onExternalChange);
				}, HISTORY_WATCH_DEBOUNCE_MS);
			});
			this.watcher.on('error', error => {
				this.log('Shared history watcher error', error);
				this.closeWatcher();
			});
		} catch (error) {
			this.log('Failed to watch shared quota history directory', error);
		}
	}

	dispose(): void {
		this.disposed = true;
		if (this.debounceTimer) {
			clearTimeout(this.debounceTimer);
			this.debounceTimer = undefined;
		}
		this.closeWatcher();
	}

	private async readAsync(): Promise<StoredHistoryData> {
		try {
			const raw = await fs.promises.readFile(this.filePath, 'utf-8');
			return parseStoredHistory(raw);
		} catch (error) {
			if (!isMissingPathError(error)) {
				this.log('Failed to read shared quota history file', error);
			}
			return { entries: [], dailyUsage: [] };
		}
	}

	private async handleExternalChange(onExternalChange: (data: StoredHistoryData) => void): Promise<void> {
		if (this.disposed) {
			return;
		}
		try {
			const raw = await fs.promises.readFile(this.filePath, 'utf-8');
			if (raw === this.lastSerialized) {
				return;
			}
			this.lastSerialized = raw;
			onExternalChange(parseStoredHistory(raw));
		} catch (error) {
			if (!isMissingPathError(error)) {
				this.log('Failed to reload shared quota history file', error);
			}
		}
	}

	private closeWatcher(): void {
		if (!this.watcher) {
			return;
		}
		const watcher = this.watcher;
		this.watcher = undefined;
		try {
			watcher.close();
		} catch (error) {
			this.log('Failed to close shared history watcher', error);
		}
	}
}
