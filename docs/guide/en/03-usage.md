# 3. Usage pages

[← First-run guide](02-first-run.md) · [Contents](README.md) · Next: [Gateway and routing groups →](04-gateway-routing.md)

The sidebar on the left has **Overview, Quotas, Ledger, Model access and Settings & cloud**. Ledger holds three pages, **Records, Sessions and Reports**; Model access holds Agents, Providers, Gateway and Routing (see [chapter 4](04-gateway-routing.md); it appears once model access is on). Switch between them at the top of the page. This chapter covers Overview, Quotas and Ledger.

**Search or jump** at the top of the sidebar (Ctrl+K on Windows and Linux, ⌘K on macOS) goes straight to any page or setting, and can also scan, sync or set the wallpaper. The bottom of the sidebar shows how fresh the data is; click it to scan again. Computers that have been connected to the cloud also get a cloud status line.

## Common controls

- **Time range**: Today, This week, This month, This year, All time, Custom. Today, This week and This month are compared with the **same point** in the previous period: at 14:30 today you are compared with 00:00–14:30 yesterday, not with all of yesterday.
- **This computer / Cloud total (本地机器 / 云端汇总)**: This computer shows only this computer's ledger. Cloud total adds up every synced device and needs [cloud sync](06-cloud-mobile.md).
- **Effective / Including cache (概览有效 / 概览含缓存)**, under More analysis: whether the metric cards include cache. Effective tokens is the default.
- **Theme**: Auto (follows the system), Light, Dark.

## Overview

![Usage overview](../images/usage-overview.png)

From top to bottom:

1. **Main chart**: one big number (estimated cost; switch it to effective tokens or records), how it compares with the same point last period, and a bar chart of the period. The short line on each bar is the same position in the previous period.
   - **Drag across the chart** and the number and the lists below cover only that stretch. Drag either edge to adjust it, click outside to clear it.
   - **Click a day** to zoom into it; the back button at the top left returns to where you were. The arrows beside the time range move one period back or forward.
2. **Where it goes**: split by Agent or model, and by device or account when there is data for it (accounts only cover requests that went through the model gateway). Click a row to look at that item alone; click again to go back. The button at the end of a row opens its own dashboard.
3. **How long quotas will last**: the tightest quota windows. "Sources" picks which ones show, "All" opens the Quotas page.
4. **Most expensive sessions**: open one to see its details.
5. **More analysis**: closed by default. It holds the metric cards, trend and forecast, usage anomalies, budgets, cache and cost efficiency, time-of-day patterns, and the year heatmap for This year and All time. The app remembers whether you left it open.

When usage looks unusual or a budget is nearly spent, one extra line appears near the chart and takes you to the details.

A tool or model's **own dashboard** has its trend, composition, devices, activity and matching records.

"Share report" at the right of the time range row makes a "usage report" image or HTML summary you can send to someone; you get a preview first and can hide amounts.

The same page in the dark theme:

![Usage overview, dark](../images/usage-overview-dark.png)

## Records

![Records](../images/usage-requests.png)

Usage details: tool, model, input, output, total cache, estimated cost, time and device. A row is not always one call; the page labels the current granularity:

- **Per request**: local data, one call per row;
- **Log aggregate**: local data, but some tools log usage per session or period, so one row can cover several requests;
- **Cloud hourly aggregate**: with **Cloud total** selected, each row is the total for device × tool × model × hour.

Exported CSV rows have the same granularity, so don't read an hour's total as one expensive request.

- **Filters**: combine tools, models and devices, and search by exact text. "Clear filters" resets them.
- **Details**: click a row to see the full token breakdown. Requests that carry context-composition data also show what the context was made of.
- **Export CSV**: saves every record that matches the current filters to your Downloads folder, with the date range in the file name. The notice can open the folder for you.
- When new records arrive while you are reading, the page stays put and shows "New records: N" at the top. Click it to update.

## Sessions

![Sessions](../images/usage-sessions.png)

Usage seen per session, for Today, the last 3, 7 or 30 days, or a custom range.

- **Daily activity / Hourly rhythm**: a date × hour heatmap of when you use AI during the day.
- **Tool ranking and session ranking**: which tool and which session used the most tokens. Switch the session ranking between **Cost** and **Tokens** to find the most expensive ones. For a session you can open its records or a **turn-by-turn analysis** showing input, output and cache for each turn.
- **Per-project usage** (off by default): turn it on in **Settings › Data & help › Per-project usage** to group sessions by project folder. Project names are stored on this computer only and never uploaded. Turn on "Hide project names" before taking screenshots to show them as "Project 1" and so on.

## Quota

![Quota](../images/usage-quota.png)

The sentence at the top says what matters right now: which quota runs out first at the current rate, roughly when, and where to put heavy work instead. Each quota then has its own line, most urgent first. Remaining quota is always what the source actually reports; gaps are never filled:

- Percentages are always the **available** share. Below 50% is tight; below 20% is critical.
- In the chart, the solid line is the average use from the start of the window until now, and the dashed line extends that rate to the reset, labelled "Forecast". If it won't last, you see about when it runs out and how much less to use. Point at the dashed line to read how much would be left at that moment. Without a precise reset time, or right after a window starts, there is no forecast, only a bar.
- A window with nothing left says "Used up" and when it comes back. When the weekly quota is used up, the 5-hour window can't be used even if it has quota left, and says so.
- Each window shows when it was observed and when it resets. Stale data is labelled as historical instead of pretending to be current.
- Turn on **Alert when quota runs low** to get a system notification below the chosen levels; change the levels in Settings.
- "Refresh quota" reads again now. "Pending sources" lists sources that are not authorized or cannot be read; "Go to settings" takes you to authorize them.

Each quota source is authorized separately in **Settings › Subscription quota (订阅额度)**, and all are off by default:

![Settings › Subscription quota](../images/settings-quota.png)

| Source | How it is read |
| --- | --- |
| Codex | Codex's official local interface; OAuth tokens are never read |
| Claude | Claude Code status line first, or the built-in `/usage` |
| Antigravity | Experimental; only talks to Antigravity running on this computer |
| Coding plans | Experimental; usage for some coding plans, using the API key you added on the Providers page |
| Company OpenAPI | Your company's quota endpoint and API key; the key goes only into this computer's secure storage |
| Provider balances | Reuses keys saved on the Providers page to read official balance endpoints; shows only the balance and currency |

You can turn on system notifications for windows running out (50%, 20% and 5% left) under **Subscription quota › Quota alerts**. Syncing quota across devices is a separate switch and is off by default.
