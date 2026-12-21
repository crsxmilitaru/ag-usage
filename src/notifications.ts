import * as vscode from 'vscode';
import { CATEGORY_ORDER, CONFIG_NAMESPACE, EXTENSION_TITLE, LOW_QUOTA_REARM_MARGIN_PERCENT, MS_PER_HOUR } from './constants';
import { formatQuotaPercent, formatRelativeTime, getQuotaBucket } from './formatter';
import { GlobalResetAnnouncement, GlobalResetsData, PublicServiceState, PublicServiceStatus, UsageStatistics } from './types';
import { normalizeWeeklyResetSoonHours } from './utils';

type NotificationLogger = (message: string, error?: unknown) => void;

function getAnnouncementKey(announcement: GlobalResetAnnouncement): string {
	return `${announcement.date}|${announcement.type}|${announcement.text}`;
}

export class NotificationManager {
	private fullQuotaNotifiedCategories = new Set<string>();
	private lowQuotaNotifiedCategories = new Set<string>();
	private weeklyResetSoonNotifiedCategories = new Set<string>();
	private notifiedGlobalResetKeys = new Set<string>();
	private lastNotifiedServiceHealthState: PublicServiceState | null = null;

	constructor(private readonly log?: NotificationLogger) {}

	private async showNotification(
		level: 'info' | 'warning',
		message: string,
		actionLabel?: string,
		url?: string
	): Promise<void> {
		const show = level === 'warning'
			? vscode.window.showWarningMessage
			: vscode.window.showInformationMessage;
		try {
			if (!actionLabel || !url?.startsWith('https://')) {
				await show(message);
				return;
			}
			if (await show(message, actionLabel) !== actionLabel) { return; }
		} catch (error) {
			this.log?.('Failed to show notification', error);
			return;
		}
		try {
			await vscode.env.openExternal(vscode.Uri.parse(url));
		} catch (error) {
			this.log?.('Failed to open notification link', error);
		}
	}

	public clear(): void {
		this.fullQuotaNotifiedCategories.clear();
		this.lowQuotaNotifiedCategories.clear();
		this.weeklyResetSoonNotifiedCategories.clear();
		this.notifiedGlobalResetKeys.clear();
		this.lastNotifiedServiceHealthState = null;
	}

	public clearLowQuotaNotifications(): void {
		this.lowQuotaNotifiedCategories.clear();
	}

	public clearWeeklyResetSoonNotifications(): void {
		this.weeklyResetSoonNotifiedCategories.clear();
	}

