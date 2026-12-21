import * as vscode from 'vscode';
import {
	BUCKET_OPACITY,
	CATEGORY_ORDER,
	CONFIG_NAMESPACE,
	EXTENSION_TITLE,
	MODELS_COLORS,
	OPEN_PANEL_COMMAND,
	OPEN_PANEL_SETTINGS_COMMAND,
	OPEN_SUPPORT_DIALOG_COMMAND,
	SVG_CONFIG,
	THEME_COLORS
} from './constants';
import {
	formatQuotaPercent,
	formatRemainingTimeSeparate,
	formatStatusBarText,
	getAbsoluteTimeFormat,
	RemainingTimeFormatOptions,
	resolveLocale
} from './formatter';
import {
	buildResetTimelineModel,
	formatShortWeekday,
	getCategoryColorKey,
	ResetTimelineModel
} from './timeline';
import { QuotaGroup, ResetTimeDisplayMode, UsageStatistics } from './types';
import { escapeHtml, getProgressStopIndex, isNotStartedQuota, isWeeklyLimitReached, sortQuotaBuckets } from './utils';

const LAYOUT = {
	cardPadding: 6,
	cardRadius: 10,
	textStyleStart: 'text-anchor="start" dominant-baseline="middle" font-family="system-ui, sans-serif"',
	textStyleEnd: 'text-anchor="end" dominant-baseline="middle" font-family="system-ui, sans-serif"'
} as const;

const CARD_METRICS = {
	cardHeight: 148,
	svgHeight: 164,
	paddingLeft: 12,
	paddingRight: 12,
	headerY: 22,
	bodyY: 72,
	barY: 120,
	barHeight: 5,
	barRadius: 2.5,
	bucketRowHeight: 50,
	bucketRowGap: 8,
	timelineCardHeight: 86,
	timelineGap: 8
} as const;

const FONT_SIZE = {
	xs: 10,
	md: 14,
	lg: 16,
	xl: 18,
	xxl: 24
} as const;

const OPACITY = {
	low: 0.4,
	medium: 0.6,
	high: 0.8
} as const;

const MAX_GROUPS_VALIDATION = 100;

type ThemeColors = typeof THEME_COLORS.dark;

interface CategorySvgOptions {
	category: string;
	group: QuotaGroup;
	xPosition: number;
	colors: ThemeColors;
	plan: string | undefined;
	now: number;
	timeFormatOptions: RemainingTimeFormatOptions;
}

function isLightColorTheme(): boolean {
	const { kind } = vscode.window.activeColorTheme;
	return kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight;
}

function getThemeColors(isLight: boolean): ThemeColors {
	return isLight ? THEME_COLORS.light : THEME_COLORS.dark;
}

function getModelCategoryColor(category: string, isLight: boolean, fallback: string): string {
	const colorKey = getCategoryColorKey(category);
	if (!colorKey) {
		return fallback;
	}
	const palette = isLight ? MODELS_COLORS.light : MODELS_COLORS.dark;
	return palette[colorKey];
}

function getBarColor(percentage: number, colors: ThemeColors): string {
	return colors.progress[getProgressStopIndex(percentage)];
}

function isValidQuotaGroup(value: unknown): value is QuotaGroup {
	if (!value || typeof value !== 'object') { return false; }
	const g = value as Record<string, unknown>;
	return typeof g.quota === 'number' && Number.isFinite(g.quota) &&
		(g.resetTime === null || (typeof g.resetTime === 'number' && Number.isFinite(g.resetTime)));
}

function isValidUsageStatistics(data: unknown): data is UsageStatistics {
	if (!data || typeof data !== 'object') { return false; }
	const d = data as Record<string, unknown>;
	if (!d.groups || typeof d.groups !== 'object') { return false; }
	const groupValues = Object.values(d.groups);
	return groupValues.length <= MAX_GROUPS_VALIDATION && groupValues.every(isValidQuotaGroup);
}

