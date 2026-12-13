// Published USD starting rates for Email, https://www.klaviyo.com/pricing (2026-12-09).
export const KLAVIYO_TIERS = [
  [500, 20],
  [1000, 30],
  [1500, 45],
  [2500, 60],
  [3000, 70],
  [3500, 80],
  [5000, 100],
  [5500, 110],
  [6000, 130],
  [6500, 140],
  [10000, 150],
  [10500, 175],
  [11000, 200],
  [11500, 225],
  [12000, 250],
  [12500, 275],
  [13000, 300],
  [13500, 325],
  [15000, 350],
  [20000, 375],
  [25000, 400],
  [26000, 425],
  [27000, 450],
  [28000, 475],
  [30000, 500],
  [35000, 550],
  [40000, 600],
  [45000, 650],
  [50000, 720],
  [55000, 790],
  [60000, 860],
  [65000, 930],
  [70000, 1000],
  [75000, 1070],
  [80000, 1140],
  [85000, 1205],
  [90000, 1265],
  [95000, 1325],
  [100000, 1380],
  [105000, 1440],
  [110000, 1495],
  [115000, 1555],
  [120000, 1610],
  [125000, 1670],
  [130000, 1725],
  [135000, 1785],
  [140000, 1840],
  [145000, 1900],
  [150000, 1955]
];

export const ALL_TIERS = [[250, 0], ...KLAVIYO_TIERS];
export const formatCount = value => value.toLocaleString("en-US");
export const formatUsd = value => value.toLocaleString("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2
});

function optionalNumber(value, label, isMoney = false) {
  if (value == null || value === "") return null;
  const pattern = isMoney ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/;
  if (!["string", "number"].includes(typeof value) || !pattern.test(String(value)) ||
      !Number.isSafeInteger(isMoney ? Math.round(Number(value) * 100) * 12 : Number(value) * 10)) {
    throw new RangeError(`Enter a valid ${label}.`);
  }
  return Number(value);
}

function milestones(iso) {
  if (!iso) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== iso || iso < "0001-01-08") {
    throw new RangeError("Enter a valid renewal date.");
  }
  const before = days => new Date(date.getTime() - days * 86400000).toISOString().slice(0, 10);
  return { previewIso: before(7), approvalIso: before(5), finalCheckIso: before(2) };
}

