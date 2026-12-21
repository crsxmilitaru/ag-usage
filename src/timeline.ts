import { CATEGORY_NAMES, CATEGORY_ORDER, MS_PER_HOUR } from './constants';
import { formatQuotaPercent, getDateTimeFormatter } from './formatter';
import { UsageStatistics } from './types';
import { isNotStartedQuota } from './utils';

export const RESET_CALENDAR_MAX_DAYS = 8;
export const RESET_CALENDAR_CLUSTER_PCT = 3;
export const RESET_CALENDAR_CLUSTER_OFFSET_PX = 7;
export const RESET_CALENDAR_RIGHT_CLUSTER_STEP_PCT = 5;
export const RESET_CALENDAR_WEEKLY_FALLBACK_MS = 18 * MS_PER_HOUR;

export interface ResetCalendarEvent {
	id?: string;
	label: string;
	category: string;
	resetTime: number;
	colorVar: string;
	categoryClass: string;
}

export interface ResetCalendarLabelCell {
	events: ResetCalendarEvent[];
	span: number;
	align: 'center' | 'start' | 'end';
}

export interface ResetCalendarDotClusterItem {
	event: ResetCalendarEvent;
	leftPct: number;
	offsetPx: number;
}

export interface ResetTimelineModel {
	events: ResetCalendarEvent[];
	dayCount: number;
	dayStarts: number[];
	nowPct: number;
	eventsByDay: ResetCalendarEvent[][];
	labelCells: ResetCalendarLabelCell[];
	dotClusters: ResetCalendarDotClusterItem[][];
}

export function getLocalDayStart(timestamp: number): number {
	const date = new Date(timestamp);
	date.setHours(0, 0, 0, 0);
	return date.getTime();
}

export function addLocalDays(dayStart: number, days: number): number {
	const date = new Date(dayStart);
	date.setDate(date.getDate() + days);
	return date.getTime();
}

export function getResetCalendarDayCount(todayStart: number, events: ResetCalendarEvent[]): number {
	const lastReset = events.reduce((max, event) => Math.max(max, event.resetTime), todayStart);
	let neededDays = 1;
	while (neededDays < RESET_CALENDAR_MAX_DAYS && lastReset >= addLocalDays(todayStart, neededDays)) {
		neededDays++;
	}
	return neededDays;
}

export function buildResetCalendarLabelCells(eventsByDay: ResetCalendarEvent[][]): ResetCalendarLabelCell[] {
	const dayCount = eventsByDay.length;
	const spans = new Map<number, { events: ResetCalendarEvent[]; end: number; align: 'center' | 'start' | 'end' }>();

	for (let d = 0; d < dayCount; d++) {
		if (eventsByDay[d].length <= 1) {
			continue;
		}

		let leftEmpty = 0;
		let leftIdx = d - 1;
		while (leftIdx >= 0 && eventsByDay[leftIdx].length === 0) {
			leftEmpty++;
			leftIdx--;
		}
		if (leftIdx >= 0 && eventsByDay[leftIdx].length > 1) {
			leftEmpty = Math.ceil(leftEmpty / 2);
		}

		let rightEmpty = 0;
		let rightIdx = d + 1;
		while (rightIdx < dayCount && eventsByDay[rightIdx].length === 0) {
			rightEmpty++;
			rightIdx++;
		}
		if (rightIdx < dayCount && eventsByDay[rightIdx].length > 1) {
			rightEmpty = Math.floor(rightEmpty / 2);
		}

		const symReach = Math.min(leftEmpty, rightEmpty);
		const symSpan = 1 + 2 * symReach;
		const rightSpan = 1 + rightEmpty;
		const leftSpan = 1 + leftEmpty;

		if (symReach > 0 && symSpan >= rightSpan && symSpan >= leftSpan) {
			spans.set(d - symReach, { events: eventsByDay[d], end: d + symReach, align: 'center' });
		} else if (rightEmpty > 0 && rightSpan >= leftSpan) {
			spans.set(d, { events: eventsByDay[d], end: d + rightEmpty, align: 'start' });
		} else if (leftEmpty > 0) {
			spans.set(d - leftEmpty, { events: eventsByDay[d], end: d, align: 'end' });
		}
	}

	const labelCells: ResetCalendarLabelCell[] = [];
	for (let d = 0; d < dayCount; d++) {
		const expanded = spans.get(d);
		if (expanded) {
			labelCells.push({ events: expanded.events, span: expanded.end - d + 1, align: expanded.align });
			d = expanded.end;
		} else {
			labelCells.push({ events: eventsByDay[d], span: 1, align: 'center' });
		}
	}
	return labelCells;
}

export function resetCalendarTimePosition(time: number, dayStarts: number[]): number {
	const dayCount = dayStarts.length - 1;
	if (time <= dayStarts[0]) {
		return 0;
	}
	for (let i = 0; i < dayCount; i++) {
		const start = dayStarts[i];
		const end = dayStarts[i + 1];
		if (time < end) {
			return ((i + (time - start) / (end - start)) / dayCount) * 100;
		}
	}
	return 100;
}

export type ModelCategoryColorKey = 'gemini' | 'other';

