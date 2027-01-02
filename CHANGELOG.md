# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Search or jump (Ctrl+K, ⌘K on macOS): type a few letters to open any page or settings section, or to scan, sync or set the wallpaper.
- The Overview chart can be used directly: drag to look at one stretch of time, click a day to zoom in and go back, click an Agent or model to see only its usage, and step to the previous or next period. All of it works from the keyboard.
- Ledger › Reports has a yearly report: a year in review with monthly bars, the whole-year calendar, active days, the longest streak and the top agents, models and sessions, compared with the year before. It opens on last year in January and on this year afterwards, exports to HTML and PDF, and shares through the existing five poster designs, titled with the year.
- The Gateway page ranks how fast each model has answered over the last seven days, by output speed or by the wait for the first token. It reads only the gateway's own local records.
- An account budget can now steer routing. With "Use other accounts first once over" on, routing groups move that account to the end when its budget for the day, week or month is used up, and bring it back in the next period. It stays available as a last resort, so a budget never makes a request fail. Off by default.
- DeepSeek's off-peak discount is now part of the estimate: nights, weekends and Chinese public holidays count at half the peak price, for V4-Pro and V4.1-Flash records from 17 August 2026 (Beijing time). Settings › Model prices marks these models. A price you typed yourself applies all day, as before, and amounts already stored do not change.

### Changed

- Navigation is back in a sidebar: Overview, Quotas, Ledger (Records, Sessions, Reports), Model access and Settings & cloud. Narrow windows show icons only; phone-width windows move it to the bottom. Existing page links keep working.
- Overview now leads with one number, one comparison and one chart, followed by where the usage went, how long quotas will last and the most expensive sessions. Everything else is under More analysis, closed by default.
- Quotas now answers the question first: one sentence says which quota runs out soonest at the current rate, roughly when, and where to put heavy work instead. Each quota has a line from the start of its window to the reset, with the forecast dashed, and says how much less to use when it won't last. The quota alert switch is on the same page.
- Ledger pages start with the answer. Records says how many records and how much they cost, search works as you type, rows are grouped by day with each day's total, and clicking anywhere on a row opens it. Sessions lists the most expensive sessions first, with charts under More analysis. A session's page says how its cost compares with similar sessions and steps to the previous or next one. Reports leads with its main finding and has previous and next buttons.
- Session ranking is by cost unless you choose tokens.
- The tray panel shows today's cost as a trend and the three most urgent quotas, each with the same verdict as the Quotas page. The Overview quota card says it too.
- The built-in price table now covers Claude Opus 5.6, Sonnet 5.6 and Fable 5.2, GPT-6.3 Astra, Gemini 4 Argon, GLM-5.3 and 5.4, Kimi K3.1 Pro, MiniMax M4 and M3.1 Flash, Qwen4 Max and Qwen3.8. Until now these were estimated with a generic rate. Gemini 4 Carbon (from 1 December 2026) and Gemini 3.6, 3.7 and 3.8 Flash (from 1 January 2027) move to their regular prices; earlier usage keeps the introductory price.
- New app logo: two streams merging into a letter T, white on near-black. It replaces the blue icon on the desktop app, tray, favicon, Android launcher, Quick Settings tile, notifications and share images; inside the app the mark now uses the text colour instead of the accent colour.

### Removed

- Edit layout on Overview. The order is now fixed, and saved card orders, hidden cards and named layouts no longer apply. Choosing which quota sources show is still available from the quota card.

### Fixed

- Some tool icons, such as Codex, could disappear from the records table at certain window widths.
- Importing usage from an external ledger again no longer drops its older calls after that ledger has moved them into archived files. If an archived file cannot be read, the import stops and the previous import stays as it was.

## [2.1.0]

### Added

- The Gateway page status line shows how many requests the local gateway is handling against its limit ("In flight 2 / 8"). When the limit is reached it turns into a warning that says new requests get a 503.
- Before an update changes the local ledger's schema, the app now saves a copy of the old ledger next to it as `tokenboard.v<old schema version>.bak` and keeps the two most recent copies it made itself; a same-named file it did not write is never removed. If rows were added after the first copy and an interrupted update is retried, the current ledger is saved alongside before anything is deleted. A new install leaves no copy. If the copy cannot be saved (for example the disk is full), the ledger is left untouched and the app says so instead of upgrading.
- Shared usage from another computer's local gateway can now reach the cloud dashboard: the selected
  WebDAV folders are read per source computer, de-duplicated by origin, and uploaded so Android shows
  the same numbers. Re-pulling or re-syncing never counts the same usage twice, and unselecting a
  computer keeps what was already uploaded. See `docs/contracts/peer-sync-v1.md` §6.
