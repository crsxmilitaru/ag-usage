import * as crypto from 'crypto';
import * as vscode from 'vscode';
import {
	CONFIG_NAMESPACE,
	DEFAULT_LIVE_SYNC,
	DEFAULT_REFRESH_INTERVAL,
	GITHUB_ISSUES_URL,
	GITHUB_REPO_URL,
	OPEN_MODELS_SETTINGS_COMMAND,
	OPENVSX_REVIEW_URL,
	PanelSectionId,
	REFRESH_COMMAND,
	SETTINGS_COMMAND,
	VSCODE_MARKETPLACE_REVIEW_URL
} from '../constants';
import { isAntigravityIde } from '../environment';
import { getAbsoluteTimeFormat, resolveLocale } from '../formatter';
import { QuotaHistory } from '../history';
import { SupportBannerState } from '../supportBanner';
import { AbsoluteTimeFormat, GlobalResetsData, HistoryLimitDisplayMode, ModelUsageSummary, PublicServiceStatus, QuotaGroup, ResetTimeDisplayMode, ServiceStatus, UsageCardRange, UsageCardTheme, UsageMetric, UsageRange, UsageStatistics } from '../types';
import {
	escapeHtml,
	getErrorMessage,
	normalizePanelSectionLayout,
	normalizeRefreshIntervalSeconds,
	PanelSectionSlot
} from '../utils';
import { buildHistoryPanelBody, buildQuotaCards, buildTopRow } from './cards';
import {
	buildCustomTooltipElement,
	buildErrorBanner,
	buildErrorScreen,
	buildFallbackErrorHtml,
	buildInitialLoadingScreen,
	buildNotFoundScreen,
	buildSupportBanner
} from './screens';
import { getHistoryPanelScript, getPanelScript, getUsageCardScript, getUsagePanelScript } from './script';
import {
	buildSettingsView,
	normalizeHistoryLimitDisplay,
	normalizeResetTimeDisplay,
	readUsageMetric,
	PanelSettingsState,
	readPanelSettings,
	resetAllPanelSettings,
	resetPanelSetting,
	updatePanelSetting
} from './settings';
import { getSettingsScript } from './settingsScript';
import { getSettingsStyles } from './settingsStyles';
import { getPanelStyles } from './styles';
import { buildGlobalResetsSection, buildHeatmapSection, buildPublicHealthChart, buildResetCalendarSection } from './widgets';
import { buildUsageOverview, buildUsagePanelBody, isUsageRange } from './usage';
import { buildUsageCardPanelBody, isUsageCardRange, isUsageCardTheme } from './usageCard';

interface CalendarMonthState {
	month: number;
	year: number;
	navigated: boolean;
}

function createCurrentMonthState(): CalendarMonthState {
	const now = new Date();
	return {
		month: now.getMonth(),
		year: now.getFullYear(),
		navigated: false
	};
}

function syncMonthStateToCurrent(state: CalendarMonthState): void {
	if (state.navigated) { return; }
	const now = new Date();
	state.month = now.getMonth();
	state.year = now.getFullYear();
}

function shiftMonthState(state: CalendarMonthState, delta: number): void {
	syncMonthStateToCurrent(state);
	state.month += delta;
	if (state.month < 0) {
		state.month = 11;
		state.year--;
	} else if (state.month > 11) {
		state.month = 0;
		state.year++;
	}
	const now = new Date();
	state.navigated = state.month !== now.getMonth() || state.year !== now.getFullYear();
}

interface PanelBuildContext {
	statsData: UsageStatistics | null;
	history: QuotaHistory;
	historyLimitDisplay: HistoryLimitDisplayMode;
	resetTimeDisplay: ResetTimeDisplayMode;
	heatmapMonth: number;
	heatmapYear: number;
	globalResetsMonth: number;
	globalResetsYear: number;
	locale?: string;
	timeFormat: AbsoluteTimeFormat;
	publicServiceStatus: PublicServiceStatus | null;
	usageMetric: UsageMetric;
	modelUsage: ModelUsageSummary | null;
	globalResets: GlobalResetsData | null;
}

interface HistoryPanelInputState {
	history: QuotaHistory;
	historyVersion: number;
	group: QuotaGroup | undefined;
	locale?: string;
	timeFormat: AbsoluteTimeFormat;
	historyLimitDisplay: HistoryLimitDisplayMode;
	resetTimeDisplay: ResetTimeDisplayMode;
}

interface UsagePanelInputState {
	ranges: ModelUsageSummary['ranges'] | null;
	day: string;
	usageMetric: UsageMetric;
	usageRange: UsageRange;
	locale?: string;
}

interface PanelRenderOptions {
	ctx: PanelBuildContext;
	serviceStatus: ServiceStatus;
	refreshInterval: number;
	panelSections: PanelSectionSlot[];
	errorMessage: string | null;
	liveSync: boolean;
	updatedAt: number;
	showSupportBanner: boolean;
}

