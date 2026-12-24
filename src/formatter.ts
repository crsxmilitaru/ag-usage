import * as vscode from 'vscode';
import { CONFIG_NAMESPACE, DEFAULT_STATUS_BAR_DISPLAY, DISPLAY_MODE_TO_CATEGORY, MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE } from './constants';
import { AbsoluteTimeFormat, QuotaBucket, QuotaGroup, ResetTimeDisplayMode, StatusBarDisplayItem, StatusBarDisplayMode, StatusBarLimitDisplayMode, StatusBarResetTimeVisibility } from './types';
import { isNotStartedQuota, normalizeStatusBarItems, normalizeStatusBarResetTime, normalizeStatusBarResetTimeVisibility } from './utils';

export function formatQuotaPercent(fraction: number): number {
	return Math.round(Math.max(0, Math.min(1, fraction)) * 100);
}

export function formatLocalDate(d: Date): string {
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const MAX_FORMATTER_CACHE_SIZE = 32;
const resolvedLocaleCache = new Map<string, string | undefined>();
const dateTimeFormatCache = new Map<string, Intl.DateTimeFormat>();

export interface RemainingTimeFormatOptions {
	displayMode: ResetTimeDisplayMode;
	timeFormat: AbsoluteTimeFormat;
	locale?: string;
}

function setBoundedCache<T>(cache: Map<string, T>, key: string, value: T): T {
	if (cache.size >= MAX_FORMATTER_CACHE_SIZE) {
		const oldestKey = cache.keys().next().value;
		if (oldestKey !== undefined) {
			cache.delete(oldestKey);
		}
	}
	cache.set(key, value);
	return value;
}

export function getDateTimeFormatter(
	locale: string | undefined,
	key: string,
	options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
	const cacheKey = `${locale ?? ''}|${key}`;
	const cached = dateTimeFormatCache.get(cacheKey);
	if (cached) {
		return cached;
	}
	return setBoundedCache(dateTimeFormatCache, cacheKey, new Intl.DateTimeFormat(locale, options));
}

export function resolveLocale(localeSetting: string): string | undefined {
	if (localeSetting === 'default') { return undefined; }
	if (resolvedLocaleCache.has(localeSetting)) {
		return resolvedLocaleCache.get(localeSetting);
	}
	try {
		new Intl.DateTimeFormat(localeSetting);
		return setBoundedCache(resolvedLocaleCache, localeSetting, localeSetting);
	} catch {
		return setBoundedCache(resolvedLocaleCache, localeSetting, undefined);
	}
}

export function getAbsoluteTimeFormat(config: vscode.WorkspaceConfiguration = vscode.workspace.getConfiguration(CONFIG_NAMESPACE)): AbsoluteTimeFormat {
	const format = config.get<string>('absoluteTimeFormat', '24h');
	return format === '12h' ? '12h' : '24h';
}

function formatAbsoluteTime(targetTime: number, format: AbsoluteTimeFormat, diffMs: number, locale?: string): string {
	const date = new Date(targetTime);
	const includeDate = diffMs >= MS_PER_DAY;
	const key = `${includeDate ? 'mdhm' : 'hm'}:${format}`;

	const options: Intl.DateTimeFormatOptions = {
		hour: '2-digit',
		minute: '2-digit',
		hour12: format === '12h'
	};

	if (includeDate) {
		options.month = '2-digit';
		options.day = '2-digit';
	}

	return getDateTimeFormatter(locale, key, options).format(date);
}

export function formatFullTimestamp(ts: number, locale?: string, timeFormat: AbsoluteTimeFormat = getAbsoluteTimeFormat()): string {
	return getDateTimeFormatter(locale, `mdhm:${timeFormat}`, {
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hour12: timeFormat === '12h'
	}).format(new Date(ts));
}

export function formatRelativeTime(diffMs: number): string {
	if (diffMs <= 0) { return '<1m'; }
	const days = Math.floor(diffMs / MS_PER_DAY);
	const hours = Math.floor((diffMs % MS_PER_DAY) / MS_PER_HOUR);
	const minutes = Math.floor((diffMs % MS_PER_HOUR) / MS_PER_MINUTE);

	if (days > 0) { return `${days}d${hours > 0 ? ` ${hours}h` : ''}`; }
	if (hours > 0) { return `${hours}h${minutes > 0 ? ` ${minutes}m` : ''}`; }
	return minutes > 0 ? `${minutes}m` : '<1m';
}

export function formatRemainingTimeSeparate(
	targetTime: number,
	now: number = Date.now(),
	formatOptions?: RemainingTimeFormatOptions
): { relativeText: string; absoluteText: string | null; diffMs: number; isAbsolute: boolean } {
	const diffMs = targetTime - now;

	if (diffMs <= 0) {
		return { relativeText: 'Soon', absoluteText: null, diffMs: 0, isAbsolute: false };
	}

	let displayMode: ResetTimeDisplayMode;
	let timeFormat: AbsoluteTimeFormat;
	let locale: string | undefined;
	if (formatOptions) {
		displayMode = formatOptions.displayMode;
		timeFormat = formatOptions.timeFormat;
		locale = formatOptions.locale;
	} else {
		const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
		displayMode = config.get<ResetTimeDisplayMode>('resetTimeDisplay', 'both');
		timeFormat = getAbsoluteTimeFormat(config);
		locale = resolveLocale(config.get<string>('dateFormatLocale', 'default'));
	}

	const relativeText = formatRelativeTime(diffMs);

	if (displayMode === 'relative') {
		return { relativeText, absoluteText: null, diffMs, isAbsolute: false };
	}

	const absoluteText = formatAbsoluteTime(targetTime, timeFormat, diffMs, locale);

	if (displayMode === 'absolute') {
		return { relativeText: absoluteText, absoluteText: null, diffMs, isAbsolute: true };
	}

	return { relativeText, absoluteText, diffMs, isAbsolute: false };
}

function getEarliestDepletedReset(groups: Record<string, QuotaGroup>, categories: string[]): { resetTime: number; window?: string } | null {
	let earliest: { resetTime: number; window?: string } | null = null;
	for (const category of categories) {
		const { quota, resetTime, buckets } = groups[category];
		if (formatQuotaPercent(quota) !== 0 || resetTime === null || !Number.isFinite(resetTime) || resetTime <= 0) {
			continue;
		}
		if (!earliest || resetTime < earliest.resetTime) {
			const effective = buckets?.find(bucket => formatQuotaPercent(bucket.quota) === 0 && bucket.resetTime === resetTime);
			earliest = { resetTime, window: effective?.window.toLowerCase() };
		}
	}
	return earliest;
}

export function getQuotaBucket(group: QuotaGroup, window: 'weekly' | '5h'): QuotaBucket | undefined {
	return group.buckets?.find(bucket => bucket.window.toLowerCase() === window);
}

export function formatStatusBarText(
	groups: Record<string, QuotaGroup>,
	categories: string[],
	config: vscode.WorkspaceConfiguration = vscode.workspace.getConfiguration(CONFIG_NAMESPACE)
): string {
	const now = Date.now();
	const rawDisplay = config.get<StatusBarDisplayItem[] | StatusBarDisplayMode>('statusBarDisplay', [...DEFAULT_STATUS_BAR_DISPLAY]);
	const displayItems = normalizeStatusBarItems(rawDisplay);
	const limitDisplay = config.get<StatusBarLimitDisplayMode>('statusBarLimitDisplay', 'both');
	const fiveHourVisibility = normalizeStatusBarResetTimeVisibility(config.get<unknown>('statusBarFiveHourResetTimeVisibility', 'depleted'));
	const weeklyVisibility = normalizeStatusBarResetTimeVisibility(config.get<unknown>('statusBarWeeklyResetTimeVisibility', 'depleted'));
	const fiveHourMode = normalizeStatusBarResetTime(config.get<unknown>('statusBarFiveHourResetTime', 'relative'));
	const weeklyMode = normalizeStatusBarResetTime(config.get<unknown>('statusBarWeeklyResetTime', 'relative'));
	const fallbackVisibility = limitDisplay === 'weekly' ? weeklyVisibility : fiveHourVisibility;
	const fallbackMode = limitDisplay === 'weekly' ? weeklyMode : fiveHourMode;
	const resetTimeFormatOptions = {
		timeFormat: getAbsoluteTimeFormat(config),
		locale: resolveLocale(config.get<string>('dateFormatLocale', 'default'))
	};

	const formatResetValue = (percentValue: number, resetTime: number | null, mode: ResetTimeDisplayMode): string => {
		if (typeof resetTime !== 'number' || !Number.isFinite(resetTime) || resetTime <= 0) {
			return '';
		}
		const diffMs = Math.max(0, resetTime - now);
		if (isNotStartedQuota(percentValue, diffMs)) {
			return '';
		}
		const timer = formatRemainingTimeSeparate(resetTime, now, { ...resetTimeFormatOptions, displayMode: mode });
		const prefix = timer.isAbsolute || timer.diffMs <= 0 ? '' : '~';
		const main = `${prefix}${timer.relativeText}`;
		return timer.absoluteText ? `${main} / ${timer.absoluteText}` : main;
	};

	const formatBucket = (quota: number, resetTime: number | null, visibility: StatusBarResetTimeVisibility, mode: ResetTimeDisplayMode): string => {
		const percent = formatQuotaPercent(quota);
		if (visibility === 'off') {
			return `${percent}%`;
		}
		if (visibility === 'depleted') {
			if (percent === 0) {
				return formatResetValue(0, resetTime, mode) || '0%';
			}
			return `${percent}%`;
		}
		const resetText = formatResetValue(percent, resetTime, mode);
		return resetText ? `${percent}% ${resetText}` : `${percent}%`;
	};

	const formatGroup = (name: string, group: QuotaGroup): string | null => {
		const weekly = getQuotaBucket(group, 'weekly');
		const fiveHour = getQuotaBucket(group, '5h');
		if (weekly || fiveHour) {
			const weeklyResetTime = weekly?.resetTime ?? group.resetTime;
			const fiveHourResetTime = fiveHour?.resetTime ?? group.resetTime;
			const isWeeklyDepleted = weekly !== undefined && formatQuotaPercent(weekly.quota) === 0;

			if (limitDisplay === 'weekly') {
				if (!weekly) {
					return null;
				}
				return `${name} ${formatBucket(weekly.quota, weeklyResetTime, weeklyVisibility, weeklyMode)}`;
			}

			if (limitDisplay === '5h' || limitDisplay === 'only5h') {
				if (!fiveHour) {
					return null;
				}
				if (fiveHourVisibility !== 'off' && isWeeklyDepleted && weekly && typeof weeklyResetTime === 'number') {
					return `${name} ${formatBucket(weekly.quota, weeklyResetTime, fiveHourVisibility, fiveHourMode)}`;
				}
				return `${name} ${formatBucket(fiveHour.quota, fiveHourResetTime, fiveHourVisibility, fiveHourMode)}`;
			}

			if (weeklyVisibility === 'depleted' && isWeeklyDepleted && typeof weeklyResetTime === 'number') {
				const resetText = formatResetValue(0, weeklyResetTime, weeklyMode) || '0%';
				return !fiveHour ? `${name} (${resetText})` : `${name} ${resetText}`;
			}
			const fiveHourText = fiveHour ? formatBucket(fiveHour.quota, fiveHourResetTime, fiveHourVisibility, fiveHourMode) : null;
			const weeklyText = weekly ? formatBucket(weekly.quota, weeklyResetTime, weeklyVisibility, weeklyMode) : null;
			if (fiveHourText && weeklyText) {
				return `${name} ${fiveHourText} (${weeklyText})`;
			}
			if (fiveHourText) {
				return `${name} ${fiveHourText}`;
			}
			if (weeklyText) {
				return `${name} (${weeklyText})`;
			}
		}

		return `${name} ${formatBucket(group.quota, group.resetTime, fallbackVisibility, fallbackMode)}`;
	};

	const formatStatusBarParts = (parts: string[]): string => {
		return `$(rocket) ${parts.join('   ')}`;
	};

	let cachedAggregateReset: { text: string; replacesPercentage: boolean } | undefined;
	const getAggregateReset = () => {
		if (cachedAggregateReset) {
			return cachedAggregateReset;
		}
		const reset = getEarliestDepletedReset(groups, categories);
		const effectiveVisibility = reset?.window === 'weekly' ? weeklyVisibility : reset?.window === '5h' ? fiveHourVisibility : fallbackVisibility;
		const mode = reset?.window === 'weekly' ? weeklyMode : reset?.window === '5h' ? fiveHourMode : fallbackMode;
		const text = reset && effectiveVisibility !== 'off' ? formatResetValue(0, reset.resetTime, mode) : '';
		cachedAggregateReset = { text, replacesPercentage: effectiveVisibility === 'depleted' };
		return cachedAggregateReset;
	};

	const formatAggregateValue = (mode: 'average' | 'total', withLabel: boolean): string => {
		const label = mode === 'average' ? 'Average' : 'Total';
		if (categories.length === 0) {
			return withLabel ? `${label} 0%` : '0%';
		}
		const totalQuota = categories.reduce((sum, cat) => sum + Math.max(0, Math.min(1, groups[cat].quota)), 0);
		const divisor = mode === 'average' ? categories.length : 1;
		const percentage = Math.round((totalQuota / divisor) * 100);
		const reset = percentage === 0 ? getAggregateReset() : undefined;
		if (reset?.text) {
			if (reset.replacesPercentage) {
				return withLabel ? `${label} ${reset.text}` : reset.text;
			}
			return `${withLabel ? label + ' ' : ''}${percentage}% ${reset.text}`;
		}
		return `${withLabel ? label + ' ' : ''}${percentage}%`;
	};

	if (displayItems.length === 0) {
		return '$(rocket)';
	}

	if (displayItems.length === 1 && (displayItems[0] === 'average' || displayItems[0] === 'total')) {
		return `$(rocket) ${formatAggregateValue(displayItems[0], false)}`;
	}

	const parts: string[] = [];
	for (const item of displayItems) {
		if (item === 'average' || item === 'total') {
			parts.push(formatAggregateValue(item, true));
			continue;
		}
		const category = DISPLAY_MODE_TO_CATEGORY[item];
		if (!category) { continue; }
		if (groups[category]) {
			const formatted = formatGroup(category, groups[category]);
			if (formatted !== null) {
				parts.push(formatted);
			}
		} else if (displayItems.length === 1) {
			parts.push(`${category} —`);
		}
	}

	if (parts.length === 0) {
		if (categories.length === 0) {
			return '$(rocket) 0%';
		}
		return formatStatusBarParts(
			displayItems.map(item => `${DISPLAY_MODE_TO_CATEGORY[item] ?? item} —`)
		);
	}

	return formatStatusBarParts(parts);
}

const ERROR_PATTERNS: Array<{ pattern: RegExp; tooltip: string }> = [
	{ pattern: /not found.*installed|not found.*PATH/i, tooltip: 'A required system command was not found. Ensure your OS tools (PowerShell, ps, ss, lsof, or netstat) are installed and in your PATH.' },
	{ pattern: /process not found|not found.*process/i, tooltip: 'Antigravity process not found. Make sure Antigravity is running.' },
	{ pattern: /csrf[_\s]?token/i, tooltip: 'Could not extract CSRF token from process. The process may have started incorrectly.' },
	{ pattern: /no listening ports|ports? (not )?found/i, tooltip: 'No listening ports found for the Antigravity process.' },
	{ pattern: /timed? ?out|timeout/i, tooltip: 'Connection timed out. The server may not be responding.' },
	{ pattern: /econnrefused|connection refused/i, tooltip: 'Connection refused. The server may not be running.' },
	{ pattern: /enotfound|dns/i, tooltip: 'Could not resolve host. Check your network connection.' }
];

export function getConnectionErrorDetail(error: Error): string {
	const message = error.message;
	for (const { pattern, tooltip } of ERROR_PATTERNS) {
		if (pattern.test(message)) {
			return tooltip;
		}
	}
	return message;
}

export function createErrorTooltip(error: Error): string {
	const detail = getConnectionErrorDetail(error);
	if (detail !== error.message) {
		return detail;
	}
	return `Connection failed: ${detail}. Click to retry.`;
}
