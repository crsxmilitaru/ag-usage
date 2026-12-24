import * as fs from 'fs';
import * as path from 'path';
import type { DatabaseSync } from 'node:sqlite';
import { parentPort } from 'node:worker_threads';
import { MODEL_USAGE_CONVERSATION_DIRS } from './constants';
import type { ScanMessage } from './modelusage';
import { ModelUsageEntry, ModelUsageSummary, TokenUsage, UsageCount, UsageDay, UsageHour, UsagePeriod } from './types';
import { Generation, indexStepDates, readGeneration, readProjectPath, StepTime } from './usageMetadata';
import { getGeminiDir, isMissingPathError, totalTokenCount } from './utils';

type ScanLogger = (message: string, error?: unknown) => void;

interface Bucket extends UsageCount {
	day: number;
	hour: number;
	identity: Generation['identity'];
}

interface FileCacheEntry {
	project?: string;
	mtimeMs: number;
	size: number;
	walMtimeMs: number;
	walSize: number;
	usages: Bucket[];
}

const fileCache = new Map<string, FileCacheEntry>();
let previousChats: FileCacheEntry[] = [];
let previousDay: number | undefined;
let cachedDatabaseSync: typeof DatabaseSync | undefined;

function isSqliteUnavailableError(error: unknown): boolean {
	if (!error || typeof error !== 'object' || !('code' in error)) {
		return false;
	}
	const code = error.code;
	return code === 'ERR_UNKNOWN_BUILTIN_MODULE' || code === 'MODULE_NOT_FOUND' || code === 'ERR_MODULE_NOT_FOUND';
}
async function getWalStats(filePath: string, walFiles: ReadonlySet<string>): Promise<{ mtimeMs: number; size: number }> {
	const walPath = `${filePath}-wal`;
	if (!walFiles.has(walPath)) {
		return { mtimeMs: 0, size: 0 };
	}
	try {
		const walStats = await fs.promises.stat(walPath);
		return { mtimeMs: walStats.mtimeMs, size: walStats.size };
	} catch (error) {
		if (!isMissingPathError(error)) { throw error; }
		return { mtimeMs: 0, size: 0 };
	}
}

function readProject(db: DatabaseSync, log: ScanLogger): string | undefined {
	try {
		const rows = db.prepare('SELECT data FROM trajectory_metadata_blob LIMIT 2').all();
		if (rows.length !== 1 || !(rows[0].data instanceof Uint8Array)) { return undefined; }
		return readProjectPath(rows[0].data);
	} catch (error) {
		log('Could not read conversation workspace', error);
		return undefined;
	}
}

function readGenerations(db: DatabaseSync, log: ScanLogger): Bucket[] {
	let dates = new Map<string, StepTime>();
	try {
		dates = indexStepDates(db.prepare('SELECT metadata AS data FROM steps WHERE metadata IS NOT NULL').iterate());
	} catch (error) {
		log('Could not read generation dates', error);
	}
	const usages: Bucket[] = [];
	const days = new Map<number, Map<string, Bucket>>();
	for (const { data } of db.prepare('SELECT data FROM gen_metadata WHERE data IS NOT NULL').iterate()) {
		if (!(data instanceof Uint8Array)) { continue; }
		const generation = readGeneration(data, dates);
		if (!generation) { continue; }
		const { day = 0, hour = -1, identity, tokens } = generation;
		let models = days.get(day);
		if (!models) {
			models = new Map();
			days.set(day, models);
		}
		const key = `${hour}:${identity?.label ?? ''}`;
		let bucket = models.get(key);
		if (!bucket) {
			bucket = { day, hour, identity, count: 0 };
			models.set(key, bucket);
			usages.push(bucket);
		}
		addUsage(bucket, 1, tokens);
	}
	return usages;
}

async function readFileUsages(
	filePath: string,
	walFiles: ReadonlySet<string>,
	log: ScanLogger,
	Database: typeof DatabaseSync
): Promise<FileCacheEntry> {
	const [stats, walStats] = await Promise.all([
		fs.promises.stat(filePath),
		getWalStats(filePath, walFiles)
	]);
	const cached = fileCache.get(filePath);
	if (
		cached &&
		cached.mtimeMs === stats.mtimeMs &&
		cached.size === stats.size &&
		cached.walMtimeMs === walStats.mtimeMs &&
		cached.walSize === walStats.size
	) {
		return cached;
	}

	const db = new Database(filePath, { readOnly: true });
	try {
		let complete = true;
		const reportReadFailure: ScanLogger = (message, error) => {
			complete = false;
			log(message, error);
		};
		const result = {
			mtimeMs: stats.mtimeMs,
			size: stats.size,
			walMtimeMs: walStats.mtimeMs,
			walSize: walStats.size,
			usages: readGenerations(db, reportReadFailure),
			project: readProject(db, reportReadFailure)
		};
		if (complete) { fileCache.set(filePath, result); }
		return result;
	} finally {
		db.close();
	}
}

async function listConversationFiles(log: ScanLogger): Promise<{ files: string[]; walFiles: Set<string> }> {
	const conversationsRoot = getGeminiDir();
	const dirEntries = await Promise.all(MODEL_USAGE_CONVERSATION_DIRS.map(async dirName => {
		const dir = path.join(conversationsRoot, dirName, 'conversations');
		try {
			return { dir, entries: await fs.promises.readdir(dir, { withFileTypes: true }) };
		} catch (error) {
			if (!isMissingPathError(error)) {
				log(`Failed to list conversation directory: ${dir}`, error);
			}
			return { dir, entries: [] as fs.Dirent[] };
		}
	}));
	const files: string[] = [];
	const walFiles = new Set<string>();
	for (const { dir, entries } of dirEntries) {
		for (const entry of entries) {
			if (entry.isFile() && entry.name.endsWith('.db')) {
				files.push(path.join(dir, entry.name));
			} else if (entry.name.endsWith('.db-wal')) {
				walFiles.add(path.join(dir, entry.name));
			}
		}
	}
	return { files, walFiles };
}

