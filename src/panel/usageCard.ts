import { CATEGORY_NAMES } from '../constants';
import { formatLocalDate } from '../formatter';
import {
	AbsoluteTimeFormat,
	ModelUsageEntry,
	ModelUsageSummary,
	UsageCardRange,
	UsageCardTheme,
	UsageCount,
	UsageDay,
	UsageMetric,
	UsagePeriod
} from '../types';
import { determineCategory, escapeHtml, totalTokenCount } from '../utils';

interface TokenRates {
	input: number;
	cached: number;
	output: number;
}

export interface UsageCardOptions {
	range: UsageCardRange;
	theme: UsageCardTheme;
	metric: UsageMetric;
	locale?: string;
	timeFormat: AbsoluteTimeFormat;
	planName?: string;
}

interface CardPalette {
	bg: string;
	surface: string;
	border: string;
	divider: string;
	textPrimary: string;
	textSecondary: string;
	textMuted: string;
	accent: string;
	gemini: string;
	other: string;
	cached: string;
	freshInput: string;
	output: string;
	barTrack: string;
}

const CARD_WIDTH = 800;
const CARD_HEIGHT = 460;

const CARD_RANGE_LABELS: Record<UsageCardRange, string> = {
	'7d': 'Last 7 days',
	'30d': 'Last 30 days',
	all: 'All time'
};

const COMPACT_NUMBER = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const CURRENCY_WHOLE = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const CURRENCY_DEC = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

const PALETTES: Record<UsageCardTheme, CardPalette> = {
	dark: {
		bg: '#111316',
		surface: '#181b20',
		border: '#272b33',
		divider: '#22262d',
		textPrimary: '#f2f4f7',
		textSecondary: '#a6aeb9',
		textMuted: '#68707c',
		accent: '#34d399',
		gemini: '#38bdf8',
		other: '#94a3b8',
		cached: '#34d399',
		freshInput: '#38bdf8',
		output: '#f59e0b',
		barTrack: '#22262e'
	},
	light: {
		bg: '#ffffff',
		surface: '#f5f6f8',
		border: '#d9dde3',
		divider: '#e5e8ed',
		textPrimary: '#111418',
		textSecondary: '#4b5563',
		textMuted: '#6b7280',
		accent: '#059669',
		gemini: '#0284c7',
		other: '#64748b',
		cached: '#059669',
		freshInput: '#0284c7',
		output: '#d97706',
		barTrack: '#e5e8ed'
	}
};

export function isUsageCardRange(value: unknown): value is UsageCardRange {
	return value === '7d' || value === '30d' || value === 'all';
}

export function isUsageCardTheme(value: unknown): value is UsageCardTheme {
	return value === 'dark' || value === 'light';
}

function getModelTokenRates(label: string): TokenRates {
	const lower = label.toLowerCase();
	if (lower.includes('flash')) {
		return { input: 0.3, cached: 0.075, output: 2.5 };
	}
	if (lower.includes('gemini')) {
		return { input: 1.25, cached: 0.3125, output: 10 };
	}
	if (lower.includes('opus')) {
		return { input: 15, cached: 1.5, output: 75 };
	}
	if (lower.includes('haiku')) {
		return { input: 0.8, cached: 0.08, output: 4 };
	}
	if (lower.includes('sonnet') || lower.includes('claude')) {
		return { input: 3, cached: 0.3, output: 15 };
	}
	if (lower.includes('gpt')) {
		return { input: 1.5, cached: 0.375, output: 6 };
	}
	return { input: 1.25, cached: 0.3125, output: 10 };
}

function estimateApiValue(entries: ReadonlyArray<ModelUsageEntry>): number | null {
	let hasTokens = false;
	let totalCost = 0;
	for (const entry of entries) {
		const tokens = entry.tokens;
		if (!tokens) { continue; }
		hasTokens = true;
		const rates = getModelTokenRates(entry.label || entry.model);
		totalCost +=
			(tokens.input * rates.input +
				tokens.cached * rates.cached +
				tokens.output * rates.output) /
			1_000_000;
	}
	return hasTokens ? totalCost : null;
}

