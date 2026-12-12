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
  assert.deepEqual([manifest.name.length, manifest.short_name.length, manifest.description.length], [59, 11, 116]);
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
        const expected = monorepoEngine.computeNextTierGap({ activeProfiles, targetCap, targetMonthlyFee, currentMonthlyFee });
        assert.deepEqual([a.profilesToDrop, a.monthlyDropUsd, a.annualizedDropUsd],
          [expected.profilesToNextTier, expected.priceDifference, expected.priceDifference * 12]);
        assert.equal(expected.verdict, "REVIEW_INPUTS");
      }
      assert.deepEqual([a.currentCap, a.targetCap, a.profilesToDrop, a.monthlyDropUsd, a.annualizedDropUsd],
        [currentCap, targetCap, expectedGap, expectedDrop, expectedDrop * 12]);
    }
  }
});

test("tab conflicts block importing the whole row and missing counters cannot confirm capacity", () => {
  const conflicting = extract(billing, "", "Active profiles: 15,500 / 20,000\nProfile limit: 25,000\nMonthly email sends: 96,000\nMonthly email sends: 104,000");
  assert.deepEqual(conflicting.conflicts.sort(), ["monthlySends", "planProfileLimit"]);
  const row = analyze({...base, requireObserved:true, candidateSuppressCount:500});
  assert.equal(row.sendCapSafe,null);
  assert.equal(row.canReachTarget,null);
  assert.match(decisionText(row), /sends already used/);
  assert.doesNotMatch(worksheet(row), /Within limit|Potential gross/);
  assert.equal(analyze({...base, requireObserved:true,usedMonthlySends:0}).sendCapSafe,true);
  assert.equal(analyze({...base, requireObserved:true,plannedMonthlySends:150001}).verdict,"SEND_CAPPED");
  assert.match(worksheet(analyze({...base,currentMonthlyFee:345})), /\$5 more/);
});

test("400 profiles sit 150 above free; free allows 500 email sends", () => {
  const a = analyze({ activeProfiles: 400, plannedMonthlySends: 500 });
  assert.deepEqual([a.currentMonthlyFee, a.targetMonthlyFee, a.profilesToDrop, a.sendLimit, a.verdict], [20, 0, 150, 500, "REVIEW_INPUTS"]);
  const over = analyze({ activeProfiles: 400, plannedMonthlySends: 501 });
  assert.equal(over.sendCapSafe, false);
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
      [target, gap, drop, drop * 12, true, "REVIEW_INPUTS"]);
    const over = analyze({ activeProfiles, plannedMonthlySends: target * 10 + 1 });
    assert.equal(over.verdict, "SEND_CAPPED");
    assert.equal(over.sendCapSafe, false);
    assert.match(decisionText(over), /1 sends? over/);
  }
});

test("negotiated fees use cents and distinguish zero, missing, equal and negative deltas", () => {
  for (const [currentMonthlyFee, drop, verdict] of [[369, 19, "DIY_BETTER"], ["369.01", 19.01, "READY_FOR_REVIEW"],
    [350, 0, "NO_SAVINGS"], [345, 0, "NO_SAVINGS"], [0, 0, "NO_SAVINGS"]]) {
    const a = analyze({ ...base, currentMonthlyFee, candidateSuppressCount: 500 });
    assert.deepEqual([a.monthlyDropUsd, a.verdict], [drop, verdict]);
  }
  const a = analyze({ ...base, targetCap: 14600, targetMonthlyFee: "301.12", currentMonthlyFee: "375.11" });
  assert.deepEqual([a.profilesToDrop, a.monthlyDropUsd, a.annualizedDropUsd], [900, 73.99, 887.88]);
  assert.throws(() => analyze({ ...base, targetCap: 14600 }), /monthly fee/);
});

test("actual billed cap, zero gap guard, custom contracts above table and candidate shortfall", () => {
  const noTrim = analyze({ ...base, currentPlanCap: 25000 });
  assert.deepEqual([noTrim.currentCap, noTrim.targetCap, noTrim.profilesToDrop, noTrim.verdict], [25000, 20000, 0, "REVIEW_PLAN"]);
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
    "72 hours", "Verify Auto-Downgrade in Klaviyo Billing", "500 profiles to trim", "Fee reduction unverified", "150,000",
    "purchasers", "VIPs", "recent clickers", "young profiles"]) assert.ok(md.includes(fragment), fragment);
  assert.doesNotMatch(md, /never-export-this/);
  assert.match(worksheet(analyze({ activeProfiles: 52000 })), /Pending forecast/);
  assert.match(worksheet(analyze({ activeProfiles: 52000 })), /Unscheduled/);
});