function addUsage(entry: UsageCount, count: number, tokens?: TokenUsage): void {
	entry.count += count;
	if (!tokens) { return; }
	const totals = entry.tokens ??= { input: 0, output: 0, cached: 0, thinking: 0 };
	totals.input += tokens.input;
	totals.output += tokens.output;
	totals.cached += tokens.cached;
	totals.thinking += tokens.thinking;
}

class Period {
	private readonly models = new Map<string, ModelUsageEntry>();
	private readonly projects = new Map<string, UsageCount>();
	private readonly days = new Map<number, UsageDay>();
	private readonly hours: UsageHour[] = Array.from({ length: 24 }, () => ({ tokens: 0, generations: 0 }));
	private hasHourData = false;
	private lastChat?: FileCacheEntry;
	private conversationCount = 0;
	private readonly totals: UsageCount = { count: 0 };

	add(chat: FileCacheEntry, { day, hour, identity, tokens, count }: Bucket): void {
		if (this.lastChat !== chat) {
			this.lastChat = chat;
			this.conversationCount++;
		}
		const tokenTotal = totalTokenCount(tokens);
		addUsage(this.totals, count, tokens);
		if (hour >= 0 && hour < 24) {
			this.hasHourData = true;
			this.hours[hour].tokens += tokenTotal;
			this.hours[hour].generations += count;
		}
		if (day > 0) {
			let entry = this.days.get(day);
			if (!entry) {
				entry = { day, tokens: 0, generations: 0 };
				this.days.set(day, entry);
			}
			entry.tokens += tokenTotal;
			entry.generations += count;
		}
		if (chat.project) {
			let project = this.projects.get(chat.project);
			if (!project) {
				project = { count: 0 };
				this.projects.set(chat.project, project);
			}
			addUsage(project, count, tokens);
		}
		if (identity) {
			let model = this.models.get(identity.label);
			if (!model) {
				model = { ...identity, count: 0 };
				this.models.set(identity.label, model);
			}
			addUsage(model, count, tokens);
		}
	}

	result(): UsagePeriod {
		return {
			entries: [...this.models.values()],
			projects: [...this.projects].map(([folder, usage]) => ({ name: path.basename(folder) || folder, path: folder, ...usage })),
			days: [...this.days.values()].sort((a, b) => a.day - b.day),
			...(this.hasHourData ? { hours: this.hours } : {}),
			tokenBreakdown: this.totals.tokens,
			totalTokens: totalTokenCount(this.totals.tokens),
			totalGenerations: this.totals.count,
			conversationCount: this.conversationCount
		};
	}
}

function summarize(chats: FileCacheEntry[], today: number): ModelUsageSummary['ranges'] {
	const daysAgo = (days: number) => {
		const date = new Date(today);
		date.setDate(date.getDate() - days);
		return date.setHours(0, 0, 0, 0);
	};
	const weekStart = daysAgo(6);
	const monthStart = daysAgo(29);
	const all = new Period();
	const month = new Period();
	const week = new Period();
	const day = new Period();
	for (const chat of chats) {
		for (const bucket of chat.usages) {
			all.add(chat, bucket);
			if (!bucket.day || bucket.day < monthStart || bucket.day > today) { continue; }
			month.add(chat, bucket);
			if (bucket.day < weekStart) { continue; }
			week.add(chat, bucket);
			if (bucket.day === today) { day.add(chat, bucket); }
		}
	}
	return { all: all.result(), today: day.result(), '7d': week.result(), '30d': month.result() };
}

async function scan(log: ScanLogger): Promise<ScanMessage> {
	let DatabaseSyncConstructor = cachedDatabaseSync;
	if (!DatabaseSyncConstructor) {
		try {
			({ DatabaseSync: DatabaseSyncConstructor } = await import('node:sqlite'));
			cachedDatabaseSync = DatabaseSyncConstructor;
		} catch (error) {
			if (isSqliteUnavailableError(error)) {
				return { type: 'unavailable', error };
			}
			throw error;
		}
	}
	const Database = DatabaseSyncConstructor;
	const { files, walFiles } = await listConversationFiles(log);
	const results: Array<FileCacheEntry | undefined> = new Array(files.length);
	let next = 0;
	async function readNext(): Promise<void> {
		while (next < files.length) {
			const index = next++;
			const file = files[index];
			try {
				results[index] = await readFileUsages(file, walFiles, log, Database);
			} catch (error) {
				log(`Failed to scan conversation file: ${path.basename(file)}`, error);
			}
		}
	}
	await Promise.all(Array.from({ length: Math.min(8, files.length) }, readNext));
	const seen = new Set(files);
	for (const file of fileCache.keys()) {
		if (!seen.has(file)) { fileCache.delete(file); }
	}
	const chats = results.filter((chat): chat is FileCacheEntry => !!chat);
	const scannedAt = Date.now();
	const today = new Date(scannedAt).setHours(0, 0, 0, 0);
	if (previousDay === today && chats.length === previousChats.length &&
		chats.every((chat, index) => chat === previousChats[index])) {
		return { type: 'unchanged', scannedAt };
	}
	const ranges = summarize(chats, today);
	previousDay = today;
	previousChats = chats;
	return { type: 'result', summary: { scannedAt, ranges } };
}

function send(message: ScanMessage): void {
	parentPort?.postMessage(message);
}

parentPort?.on('message', async () => {
	try {
		send(await scan((message, error) => send({ type: 'log', message, error })));
	} catch (error) {
		send({ type: 'error', error });
	}
});