	public checkQuotaNotifications(statsData: UsageStatistics, previousStatsData: UsageStatistics | null = null): void {
		const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
		const { groups } = statsData;

		if (config.get<boolean>('notifyOnFullQuota', false)) {
			for (const category of CATEGORY_ORDER) {
				const group = groups[category];
				if (!group) { continue; }
				const previousQuota = previousStatsData?.groups[category]?.quota;
				const crossedToFull = typeof previousQuota === 'number' && previousQuota < 1 && group.quota >= 1;

				if (crossedToFull) {
					if (!this.fullQuotaNotifiedCategories.has(category)) {
						void this.showNotification('info', `${EXTENSION_TITLE}: Your quota for ${category} has been refilled to 100%.`);
						this.fullQuotaNotifiedCategories.add(category);
					}
				} else if (group.quota < 1) {
					this.fullQuotaNotifiedCategories.delete(category);
				}
			}
		} else {
			this.fullQuotaNotifiedCategories.clear();
		}

		const rawThreshold = config.get<number>('lowQuotaNotificationThreshold', 0);
		const threshold = typeof rawThreshold === 'number' && Number.isFinite(rawThreshold) ? rawThreshold : 0;
		if (threshold > 0) {
			for (const category of CATEGORY_ORDER) {
				const group = groups[category];
				if (!group) { continue; }
				const percentage = formatQuotaPercent(group.quota);
				if (percentage < threshold) {
					if (!this.lowQuotaNotifiedCategories.has(category)) {
						void this.showNotification('warning', `${EXTENSION_TITLE}: ${category} has less than ${threshold}% quota remaining.`);
						this.lowQuotaNotifiedCategories.add(category);
					}
				} else if (percentage >= Math.min(100, threshold + LOW_QUOTA_REARM_MARGIN_PERCENT)) {
					this.lowQuotaNotifiedCategories.delete(category);
				}
			}
		} else {
			this.lowQuotaNotifiedCategories.clear();
		}

		const weeklyResetHours = normalizeWeeklyResetSoonHours(config.get<number>('weeklyResetSoonThresholdHours', 0));
		if (weeklyResetHours > 0) {
			const thresholdMs = weeklyResetHours * MS_PER_HOUR;
			const now = Date.now();
			for (const category of CATEGORY_ORDER) {
				const group = groups[category];
				if (!group) { continue; }
				const weekly = getQuotaBucket(group, 'weekly');
				if (!weekly || typeof weekly.resetTime !== 'number' || !Number.isFinite(weekly.resetTime)) {
					this.weeklyResetSoonNotifiedCategories.delete(category);
					continue;
				}
				const diffMs = weekly.resetTime - now;
				const percentage = formatQuotaPercent(weekly.quota);
				if (percentage < 100 && diffMs > 0 && diffMs < thresholdMs) {
					if (!this.weeklyResetSoonNotifiedCategories.has(category)) {
						void this.showNotification('info', `${EXTENSION_TITLE}: ${category} weekly quota will refresh in ${formatRelativeTime(diffMs)}.`);
						this.weeklyResetSoonNotifiedCategories.add(category);
					}
				} else if (percentage >= 100 || diffMs >= thresholdMs) {
					this.weeklyResetSoonNotifiedCategories.delete(category);
				}
			}
		} else {
			this.weeklyResetSoonNotifiedCategories.clear();
		}
	}

	public checkGlobalResetNotification(next: GlobalResetsData, previous: GlobalResetsData | null): void {
		const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
		if (!config.get<boolean>('notifyOnGlobalReset', false) || !previous) {
			return;
		}

		const previousKeys = new Set(previous.announcements.map(getAnnouncementKey));
		const newResets = next.announcements.filter(announcement => {
			if (announcement.type !== 'reset') {
				return false;
			}
			const key = getAnnouncementKey(announcement);
			return !previousKeys.has(key) && !this.notifiedGlobalResetKeys.has(key);
		});

		if (newResets.length === 0) {
			return;
		}

		for (const announcement of newResets) {
			this.notifiedGlobalResetKeys.add(getAnnouncementKey(announcement));
		}

		const latest = newResets.reduce((best, current) => current.date > best.date ? current : best);
		const message = newResets.length === 1
			? `${EXTENSION_TITLE}: A global quota reset has landed — ${latest.text}`
			: `${EXTENSION_TITLE}: ${newResets.length} global quota resets have landed.`;

		void this.showNotification(
			'info',
			message,
			'View announcement',
			newResets.length === 1 ? latest.url : undefined
		);
	}

	public checkServiceHealthNotification(status: PublicServiceStatus | null): void {
		const config = vscode.workspace.getConfiguration(CONFIG_NAMESPACE);
		if (!config.get<boolean>('notifyOnServiceHealthIssue', false)) {
			this.lastNotifiedServiceHealthState = null;
			return;
		}
		if (!status) {
			this.lastNotifiedServiceHealthState = null;
			return;
		}
		if (status.state === 'warn' || status.state === 'down') {
			if (this.lastNotifiedServiceHealthState === status.state) {
				return;
			}
			this.lastNotifiedServiceHealthState = status.state;
			const detailSuffix = status.details ? ` — ${status.details}` : '';
			const message = `${EXTENSION_TITLE}: Google Antigravity service health is ${status.label}${detailSuffix}.`;
			void this.showNotification('warning', message, 'View status', status.url);
		} else if (status.state === 'up') {
			this.lastNotifiedServiceHealthState = null;
		}
	}
}
