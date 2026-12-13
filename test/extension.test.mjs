import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { ALL_TIERS, KLAVIYO_TIERS, analyzeTierGap as analyze, buildRenewalWorksheetMarkdown as worksheet, decisionText } from "../pricing.js";
import { canExportManualDraft, extractKlaviyoMetricsFromText as extract, readOpenKlaviyoTab } from "../extractor.js";
import { runtimeFiles, verifyManifest } from "../scripts/build_zip.mjs";

const monorepoEngineUrl = new URL("../../profiletrim/klaviyo_engine.js", import.meta.url);
const monorepoEngine = existsSync(monorepoEngineUrl) ? await import(monorepoEngineUrl) : null;

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const base = { activeProfiles: 15500, plannedMonthlySends: 42000, renewalDateIso: "2026-12-31" };
// The table is a demonstration. Exercises for actual offers below use analyze directly.
const demo = inputs => analyze(inputs, { referenceScenario: true });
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
  assert.equal(analyze({...base, requireObserved:true,usedMonthlySends:0,targetSendLimit:150000}).sendCapSafe,true);
  assert.equal(analyze({...base, requireObserved:true,plannedMonthlySends:150001,targetSendLimit:150000}).verdict,"SEND_CAPPED");
  assert.match(worksheet(analyze({...base,currentMonthlyFee:345})), /\$5 more/);
});

test("400 profiles sit 150 above free; free allows 500 email sends", () => {
  const a = demo({ activeProfiles: 400, plannedMonthlySends: 500 });
  assert.deepEqual([a.currentMonthlyFee, a.targetMonthlyFee, a.profilesToDrop, a.sendLimit, a.verdict], [20, 0, 150, 500, "REVIEW_INPUTS"]);
  const over = demo({ activeProfiles: 400, plannedMonthlySends: 501 });
  assert.equal(over.sendCapSafe, false);
  assert.equal(over.withinPlanSendLimit, false);
  assert.equal(over.verdict, "SEND_CAPPED");
  for (const activeProfiles of [0, 249, 250]) {
    const floor = demo({ activeProfiles });
    assert.equal(floor.profilesToDrop, 0);
    assert.equal(floor.verdict, "ALREADY_AT_FLOOR");
  }
});

test("15,500 and 52,000 cliffs, full monthly and annual delta, including equality at the send limit", () => {
  for (const [activeProfiles, target, gap, drop] of [[15500, 15000, 500, 25], [52000, 50000, 2000, 70]]) {
    const a = demo({ activeProfiles, plannedMonthlySends: target * 10 });
    assert.deepEqual([a.targetCap, a.profilesToDrop, a.monthlyDropUsd, a.annualizedDropUsd, a.sendCapSafe, a.verdict],
      [target, gap, drop, drop * 12, true, "REVIEW_INPUTS"]);
    const over = demo({ activeProfiles, plannedMonthlySends: target * 10 + 1 });
    assert.equal(over.verdict, "SEND_CAPPED");
    assert.equal(over.sendCapSafe, false);
    assert.match(decisionText(over), /1 sends? over/);
  }
});

test("negotiated fees use cents and distinguish zero, missing, equal and negative deltas", () => {
  for (const [currentMonthlyFee, drop, verdict] of [[369, 19, "DIY_BETTER"], ["369.01", 19.01, "READY_FOR_REVIEW"],
    [350, 0, "NO_SAVINGS"], [345, 0, "NO_SAVINGS"], [0, 0, "NO_SAVINGS"]]) {
    const a = analyze({ ...base, currentMonthlyFee, usedMonthlySends:0, targetSendLimit:150000, targetMonthlyFee:350, candidateSuppressCount: 500 });
    assert.deepEqual([a.monthlyDropUsd, a.verdict], [drop, verdict]);
  }
  const a = analyze({ ...base, targetCap: 14600, targetMonthlyFee: "301.12", currentMonthlyFee: "375.11" });
  assert.deepEqual([a.profilesToDrop, a.monthlyDropUsd, a.annualizedDropUsd], [900, 73.99, 887.88]);
  assert.throws(() => analyze({ ...base, targetCap: 14600 }), /monthly fee/);
});