function buildProgressBarSvg(
	barX: number,
	barW: number,
	percentage: number,
	barColor: string,
	colors: ThemeColors,
	customBarY?: number,
	customBarHeight?: number
): string {
	const { barY: defaultBarY, barHeight: defaultBarHeight, barRadius } = CARD_METRICS;
	const barY = customBarY ?? defaultBarY;
	const barHeight = customBarHeight ?? defaultBarHeight;
	const elements: string[] = [
		`<rect x="${barX.toFixed(1)}" y="${barY.toFixed(1)}" rx="${barRadius}" width="${barW.toFixed(1)}" height="${barHeight}" fill="${colors.barBackground}"/>`
	];

	if (percentage > 0) {
		const fillWidth = ((percentage / 100) * barW).toFixed(1);
		elements.push(`<rect x="${barX.toFixed(1)}" y="${barY.toFixed(1)}" rx="${barRadius}" width="${fillWidth}" height="${barHeight}" fill="${barColor}"/>`);
	}

	return elements.join('\n\t\t');
}

function getBucketBoxLayout(cardX: number, cardW: number, contentX: number, contentXEnd: number, contentW: number, rowIndex: number) {
	const { bucketRowHeight, bucketRowGap } = CARD_METRICS;
	const boxX = cardX + 6;
	const boxW = cardW - 12;
	const boxY = 32 + rowIndex * (bucketRowHeight + bucketRowGap);
	const itemInset = 4;

	return {
		boxX,
		boxW,
		boxY,
		bucketRowHeight,
		labelY: boxY + 13,
		percentY: boxY + 28,
		barY: boxY + 39,
		barHeight: 5,
		itemX: contentX + itemInset,
		itemXEnd: contentXEnd - itemInset,
		itemW: contentW - (itemInset * 2)
	};
}

function buildNotApplicableBucketSvg(options: {
	cardX: number;
	cardW: number;
	contentX: number;
	contentXEnd: number;
	contentW: number;
	colors: ThemeColors;
	index?: number;
}): string {
	const { cardX, cardW, contentX, contentXEnd, contentW, colors, index = 0 } = options;
	const { barRadius } = CARD_METRICS;
	const { textStyleEnd } = LAYOUT;
	const box = getBucketBoxLayout(cardX, cardW, contentX, contentXEnd, contentW, index);

	return `
		<g opacity="0.4">
			<rect x="${box.boxX}" y="${box.boxY}" rx="6" width="${box.boxW}" height="${box.bucketRowHeight}" fill="${colors.text}" fill-opacity="${BUCKET_OPACITY.defaultBg}" stroke="${colors.cardBorder}" stroke-opacity="${BUCKET_OPACITY.defaultBorder}" stroke-width="1"/>
			<text x="${box.itemXEnd}" y="${box.labelY}" fill="${colors.text}" fill-opacity="${OPACITY.medium}" ${textStyleEnd} font-size="11" font-weight="650">5h</text>
			<text x="${box.itemXEnd}" y="${box.percentY}" fill="${colors.text}" fill-opacity="${OPACITY.medium}" ${textStyleEnd} font-size="11" font-weight="600">Not applicable</text>
			<rect x="${box.itemX.toFixed(1)}" y="${box.barY.toFixed(1)}" rx="${barRadius}" width="${box.itemW.toFixed(1)}" height="${box.barHeight}" fill="${colors.barBackground}"/>
		</g>`;
}

function formatTimerDisplayText(timer: ReturnType<typeof formatRemainingTimeSeparate>): string {
	const prefix = timer.isAbsolute || timer.diffMs <= 0 ? '' : '~';
	return `${prefix}${escapeHtml(timer.relativeText)}`;
}