function buildPanelSectionContent(id: PanelSectionId, ctx: PanelBuildContext): string {
	switch (id) {
		case 'plan':
			return buildTopRow(ctx.statsData);
		case 'health':
			return buildPublicHealthChart(ctx.publicServiceStatus, ctx.locale, ctx.timeFormat);
		case 'quotas': {
			const cards = buildQuotaCards(ctx.statsData, ctx.history, {
				locale: ctx.locale,
				timeFormat: ctx.timeFormat,
				historyLimitDisplay: ctx.historyLimitDisplay,
				resetTimeDisplay: ctx.resetTimeDisplay
			});
			if (!cards) { return ''; }
			return `<div class="section"><div class="quota-grid">${cards}</div></div>`;
		}
		case 'resets':
			return buildResetCalendarSection(ctx.statsData, ctx.locale, ctx.timeFormat);
		case 'usage':
			return buildUsageOverview(ctx.modelUsage, ctx.usageMetric, ctx.locale);
		case 'activity':
			return buildHeatmapSection(ctx.history.getDailyUsage(), ctx.heatmapMonth, ctx.heatmapYear, ctx.locale);
		case 'globalResets':
			return buildGlobalResetsSection(ctx.globalResets?.announcements ?? [], ctx.globalResetsMonth, ctx.globalResetsYear, ctx.locale);
		default:
			return '';
	}
}

function buildOrderedPanelBody(ctx: PanelBuildContext, layout: PanelSectionSlot[]): string {
	const sections: string[] = [];
	for (const slot of layout) {
		if (slot.hidden) {
			continue;
		}
		const html = buildPanelSectionContent(slot.id, ctx);
		if (html.length > 0) {
			sections.push(html);
		}
	}
	return sections.join('');
}

function formatSyncFooterLabel(liveSync: boolean, refreshInterval: number): string {
	const pollingSeconds = normalizeRefreshIntervalSeconds(refreshInterval);
	if (liveSync && pollingSeconds > 0) {
		return `Live + ${pollingSeconds}s`;
	}
	if (liveSync) {
		return 'Live sync';
	}
	return pollingSeconds > 0 ? `Auto: ${pollingSeconds}s` : 'Auto: Off';
}

function buildPanelHtml(options: PanelRenderOptions): string {
	const { ctx, serviceStatus, refreshInterval, panelSections, errorMessage, liveSync, updatedAt, showSupportBanner } = options;
	const nonce = crypto.randomBytes(16).toString('base64');
	const showInitialLoading = serviceStatus === 'loading' && !ctx.statsData;
	const showNotFound = serviceStatus === 'not-found' && !ctx.statsData;
	const showError = Boolean(errorMessage) && !ctx.statsData && !showInitialLoading && !showNotFound;
	const isFullScreen = showInitialLoading || showNotFound || showError;
	const bodyClass = isFullScreen ? ' class="panel-loading-body"' : '';

	let bodyContent: string;
	if (showInitialLoading) {
		bodyContent = buildInitialLoadingScreen();
	} else if (showNotFound) {
		bodyContent = buildNotFoundScreen();
	} else if (showError && errorMessage) {
		bodyContent = buildErrorScreen(errorMessage);
	} else {
		const errorBanner = errorMessage ? buildErrorBanner(errorMessage) : '';
		const supportBanner = showSupportBanner && !errorBanner ? buildSupportBanner() : '';
		const syncLabel = formatSyncFooterLabel(liveSync, refreshInterval);
		bodyContent = `${errorBanner}${supportBanner}${buildOrderedPanelBody(ctx, panelSections)}<div class="panel-footer"><span id="lastUpdated">Updated just now</span><span class="refresh-interval-info">• ${escapeHtml(syncLabel)}</span></div>`;
	}

	return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';"><title>AG Usage</title><style>${getPanelStyles()}</style></head><body${bodyClass}>${bodyContent}${buildCustomTooltipElement()}<script nonce="${nonce}">${getPanelScript(updatedAt)}</script></body></html>`;
}

function buildSettingsHtml(settings: PanelSettingsState): string {
	const nonce = crypto.randomBytes(16).toString('base64');
	return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';"><title>AG Usage Settings</title><style>${getPanelStyles()}${getSettingsStyles()}</style></head><body class="settings-page-body">${buildSettingsView(settings)}<script nonce="${nonce}">${getSettingsScript(settings)}</script></body></html>`;
}

function buildHistoryPanelHtml(category: string, bodyContent: string): string {
	const nonce = crypto.randomBytes(16).toString('base64');
	return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';"><title>${escapeHtml(category)} History</title><style>${getPanelStyles()}</style></head><body class="history-page-body">${bodyContent}<script nonce="${nonce}">${getHistoryPanelScript()}</script></body></html>`;
}

