import * as path from 'node:path';
import { CATEGORY_NAMES } from '../constants';
import { formatLocalDate } from '../formatter';
import { ModelUsageEntry, ModelUsageSummary, UsageCount, UsageDay, UsageMetric, UsagePeriod, UsageRange } from '../types';
import { determineCategory, escapeHtml, totalTokenCount } from '../utils';
import { ARROW_RIGHT_SVG, buildTooltipAttrs } from './screens';

interface UsageScale {
	metric: UsageMetric;
	total: number;
}

const rangeLabels: Record<UsageRange, string> = { today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', all: 'All time' };

export function isUsageRange(value: unknown): value is UsageRange {
	return typeof value === 'string' && Object.hasOwn(rangeLabels, value);
}

function getModelUsageBarFillClass(entry: ModelUsageEntry): string {
	const category = determineCategory(entry.model);
	if (category === CATEGORY_NAMES.GEMINI) {
		return 'model-usage-bar-fill--gemini';
	}
	return 'model-usage-bar-fill--other';
}

const compactTokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

function usageValue(entry: UsageCount, metric: UsageMetric): number {
	return metric === 'generations' ? entry.count : totalTokenCount(entry.tokens);
}

function rankUsage<T extends UsageCount>(entries: T[], metric: UsageMetric): T[] {
	return entries.filter(entry => usageValue(entry, metric) > 0)
		.sort((a, b) => usageValue(b, metric) - usageValue(a, metric));
}

function buildUsageRowHtml(entry: UsageCount & { label: string; tooltipLabel?: string; model?: string; thinkingLevel?: string }, scale: UsageScale, fillClass: string): string {
	const value = usageValue(entry, scale.metric);
	const share = Math.round(value / scale.total * 100);
	const tokens = entry.tokens;
	const display = scale.metric === 'tokens' ? compactTokens.format(value) : value.toLocaleString();
	const details = [entry.tooltipLabel ?? entry.label, `${entry.count.toLocaleString()} ${entry.count === 1 ? 'generation' : 'generations'}`];
	if (tokens) {
		details.push(`${usageValue(entry, 'tokens').toLocaleString()} tokens`, `Input: ${tokens.input.toLocaleString()}`, `Cached input: ${tokens.cached.toLocaleString()}`, `Output: ${tokens.output.toLocaleString()}`);
		if (tokens.thinking) { details.push(`Thinking (included in output): ${tokens.thinking.toLocaleString()}`); }
	}
	const name = entry.model ?? entry.label;
	return `<div class="model-usage-row" title="${escapeHtml(details.join('\n'))}"><div class="model-usage-row-top"><div class="model-usage-info"><span class="model-usage-name">${escapeHtml(name)}</span>${entry.thinkingLevel ? `<span class="model-usage-level">${escapeHtml(entry.thinkingLevel)}</span>` : ''}</div><span class="model-usage-count">${display}<span class="model-usage-share">${share}%</span></span></div><div class="model-usage-bar"><div class="model-usage-bar-fill ${fillClass}" style="width:${share}%"></div></div></div>`;
}

function usageGroup(title: string, rows: string): string {
	if (!rows) { return ''; }
	return `<div class="usage-group"><span class="usage-group-title">${title}</span>${rows}</div>`;
}

function buildUsageFilter(range: UsageRange): string {
	const options = Object.entries(rangeLabels).map(([key, label]) =>
		`<option value="${key}"${range === key ? ' selected' : ''}>${label}</option>`
	).join('');
	return `<div class="usage-filter"><select class="usage-range" aria-label="Usage overview time range">${options}</select><svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg></div>`;
}

function buildUsageTrigger(className: string, inner: string): string {
	return `<button type="button" class="${className} usage-trigger" data-open-usage aria-label="Open usage overview in editor tab">${inner}<div class="card-action-overlay"><span>Details</span>${ARROW_RIGHT_SVG}</div></button>`;
}

export function buildUsageOverview(summary: ModelUsageSummary | null, metric: UsageMetric, locale?: string): string {
	if (!summary?.ranges.all.totalGenerations) { return ''; }
	const usage = summary.ranges['30d'];
	let content: string;
	if (usage.totalGenerations) {
		const chart = buildDailyUsageChart(usage, '30d', metric, locale, true, summary.scannedAt);
		content = chart
			? buildTotalUsage(usage) + chart
			: buildTotalUsage(usage, true);
	} else {
		content = buildUsageTrigger('usage-empty', 'No usage in the last 30 days');
	}
	return `<div class="model-usage-section"><div class="model-usage-header"><span class="model-usage-title">Usage overview</span><span class="reset-calendar-meta">Last 30 days</span></div>${content}</div>`;
}

function buildDailySeries(usage: UsagePeriod, range: UsageRange, anchorTimestamp: number): UsageDay[] {
	const rawDays = usage.days ?? [];
	if (range === 'today' || range === 'all' || rawDays.length === 0) { return []; }

	const byDate = new Map<string, UsageDay>();
	for (const entry of rawDays) {
		byDate.set(formatLocalDate(new Date(entry.day)), entry);
	}

	const end = new Date(anchorTimestamp);
	end.setHours(0, 0, 0, 0);
	const start = new Date(end);
	start.setDate(end.getDate() - (range === '7d' ? 6 : 29));
	start.setHours(0, 0, 0, 0);

	const series: UsageDay[] = [];
	const cursor = new Date(start);
	while (cursor.getTime() <= end.getTime()) {
		const dateKey = formatLocalDate(cursor);
		const existing = byDate.get(dateKey);
		series.push(existing ?? { day: cursor.getTime(), tokens: 0, generations: 0 });
		cursor.setDate(cursor.getDate() + 1);
		cursor.setHours(0, 0, 0, 0);
	}
	return series;
}

function buildDailyUsageChart(
	usage: UsagePeriod,
	range: UsageRange,
	metric: UsageMetric,
	locale: string | undefined,
	clickable: boolean,
	anchorTimestamp: number
): string {
	const series = buildDailySeries(usage, range, anchorTimestamp);
	if (series.length < 2) { return ''; }

	const useTokens = metric === 'tokens' && series.some(day => day.tokens > 0);
	const getValue = (day: UsageDay) => useTokens ? day.tokens : day.generations;
	const maxValue = Math.max(1, ...series.map(getValue));
	const labelFormat = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
	const tooltipDateFormat = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' });

	const barsHtml = series.map(entry => {
		const value = getValue(entry);
		const heightPct = value > 0 ? Math.max(6, Math.round(value / maxValue * 100)) : 0;
		const barClass = value > 0 ? 'usage-day-bar-fill' : 'usage-day-bar-fill empty';
		const heightStyle = value > 0 ? ` style="height:${heightPct}%"` : '';
		if (clickable) {
			return `<div class="usage-day-bar"><div class="${barClass}"${heightStyle}></div></div>`;
		}
		const content = value > 0
			? (useTokens
				? `${compactTokens.format(entry.tokens)} tokens · ${entry.generations.toLocaleString()} ${entry.generations === 1 ? 'gen' : 'gens'}`
				: `${entry.generations.toLocaleString()} ${entry.generations === 1 ? 'generation' : 'generations'}`)
			: 'No activity';
		const tooltipAttrs = buildTooltipAttrs({
			title: tooltipDateFormat.format(new Date(entry.day)),
			content,
			color: value > 0 ? 'var(--models-gemini)' : undefined
		});
		return `<div class="usage-day-bar" ${tooltipAttrs} tabindex="0"><div class="${barClass}"${heightStyle}></div></div>`;
	}).join('');

	const firstLabel = labelFormat.format(new Date(series[0].day));
	const lastLabel = labelFormat.format(new Date(series[series.length - 1].day));
	const ariaLabel = `Daily ${useTokens ? 'token' : 'generation'} usage from ${firstLabel} to ${lastLabel}`;
	const inner = `<div class="usage-daily-header"><span>By day</span><span>${useTokens ? 'Tokens' : 'Generations'}</span></div><div class="usage-daily-bars" role="img" aria-label="${escapeHtml(ariaLabel)}">${barsHtml}</div><div class="usage-daily-axis"><span>${escapeHtml(firstLabel)}</span><span>${escapeHtml(lastLabel)}</span></div>`;

	if (clickable) {
		return buildUsageTrigger('usage-daily-chart', inner);
	}
	return `<div class="usage-daily-chart">${inner}</div>`;
}

export function buildUsagePanelBody(summary: ModelUsageSummary | null, metric: UsageMetric, range: UsageRange, locale?: string): string {
	const cardButton = summary?.ranges.all.totalGenerations
		? '<button type="button" class="usage-card-header-btn" data-open-usage-card aria-label="Export usage snapshot card">Usage Card</button>'
		: '';
	const headerHtml = `<header class="history-page-header"><div class="history-page-title-wrap"><h1 class="history-page-title">Usage Overview</h1></div><div class="usage-header-controls">${cardButton}${buildUsageFilter(range)}</div></header>`;
	if (!summary?.ranges.all.totalGenerations) {
		return `<main class="history-page">${headerHtml}<div class="empty-state">No usage data recorded yet</div></main>`;
	}
	const usage = summary.ranges[range];
	if (!usage.totalGenerations) {
		return `<main class="history-page">${headerHtml}<div class="empty-state">No usage for this period</div></main>`;
	}
	const totals = buildTotalUsage(usage);
	const chart = buildDailyUsageChart(usage, range, metric, locale, false, summary.scannedAt);
	const total = metric === 'tokens' ? usage.totalTokens : usage.totalGenerations;
	if (!total) {
		return `<main class="history-page">${headerHtml}${totals}${chart}<div class="usage-empty">Token counts unavailable for this period</div></main>`;
	}
	const scale = { metric, total };
	const modelSection = buildModelUsageSection(usage, scale);
	const projectSection = buildProjectUsageSection(usage, scale);
	const columns = modelSection || projectSection
		? `<div class="history-columns">${modelSection}${projectSection}</div>`
		: '';
	return `<main class="history-page">${headerHtml}${totals}${chart}${columns}</main>`;
}

function buildTotalUsage(usage: UsagePeriod, clickable = false): string {
	const tokens = usage.totalTokens;
	const metrics = [
		{ label: 'Tokens', value: tokens, display: tokens ? compactTokens.format(tokens) : '—' },
		{ label: 'Generations', value: usage.totalGenerations, display: usage.totalGenerations.toLocaleString() },
		{ label: 'Chats', value: usage.conversationCount, display: usage.conversationCount.toLocaleString() }
	];
	const cells = metrics.map(({ label, value, display }) => {
		const detail = display === '—' ? 'Token counts unavailable' : `${label}: ${value.toLocaleString()}`;
		return `<div title="${escapeHtml(detail)}"><strong>${display}</strong><span>${label}</span></div>`;
	}).join('');
	if (clickable) {
		return buildUsageTrigger('usage-totals', cells);
	}
	return `<div class="usage-totals">${cells}</div>`;
}

function buildUsageList<T>(entries: T[], renderRow: (entry: T) => string): string {
	const topRows = entries.slice(0, 3).map(renderRow).join('');
	const otherRows = entries.slice(3).map(renderRow).join('');
	if (!otherRows) { return topRows; }
	return `${topRows}<div class="usage-others-divider" role="separator"><span>Others</span></div>${otherRows}`;
}

function buildModelUsageSection(modelUsage: UsagePeriod, scale: UsageScale): string {
	const rows = buildUsageList(rankUsage(modelUsage.entries, scale.metric), entry =>
		buildUsageRowHtml(entry, scale, getModelUsageBarFillClass(entry))
	);
	return usageGroup('By model', rows);
}

function getProjectDisplayLabel(folder: string, depth: number): string {
	const parts: string[] = [];
	let current = folder;
	for (let i = 0; i < depth; i++) {
		const base = path.basename(current);
		const parent = path.dirname(current);
		if (!base || parent === current) {
			return folder;
		}
		parts.unshift(base);
		current = parent;
	}
	return parts.join('/');
}

function disambiguateProjectLabels(projects: ReadonlyArray<UsageCount & { name: string; path?: string }>): Map<UsageCount & { name: string; path?: string }, string> {
	const labels = new Map<UsageCount & { name: string; path?: string }, string>();
	const byName = new Map<string, Array<UsageCount & { name: string; path?: string }>>();
	for (const project of projects) {
		labels.set(project, project.name);
		const group = byName.get(project.name);
		if (group) {
			group.push(project);
		} else {
			byName.set(project.name, [project]);
		}
	}
	for (const group of byName.values()) {
		if (group.length < 2) { continue; }
		let pending = group.filter(project => Boolean(project.path));
		for (let depth = 2; pending.length > 1; depth++) {
			const candidates = new Map<string, typeof pending>();
			for (const project of pending) {
				const candidate = getProjectDisplayLabel(project.path!, depth);
				labels.set(project, candidate);
				const list = candidates.get(candidate);
				if (list) {
					list.push(project);
				} else {
					candidates.set(candidate, [project]);
				}
			}
			const nextPending: typeof pending = [];
			for (const [candidate, list] of candidates) {
				if (list.length > 1 && list.some(project => candidate !== project.path)) {
					nextPending.push(...list);
				}
			}
			pending = nextPending;
		}
	}
	return labels;
}

function buildProjectUsageSection(modelUsage: UsagePeriod, scale: UsageScale): string {
	if (!modelUsage.projects?.length) { return ''; }
	const ranked = rankUsage(modelUsage.projects, scale.metric);
	const labels = disambiguateProjectLabels(ranked);
	const rows = buildUsageList(ranked, project => {
		const { name, path: projectPath, ...usage } = project;
		return buildUsageRowHtml(
			{ label: labels.get(project) ?? name, tooltipLabel: projectPath ?? name, ...usage },
			scale,
			'model-usage-bar-fill--other'
		);
	});
	return usageGroup('By project', rows);
}