test("actual billed cap, zero gap guard, custom contracts above table and candidate shortfall", () => {
  const noTrim = analyze({ ...base, currentPlanCap: 25000, currentMonthlyFee:400, targetMonthlyFee:375, usedMonthlySends:0, targetSendLimit:200000 });
  assert.deepEqual([noTrim.currentCap, noTrim.targetCap, noTrim.profilesToDrop, noTrim.verdict], [25000, 20000, 0, "REVIEW_PLAN"]);
  assert.equal(analyze({ activeProfiles: 180000, currentMonthlyFee: 2500 }).targetCap, 150000);
  assert.throws(() => analyze({ activeProfiles: 180000 }), /contracted/);
  assert.equal(analyze({ ...base, candidateSuppressCount: 499 }).canReachTarget, false);
  assert.equal(analyze({ ...base, candidateSuppressCount: 500, usedMonthlySends:0, targetSendLimit:150000 }).canReachTarget, true);
  assert.equal(analyze({ activeProfiles: 15500 }).sendCapSafe, null);
  assert.equal(analyze({ ...base, plannedMonthlySends: 0, usedMonthlySends:0, targetSendLimit:150000 }).sendCapSafe, true);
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
  const a = demo({ ...base, renewalDateIso: "2027-01-03" });
  assert.deepEqual(a.renewalMilestones, { previewIso: "2026-12-27", approvalIso: "2026-12-29", finalCheckIso: "2027-01-01" });
  assert.equal(demo({ ...base, renewalDateIso: "2028-03-02" }).renewalMilestones.finalCheckIso, "2028-02-29");
  const md = worksheet(a, { pageKind: "billing", title: "never-export-this" });
  for (const fragment of ["Finance + Ops", "T-7 Preview · 2026-12-27", "T-5 Approval · 2026-12-29", "T-48h Final Check · 2027-01-01",
    "72 hours", "Verify Auto-Downgrade in Klaviyo Billing", "500 profiles to trim", "Fee reduction unverified", "150,000",
    "purchasers", "VIPs", "recent clickers", "young profiles"]) assert.ok(md.includes(fragment), fragment);
  assert.doesNotMatch(md, /never-export-this/);
  assert.match(worksheet(demo({ activeProfiles: 52000 })), /Pending forecast/);
  assert.match(worksheet(demo({ activeProfiles: 52000 })), /Unscheduled/);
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
    [{targetCap:15001, targetMonthlyFee:300, usedMonthlySends:0}, "REVIEW_INPUTS", null],
    [{targetCap:15001, targetMonthlyFee:300, targetSendLimit:41999}, "SEND_CAPPED", false],
    [{}, "READY_FOR_REVIEW", true]
  ]) {
    const result = demo({...full, ...changes});
    assert.deepEqual([result.verdict, result.canReachTarget], [verdict, reach]);
    assert.equal(result.sendCapSafe, result.withinPlanSendLimit);
    assert.ok(worksheet(result).includes(decisionText(result)));
  }
  assert.match(decisionText(demo(base)), /eligible profiles/);
  assert.match(decisionText(demo({...base, usedMonthlySends:150001})), /1 send over/);
  assert.equal(demo({activeProfiles:200, plannedMonthlySends:501}).verdict, "SEND_CAPPED");
  assert.throws(() => demo({...base, candidateSuppressCount:15501}), /exceed/);
  assert.match(read("popup.js"), /usedMonthlySends = d.monthlySends/);
  assert.match(read("popup.js"), /analyzeTierGap\(\{[^}]*usedMonthlySends/);
});