function buildCategorySvg(options: CategorySvgOptions): string {
	const { category, group, xPosition, colors, plan, now, timeFormatOptions } = options;
	const { columnWidth } = SVG_CONFIG;
	const { cardPadding, cardRadius, textStyleStart, textStyleEnd } = LAYOUT;
	const { cardHeight, paddingLeft, paddingRight, headerY, bodyY } = CARD_METRICS;

	const percentage = formatQuotaPercent(group.quota);
	const barColor = getBarColor(percentage, colors);
	const label = escapeHtml(category).toUpperCase();
	const resetMs = typeof group.resetTime === 'number' ? group.resetTime - now : 0;
	const weeklyLimitReached = typeof group.resetTime === 'number' && isWeeklyLimitReached(percentage, resetMs, plan);

	const cardX = xPosition + cardPadding;
	const cardW = columnWidth - (cardPadding * 2);
	const contentX = cardX + paddingLeft;
	const contentXEnd = cardX + cardW - paddingRight;
	const contentW = cardW - paddingLeft - paddingRight;

	let svg = `
		<rect x="${cardX}" y="${cardPadding}" rx="${cardRadius}" width="${cardW}" height="${cardHeight}" fill="${colors.cardFill}" stroke="${colors.cardBorder}" stroke-width="1"/>
		<text x="${contentX}" y="${headerY}" fill="${colors.text}" fill-opacity="${OPACITY.medium}" ${textStyleStart} font-size="${FONT_SIZE.xs}" font-weight="700" letter-spacing="1px">${label}</text>`;

	if (group.buckets?.length) {
		const sortedBuckets = sortQuotaBuckets(group.buckets);
		const weeklyBucket = sortedBuckets.find(b => b.window.toLowerCase() === 'weekly');
		const isWeeklyDepleted = weeklyBucket !== undefined && formatQuotaPercent(weeklyBucket.quota) === 0;
		const has5hBucket = sortedBuckets.some(b => b.window.toLowerCase() === '5h');

		if (!has5hBucket) {
			svg += buildNotApplicableBucketSvg({
				cardX,
				cardW,
				contentX,
				contentXEnd,
				contentW,
				colors,
				index: 0
			});
		}

		sortedBuckets.slice(0, !has5hBucket ? 1 : 2).forEach((bucket, index) => {
			const rowIndex = !has5hBucket ? index + 1 : index;
			const bucketPercentage = formatQuotaPercent(bucket.quota);
			const bucketColor = getBarColor(bucketPercentage, colors);
			const isWeekly = bucket.window.toLowerCase() === 'weekly';
			const bucketLabel = isWeekly ? 'Weekly' : bucket.window.toLowerCase() === '5h' ? '5h' : bucket.displayName;
			const box = getBucketBoxLayout(cardX, cardW, contentX, contentXEnd, contentW, rowIndex);

			const fillOpacity = isWeekly ? BUCKET_OPACITY.weeklyBg : BUCKET_OPACITY.defaultBg;
			const strokeOpacity = isWeekly ? BUCKET_OPACITY.weeklyBorder : BUCKET_OPACITY.defaultBorder;
			const isDisabled = !isWeekly && isWeeklyDepleted;

			if (isDisabled) {
				svg += `
		<g opacity="0.4">`;
			}

			svg += `
		<rect x="${box.boxX}" y="${box.boxY}" rx="6" width="${box.boxW}" height="${box.bucketRowHeight}" fill="${colors.text}" fill-opacity="${fillOpacity}" stroke="${colors.cardBorder}" stroke-opacity="${strokeOpacity}" stroke-width="1"/>`;

			svg += `
		<text x="${box.itemX}" y="${box.percentY}" fill="${bucketColor}" ${textStyleStart} font-size="${FONT_SIZE.xl}" font-weight="800">${bucketPercentage}%</text>`;

			svg += `
		<text x="${box.itemXEnd}" y="${box.labelY}" fill="${colors.text}" fill-opacity="${OPACITY.medium}" ${textStyleEnd} font-size="11" font-weight="650">${escapeHtml(bucketLabel)}</text>`;

			let resetSvg: string | null = null;
			if (typeof bucket.resetTime === 'number') {
				const bucketResetMs = bucket.resetTime - now;
				if (isNotStartedQuota(bucketPercentage, bucketResetMs)) {
					resetSvg = `<tspan fill-opacity="${OPACITY.medium}">Not started</tspan>`;
				} else {
					const timer = formatRemainingTimeSeparate(bucket.resetTime, now, timeFormatOptions);
					const relText = escapeHtml(timer.relativeText);
					const absText = timer.absoluteText ? escapeHtml(timer.absoluteText) : null;

					if (absText) {
						resetSvg = `<tspan fill-opacity="${OPACITY.high}">${relText}</tspan><tspan fill-opacity="${OPACITY.medium}"> (${absText})</tspan>`;
					} else {
						resetSvg = `<tspan fill-opacity="${OPACITY.high}">${relText}</tspan>`;
					}
				}
			} else if (isNotStartedQuota(bucketPercentage, null)) {
				resetSvg = `<tspan fill-opacity="${OPACITY.medium}">Not started</tspan>`;
			}

			if (resetSvg) {
				svg += `
		<text x="${box.itemXEnd}" y="${box.percentY}" fill="${colors.text}" ${textStyleEnd} font-size="11" font-weight="600">${resetSvg}</text>`;
			}

			svg += '\n\t\t' + buildProgressBarSvg(box.itemX, box.itemW, bucketPercentage, bucketColor, colors, box.barY, box.barHeight);

			if (isDisabled) {
				svg += `
		</g>`;
			}
		});
		return svg;
	}

	const isDepleted = percentage === 0;

	if (isDepleted) {
		if (typeof group.resetTime === 'number') {
			const timer = formatRemainingTimeSeparate(group.resetTime, now, timeFormatOptions);
			const textColor = weeklyLimitReached ? colors.error : colors.text;
			svg += `
		<text x="${contentX}" y="${bodyY + 6}" fill="${textColor}" fill-opacity="${OPACITY.high}" ${textStyleStart} font-size="${FONT_SIZE.xl}" font-weight="700">${formatTimerDisplayText(timer)}</text>`;
			if (timer.absoluteText) {
				const parts = timer.absoluteText.split(/,\s*/);
				const dateText = parts.length > 1 ? parts[0] : null;
				const timeText = parts.length > 1 ? parts[parts.length - 1] : timer.absoluteText;
				svg += `
		<text x="${contentXEnd}" y="${bodyY}" fill="${textColor}" fill-opacity="${OPACITY.medium}" ${textStyleEnd} font-size="${FONT_SIZE.xs}" font-weight="500">${escapeHtml(timeText)}</text>`;
				if (dateText) {
					svg += `
		<text x="${contentXEnd}" y="${bodyY + 13}" fill="${textColor}" fill-opacity="${OPACITY.medium}" ${textStyleEnd} font-size="${FONT_SIZE.xs}" font-weight="500">${escapeHtml(dateText)}</text>`;
				}
			}
		} else {
			svg += `
		<text x="${contentX}" y="${bodyY + 6}" fill="${colors.text}" fill-opacity="${OPACITY.low}" ${textStyleStart} font-size="${FONT_SIZE.lg}" font-weight="700">Depleted</text>`;
		}
	} else {
		svg += `
		<text x="${contentX}" y="${bodyY + 6}" fill="${barColor}" ${textStyleStart} font-size="${FONT_SIZE.xxl}" font-weight="800">${percentage}%</text>`;

		if (typeof group.resetTime === 'number') {
			if (isNotStartedQuota(percentage, resetMs)) {
				svg += `
		<text x="${contentXEnd}" y="${bodyY}" fill="${colors.text}" fill-opacity="${OPACITY.medium}" ${textStyleEnd} font-size="${FONT_SIZE.md}" font-weight="600">Not started</text>`;
			} else {
				const timer = formatRemainingTimeSeparate(group.resetTime, now, timeFormatOptions);
				const textColor = weeklyLimitReached ? colors.error : colors.text;
				svg += `
		<text x="${contentXEnd}" y="${bodyY}" fill="${textColor}" fill-opacity="${OPACITY.high}" ${textStyleEnd} font-size="${FONT_SIZE.md}" font-weight="600">${formatTimerDisplayText(timer)}</text>`;

				if (timer.absoluteText) {
					svg += `
		<text x="${contentXEnd}" y="${bodyY + 13}" fill="${textColor}" fill-opacity="${OPACITY.medium}" ${textStyleEnd} font-size="${FONT_SIZE.xs}" font-weight="500">${escapeHtml(timer.absoluteText)}</text>`;
				}
			}
		} else if (isNotStartedQuota(percentage, null)) {
			svg += `
		<text x="${contentXEnd}" y="${bodyY}" fill="${colors.text}" fill-opacity="${OPACITY.medium}" ${textStyleEnd} font-size="${FONT_SIZE.md}" font-weight="600">Not started</text>`;
		}
	}

	svg += '\n\t\t' + buildProgressBarSvg(contentX, contentW, percentage, barColor, colors);

	return svg;
}