function buildUsagePanelHtml(bodyContent: string): string {
	const nonce = crypto.randomBytes(16).toString('base64');
	return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';"><title>Usage Overview</title><style>${getPanelStyles()}</style></head><body class="history-page-body">${bodyContent}${buildCustomTooltipElement()}<script nonce="${nonce}">${getUsagePanelScript()}</script></body></html>`;
}

function buildUsageCardHtml(bodyContent: string): string {
	const nonce = crypto.randomBytes(16).toString('base64');
	return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src blob: data:; script-src 'nonce-${nonce}';"><title>Usage Card</title><style>${getPanelStyles()}</style></head><body class="history-page-body">${bodyContent}<script nonce="${nonce}">${getUsageCardScript()}</script></body></html>`;
}

export class UsageViewProvider implements vscode.WebviewViewProvider {
	public static readonly viewType = 'ag-usage.sidebarPanel';
	private view?: vscode.WebviewView;
	private lastStatsData: UsageStatistics | null = null;
	private quotaHistory: QuotaHistory | null = null;
	private lastServiceStatus: ServiceStatus = 'disconnected';
	private lastErrorMessage: string | null = null;
	private publicServiceStatus: PublicServiceStatus | null = null;
	private usageRange: UsageRange;
	private modelUsage: ModelUsageSummary | null = null;
	private globalResets: GlobalResetsData | null = null;
	private lastUpdatedAt: number = Date.now();
	private heatmapCalendar: CalendarMonthState = createCurrentMonthState();
	private globalResetsCalendar: CalendarMonthState = createCurrentMonthState();
	private readonly supportBanner: SupportBannerState;
	private viewDirty = false;
	private notifiedVisible = false;
	private settingsPanel?: vscode.WebviewPanel;
	private settingsPanelDirty = false;
	private settingsMutationQueue: Promise<void> = Promise.resolve();
	private pendingSettingsMutations = 0;
	private viewDisposables: vscode.Disposable[] = [];
	private historyPanels = new Map<string, vscode.WebviewPanel>();
	private historyPanelBodyCache = new Map<string, string>();
	private historyPanelInputCache = new Map<string, HistoryPanelInputState>();
	private usagePanel?: vscode.WebviewPanel;
	private usagePanelBodyCache: string | null = null;
	private usagePanelInputCache: UsagePanelInputState | null = null;
	private usageCardPanel?: vscode.WebviewPanel;
	private usageCardBodyCache: string | null = null;
	private usageCardRange: UsageCardRange = '30d';
	private usageCardTheme: UsageCardTheme = 'dark';
	public onHistoryChanged?: (history: QuotaHistory) => void;
	public onDidBecomeVisible?: () => void;
	public log?: (message: string, error?: unknown) => void;

	constructor(
		supportBanner: SupportBannerState,
		saved: unknown,
		private readonly saveUsageRange: (range: UsageRange) => Promise<void>
	) {
		this.supportBanner = supportBanner;
		this.usageRange = isUsageRange(saved) ? saved : '30d';
	}

