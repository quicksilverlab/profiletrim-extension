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
  candidateSuppressCount, renewalDateIso, currentPlanCap
}) {
  const active = optionalNumber(activeProfiles, "active profile count");
  if (active === null) throw new RangeError("Enter your active profile count.");
  const observedCap = optionalNumber(currentPlanCap, "current plan cap");
  const currentCap = observedCap ?? ALL_TIERS.find(([cap]) => active <= cap)?.[0] ?? null;
  const currentRate = ALL_TIERS.find(([cap]) => cap === currentCap)?.[1];
  const next = ALL_TIERS.filter(([cap]) => cap < (currentCap ?? Infinity)).at(-1);
  const target = optionalNumber(targetCap, "target cap") ?? next?.[0] ?? 250;
  if (target === 0 || (currentCap !== null && target > currentCap)) {
    throw new RangeError("Choose a positive target cap at or below your current tier.");
  }
  const targetRate = ALL_TIERS.find(([cap]) => cap === target)?.[1];
  const current = optionalNumber(currentMonthlyFee, "current monthly fee", true) ?? currentRate;
  const fee = optionalNumber(targetMonthlyFee, "target monthly fee", true) ?? targetRate;
  if (current == null) throw new RangeError("Enter your contracted current monthly fee.");
  if (fee == null) throw new RangeError("Enter the monthly fee for your custom target.");
  const planned = optionalNumber(plannedMonthlySends, "planned monthly send count");
  const candidates = optionalNumber(candidateSuppressCount, "eligible candidate count");
  const gap = Math.max(0, active - target);
  const cents = Math.max(0, Math.round(current * 100) - Math.round(fee * 100));
  const sendLimit = target === 250 && fee === 0 ? 500 : target * 10;
  const safe = planned === null ? null : planned <= sendLimit;
  let verdict = "DROP_NOW";
  if (currentCap === 250 && current === 0 && gap === 0) verdict = "ALREADY_AT_FLOOR";
  else if (safe === false) verdict = "SEND_CAPPED";
  else if (cents <= 1900 || gap === 0) verdict = "DIY_BETTER";
  return {
    activeProfiles: active, currentCap, currentMonthlyFee: current, targetCap: target, targetMonthlyFee: fee,
    profilesToDrop: gap, monthlyDropUsd: cents / 100, annualizedDropUsd: cents * 12 / 100,
    plannedMonthlySends: planned, sendLimit, sendCapSafe: planned === null ? null : planned <= target * 10, withinPlanSendLimit: safe,
    candidateSuppressCount: candidates, canReachTarget: candidates === null ? null : candidates >= gap,
    renewalDateIso: renewalDateIso || null, renewalMilestones: milestones(renewalDateIso), verdict
  };
}

export function decisionText(a) {
  if (a.withinPlanSendLimit === false) {
    const excess = a.plannedMonthlySends - a.sendLimit;
    return `Send-capped · ${formatCount(excess)} ${excess === 1 ? "send" : "sends"} over the target limit.`;
  }
  if (a.verdict === "ALREADY_AT_FLOOR") return "Already on the free tier. Stay put.";
  if (!a.profilesToDrop) return "Your count already fits. Review the rate in Billing.";
  if (a.verdict === "DIY_BETTER") return "Keep it DIY. The fee drop is $19/mo or less.";
  if (a.canReachTarget === false) return "Eligible candidates fall short of the target.";
  if (a.withinPlanSendLimit === null) return "Enter planned sends to check the target limit.";
  return `${formatCount(a.sendLimit - a.plannedMonthlySends)} sends of headroom on the target tier.`;
}

export function buildRenewalWorksheetMarkdown(a, context = {}) {
  const n = formatCount;
  const usd = formatUsd;
  const m = a.renewalMilestones;
  const sendCheck = a.withinPlanSendLimit === null ? "Pending forecast" : a.withinPlanSendLimit ? "Within limit" : "Over limit";
  const source = ["billing", "people", "lists"].includes(context.pageKind)
    ? `Local ${context.pageKind} tab read and editable inputs` : "Manual inputs";
  return [
    "# ProfileTrim · Finance + Ops Renewal Worksheet", "",
    `Input source: ${source}. Amounts in USD.`, "",
    "| Billing check | Current | Target |", "| --- | ---: | ---: |",
    `| Profile cap | ${a.currentCap === null ? "Contracted" : n(a.currentCap)} | ${n(a.targetCap)} |`,
    `| Monthly fee | ${usd(a.currentMonthlyFee)} | ${usd(a.targetMonthlyFee)} |`, "",
    `**${n(a.activeProfiles)} active profiles. ${n(a.profilesToDrop)} profiles to trim to reach the target.**`,
    `Potential gross fee drop: ${usd(a.monthlyDropUsd)}/mo (${usd(a.annualizedDropUsd)}/yr at the same rate).`,
    `Planned monthly sends: ${a.plannedMonthlySends === null ? "Unknown" : n(a.plannedMonthlySends)}. Target limit: ${n(a.sendLimit)}. ${sendCheck}.`,
    `Eligible candidates after exclusions: ${a.candidateSuppressCount === null ? "To be reviewed" : n(a.candidateSuppressCount)}.`,
    decisionText(a), "", "## Ops · Exclusion review", "",
    "- [ ] Protect purchasers.", "- [ ] Protect VIPs.", "- [ ] Protect recent clickers.",
    "- [ ] Protect young profiles still in onboarding.",
    "- [ ] Count eligible inactive profiles after exclusions and confirm the target is reachable.", "",
    "## Finance + Ops · Renewal schedule (UTC)", "",
    `Renewal: ${a.renewalDateIso ?? "Enter billing date"}`, "",
    `- [ ] T-7 Preview · ${m?.previewIso ?? "Unscheduled"} · Ops reviews exclusions and projected sends.`,
    `- [ ] T-5 Approval · ${m?.approvalIso ?? "Unscheduled"} · Finance confirms both fees. Ops applies approved changes.`,
    `- [ ] T-48h Final Check · ${m?.finalCheckIso ?? "Unscheduled"} · Both owners verify the refreshed billing count.`, "",
    "Large suppressions can take up to 72 hours to appear in Klaviyo billing. Allow time between approval and the final check.",
    "- [ ] Verify Auto-Downgrade in Klaviyo Billing. Enable it if eligible with flexible sending, or select the lower plan manually.",
    "- [ ] Finance reconciles the next invoice.", "",
    "Ops sign-off: __________    Finance sign-off: __________", "",
    "[Klaviyo billing guidance](https://help.klaviyo.com/hc/en-us/articles/115000976672) · [Published pricing](https://www.klaviyo.com/pricing)", ""
  ].join("\n");
}
