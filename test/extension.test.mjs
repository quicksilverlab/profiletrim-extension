import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { ALL_TIERS, KLAVIYO_TIERS, analyzeTierGap as analyze, buildRenewalWorksheetMarkdown as worksheet, decisionText } from "../pricing.js";
import { extractKlaviyoMetricsFromText as extract, readOpenKlaviyoTab } from "../extractor.js";
import { runtimeFiles, verifyManifest } from "../scripts/build_zip.mjs";

const monorepoEngineUrl = new URL("../../profiletrim/klaviyo_engine.js", import.meta.url);
const monorepoEngine = existsSync(monorepoEngineUrl) ? await import(monorepoEngineUrl) : null;

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const base = { activeProfiles: 15500, plannedMonthlySends: 42000, renewalDateIso: "2026-12-31" };
const billing = "https://www.klaviyo.com/account/billing/overview";
const empty = { activeProfiles: null, planProfileLimit: null, currentMonthlyFee: null, monthlySends: null, renewalDate: null };

test("MV3 metadata, strict permission boundary, icons and popup entry point", () => {
  verifyManifest(manifest);
  assert.deepEqual([manifest.name.length, manifest.short_name.length, manifest.description.length], [59, 11, 117]);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting"]);
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
  for (const change of [{ manifest_version: 2 }, { name: "x".repeat(76) }, { short_name: "x".repeat(13) },
    { description: "x".repeat(133) }, { permissions: [...manifest.permissions, "storage"] },
    { host_permissions: [] }, { optional_host_permissions: ["<all_urls>"] }]) {
    assert.throws(() => verifyManifest({ ...manifest, ...change }));
  }
});

test("popup loads only local resources and links to exactly the two requested destinations", () => {
  const html = read("popup.html");
  const links = [...html.matchAll(/<a\b([^>]*)>/g)].map(([, attrs]) => {
    assert.match(attrs, /target="_blank"/);
    assert.match(attrs, /rel="noopener noreferrer"/);
    return /href="([^"]+)"/.exec(attrs)[1].replaceAll("&amp;", "&");
  });
  assert.deepEqual(links, ["https://profiletrim.com/?utm_source=chrome_extension&utm_medium=popup&utm_campaign=pt_cws_v1",
    "https://profiletrim.com/extension-privacy"]);
  assert.doesNotMatch(html.replace(/<a\b[^>]*>/g, ""), /https?:|\/\/|\son\w+\s*=|<style\b|\sstyle=/i);
  assert.deepEqual([...html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)].map(m => m[0]),
    ['<script type="module" src="popup.js"></script>']);
  assert.doesNotMatch(read("popup.css"), /@import|url\(/i);
  for (const file of ["popup.js", "pricing.js", "extractor.js"]) {
    assert.doesNotMatch(read(file), /\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|eval)\b/);
  }
  assert.equal(runtimeFiles.length, 10);
  assert.ok(read("STORE_LISTING.md").includes(manifest.description));
});

test("embedded table and integer gap/savings match canonical tier math at every paid tier", () => {
  if (monorepoEngine) assert.deepEqual(KLAVIYO_TIERS, monorepoEngine.KLAVIYO_TIERS);
  assert.ok(ALL_TIERS.length >= 15);
  for (let i = 1; i < ALL_TIERS.length; i++) {
    const [targetCap, targetMonthlyFee] = ALL_TIERS[i - 1];
    const [currentCap, currentMonthlyFee] = ALL_TIERS[i];
    assert.ok(currentCap > targetCap && currentMonthlyFee > targetMonthlyFee);
    for (const activeProfiles of [targetCap + 1, currentCap]) {
      const a = analyze({ activeProfiles });
      const expectedGap = activeProfiles - targetCap;
      const expectedDrop = currentMonthlyFee - targetMonthlyFee;
      if (monorepoEngine) {
        const expected = monorepoEngine.computeNextTierGap({ activeProfiles, targetCap, targetMonthlyFee, currentMonthlyFee, monitorPriceUsd: 19 });
        assert.deepEqual([a.profilesToDrop, a.monthlyDropUsd, a.annualizedDropUsd],
          [expected.profilesToNextTier, expected.grossMonthlySavings, expected.grossAnnualSavings]);
      }
      assert.deepEqual([a.currentCap, a.targetCap, a.profilesToDrop, a.monthlyDropUsd, a.annualizedDropUsd],
        [currentCap, targetCap, expectedGap, expectedDrop, expectedDrop * 12]);
    }
  }
});

