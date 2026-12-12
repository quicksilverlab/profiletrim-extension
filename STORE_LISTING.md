# ProfileTrim store listing

## Name

ProfileTrim — Klaviyo Billing & Active Profile Tier Checker

## Summary

Check how many inactive Klaviyo profiles separate you from the next cheaper plan tier. Local tab read, zero API keys.

## Description

See how many active profiles separate your Klaviyo account from a lower email plan. Enter your count, or open Billing, People, or Lists & Segments and choose Read Klaviyo Tab. The checker uses labeled account totals when they are visible. You can fill in missing figures yourself.

Compare the next cheaper tier or choose a custom cap. Check your planned monthly sends against the target allowance. Edit the monthly fees to match a negotiated contract and see the potential monthly and annual difference. When the difference is $19 a month or less, ProfileTrim recommends keeping the review DIY.

Copy or download a Markdown worksheet for Finance and Ops. Review purchasers, VIPs, recent clickers, and young profiles before choosing eligible candidates. Add your renewal date to schedule a preview, approval, and final billing check.

The extension runs locally and makes no changes to your account. No login, API key, or analytics. Closing the popup clears your inputs. Copies and downloads are yours to keep.

## Single purpose

Help an operator evaluate a lower Klaviyo email billing tier using aggregate profile counts, planned sends, and monthly prices, and export the calculation as a renewal worksheet.

## Permission justifications

**activeTab** — Lets ProfileTrim identify the active tab when the operator chooses Read Klaviyo Tab and grants temporary access to that tab. The operator can also enter figures manually.

**scripting** — Runs a bundled, read-only function in the active Klaviyo tab after the operator clicks the read button. It returns recognized aggregate counts, a monthly fee, and a renewal date when visible. It does not return page text or individual profile records.

## Privacy policy URL

https://profiletrim.com/extension-privacy

## Remote code

No. All executable code is included in the extension package.
