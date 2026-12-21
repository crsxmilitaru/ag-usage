import { ANTIGRAVITY_PLANS_URL, CATEGORY_ORDER, MS_PER_MINUTE, PROGRESS_STOPS } from '../constants';
import { isAntigravityIde } from '../environment';
import {
	formatFullTimestamp,
	formatLocalDate,
	formatQuotaPercent,
	formatRelativeTime,
	formatRemainingTimeSeparate,
	getDateTimeFormatter,
	RemainingTimeFormatOptions
} from '../formatter';
import { QuotaHistory, QuotaHistoryEntry } from '../history';
import { AbsoluteTimeFormat, HistoryLimitDisplayMode, QuotaGroup, ResetTimeDisplayMode, UsageStatistics } from '../types';
import { escapeHtml, getProgressStopIndex, isNotStartedQuota, isWeeklyLimitReached, normalizeModelName, sortQuotaBuckets } from '../utils';
import { ARROW_RIGHT_SVG } from './screens';

const HISTORY_RESTORE_ROUND_MS = 15 * MS_PER_MINUTE;

function formatPercent(fraction: number): string {
	return `${formatQuotaPercent(fraction)}%`;
}

function getBarColorClass(fraction: number): string {
	const pct = formatQuotaPercent(fraction);
	const idx = getProgressStopIndex(pct);
	return `bar-p${PROGRESS_STOPS[idx]}`;
}

function getDeltaClass(delta: number): string {
	if (delta > 0) { return 'delta-positive'; }
	if (delta < 0) { return 'delta-negative'; }
	return '';
}

function formatDelta(delta: number): string {
	const pct = Math.round(delta * 100);
	return pct > 0 ? `+${pct}%` : `${pct}%`;
}

export function buildTopRow(statsData: UsageStatistics | null): string {
	const planDisplay = statsData?.planName ?? statsData?.plan ?? '';
	const credits = statsData?.credits;

	let planCard = '';
	if (planDisplay) {
		planCard = `<a class="quota-card clickable-card" href="${escapeHtml(ANTIGRAVITY_PLANS_URL)}"><div class="plan-value">${escapeHtml(planDisplay)}</div><div class="card-action-overlay"><span>Plans info</span>${ARROW_RIGHT_SVG}</div></a>`;
	}

	let creditsCard = '';
	if (credits) {
		const isLow = credits.creditAmount <= credits.minimumCreditAmountForUsage;
		const colorClass = isLow ? 'credits-low' : 'credits-ok';
		const innerHtml = `<div class="credits-info"><span class="credits-label">Extra Credits</span><span class="credits-amount ${colorClass}">${credits.creditAmount.toLocaleString()}</span></div>`;

		creditsCard = isAntigravityIde()
			? `<button type="button" class="quota-card clickable-card" data-action="openModels">${innerHtml}<div class="card-action-overlay"><span>Models</span>${ARROW_RIGHT_SVG}</div></button>`
			: `<div class="quota-card">${innerHtml}</div>`;
	}

	if (!planCard && !creditsCard) { return ''; }
	return `<div class="top-row">${planCard}${creditsCard}</div>`;
}

export interface HistoryRenderOptions {
	locale?: string;
	timeFormat: AbsoluteTimeFormat;
	historyLimitDisplay: HistoryLimitDisplayMode;
	resetTimeDisplay: ResetTimeDisplayMode;
}

function toRemainingTimeOptions(options: HistoryRenderOptions): RemainingTimeFormatOptions {
	return {
		displayMode: options.resetTimeDisplay,
		timeFormat: options.timeFormat,
		locale: options.locale
	};
}

interface ChartMetrics {
	width: number;
	height: number;
	padX: number;
	padY: number;
	chartWidth: number;
	chartHeight: number;
}

function getChartMetrics(large: boolean): ChartMetrics {
	const width = large ? 640 : 200;
	const height = large ? 180 : 44;
	const padX = large ? 10 : 8;
	const padY = large ? 10 : 8;
	return {
		width,
		height,
		padX,
		padY,
		chartWidth: width - padX * 2,
		chartHeight: height - padY * 2
	};
}