const CATEGORY_COLOR_KEYS: Record<string, ModelCategoryColorKey> = {
	[CATEGORY_NAMES.GEMINI]: 'gemini',
	[CATEGORY_NAMES.OTHER]: 'other'
};

export function getCategoryColorKey(category: string): ModelCategoryColorKey | undefined {
	return CATEGORY_COLOR_KEYS[category];
}

function getCategoryStyleMeta(category: string): { colorVar: string; categoryClass: string } {
	const colorKey = getCategoryColorKey(category);
	if (colorKey === 'gemini') {
		return { colorVar: 'var(--models-gemini)', categoryClass: 'category-gemini' };
	}
	if (colorKey === 'other') {
		return { colorVar: 'var(--models-other)', categoryClass: 'category-other' };
	}
	return { colorVar: 'var(--text-secondary)', categoryClass: 'category-default' };
}

export function formatShortWeekday(date: Date, locale?: string): string {
	return getDateTimeFormatter(locale, 'weekday-short', { weekday: 'short' }).format(date).replace('.', '');
}

export function collectWeeklyResetEvents(statsData: UsageStatistics | null, now: number = Date.now()): ResetCalendarEvent[] {
	const groups = statsData?.groups ?? {};
	const events: ResetCalendarEvent[] = [];

	for (const category of CATEGORY_ORDER) {
		const group = groups[category];
		if (!group) {
			continue;
		}

		const styleMeta = getCategoryStyleMeta(category);
		const weeklyBuckets = (group.buckets ?? []).filter(bucket => bucket.window.toLowerCase() === 'weekly');

		if (weeklyBuckets.length > 0) {
			for (const bucket of weeklyBuckets) {
				if (bucket.resetTime === null || !Number.isFinite(bucket.resetTime) || bucket.resetTime <= now) {
					continue;
				}
				const resetMs = bucket.resetTime - now;
				const bucketPct = formatQuotaPercent(bucket.quota);
				if (isNotStartedQuota(bucketPct, resetMs)) {
					continue;
				}
				const label = weeklyBuckets.length > 1
					? `${category} · ${bucket.displayName}`
					: category;
				events.push({
					label,
					category,
					resetTime: bucket.resetTime,
					...styleMeta
				});
			}
			continue;
		}

		if (typeof group.resetTime !== 'number' || !Number.isFinite(group.resetTime) || group.resetTime <= now) {
			continue;
		}
		const resetMs = group.resetTime - now;
		if (resetMs <= RESET_CALENDAR_WEEKLY_FALLBACK_MS) {
			continue;
		}
		const pct = formatQuotaPercent(group.quota);
		if (isNotStartedQuota(pct, resetMs)) {
			continue;
		}
		events.push({
			label: category,
			category,
			resetTime: group.resetTime,
			...styleMeta
		});
	}

	events.sort((a, b) => a.resetTime - b.resetTime);
	events.forEach((event, idx) => {
		event.id = `reset-evt-${idx}`;
	});
	return events;
}

export function buildResetTimelineModel(
	statsData: UsageStatistics | null,
	now: number = Date.now()
): ResetTimelineModel | null {
	const events = collectWeeklyResetEvents(statsData, now);
	if (events.length === 0) {
		return null;
	}

	const todayStart = getLocalDayStart(now);
	const dayCount = getResetCalendarDayCount(todayStart, events);
	const dayStarts = Array.from({ length: dayCount + 1 }, (_, i) => addLocalDays(todayStart, i));
	const nowPct = resetCalendarTimePosition(now, dayStarts);

	const eventsByDay: ResetCalendarEvent[][] = Array.from({ length: dayCount }, () => []);
	for (const event of events) {
		let dayIndex = dayCount - 1;
		for (let i = 0; i < dayCount; i++) {
			if (event.resetTime >= dayStarts[i] && event.resetTime < dayStarts[i + 1]) {
				dayIndex = i;
				break;
			}
		}
		eventsByDay[dayIndex].push(event);
	}

	const labelCells = buildResetCalendarLabelCells(eventsByDay);

	const dotClusters: ResetCalendarDotClusterItem[][] = [];
	for (const event of events) {
		const leftPct = resetCalendarTimePosition(event.resetTime, dayStarts);
		const currentCluster = dotClusters[dotClusters.length - 1];
		if (currentCluster && leftPct - currentCluster[0].leftPct < RESET_CALENDAR_CLUSTER_PCT) {
			currentCluster.push({ event, leftPct, offsetPx: 0 });
		} else {
			dotClusters.push([{ event, leftPct, offsetPx: 0 }]);
		}
	}

	for (const cluster of dotClusters) {
		const growLeft = cluster.length > 1 && cluster[0].leftPct > 100 - (cluster.length - 1) * RESET_CALENDAR_RIGHT_CLUSTER_STEP_PCT;
		cluster.forEach((item, clusterIndex) => {
			const offsetIndex = growLeft ? clusterIndex - (cluster.length - 1) : clusterIndex;
			item.offsetPx = offsetIndex * RESET_CALENDAR_CLUSTER_OFFSET_PX;
		});
	}

	return {
		events,
		dayCount,
		dayStarts,
		nowPct,
		eventsByDay,
		labelCells,
		dotClusters
	};
}
