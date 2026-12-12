# ProfileTrim — Klaviyo Billing & Active Profile Tier Checker (Chrome Extension)

Local-first Chrome Manifest V3 extension that calculates exactly how many inactive Klaviyo profiles separate your account from the next cheaper plan tier — using **strictly `activeTab` + `scripting`**, **zero API keys**, **zero host permissions**, and **zero network requests**.

- **Web Tier Calculator & Browser-Local CSV Analyzer:** [profiletrim.com](https://profiletrim.com)
- **Open-Source MIT Local CLI:** [`quicksilverlab/profiletrim-cli`](https://github.com/quicksilverlab/profiletrim-cli)
- **Privacy Policy:** [profiletrim.com/extension-privacy](https://profiletrim.com/extension-privacy)

## What It Does Locally

- **Active-Tab Klaviyo Billing Read:** When clicked on a Klaviyo Billing, Lists, or People page, reads visible billing/active-profile counters strictly in-memory — never reading personal subscriber records, email addresses, or settings pages.
- **2026 Tier-Cliff & Send-Cap Guardrail:** Models published 2026 USD Klaviyo email tiers (plus negotiated custom contract fee overrides in cents) and checks the 10× monthly send limit before recommending any downgrade.
- **Two-Person Finance + Ops Renewal Worksheet (.md):** Generates a UTC T-7 / T-5 / T-48h renewal checklist citing Klaviyo's up-to-72h count-lag window and explicit buyer/VIP/recent-clicker/young-profile exclusions.

## Hard Privacy & Permission Boundary (CI-Verified)

- `"permissions": ["activeTab", "scripting"]` — NO `host_permissions`, NO `storage`, NO `background`, NO `content_scripts`, and NO `<all_urls>`.
- Extension CSP enforces `connect-src 'none'` — automated CI tests fail if `fetch`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `localStorage`, `sessionStorage`, `indexedDB`, or `eval` ever appear in runtime JS.

## Load Unpacked in Chrome

```bash
git clone https://github.com/quicksilverlab/profiletrim-extension.git
cd profiletrim-extension
npm test
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this directory.

## Run Automated Tests

```bash
npm test
```