export function analyzeTierGap({
  activeProfiles, currentMonthlyFee, targetCap, targetMonthlyFee, plannedMonthlySends,
  candidateSuppressCount, renewalDateIso, currentPlanCap, usedMonthlySends, targetSendLimit, requireObserved = false,
  currentFeeSource, targetFeeSource
}, { referenceScenario = false, currentFeeFromTab = false } = {}) {
  const active = optionalNumber(activeProfiles, "active profile count");
  if (active === null) throw new RangeError("Enter your active profile count.");
  const observedCap = optionalNumber(currentPlanCap, "current plan cap");
  if (observedCap !== null && (observedCap === 0 || observedCap < active)) {
    throw new RangeError("Confirm the active profile count and current plan cap.");
  }
  const currentCap = observedCap ?? ALL_TIERS.find(([cap]) => active <= cap)?.[0] ?? null;
  const currentRate = ALL_TIERS.find(([cap]) => cap === currentCap)?.[1];
  const next = ALL_TIERS.filter(([cap]) => cap < (currentCap ?? Infinity)).at(-1);
  const selectedCap = optionalNumber(targetCap, "target cap");
  const target = selectedCap ?? next?.[0] ?? 250;
  if (target === 0 || (currentCap !== null && target > currentCap)) {
    throw new RangeError("Choose a positive target cap at or below your current tier.");
  }
  const targetRate = ALL_TIERS.find(([cap]) => cap === target)?.[1];
  const suppliedCurrent = optionalNumber(currentMonthlyFee, "current monthly fee", true);
  const suppliedTarget = optionalNumber(targetMonthlyFee, "target monthly fee", true);
  // Reusing a prior result must not turn a table price into a supplied quote.
  const quotedCurrent = suppliedCurrent !== null &&
    (currentFeeSource === undefined || currentFeeSource === "entered" || (currentFeeSource === "tab" && currentFeeFromTab === true));
  const quotedTarget = suppliedTarget !== null && (targetFeeSource === undefined || targetFeeSource === "entered");
  const current = quotedCurrent ? suppliedCurrent : currentRate;
  const fee = quotedTarget ? suppliedTarget : targetRate;
  if (current == null) throw new RangeError("Enter your contracted current monthly fee.");
  if (fee == null) throw new RangeError("Enter the monthly fee for your custom target.");
  const planned = optionalNumber(plannedMonthlySends, "planned monthly send count");
  const candidates = optionalNumber(candidateSuppressCount, "eligible candidate count");
  if (candidates !== null && candidates > active) throw new RangeError("Eligible candidates exceed the active profile count.");
  const gap = Math.max(0, active - target);
  const cents = Math.max(0, Math.round(current * 100) - Math.round(fee * 100));
  const used = optionalNumber(usedMonthlySends, "sends already used");
  const explicitLimit = optionalNumber(targetSendLimit, "target send allowance");
  if (explicitLimit === 0) throw new RangeError("Enter a positive target send allowance.");
  // Profile caps and the current meter cannot establish a quoted send allowance.
  // Only an explicit, automatic-tier demonstration can use the table as a model.
  const referenceSendLimit = targetRate == null ? null : target === 250 ? 500 : target * 10;
  const demo = referenceScenario === true && !requireObserved && !currentFeeFromTab &&
    selectedCap === null && suppliedTarget === null && explicitLimit === null;
  const sendLimit = demo ? referenceSendLimit : explicitLimit;
  const required = Math.max(used ?? 0, planned ?? 0);
  // Observed sends must already be in this cycle's forecast. A known
  // overage is conclusive even if the forecast is also inconsistent.
  const conflict = planned !== null && used !== null && planned < used;
  const safe = sendLimit !== null && required > sendLimit ? false
    : sendLimit === null || planned === null || conflict || (!demo && used === null) ? null : true;
  const enough = gap === 0 || (candidates === null ? null : candidates >= gap);
  const canReachTarget = safe === false || enough === false ? false : safe === true && enough === true ? true : null;
  let verdict;
  if (safe === false) verdict = "SEND_CAPPED";
  else if (conflict) verdict = "FORECAST_CONFLICT";
  else if (!demo && used === null) verdict = "MISSING_USAGE";
  else if (!demo && planned === null) verdict = "MISSING_FORECAST";
  else if (demo && currentCap === 250 && current === 0 && gap === 0) verdict = "ALREADY_AT_FLOOR";
  else if (sendLimit === null && enough !== false) verdict = "REVIEW_INPUTS";
  else if (!demo && (!quotedCurrent || !quotedTarget) && enough !== false) verdict = "REVIEW_INPUTS";
  else if (gap === 0) verdict = "REVIEW_PLAN";
  else if (enough === false) verdict = "INSUFFICIENT_CANDIDATES";
  else if (canReachTarget === null) verdict = "REVIEW_INPUTS";
  else if (cents === 0) verdict = "NO_SAVINGS";
  else if (cents <= 1900) verdict = "DIY_BETTER";
  else verdict = "READY_FOR_REVIEW";
  return {
    activeProfiles: active, currentCap, currentMonthlyFee: current, targetCap: target, targetMonthlyFee: fee,
    currentFeeSource: !quotedCurrent ? "table" : currentFeeFromTab === true ? "tab" : "entered",
    targetFeeSource: !quotedTarget ? "table" : "entered",
    sendLimitSource: demo ? "table" : explicitLimit === null ? "unknown" : "entered",
    referenceSendLimit,
    profilesToDrop: gap, monthlyDropUsd: cents / 100, annualizedDropUsd: cents * 12 / 100,
    plannedMonthlySends: planned, usedMonthlySends: used, sendLimit, sendCapSafe: safe,
    withinPlanSendLimit: safe, candidateSuppressCount: candidates, hasEnoughCandidates: enough, canReachTarget,
    renewalDateIso: renewalDateIso || null, renewalMilestones: milestones(renewalDateIso), verdict
  };
}

