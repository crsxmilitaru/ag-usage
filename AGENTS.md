# Project: AG Usage VS Code Extension

## Overview

AG Usage (`ag-usage`) is a Visual Studio Code extension designed to monitor and display real-time usage and quotas for Antigravity AI models (Gemini, Claude, etc.) directly in the status bar and an interactive sidebar webview dashboard.

## Tech Stack

- **Framework**: VS Code Extension API (`^1.107.0`)
- **Language**: TypeScript (target ES2022, Node16 module resolution)
- **Build Tool**: esbuild (`^0.28.2`)
- **Linter**: ESLint v9+ flat config (`eslint.config.mjs`, `typescript-eslint`)
- **Runtime**: Node.js (VS Code Extension Host, `.nvmrc` specifies `v26.14.0`)

## Project Structure

- `src/extension.ts`: Extension entry point. Handles activation, deactivation, command registrations (refresh, settings, panel, history export), configuration change events, `ExtensionState` lifecycle management, and refresh scheduling.
- `src/api.ts`: API interaction layer. Discovers running Antigravity processes, extracts CSRF tokens and ports, communicates with internal `LanguageServerService` endpoints (`RetrieveUserQuotaSummary`, `GetUserStatus`, `GetUnleashData`), and aggregates quota statistics.
- `src/renderer.ts`: Status bar rendering logic. Constructs status bar text, countdown indicators, and rich Markdown tooltips.
- `src/panel/`: Webview panel provider and dashboard rendering modules:
- `src/panel/index.ts`: `UsageViewProvider` implementing `vscode.WebviewViewProvider`, HTML assembly, and customizable section layout handling.
- `src/panel/cards.ts`: Plan/credits top row, quota cards, bucket progress bars, and history sparklines/lists.
- `src/panel/widgets.ts`: StatusGator health chart, reset timeline widget, usage activity heatmap, global resets calendar, and most used models section.
- `src/panel/screens.ts`: Loading, not-found, and error screens, inline error and support banners, fallback error HTML, and tooltip attribute builders.
- `src/panel/styles.ts`: Dashboard CSS styles.
- `src/panel/script.ts`: Client-side webview interaction script.
- `src/panel/settings.ts`: In-panel settings state normalization, validation, persistence, and HTML rendering.
- `src/panel/settingsStyles.ts`: In-panel settings CSS styles.
- `src/panel/settingsScript.ts`: Client-side in-panel settings interaction and validation script.
- `src/watcher.ts`: File system watcher (`ConversationWatcher`) monitoring Antigravity conversation directories for Live Sync refreshes.
- `src/history.ts`: State management for quota history and daily usage tracking (`QuotaHistory`, `QuotaHistoryEntry`, `DailyUsageEntry`).
- `src/historyStorage.ts`: Shared disk persistence (`HistoryStorage`) for syncing quota history and daily usage across IDE windows.
- `src/globalResets.ts`: Runtime remote fetcher and validator for `globalResets.json` with `globalState` cache.
- `src/supportBanner.ts`: State management for the dashboard support banner (`SupportBannerState`): panel-open threshold and dismissal, persisted in global state.
- `src/modelusage.ts`: Local model usage scanner. Parses SQLite `gen_metadata` generation records across Antigravity storage directories (`~/.gemini/antigravity`, `~/.gemini/antigravity-ide`, `~/.gemini/antigravity-cli`) and aggregates per-model, per-thinking-level generation counts for the "Most Used Models" panel section.
- `src/formatter.ts`: Helper functions for formatting dates, times, relative countdowns, quota percentages, connection error details, and error tooltips.
- `src/timeline.ts`: Shared weekly reset timeline model builder, day/position math, dot clustering, and category color metadata used by both the dashboard widget and status bar tooltip.
- `src/notifications.ts`: Quota alerts and threshold notifications (`NotificationManager`) for full quota refills and low quota warnings.
- `src/statusgator.ts`: Public service status monitor. Scrapes and parses Google Antigravity service health and outage reports from StatusGator.
- `src/environment.ts`: Environment detection helper (e.g., detects if running inside Antigravity IDE or standard VS Code).
- `src/platform.ts`: Cross-platform process query strategies (`WindowsPlatform` and `UnixPlatform`) for querying OS processes and parsing network ports.
- `src/constants.ts`: Configuration keys, command IDs, context keys, default values, panel section definitions, API endpoints, time constants, and UI theme colors.
- `src/types.ts`: TypeScript interfaces and type definitions for API responses, quota metrics, platform discovery, and extension state.
- `src/utils.ts`: General helper utilities (data sanitization, PID/port validation, delay, HTML escaping, model name normalization, and panel section layout reordering/hiding).
- `package.json`: Defines extension manifest, activation events, sidebar webview view container, commands, configuration properties, menus, and build scripts.
- `tsconfig.json`: TypeScript compiler configuration.
- `eslint.config.mjs`: ESLint configuration for code quality and style rules.
- `dev/`: Development mock data (`testData.json`) and data structure documentation (`AVAILABLE_DATA.md`).
- `scripts/convert-svg.js`: Asset conversion script for generating PNG icons from SVG assets using `@resvg/resvg-js`.
- `worker/`: Cloudflare Worker (`ag-usage-global-resets`) that checks `@_mohansolo` every 15 minutes via Cron Triggers, stores new announcements in KV, and serves `globalResets.json` at the edge with `ETag` / `304` caching.

## Coding Guidelines

### General

- **Clarity**: Prioritize code readability, maintainability, and clean separation of concerns.
- **Async/Await**: Use `async/await` for all asynchronous operations.
- **Error Handling**: Catch errors explicitly. Log failures to the extension's output channel using `ExtensionState.log` rather than `console.log`. Never use empty catch blocks.
- **State**: Centralize extension state management within the `ExtensionState` class.

### Style & Conventions

- **Indentation**: Follow the existing indentation style (use tabs).
- **Naming Operations**:
  - Variables/Functions: `camelCase`
  - Classes/Interfaces: `PascalCase`
  - **Interface Naming**: Do NOT prefix interfaces with `I` (e.g., use `UsageStatistics`, not `IUsageStatistics`).
- **Semicolons**: Always use semicolons at the end of statements.
- **Quotes**: Use single quotes `'` for strings, except when template literals are needed.
- **Line Endings**: Use CRLF line endings.

### Configuration

- New settings must be defined in the `contributes.configuration` section of `package.json`.
- Access configuration using `vscode.workspace.getConfiguration('ag-usage')`.
- Handle configuration updates dynamically in the `vscode.workspace.onDidChangeConfiguration` event listener.

## Development Workflow

- **Build**: `npm run compile` to build the minified extension bundle using esbuild.
- **Watch Mode**: `npm run watch` to automatically rebuild on file changes with sourcemaps enabled.
- **Lint**: `npm run lint` or `npm run lint:fix` to run ESLint across TypeScript source files.
- **Packaging**: `npm run package` to generate a `.vsix` file using `@vscode/vsce`.
- **Publishing**: `npm run publish` (or `publish:vsce` / `publish:ovsx`) for marketplace releases.
- **Mock Data**: Run with `AG_USAGE_MOCK_DATA=true` (or use the "Run Extension (Mock Data)" launch configuration) to test UI rendering against `dev/testData.json` when the backend process is unavailable.