function formatApiValue(cost: number | null): string {
	if (cost === null || !Number.isFinite(cost)) { return '—'; }
	if (cost >= 100) { return CURRENCY_WHOLE.format(cost); }
	return CURRENCY_DEC.format(cost);
}

function truncateText(text: string, maxChars: number): string {
	if (text.length <= maxChars) { return text; }
	return `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function formatHourLabel(hour: number, timeFormat: AbsoluteTimeFormat): string {
	if (timeFormat === '12h') {
		const suffix = hour >= 12 ? 'PM' : 'AM';
		const h12 = hour % 12 || 12;
		return `${h12} ${suffix}`;
	}
	return `${String(hour).padStart(2, '0')}:00`;
}

function computePeakHour(usage: UsagePeriod, useTokens: boolean, timeFormat: AbsoluteTimeFormat): { value: string; sub: string } {
	const hours = usage.hours;
	if (!hours || hours.length !== 24) {
		return { value: '—', sub: 'no time data' };
	}
	let bestHour = -1;
	let bestVal = 0;
	let totalVal = 0;
	for (let h = 0; h < 24; h++) {
		const v = useTokens ? hours[h].tokens : hours[h].generations;
		totalVal += v;
		if (v > bestVal) {
			bestVal = v;
			bestHour = h;
		}
	}
	if (bestHour < 0 || totalVal <= 0) {
		return { value: '—', sub: 'no time data' };
	}
	return {
		value: formatHourLabel(bestHour, timeFormat),
		sub: `${Math.round((bestVal / totalVal) * 100)}% of total`
	};
}

function getActiveDayTimes(days: ReadonlyArray<UsageDay>): { keys: Set<string>; sorted: number[] } {
	const keys = new Set<string>();
	const sorted: number[] = [];
	for (const day of days) {
		if (day.generations > 0 || day.tokens > 0) {
			const d = new Date(day.day);
			d.setHours(0, 0, 0, 0);
			const key = formatLocalDate(d);
			if (!keys.has(key)) {
				keys.add(key);
				sorted.push(d.getTime());
			}
		}
	}
	sorted.sort((a, b) => a - b);
	return { keys, sorted };
}

function computeStreak(days: ReadonlyArray<UsageDay>, anchorTimestamp: number): { value: string; sub: string; activeCount: number } {
	const { keys, sorted } = getActiveDayTimes(days);
	if (!sorted.length) {
		return { value: '0d', sub: 'no activity', activeCount: 0 };
	}
	let longest = 1;
	let run = 1;
	for (let i = 1; i < sorted.length; i++) {
		const prev = new Date(sorted[i - 1]);
		prev.setDate(prev.getDate() + 1);
		prev.setHours(0, 0, 0, 0);
		if (prev.getTime() === sorted[i]) {
			run++;
			if (run > longest) { longest = run; }
		} else {
			run = 1;
		}
	}
	let current = 0;
	const cursor = new Date(anchorTimestamp);
	cursor.setHours(0, 0, 0, 0);
	if (!keys.has(formatLocalDate(cursor))) {
		cursor.setDate(cursor.getDate() - 1);
	}
	while (keys.has(formatLocalDate(cursor))) {
		current++;
		cursor.setDate(cursor.getDate() - 1);
	}
	const sub = current > 0
		? (current === longest ? 'current best' : `${current}d current`)
		: `${sorted.length} active ${sorted.length === 1 ? 'day' : 'days'}`;
	return { value: `${longest}d`, sub, activeCount: sorted.length };
}

function usageMetricValue(entry: UsageCount, metric: UsageMetric): number {
	return metric === 'generations' ? entry.count : totalTokenCount(entry.tokens);
}

function buildMiniSeries(usage: UsagePeriod, range: UsageCardRange, anchorTimestamp: number): UsageDay[] {
	if (range === 'all') { return []; }
	const byDate = new Map<string, UsageDay>();
	for (const entry of usage.days ?? []) {
		byDate.set(formatLocalDate(new Date(entry.day)), entry);
	}
	const count = range === '7d' ? 7 : 30;
	const end = new Date(anchorTimestamp);
	end.setHours(0, 0, 0, 0);
	const start = new Date(end);
	start.setDate(end.getDate() - (count - 1));
	const series: UsageDay[] = [];
	const cursor = new Date(start);
	for (let i = 0; i < count; i++) {
		series.push(byDate.get(formatLocalDate(cursor)) ?? { day: cursor.getTime(), tokens: 0, generations: 0 });
		cursor.setDate(cursor.getDate() + 1);
		cursor.setHours(0, 0, 0, 0);
	}
	return series;
}

function buildDateSpanLabel(range: UsageCardRange, usage: UsagePeriod, anchorTimestamp: number, locale?: string): string {
	const fmt = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' });
	const end = new Date(anchorTimestamp);
	if (range === 'all') {
		const firstDay = usage.days?.find(d => d.day > 0)?.day;
		if (!firstDay) {
			return `As of ${fmt.format(end)}`;
		}
		const start = new Date(firstDay);
		const startFmt = new Intl.DateTimeFormat(locale, {
			month: 'short',
			day: 'numeric',
			...(start.getFullYear() !== end.getFullYear() ? { year: 'numeric' } : {})
		});
		return `${startFmt.format(start)} – ${fmt.format(end)}`;
	}
	const daysBack = range === '7d' ? 6 : 29;
	const start = new Date(end);
	start.setDate(end.getDate() - daysBack);
	const startFmt = new Intl.DateTimeFormat(locale, {
		month: 'short',
		day: 'numeric',
		...(start.getFullYear() !== end.getFullYear() ? { year: 'numeric' } : {})
	});
	return `${startFmt.format(start)} – ${fmt.format(end)}`;
}

function buildTokenBreakdownSection(
	usage: UsagePeriod,
	palette: CardPalette
): string {
	const totals = usage.tokenBreakdown;
	const x = 40;
	const width = 720;
	if (!totals) {
		return [
			`<text x="${x}" y="204" font-size="10" font-weight="600" letter-spacing="1.2" fill="${palette.textMuted}">TOKEN BREAKDOWN</text>`,
			`<text x="${x}" y="232" font-size="12" fill="${palette.textSecondary}">Token counts unavailable for this period</text>`
		].join('');
	}

	const sum = totals.cached + totals.input + totals.output;
	if (sum <= 0) {
		return [
			`<text x="${x}" y="204" font-size="10" font-weight="600" letter-spacing="1.2" fill="${palette.textMuted}">TOKEN BREAKDOWN</text>`,
			`<text x="${x}" y="232" font-size="12" fill="${palette.textSecondary}">No token data recorded</text>`
		].join('');
	}

	const cachedW = Math.round((totals.cached / sum) * width);
	const inputW = Math.round((totals.input / sum) * width);
	const outputW = Math.max(0, width - cachedW - inputW);
	const inputTotal = totals.input + totals.cached;
	const cacheHit = inputTotal > 0 ? Math.round((totals.cached / inputTotal) * 100) : 0;

	const pct = (v: number) => `${Math.round((v / sum) * 100)}%`;
	const items = [
		{ color: palette.cached, label: 'Cached', value: COMPACT_NUMBER.format(totals.cached), extra: pct(totals.cached) },
		{ color: palette.freshInput, label: 'Input', value: COMPACT_NUMBER.format(totals.input), extra: pct(totals.input) },
		{ color: palette.output, label: 'Output', value: COMPACT_NUMBER.format(totals.output), extra: pct(totals.output) },
		{ color: palette.textMuted, label: 'Thinking', value: COMPACT_NUMBER.format(totals.thinking), extra: 'in output' }
	];

	const colW = width / 4;
	const legendHtml = items.map((item, idx) => {
		const ix = x + idx * colW;
		return [
			`<rect x="${ix}" y="236" width="8" height="8" rx="2" fill="${item.color}"/>`,
			`<text x="${ix + 14}" y="244" font-size="11" font-weight="500" fill="${palette.textSecondary}">${item.label}</text>`,
			`<text x="${ix + 68}" y="244" font-size="11" font-weight="700" fill="${palette.textPrimary}">${item.value}</text>`,
			`<text x="${ix + 112}" y="244" font-size="10" font-weight="500" fill="${palette.textMuted}">${item.extra}</text>`
		].join('');
	}).join('');

	return [
		`<text x="${x}" y="203" font-size="10" font-weight="600" letter-spacing="1.2" fill="${palette.textMuted}">TOKEN BREAKDOWN</text>`,
		`<text x="${x + width}" y="203" text-anchor="end" font-size="11" font-weight="600" fill="${palette.accent}">Cache hit ${cacheHit}%</text>`,
		'<clipPath id="tokBarClip"><rect x="40" y="214" width="720" height="8" rx="4"/></clipPath>',
		`<rect x="${x}" y="214" width="${width}" height="8" rx="4" fill="${palette.barTrack}"/>`,
		'<g clip-path="url(#tokBarClip)">',
		cachedW > 0 ? `<rect x="${x}" y="214" width="${cachedW}" height="8" fill="${palette.cached}"/>` : '',
		inputW > 0 ? `<rect x="${x + cachedW}" y="214" width="${inputW}" height="8" fill="${palette.freshInput}"/>` : '',
		outputW > 0 ? `<rect x="${x + cachedW + inputW}" y="214" width="${outputW}" height="8" fill="${palette.output}"/>` : '',
		'</g>',
		legendHtml
	].join('');
}

function buildTopModelsSection(
	usage: UsagePeriod,
	metric: UsageMetric,
	scaleTotal: number,
	palette: CardPalette
): string {
	const x = 40;
	const width = 340;
	const ranked = [...usage.entries]
		.filter(e => usageMetricValue(e, metric) > 0)
		.sort((a, b) => usageMetricValue(b, metric) - usageMetricValue(a, metric))
		.slice(0, 3);

	if (!ranked.length) {
		return [
			`<text x="${x}" y="290" font-size="10" font-weight="600" letter-spacing="1.2" fill="${palette.textMuted}">TOP MODELS</text>`,
			`<text x="${x}" y="322" font-size="12" fill="${palette.textSecondary}">No model data recorded</text>`
		].join('');
	}

	const rows = ranked.map((entry, idx) => {
		const y = 314 + idx * 36;
		const val = usageMetricValue(entry, metric);
		const share = scaleTotal > 0 ? Math.round((val / scaleTotal) * 100) : 0;
		const barW = Math.max(4, Math.round((share / 100) * width));
		const isGemini = determineCategory(entry.model) === CATEGORY_NAMES.GEMINI;
		const fill = isGemini ? palette.gemini : palette.other;
		const level = entry.thinkingLevel.trim();
		const maxModelChars = level ? Math.max(10, 26 - level.length) : 26;
		const name = truncateText(entry.model || entry.label, maxModelChars);
		const levelSpan = level
			? `<tspan font-size="10" font-weight="500" fill="${palette.textMuted}">  ${escapeHtml(level)}</tspan>`
			: '';
		const valLabel = metric === 'tokens' ? COMPACT_NUMBER.format(val) : val.toLocaleString();
		return [
			`<text x="${x}" y="${y}" font-size="12" font-weight="600" fill="${palette.textPrimary}">${escapeHtml(name)}${levelSpan}</text>`,
			`<text x="${x + width}" y="${y}" text-anchor="end" font-size="11" font-weight="600" fill="${palette.textSecondary}">${escapeHtml(valLabel)} <tspan fill="${palette.textMuted}" font-weight="500">${share}%</tspan></text>`,
			`<rect x="${x}" y="${y + 7}" width="${width}" height="4" rx="2" fill="${palette.barTrack}"/>`,
			`<rect x="${x}" y="${y + 7}" width="${barW}" height="4" rx="2" fill="${fill}"/>`
		].join('');
	}).join('');

	return `<text x="${x}" y="290" font-size="10" font-weight="600" letter-spacing="1.2" fill="${palette.textMuted}">TOP MODELS</text>${rows}`;
}

function buildActivitySection(
	usage: UsagePeriod,
	options: UsageCardOptions,
	useTokens: boolean,
	anchorTimestamp: number,
	streak: { value: string; sub: string; activeCount: number },
	palette: CardPalette
): string {
	const x = 420;
	const width = 340;
	const peakHour = computePeakHour(usage, useTokens, options.timeFormat);
	const divisor = streak.activeCount > 0 ? streak.activeCount : 1;
	const datedTotal = (usage.days ?? []).reduce((sum, day) => sum + (useTokens ? day.tokens : day.generations), 0);
	const avgRaw = datedTotal / divisor;
	const avgValue = streak.activeCount > 0
		? (useTokens ? COMPACT_NUMBER.format(avgRaw) : Math.round(avgRaw).toLocaleString())
		: '—';

	const kpis = [
		{ label: 'PEAK HOUR', value: peakHour.value, sub: peakHour.sub },
		{ label: 'STREAK', value: streak.value, sub: streak.sub },
		{ label: 'AVG / DAY', value: avgValue, sub: `${streak.activeCount} active ${streak.activeCount === 1 ? 'day' : 'days'}` }
	];
	const kpiW = width / 3;
	const kpiHtml = kpis.map((kpi, idx) => {
		const kx = x + idx * kpiW;
		return [
			`<text x="${kx}" y="313" font-size="9" font-weight="600" letter-spacing="0.9" fill="${palette.textMuted}">${kpi.label}</text>`,
			`<text x="${kx}" y="335" font-size="18" font-weight="700" fill="${palette.textPrimary}">${escapeHtml(kpi.value)}</text>`,
			`<text x="${kx}" y="349" font-size="10" font-weight="500" fill="${palette.textMuted}">${escapeHtml(kpi.sub)}</text>`
		].join('');
	}).join('');

	let bottomViz: string;
	if (options.range !== 'all') {
		const series = buildMiniSeries(usage, options.range, anchorTimestamp);
		const values = series.map(d => (useTokens ? d.tokens : d.generations));
		const maxVal = Math.max(1, ...values);
		const count = series.length;
		const gap = count <= 7 ? 6 : 3;
		const barW = (width - gap * (count - 1)) / count;
		const maxH = 34;
		const baseY = 400;
		const bars = values.map((val, i) => {
			const h = val > 0 ? Math.max(3, Math.round((val / maxVal) * maxH)) : 2;
			const bx = +(x + i * (barW + gap)).toFixed(1);
			const by = baseY - h;
			const fill = val > 0 ? palette.accent : palette.barTrack;
			const opacity = val > 0 ? (0.4 + 0.6 * (val / maxVal)).toFixed(2) : '1';
			return `<rect x="${bx}" y="${by}" width="${barW.toFixed(1)}" height="${h}" rx="1.5" fill="${fill}" fill-opacity="${opacity}"/>`;
		}).join('');
		bottomViz = bars;
	} else {
		let geminiTotal = 0;
		let otherTotal = 0;
		for (const entry of usage.entries) {
			const v = usageMetricValue(entry, useTokens ? 'tokens' : 'generations');
			if (determineCategory(entry.model) === CATEGORY_NAMES.GEMINI) {
				geminiTotal += v;
			} else {
				otherTotal += v;
			}
		}
		const total = useTokens ? usage.totalTokens : usage.totalGenerations;
		const unknown = total - geminiTotal - otherTotal;
		const share = (value: number) => total > 0 ? Math.round(value / total * 100) : 0;
		const mixLabel = [`Gemini ${share(geminiTotal)}%`, `Other ${share(otherTotal)}%`];
		if (unknown > 0) { mixLabel.push(`Unknown ${share(unknown)}%`); }
		const gemW = total > 0 ? width * geminiTotal / total : 0;
		const othW = total > 0 ? width * otherTotal / total : 0;
		bottomViz = [
			`<text x="${x}" y="372" font-size="10" font-weight="600" letter-spacing="0.8" fill="${palette.textMuted}">MODEL MIX</text>`,
			`<text x="${x + width}" y="372" text-anchor="end" font-size="10" font-weight="600" fill="${palette.textSecondary}">${mixLabel.join('  ·  ')}</text>`,
			'<clipPath id="mixBarClip"><rect x="420" y="382" width="340" height="8" rx="4"/></clipPath>',
			`<rect x="${x}" y="382" width="${width}" height="8" rx="4" fill="${palette.barTrack}"/>`,
			'<g clip-path="url(#mixBarClip)">',
			gemW > 0 ? `<rect x="${x}" y="382" width="${gemW}" height="8" fill="${palette.gemini}"/>` : '',
			othW > 0 ? `<rect x="${x + gemW}" y="382" width="${othW}" height="8" fill="${palette.other}"/>` : '',
			'</g>'
		].join('');
	}

	return `<text x="${x}" y="290" font-size="10" font-weight="600" letter-spacing="1.2" fill="${palette.textMuted}">ACTIVITY</text>${kpiHtml}${bottomViz}`;
}

export function buildUsageCardSvg(summary: ModelUsageSummary, options: UsageCardOptions): string {
	const palette = PALETTES[options.theme];
	const usage = summary.ranges[options.range];
	const useTokens = options.metric === 'tokens' && usage.totalTokens > 0;
	const effectiveMetric: UsageMetric = useTokens ? 'tokens' : 'generations';
	const scaleTotal = useTokens ? usage.totalTokens : usage.totalGenerations;
	const heroValue = useTokens
		? COMPACT_NUMBER.format(usage.totalTokens)
		: usage.totalGenerations.toLocaleString();
	const heroUnit = useTokens ? 'tokens' : 'generations';
	const streak = computeStreak(usage.days ?? [], summary.scannedAt);
	const heroMeta = useTokens
		? `${usage.totalGenerations.toLocaleString()} ${usage.totalGenerations === 1 ? 'generation' : 'generations'}  ·  ${usage.conversationCount.toLocaleString()} ${usage.conversationCount === 1 ? 'chat' : 'chats'}  ·  ${streak.activeCount} active ${streak.activeCount === 1 ? 'day' : 'days'}`
		: `${usage.conversationCount.toLocaleString()} ${usage.conversationCount === 1 ? 'chat' : 'chats'}  ·  ${streak.activeCount} active ${streak.activeCount === 1 ? 'day' : 'days'}`;

	const apiValue = estimateApiValue(usage.entries);
	const dateSpan = buildDateSpanLabel(options.range, usage, summary.scannedAt, options.locale);
	const rangeLabel = CARD_RANGE_LABELS[options.range].toUpperCase();
	const planLabel = options.planName ? truncateText(options.planName.toUpperCase(), 24) : '';
	const fontFamily = '-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif';

	const breakdownHtml = buildTokenBreakdownSection(usage, palette);
	const modelsHtml = buildTopModelsSection(usage, effectiveMetric, scaleTotal, palette);
	const activityHtml = buildActivitySection(usage, options, useTokens, summary.scannedAt, streak, palette);

	return [
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" font-family="${fontFamily}">`,
		`<rect x="0.5" y="0.5" width="${CARD_WIDTH - 1}" height="${CARD_HEIGHT - 1}" rx="14" fill="${palette.bg}" stroke="${palette.border}" stroke-width="1"/>`,
		'<g transform="translate(40,30)">',
		`<rect x="0" y="0" width="18" height="18" rx="4" fill="${palette.accent}"/>`,
		`<rect x="3.5" y="9" width="2.5" height="5.5" rx="0.8" fill="${palette.bg}"/>`,
		`<rect x="7.75" y="6" width="2.5" height="8.5" rx="0.8" fill="${palette.bg}"/>`,
		`<rect x="12" y="3.5" width="2.5" height="11" rx="0.8" fill="${palette.bg}"/>`,
		`<text x="26" y="13.5" font-size="12" font-weight="800" letter-spacing="1.4" fill="${palette.textPrimary}">AG USAGE</text>`,
		planLabel ? `<text x="108" y="13.5" font-size="10" font-weight="600" letter-spacing="0.8" fill="${palette.textMuted}">/  ${escapeHtml(planLabel)}</text>` : '',
		'</g>',
		`<text x="760" y="43.5" text-anchor="end" font-size="10" font-weight="600" letter-spacing="0.8" fill="${palette.textMuted}">${escapeHtml(dateSpan)}  ·  <tspan fill="${palette.textSecondary}">${escapeHtml(rangeLabel)}</tspan></text>`,
		`<line x1="40" y1="64" x2="760" y2="64" stroke="${palette.divider}" stroke-width="1"/>`,
		`<text x="40" y="132" font-size="54" font-weight="800" letter-spacing="-1.8" fill="${palette.textPrimary}">${escapeHtml(heroValue)} <tspan font-size="16" font-weight="600" letter-spacing="0.4" fill="${palette.textMuted}">${heroUnit}</tspan></text>`,
		`<text x="40" y="156" font-size="12" font-weight="500" fill="${palette.textSecondary}">${escapeHtml(heroMeta)}</text>`,
		`<text x="760" y="96" text-anchor="end" font-size="10" font-weight="600" letter-spacing="1.1" fill="${palette.textMuted}">EST. API VALUE</text>`,
		`<text x="760" y="132" text-anchor="end" font-size="38" font-weight="700" letter-spacing="-1" fill="${palette.accent}">${escapeHtml(formatApiValue(apiValue))}</text>`,
		`<text x="760" y="156" text-anchor="end" font-size="11" font-weight="500" fill="${palette.textMuted}">${apiValue !== null ? 'at public API rates' : 'no token data'}</text>`,
		`<line x1="40" y1="176" x2="760" y2="176" stroke="${palette.divider}" stroke-width="1"/>`,
		breakdownHtml,
		`<line x1="40" y1="262" x2="760" y2="262" stroke="${palette.divider}" stroke-width="1"/>`,
		modelsHtml,
		`<line x1="400" y1="280" x2="400" y2="402" stroke="${palette.divider}" stroke-width="1"/>`,
		activityHtml,
		`<line x1="40" y1="420" x2="760" y2="420" stroke="${palette.divider}" stroke-width="1"/>`,
		`<text x="760" y="440" text-anchor="end" font-size="10" font-weight="500" fill="${palette.textMuted}">github.com/crsxmilitaru/ag-usage</text>`,
		'</svg>'
	].join('');
}