function buildTimelineSvg(options: {
	timeline: ResetTimelineModel;
	totalWidth: number;
	yOffset: number;
	colors: ThemeColors;
	isLight: boolean;
	locale: string | undefined;
}): string {
	const { timeline, totalWidth, yOffset, colors, isLight, locale } = options;
	const { cardPadding, cardRadius } = LAYOUT;
	const cardX = cardPadding;
	const cardY = yOffset;
	const cardW = totalWidth - (cardPadding * 2);
	const cardH = CARD_METRICS.timelineCardHeight;
	const innerX = cardX + 12;
	const innerW = cardW - 24;
	const colW = innerW / timeline.dayCount;
	const trackY = cardY + 54;
	const trackH = 4;
	const gap = 2;
	const labelY = cardY + 73;
	const fontStyle = 'dominant-baseline="middle" font-family="system-ui, sans-serif"';

	let svg = `
		<rect x="${cardX}" y="${cardY}" rx="${cardRadius}" width="${cardW}" height="${cardH}" fill="${colors.cardFill}" stroke="${colors.cardBorder}" stroke-width="1"/>`;

	const nowX = innerX + (timeline.nowPct / 100) * innerW;

	for (let i = 0; i < timeline.dayCount; i++) {
		const date = new Date(timeline.dayStarts[i]);
		const isToday = i === 0;
		const isResetDay = timeline.eventsByDay[i].length > 0;
		const colCenterX = innerX + (i + 0.5) * colW;

		const segX = innerX + i * colW + (i > 0 ? gap / 2 : 0);
		const segW = colW - (i > 0 ? gap / 2 : 0) - (i < timeline.dayCount - 1 ? gap / 2 : 0);

		if (isToday) {
			svg += `
		<rect x="${segX.toFixed(1)}" y="${cardY + 10}" rx="6" width="${segW.toFixed(1)}" height="32" fill="${colors.text}" fill-opacity="0.08"/>`;
		}

		const weekdayText = escapeHtml(formatShortWeekday(date, locale).toUpperCase());
		svg += `
		<text x="${colCenterX.toFixed(1)}" y="${cardY + 20}" fill="${colors.text}" fill-opacity="${isToday ? 0.85 : 0.45}" text-anchor="middle" ${fontStyle} font-size="9" font-weight="600">${weekdayText}</text>
		<text x="${colCenterX.toFixed(1)}" y="${cardY + 34}" fill="${colors.text}" fill-opacity="${isToday || isResetDay ? 0.95 : 0.55}" text-anchor="middle" ${fontStyle} font-size="12" font-weight="700">${date.getDate()}</text>`;

		const segY = (trackY - trackH / 2).toFixed(1);
		svg += `
		<rect x="${segX.toFixed(1)}" y="${segY}" rx="2" width="${segW.toFixed(1)}" height="${trackH}" fill="${colors.barBackground}" fill-opacity="0.5"/>`;

		const elapsedW = Math.max(0, Math.min(segW, nowX - segX));
		if (elapsedW > 0) {
			svg += `
		<rect x="${segX.toFixed(1)}" y="${segY}" rx="2" width="${elapsedW.toFixed(1)}" height="${trackH}" fill="${colors.text}" fill-opacity="0.45"/>`;
		}
	}

	svg += `
		<rect x="${(nowX - 1).toFixed(1)}" y="${trackY - 6}" rx="1" width="2" height="12" fill="${colors.text}" fill-opacity="0.9"/>`;

	for (const cluster of timeline.dotClusters) {
		for (const { event, leftPct, offsetPx } of cluster) {
			const rawCx = innerX + (leftPct / 100) * innerW + offsetPx;
			const cx = Math.max(innerX + 4.5, Math.min(innerX + innerW - 4.5, rawCx));
			const categoryColor = getModelCategoryColor(event.category, isLight, colors.text);
			svg += `
		<circle cx="${cx.toFixed(1)}" cy="${trackY}" r="4.5" fill="${categoryColor}"/>`;
		}
	}

	let colStart = 0;
	for (const cell of timeline.labelCells) {
		if (cell.events.length > 0) {
			const cellX = innerX + colStart * colW;
			const cellW = cell.span * colW;
			const anchor = cell.align === 'start' ? 'start' : cell.align === 'end' ? 'end' : 'middle';
			const textX = cell.align === 'start' ? cellX : cell.align === 'end' ? cellX + cellW : cellX + cellW / 2;
			const tspans = cell.events
				.map(event => {
					const categoryColor = getModelCategoryColor(event.category, isLight, colors.text);
					return `<tspan fill="${categoryColor}">${escapeHtml(event.label)}</tspan>`;
				})
				.join(`<tspan fill="${colors.text}" fill-opacity="0.4"> · </tspan>`);
			svg += `
		<text x="${textX.toFixed(1)}" y="${labelY}" text-anchor="${anchor}" ${fontStyle} font-size="10" font-weight="600">${tspans}</text>`;
		}
		colStart += cell.span;
	}

	return svg;
}

