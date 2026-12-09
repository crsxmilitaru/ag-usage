# AG Usage Global Resets Worker

Cloudflare Worker that checks `@_mohansolo` on X every 15 minutes via Cron Triggers, stores detected global quota resets/limit changes in KV (writing only when new announcements appear), and serves `globalResets.json` at the edge with `ETag` / `304 Not Modified` caching.

## Setup & Deploy

1. Install dependencies and generate types:
   ```bash
   cd worker
   npm install
   npm run typegen
   ```
2. Create a KV namespace and copy its `id` into `worker/wrangler.jsonc`:
   ```bash
   npx wrangler kv namespace create RESETS_KV
   ```
3. (Optional) Configure a custom RSS feed URL in `worker/wrangler.jsonc` (`X_RSS_URLS`) and/or set an admin token for manual `POST /refresh` or `POST /announcements` calls:
   ```bash
   npx wrangler secret put ADMIN_TOKEN
   ```
4. Deploy:
   ```bash
   npm run deploy
   ```
5. Update `GLOBAL_RESETS_DATA_URL` in `src/constants.ts` to your deployed Worker URL:
   ```ts
   export const GLOBAL_RESETS_DATA_URL = 'https://ag-usage-global-resets.<your-subdomain>.workers.dev/global-resets.json';
   ```