function buildChartGuides(metrics: ChartMetrics, scaleY: (val: number) => number, large: boolean): string {
	const levels = large ? [100, 50, 0] : [100, 0];
	const x1 = metrics.padX;
	const x2 = metrics.width - metrics.padX;
	return levels
		.map(level => {
			const y = scaleY(level);
			return `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" class="chart-guide" vector-effect="non-scaling-stroke"/>`;
		})
		.join('');
}

function buildDayBoundaryGuides(
	timestamps: number[],
	getX: (index: number) => number,
	metrics: ChartMetrics
): string {
	if (timestamps.length < 2) { return ''; }
	const y1 = metrics.padY;
	const y2 = metrics.height - metrics.padY;
	const lines: string[] = [];
	let prevDay = formatLocalDate(new Date(timestamps[0]));
	for (let i = 1; i < timestamps.length; i++) {
		const day = formatLocalDate(new Date(timestamps[i]));
		if (day !== prevDay) {
			const x = (getX(i - 1) + getX(i)) / 2;
			lines.push(`<line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" class="chart-guide" vector-effect="non-scaling-stroke"/>`);
			prevDay = day;
		}
	}
	return lines.join('');
}

function buildSparklineDotHtml(options: {
	x: number;
	y: number;
	width: number;
	height: number;
	pct: number;
	tooltip: string;
	extraClass?: string;
}): string {
	const { x, y, width, height, pct, tooltip, extraClass = '' } = options;
	const leftPct = (x / width) * 100;
	const topPct = (y / height) * 100;
	const dotStateClass = pct >= 100 ? ' history-dot--full' : pct < 20 ? ' history-dot--low' : '';
	return `<span class="history-dot${extraClass}${dotStateClass}" style="left:${leftPct.toFixed(2)}%;top:${topPct.toFixed(2)}%" title="${escapeHtml(tooltip)}"></span>`;
}

function buildHistoryItemHtml(
	entry: QuotaHistoryEntry,
	previousEntry: QuotaHistoryEntry | undefined,
	timeFormatOptions: RemainingTimeFormatOptions,
	dateFormatter: Intl.DateTimeFormat,
	clockFormatter: Intl.DateTimeFormat
): string {
	const deltaClass = getDeltaClass(entry.delta);
	const isFullyRestored = entry.currentQuota >= 1 && entry.previousQuota < 1;
	const detailsHtml = entry.isInitial
		? `<div class="history-item-change"><span class="cell-value">Started at ${escapeHtml(formatPercent(entry.currentQuota))}</span></div>`
		: isFullyRestored
			? '<div class="history-item-change"><span class="cell-delta delta-positive">✓ Fully restored</span></div>'
			: `<div class="history-item-change"><span class="cell-value">${escapeHtml(formatPercent(entry.previousQuota))} → ${escapeHtml(formatPercent(entry.currentQuota))}</span><span class="cell-delta ${deltaClass}">${escapeHtml(formatDelta(entry.delta))}</span></div>`;

	let resetRowHtml = '';
	if (!isFullyRestored && entry.resetTime !== null) {
		let resetHtml: string;
		if (entry.resetTime > entry.timestamp) {
			const timer = formatRemainingTimeSeparate(entry.resetTime, entry.timestamp, timeFormatOptions);
			resetHtml = timer.absoluteText
				? `${escapeHtml(timer.absoluteText)} <span class="reset-interval">(${escapeHtml(timer.relativeText)})</span>`
				: escapeHtml(timer.relativeText);
		} else {
			resetHtml = escapeHtml(formatFullTimestamp(entry.resetTime, timeFormatOptions.locale, timeFormatOptions.timeFormat));
		}
		resetRowHtml = `<div class="cell-reset">Reset: ${resetHtml}</div>`;
	}

	const tsDate = new Date(entry.timestamp);
	const dateStr = dateFormatter.format(tsDate);
	const timeStr = clockFormatter.format(tsDate);

	let lapseHtml = '';
	if (previousEntry !== undefined) {
		let diffMs = Math.max(0, entry.timestamp - previousEntry.timestamp);
		if (isFullyRestored) {
			const roundedDiff = Math.round(diffMs / HISTORY_RESTORE_ROUND_MS) * HISTORY_RESTORE_ROUND_MS;
			if (roundedDiff > 0) {
				diffMs = roundedDiff;
			}
		}
		lapseHtml = `<div class="history-lapsed">↑ ${escapeHtml(formatRelativeTime(diffMs))}</div>`;
	}

	return `<div class="history-row"><div class="history-date"><span class="history-date-day">${escapeHtml(dateStr)}</span><span class="history-date-time">${escapeHtml(timeStr)}</span></div><div class="history-content">${detailsHtml}${resetRowHtml}</div></div>${lapseHtml}`;
}

