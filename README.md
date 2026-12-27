# Apple BB Portal

Search your [Apple Security Research](https://security.apple.com/) reports, check bounty updates, and find threads where you replied last, all from a Chrome toolbar popup.

https://github.com/user-attachments/assets/1c7ce072-b4a1-4a3d-a707-039fa1c61589

*22-second demo with narration and on-screen captions. Report details are masked and the numbers are illustrative.*

**[Download v1.0.0](https://github.com/bunny0417/apple-bb-portal/releases/download/v1.0.0/Apple-BB-Portal-1.0.0.zip)** · [Installation](#installation) · [Privacy](#privacy) · [Development](#development)

## Installation

You’ll need Chrome 116 or newer and a signed-in Apple Security Research account. The extension runs directly from an unpacked folder.

1. Download [Apple-BB-Portal-1.0.0.zip](https://github.com/bunny0417/apple-bb-portal/releases/download/v1.0.0/Apple-BB-Portal-1.0.0.zip) and extract it to a folder you can keep in place.
2. Enter `chrome://extensions` in the address bar and enable **Developer mode**.
3. Select **Load unpacked** and choose the extracted folder containing `manifest.json`.
4. Open Chrome’s **Extensions** menu and pin **Apple BB Portal**.
5. Open your report list at [security.apple.com](https://security.apple.com/), clear any portal search or filters, and click the Apple-and-bug icon.

To update, replace the files in that folder and click **Reload** on the extension card. Unpacked installations require manual updates.

## Features

| What you want to do | Where to look |
| --- | --- |
| Check your totals | **Total filed** counts unique report IDs across Open and Closed. **Closed** counts the Closed tab. Drafts are excluded. |
| Find a report | Search by title, ID or CVE. Combine **All statuses** with the sliders for tab, date, bounty range and CVE filters. |
| Follow up | **I replied last** narrows the list to conversations where you appear to be the most recent commenter. |
| Check a decision | Expand a title to select that report in Apple and read its submission date, bounty decision, amount, CVE and advisory when available. |
| Fill missing fields | Under the sliders, choose **Add dates from CSV** and select a UTF-8 portal export from the same account. Only matching IDs contribute data. The file never adds reports to your totals. |

**A tab and a status answer different questions.** An Open report can already be Addressed, Awarded or Duplicate. Select **Closed** to see reports in Apple’s Closed tab, regardless of lifecycle status.

### Reading the results

- **Refresh** reads the visible lists again. It may scroll and briefly switch between Open and Closed. It tries to restore the original view. If a draft, unsent reply, dialog or selection prevents switching, visit the other list yourself and reopen the popup in the same tab.
- **Partial or unverified totals** mean a list is missing or the captured IDs could not be confirmed against a portal count. Expand the note at the bottom for timestamps and coverage. A dash means unknown. The reader relies on the English portal layout and can miss delayed rows.
- **I replied last** uses the portal’s reply icon. Opening a report checks the last visible comment author against your displayed name. Missing indicators and partially loaded threads can affect this filter.
- **Apple is deciding** indicates a pending bounty review. **Not assigned** means the reader saw no assignment on the matched report. Reopen a report to refresh its details. Date filters skip ambiguous dates, and bounty ranges compare displayed amounts without converting currencies.

## Privacy

Apple BB Portal uses your existing signed-in tab. It does not collect credentials, read cookies, submit reports, post replies, or send report data to an extension server. There are no analytics, remote scripts or background workers.

| Chrome permission | Why it is needed |
| --- | --- |
| `activeTab` | Grants temporary access when you click the toolbar icon. The reader checks for the exact origin `https://security.apple.com`. |
| `scripting` | Runs the bundled reader in an isolated environment in the top frame of that tab. |

The extension reads rendered report metadata. Selecting a report leaves it open in Apple. Scrolling and navigation can cause Apple’s own page to request more data.

Report snapshots stay in page memory and can be reused for up to five minutes. Closing the popup discards imported CSV data. **Reload the portal page before switching accounts** to clear the page snapshot. Downloaded CSV files remain on your device.

## Development

There is no build step or runtime dependency. To run from source, load the repository root as an unpacked extension. The tests use synthetic reports and simulated Chrome APIs.

With Node.js 22.12 or newer and Python 3 installed, run the following from the repository root.

```sh
npm ci --ignore-scripts
npm test
python3 tools/package.py
```

The packaging script builds a reproducible extension ZIP in `dist/` and checks its extracted files against the source. Only the manifest, popup, icons and runtime JavaScript are included.

If you [report an issue](https://github.com/bunny0417/apple-bb-portal/issues), include your Chrome version, the steps you tried and what you expected. Use fictional examples. Keep real report IDs, titles, messages, bounty details, screenshots and exports private.

## Project status

Apple BB Portal is an independent project, unaffiliated with Apple Inc. The source is public for inspection. No open-source license has been granted yet.
