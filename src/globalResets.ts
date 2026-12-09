import * as https from 'https';
import { GLOBAL_RESETS_DATA_URL, REQUEST_TIMEOUT_MS } from './constants';
import { GlobalResetAnnouncement, GlobalResetsData } from './types';
import { MAX_BUFFER_SIZE } from './utils';

const MAX_REDIRECTS = 3;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type HttpsFetchResult =
	| { body: string; etag?: string }
	| { notModified: true }
	| { redirectLocation: string };

export function parseGlobalResetsData(raw: unknown): GlobalResetsData | null {
	if (!raw || typeof raw !== 'object') {
		return null;
	}
	const record = raw as Record<string, unknown>;
	if (typeof record.updatedAt !== 'string' || !DATE_PATTERN.test(record.updatedAt)) {
		return null;
	}
	if (!Array.isArray(record.announcements)) {
		return null;
	}

	const announcements: GlobalResetAnnouncement[] = [];
	for (const item of record.announcements) {
		if (!item || typeof item !== 'object') {
			continue;
		}
		const entry = item as Record<string, unknown>;
		if (typeof entry.date !== 'string' || !DATE_PATTERN.test(entry.date)) {
			continue;
		}
		if (entry.type !== 'reset' && entry.type !== 'limit') {
			continue;
		}
		if (typeof entry.text !== 'string' || entry.text.trim().length === 0) {
			continue;
		}
		if (entry.url !== undefined && (typeof entry.url !== 'string' || !entry.url.startsWith('https://'))) {
			continue;
		}
		announcements.push({
			date: entry.date,
			type: entry.type,
			text: entry.text,
			...(entry.url !== undefined ? { url: entry.url } : {})
		});
	}

	if (announcements.length === 0) {
		return null;
	}

	return {
		updatedAt: record.updatedAt,
		announcements
	};
}

export function selectNewestGlobalResets(
	base: GlobalResetsData | null,
	candidate: GlobalResetsData | null
): GlobalResetsData | null {
	if (!candidate) {
		return base;
	}
	if (!base) {
		return candidate;
	}
	if (candidate.updatedAt > base.updatedAt) {
		return candidate;
	}
	if (candidate.updatedAt === base.updatedAt && candidate.announcements.length > base.announcements.length) {
		return candidate;
	}
	return base;
}

function fetchHttpsOnce(targetUrl: string, etag?: string): Promise<HttpsFetchResult> {
	return new Promise((resolve, reject) => {
		let settled = false;
		const settle = (fn: () => void): void => {
			if (settled) { return; }
			settled = true;
			fn();
		};

		const headers: Record<string, string> = {
			'User-Agent': 'ag-usage-vscode',
			'Accept': 'application/json'
		};
		if (etag) {
			headers['If-None-Match'] = etag;
		}

		const request = https.get(targetUrl, {
			headers,
			timeout: REQUEST_TIMEOUT_MS
		}, response => {
			const statusCode = response.statusCode ?? 0;

			if (statusCode === 304) {
				response.resume();
				settle(() => resolve({ notModified: true }));
				return;
			}

			if (statusCode >= 300 && statusCode < 400 && response.headers.location) {
				response.resume();
				const location = response.headers.location;
				settle(() => resolve({ redirectLocation: location }));
				return;
			}

			if (statusCode < 200 || statusCode >= 300) {
				response.resume();
				settle(() => reject(new Error(`Global resets HTTP ${statusCode}`)));
				return;
			}

			response.setEncoding('utf8');
			let responseData = '';
			let byteCount = 0;

			response.on('data', chunk => {
				if (settled) { return; }
				byteCount += Buffer.byteLength(chunk);
				if (byteCount > MAX_BUFFER_SIZE) {
					request.destroy();
					settle(() => reject(new Error(`Global resets response exceeded ${MAX_BUFFER_SIZE} bytes`)));
					return;
				}
				responseData += chunk;
			});

			const responseEtag = typeof response.headers.etag === 'string' ? response.headers.etag : undefined;
			response.on('end', () => settle(() => resolve({ body: responseData, etag: responseEtag })));
			response.on('error', err => settle(() => reject(err)));
		});

		request.on('timeout', () => {
			request.destroy();
			settle(() => reject(new Error('Global resets request timed out')));
		});
		request.on('error', err => settle(() => reject(err)));
	});
}

async function fetchHttpsText(initialUrl: string, maxRedirects: number, etag?: string): Promise<{ body: string; etag?: string } | null> {
	let currentUrl = initialUrl;

	for (let redirects = 0; ; redirects++) {
		const result = await fetchHttpsOnce(currentUrl, etag);
		if ('notModified' in result) {
			return null;
		}
		if ('body' in result) {
			return result;
		}
		if (redirects >= maxRedirects) {
			throw new Error('Global resets returned too many redirects');
		}
		let nextUrl: URL;
		try {
			nextUrl = new URL(result.redirectLocation, currentUrl);
		} catch {
			throw new Error(`Invalid global resets redirect URL: ${result.redirectLocation}`);
		}
		if (nextUrl.protocol !== 'https:') {
			throw new Error('Refusing non-HTTPS global resets redirect');
		}
		currentUrl = nextUrl.toString();
	}
}

export async function fetchRemoteGlobalResets(etag?: string): Promise<{ data: GlobalResetsData; etag?: string } | null> {
	const response = await fetchHttpsText(GLOBAL_RESETS_DATA_URL, MAX_REDIRECTS, etag);
	if (!response) {
		return null;
	}
	const parsed = parseGlobalResetsData(JSON.parse(response.body) as unknown);
	if (!parsed) {
		throw new Error('Invalid global resets payload');
	}
	return { data: parsed, etag: response.etag };
}
