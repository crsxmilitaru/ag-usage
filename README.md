<!-- markdownlint-disable MD033 -->

<h1 align="center">🚀 AG Usage</h1>

<p align="center">
  <strong>Real-time usage tracking for Antigravity AI models</strong>
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=crsx.ag-usage"><img src="https://vsmarketplacebadges.dev/version/crsx.ag-usage.png" alt="VS Marketplace Version"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=crsx.ag-usage"><img src="https://vsmarketplacebadges.dev/downloads/crsx.ag-usage.png" alt="VS Marketplace Downloads"></a>
  <a href="https://open-vsx.org/extension/crsx/ag-usage"><img src="https://img.shields.io/open-vsx/v/crsx/ag-usage?logo=open-vsx&label=Open%20VSX&logoColor=white" alt="Open VSX Version"></a>
  <a href="https://open-vsx.org/extension/crsx/ag-usage"><img src="https://img.shields.io/open-vsx/dt/crsx/ag-usage" alt="Open VSX Downloads"></a>
  <br>
  <a href="https://github.com/crsxmilitaru/ag-usage"><img src="https://img.shields.io/badge/GitHub-Repository-181717?logo=github&logoColor=white" alt="GitHub"></a>
  <a href="https://github.com/crsxmilitaru/ag-usage/stargazers"><img src="https://img.shields.io/github/stars/crsxmilitaru/ag-usage" alt="GitHub Stars"></a>
  <a href="https://github.com/crsxmilitaru/ag-usage/blob/main/LICENSE"><img src="https://img.shields.io/github/license/crsxmilitaru/ag-usage?style=flat" alt="License"></a>
  <a href="https://www.paypal.com/donate?hosted_button_id=MZQS5CZ68NGEW"><img src="https://img.shields.io/badge/Donate-PayPal-00457C?logo=paypal&logoColor=white" alt="Donate"></a>
</p>

---

## ✨ Features

- **Live sync & auto-refresh**: Automatically syncs usage after Antigravity AI turns, when quota reset timers expire, and when refocusing the window, alongside periodic polling every 60 seconds by default. Background refreshes pause when the IDE window is unfocused by default.
- **Shared history**: Quota history and daily usage are stored in `~/.gemini/ag-usage/history.json` and stay synced across multiple Antigravity IDE windows, profiles, and VS Code instances.
- **Works in VS Code too**: Detects both the Antigravity IDE's `language_server` process and the `agy` hub started by the Google Antigravity extension for VS Code.
- **Cross-platform**: Fully compatible with **Windows**, **macOS**, and **Linux**.

### Dashboard panel

- **Plan & Extra Credits**: Displays your current Antigravity plan and remaining Extra Credits.

- **Service health**: Shows public Google Antigravity service health and outage reports from StatusGator.

  <p align="center">
    <img src="https://raw.githubusercontent.com/crsxmilitaru/ag-usage/main/assets/service-health.png" alt="AG Usage Service Health Preview" width="368">
  </p>

- **Quota cards & history**: Displays your current model quotas alongside an interactive usage history log with trend sparklines.

- **Reset timeline**: Displays a visual timeline of upcoming weekly quota resets across days.

  <p align="center">
    <img src="https://raw.githubusercontent.com/crsxmilitaru/ag-usage/main/assets/calendar.png" alt="AG Usage Reset Timeline Preview" width="368">
  </p>

- **Usage overview**: Shows your **Last 30 days** totals (tokens, generations, and chats) and a daily bar chart in the sidebar. Click it to open the full **Usage Overview** editor tab with time filters (**Today**, **Last 7 days**, **Last 30 days**, **All time**), **By model** / **By project** rankings with hover token breakdowns, and a one-click **Usage Card** exporter (PNG/SVG snapshot with token breakdown, cache hit rate, top models, peak hour, streak, average per day, and estimated API value).

  <p align="center">
    <img src="https://raw.githubusercontent.com/crsxmilitaru/ag-usage/main/assets/usage-overview.png" alt="AG Usage Overview Preview" width="368">
  </p>

- **Usage activity**: Tracks your daily usage intensity with an interactive monthly heatmap.

  <p align="center">
    <img src="https://raw.githubusercontent.com/crsxmilitaru/ag-usage/main/assets/activity.png" alt="AG Usage Activity Heatmap Preview" width="368">
  </p>

- **Global resets**: Displays official Antigravity global quota resets and limit changes on a dedicated monthly calendar.

  <p align="center">
    <img src="https://raw.githubusercontent.com/crsxmilitaru/ag-usage/main/assets/global-resets.png" alt="AG Usage Global Resets Calendar Preview" width="368">
  </p>