	public resolveWebviewView(
		webviewView: vscode.WebviewView,
		_context: vscode.WebviewViewResolveContext,
		_token: vscode.CancellationToken
	) {
		this.disposeViewListeners();
		this.view = webviewView;
		this.notifiedVisible = false;

		webviewView.webview.options = {
			enableScripts: true,
			localResourceRoots: []
		};

		webviewView.onDidDispose(() => {
			if (this.view === webviewView) {
				this.view = undefined;
				this.viewDirty = false;
				this.notifiedVisible = false;
			}
			this.disposeViewListeners();
		}, null, this.viewDisposables);

		webviewView.onDidChangeVisibility(() => {
			if (webviewView.visible) {
				const bannerWasVisible = this.supportBanner.isVisible;
				this.supportBanner.recordPanelOpen();
				if (this.viewDirty || (this.supportBanner.isVisible && !bannerWasVisible)) {
					this.updateView();
				}
				this.notifyVisible();
			} else {
				this.notifiedVisible = false;
			}
		}, null, this.viewDisposables);

		webviewView.webview.onDidReceiveMessage((rawMessage: unknown) => {
			if (!rawMessage || typeof rawMessage !== 'object') { return; }
			const message = rawMessage as Record<string, unknown>;
			const command = message.command;
			if (command === 'clearHistory') {
				if (this.quotaHistory && typeof message.category === 'string' && message.category.length < 100) {
					this.clearCategoryHistory(message.category);
				}
			} else if (command === 'openHistoryPanel') {
				if (typeof message.category === 'string' && message.category.length > 0 && message.category.length < 100) {
					this.openHistoryPanel(message.category);
				}
			} else if (command === 'openUsagePanel') {
				this.openUsagePanel();
			} else if (command === 'retry') {
				void vscode.commands.executeCommand(REFRESH_COMMAND);
			} else if (command === 'copyError' && typeof message.text === 'string') {
				void vscode.env.clipboard.writeText(message.text).then(() => {
					void this.view?.webview.postMessage({ command: 'copyErrorResult', success: true });
				}, (error: unknown) => {
					this.log?.('Failed to copy panel error', error);
					void this.view?.webview.postMessage({ command: 'copyErrorResult', success: false });
				});
			} else if (command === 'openIssues') {
				void this.openExternalLink(GITHUB_ISSUES_URL, 'Failed to open the issue tracker');
			} else if (command === 'openReview') {
				const reviewUrl = isAntigravityIde() ? OPENVSX_REVIEW_URL : VSCODE_MARKETPLACE_REVIEW_URL;
				void this.openExternalLink(reviewUrl, 'Failed to open the review page');
			} else if (command === 'openGitHub') {
				void this.openExternalLink(GITHUB_REPO_URL, 'Failed to open the GitHub repository');
			} else if (command === 'dismissSupport') {
				this.supportBanner.dismiss();
			} else if (command === 'openAntigravitySettings') {
				void vscode.commands.executeCommand(OPEN_MODELS_SETTINGS_COMMAND);
			} else if (command === 'prevMonth') {
				this.shiftCalendarMonth(this.heatmapCalendar, -1);
			} else if (command === 'nextMonth') {
				this.shiftCalendarMonth(this.heatmapCalendar, 1);
			} else if (command === 'prevGlobalResetMonth') {
				this.shiftCalendarMonth(this.globalResetsCalendar, -1);
			} else if (command === 'nextGlobalResetMonth') {
				this.shiftCalendarMonth(this.globalResetsCalendar, 1);
			} else if (command === 'openExternalUrl' && typeof message.url === 'string' && message.url.startsWith('https://')) {
				void this.openExternalLink(message.url, 'Failed to open external link');
			}
		}, null, this.viewDisposables);

		if (webviewView.visible) {
			this.supportBanner.recordPanelOpen();
		}

		this.updateView();
		if (webviewView.visible) {
			this.notifyVisible();
		}
	}

	private shiftCalendarMonth(calendar: CalendarMonthState, delta: number): void {
		shiftMonthState(calendar, delta);
		this.updateView();
	}

	private notifyVisible(): void {
		if (this.notifiedVisible) { return; }
		this.notifiedVisible = true;
		this.onDidBecomeVisible?.();
	}

	private async openExternalLink(url: string, failureMessage: string): Promise<void> {
		try {
			await vscode.env.openExternal(vscode.Uri.parse(url));
		} catch (error) {
			this.log?.(failureMessage, error);
		}
	}

	public openSettings(): void {
		if (this.settingsPanel) {
			this.syncSettings();
			this.settingsPanel.reveal(this.settingsPanel.viewColumn ?? vscode.ViewColumn.Active);
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			'ag-usage.settings',
			'Settings — AG Usage',
			vscode.ViewColumn.Active,
			{ enableScripts: true, localResourceRoots: [] }
		);

		this.settingsPanel = panel;
		this.settingsPanelDirty = false;

		const disposables: vscode.Disposable[] = [];
		disposables.push(
			panel.webview.onDidReceiveMessage((rawMessage: unknown) => {
				if (!rawMessage || typeof rawMessage !== 'object') { return; }
				const message = rawMessage as Record<string, unknown>;
				const command = message.command;
				if (command === 'settingsReady') {
					this.syncSettings();
				} else if (command === 'openVsCodeSettings') {
					void vscode.commands.executeCommand(SETTINGS_COMMAND);
				} else if (command === 'updateSetting' && typeof message.key === 'string') {
					this.enqueueSettingsMutation(() => this.handleUpdateSettingMessage(message.key as string, message.value));
				} else if (command === 'resetSetting' && typeof message.key === 'string') {
					this.enqueueSettingsMutation(() => this.handleResetSettingMessage(message.key as string));
				} else if (command === 'resetAllSettings') {
					void this.handleResetAllSettingsMessage();
				}
			}),
			panel.onDidChangeViewState(() => {
				if (panel.visible && this.settingsPanelDirty) {
					this.syncSettings();
				}
			}),
			panel.onDidDispose(() => {
				for (const disposable of disposables) {
					disposable.dispose();
				}
				disposables.length = 0;
				if (this.settingsPanel === panel) {
					this.settingsPanel = undefined;
					this.settingsPanelDirty = false;
				}
			})
		);

		try {
			panel.webview.html = buildSettingsHtml(readPanelSettings());
		} catch (error) {
			const message = getErrorMessage(error);
			this.log?.('Failed to render settings panel', error);
			panel.webview.html = buildFallbackErrorHtml(message);
		}
	}