function downsampleHistoryEntries(entries: QuotaHistoryEntry[]): QuotaHistoryEntry[] {
	const chartEntries: QuotaHistoryEntry[] = [];
	entries.forEach((entry, idx) => {
		if (idx === 0 || idx === entries.length - 1) {
			chartEntries.push(entry);
		} else {
			const lastKept = chartEntries[chartEntries.length - 1];
			if (Math.abs(entry.currentQuota - lastKept.currentQuota) >= 0.05 || entry.timestamp - lastKept.timestamp >= 30 * MS_PER_MINUTE) {
				chartEntries.push(entry);
			}
		}
	});
	return chartEntries;
}

function buildChartPlotHtml(options: {
	width: number;
	height: number;
	guidesSvg: string;
	pathsSvg: string;
	dotsHtml: string;
	large: boolean;
	dual: boolean;
}): string {
	const { width, height, guidesSvg, pathsSvg, dotsHtml, large, dual } = options;
	const legendHtml = dual
		? '<div class="history-chart-legend" aria-hidden="true"><span class="history-legend-item"><span class="history-legend-line history-legend-line--5h"></span>5h</span><span class="history-legend-item"><span class="history-legend-line history-legend-line--weekly"></span>Weekly</span></div>'
		: '';
	const axisHtml = large
		? '<div class="history-chart-axis" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></div>'
		: '';
	const chartClasses = [
		'history-chart',
		dual ? 'history-chart--dual' : '',
		large ? 'history-chart--large' : ''
	].filter(Boolean).join(' ');

	return `<div class="${chartClasses}">${legendHtml}<div class="history-chart-frame">${axisHtml}<div class="history-chart-plot"><svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">${guidesSvg}${pathsSvg}</svg>${dotsHtml}</div></div></div>`;
}