test("CLI and extension agree on reference-table calculations when both packages are present", async t => {
  const url = new URL("../../profiletrim-cli/src/index.mjs", import.meta.url);
  if (!existsSync(url)) return t.skip("Standalone extension checkout");
  const {analyzeTierGap} = await import(url);
  for (const inputs of [base, {activeProfiles: 400, plannedMonthlySends: 501},
    {...base, candidateSuppressCount: 200}, {...base, candidateSuppressCount: 500},
    {...base, usedMonthlySends: 200000}, {...base, usedMonthlySends: 42001}, {...base, plannedMonthlySends: null},
    {...base, targetCap: 14801, targetMonthlyFee: 290, usedMonthlySends:0}]) {
    const { currentFeeSource, targetFeeSource, sendLimitSource, referenceSendLimit, ...value } = demo(inputs);
    assert.deepEqual(value, analyzeTierGap(inputs));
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

test("all caps and forecasts need actual target terms, including automatic, preset, free and custom", () => {
  for (const [targetCap, targetMonthlyFee] of ALL_TIERS.slice(0, -1)) {
    const currentPlanCap = ALL_TIERS.find(([cap]) => cap > targetCap)[0];
    const forecast = targetCap === 250 ? 500 : 10 * targetCap;
    for (const target of [{}, {targetCap}, {targetCap,targetMonthlyFee}, {targetCap,targetMonthlyFee:targetMonthlyFee+1}]) {
      const row = analyze({activeProfiles:targetCap, currentPlanCap, usedMonthlySends:0,
        plannedMonthlySends:forecast, requireObserved:true, ...target});
      assert.deepEqual([row.sendLimitSource,row.sendLimit,row.sendCapSafe,row.withinPlanSendLimit,row.canReachTarget],
        ["unknown",null,null,null,null]);
      assert.match(decisionText(row),/^Hold.*target send allowance/);
      const text = worksheet(row);
      assert.match(text,/Target limit: Unknown\. Confirm contract\./);
      assert.match(text,/Fee reduction unverified/);
      assert.doesNotMatch(text,/Within limit|Potential gross|already fits|sends of headroom/);
    }
  }
  assert.equal(analyze(base).sendCapSafe,null);
  assert.equal(demo({...base,targetCap:15000}).sendCapSafe,null);
  assert.equal(demo({...base,targetMonthlyFee:350}).sendCapSafe,null);
  assert.equal(demo({...base,usedMonthlySends:0,requireObserved:true}).sendCapSafe,null);
  const model = demo({...base,candidateSuppressCount:500});
  assert.equal(model.sendLimitSource,"table");
  assert.match(decisionText(model),/^Reference table only/);
  assert.match(worksheet(model),/Reference table only: 150,000 sends/);
  assert.doesNotMatch(worksheet(model),/Potential gross/);
});

test("identical counts and fees cannot distinguish different allowances", () => {
  const renewal = {activeProfiles:9700, currentPlanCap:10500, currentMonthlyFee:230, targetMonthlyFee:180,
    usedMonthlySends:40000, plannedMonthlySends:90001, targetCap:10000, requireObserved:true};
  for (const cap of [9999,10000,10001]) {
    const row=analyze({...renewal,targetCap:cap});
    assert.equal(row.sendCapSafe,null);
    assert.doesNotMatch(worksheet(row),/Within limit|Potential gross/);
  }
  for(const [targetSendLimit,within] of [[90000,false],[90001,true],[100000,true],[null,null],["",null]]) {
    const row = analyze({...renewal,targetSendLimit});
    assert.equal(row.withinPlanSendLimit,within);
    if (within === false) assert.match(decisionText(row),/1 send over the target limit/);
    if (within === true) assert.match(worksheet(row),/Potential gross fee drop/);
    else assert.doesNotMatch(worksheet(row),/Within limit|Potential gross/);
  }
  const unknown=analyze({...renewal,plannedMonthlySends:100001});
  assert.equal(unknown.sendLimit,null);
  assert.match(worksheet(unknown),/Target limit: Unknown\. Confirm contract\. Reference table only: Over limit/);
  assert.match(decisionText(unknown),/1 send over the reference table limit/);
  const larger = analyze({...renewal,plannedMonthlySends:100001,targetSendLimit:100050});
  assert.equal(larger.withinPlanSendLimit,true);
  assert.doesNotMatch(worksheet(larger),/Over limit/);
});

test("worksheet identifies each fee independently, even when the amounts coincide", () => {
  const row = {activeProfiles:9700, currentPlanCap:10500, usedMonthlySends:0, plannedMonthlySends:90001,
    targetCap:10000,targetSendLimit:100000};
  const source = (values,tab=false) => worksheet(analyze({...row,...values},{currentFeeFromTab:tab}),{pageKind:"billing"});
  const table = source({});
  const imported = source({currentMonthlyFee:175},true);
  const both = source({currentMonthlyFee:175,targetMonthlyFee:150},true);
  const edited = source({currentMonthlyFee:175,targetMonthlyFee:150});
  assert.equal(new Set([table,imported,both,edited]).size,4);
  assert.match(table,/\$175 \(reference table, unverified\).*\$150 \(reference table, unverified\)/);
  assert.match(imported,/\$175 \(read from tab, unverified\).*\$150 \(reference table, unverified\)/);
  assert.match(both,/\$175 \(read from tab, unverified\).*\$150 \(entered, unverified\)/);
  assert.match(edited,/\$175 \(entered, unverified\).*\$150 \(entered, unverified\)/);
  assert.equal(source({currentMonthlyFee:"",targetMonthlyFee:""},true),table);
  assert.equal(source({currentMonthlyFee:175,targetMonthlyFee:""},true),imported);
  assert.doesNotMatch(imported,/Potential gross/);
  const missingFee = analyze({...row,activeProfiles:10300,candidateSuppressCount:300,currentMonthlyFee:165});
  assert.equal(missingFee.verdict,"REVIEW_INPUTS");
  assert.match(decisionText(missingFee),/Hold.*reference price/);
  assert.doesNotMatch(worksheet(missingFee),/Gross savings|Potential gross/);
  assert.match(source({currentMonthlyFee:0,targetMonthlyFee:0},true),/\$0 \(read from tab, unverified\).*\$0 \(entered, unverified\)/);
});

test("send meters reject denominator conflicts and safely handle split and reversed labels", () => {
  const group = "Active profiles: 9,700 / 10,500\nCurrent email plan: $230/mo\n";
  const a = "Monthly email sends: 40,000 / 105,000";
  for(const second of ["Monthly email sends: 40,000 / 90,000", "40000/90000 email sends",
    "Monthly\nemail\nsends\n40,000\n/\n90,000", "40,000\n/\n90,000\nMonthly\nemail\nsends",
    "Monthly email sends: 40,000 / 0", "Monthly email sends: 40,000 / 9007199254740992"]) {
    for (const pair of [[a,second],[second,a]]) {
      const r=extract(billing,"",group+pair.join("\n"));
      assert.deepEqual(r.conflicts,["monthlySends"]);
      assert.equal(r.detected.monthlySends,null);
      assert.match(r.notes.join(" "),/meters/);
      assert.doesNotMatch(JSON.stringify(r),/90,000|90000|9007199254740992|105000/);
    }
  }
  for (const ends of ["40000 / 105000 monthly email sends", "Email sends\n40,000", "40,000\n/\n105,000\nEmail\nsends"]) {
    const row = extract(billing,"",group+a+"\n"+ends);
    assert.deepEqual(row.conflicts,[]);
    assert.deepEqual(row.detected,{...empty,monthlySends:40000,activeProfiles:9700,planProfileLimit:10500,currentMonthlyFee:230});
  }
});

test("no observed usage flag can authorize a real decision without usage or forecast", () => {
  const renewal = {activeProfiles:9700, currentPlanCap:10500, currentMonthlyFee:230, targetMonthlyFee:180,
    targetCap:10000, targetSendLimit:90001, plannedMonthlySends:90001};
  for (const flags of [{}, {requireObserved:false}, {requireObserved:true}]) {
    for (const profiles of [{}, {activeProfiles:10001, candidateSuppressCount:1}]) {
      const row = {...renewal,...flags,...profiles};
      for (const [missing,verdict] of [[{}, "MISSING_USAGE"], [{usedMonthlySends:""}, "MISSING_USAGE"],
        [{usedMonthlySends:0,plannedMonthlySends:""}, "MISSING_FORECAST"],
        [{usedMonthlySends:40000,plannedMonthlySends:null}, "MISSING_FORECAST"]]) {
        for (const mode of [{},{referenceScenario:true}]) {
          const a = analyze({...row,...missing},mode);
          assert.deepEqual([a.verdict,a.sendCapSafe,a.withinPlanSendLimit,a.canReachTarget],[verdict,null,null,null]);
          assert.match(decisionText(a),/^Hold/);
          assert.doesNotMatch(worksheet(a), /already fits|Within limit|Potential gross|sends of headroom/);
        }
      }
      const exact = analyze({...row,usedMonthlySends:0});
      assert.equal(exact.withinPlanSendLimit,true);
      assert.match(worksheet(exact),/Potential gross fee drop: \$50\/mo/);
      const over = analyze({...row,usedMonthlySends:90002,plannedMonthlySends:null});
      assert.equal(over.verdict,"SEND_CAPPED");
      assert.equal(analyze({...row,plannedMonthlySends:90002}).verdict,"SEND_CAPPED");
    }
  }
});

test("reusing computed rates cannot convert a reference price into a supplied term at zero gap", () => {
  const renewal = {activeProfiles:9700, currentPlanCap:10500, currentMonthlyFee:230, targetMonthlyFee:150,
    targetCap:10000, targetSendLimit:90001, plannedMonthlySends:90001, usedMonthlySends:40000};
  const readFromTab = analyze(renewal,{currentFeeFromTab:true});
  const noLongerObserved = analyze({...renewal,...readFromTab});
  assert.equal(noLongerObserved.currentFeeSource,"table");
  assert.doesNotMatch(worksheet(noLongerObserved),/Potential gross|read from tab/);
  for (const missing of [{currentMonthlyFee:""},{targetMonthlyFee:""},{currentMonthlyFee:null,targetMonthlyFee:null}]) {
    const row = analyze({...renewal,...missing});
    const reused = analyze({...renewal,...row});
    for (const a of [row,reused]) {
      assert.equal(a.withinPlanSendLimit,true);
      assert.equal(a.verdict,"REVIEW_INPUTS");
      assert.match(decisionText(a),/^Hold.*reference price/);
      assert.match(worksheet(a),/reference table, unverified/);
      assert.doesNotMatch(worksheet(a),/Potential gross|already fits/);
    }
  }
});

test("a second visible but unsupported email reading makes the import inconclusive", () => {
  const first = "Monthly email sends: 40,000 / 105,000";
  for (const reading of ["40,001 / 90,000 emails","40,000 of 90,000","40,000 / 90,000 this month",
    "40,000 / N/A","40,000 / —","40,000 / 90,000.00","40,000 / -1000",
    "40,000\nof\n90,000","40,000\n/\nN/A","40,000\n/\n90,000 emails","40,001 / 90,000 unrelated text"]) {
    for (const label of ["Monthly email sends: ","Monthly\nemail\nsends\n","Monthly email\nsends: "]) {
      for (const pair of [[first,label+reading],[label+reading,first]]) {
        const r = extract(billing,"","Active profiles: 9700 / 10500\n"+pair.join("\n"));
        assert.deepEqual(r.conflicts,["monthlySends"],reading);
        assert.equal(r.detected.monthlySends,null);
        assert.doesNotMatch(JSON.stringify(r), /unrelated text|105000|90000|40,001|90,000|105,000/);
      }
    }
  }
  for(const other of ["SMS sends: 40000 of 90000","Notes about email sends","Email plan: $230/mo"]) {
    const r = extract(billing,"",first+"\n"+other);
    assert.deepEqual(r.conflicts,[]);
    assert.equal(r.detected.monthlySends,40000);
  }
});

test("a snapshot cannot be exported even without visible usage or after a fee edit", () => {
  const draft = analyze({ ...base, requireObserved: true });
  assert.equal(canExportManualDraft(draft, null), true);
  assert.match(worksheet(draft), /Manual inputs/);
  assert.match(worksheet(draft), /Target limit: Unknown/);
  assert.doesNotMatch(worksheet(draft), /Within limit|Potential gross/);
  for (const kind of ["billing", "lists", "people", "other", "", undefined]) {
    assert.equal(canExportManualDraft(draft, kind), false);
  }
  for (const changed of [null, { ...draft, usedMonthlySends: 0 }, { ...draft, currentFeeSource: "tab" }]) {
    assert.equal(canExportManualDraft(changed, null), false);
  }
});