function buildSvgContent(
	categories: string[],
	groups: Record<string, QuotaGroup>,
	plan: string | undefined,
	now: number,
	timeline: ResetTimelineModel | null,
	timeFormatOptions: RemainingTimeFormatOptions
): string {
	const { columnWidth, columnPadding } = SVG_CONFIG;
	const isLight = isLightColorTheme();
	const colors = getThemeColors(isLight);

	const totalWidth = categories.length * columnWidth + Math.max(0, categories.length - 1) * columnPadding;
	const { timelineGap, timelineCardHeight } = CARD_METRICS;
	const svgHeight = timeline
		? CARD_METRICS.cardHeight + (LAYOUT.cardPadding * 2) + timelineGap + timelineCardHeight
		: CARD_METRICS.svgHeight;

	let svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${totalWidth}" height="${svgHeight}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${EXTENSION_TITLE} Statistics">`;

	categories.forEach((category, index) => {
		const group = groups[category];
		if (group) {
			const xPosition = index * (columnWidth + columnPadding);
			svg += buildCategorySvg({
				category,
				group,
				xPosition,
				colors,
				plan,
				now,
				timeFormatOptions
			});
		}
	});

	if (timeline) {
		const yOffset = LAYOUT.cardPadding + CARD_METRICS.cardHeight + timelineGap;
		svg += buildTimelineSvg({
			timeline,
			totalWidth,
			yOffset,
			colors,
			isLight,
			locale: timeFormatOptions.locale
		});
	}

	svg += '</svg>';
	return svg;
}