- Settings › General › Start of day: choose when a day begins (0–6). It decides which day
  late-night usage counts toward in today and this-week figures, daily and weekly budgets, exports by
  range, the behaviour page, usage anomalies and the static wallpaper; no stored record is modified.
- Weekly and monthly usage reports under Usage › Reports: totals, cache reuse, splits by Agent, model and account, change against the previous period, the most expensive sessions, quota readings and budget results. Reports export as a share image, a single-file HTML page or a PDF via print, and an optional reminder posts a system notification every Monday (or on the 1st) at 09:00.
- Unsigned Linux x64 packages (AppImage, deb, rpm) built by `unsigned-linux-packages.yml`, with `tokenledger-cli` bundled. Every build installs the deb and runs the AppImage under Xvfb to check the main window, tray registration, start-at-login entry, XDG data folder, first scan and single-instance handoff.
- Start at login on Linux: the toggle in Settings › General writes an XDG autostart entry (for the AppImage it points at the image file and follows it when moved). Windows and macOS still show it as unsupported.
- Command-line tool `tokenledger-cli`: today/week/month usage with Agent, model and account breakdowns, quota remaining, budget status, gateway state and recent routes, on-demand scans, and CSV/JSON ledger export. Every command has table output and `--json` for scripts and status bars; numbers come from the same Rust code as the desktop app. See `docs/cli.md`.
- Local MCP server `tokenledger-cli mcp` (stdio, read-only): agents such as Claude Code and Codex can query usage and breakdowns, quota remaining, budget status, gateway health and recent routes, and usage anomalies, plus a `pace_usage` prompt for conserving tokens when quota is low. It opens no ports and never returns keys, credentials or request content. See `docs/mcp.md`.
- Local model gateway with a persistent accounting ledger: old logs import idempotently, and both local statistics and cloud aggregates read from that ledger. A failed import preserves newly billed usage instead of dropping it.
- Antigravity CLI scanning across both of its roots, reading real input, output, and cache-read values. Local schema advanced to v16 to record usage provenance and the "cache write unknown" state; rows estimated by older versions carry an estimate badge.
- Quota clearing now persists a local stop before dispatching, so an interrupted clear can recover. Compatible with older PostgREST versions; the cloud rejects observations more than five minutes in the future.
- Deep links into settings now switch pages correctly while the app is running. The usage records page shows the active filter and can clear it in one action.
- Android widget and dashboard visual refresh, including brand icons, input/output share bars on KPI cards, quota overview progress bars, and reduced visual noise in settings.
- VS Code status bar extension (`extensions/vscode/`): shows today's estimated cost or the tightest quota window's remaining percentage, with a hover card and details panel for quota bars, today's per-agent split, budgets and gateway health. All figures come from the local `tokenledger-cli`; the extension reads no credentials and makes no network requests. Packaged as a .vsix by a dependency-free script; not published to the marketplace.
- Settings cards open their target page directly, and an overview line reports a quota read that is still waiting for the first observation.
- Model price table schema 2: dated price history so a price change only affects records after it takes effect, long-context tiers for GPT-5.6/GPT-6, Gemini Pro, Grok and MiniMax-M3 on per-request tools, and a daily online update from this repository with the bundled table as the offline fallback. Settings and the estimated-cost help show which table is in use, its revision and verification date.
- New-version notice on desktop: about 90 seconds after start, and then at most once every 24 hours, the app reads this repository's public release list on GitHub and compares version numbers (pre-releases included). A newer version shows a small dismissible notice in the top bar that opens the release page; nothing is downloaded or installed. In a narrow window the notice sits in the "Data scope and theme" menu and the menu button carries a dot, so the header stays on one row. The request carries only the app version. "Check for new versions" under Settings › Data & help › About TokenLedger turns it off, after which no request is sent; "Don't remind me about this version" can be undone there.
- A system file and folder picker ("Browse…") next to the backup folder, the backup file to restore and the automatic backup folder (Settings › Backup & sync) and the extra Codex folders (Settings › General), opened from the main window only; the text field still accepts a typed path, and a folder picked for the extra Codex folders is saved right away. Adds the official `tauri-plugin-dialog` on the Rust side with no dialog permission granted to any window.