test("billing counters, visible price/date formats, split labels and denominators", () => {
  for (const [price, date, expectedDate] of [["Email plan: $350/mo", "Renews Dec 31, 2026", "2026-12-31"],
    ["Email plan\n$350.00 / month", "Next billing date: Jan 15, 2027", "2027-01-15"]]) {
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
  const conflict = extract(billing, "", "active profiles: 500\nactive profiles: 600\nEmail plan: $20/mo\nEmail plan: $25/mo");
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
  for (const ambiguous of ["$890/mo", "Current monthly fee: $890/mo", "Plan: $890/mo", "SMS plan\n$890/mo"]) {
    assert.equal(extract(billing, "", ambiguous).detected.currentMonthlyFee, null);
  }
  const multipleProducts = "SMS plan\n$90/mo\nEmail plan\n$350/mo\nReviews add-on\n$10/mo";
  assert.equal(extract(billing, "", multipleProducts).detected.currentMonthlyFee, 350);
  assert.equal(extract(billing, "", "Active profiles: 27,400\nSMS plan\n$90/mo").detected.currentMonthlyFee, null);
});

test("unknown eligibility, insufficient candidates and observed sends block a tier recommendation", () => {
  const full = {...base, candidateSuppressCount: 500};
  for (const [changes, verdict, reach] of [
    [{candidateSuppressCount:null}, "REVIEW_INPUTS", null],
    [{candidateSuppressCount:499}, "INSUFFICIENT_CANDIDATES", false],
    [{plannedMonthlySends:null}, "REVIEW_INPUTS", null],
    [{usedMonthlySends:150001}, "SEND_CAPPED", false],
    [{usedMonthlySends:150001, plannedMonthlySends:null}, "SEND_CAPPED", false],
    [{targetCap:15001, targetMonthlyFee:300}, "REVIEW_INPUTS", null],
    [{targetCap:15001, targetMonthlyFee:300, targetSendLimit:41999}, "SEND_CAPPED", false],
    [{}, "READY_FOR_REVIEW", true]
  ]) {
    const result = analyze({...full, ...changes});
    assert.deepEqual([result.verdict, result.canReachTarget], [verdict, reach]);
    assert.equal(result.sendCapSafe, result.withinPlanSendLimit);
    assert.ok(worksheet(result).includes(decisionText(result)));
  }
  assert.match(decisionText(analyze(base)), /eligible profiles/);
  assert.match(decisionText(analyze({...base, usedMonthlySends:150001})), /1 send over/);
  assert.equal(analyze({activeProfiles:200, plannedMonthlySends:501}).verdict, "SEND_CAPPED");
  assert.throws(() => analyze({...base, candidateSuppressCount:15501}), /exceed/);
  assert.match(read("popup.js"), /usedMonthlySends = d.monthlySends/);
  assert.match(read("popup.js"), /analyzeTierGap\(\{[^}]*usedMonthlySends/);
});

test("CLI and extension agree across common cases when both packages are present", async t => {
  const url = new URL("../../profiletrim-cli/src/index.mjs", import.meta.url);
  if (!existsSync(url)) return t.skip("Standalone extension checkout");
  const {analyzeTierGap} = await import(url);
  for (const inputs of [base, {activeProfiles: 400, plannedMonthlySends: 501},
    {...base, candidateSuppressCount: 200}, {...base, candidateSuppressCount: 500},
    {...base, usedMonthlySends: 200000}, {...base, usedMonthlySends: 42001}, {...base, plannedMonthlySends: null},
    {...base, targetCap: 14801, targetMonthlyFee: 290}]) {
    assert.deepEqual(analyze(inputs), analyzeTierGap(inputs));
  }
});

test("an incomplete full-cycle forecast cannot establish headroom or unlock a fee estimate", () => {
  const full = {activeProfiles: 10300, currentPlanCap: 11000, targetCap: 10000,
    currentMonthlyFee: 230, targetMonthlyFee: 180, targetSendLimit: 100000,
    candidateSuppressCount: 300, plannedMonthlySends: 95000};
  for (const [sent, planned, verdict, allowed] of [
    [95000,95000,"READY_FOR_REVIEW",true], [95001,95000,"FORECAST_CONFLICT",null],
    [1,0,"FORECAST_CONFLICT",null], [100000,100000,"READY_FOR_REVIEW",true],
    [100001,95000,"SEND_CAPPED",false], [95000,104000,"SEND_CAPPED",false],
  ]) {
    const row = analyze({...full, usedMonthlySends:sent, plannedMonthlySends:planned});
    assert.deepEqual([row.verdict,row.canReachTarget,row.sendCapSafe],[verdict,allowed,allowed]);
    const md = worksheet(row);
    if (!allowed) assert.doesNotMatch(md,/Within limit|Potential gross fee drop|sends of headroom/);
    if (verdict === "FORECAST_CONFLICT") assert.match(md,/Hold.*already made/);
  }
  assert.throws(() => analyze({...full,currentPlanCap:10299}), /current plan cap/);
  assert.throws(() => analyze({...full,usedMonthlySends:0,plannedMonthlySends:0,targetSendLimit:0}), /positive target send allowance/);
  const fits = analyze({...full,activeProfiles:9900,usedMonthlySends:96000});
  assert.equal(fits.verdict, "FORECAST_CONFLICT");
  assert.doesNotMatch(decisionText(fits), /already fits/);
});
