import { ALL_TIERS, analyzeTierGap, buildRenewalWorksheetMarkdown, decisionText, formatCount, formatUsd } from "./pricing.js";
import { readOpenKlaviyoTab } from "./extractor.js";

const el = id => document.getElementById(id);
let analysis = null;
let importedCap = null;
let pageKind = null;
let menuCap;
let copyTimer;

function showText(id, text) {
  const node = el(id);
  node.textContent = text;
  node.hidden = !text;
}

function refresh() {
  clearTimeout(copyTimer);
  el("copy").textContent = "Copy Worksheet (.md)";
  showText("action-status", "");
  const raw = el("active").value;
  const active = raw === "" ? null : Number(raw);
  const currentCap = importedCap ?? (active === null ? undefined : ALL_TIERS.find(([cap]) => active <= cap)?.[0] ?? Infinity);
  if (currentCap !== menuCap || !el("target").querySelector('[value="custom"]')) {
    const target = el("target");
    const selection = target.value;
    target.replaceChildren(new Option("Next cheaper tier", "auto"));
    for (const [cap, fee] of ALL_TIERS.filter(([cap]) => cap < currentCap).reverse()) {
      target.add(new Option(`${formatCount(cap)} · ${formatUsd(fee)}/mo`, String(cap)));
    }
    target.add(new Option("Custom cap…", "custom"));
    if ([...target.options].some(option => option.value === selection)) target.value = selection;
    else el("target-fee").value = "";
    menuCap = currentCap;
  }
  const choice = el("target").value;
  el("custom-cap-field").hidden = choice !== "custom";
  const targetCap = choice === "custom" ? el("custom-cap").value : choice === "auto" ? null : Number(choice);
  const effectiveCap = targetCap ?? ALL_TIERS.filter(([cap]) => cap < currentCap).at(-1)?.[0] ?? 250;
  const rate = cap => ALL_TIERS.find(([size]) => size === cap)?.[1];
  el("current-fee").placeholder = rate(currentCap) == null ? "Contract rate" : formatUsd(rate(currentCap));
  el("target-fee").placeholder = active === null ? "Target rate" : rate(Number(effectiveCap)) == null ? "Contract rate" : formatUsd(rate(Number(effectiveCap)));
  let error;
  try {
    if ([...el("inputs").elements].some(input => input.willValidate && !input.closest("[hidden]") && !input.validity.valid)) {
      throw new Error("Check the highlighted values. Counts must be whole and fees use up to two decimals.");
    }
    if (choice === "custom" && !targetCap) throw new Error("Enter your custom target cap.");
    analysis = analyzeTierGap({
      activeProfiles: raw, plannedMonthlySends: el("sends").value, renewalDateIso: el("renewal").value,
      targetCap, currentMonthlyFee: el("current-fee").value, targetMonthlyFee: el("target-fee").value, currentPlanCap: importedCap
    });
  } catch (e) {
    analysis = null;
    error = e.message;
    if (raw && error.includes("monthly fee")) el("fees").open = true;
  }
  const a = analysis;
  el("copy").disabled = el("download").disabled = !a;
  el("gap").textContent = a ? formatCount(a.profilesToDrop) : "—";
  el("unit").textContent = a?.profilesToDrop === 1 ? "profile" : "profiles";
  el("target-line").textContent = a ? `to trim for the ${formatUsd(a.targetMonthlyFee)}/mo tier` :
    error === "Enter your active profile count." ? "Read your tab or enter an active profile count." : error;
  el("chart").hidden = !a;
  if (a) {
    const maxCount = Math.max(a.activeProfiles, a.targetCap);
    const threshold = 100 * a.targetCap / maxCount;
    el("chart").style.setProperty("--active", 100 * a.activeProfiles / maxCount + "%");
    el("chart").style.setProperty("--threshold", threshold + "%");
    el("target-label").textContent = `${formatCount(a.targetCap)} target`;
    el("active-label").textContent = `${formatCount(a.activeProfiles)} active`;
  }
  showText("savings", a ? `Potential ${formatUsd(a.monthlyDropUsd)}/mo · ${formatUsd(a.annualizedDropUsd)}/yr` : "");
  showText("decision", a ? decisionText(a) : "");
  el("decision").classList.toggle("warning", Boolean(a && (a.withinPlanSendLimit === false || a.verdict === "DIY_BETTER")));
  const schedule = el("milestones");
  schedule.replaceChildren();
  schedule.hidden = el("lag").hidden = !a?.renewalMilestones;
  if (a?.renewalMilestones) {
    for (const [label, iso] of [["T−7 Preview", a.renewalMilestones.previewIso], ["T−5 Approval", a.renewalMilestones.approvalIso], ["T−48h Final check", a.renewalMilestones.finalCheckIso]]) {
      const chip = document.createElement("span");
      chip.textContent = `${label} · ${iso}`;
      schedule.append(chip);
    }
  }
}

el("inputs").addEventListener("submit", event => event.preventDefault());
el("inputs").addEventListener("input", event => {
  if (event.target === el("target")) el("target-fee").value = "";
  refresh();
});

el("read").addEventListener("click", async () => {
  el("read").disabled = true;
  showText("read-status", "Reading visible billing counters…");
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url ? new URL(tab.url) : null;
    if (url?.protocol !== "https:" || !/(^|\.)klaviyo\.com$/i.test(url.hostname)) {
      showText("read-status", "Open a Klaviyo tab or enter your figures below.");
      return;
    }
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readOpenKlaviyoTab });
    const d = result.detected;
    if (!result.isKlaviyoTab || Object.values(d).every(value => value === null)) {
      showText("read-status", result.notes.join(" ") || "No visible billing counters. Enter your figures below.");
      return;
    }
    // A second read may belong to another account. Start a fresh worksheet.
    el("inputs").reset();
    pageKind = result.pageKind;
    importedCap = d.planProfileLimit;
    el("active").value = d.activeProfiles ?? "";
    el("current-fee").value = d.currentMonthlyFee ?? "";
    el("renewal").value = d.renewalDate ?? "";
    const observed = [];
    if (importedCap !== null) observed.push(`Billed cap: ${formatCount(importedCap)} profiles.`);
    if (d.currentMonthlyFee !== null) observed.push(`Read fee: ${formatUsd(d.currentMonthlyFee)}/mo.`);
    if (d.monthlySends !== null) observed.push(`Used this cycle: ${formatCount(d.monthlySends)} sends. Enter your full-month forecast above.`);
    showText("observed", observed.join(" "));
    showText("read-status", [`Read from Klaviyo ${pageKind === "lists" ? "Lists & Segments" : pageKind}.`, ...result.notes].join(" "));
    refresh();
  } catch {
    showText("read-status", "Tab read unavailable. Reopen this popup on Klaviyo or enter your figures below.");
  } finally { el("read").disabled = false; }
});

const worksheet = () => buildRenewalWorksheetMarkdown(analysis, { pageKind });
el("copy").addEventListener("click", async () => {
  if (!analysis) return;
  try {
    await navigator.clipboard.writeText(worksheet());
    el("copy").textContent = "Copied";
    showText("action-status", "Worksheet copied.");
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { el("copy").textContent = "Copy Worksheet (.md)"; showText("action-status", ""); }, 2400);
  } catch { showText("action-status", "Clipboard unavailable. Use Download .md to save the worksheet."); }
});
el("download").addEventListener("click", () => {
  if (!analysis) return;
  const url = URL.createObjectURL(new Blob([worksheet()], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "profiletrim-renewal-worksheet.md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
refresh();
