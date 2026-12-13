# ProfileTrim Chrome extension · safety notice

**Do not use a previous worksheet to authorize a plan change.** Versions 1.0.0 and 1.0.1 could show room for more sends or a fee reduction without the quoted send limit. A recognizable profile cap cannot establish that limit. Conflicting meters could also go unnoticed. A saved worksheet may belong to a different account. Earlier files, unpacked copies and tags do not update when this source changes.

Recheck the correct account and any shared billing family in Billing. Verify the period, meter cutoff, sends already made, remaining campaigns and flows, protected profiles, both fees and the written allowance for the proposed tier. Count shared usage once. Pause the change if any of these facts are missing or disagree. A profile gap alone cannot justify suppressing anyone.

## What version 1.0.2 can show

- The popup compares aggregate profile counts. It has no field for the quoted send allowance. It cannot confirm capacity, eligibility or a lower bill. Blank prices use illustrative rates where available.
- **Read Klaviyo Tab** takes a local snapshot. It can miss values on unfamiliar pages. It does not follow account switches or changes on the page. A new read clears previous inputs even if it fails.
- Copy and download are disabled for tab readings. Re-entering the active count clears the tab values and starts a manual draft. Check all entries again. Manual worksheets omit observed usage and cannot confirm the target. Keep the files private.

## Scope and removal

The extension uses only `activeTab` and `scripting`. The read button runs the bundled reader on a supported active tab. Closing the popup discards its inputs. Temporary tab access may last beyond the popup. The extension has no background process or storage permission. It does not submit changes to an account. External links open only when selected. See the [privacy notice](https://profiletrim.com/extension-privacy).

For an existing copy, check the version in `chrome://extensions`. Disable or remove old copies there. Removal leaves downloaded files and previous copies intact. Discard stale worksheets and correct any decision made from them before acting on it.

## Source verification

With Node.js 20.11 or later, `npm test` generates the local fallback icons and runs the checks. The version in this branch identifies the source correction. It does not establish a store update.