function buildSingleSeriesSparkline(
	entries: QuotaHistoryEntry[],
	options: HistoryRenderOptions,
	large: boolean
): string {
	if (entries.length < 2) { return ''; }

	const chartEntries = downsampleHistoryEntries(entries);
	if (chartEntries.length < 2) { return ''; }

	const metrics = getChartMetrics(large);
	const { width, height, padX, padY, chartWidth, chartHeight } = metrics;

	const scaleX = (i: number) => padX + (chartEntries.length > 1 ? i / (chartEntries.length - 1) : 0.5) * chartWidth;
	const scaleY = (val: number) => padY + chartHeight - (val / 100) * chartHeight;
	const lineColor = 'var(--text-secondary)';

	let pathD = '';
	let dotsHtml = '';
	chartEntries.forEach((entry, i) => {
		const pct = entry.currentQuota * 100;
		const x = scaleX(i);
		const y = scaleY(pct);
		pathD += (i === 0 ? 'M' : 'L') + `${x},${y}`;

		const tooltip = `Quota: ${Math.round(pct)}%\nTime: ${formatFullTimestamp(entry.timestamp, options.locale, options.timeFormat)}`;
		dotsHtml += buildSparklineDotHtml({ x, y, width, height, pct, tooltip });
	});

	const guidesSvg = buildChartGuides(metrics, scaleY, large) + buildDayBoundaryGuides(chartEntries.map(e => e.timestamp), scaleX, metrics);
	const pathsSvg = `<path d="${pathD}" fill="none" stroke="${lineColor}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;

	return buildChartPlotHtml({ width, height, guidesSvg, pathsSvg, dotsHtml, large, dual: false });
}

function buildDualSeriesSparkline(
	fiveHourEntries: QuotaHistoryEntry[],
	weeklyEntries: QuotaHistoryEntry[],
	options: HistoryRenderOptions,
	large: boolean
): string {
	const fiveHourPoints = downsampleHistoryEntries(fiveHourEntries);
	const weeklyPoints = downsampleHistoryEntries(weeklyEntries);
	const allPoints = [...fiveHourPoints, ...weeklyPoints];
	if (allPoints.length < 2) { return ''; }

	const metrics = getChartMetrics(large);
	const { width, height, padX, padY, chartWidth, chartHeight } = metrics;

	const uniqueTimestamps = Array.from(new Set(allPoints.map(point => point.timestamp))).sort((a, b) => a - b);
	const timestampIndex = new Map<number, number>(uniqueTimestamps.map((ts, idx) => [ts, idx]));
	const scaleIndexX = (idx: number) => padX + (uniqueTimestamps.length > 1 ? idx / (uniqueTimestamps.length - 1) : 0.5) * chartWidth;
	const scaleX = (ts: number) => scaleIndexX(timestampIndex.get(ts) ?? 0);
	const scaleY = (val: number) => padY + chartHeight - (val / 100) * chartHeight;

	const renderSeries = (
		points: QuotaHistoryEntry[],
		label: string,
		strokeColor: string,
		strokeWidth: number,
		dashed: boolean,
		extraDotClass: string
	): { pathSvg: string; dotsHtml: string } => {
		if (points.length === 0) { return { pathSvg: '', dotsHtml: '' }; }
		let pathD = '';
		let dotsHtml = '';
		points.forEach((entry, i) => {
			const pct = entry.currentQuota * 100;
			const x = scaleX(entry.timestamp);
			const y = scaleY(pct);
			pathD += (i === 0 ? 'M' : 'L') + `${x},${y}`;

			const tooltip = `${label}: ${Math.round(pct)}%\nTime: ${formatFullTimestamp(entry.timestamp, options.locale, options.timeFormat)}`;
			dotsHtml += buildSparklineDotHtml({ x, y, width, height, pct, tooltip, extraClass: extraDotClass });
		});

		const dashAttr = dashed ? ' stroke-dasharray="3 2.5"' : '';
		const pathSvg = points.length >= 2
			? `<path d="${pathD}" fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}"${dashAttr} stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
			: '';
		return { pathSvg, dotsHtml };
	};

	const fiveHour = renderSeries(fiveHourPoints, '5h', 'var(--text-muted)', 1.25, true, ' history-dot--5h');
	const weekly = renderSeries(weeklyPoints, 'Weekly', 'var(--text-secondary)', 1.5, false, '');
	const guidesSvg = buildChartGuides(metrics, scaleY, large) + buildDayBoundaryGuides(uniqueTimestamps, scaleIndexX, metrics);

	return buildChartPlotHtml({
		width,
		height,
		guidesSvg,
		pathsSvg: `${fiveHour.pathSvg}${weekly.pathSvg}`,
		dotsHtml: `${fiveHour.dotsHtml}${weekly.dotsHtml}`,
		large,
		dual: true
	});
}

function buildHistoryChartHtml(
	categoryEntries: QuotaHistoryEntry[],
	options: HistoryRenderOptions,
	large: boolean,
	windowed?: { fiveHour: QuotaHistoryEntry[]; weekly: QuotaHistoryEntry[] }
): string {
	const limit = large ? categoryEntries.length : 20;
	if (options.historyLimitDisplay === 'both') {
		const rawFiveHour = windowed ? windowed.fiveHour : categoryEntries.filter(e => e.window === '5h');
		const rawWeekly = windowed ? windowed.weekly : categoryEntries.filter(e => e.window === 'weekly');
		const fiveHourEntries = rawFiveHour.slice(0, limit).reverse();
		const weeklyEntries = rawWeekly.slice(0, limit).reverse();
		if (fiveHourEntries.length > 0 && weeklyEntries.length > 0) {
			return buildDualSeriesSparkline(fiveHourEntries, weeklyEntries, options, large);
		}
	}
	return buildSingleSeriesSparkline(categoryEntries.slice(0, limit).reverse(), options, large);
}

function filterCategoryHistoryEntries(
	entries: ReadonlyArray<QuotaHistoryEntry>,
	category: string,
	group: QuotaGroup | undefined,
	historyLimitDisplay: HistoryLimitDisplayMode
): QuotaHistoryEntry[] {
	const hasBuckets = Boolean(group?.buckets?.some(b => b.window.toLowerCase() === '5h' || b.window.toLowerCase() === 'weekly'));
	const rawCategoryEntries = entries.filter(entry => entry.category === category);
	const filtered = historyLimitDisplay === 'both'
		? rawCategoryEntries
		: rawCategoryEntries.filter(entry => entry.window === historyLimitDisplay || (!hasBuckets && entry.window === undefined));
	return filtered.slice().reverse();
}

