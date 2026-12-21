type GlobalResetAnnouncementType = 'reset' | 'limit';

interface GlobalResetAnnouncement {
	date: string;
	type: GlobalResetAnnouncementType;
	text: string;
	url?: string;
}

interface GlobalResetsData {
	updatedAt: string;
	announcements: GlobalResetAnnouncement[];
}

const X_HANDLE = '_mohansolo';
const KV_KEY = 'globalResets:v1';
const EDGE_CACHE_SECONDS = 300;
const FETCH_TIMEOUT_MS = 10000;
const MAX_FEED_BYTES = 256 * 1024;
const USER_AGENT = 'Mozilla/5.0 (compatible; ag-usage-global-resets-worker/1.0; +https://github.com/crsxmilitaru/ag-usage)';

const NAMED_HTML_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
	rsquo: '\u2019',
	lsquo: '\u2018',
	rdquo: '\u201d',
	ldquo: '\u201c',
	ndash: '\u2013',
	mdash: '\u2014',
	hellip: '\u2026'
};

function decodeHtmlEntities(value: string): string {
	return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
		const lower = entity.toLowerCase();
		if (lower.startsWith('#x')) {
			const code = parseInt(lower.slice(2), 16);
			return Number.isFinite(code) ? String.fromCodePoint(code) : match;
		}
		if (lower.startsWith('#')) {
			const code = parseInt(lower.slice(1), 10);
			return Number.isFinite(code) ? String.fromCodePoint(code) : match;
		}
		return NAMED_HTML_ENTITIES[lower] ?? match;
	});
}

function stripCdata(value: string): string {
	return value.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1');
}

function cleanPostText(raw: string): string {
	const withoutTags = stripCdata(raw)
		.replace(/<br\s*\/?>/gi, ' ')
		.replace(/<\/p>/gi, ' ')
		.replace(/<[^>]+>/g, ' ');
	return decodeHtmlEntities(withoutTags)
		.replace(/\s+/g, ' ')
		.trim();
}

const TAG_REGEX_CACHE = new Map<string, RegExp>();

function getTagRegex(tag: string): RegExp {
	let regex = TAG_REGEX_CACHE.get(tag);
	if (!regex) {
		const escaped = tag.replace(':', '\\:');
		regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
		TAG_REGEX_CACHE.set(tag, regex);
	}
	return regex;
}

function extractTag(block: string, tagNames: string[]): string {
	for (const tag of tagNames) {
		const match = block.match(getTagRegex(tag));
		if (match?.[1]) {
			return match[1].trim();
		}
	}
	return '';
}

function extractAtomLink(block: string): string {
	const attrMatch = block.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i);
	if (attrMatch?.[1]) {
		return decodeHtmlEntities(attrMatch[1].trim());
	}
	return decodeHtmlEntities(stripCdata(extractTag(block, ['link', 'guid'])));
}

function canonicalizeStatusUrl(rawUrl: string): string | undefined {
	if (!rawUrl) { return undefined; }
	const match = rawUrl.match(/(?:x\.com|twitter\.com|xcancel\.com|nitter\.[^/]+)\/([^/]+)\/status\/(\d+)/i);
	if (!match) {
		return rawUrl.startsWith('https://') ? rawUrl : undefined;
	}
	return `https://x.com/${match[1]}/status/${match[2]}`;
}

function extractStatusId(url?: string): string | null {
	if (!url) { return null; }
	const match = url.match(/\/status\/(\d+)/);
	return match?.[1] ?? null;
}

function toUtcDateString(rawDate: string): string | null {
	if (!rawDate) { return null; }
	const parsed = new Date(rawDate);
	if (Number.isNaN(parsed.getTime())) { return null; }
	return parsed.toISOString().slice(0, 10);
}

interface ParsedPost {
	date: string;
	text: string;
	url?: string;
}

function parseRssOrAtom(xml: string): ParsedPost[] {
	const posts: ParsedPost[] = [];
	const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? [];

	for (const block of itemMatches) {
		const rawBody = extractTag(block, ['description', 'content:encoded', 'content', 'title']);
		const rawTitle = extractTag(block, ['title']);
		const text = cleanPostText(rawBody || rawTitle);
		if (!text || /^RT\s+(?:by\s+)?@/i.test(text)) {
			continue;
		}
		const date = toUtcDateString(stripCdata(extractTag(block, ['pubDate', 'published', 'updated', 'dc:date'])));
		if (!date) {
			continue;
		}
		const url = canonicalizeStatusUrl(extractAtomLink(block));
		posts.push({ date, text, ...(url ? { url } : {}) });
	}

	return posts;
}