export function decisionText(a) {
  const prefix = a.sendLimitSource === "table" ? "Reference table only. " : "";
  return prefix + decision(a);
}

function decision(a) {
  const required = Math.max(a.usedMonthlySends ?? 0, a.plannedMonthlySends ?? 0);
  if (a.withinPlanSendLimit === false) {
    const excess = required - a.sendLimit;
    return `Hold. ${formatCount(excess)} ${excess === 1 ? "send" : "sends"} over the target limit.`;
  }
  if (a.verdict === "FORECAST_CONFLICT") return "Hold. The forecast omits sends already made. Check the billing cycle and include all sends.";
  if (a.verdict === "MISSING_USAGE") return "Hold. Check sends already used in Billing against your full-cycle forecast.";
  if (a.verdict === "MISSING_FORECAST") return "Hold. Enter your full-cycle forecast before checking the target limit.";
  if (a.verdict === "ALREADY_AT_FLOOR") return "Already at the free tier in this model. Verify usage in Billing.";
  if (a.hasEnoughCandidates === false) {
    return `Hold. ${formatCount(a.profilesToDrop - a.candidateSuppressCount)} more eligible profiles needed.`;
  }
  if (a.sendLimit === null) {
    const excess = a.referenceSendLimit == null ? 0 : required - a.referenceSendLimit;
    const warning = excess > 0 ? ` For comparison, ${formatCount(excess)} ${excess === 1 ? "send" : "sends"} over the reference table limit.` : "";
    return "Hold. Confirm the target send allowance in the quote." + warning;
  }
  if (a.sendLimitSource === "entered" && (a.currentFeeSource === "table" || a.targetFeeSource === "table")) {
    return "Hold. Check both rates against the quotes. A reference price cannot establish a fee reduction.";
  }
  if (!a.profilesToDrop) return "Your count already fits. Check the send allowance and rate in Billing.";
  if (a.plannedMonthlySends === null) return "Enter planned sends to check the target limit.";
  if (a.candidateSuppressCount === null) return "Check eligible profiles after exclusions before changing tiers.";
  if (a.verdict === "NO_SAVINGS") return "Hold. The target monthly fee saves nothing.";
  if (a.verdict === "DIY_BETTER") return "Review manually. Gross savings are $19/mo or less.";
  return `${formatCount(a.sendLimit - required)} sends of headroom. Verify fees, exclusions and limits in Billing.`;
}