function buildHistoryListRows(
	entries: QuotaHistoryEntry[],
	timeFormatOptions: RemainingTimeFormatOptions
): string {
	const dateFormatter = getDateTimeFormatter(timeFormatOptions.locale, 'md', { month: '2-digit', day: '2-digit' });
	const clockFormatter = getDateTimeFormatter(timeFormatOptions.locale, `hm:${timeFormatOptions.timeFormat}`, {
		hour: '2-digit',
		minute: '2-digit',
		hour12: timeFormatOptions.timeFormat === '12h'
	});
	return entries.map((entry, index) => buildHistoryItemHtml(entry, entries[index + 1], timeFormatOptions, dateFormatter, clockFormatter)).join('');
}

function buildHistoryListColumn(
	title: string,
	entries: QuotaHistoryEntry[],
	timeFormatOptions: RemainingTimeFormatOptions
): string {
	const countLabel = `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`;
	const contentHtml = entries.length > 0
		? buildHistoryListRows(entries, timeFormatOptions)
		: '<div class="history-column-empty">No entries yet</div>';

	return `<section class="history-column"><div class="history-column-header"><h2 class="history-column-title">${escapeHtml(title)}</h2><span class="history-page-count">${escapeHtml(countLabel)}</span></div><div class="history-page-list">${contentHtml}</div></section>`;
}

export function buildHistoryPanelBody(
	category: string,
	group: QuotaGroup | undefined,
	history: QuotaHistory,
	options: HistoryRenderOptions
): string {
	const { historyLimitDisplay } = options;
	const timeFormatOptions = toRemainingTimeOptions(options);
	const categoryEntries = filterCategoryHistoryEntries(history.getEntries(), category, group, historyLimitDisplay);
	const escapedCategory = escapeHtml(category);
	const countLabel = `${categoryEntries.length} ${categoryEntries.length === 1 ? 'entry' : 'entries'}`;
	const headerHtml = `<header class="history-page-header"><div class="history-page-title-wrap"><h1 class="history-page-title">${escapedCategory} History</h1><span class="history-page-count">${escapeHtml(countLabel)}</span></div>${categoryEntries.length > 0 ? `<button type="button" class="history-clear-btn" data-clear-history="${escapedCategory}"><svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M10 3h3v1h-1v9l-1 1H4l-1-1V4H2V3h3V2a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1zM6 2v1h3V2H6zm4 11V4H5v9h5z"/></svg><span>Clear History</span></button>` : ''}</header>`;

	if (categoryEntries.length === 0) {
		return `<main class="history-page">${headerHtml}<div class="empty-state">No history entries recorded yet</div></main>`;
	}

	const windowed = historyLimitDisplay === 'both'
		? {
			fiveHour: categoryEntries.filter(e => e.window === '5h'),
			weekly: categoryEntries.filter(e => e.window === 'weekly')
		}
		: undefined;
	const largeChartHtml = buildHistoryChartHtml(categoryEntries, options, true, windowed);

	let listsHtml: string;
	if (windowed && (windowed.fiveHour.length > 0 || windowed.weekly.length > 0)) {
		listsHtml = `<div class="history-columns">${buildHistoryListColumn('5h Limit', windowed.fiveHour, timeFormatOptions)}${buildHistoryListColumn('Weekly Limit', windowed.weekly, timeFormatOptions)}</div>`;
	} else {
		listsHtml = `<div class="history-page-list">${buildHistoryListRows(categoryEntries, timeFormatOptions)}</div>`;
	}

	return `<main class="history-page">${headerHtml}${largeChartHtml}${listsHtml}</main>`;
}

function buildHistorySectionHtml(
	category: string,
	categoryEntries: QuotaHistoryEntry[],
	options: HistoryRenderOptions
): string {
	if (categoryEntries.length === 0) { return ''; }

	const compactChartHtml = buildHistoryChartHtml(categoryEntries, options, false);
	const escapedCategory = escapeHtml(category);

	return `<button type="button" class="history-trigger" data-open-history="${escapedCategory}" aria-label="Open ${escapedCategory} history in editor tab">${compactChartHtml}<div class="card-action-overlay"><span>History</span>${ARROW_RIGHT_SVG}</div></button>`;
}

