# 9. Privacy

[← Tray and menu bar](08-tray.md) · [Contents](README.md) · Next: [FAQ →](10-faq.md)

In short: **everything is counted on your computer first, and nothing is uploaded by default.** Totals only leave your computer when you turn on cloud sync, and then they go to your own Supabase project.

## What stays on your computer

| Data | Where it lives |
| --- | --- |
| Each AI tool's original logs and databases | Read in place; never copied or changed |
| The per-request usage ledger (session IDs, times, models, tokens) | Local database `tokenboard.db` |
| Prompts, model replies, file contents | TokenLedger does not read or keep them; it only takes the usage fields from logs |
| Provider API keys, company quota keys, cloud sign-in session | System keychain (Windows Credential Manager / macOS Keychain) |
| The model gateway's request ledger and provider health | Local app data folder |
| Budget rules and alert history | Local app data folder |
| Project folder names (when per-project usage is on) | Local database, never synced |
| Scan progress: the full path, size and read position of every log file already read | Local database, never synced and not included in encrypted backups. Some tools put the project folder name in the log path, so these paths can contain project names even when per-project usage is off; "Hide project names" and "Delete old data" do not touch them |
| Usage shared by other computers through an external gateway's WebDAV folder | Only added to local totals, never uploaded |
| Custom prices and interface settings | Local app data folder |

Scanning only reads each AI tool's own log and database folders. It never touches browser data, cookies, SSH keys or other general sensitive locations. Quota sources never copy OAuth tokens and never call undocumented internal endpoints of consumer products.

## When the cloud sign-in session is read from the keychain

Reading your cloud sign-in status needs the system keychain, so the OS may ask for permission (enter **your computer's password**, not your cloud account password). Starting the app, scanning and viewing local data never read it. It is read only at these moments:

| When | Details |
| --- | --- |
| You open **Settings › Cloud account** and a connection is already saved on this computer | Read once each time you enter the section. A failed read is not retried on its own; a **Check again** button appears in place. Nothing is read while no connection is saved, including while you are still typing one |
| You click **Cloud total** in the page header before the status has been read | The app reads it once for you, then decides whether it can switch to cloud data; if it cannot, the reason is shown next to the button |
| Actions you start yourself | **Check cloud status** in the sidebar, **Check again** in the section, saving the connection, signing in or signing up, and syncing before the status has been read |

Provider API keys and company quota keys are read on their own schedule (see [Gateway and routing](04-gateway-routing.md) and each allowance source's switch); they are not covered here.

## What is uploaded once cloud sync is on

Everything goes to the Supabase project you entered in **Settings › Cloud account**. Each account can only read and write its own rows (row-level security in the database).

| When | What is uploaded | What is not |
| --- | --- | --- |
| Cloud sync (after sign-in) | Rows aggregated by device × tool × model × hour: device ID (a random number starting with `tl-`, generated the first time the app runs; it does not contain the computer's name), tool, model, hour, input / output / cache tokens, request count, estimated cost and how many of those requests went through the gateway | Session IDs, prompts, replies, file paths, project names, provider keys |
| Account | The email you registered with, kept by Supabase Auth | — |
| Quota sync across devices (separate switch, off by default) | Available share, reset time, observation time and source name for each quota window; for provider balances you turned on, only the amount and currency | Subscription credentials, cookies, account emails or organization names |
| Budget sync to phone (separate switch, off by default) | For each budget: the scope name (the same as in system notifications: the agent, model or account display name, or "All usage"), period, used percentage (rounded) and level. The device is a one-way hashed ID, not the computer's name | Amounts, limits, budgets without a reading; deleted when you turn the switch off, and snapshots not updated for 3 days are removed by the cloud |
| Phone live wallpaper (separate switch, off by default) | A routing snapshot of the last few minutes: agent names, `provider/model`, status codes and times | Sessions, accounts, keys, error bodies, request content; deleted when you turn the switch off, and old snapshots are cleaned up daily |

The device ID is kept in the `device-id` file in the app data folder, next to the local ledger. Older versions told devices apart by the computer's host name. After you update, the first sync of each cloud account moves the rows this computer uploaded under its host name to the device ID as they are, then deletes the rows under the host name, so no history is lost or counted twice and the computer's name no longer appears in the cloud. In device pickers this computer shows as **This device (tl-…)**.

If several computers share a host name, older versions mixed their rows under that one name. After the update, that shared history goes to whichever computer syncs first; from then on each computer is counted separately.

If you delete the app data folder (with the ledger), this computer gets a new device ID. Rows already synced under the old ID stay in the cloud and count as another device.

## Addresses TokenLedger connects to

| Connection | When |
| --- | --- |
| Your Supabase project | Only after you turn on cloud sync |
| Provider endpoints you configured | When the gateway forwards a request or reads a provider balance |
| Quota sources you authorized | Only when that source's switch is on |
| This project's public price table on GitHub (`raw.githubusercontent.com`, desktop only) | About 1 minute after start, then at most once every 24 hours. Only the price table is downloaded, and the request carries no usage or account information. Turn off "Update the price table daily" under Settings › Model prices and no request is sent |
| The public `models.dev` model catalog | When you search prices for an unpriced model under Model prices; cached for 24 hours |
| This project's public release list on GitHub (`api.github.com`, desktop only) | About 90 seconds after start, then at most once every 24 hours, to compare version numbers. Nothing is downloaded or installed, and the request carries only the app version. Turn off "Check for new versions" under Settings › Data & help › About TokenLedger and no request is sent |
| The public Hitokoto quote API (Android only) | At most once a day for the standby screen's daily quote; falls back to built-in quotes on failure |

TokenLedger contains no analytics or telemetry SDK.

## Screenshots and sharing

- The usage report has a preview before export and can hide cost.
- Per-project usage has "Hide project names", which shows them as "Project 1" and so on.
- Android's "Hide cost" replaces amounts with asterisks, widgets included.

## Deleting data

- **On this computer**: **Settings › Data & help › Danger zone › Delete old data** permanently removes records before a chosen date, and later scans do not bring them back (restoring a backup can). After uninstalling, delete the [data folder](01-install.md#upgrade-and-uninstall) to remove the ledger, settings and backup records. Entries in the system keychain are stored outside that folder and need to be deleted separately: provider API keys, company quota keys, alert addresses, the automatic backup password and the cloud sign-in session. Search for `tokenledger` in Windows Credential Manager or macOS Keychain Access to find them.
- **In the cloud**: the data is in your own Supabase project. Delete it from the Supabase dashboard, or delete the whole project. Quota sources also have their own "Delete cloud snapshot" under **Settings › Subscription quota**.

For the full technical boundaries, see the [Privacy section of the README](../../../README.md) and the [quota source compliance notes](../../design/quota-source-compliance.md) (both in Chinese). Report security issues privately as described in [SECURITY.md](../../../SECURITY.md).
