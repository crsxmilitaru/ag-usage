export interface QuotaGroup {
	quota: number;
	resetTime: number | null;
	buckets?: QuotaBucket[];
	models?: string[];
}

export interface QuotaBucket {
	window: 'weekly' | '5h' | string;
	displayName: string;
	quota: number;
	resetTime: number | null;
}

export type LocalProtocol = 'https' | 'http';

export interface CachedConnection {
	port: number;
	csrfToken: string;
	protocol: LocalProtocol;
	timestamp: number;
}

export interface CreditInfo {
	creditType: string;
	creditAmount: number;
	minimumCreditAmountForUsage: number;
}

export interface UsageStatistics {
	groups: Record<string, QuotaGroup>;
	plan?: string;
	planName?: string;
	credits?: CreditInfo;
}

export type UsageMetric = 'tokens' | 'generations';

export interface TokenUsage {
	input: number;
	output: number;
	cached: number;
	thinking: number;
}

export interface UsageCount {
	count: number;
	tokens?: TokenUsage;
}

export interface ModelUsageEntry extends UsageCount {
	label: string;
	model: string;
	thinkingLevel: string;
}

export type UsageRange = 'today' | '7d' | '30d' | 'all';

export type UsageCardRange = '7d' | '30d' | 'all';

export type UsageCardTheme = 'dark' | 'light';

export interface UsageDay {
	day: number;
	tokens: number;
	generations: number;
}

export interface UsageHour {
	tokens: number;
	generations: number;
}

export interface UsagePeriod {
	tokenBreakdown?: TokenUsage;
	totalTokens: number;
	entries: ModelUsageEntry[];
	projects?: Array<UsageCount & { name: string; path?: string }>;
	days?: UsageDay[];
	hours?: UsageHour[];
	totalGenerations: number;
	conversationCount: number;
}

export interface ModelUsageSummary {
	ranges: Record<UsageRange, UsagePeriod>;
	scannedAt: number;
}

export interface DailyUsageEntry {
	date: string;
	category: string;
	consumed: number;
}

export type GlobalResetAnnouncementType = 'reset' | 'limit';

export interface GlobalResetAnnouncement {
	date: string;
	type: GlobalResetAnnouncementType;
	text: string;
	url?: string;
}

export interface GlobalResetsData {
	updatedAt: string;
	announcements: GlobalResetAnnouncement[];
}

export type ProcessId = number;

export interface ProcessInfo {
	pid: ProcessId;
	parentPid?: ProcessId;
	cmd: string;
}

export type StatusBarDisplayItem = 'gemini' | 'other' | 'average' | 'total';

export type StatusBarDisplayMode = StatusBarDisplayItem | 'all';

export type StatusBarLimitDisplayMode = '5h' | 'weekly' | 'both' | 'only5h';

export type StatusBarResetTimeVisibility = 'off' | 'depleted' | 'always';

export type HistoryLimitWindow = '5h' | 'weekly';

export type HistoryLimitDisplayMode = '5h' | 'weekly' | 'both';

export type ResetTimeDisplayMode = 'relative' | 'absolute' | 'both';

export type AbsoluteTimeFormat = '24h' | '12h';

export type ServiceStatus = 'loading' | 'connected' | 'degraded' | 'disconnected' | 'glitch' | 'not-found';

export type PublicServiceState = 'up' | 'warn' | 'down' | 'unknown';

export interface PublicServiceHealthPoint {
	timestamp: number;
	value: number;
	status: 0 | 1 | 2;
}

export interface PublicServiceStatus {
	state: PublicServiceState;
	label: string;
	details?: string;
	checkedAt: number;
	url: string;
	chartEndsAt?: number;
	healthPoints?: PublicServiceHealthPoint[];
}

export interface QuotaInfo {
	remainingFraction?: number | string;
	resetTime?: string | number;
}

export interface ModelConfig {
	label: string;
	quotaInfo?: QuotaInfo;
}

export interface ServerUserStatusResponse {
	userStatus?: {
		cascadeModelConfigData?: { clientModelConfigs: ModelConfig[] };
		planStatus?: {
			planInfo?: {
				planName?: string;
			};
		};
		userTier?: {
			name?: string;
			id?: string;
			availableCredits?: {
				creditType?: string;
				creditAmount?: number | string;
				minimumCreditAmountForUsage?: number | string;
			}[];
		};
		plan?: string;
		planName?: string;
	};
	plan?: string;
	planName?: string;
}

export interface ServerQuotaSummaryGroup {
	groupId?: string;
	displayName?: string;
	buckets?: Array<{
		bucketId?: string;
		displayName?: string;
		remainingFraction?: number | string;
		resetTime?: string | number;
		window?: string;
	}>;
}

export interface ServerQuotaSummaryResponse {
	response?: {
		groups?: ServerQuotaSummaryGroup[];
	};
	groups?: ServerQuotaSummaryGroup[];
}
