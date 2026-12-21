import * as vscode from 'vscode';
import { CONFIG_NAMESPACE, HEATMAP_MAX_DAYS, HISTORY_JITTER_TOLERANCE, HISTORY_MERGE_WINDOW_MS, MS_PER_MINUTE } from './constants';
import { formatLocalDate, formatQuotaPercent, getQuotaBucket } from './formatter';
import { DailyUsageEntry, HistoryLimitWindow, QuotaGroup } from './types';
import { normalizeMaxHistoryItems } from './utils';

export interface QuotaHistoryEntry {
	category: string;
	window?: HistoryLimitWindow;
	previousQuota: number;
	currentQuota: number;
	delta: number;
	timestamp: number;
	resetTime: number | null;
	isInitial?: boolean;
}

export function canMergeNegativeDeltaEntry(
	prev: QuotaHistoryEntry | undefined,
	delta: number,
	timestamp: number,
	isInitial?: boolean
): prev is QuotaHistoryEntry {
	return Boolean(
		prev &&
		!prev.isInitial &&
		!isInitial &&
		prev.delta < 0 &&
		delta < 0 &&
		(timestamp - prev.timestamp) < HISTORY_MERGE_WINDOW_MS
	);
}

export function mergeNegativeDeltaEntry(
	prev: QuotaHistoryEntry,
	currentQuota: number,
	timestamp: number,
	resetTime: number | null
): void {
	prev.currentQuota = currentQuota;
	prev.delta = Math.round((currentQuota - prev.previousQuota) * 100) / 100;
	prev.timestamp = timestamp;
	prev.resetTime = resetTime;
}

function getTrackingKey(category: string, window?: HistoryLimitWindow): string {
	return window ? `${category}:${window}` : category;
}

function isSameResetCycle(previousResetTime: number | null | undefined, currentResetTime: number | null): boolean {
	if (previousResetTime == null || currentResetTime == null) {
		return previousResetTime == null && currentResetTime == null;
	}
	return Math.abs(currentResetTime - previousResetTime) <= MS_PER_MINUTE;
}

function isQuotaJitterIncrease(
	delta: number,
	currentQuota: number,
	previousResetTime: number | null | undefined,
	currentResetTime: number | null
): boolean {
	return (
		delta > 0 &&
		delta <= HISTORY_JITTER_TOLERANCE &&
		currentQuota < 1 &&
		isSameResetCycle(previousResetTime, currentResetTime)
	);
}

export class QuotaHistory {
	private entries: QuotaHistoryEntry[] = [];
	private previousQuotas: Record<string, number> = {};
	private dailyUsage: DailyUsageEntry[] = [];
	private version = 0;

	constructor(initialEntries: QuotaHistoryEntry[] = [], initialDailyUsage: DailyUsageEntry[] = []) {
		this.replaceData(initialEntries, initialDailyUsage);
	}

	getVersion(): number {
		return this.version;
	}

	replaceData(entries: QuotaHistoryEntry[], dailyUsage: DailyUsageEntry[]): void {
		this.entries = Array.isArray(entries) ? entries.map(entry => ({ ...entry })) : [];
		this.dailyUsage = Array.isArray(dailyUsage) ? dailyUsage.map(entry => ({ ...entry })) : [];
		this.previousQuotas = {};

		const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
		const enableHistoryTracking = config.get<boolean>('enableHistoryTracking', true);
		this.prune(config, enableHistoryTracking);
		this.pruneDailyUsage(enableHistoryTracking);
		this.version++;

		const entriesByKey: Record<string, QuotaHistoryEntry> = {};
		for (const entry of this.entries) {
			const key = getTrackingKey(entry.category, entry.window);
			if (!entriesByKey[key] || entry.timestamp > entriesByKey[key].timestamp) {
				entriesByKey[key] = entry;
			}
		}

		for (const [key, entry] of Object.entries(entriesByKey)) {
			this.previousQuotas[key] = entry.currentQuota;
		}
	}

	getEntries(): ReadonlyArray<QuotaHistoryEntry> {
		return this.entries;
	}

	getRawEntries(): QuotaHistoryEntry[] {
		return this.entries.map(entry => ({ ...entry }));
	}

	getDailyUsage(): ReadonlyArray<DailyUsageEntry> {
		return this.dailyUsage;
	}

	getRawDailyUsage(): DailyUsageEntry[] {
		return this.dailyUsage.map(entry => ({ ...entry }));
	}

	clear(): void {
		if (this.entries.length === 0 && this.dailyUsage.length === 0 && Object.keys(this.previousQuotas).length === 0) {
			return;
		}
		this.entries = [];
		this.previousQuotas = {};
		this.dailyUsage = [];
		this.version++;
	}

	clearCategory(category: string): void {
		const prevEntries = this.entries.length;
		const prevDaily = this.dailyUsage.length;
		this.entries = this.entries.filter(e => e.category !== category);
		this.dailyUsage = this.dailyUsage.filter(e => e.category !== category);
		delete this.previousQuotas[getTrackingKey(category)];
		delete this.previousQuotas[getTrackingKey(category, '5h')];
		delete this.previousQuotas[getTrackingKey(category, 'weekly')];
		if (this.entries.length !== prevEntries || this.dailyUsage.length !== prevDaily) {
			this.version++;
		}
	}