	public syncSettings(): void {
		if (!this.settingsPanel) { return; }
		if (!this.settingsPanel.visible) {
			this.settingsPanelDirty = true;
			return;
		}
		if (this.pendingSettingsMutations > 0) { return; }
		this.settingsPanelDirty = false;
		void this.settingsPanel.webview.postMessage({
			command: 'settingsSync',
			settings: readPanelSettings()
		});
	}

	public update(
		statsData: UsageStatistics | null,
		history: QuotaHistory,
		serviceStatus: ServiceStatus = 'disconnected',
		publicServiceStatus: PublicServiceStatus | null = null,
		modelUsage: ModelUsageSummary | null = null,
		errorMessage?: string | null,
		updatedAt?: number,
		globalResets?: GlobalResetsData | null
	): void {
		this.lastStatsData = statsData;
		this.quotaHistory = history;
		this.lastServiceStatus = serviceStatus;
		this.publicServiceStatus = publicServiceStatus;
		this.modelUsage = modelUsage;
		if (globalResets !== undefined) {
			this.globalResets = globalResets;
		}
		if (typeof updatedAt === 'number' && Number.isFinite(updatedAt) && updatedAt > 0) {
			this.lastUpdatedAt = updatedAt;
		} else if (serviceStatus !== 'loading' && serviceStatus !== 'disconnected' && serviceStatus !== 'not-found' && statsData !== null) {
			this.lastUpdatedAt = Date.now();
		}
		if (errorMessage !== undefined) {
			this.lastErrorMessage = errorMessage;
		} else if (serviceStatus !== 'disconnected') {
			this.lastErrorMessage = null;
		}
		if (this.view) {
			this.updateView();
		}
		this.refreshHistoryPanels();
		this.refreshUsagePanel();
		this.refreshUsageCardPanel();
	}

	private setUsageRange(range: unknown): void {
		if (isUsageRange(range) && range !== this.usageRange) {
			this.usageRange = range;
			void this.saveUsageRange(range);
			this.refreshUsagePanel();
		}
	}

	private clearCategoryHistory(category: string): void {
		if (!this.quotaHistory) { return; }
		this.quotaHistory.clearCategory(category);
		this.onHistoryChanged?.(this.quotaHistory);
		this.updateView();
		this.refreshHistoryPanels();
	}

	private openHistoryPanel(category: string): void {
		const existing = this.historyPanels.get(category);
		if (existing) {
			this.renderHistoryPanel(category, existing);
			existing.reveal(existing.viewColumn ?? vscode.ViewColumn.Active);
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			'ag-usage.history',
			`${category} History — AG Usage`,
			vscode.ViewColumn.Active,
			{ enableScripts: true, localResourceRoots: [] }
		);

		this.historyPanels.set(category, panel);
		panel.webview.onDidReceiveMessage((rawMessage: unknown) => {
			if (!rawMessage || typeof rawMessage !== 'object') { return; }
			const message = rawMessage as Record<string, unknown>;
			if (message.command === 'clearHistory' && typeof message.category === 'string' && message.category.length < 100) {
				this.clearCategoryHistory(message.category);
			}
		});
		panel.onDidDispose(() => {
			if (this.historyPanels.get(category) === panel) {
				this.historyPanels.delete(category);
				this.historyPanelBodyCache.delete(category);
				this.historyPanelInputCache.delete(category);
			}
		});

		this.renderHistoryPanel(category, panel);
	}

	private renderHistoryPanel(category: string, panel: vscode.WebviewPanel): void {
		if (!this.quotaHistory) { return; }
		try {
			const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
			const locale = resolveLocale(config.get<string>('dateFormatLocale', 'default'));
			const timeFormat = getAbsoluteTimeFormat(config);
			const historyLimitDisplay = normalizeHistoryLimitDisplay(config.get<string>('historyLimitDisplay', 'both'));
			const resetTimeDisplay = normalizeResetTimeDisplay(config.get<string>('resetTimeDisplay', 'both'));
			const group = this.lastStatsData?.groups[category];
			const historyVersion = this.quotaHistory.getVersion();
			const prevInput = this.historyPanelInputCache.get(category);
			if (
				prevInput &&
				prevInput.history === this.quotaHistory &&
				prevInput.historyVersion === historyVersion &&
				prevInput.group === group &&
				prevInput.locale === locale &&
				prevInput.timeFormat === timeFormat &&
				prevInput.historyLimitDisplay === historyLimitDisplay &&
				prevInput.resetTimeDisplay === resetTimeDisplay
			) {
				return;
			}
			const body = buildHistoryPanelBody(category, group, this.quotaHistory, {
				locale,
				timeFormat,
				historyLimitDisplay,
				resetTimeDisplay
			});
			this.historyPanelInputCache.set(category, {
				history: this.quotaHistory,
				historyVersion,
				group,
				locale,
				timeFormat,
				historyLimitDisplay,
				resetTimeDisplay
			});
			if (this.historyPanelBodyCache.get(category) === body) {
				return;
			}
			this.historyPanelBodyCache.set(category, body);
			panel.webview.html = buildHistoryPanelHtml(category, body);
		} catch (error) {
			const message = getErrorMessage(error);
			this.log?.('Failed to render history panel', error);
			this.historyPanelBodyCache.delete(category);
			this.historyPanelInputCache.delete(category);
			panel.webview.html = buildFallbackErrorHtml(message);
		}
	}