export function buildRenewalWorksheetMarkdown(a, context = {}) {
  const n = formatCount;
  const usd = formatUsd;
  const m = a.renewalMilestones;
  const sourceFee = (amount, origin) => {
    const label = origin === "tab" ? "read from tab" : origin === "entered" ? "entered" :
      origin === "table" ? "reference table" : "unknown source";
    return `${usd(amount)} (${label}, unverified)`;
  };
  const sendCheck = a.verdict === "FORECAST_CONFLICT" ? "Inconsistent forecast" : a.verdict === "MISSING_USAGE" ? "Unverified usage" : a.withinPlanSendLimit === null ? "Pending forecast" : a.withinPlanSendLimit ? "Within limit" : "Over limit";
  const referenceOver = a.referenceSendLimit != null && Math.max(a.usedMonthlySends ?? 0, a.plannedMonthlySends ?? 0) > a.referenceSendLimit;
  const capacity = a.sendLimitSource === "entered" ? `Target limit: ${n(a.sendLimit)} (entered, unverified). ${sendCheck}.` :
    a.sendLimitSource === "table" ? `Reference table only: ${n(a.sendLimit)} sends. ${sendCheck} in this model.` :
      "Target limit: Unknown. Confirm contract." + (referenceOver ? ` Reference table only: Over limit (${n(a.referenceSendLimit)} sends allowed in that model).` : "");
  const source = ["billing", "people", "lists"].includes(context.pageKind)
    ? `Local ${context.pageKind} tab read and editable inputs` : "Manual inputs";
  return [
    "# ProfileTrim · Finance + Ops Renewal Worksheet", "",
    `Input source: ${source}. Amounts in USD. Blank fees and inferred caps use reference rates. Check both written quotes.`, "",
    "| Billing check | Current | Target |", "| --- | ---: | ---: |",
    `| Profile cap | ${a.currentCap === null ? "Contracted" : n(a.currentCap)} | ${n(a.targetCap)} |`,
    `| Monthly fee | ${sourceFee(a.currentMonthlyFee, a.currentFeeSource)} | ${sourceFee(a.targetMonthlyFee, a.targetFeeSource)} |`, "",
    `**${n(a.activeProfiles)} active profiles. ${n(a.profilesToDrop)} profiles to trim to reach the target.**`,
    a.targetMonthlyFee > a.currentMonthlyFee ? `The displayed target rate is ${usd((Math.round(a.targetMonthlyFee * 100) - Math.round(a.currentMonthlyFee * 100)) / 100)} more per month. Confirm both quotes.` :
    a.canReachTarget !== true || a.sendLimitSource !== "entered" || a.targetFeeSource !== "entered" ||
      !["tab","entered"].includes(a.currentFeeSource) ? "Fee reduction unverified. Check both rates, the candidate count and send allowance." :
      `Potential gross fee drop: ${usd(a.monthlyDropUsd)}/mo (${usd(a.annualizedDropUsd)}/yr at the same rate).`,
    `Planned monthly sends: ${a.plannedMonthlySends === null ? "Unknown" : n(a.plannedMonthlySends)}. Already used: ${a.usedMonthlySends == null ? "Unknown" : n(a.usedMonthlySends)}. ${capacity}`,
    `Eligible candidates after exclusions: ${a.candidateSuppressCount === null ? "To be reviewed" : n(a.candidateSuppressCount)}.`,
    decisionText(a), "This is a planning estimate. Confirm actual profile counts, exclusions, rates and send limits before making changes.", "", "## Ops · Exclusion review", "",
    "- [ ] Protect purchasers.", "- [ ] Protect VIPs.", "- [ ] Protect recent clickers.",
    "- [ ] Protect young profiles still in onboarding.",
    "- [ ] Count eligible inactive profiles after exclusions and confirm the target is reachable.", "",
    "## Finance + Ops · Renewal schedule (UTC)", "",
    `Renewal: ${a.renewalDateIso ?? "Enter billing date"}`, "",
    `- [ ] T-7 Preview · ${m?.previewIso ?? "Unscheduled"} · Ops reviews exclusions and projected sends.`,
    `- [ ] T-5 Approval · ${m?.approvalIso ?? "Unscheduled"} · Finance confirms both fees. Ops confirms exclusions before any change.`,
    `- [ ] T-48h Final Check · ${m?.finalCheckIso ?? "Unscheduled"} · Both owners verify the refreshed billing count.`, "",
    "Large suppressions can take up to 72 hours to appear in Klaviyo billing. Allow time between approval and the final check.",
    "- [ ] Verify Auto-Downgrade in Klaviyo Billing. Enable it if eligible with flexible sending, or select the lower plan manually.",
    "- [ ] Finance reconciles the next invoice.", "",
    "Ops sign-off: __________    Finance sign-off: __________", "",
    "[Klaviyo billing guidance](https://help.klaviyo.com/hc/en-us/articles/115000976672) · [Published pricing](https://www.klaviyo.com/pricing)", ""
  ].join("\n");
}
