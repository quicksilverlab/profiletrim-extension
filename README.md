# ProfileTrim — Klaviyo Billing & Active Profile Tier Checker (Chrome Extension)

Check the gap between your active profile count and a lower email plan. The Chrome popup works locally. Copy a Markdown worksheet for the people who own campaign volume and billing.

**Using version 1.0.0?** Rebuild from this branch and read Billing again. The earlier popup could miss a send overage, mix in the rate for a different product or retain the previous account after a failed read. Verify `1.0.1` in the extension details before reviewing a new quote.

## Check a renewal

1. Open a Klaviyo billing overview. Choose **Read Klaviyo Tab**. Verify the count, billed cap, send meter and date. The current price must have an explicit email plan label to be imported. Blank fees use reference rates. Enter your negotiated fees and confirm the allowance on the quote.
2. Enter all sends in that billing cycle, including those already sent. For example, 150,001 sends used against an allowance of 150,000 puts the change on hold even if the forecast says 42,000. A forecast below usage needs correction. Missing usage leaves capacity unverified.
3. Check **Copy Worksheet** or **Download**. Keep the document private. A count cannot establish which profiles are eligible or whether the bill will fall. The worksheet records dates for your own review. The popup cannot change a list, schedule work or switch a plan.

A new read clears previous inputs, even if it fails. Conflicting counters prevent the import. Editing the imported active count switches to manual entry and clears the old account values. People and list pages may have incomplete totals. Confirm the full account in Billing.

The built-in table estimates USD fees, 500 sends for the reference free tier and ten times the cap on listed paid tiers. A custom tier outside the table needs a separate allowance check. For explicit limits and growth, use the [free planner](https://profiletrim.com/) or [offline renewal worksheet](https://github.com/quicksilverlab/profiletrim-cli/blob/main/examples/agency-renewal.md). See [Klaviyo billing](https://help.klaviyo.com/hc/en-us/articles/115000976672) for how and when a lower tier can take effect.

## Privacy and permissions

Only `activeTab` and `scripting` are required. The extension examines visible text on supported Klaviyo pages after a click. It keeps matching aggregate figures in the popup. It uses no account token, background process, storage or network API. External links open only when selected. The [privacy notice](https://profiletrim.com/extension-privacy) covers the extension.

## Load Unpacked in Chrome

```bash
git clone https://github.com/quicksilverlab/profiletrim-extension.git
cd profiletrim-extension
npm test
```

The test command generates the local icons.

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this directory.

## Run Automated Tests

```bash
npm test
```