function parseSyndicationHtml(html: string): ParsedPost[] {
	const match = html.match(/<script\s+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
	if (!match?.[1]) { return []; }
	const data = JSON.parse(match[1]) as {
		props?: {
			pageProps?: {
				timeline?: {
					entries?: Array<{
						content?: {
							tweet?: {
								retweeted_status?: unknown;
								full_text?: string;
								text?: string;
								created_at?: string;
								id_str?: string;
								id?: string;
								user?: { screen_name?: string };
							};
						};
					}>;
				};
			};
		};
	};
	const entries = data?.props?.pageProps?.timeline?.entries;
	if (!Array.isArray(entries)) { return []; }

	const posts: ParsedPost[] = [];
	for (const entry of entries) {
		const tweet = entry?.content?.tweet;
		if (!tweet || tweet.retweeted_status) {
			continue;
		}
		const rawText = tweet.full_text ?? tweet.text;
		if (typeof rawText !== 'string') {
			continue;
		}
		const text = decodeHtmlEntities(rawText.replace(/\s+/g, ' ').trim());
		if (!text || /^RT\s+(?:by\s+)?@/i.test(text)) {
			continue;
		}
		const date = toUtcDateString(tweet.created_at ?? '');
		if (!date) {
			continue;
		}
		const screenName = tweet.user?.screen_name || X_HANDLE;
		const id = tweet.id_str || tweet.id;
		const url = id ? `https://x.com/${screenName}/status/${id}` : undefined;
		posts.push({ date, text, ...(url ? { url } : {}) });
	}
	return posts;
}

function classifyAnnouncement(text: string): GlobalResetAnnouncementType | null {
	const hasQuotaWord = /\b(quotas?|rate\s*limits?)\b/i.test(text);
	const hasContextWord = /\b(antigravity|agy|gemini|argon|neon|carbon|hydrogen|everyone|all\s+users|all\s+paid|paid\s+(?:plans?|tiers?)|weekly|for\s+the\s+week)\b/i.test(text);
	if (!hasQuotaWord || !hasContextWord) {
		return null;
	}

	const isResetAnnouncement = /\b(resetting|just\s+reset|we(?:'ve|'re|\s+have|\s+are)?(?:\s+also|\s+all|\s+going\s+to|\s+gone\s+ahead\s+and)?\s+reset(?:ting)?|rolled\s+out\s+quota\s+resets?|officially\s+reset|hit\s+refresh\s+on\s+everyone'?s)\b/i.test(text);
	if (/\?$/.test(text.trim()) && !isResetAnnouncement) {
		return null;
	}
	if (isResetAnnouncement) {
		return 'reset';
	}

	const isLimitChange = /\b(tripled|doubled|\d+x(?:'?ing|'?d)?|increased?\s+(?:the\s+)?(?:cache\s+hit\s+rate|.*?\b(?:quota|usage|limits?))|more\s+(?:tasks|done)\s+(?:within|in)\s+quota|cache\s+hit\s+rate)\b/i.test(text);
	if (isLimitChange) {
		return 'limit';
	}

	return null;
}

function normalizeTextKey(text: string): string {
	return text.toLowerCase().replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
}

async function readLimitedText(response: Response, maxBytes: number): Promise<string> {
	if (!response.body) {
		return '';
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	while (true) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		totalBytes += value.byteLength;
		if (totalBytes > maxBytes) {
			await reader.cancel();
			throw new Error(`Response exceeded ${maxBytes} bytes`);
		}
		chunks.push(value);
	}

	const merged = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder().decode(merged);
}

async function fetchFeedText(url: string): Promise<string> {
	const response = await fetch(url, {
		headers: {
			'User-Agent': USER_AGENT,
			'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9'
		},
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
	});
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
	return readLimitedText(response, MAX_FEED_BYTES);
}

async function fetchPostsFromSources(customRssUrls: string[]): Promise<{ posts: ParsedPost[]; errors: string[]; sourceUrl?: string }> {
	const sources = [
		...customRssUrls.map(url => ({ type: 'rss' as const, url })),
		{ type: 'rss' as const, url: `https://xcancel.com/${X_HANDLE}/rss` },
		{ type: 'rss' as const, url: `https://nitter.net/${X_HANDLE}/rss` },
		{ type: 'rss' as const, url: `https://nitter.poast.org/${X_HANDLE}/rss` },
		{ type: 'rss' as const, url: `https://nitter.privacyredirect.com/${X_HANDLE}/rss` },
		{ type: 'rss' as const, url: `https://rsshub.app/twitter/user/${X_HANDLE}` },
		{ type: 'syndication' as const, url: `https://syndication.twitter.com/srv/timeline-profile/screen-name/${X_HANDLE}` }
	];

	const errors: string[] = [];
	for (const source of sources) {
		try {
			const body = await fetchFeedText(source.url);
			const posts = source.type === 'syndication'
				? parseSyndicationHtml(body)
				: parseRssOrAtom(body);
			if (posts.length > 0) {
				return { posts, errors, sourceUrl: source.url };
			}
			errors.push(`${source.url}: 0 posts parsed`);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			errors.push(`${source.url}: ${message}`);
		}
	}

	return { posts: [], errors };
}

async function loadCurrentData(env: Env): Promise<GlobalResetsData> {
	const stored = await env.RESETS_KV.get<GlobalResetsData>(KV_KEY, {
		type: 'json',
		cacheTtl: EDGE_CACHE_SECONDS
	});
	if (stored && Array.isArray(stored.announcements) && stored.announcements.length > 0) {
		return stored;
	}
	return { updatedAt: '', announcements: [] };
}

function mergeAnnouncements(current: GlobalResetsData, incoming: GlobalResetAnnouncement[]): { nextData: GlobalResetsData; addedCount: number } {
	const existing = current.announcements;
	const seenIds = new Set<string>();
	const seenTextKeys = new Set<string>();

	for (const item of existing) {
		const id = extractStatusId(item.url);
		if (id) { seenIds.add(id); }
		seenTextKeys.add(`${item.date}:${normalizeTextKey(item.text)}`);
	}

	const added: GlobalResetAnnouncement[] = [];
	for (const item of incoming) {
		const id = extractStatusId(item.url);
		const textKey = `${item.date}:${normalizeTextKey(item.text)}`;
		if ((id && seenIds.has(id)) || seenTextKeys.has(textKey)) {
			continue;
		}
		if (id) { seenIds.add(id); }
		seenTextKeys.add(textKey);
		added.push(item);
	}

	if (added.length === 0) {
		return { nextData: current, addedCount: 0 };
	}

	const merged = [...added, ...existing].sort((a, b) => b.date.localeCompare(a.date));
	const newestDate = merged.reduce((max, item) => (item.date > max ? item.date : max), current.updatedAt || '');
	return {
		nextData: {
			updatedAt: newestDate,
			announcements: merged
		},
		addedCount: added.length
	};
}

async function purgeEdgeCache(origin?: string): Promise<void> {
	if (!origin) { return; }
	const cache = caches.default;
	await Promise.all([
		cache.delete(new Request(`${origin}/global-resets.json`)),
		cache.delete(new Request(`${origin}/`))
	]);
}

async function syncFromFeeds(env: Env, origin?: string): Promise<{ added: number; total: number; updatedAt: string }> {
	const customRssUrls = (env.X_RSS_URLS || '')
		.split(',')
		.map(u => u.trim())
		.filter(Boolean);

	const { posts, errors, sourceUrl } = await fetchPostsFromSources(customRssUrls);
	const current = await loadCurrentData(env);

	if (posts.length === 0) {
		return { added: 0, total: current.announcements.length, updatedAt: current.updatedAt };
	}

	const detected: GlobalResetAnnouncement[] = [];
	for (const post of posts) {
		const type = classifyAnnouncement(post.text);
		if (!type) {
			continue;
		}
		detected.push({
			date: post.date,
			type,
			text: post.text,
			...(post.url ? { url: post.url } : {})
		});
	}

	const { nextData, addedCount } = mergeAnnouncements(current, detected);
	if (addedCount > 0) {
		await env.RESETS_KV.put(KV_KEY, JSON.stringify(nextData));
		await purgeEdgeCache(origin);
	}

	return { added: addedCount, total: nextData.announcements.length, updatedAt: nextData.updatedAt };
}

function computeEtag(data: GlobalResetsData): string {
	return `"${data.updatedAt}-${data.announcements.length}"`;
}

function isAuthorized(request: Request, env: Env): boolean {
	const adminToken = (env as Env & { ADMIN_TOKEN?: string }).ADMIN_TOKEN;
	if (!adminToken) {
		return false;
	}
	const authHeader = request.headers.get('Authorization') || '';
	if (!authHeader.startsWith('Bearer ')) {
		return false;
	}
	const encoder = new TextEncoder();
	const provided = encoder.encode(authHeader.slice('Bearer '.length));
	const expected = encoder.encode(adminToken);
	if (provided.length !== expected.length) {
		return false;
	}
	let diff = 0;
	for (let i = 0; i < provided.length; i++) {
		diff |= provided[i] ^ expected[i];
	}
	return diff === 0;
}

function parseAnnouncementBody(raw: unknown): GlobalResetAnnouncement | null {
	if (!raw || typeof raw !== 'object') {
		return null;
	}
	const record = raw as Record<string, unknown>;
	if (typeof record.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(record.date)) {
		return null;
	}
	if (record.type !== 'reset' && record.type !== 'limit') {
		return null;
	}
	if (typeof record.text !== 'string' || record.text.trim().length === 0) {
		return null;
	}
	if (record.url !== undefined && (typeof record.url !== 'string' || !record.url.startsWith('https://'))) {
		return null;
	}
	return {
		date: record.date,
		type: record.type,
		text: record.text.trim(),
		...(record.url ? { url: record.url } : {})
	};
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);

		if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/global-resets.json')) {
			const cache = caches.default;
			const cacheKey = new Request(url.toString(), { method: 'GET' });
			const cached = await cache.match(cacheKey);
			const ifNoneMatch = request.headers.get('If-None-Match');

			if (cached) {
				const cachedEtag = cached.headers.get('ETag');
				if (ifNoneMatch && cachedEtag && ifNoneMatch === cachedEtag) {
					return new Response(null, {
						status: 304,
						headers: {
							'ETag': cachedEtag,
							'Cache-Control': `public, max-age=${EDGE_CACHE_SECONDS}, s-maxage=${EDGE_CACHE_SECONDS}`
						}
					});
				}
				return cached;
			}

			const data = await loadCurrentData(env);
			const etag = computeEtag(data);
			const cacheControl = `public, max-age=${EDGE_CACHE_SECONDS}, s-maxage=${EDGE_CACHE_SECONDS}`;
			const response = new Response(JSON.stringify(data), {
				status: 200,
				headers: {
					'Content-Type': 'application/json; charset=utf-8',
					'Cache-Control': cacheControl,
					'ETag': etag,
					'Access-Control-Allow-Origin': '*'
				}
			});

			ctx.waitUntil(cache.put(cacheKey, response.clone()));

			if (ifNoneMatch && ifNoneMatch === etag) {
				return new Response(null, {
					status: 304,
					headers: {
						'ETag': etag,
						'Cache-Control': cacheControl
					}
				});
			}

			return response;
		}

		if (request.method === 'POST' && url.pathname === '/refresh') {
			if (!isAuthorized(request, env)) {
				return Response.json({ error: 'Unauthorized' }, { status: 401 });
			}
			const result = await syncFromFeeds(env, url.origin);
			return Response.json(result);
		}

		if (request.method === 'POST' && url.pathname === '/announcements') {
			if (!isAuthorized(request, env)) {
				return Response.json({ error: 'Unauthorized' }, { status: 401 });
			}
			const announcement = parseAnnouncementBody(await request.json().catch(() => null));
			if (!announcement) {
				return Response.json({ error: 'Invalid announcement payload' }, { status: 400 });
			}
			const current = await loadCurrentData(env);
			const { nextData, addedCount } = mergeAnnouncements(current, [announcement]);
			if (addedCount > 0) {
				await env.RESETS_KV.put(KV_KEY, JSON.stringify(nextData));
				await purgeEdgeCache(url.origin);
			}
			return Response.json({ added: addedCount, total: nextData.announcements.length, updatedAt: nextData.updatedAt });
		}

		return Response.json({ error: 'Not found' }, { status: 404 });
	},

	async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
		ctx.waitUntil(syncFromFeeds(env));
	}
} satisfies ExportedHandler<Env>;