	public refreshHistoryPanels(): void {
		for (const [category, panel] of this.historyPanels.entries()) {
			this.renderHistoryPanel(category, panel);
		}
	}

	private openUsagePanel(): void {
		if (this.usagePanel) {
			this.renderUsagePanel(this.usagePanel);
			this.usagePanel.reveal(this.usagePanel.viewColumn ?? vscode.ViewColumn.Active);
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			'ag-usage.usage',
			'Usage Overview — AG Usage',
			vscode.ViewColumn.Active,
			{ enableScripts: true, localResourceRoots: [] }
		);

		this.usagePanel = panel;
		panel.webview.onDidReceiveMessage((rawMessage: unknown) => {
			if (!rawMessage || typeof rawMessage !== 'object') { return; }
			const message = rawMessage as Record<string, unknown>;
			if (message.command === 'setUsageRange') {
				this.setUsageRange(message.range);
			} else if (message.command === 'openUsageCard') {
				this.openUsageCardPanel();
			}
		});
		panel.onDidDispose(() => {
			if (this.usagePanel === panel) {
				this.usagePanel = undefined;
				this.usagePanelBodyCache = null;
				this.usagePanelInputCache = null;
			}
		});

		this.renderUsagePanel(panel);
	}

	private renderUsagePanel(panel: vscode.WebviewPanel): void {
		try {
			const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
			const locale = resolveLocale(config.get<string>('dateFormatLocale', 'default'));
			const usageMetric = readUsageMetric(config);
			const ranges = this.modelUsage?.ranges ?? null;
			const day = this.modelUsage ? new Date(this.modelUsage.scannedAt).toDateString() : '';
			const prevInput = this.usagePanelInputCache;
			if (
				prevInput &&
				prevInput.ranges === ranges &&
				prevInput.day === day &&
				prevInput.usageMetric === usageMetric &&
				prevInput.usageRange === this.usageRange &&
				prevInput.locale === locale
			) {
				return;
			}
			const body = buildUsagePanelBody(this.modelUsage, usageMetric, this.usageRange, locale);
			this.usagePanelInputCache = { ranges, day, usageMetric, usageRange: this.usageRange, locale };
			if (this.usagePanelBodyCache === body) {
				return;
			}
			this.usagePanelBodyCache = body;
			panel.webview.html = buildUsagePanelHtml(body);
		} catch (error) {
			const message = getErrorMessage(error);
			this.log?.('Failed to render usage overview panel', error);
			this.usagePanelBodyCache = null;
			this.usagePanelInputCache = null;
			panel.webview.html = buildFallbackErrorHtml(message);
		}
	}

	public refreshUsagePanel(): void {
		if (this.usagePanel) {
			this.renderUsagePanel(this.usagePanel);
		}
	}

	public openUsageCardPanel(): void {
		if (this.usageCardPanel) {
			this.renderUsageCardPanel(this.usageCardPanel);
			this.usageCardPanel.reveal(this.usageCardPanel.viewColumn ?? vscode.ViewColumn.Active);
			return;
		}
		if (isUsageCardRange(this.usageRange)) {
			this.usageCardRange = this.usageRange;
		}
		const panel = vscode.window.createWebviewPanel(
			'ag-usage.usageCard',
			'Usage Card — AG Usage',
			vscode.ViewColumn.Active,
			{ enableScripts: true, localResourceRoots: [] }
		);
		this.usageCardPanel = panel;
		this.usageCardBodyCache = null;
		const disposables: vscode.Disposable[] = [];
		disposables.push(
			panel.webview.onDidReceiveMessage((rawMessage: unknown) => {
				if (!rawMessage || typeof rawMessage !== 'object') { return; }
				const message = rawMessage as Record<string, unknown>;
				const command = message.command;
				if (command === 'setCardRange' && isUsageCardRange(message.range)) {
					this.usageCardRange = message.range;
					this.renderUsageCardPanel(panel);
				} else if (command === 'setCardTheme' && isUsageCardTheme(message.theme)) {
					this.usageCardTheme = message.theme;
					this.renderUsageCardPanel(panel);
				} else if (command === 'saveUsageCardPng' && typeof message.dataUrl === 'string') {
					void this.saveUsageCardPng(message.dataUrl);
				} else if (command === 'saveUsageCardSvg' && typeof message.svg === 'string') {
					void this.saveUsageCardSvg(message.svg);
				} else if (command === 'copyUsageCardSvg' && typeof message.svg === 'string') {
					void vscode.env.clipboard.writeText(message.svg).then(() => {
						void panel.webview.postMessage({ command: 'copyUsageCardResult', success: true });
					}, (error: unknown) => {
						this.log?.('Failed to copy usage card SVG', error);
						void panel.webview.postMessage({ command: 'copyUsageCardResult', success: false });
					});
				} else if (command === 'usageCardError' && typeof message.message === 'string') {
					vscode.window.showErrorMessage(message.message);
				}
			}),
			panel.onDidDispose(() => {
				for (const disposable of disposables) {
					disposable.dispose();
				}
				disposables.length = 0;
				if (this.usageCardPanel === panel) {
					this.usageCardPanel = undefined;
					this.usageCardBodyCache = null;
				}
			})
		);
		this.renderUsageCardPanel(panel);
	}