	public prune(
		config: vscode.WorkspaceConfiguration = vscode.workspace.getConfiguration(CONFIG_NAMESPACE),
		enableHistoryTracking: boolean = config.get<boolean>('enableHistoryTracking', true)
	): void {
		const maxHistoryItems = normalizeMaxHistoryItems(config.get<number>('maxHistoryItems'));

		if (!enableHistoryTracking) {
			if (this.entries.length > 0 || Object.keys(this.previousQuotas).length > 0) {
				this.entries = [];
				this.previousQuotas = {};
				this.version++;
			}
			return;
		}

		const counts: Record<string, number> = {};
		const filteredEntries: QuotaHistoryEntry[] = [];

		for (let i = this.entries.length - 1; i >= 0; i--) {
			const entry = this.entries[i];
			const key = getTrackingKey(entry.category, entry.window);
			const nextCount = (counts[key] || 0) + 1;
			counts[key] = nextCount;
			if (nextCount <= maxHistoryItems) {
				filteredEntries.push(entry);
			}
		}

		filteredEntries.reverse();
		if (filteredEntries.length !== this.entries.length) {
			this.version++;
		}
		this.entries = filteredEntries;
	}

	private findLastEntry(category: string, window?: HistoryLimitWindow): QuotaHistoryEntry | undefined {
		for (let i = this.entries.length - 1; i >= 0; i--) {
			if (this.entries[i].category === category && this.entries[i].window === window) {
				return this.entries[i];
			}
		}
		return undefined;
	}

	recordSnapshot(groups: Record<string, QuotaGroup>): boolean {
		const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
		const enableHistoryTracking = config.get<boolean>('enableHistoryTracking', true);
		if (!enableHistoryTracking) {
			return false;
		}

		const newEntries: QuotaHistoryEntry[] = [];
		const now = Date.now();
		const today = formatLocalDate(new Date(now));
		let changed = false;

		const recordQuotaChange = (
			category: string,
			quota: number,
			resetTime: number | null,
			options: { window?: HistoryLimitWindow; trackDailyUsage: boolean }
		): void => {
			const { window, trackDailyUsage } = options;
			const key = getTrackingKey(category, window);
			const normalizedQuota = formatQuotaPercent(quota) / 100;
			const previous = this.previousQuotas[key];
			const normalizedPrevious = previous !== undefined ? formatQuotaPercent(previous) / 100 : undefined;

			if (normalizedPrevious === normalizedQuota) {
				return;
			}

			const isInitial = normalizedPrevious === undefined;
			const delta = isInitial ? 0 : Math.round((normalizedQuota - normalizedPrevious) * 100) / 100;
			const lastEntry = this.findLastEntry(category, window);

			if (!isInitial && isQuotaJitterIncrease(delta, normalizedQuota, lastEntry?.resetTime, resetTime)) {
				return;
			}

			if (canMergeNegativeDeltaEntry(lastEntry, delta, now, isInitial)) {
				mergeNegativeDeltaEntry(lastEntry, normalizedQuota, now, resetTime);

				if (trackDailyUsage) {
					this.recordDailyConsumption(category, Math.abs(delta), today);
				}
			} else {
				const entry: QuotaHistoryEntry = {
					category,
					...(window ? { window } : {}),
					previousQuota: isInitial ? normalizedQuota : normalizedPrevious,
					currentQuota: normalizedQuota,
					delta,
					timestamp: now,
					resetTime,
					isInitial: isInitial ? true : undefined
				};
				newEntries.push(entry);

				if (trackDailyUsage) {
					if (isInitial) {
						const consumed = 1 - normalizedQuota;
						const hasExistingUsage = this.dailyUsage.some(e => e.category === category && e.date === today);
						if (consumed > 0 && !hasExistingUsage) {
							this.recordDailyConsumption(category, consumed, today);
						}
					} else if (delta < 0) {
						this.recordDailyConsumption(category, Math.abs(delta), today);
					}
				}
			}

			this.previousQuotas[key] = normalizedQuota;
			changed = true;
		};

		for (const [category, group] of Object.entries(groups)) {
			const fiveHourBucket = getQuotaBucket(group, '5h');
			const weeklyBucket = getQuotaBucket(group, 'weekly');

			if (fiveHourBucket || weeklyBucket) {
				if (fiveHourBucket) {
					recordQuotaChange(category, fiveHourBucket.quota, fiveHourBucket.resetTime, {
						window: '5h',
						trackDailyUsage: true
					});
				}
				if (weeklyBucket) {
					recordQuotaChange(category, weeklyBucket.quota, weeklyBucket.resetTime, {
						window: 'weekly',
						trackDailyUsage: !fiveHourBucket
					});
				}
			} else {
				recordQuotaChange(category, group.quota, group.resetTime, {
					trackDailyUsage: true
				});
			}
		}

		if (newEntries.length > 0) {
			this.entries.push(...newEntries);
		}

		const prevEntryCount = this.entries.length;
		const prevDailyCount = this.dailyUsage.length;
		this.prune(config, enableHistoryTracking);
		this.pruneDailyUsage(enableHistoryTracking);

		const didChange = changed || this.entries.length !== prevEntryCount || this.dailyUsage.length !== prevDailyCount;
		if (didChange) {
			this.version++;
		}
		return didChange;
	}

	private recordDailyConsumption(category: string, consumed: number, today: string): void {
		const existing = this.dailyUsage.find(e => e.date === today && e.category === category);
		if (existing) {
			existing.consumed = Math.round((existing.consumed + consumed) * 10000) / 10000;
		} else {
			this.dailyUsage.push({ date: today, category, consumed: Math.round(consumed * 10000) / 10000 });
		}
	}

	private pruneDailyUsage(
		enableHistoryTracking: boolean = vscode.workspace.getConfiguration(CONFIG_NAMESPACE).get<boolean>('enableHistoryTracking', true)
	): void {
		if (!enableHistoryTracking) {
			this.dailyUsage = [];
			return;
		}
		const cutoff = new Date();
		cutoff.setDate(cutoff.getDate() - HEATMAP_MAX_DAYS);
		const cutoffStr = formatLocalDate(cutoff);
		this.dailyUsage = this.dailyUsage.filter(e => e.date >= cutoffStr);
	}
}