test("400 profiles sit 150 above free; free allows 500 email sends", () => {
  const a = analyze({ activeProfiles: 400, plannedMonthlySends: 500 });
  assert.deepEqual([a.currentMonthlyFee, a.targetMonthlyFee, a.profilesToDrop, a.sendLimit, a.verdict], [20, 0, 150, 500, "DROP_NOW"]);
  const over = analyze({ activeProfiles: 400, plannedMonthlySends: 501 });
  assert.equal(over.sendCapSafe, true); // Within 10×, but above the free-plan allowance.
  assert.equal(over.withinPlanSendLimit, false);
  assert.equal(over.verdict, "SEND_CAPPED");
  for (const activeProfiles of [0, 249, 250]) {
    const floor = analyze({ activeProfiles });
    assert.equal(floor.profilesToDrop, 0);
    assert.equal(floor.verdict, "ALREADY_AT_FLOOR");
  }
});

test("15,500 and 52,000 cliffs, full monthly and annual delta, including equality at the send limit", () => {
  for (const [activeProfiles, target, gap, drop] of [[15500, 15000, 500, 25], [52000, 50000, 2000, 70]]) {
    const a = analyze({ activeProfiles, plannedMonthlySends: target * 10 });
    assert.deepEqual([a.targetCap, a.profilesToDrop, a.monthlyDropUsd, a.annualizedDropUsd, a.sendCapSafe, a.verdict],
      [target, gap, drop, drop * 12, true, "DROP_NOW"]);
    const over = analyze({ activeProfiles, plannedMonthlySends: target * 10 + 1 });
    assert.equal(over.verdict, "SEND_CAPPED");
    assert.equal(over.sendCapSafe, false);
    assert.match(decisionText(over), /1 sends? over/);
  }
});

test("negotiated fees use cents and distinguish zero, missing, equal and negative deltas", () => {
  for (const [currentMonthlyFee, drop, verdict] of [[369, 19, "DIY_BETTER"], ["369.01", 19.01, "DROP_NOW"],
    [350, 0, "DIY_BETTER"], [345, 0, "DIY_BETTER"], [0, 0, "DIY_BETTER"]]) {
    const a = analyze({ ...base, currentMonthlyFee });
    assert.deepEqual([a.monthlyDropUsd, a.verdict], [drop, verdict]);
  }
  const a = analyze({ ...base, targetCap: 14600, targetMonthlyFee: "301.12", currentMonthlyFee: "375.11" });
  assert.deepEqual([a.profilesToDrop, a.monthlyDropUsd, a.annualizedDropUsd], [900, 73.99, 887.88]);
  assert.throws(() => analyze({ ...base, targetCap: 14600 }), /monthly fee/);
});

test("actual billed cap, zero gap guard, custom contracts above table and candidate shortfall", () => {
  const noTrim = analyze({ ...base, currentPlanCap: 25000 });
  assert.deepEqual([noTrim.currentCap, noTrim.targetCap, noTrim.profilesToDrop, noTrim.verdict], [25000, 20000, 0, "DIY_BETTER"]);
  assert.equal(analyze({ activeProfiles: 180000, currentMonthlyFee: 2500 }).targetCap, 150000);
  assert.throws(() => analyze({ activeProfiles: 180000 }), /contracted/);
  assert.equal(analyze({ ...base, candidateSuppressCount: 499 }).canReachTarget, false);
  assert.equal(analyze({ ...base, candidateSuppressCount: 500 }).canReachTarget, true);
  assert.equal(analyze({ activeProfiles: 15500 }).sendCapSafe, null);
  assert.equal(analyze({ ...base, plannedMonthlySends: 0 }).sendCapSafe, true);
});

test("invalid inputs do not silently become plausible savings", () => {
  for (const activeProfiles of [undefined, "", -1, 0.1, NaN, Infinity, "no", true, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => analyze({ activeProfiles }));
  }
  for (const change of [{ targetCap: 0 }, { targetCap: 20001 }, { plannedMonthlySends: -1 },
    { currentMonthlyFee: 4.322 }, { renewalDateIso: "2026-02-29" }, { renewalDateIso: "01/02/2026" }]) {
    assert.throws(() => analyze({ ...base, ...change }));
  }
});