export function buildUsageCardPanelBody(
	summary: ModelUsageSummary | null,
	options: UsageCardOptions
): string {
	const rangeOptions = (Object.entries(CARD_RANGE_LABELS) as Array<[UsageCardRange, string]>).map(([key, label]) =>
		`<option value="${key}"${options.range === key ? ' selected' : ''}>${label}</option>`
	).join('');

	const themeOptions = [
		`<option value="dark"${options.theme === 'dark' ? ' selected' : ''}>Dark</option>`,
		`<option value="light"${options.theme === 'light' ? ' selected' : ''}>Light</option>`
	].join('');

	const hasData = Boolean(summary?.ranges.all.totalGenerations && summary.ranges[options.range].totalGenerations);
	const exportActions = hasData
		? [
			'<button type="button" class="usage-card-header-btn usage-card-btn-primary" data-card-export="png">Export PNG</button>',
			'<button type="button" class="usage-card-header-btn" data-card-export="svg">Export SVG</button>',
			'<button type="button" class="usage-card-header-btn" data-card-export="copy" data-copy-label="Copy SVG">Copy SVG</button>'
		].join('')
		: '';

	const headerHtml = [
		'<header class="history-page-header">',
		'<div class="history-page-title-wrap"><h1 class="history-page-title">Usage Card</h1></div>',
		'<div class="usage-card-controls">',
		`<div class="usage-filter"><select class="usage-range" data-card-range aria-label="Card time range">${rangeOptions}</select><svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg></div>`,
		`<div class="usage-filter"><select class="usage-range" data-card-theme aria-label="Card theme">${themeOptions}</select><svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg></div>`,
		exportActions,
		'</div>',
		'</header>'
	].join('');

	if (!summary?.ranges.all.totalGenerations) {
		return `<main class="history-page">${headerHtml}<div class="empty-state">No usage data recorded yet</div></main>`;
	}

	if (!summary.ranges[options.range].totalGenerations) {
		return `<main class="history-page">${headerHtml}<div class="empty-state">No usage for this period</div></main>`;
	}

	const svg = buildUsageCardSvg(summary, options);
	const noteHtml = '<p class="usage-card-note">Estimated API value uses approximate public per-token rates (fresh input, cached input, and output including thinking).</p>';

	return `<main class="history-page">${headerHtml}<div class="usage-card-preview">${svg}</div>${noteHtml}</main>`;
}