- **Customizable layout**: Lets you reorder or hide dashboard sections from the Settings editor tab or via extension settings.

### Status bar item

- **Configurable display**: Shows your model quota usage directly in the status bar.

  <p align="center">
    <img src="https://raw.githubusercontent.com/crsxmilitaru/ag-usage/main/assets/statusbar.png" alt="AG Usage Status Bar Preview" height="32">
  </p>

- **Detailed tooltip**: Hover over the status bar item to see a detailed breakdown, visual progress bars, and the weekly reset timeline for model categories (as they are calculated by Antigravity):
  - **Gemini** - Gemini Pro and Gemini Flash models
  - **Other** - Claude and GPT models

  <p align="center">
    <img src="https://raw.githubusercontent.com/crsxmilitaru/ag-usage/main/assets/tooltip.png" alt="AG Usage Tooltip Preview" width="520">
  </p>

- **Quota reset timer**: Each model category displays the time remaining until quota resets. Time is displayed only when the Antigravity quota reset timer is triggered (first use of the AI model after a 100% usage).

## 📖 Usage

1. **Install** the extension.
2. Make sure the **Antigravity IDE** or the **Antigravity extension for VS Code** ([`google.google-antigravity`](https://marketplace.visualstudio.com/items?itemName=Google.google-antigravity)) is running and logged in.
3. Look for the 🚀 icon in the right part of the bottom status bar.
4. **Hover** over the icon to view detailed usage per model category, or **click** it to refresh data manually.
5. Open the **AG Usage** view in the Activity Bar to access the full dashboard panel.

## 📝 Configuration

- `ag-usage.liveSync`: Automatically sync usage right after Antigravity AI turns, when quota reset timers expire, and when refocusing the window. Default is `true`.

- `ag-usage.refreshInterval`: Periodic refresh interval (in seconds). Set to `0` to disable periodic polling. Default is `60`.

- `ag-usage.pauseWhenUnfocused`: Pause automatic background refresh when the VS Code window is not focused. Default is `true`.

- `ag-usage.statusBarDisplay`: List of items to display in the status bar, in order. Default is `["gemini", "other"]`. Available items:
  - `gemini` - Gemini usage
  - `other` - Other usage
  - `average` - Average usage across all groups
  - `total` - Weighted total usage across all models

- `ag-usage.statusBarLimitDisplay`: Control how to display the quota limits in the status bar. Options:
  - `5h` - Shows only the 5-hour quota (omits groups without 5-hour limits)
  - `weekly` - Shows only the weekly quota
  - `both` (default) - Shows both 5-hour and weekly quotas

- `ag-usage.statusBarFiveHourResetTimeVisibility`: When to show 5-hour quota reset times in the status bar. Options:
  - `off` - Never show 5-hour reset times in the status bar
  - `depleted` (default) - Replace the 5-hour percentage with the reset time when it reaches 0%
  - `always` - Always show the 5-hour reset time next to the quota percentage

- `ag-usage.statusBarFiveHourResetTime`: Format for the 5-hour reset time in the status bar (uses `ag-usage.absoluteTimeFormat` and `ag-usage.dateFormatLocale`). Options:
  - `relative` (default) - Show relative reset time (e.g., `~2h 15m`)
  - `absolute` - Show absolute local reset time (e.g., `15:00`)
  - `both` - Show both relative and absolute reset times (e.g., `~2h 15m / 15:00`)

- `ag-usage.statusBarWeeklyResetTimeVisibility`: When to show weekly quota reset times in the status bar. Options:
  - `off` - Never show weekly reset times in the status bar
  - `depleted` (default) - Replace the weekly percentage with the reset time when it reaches 0%
  - `always` - Always show the weekly reset time next to the quota percentage

- `ag-usage.statusBarWeeklyResetTime`: Format for the weekly reset time in the status bar (uses `ag-usage.absoluteTimeFormat` and `ag-usage.dateFormatLocale`). Options:
  - `relative` (default) - Show relative reset time (e.g., `~5d 2h`)
  - `absolute` - Show absolute local reset time (e.g., `12/27 09:00`)
  - `both` - Show both relative and absolute reset times (e.g., `~5d 2h / 12/27 09:00`)

- `ag-usage.statusBarAlignment`: Control the alignment of the status bar item. Options: `Left`, `Right` (default).

- `ag-usage.statusBarPriority`: Control the priority of the status bar item. Higher values move the item further to the left (for Right alignment). Default is `100`.

- `ag-usage.tooltipResetTimeline`: Show the weekly reset timeline in the status bar tooltip. Default is `true`.

- `ag-usage.notifyOnFullQuota`: Show a notification when a model category's quota refills to 100%. Default is `false`.

- `ag-usage.notifyOnGlobalReset`: Show a notification when a new global quota reset announcement lands. Default is `false`.

- `ag-usage.notifyOnServiceHealthIssue`: Show a notification when Google Antigravity service health is degraded or down (requires `ag-usage.enablePublicStatus`). Default is `false`.

- `ag-usage.lowQuotaNotificationThreshold`: Percentage threshold to show a warning when quota drops below this value. Default is `0` (disabled). Set to a value like `10` to enable.

- `ag-usage.weeklyResetSoonThresholdHours`: Hours before a weekly quota reset to show a notification (`1` to `72`). Default is `0` (disabled).

- `ag-usage.resetTimeDisplay`: How to display the quota reset time. Options: `relative`, `absolute`, `both` (default).

- `ag-usage.absoluteTimeFormat`: Time format for absolute reset time display. Options: `24h` (default), `12h`.

- `ag-usage.dateFormatLocale`: Locale for date formatting (e.g., `'en-US'`, `'ro-RO'`, `'default'`). Default is `'default'`.

- `ag-usage.enableHistoryTracking`: Enable tracking of quota usage history over time (stored in `~/.gemini/ag-usage/history.json` and shared across IDE instances). Default is `true`.

- `ag-usage.historyLimitDisplay`: Which quota limit windows to display in the history chart and editor tab. Options: `both` (default), `5h`, `weekly`.

- `ag-usage.enablePublicStatus`: Fetch public Google Antigravity service health from StatusGator. When disabled, the dashboard only checks the local usage API. Default is `true`.

- `ag-usage.usageMetric`: Rank models and projects by `tokens` (default) or `generations`. If token counts are unavailable, select **Generations** to see rankings.

- `ag-usage.panelSections`: Dashboard section order (`plan`, `health`, `quotas`, `resets`, `usage`, `activity`, `globalResets`). Prefix a section with `!` to hide it (for example `!health`). Reorder or hide sections from the Settings editor tab, or edit this list in settings. Default is all seven in that order.

- `ag-usage.maxHistoryItems`: Maximum number of history items to persist per group. Default is `50`.

## ⚙️ Commands

- `ag-usage.refresh`: Manually triggers a scan for the Antigravity process and updates usage statistics.

- `ag-usage.openSettings`: Opens the AG Usage configuration page.

- `ag-usage.openPanel`: Opens the AG Usage dashboard sidebar.

- `ag-usage.exportHistory`: Exports the metadata history log to a JSON file (available in the dashboard title bar).

- `ag-usage.openUsageCard`: Opens the Usage Card snapshot preview to export a shareable PNG/SVG card or copy the SVG.

## 🔒 Security & Privacy

- **Local quota communication:** The extension reads quota data from your local Antigravity process over localhost.
- **Public status & global resets:** The dashboard fetches public Google Antigravity service health from StatusGator (controlled by `ag-usage.enablePublicStatus`) and announced global quota resets.
- **Usage overview:** The extension reads local Antigravity conversation databases in read-only mode. Model and project rankings are calculated locally.
- **Limited local persistence:** It stores quota history and daily usage metadata locally in `~/.gemini/ag-usage/history.json` (category, quota delta, timestamps, reset time) to power the history chart and activity heatmap across IDE instances.

## 📝 Notes

- Data from server may have a 3-5 minute margin of error. This can result in a "Soon" status or temporary delays in quota synchronization.

- Usage overview requires `node:sqlite` in the extension host and readable local conversation databases. The token counts show recorded consumption. They cannot tell you how many tokens remain in your quota.

- Starting with Antigravity 1.18.3, native quota tracking is available under the `Antigravity User Settings > Models` page.

## 💡 Inspiration

- This extension was inspired by the [AntigravityQuota](https://github.com/ArataAI/AntigravityQuota) extension, which provides similar functionality.
- Also, inspired by the [progressbar](https://github.com/guibranco/progressbar) idea for creating progress bars in markdown tooltips because VS Code extension API does not support pop-up menus like the GitHub Copilot one.

---

<p align="center">
  <strong>💖 Support the Development</strong><br><br>
  If you find this extension useful, consider buying me a coffee!<br><br>
  <a href="https://www.paypal.com/donate?hosted_button_id=MZQS5CZ68NGEW">
    <img src="https://www.paypalobjects.com/en_US/i/btn/btn_donateCC_LG.gif" alt="Donate with PayPal" />
  </a>
</p>

---

<p align="center">
  <strong>🙏 Thank you for using AG Usage!</strong>
</p>