test("UTC worksheet, real dates across year and leap boundaries, exclusions, both owners and lag", () => {
  const a = analyze({ ...base, renewalDateIso: "2027-01-03" });
  assert.deepEqual(a.renewalMilestones, { previewIso: "2026-12-27", approvalIso: "2026-12-29", finalCheckIso: "2027-01-01" });
  assert.equal(analyze({ ...base, renewalDateIso: "2028-03-02" }).renewalMilestones.finalCheckIso, "2028-02-29");
  const md = worksheet(a, { pageKind: "billing", title: "never-export-this" });
  for (const fragment of ["Finance + Ops", "T-7 Preview · 2026-12-27", "T-5 Approval · 2026-12-29", "T-48h Final Check · 2027-01-01",
    "72 hours", "Verify Auto-Downgrade in Klaviyo Billing", "500 profiles to trim", "$25/mo ($300/yr", "150,000",
    "purchasers", "VIPs", "recent clickers", "young profiles"]) assert.ok(md.includes(fragment), fragment);
  assert.doesNotMatch(md, /never-export-this/);
  assert.match(worksheet(analyze({ activeProfiles: 52000 })), /Pending forecast/);
  assert.match(worksheet(analyze({ activeProfiles: 52000 })), /Unscheduled/);
});

test("billing counters, visible price/date formats, split labels and denominators", () => {
  for (const [price, date, expectedDate] of [["$350/mo", "Renews Dec 31, 2026", "2026-12-31"],
    ["$350.00 / month", "Next billing date: Jan 15, 2027", "2027-01-15"]]) {
    const r = extract(billing, "Billing", `Usage\n14,820 / 15,000 active profiles\n${price}\n42,000 / 150,000 email sends\n${date}`);
    assert.equal(r.isKlaviyoTab, true);
    assert.equal(r.pageKind, "billing");
    assert.deepEqual(r.detected, { activeProfiles: 14820, planProfileLimit: 15000, currentMonthlyFee: 350,
      monthlySends: 42000, renewalDate: expectedDate });
  }
  assert.deepEqual(extract(billing, "", "Active profiles\n14,820\n/\n15,000\nMonthly email sends\n0").detected,
    { ...empty, activeProfiles: 14820, planProfileLimit: 15000, monthlySends: 0 });
});

test("lists and people accept labeled active counts and discard member totals and personal text", () => {
  for (const [path, pageKind, counter] of [["/lists", "lists", "27,400 active profiles"], ["/people", "people", "Active profiles: 27,400"],
    ["/list/abc", "lists", "active profiles\n27,400"]]) {
    const r = extract("https://www.klaviyo.com" + path, "Example Person", `List members: 99,999\n${counter}\nExample Person\nfixture@example.test\n$100/mo`);
    assert.equal(r.pageKind, pageKind);
    assert.deepEqual(r.detected, { ...empty, activeProfiles: 27400 });
    assert.doesNotMatch(JSON.stringify(r), /Example Person|@|99,999/);
  }
  assert.deepEqual(extract(billing, "", "Inactive profiles: 9,999\nTotal profiles: 8,000\n$34/year\nRenews Feb 30, 2027").detected, empty);
});

test("multiple conflicting counters stay unknown; spoofed URLs, people records and other pages are ignored", () => {
  const conflict = extract(billing, "", "active profiles: 500\nactive profiles: 600\n$20/mo\n$25/mo");
  assert.deepEqual(conflict.detected, empty);
  assert.equal(conflict.notes.length >= 2, true);
  for (const url of ["https://klaviyo.com.example.test/billing", "https://badklaviyo.com", "https://klaviyo.com@other.test",
    "http://klaviyo.com/billing", "file:///billing", "invalid"]) {
    const r = extract(url, "Billing", "Active profiles: 123");
    assert.equal(r.isKlaviyoTab, false);
    assert.deepEqual(r.detected, empty);
  }
  assert.deepEqual(extract("https://www.klaviyo.com/profile/123", "People", "Active profiles: 123").detected, empty);
  assert.deepEqual(extract("https://www.klaviyo.com/settings", "Settings", "Active profiles: 123").detected, empty);
  assert.doesNotMatch(readOpenKlaviyoTab.toString(), /document\.body\.(?:innerText|textContent|innerHTML)|\.outerHTML/);
});

test("billing add-on fees cannot become the current email plan fee", () => {
  const multipleProducts = "SMS plan\n$90/mo\nEmail plan\n$350/mo\nReviews add-on\n$10/mo";
  assert.equal(extract(billing, "", multipleProducts).detected.currentMonthlyFee, 350);
  assert.equal(extract(billing, "", "Active profiles: 27,400\nSMS plan\n$90/mo").detected.currentMonthlyFee, null);
});