	private renderUsageCardPanel(panel: vscode.WebviewPanel): void {
		try {
			const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
			const locale = resolveLocale(config.get<string>('dateFormatLocale', 'default'));
			const timeFormat = getAbsoluteTimeFormat(config);
			const metric = readUsageMetric(config);
			const body = buildUsageCardPanelBody(this.modelUsage, {
				range: this.usageCardRange,
				theme: this.usageCardTheme,
				metric,
				locale,
				timeFormat,
				planName: this.lastStatsData?.planName ?? this.lastStatsData?.plan
			});
			if (body === this.usageCardBodyCache) {
				return;
			}
			this.usageCardBodyCache = body;
			panel.webview.html = buildUsageCardHtml(body);
		} catch (error) {
			this.usageCardBodyCache = null;
			const message = getErrorMessage(error);
			this.log?.('Failed to render usage card panel', error);
			panel.webview.html = buildFallbackErrorHtml(message);
		}
	}

	public refreshUsageCardPanel(): void {
		if (this.usageCardPanel) {
			this.renderUsageCardPanel(this.usageCardPanel);
		}
	}

	private async saveUsageCardPng(dataUrl: string): Promise<void> {
		const prefix = 'data:image/png;base64,';
		if (!dataUrl.startsWith(prefix)) {
			vscode.window.showErrorMessage('Invalid PNG image data.');
			return;
		}
		try {
			const uri = await vscode.window.showSaveDialog({
				defaultUri: vscode.Uri.file(`ag-usage-${this.usageCardRange}.png`),
				filters: { 'PNG Image': ['png'] }
			});
			if (!uri) { return; }
			const buffer = Buffer.from(dataUrl.slice(prefix.length), 'base64');
			await vscode.workspace.fs.writeFile(uri, buffer);
			vscode.window.showInformationMessage('Usage card exported as PNG.');
		} catch (error) {
			this.log?.('Failed to export usage card PNG', error);
			vscode.window.showErrorMessage(`Failed to export PNG: ${getErrorMessage(error)}`);
		}
	}

	private async saveUsageCardSvg(svg: string): Promise<void> {
		try {
			const uri = await vscode.window.showSaveDialog({
				defaultUri: vscode.Uri.file(`ag-usage-${this.usageCardRange}.svg`),
				filters: { 'SVG Image': ['svg'] }
			});
			if (!uri) { return; }
			await vscode.workspace.fs.writeFile(uri, Buffer.from(svg, 'utf8'));
			vscode.window.showInformationMessage('Usage card exported as SVG.');
		} catch (error) {
			this.log?.('Failed to export usage card SVG', error);
			vscode.window.showErrorMessage(`Failed to export SVG: ${getErrorMessage(error)}`);
		}
	}

	public updateView(): void {
		if (!this.view) { return; }
		if (!this.view.visible) {
			this.viewDirty = true;
			return;
		}
		this.viewDirty = false;
		if (!this.quotaHistory) { return; }
		syncMonthStateToCurrent(this.heatmapCalendar);
		syncMonthStateToCurrent(this.globalResetsCalendar);
		const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
		const locale = resolveLocale(config.get<string>('dateFormatLocale', 'default'));
		const timeFormat = getAbsoluteTimeFormat(config);
		const refreshInterval = config.get<number>('refreshInterval', DEFAULT_REFRESH_INTERVAL);
		const liveSync = config.get<boolean>('liveSync', DEFAULT_LIVE_SYNC);
		const panelSections = normalizePanelSectionLayout(config.get<unknown>('panelSections'));
		const historyLimitDisplay = normalizeHistoryLimitDisplay(config.get<string>('historyLimitDisplay', 'both'));
		const resetTimeDisplay = normalizeResetTimeDisplay(config.get<string>('resetTimeDisplay', 'both'));
		const ctx = this.getPanelBuildContext(locale, timeFormat, historyLimitDisplay, resetTimeDisplay, readUsageMetric(config));

		try {
			this.view.webview.html = buildPanelHtml({
				ctx,
				serviceStatus: this.lastServiceStatus,
				refreshInterval,
				panelSections,
				errorMessage: this.lastErrorMessage,
				liveSync,
				updatedAt: this.lastUpdatedAt,
				showSupportBanner: this.supportBanner.isVisible
			});
		} catch (error) {
			const message = getErrorMessage(error);
			this.lastErrorMessage = message;
			this.log?.('Failed to render usage panel', error);
			try {
				this.view.webview.html = buildPanelHtml({
					ctx: {
						...ctx,
						statsData: null,
						publicServiceStatus: null,
						modelUsage: null
					},
					serviceStatus: 'disconnected',
					refreshInterval,
					panelSections,
					errorMessage: message,
					liveSync,
					updatedAt: this.lastUpdatedAt,
					showSupportBanner: this.supportBanner.isVisible
				});
			} catch (fallbackError) {
				this.log?.('Failed to render usage panel error state', fallbackError);
				this.view.webview.html = buildFallbackErrorHtml(message);
			}
		}
	}