export function renderStats(data: UsageStatistics): { text: string; tooltip: vscode.MarkdownString } {
	if (!isValidUsageStatistics(data)) {
		return {
			text: `$(warning) ${EXTENSION_TITLE}`,
			tooltip: new vscode.MarkdownString('Invalid data received from server.')
		};
	}

	const now = Date.now();
	const { groups } = data;
	const categories = CATEGORY_ORDER.filter(category => groups[category]);
	const weeklyPlanLabel = `${data.plan ?? ''} ${data.planName ?? ''}`.trim() || undefined;
	const rawPlanDisplay = data.planName ?? data.plan ?? 'Plan unavailable';
	const planDisplay = escapeHtml(rawPlanDisplay);

	const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
	const showTimeline = config.get<boolean>('tooltipResetTimeline', true);
	const locale = resolveLocale(config.get<string>('dateFormatLocale', 'default'));
	const timeFormatOptions: RemainingTimeFormatOptions = {
		displayMode: config.get<ResetTimeDisplayMode>('resetTimeDisplay', 'both'),
		timeFormat: getAbsoluteTimeFormat(config),
		locale
	};
	const timeline = showTimeline ? buildResetTimelineModel(data, now) : null;

	const tooltip = new vscode.MarkdownString();
	if (categories.length > 0) {
		const svgContent = buildSvgContent(categories, groups, weeklyPlanLabel, now, timeline, timeFormatOptions);
		tooltip.appendMarkdown(`<img src="data:image/svg+xml;base64,${Buffer.from(svgContent).toString('base64')}"/>\n\n`);
	} else {
		tooltip.appendMarkdown('<div align="center">No quota data available.</div>\n\n');
	}
	tooltip.appendMarkdown(`<div align="center"><strong>${planDisplay}</strong> · <a href="command:${OPEN_PANEL_COMMAND}">Dashboard</a> · <a href="command:${OPEN_PANEL_SETTINGS_COMMAND}">Settings</a> · <a href="command:${OPEN_SUPPORT_DIALOG_COMMAND}">Support</a></div>`);
	tooltip.isTrusted = true;
	tooltip.supportHtml = true;

	return {
		text: formatStatusBarText(groups, categories, config),
		tooltip
	};
}