function buildCardHeaderHtml(
	category: string,
	group: QuotaGroup | undefined,
	timeFormatOptions: RemainingTimeFormatOptions,
	plan: string | undefined,
	now: number
): string {
	const { locale, timeFormat } = timeFormatOptions;
	if (!group) {
		return `<div class="quota-card-header"><div class="quota-card-title"><span class="quota-label">${escapeHtml(category)}</span></div><div class="quota-value">—</div></div>`;
	}

	const pct = formatQuotaPercent(group.quota);
	const colorClass = getBarColorClass(group.quota);

	const rawModels = group.models?.filter(Boolean) ?? [];
	const seenModels = new Set<string>();
	const modelsList: string[] = [];
	for (const rawModel of rawModels) {
		const name = normalizeModelName(rawModel);
		if (name && !seenModels.has(name)) {
			seenModels.add(name);
			modelsList.push(name);
		}
	}

	let infoButtonHtml = '';
	if (modelsList.length > 0) {
		const modelsSummary = escapeHtml(modelsList.join(', '));
		const tooltipContent = modelsList.map(m => `<div class="tooltip-model-item">${escapeHtml(m)}</div>`).join('');
		infoButtonHtml = `<div class="info-button-container"><button type="button" class="info-button" aria-label="Models in this group: ${modelsSummary}"><svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM2.5 8a5.5 5.5 0 1 1 11 0 5.5 5.5 0 0 1-11 0zM8 4a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5zM8 7a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5a.75.75 0 0 1 .75-.75z"/></svg></button><div role="tooltip" class="info-tooltip"><div class="tooltip-title">Models in this group</div><div class="tooltip-models-list">${tooltipContent}</div></div></div>`;
	}

	if (group.buckets?.length) {
		const orderedBuckets = sortQuotaBuckets(group.buckets);
		const weeklyBucket = orderedBuckets.find(b => b.window.toLowerCase() === 'weekly');
		const isWeeklyDepleted = weeklyBucket !== undefined && formatQuotaPercent(weeklyBucket.quota) === 0;
		const bucketRows = orderedBuckets.map(bucket => {
			const bucketPct = formatQuotaPercent(bucket.quota);
			const bucketColorClass = getBarColorClass(bucket.quota);
			const isWeeklyBucket = bucket.window.toLowerCase() === 'weekly';
			let resetValueHtml = '';
			if (typeof bucket.resetTime === 'number') {
				const resetMs = bucket.resetTime - now;
				if (!isNotStartedQuota(bucketPct, resetMs)) {
					if (resetMs > 0) {
						const timer = formatRemainingTimeSeparate(bucket.resetTime, now, timeFormatOptions);
						const primaryHtml = timer.isAbsolute
							? `<span>${escapeHtml(timer.relativeText)}</span>`
							: `<span data-countdown-target="${bucket.resetTime}">${escapeHtml(timer.relativeText)}</span>`;
						resetValueHtml = timer.absoluteText
							? `${primaryHtml}<span class="abs-time"> (${escapeHtml(timer.absoluteText)})</span>`
							: primaryHtml;
					} else {
						resetValueHtml = `<span>${escapeHtml(formatFullTimestamp(bucket.resetTime, locale, timeFormat))}</span>`;
					}
				} else {
					resetValueHtml = '<span>Not started</span>';
				}
			} else if (isNotStartedQuota(bucketPct, null)) {
				resetValueHtml = '<span>Not started</span>';
			}

			const bucketLabel = isWeeklyBucket ? 'Weekly' : bucket.window.toLowerCase() === '5h' ? '5h' : bucket.displayName;
			const isDisabled = !isWeeklyBucket && isWeeklyDepleted;

			return `<div class="quota-bucket-row${isWeeklyBucket ? ' weekly-bucket' : ''}${isDisabled ? ' disabled-bucket' : ''}"><div class="quota-bucket-row-body"><span class="bucket-value ${bucketColorClass}">${bucketPct}%</span><div class="bucket-meta"><span class="bucket-label">${escapeHtml(bucketLabel)}</span>${resetValueHtml ? `<span class="bucket-reset-time">${resetValueHtml}</span>` : ''}</div></div><div class="quota-bar-track bucket-bar"><div class="quota-bar-continuous-bg"><div class="quota-bar-continuous-fill ${bucketColorClass}" style="width:${bucketPct}%"></div></div></div></div>`;
		}).join('');

		return `<div class="quota-card-header"><div class="quota-card-title"><span class="quota-label">${escapeHtml(category)}</span></div>${infoButtonHtml ? `<div class="quota-header-actions">${infoButtonHtml}</div>` : ''}</div><div class="quota-card-inner-wrap"><div class="quota-card-inner-content quota-buckets">${bucketRows}</div></div>`;
	}

	let resetLabel = 'Resets at';
	let resetValueHtml = 'Not started';
	if (typeof group.resetTime === 'number') {
		const resetMs = group.resetTime - now;
		const isNotStarted = isNotStartedQuota(pct, resetMs);
		const weeklyLimitReached = isWeeklyLimitReached(pct, resetMs, plan);
		if (weeklyLimitReached) {
			resetLabel = 'Weekly limit resets at';
			const timer = formatRemainingTimeSeparate(group.resetTime, now, timeFormatOptions);
			const primaryHtml = timer.isAbsolute
				? escapeHtml(timer.relativeText)
				: `<span data-countdown-target="${group.resetTime}">${escapeHtml(timer.relativeText)}</span>`;
			resetValueHtml = timer.absoluteText
				? `${primaryHtml} <span class="reset-interval">(${escapeHtml(timer.absoluteText)})</span>`
				: primaryHtml;
		} else if (!isNotStarted) {
			if (resetMs > 0) {
				const timer = formatRemainingTimeSeparate(group.resetTime, now, timeFormatOptions);
				if (timer.absoluteText) {
					resetValueHtml = `${escapeHtml(timer.absoluteText)} <span class="reset-interval">(<span data-countdown-target="${group.resetTime}">${escapeHtml(timer.relativeText)}</span>)</span>`;
				} else if (timer.isAbsolute) {
					resetValueHtml = escapeHtml(timer.relativeText);
				} else {
					resetValueHtml = `<span data-countdown-target="${group.resetTime}">${escapeHtml(timer.relativeText)}</span>`;
				}
			} else {
				resetValueHtml = escapeHtml(formatFullTimestamp(group.resetTime, locale, timeFormat));
			}
		}
	}

	const segmentsHtml = Array.from({ length: 5 }, (_, i) => {
		const fillPct = Math.max(0, Math.min(100, (pct - i * 20) * 5));
		return `<div class="quota-bar-segment-bg"><div class="quota-bar-segment-fill ${colorClass}" style="width:${fillPct}%"></div></div>`;
	}).join('');

	return `<div class="quota-card-header"><div class="quota-card-title"><span class="quota-label">${escapeHtml(category)}</span></div><div class="quota-header-actions"><span class="quota-value ${colorClass}">${pct}%</span>${infoButtonHtml}</div></div><div class="quota-card-inner-wrap"><div class="quota-card-inner-content"><div class="quota-bar-track">${segmentsHtml}</div><div class="quota-reset"><span class="reset-label">${resetLabel}</span><span class="reset-value">${resetValueHtml}</span></div></div></div>`;
}