	private enqueueSettingsMutation(work: () => Promise<void>): void {
		this.pendingSettingsMutations++;
		this.settingsMutationQueue = this.settingsMutationQueue.then(async () => {
			try {
				await work();
			} catch (error) {
				this.log?.('Unexpected error while updating panel settings', error);
			} finally {
				this.pendingSettingsMutations--;
				if (this.pendingSettingsMutations === 0) {
					this.syncSettings();
				}
			}
		});
	}

	private async handleUpdateSettingMessage(key: string, value: unknown): Promise<void> {
		if (!this.settingsPanel) { return; }
		try {
			await updatePanelSetting(key, value);
		} catch (error) {
			this.log?.(`Failed to update setting ${key}`, error);
			vscode.window.showErrorMessage(`Failed to update setting "${key}": ${getErrorMessage(error)}`);
		}
	}

	private async handleResetSettingMessage(key: string): Promise<void> {
		if (!this.settingsPanel) { return; }
		try {
			await resetPanelSetting(key);
		} catch (error) {
			this.log?.(`Failed to reset setting ${key}`, error);
			vscode.window.showErrorMessage(`Failed to reset setting "${key}": ${getErrorMessage(error)}`);
		}
	}

	private async handleResetAllSettingsMessage(): Promise<void> {
		if (!this.settingsPanel) { return; }
		const confirmation = await vscode.window.showWarningMessage(
			'Reset all AG Usage settings to their default values?',
			{ modal: true },
			'Reset'
		);
		if (confirmation !== 'Reset' || !this.settingsPanel) { return; }
		this.enqueueSettingsMutation(async () => {
			if (!this.settingsPanel) { return; }
			try {
				await resetAllPanelSettings();
			} catch (error) {
				this.log?.('Failed to reset AG Usage settings', error);
				vscode.window.showErrorMessage(`Failed to reset settings: ${getErrorMessage(error)}`);
			}
		});
	}

	private getPanelBuildContext(
		locale: string | undefined,
		timeFormat: AbsoluteTimeFormat,
		historyLimitDisplay: HistoryLimitDisplayMode,
		resetTimeDisplay: ResetTimeDisplayMode,
		usageMetric: UsageMetric
	): PanelBuildContext {
		return {
			statsData: this.lastStatsData,
			history: this.quotaHistory!,
			historyLimitDisplay,
			resetTimeDisplay,
			heatmapMonth: this.heatmapCalendar.month,
			heatmapYear: this.heatmapCalendar.year,
			globalResetsMonth: this.globalResetsCalendar.month,
			globalResetsYear: this.globalResetsCalendar.year,
			locale,
			timeFormat,
			publicServiceStatus: this.publicServiceStatus,
			usageMetric,
			modelUsage: this.modelUsage,
			globalResets: this.globalResets
		};
	}

	private disposeViewListeners(): void {
		this.viewDisposables.forEach(d => d.dispose());
		this.viewDisposables = [];
	}

	public dispose(): void {
		this.disposeViewListeners();
		for (const panel of this.historyPanels.values()) {
			panel.dispose();
		}
		this.historyPanels.clear();
		this.historyPanelBodyCache.clear();
		this.historyPanelInputCache.clear();
		this.usagePanel?.dispose();
		this.usagePanel = undefined;
		this.usagePanelBodyCache = null;
		this.usagePanelInputCache = null;
		this.usageCardPanel?.dispose();
		this.usageCardPanel = undefined;
		this.usageCardBodyCache = null;
		this.settingsPanel?.dispose();
		this.settingsPanel = undefined;
		this.settingsPanelDirty = false;
		this.view = undefined;
		this.viewDirty = false;
		this.notifiedVisible = false;
	}
}