### Changed

- Android: the usage tab that lists individual records is now called "Records" (「明细」), the same name the desktop app uses; it was "Requests" (「请求」).
- Changing a model's price now asks when it starts: "From today" (the default) keeps earlier amounts, "All history" recalculates them. Restoring defaults and removing a custom price follow the same choice; a first price for a model that had none still applies to all history. Settings shows the date a changed price started and lets you undo it or change the date. Later online price changes no longer alter the history of models you customised. Existing custom prices give the same amounts as before.
- With the interface set to English, exported weekly/monthly reports and usage cards, the tray, system notifications, webhook alerts, action results, error messages and `tokenledger-cli` are now in English too. `tokenledger-cli` also takes `--lang zh|en`, and otherwise uses the app's language, then the system's. JSON field names and values are unchanged, but the readable sentences in `--json` output follow the language. MCP output and the desktop wallpaper stay in Chinese.
- First launch no longer opens the setup guide as a dialog over the dashboard. On a computer with an empty ledger the app reads the local logs right away and the dashboard shows "Reading local logs…" in place, switching to the overview as soon as data arrives; the empty state with next steps appears only when that read finds nothing. The remaining setup steps (gateway, cloud sync, phone wallpaper) wait in the bottom-right "Get started n/4" chip, and the guide can still be opened from the chip or from Settings. While the ledger is still empty, the reading panel and the empty state carry a small 中文 / English switch.
- The top bar now shows the Usage / Agents / Providers / Gateway / Routing switcher only while Model access is on; with it off the app is a single usage workspace and the switcher is not drawn. Opening an Agents, Providers, Gateway or Routing link while Model access is off lands on Settings › Model access with a short notice, and the settings header gains a "Usage" back button.
- Between 601 and 1080 px wide, the usage page header stays on one row: Local / Cloud scope and the theme switch move into a "Data scope and theme" menu, which leaves more than half of a 640×520 window for content. The records table shows a right-edge fade and a "more columns" button while columns are hidden to the right.
- One entry per action on the dashboard: cards are shown, hidden, resized and reordered only in "Edit layout" (the separate "Adjust display" dialog is reduced to quota-source visibility and order, opened from the edit bar); the page-level "Refresh scan" / "Sync" button is gone because the top-bar scan and sync buttons run the same actions; the share-card button lives only in the page toolbar.
- Sessions now uses the same time-range control as Overview and Records (Today, Last 3 days, This week, This month, This year, All, Custom). Reports keep their own week / month period picker because a report always covers one whole calendar period.
- Settings has a new "Backup & sync" section holding backup and migration, WebDAV sync between computers, shared usage and external ledger import, which used to sit in "Data & help". "Scan & startup" is now "General" and also holds the interface language and the start of day. Old links and search still land on the right place.
- Settings that take effect immediately (toggles, drop-downs, the extra Codex folders box) now confirm with a small "Saved" after the setting's name instead of a toast. A failed save shows "Not saved" with a Retry button in the same place and keeps what you typed. Nothing in the row moves when either appears. Forms that still need a button (credentials, price table, budgets, backup) say so next to the button.
- Settings rows share one layout: description on the left, control on the right, with long inputs on their own full-width line. Toggles no longer drop below their label in a narrow window.
- Drop-downs across settings, the header device filter, sessions, reports and the gateway pages are one component with one look (same height, corner radius and arrow). The language drop-down in the setup guide's title bar keeps its compact 32 px height.
- Settings › Cloud account shows a three-step guide while no cloud project is configured and points to "Backup & sync" for keeping data without a cloud. Once a connection is saved, the page reads the sign-in status once when opened (a connection that is only typed, not saved, does not count); a failed read is shown in the page without a toast, and the manual button is now "Check again".
- When saving a provider or routing group fails, the reason now appears in the drawer next to the Save button and everything you typed stays, including the API key.
- Changing the gateway port now updates the address in every agent TokenLedger connected, using the same backed-up writes, and tells you which ones moved or failed. Pausing the gateway and quitting from the tray now list the agents that would lose their connection and let you choose; "When quitting the app" in Settings › Model access can restore or quit without asking. Shutting down never asks. The Gateway page says "Paused" when it is paused.
- Routing groups now move on to the next member when one answers 401, 402, 403 or 404, or returns something that isn't a model result (for example, a relay's web page). Those members cool down for 5 minutes, or until their provider's settings or key change. When every member fails, the error says why for each one. Requests sent straight to one provider are unchanged.
- CSV export has one definition for Settings, the records page and `tokenledger-cli export`. **Breaking for scripts:** the column `cost_usd` is now `reported_cost_usd` (same position, same meaning: the cost the source itself reported); `estimated_cost_usd` is unchanged. New columns are appended at the end, including `timezone`, cache reads and gateway latency. Rows now match the dashboard, so gateway requests are included and never counted twice, and CSV files written with `--output` start with a UTF-8 BOM (standard output does not).
- Online price table updates now come from a separate release channel (the repository's `prices` branch) that maintainers publish to by hand, instead of from every change merged into `main`. Until a table has been published there, the app keeps using its built-in table without showing an error.
- When the local gateway is already handling its maximum of 8 requests, the `503` it returns now carries `Retry-After: 1`, so clients and SDKs that honour it retry on their own. The gateway status also reports how many requests are in progress and the limit.
- The desktop crate's package metadata now states the MIT licence, the project as author and the repository address instead of template placeholders.
- Choosing "Cloud total" while signed out no longer jumps to another page. The app reads the sign-in state itself and explains in place, next to the button, with a shortcut to Settings › Cloud account.
- Dialogs, toasts and popovers now fade out when they close instead of vanishing; with "reduce motion" on they still close instantly. Number count-ups and chart updates are shorter (220 ms, chart entrance 360 ms).
- The usage sub-page formerly labelled "Requests" is now "Records", and its wording says "records" throughout. A line under the summary explains how "Matching rows" relates to "Records".
- The cache ratio is called "Cache reuse" everywhere (records, sessions, anomalies, exports, the usage-anomaly system notification and webhook text, and the MCP tool description) instead of mixing "cache hit" and "cache reuse". Machine-readable ids such as the anomaly kind `cacheHitDrop` and `--json` field names are unchanged.
- Agent names in the usage split, its heatmap title and the records table use the same display names as the rest of the app (for example "Codex" rather than "codex").
- The empty overview now shows which supported tools were found on this computer and the folders the scanner actually reads for them (home folder shortened to `~`). When nothing is found it lists where the scan looks for every supported tool, with "Add another folder"; the scan itself stays on the one main button above. The "Reading local logs…" panel shows the same list while the first read runs. The locations come from the scanner itself rather than a hand-written list.
- Scan and wallpaper refresh intervals are picked from minute presets instead of typed in seconds; a previously saved value that matches no preset stays as "Custom" until changed.
- Start of day: the settings note and a line on the cloud view state that cloud totals and the phone always split days at midnight.
- Single-bar charts on the Sessions page use the primary colour.
- Android: every estimated cost now carries the `≈` mark, written exactly like the desktop (`≈$18.04`, `<$0.01`, `≈$0.00`); differences, chart axis ticks and the hidden-cost mask stay unmarked. This covers the dashboard, trend, sources, calendar, records, standby display, launcher widgets, the Quick Settings tile and share posters.
- Android: the default currency is now USD, matching the desktop. Devices upgraded from an earlier version keep the currency they were showing (CNY unless USD was chosen); only new installs start in USD. Widgets, the Quick Settings tile, the standby display and share posters now follow the currency chosen in the app instead of always showing CNY.
- Android: the CNY exchange rate is now visible and editable under Me › Currency when CNY is selected. The row shows the rate in use and whether it is the built-in default or set by you, and notes that CNY amounts are estimates converted at a fixed rate that is not updated online. Input must be a plain number between 1 and 20 with at most 4 decimal places; anything else is rejected with a message under the field and nothing is saved. The build-time rate (7.2 by default) is only the initial value.
- Android: anything that opens, closes, changes place or switches page does so in one short motion that can be reversed halfway, instead of jumping in one frame: expanded details, the selected tab, source, model and device rankings, quota bars and the live routing view. Swiping back shows the page giving way under your finger, and letting go early puts it back. With the system's "remove animations" setting or the e-ink look, everything goes straight to its final state.
- Android: changing the time range, a filter or the period of a share poster keeps the previous content in place until the new data arrives (dimmed only if that takes a while) instead of clearing the page. A quick refresh no longer flashes the top bar, and the report can be shared while a refresh is still running.
- Android: on the trend chart, tap a point to read it and tap it again to put the reading away; dragging sideways reads along, and dragging up or down scrolls the page. The reading stays clear of the point it describes and no longer blocks taps underneath, and a background refresh does not close it.
- Android: panels open in one go and slide down when closed with a button. Buttons, selected items and press feedback look the same on every page; on the e-ink look, pressing a row, a card, a button or a chip shows a still highlight instead of a spreading ripple.
- Android: numbers, names, units and bars that belong to one row now sit on one line, and headings, icons and cards start on the same edge. Quota bars no longer have a gap and an unexplained dot at the end.
- Android: the first screen shown when the app opens matches the light or e-ink look chosen in the app (Android 12 and later; it takes effect the next time the app starts).
- Android: the live wallpaper follows the system language and changes gently: agents and models slide to their new place, lines fade in and out, and the age of a request ("12 s ago") is never cut off. On tablets the picture stays together in the middle.
- Android: the Usage tabs always stay on one line. When they do not fit, as in English on a narrow phone or with large text, the row scrolls sideways and keeps the selected tab in view instead of breaking a word in two.
- The built-in model gateway now starts off on a fresh install instead of listening as soon as a
  provider exists, and Settings › Model access gains a runtime section: pause the listener without
  touching the master switch, change the listen port (1024–65535, listener restarts), and restore any
  agent configuration that still has a gateway backup manifest.
- Cloud sync tells computers apart by a random device ID (`tl-` plus 16 hex digits, kept in `device-id` in the app data folder) instead of the computer's host name. On the first sync of each account, rows uploaded under the host name are moved to the device ID unchanged, so history is kept and nothing is counted twice. Device pickers mark this computer as "This device"; the wallpaper device filter and subscription device scopes follow the move.
- Linux secrets (cloud sign-in, provider API keys) are now kept in the Secret Service instead of only the kernel session keyring, so they survive logout and reboot.
- Linux scan paths honour `XDG_DATA_HOME` and `XDG_CONFIG_HOME` (OpenCode, Kilo, Hermes, Kimi Desktop, Trae, DeepSeek GUI, WorkBuddy), and the Marvis path on Linux no longer points at a macOS-style folder.

- The source and cross-platform build version moved from 1.2.77 to 2.0.0; the Android `versionCode` moved from 1002077 to 2000000.
- The version bump tool now accepts an explicit target version and keeps the Rust lockfile in sync; the default patch increment stays backwards compatible.
- Local schema v14 introduces a row revision so that a late-arriving upload acknowledgement can no longer swallow a newer change. Schema v16 adds usage provenance columns.
- A quota credential is now bound to the endpoint it was issued for, so a key cannot be replayed against a different host. Local Antigravity requests refuse redirects.
- Android session revocation and shared-refresh coordination are now persisted, so a revoked session stays revoked across restarts.
- Desktop animations now use one set of speeds, so panels, dialogs, switches and progress bars move alike. Turning on "reduce motion" in the system settings applies everywhere, including the jump to the cloud sign-in form.
- The static wallpaper writes token counts the same way as the dashboard: billions are shown as B, and 999,999 reads 1.00M instead of 1000.0K. Chart axis labels follow the same rule.
- `tokenledger-cli` tables and MCP text write numbers the way the app does (`1.6K`, `<$0.01`, `≈$0.75`) and use the same quota levels: below 20% is critical, below 50% is tight. The MCP `pace_usage` prompt follows these levels. Numbers and field names in `--json` are unchanged (only its ready-made `text` line follows the new style); scripts should read those.
- Cache reuse is shown with one decimal everywhere, on desktop and Android.
- When one quota source has several accounts, the desktop app names the account ("Codex · Team A").
- Qwen Code, Copilot, Cline, Roo Code, Kilo Code and Goose have proper names and fixed chart colours. Qwen Code and Copilot sessions can be grouped by project.
- Android shows the proper names of tools, and two quota messages now say what to do on the computer.
- State files that contain usage or addresses are readable only by the current user.
- On the desktop, anything that opens, closes, moves or is added and removed does so in one short continuous motion that can be reversed halfway, instead of jumping in one frame. Buttons keep their width while they are busy, and data bars slide to their new reading.
- Changing the time range or a filter keeps the previous numbers in place until the new ones arrive (dimmed only if that takes a while) on the overview, requests, sessions, reports and the widget. Nothing reads "0", "none" or "off" before it has actually been read.
- Switching between the light and dark theme happens at once instead of fading piece by piece.
- Cards that sit above one another now start on the same left edge on the overview, requests, gateway and settings pages, headings on the sessions page look like those on the other pages, and labels that were smaller than 11px are now 11px.
- The dashboard of a single tool or model shows its four key figures in one row at a 1200px window (they used to take two half-empty rows), and the facts below them in one row as well. The view switch of its trend chart stays beside the chart's title, and the label that says what kind of dashboard it is sits right after the name.
- A result that arrives after you confirm in a dialog no longer covers the button that opened the dialog, for example after saving prices. In the top bar only the button you pressed shows that it is working, and it stays at full strength while it does.
- "Quota sources" uses the same switches as Settings, instead of a button that read "Show" next to a source that was already shown.
- In a narrow window the Share button no longer drops to a line of its own, the update time disappears as a whole when it does not fit instead of ending in half a word, and model names in the records table stay on one line.
- The "Updated" time at the top of the window no longer blinks every time you switch the range.
- Adding a provider: once you pick a preset, the cursor is already in the API key field. In a routing group, adding or removing a member no longer changes the width of the other lists or wraps the rules differently.
- Copy buttons all show their result the same way: green once copied, red when it did not work. They used to differ from page to page, and some turned back to the normal colour under the mouse pointer.
- Charts on the sessions page start right below their titles instead of after a blank strip, weekday letters in the year calendar are readable, and the calendar breaks into two half-years in a narrow window instead of shrinking its days.
- Android: the quota bars widget, the home quota card, quota rings and the standby display now put the tightest quota first, using the same order as the desktop overview. They no longer favour a fixed window per source, and the "Substitute" label is gone.

### Fixed

- Price fields in Settings › Pricing accept a comma as the decimal mark ("1,5"). Previously typing a comma made the browser hand back an empty value, which could clear the price. Something that cannot be read as a price leaves the saved price unchanged and the field is marked until it is fixed.
- The share dialog now says inside the dialog whether copying, saving or exporting worked, instead of in a message hidden behind it; screen readers announce it.
- PDFs of weekly and monthly reports keep their layout again, and the daily chart shows its bars. The installed app's security policy was dropping the report's styles; the policy itself is unchanged.
- Hovering a chart shows names and numbers in separate columns again, and the tip always stays inside the chart instead of being cut off at the top.
- Budget limits typed as `1.500`, `1.500,00`, `1 500`, `1,500.50` or in full-width digits are no longer read as a thousandth of the amount or rejected. When a number could be read two ways, the amount that will be saved is shown under the box before you save.
- Adding your first budget now turns budget alerts on, says so next to the button and offers one click to turn them off; alerts you turned off stay off. Budgets that are close to or over the limit are listed at the top of the overview even when the budget card is not in the layout.
- A quota window with nothing left now says "Used up" and when it comes back, with the same wording on the overview, the quota page, the widgets and the tray panel. When a longer window such as the weekly quota is used up, the shorter one says so instead of predicting it will last. Resets within 24 hours show the clock time and the time left.
- Today, this week, this month and this year now switch over when the period changes, including a custom start of day. Previously the dashboard could keep showing yesterday's figures as today's for up to ten minutes.
- `tokenledger-cli`, the MCP server and the VS Code extension no longer report 0 for a period that began after the last saved data. Figures and budgets are `null` with a "data as of" note, `snapshot.coversPeriod` tells scripts why, and stale notes also appear with an empty breakdown. The VS Code extension marks stale data in the status bar and shows the data time.
- The MCP prompt `pace_usage` no longer calls quota plentiful when it is unknown. It has a separate `unknown` level that names the last reading and its time. The command line and MCP also read the figures the Claude status line writes, whichever is newer, so quota no longer disappears while the desktop window is hidden.
- `usage --agent`/`--model` and the MCP filters ignore case and accept display names; a name that was never recorded is an error listing the recorded ones instead of a zero. MCP tools reject unknown arguments and list the accepted ones.
- `tokenledger-cli scan` now updates the data that `usage`, `budget`, `status` and `export` read, so the command line works on machines where the desktop app was never opened. Publishing is serialized across the desktop app and concurrent CLI processes.
- After a damaged ledger is rebuilt, the overview now says so: how many rows were recovered, how many were lost (or that the number is unknown), where the original file is, and a button to restore from a backup. Scheduled backups from before the loss are no longer pushed out by newer ones, and an interrupted rebuild finishes at the next start.
- Restoring a backup with "Keep this computer's" no longer overwrites settings, quota alerts or budget reminders changed on this computer. Settings never changed here can be filled in from the backup, and the result lists how many changed and how many were kept.
- Records removed with "Delete old data" no longer come back when an old session continues, scan progress is lost or the ledger is rebuilt. The confirmation now shows how many records will be deleted and warns separately when that is all of them.
- Exporting records no longer stops at 50,000 rows, takes minutes, or gets cancelled because a scan found something new. The app writes the whole filtered list in one go, saves it to Downloads with the date range in the name, never overwrites an earlier file, and offers to show it in its folder.
- New records arriving in the background no longer send the records list back to the top or collapse the row you are reading. If you have scrolled, expanded a row or loaded more pages, the list stays put and shows a "New records" button instead; the refresh button behaves the same way.
- Expensive sessions can now be found: the session ranking switches between cost and tokens and ranks every session before cutting the list, and "most expensive sessions" in reports uses that cost ranking. Previously only the top 100 by tokens were ever considered.
- When reading quota fails, the app no longer falls back to a reading older than the last saved one (a Claude window could jump from 30% back to 66% left). It shows the newest saved value, marked outdated, with the actual reason for the failure.
- A failed statistics read is reported once: Reports and cloud Records already show the failure in the page with a retry button, so the toast repeating the same sentence no longer appears there. Pages that cannot show it (Sessions, Quotas, local Records) still get the toast.
- A failed dashboard load or scan no longer shows a toast on top of the error card that already explains it and offers a retry.
- Dismissing a dialog with Esc no longer leaves a focus ring around the whole content area.
- Estimated costs in the records table line up on the decimal point.
- A day that starts later than midnight (Settings › General › Start of day) is now applied the same way to usage details, CLI exports by range, budget periods and alerts, the weekly trend and the static wallpaper. The wallpaper also counts gateway requests, so its totals match the dashboard. The tray's "today" figure rolls over at that hour too.
- Changing a setting or dragging a slider no longer switches back something you just changed from the tray, the widget or another window. If the settings file cannot be read, the app says so and never saves over it.
- Extra Codex folders entered in Settings › General are now saved. Previously the list was dropped.
- Codex usage is found when `CODEX_HOME` points somewhere else. `~/.codex` is still read, and nothing is counted twice.
- Trae and DeepSeek desktop records without a model name are no longer filed under a real model. New records use `trae-unknown` and `deepseek-unknown`; estimated costs are unchanged.
- Placeholder model names no longer appear in the list of models that need a price.
- On Windows, settings and alert state are saved even while another program has the file open.
- The cloud overview is no longer marked as an old snapshot when the numbers on screen are current (desktop and Android).
- Your cloud key, sign-in tokens and synced data are no longer passed on when a cloud address redirects elsewhere. If your own cloud sits behind a redirect, enter the final address.
- Cloud and gateway error messages no longer show server addresses, and provider keys echoed back by an upstream error are removed before they reach the request log.
- `tokenledger-cli` and the MCP server now report the same tightest quota window as the tray. Windows whose reset time has passed no longer count.
- The VS Code extension shows the same whole-number remaining percentage and the same warning level as the desktop app.
- The English interface no longer shows Chinese-style dates or leftover Chinese words. Chinese reports exported from the English interface stay fully in Chinese, and weekday names follow a language switch right away.
- The share card and display preferences dialogs keep keyboard focus where it is while the app refreshes in the background. Closing a dialog whose opening button is gone returns focus to the page content.
- Notifications float above the page instead of pushing the content down.
- The content sampling confirmation is no longer squeezed into two columns.
- Copying a second session ID no longer clears or replaces its "copied" mark because of the first one.
- Routing and usage-dimension status refresh as soon as you return to the window.
- Android: signing in without a network shows a plain network message instead of a technical error.
- Android: on e-ink devices, the widget settings page starts with the e-ink look like the app does.
- Android: opening a source, a model or a single day no longer shows "unavailable" or another page's numbers for a moment first. Signing in again after signing out opens the usage page instead of Settings.
- Android: rotating the phone keeps an open filter panel, the search text being typed, the sign-in email, the dates picked in a date dialog and the choices made while setting up a widget.
- Android: the custom date range dialog shows the two dates you picked on phones set to Chinese, and a background refresh no longer changes a day you have just picked.
- Android: a share poster that could not be loaded offers a retry instead of spinning forever, and a background refresh no longer closes the poster panel or the full-screen poster.
- Android: on tablets, the landscape standby screen shows the unit of the main number again (1.28M could read 1.28), and its chart legend has labels.
- Android: in the live routing widget, nodes no longer cover one another when there are many of them, the widget is short or the text is large; those that do not fit are counted as "+N". The number inside a quota ring no longer touches the ring.
- Android: with large text, two-letter badges, the status words in the routing view and long dashboard titles are no longer cut off.
- Android: with the system set to English, no Chinese is left in the routing view and its widget, the split card, the standby display and the text shared with a poster; words no longer run together in subtitles and in what TalkBack reads; counts agree with their nouns ("1 device", "2 devices"); months have names; the home screen is no longer called the desktop; the date pickers speak English too; and dates on share posters are in English order.
- Android: opening a day from the calendar no longer blanks the screen for a moment. The calendar fades out, the day's card with the way back moves in and stays put, and the numbers fill in below it. A day always opens at its top, and the request list you came from is still where you left it.
- Android: records in a list that covers several days now show their date, not only the time. After you change the range or a filter, the request list starts from the top.
- Android: quota reset times read as whole sentences and to the minute ("resets in 1 h 59 min" instead of "Reset in 1 h"), the same as in the widgets, and TalkBack reads them in local time instead of UTC.
- A stale local row can no longer be overwritten by a late upload acknowledgement, which previously caused locally corrected usage to be lost.
- Quota percentages are computed from a single shared function, so the overview card, quota page, wallpaper, and widget report the same number for the same window. The quota page and settings now colour low readings like the overview does.
- Settings deep links no longer land on the wrong tab.
- Saving one setting no longer makes every switch on the page blink or the mouse pointer flash a "not allowed" sign, and keyboard focus stays on the switch that was pressed.
- The live wallpaper no longer collapses for a moment when its settings are saved, and its clock turns over on the full minute.
- Closing model access shows what happened to each tool, offers a retry only after something has failed, and no longer reports success as an error.
- Data bars show their reading in the Windows high contrast mode, where some always looked full.
- Charts no longer go blank for a moment when the time range changes, and a tooltip you are reading stays open while new usage arrives.
- Filtering requests, sessions or the gateway log while scrolled down no longer throws the page to another place.
- When a copy fails, the button you pressed stays where it is and the reason appears next to it. In the model dashboard the message used to lose its styling at normal window sizes and push the close button to the middle.
- In Settings, what came of pressing a button (saved, or why it failed) now appears right below that button, with errors in red. It used to push the button down, or show up in another card or at the far end of the page, as with backups, budgets and notification endpoints.
- Pressing Enter in the cloud sign-in form signs you in.
- Opening the budget settings no longer pushes the rest of the page down once the budgets have been read.
- A tray or desktop widget whose theme differs from the system or the main window no longer flashes the other colour when it opens.
- The health check interval of a provider no longer jumps back to its old value while the new one is being saved, and a balance setting that could not be saved says so next to that provider.
- The reason next to a quota source in Settings opens like every other explanation in the app, also from the keyboard. It used to be a tooltip that only appeared after hovering for a while.
- When the first request arrives on the routing page, the route groups below it slide down instead of jumping.
- The project card on the sessions page: the search field has a visible box, the project you are looking at is highlighted, a search without results says so, and filtering by "Unattributed" no longer claims that nothing in the range has a project.
- Android: home-screen widgets keep updating in the background after the sign-in token expires, without opening the app. When the cached numbers are from an earlier day, week or month, widgets show the date of the data instead of "Today".
- Android: the Hologram standby display no longer cuts the unit off the main token number (for example "1.28" instead of "1.28M") on narrower screens; the number shrinks to fit.

### Removed

- The `check:scorecard` gate was removed. It parsed manually entered product scores and asserted each was above 8.5, which could only fail if someone deliberately lowered their own score, so it created the appearance of machine verification without providing it.

## [Unreleased — first public release candidate]

The first public release candidate has not been published yet. Signed release artifacts, a real Supabase deployment, and the full platform verification matrix are still outstanding.

## Notes

Dates in this file are the dates the entries were written, not build timestamps. Actual build time is captured at build start.