export function buildQuotaCards(
	statsData: UsageStatistics | null,
	history: QuotaHistory,
	options: HistoryRenderOptions
): string {
	const now = Date.now();
	const groups = statsData?.groups || {};
	const plan = `${statsData?.plan ?? ''} ${statsData?.planName ?? ''}`.trim();
	const entries = history.getEntries();

	const categoriesWithHistory = new Set(entries.map(entry => entry.category));
	const categories = CATEGORY_ORDER.filter(c => groups[c] !== undefined || categoriesWithHistory.has(c));

	if (categories.length === 0) {
		if (!statsData) { return '<div class="empty-state loading">Waiting for data…</div>'; }
		return '<div class="empty-state">No quota data available</div>';
	}

	const timeFormatOptions = toRemainingTimeOptions(options);
	return categories.map(category => {
		const group = groups[category];
		const categoryEntries = filterCategoryHistoryEntries(entries, category, group, options.historyLimitDisplay);
		const headerHtml = buildCardHeaderHtml(category, group, timeFormatOptions, plan, now);
		const historyHtml = buildHistorySectionHtml(category, categoryEntries, options);
		const historyBlock = historyHtml
			? `<div class="quota-card-inner-wrap"><div class="quota-card-inner-content">${historyHtml}</div></div>`
			: '';
		return `<div class="quota-card">${headerHtml}${historyBlock}</div>`;
	}).join('');
}
