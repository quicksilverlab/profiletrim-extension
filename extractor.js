// Chrome serializes this function for execution in the isolated world. Keep its
// parser and DOM collector together so fixture tests exercise the injected code.
export function readOpenKlaviyoTab(fixture) {
  const detected = {
    activeProfiles: null, planProfileLimit: null, currentMonthlyFee: null, monthlySends: null, renewalDate: null
  };
  const notes = [];
  let url;
  try { url = new URL(fixture ? fixture.url : location.href); } catch { /* Unsupported URL. */ }
  const isKlaviyoTab = Boolean(url?.protocol === "https:" && /(^|\.)klaviyo\.com$/i.test(url.hostname));
  const result = { isKlaviyoTab, pageKind: "other", detected, notes };
  if (!isKlaviyoTab) {
    notes.push("Open a Klaviyo tab or enter your figures below.");
    return result;
  }

  const path = url.pathname;
  // Do not inspect individual records, even if a contact's title contains a metric.
  if (/\/(?:profiles?|people)\/[^/]+/i.test(path)) {
    notes.push("Open the profiles overview or Billing to read account totals.");
    return result;
  }
  const title = fixture ? fixture.title : document.title;
  function classify(text) {
    if (/\b(billing|usage|plans?)\b/i.test(text)) return "billing";
    if (/\b(lists?|segments?|audiences?|lists_and_segments)\b/i.test(text)) return "lists";
    if (/\b(people|profiles)\b/i.test(text)) return "people";
    return "other";
  }
  result.pageKind = classify(path.replace(/[_-]/g, " "));
  if (result.pageKind === "other") result.pageKind = classify(title);
  if (result.pageKind === "other") {
    notes.push("Open Billing, People, or Lists & Segments to read account totals.");
    return result;
  }

  const values = Object.fromEntries(Object.keys(detected).map(key => [key, new Set()]));
  const num = "(\\d{1,3}(?:,\\d{3})+|\\d+)";
  const pair = num + "(?:\\s*\\/\\s*" + num + ")?";
  const label = "(active (?:email )?profiles|(?:monthly )?email sends)";
  const after = new RegExp("^" + label + "\\s*[:：]?\\s*" + pair + "$", "i");
  const before = new RegExp("^" + pair + "\\s+" + label + "$", "i");
  const cap = new RegExp("^(?:plan profile limit|profile limit|profile cap)\\s*:?\\s*" + num + "$", "i");
  const fee = /^(?:(?:current (?:monthly )?fee|monthly (?:plan fee|fee)|(?:current )?(?:email )?plan)\s*:?\s*)?\$([\d,]+(?:\.\d{1,2})?)\s*\/\s*(?:mo|month)\.?$/i;
  const renewal = /^(?:renews(?: on)?|next billing date|renewal date)\s*:?\s*(.+)$/i;
  const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  function dateIso(raw) {
    let iso = raw;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const match = /^(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(raw);
      if (!match) return null;
      const month = months.indexOf(match[1].slice(0, 3).toLowerCase()) + 1;
      iso = [match[3], String(month).padStart(2, "0"), match[2].padStart(2, "0")].join("-");
    }
    const date = new Date(iso + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
  }
  function count(key, raw) {
    if (!raw) return;
    const value = Number(raw.replaceAll(",", ""));
    if (Number.isSafeInteger(value)) values[key].add(value);
  }
  function parseLine(line, includePrice) {
    const suffix = before.exec(line);
    const prefix = after.exec(line);
    if (prefix || suffix) {
      const [, metric, used, limit] = prefix ?? [null, suffix[3], suffix[1], suffix[2]];
      if (/profiles/i.test(metric)) {
        count("activeProfiles", used);
        count("planProfileLimit", limit);
      } else count("monthlySends", used);
      return;
    }
    count("planProfileLimit", cap.exec(line)?.[1]);
    if (result.pageKind !== "billing") return;
    const price = includePrice && fee.exec(line)?.[1];
    if (price && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(price)) {
      const value = Number(price.replaceAll(",", ""));
      if (Number.isSafeInteger(Math.round(value * 100))) values.currentMonthlyFee.add(value);
    }
    const date = renewal.exec(line);
    if (date && dateIso(date[1])) values.renewalDate.add(dateIso(date[1]));
  }

  // Combine adjacent fragments only when every fragment consists entirely of
  // metric labels, units, numbers or date words. Unrelated text breaks a group.
  const allowed = /^(?:(?:active|email|profiles|monthly|sends|plan|profile|limit|cap|current|fee|mo|month|renews|on|next|billing|renewal|date|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|[\d\s,$:：./-])+$/i;
  const otherProduct = /\b(?:sms|mms|text messages?|mobile messaging|reviews|add[- ]?ons?|composer|customer hub)\b/i;
  const emailPlan = /\b(?:email plan|profiles (?:and|&) email|current monthly fee)\b/i;
  function scan(lines) {
    let includePrice = true;
    for (let i = 0; i < lines.length; i++) {
      if (otherProduct.test(lines[i])) includePrice = false;
      else if (emailPlan.test(lines[i])) includePrice = true;
      let joined = "", longest = "", end = i;
      for (let j = i; j < Math.min(i + 10, lines.length); j++) {
        const part = lines[j].trim().replace(/\s+/g, " ");
        if (!part || part.length > 150 || !allowed.test(part)) break;
        joined += (joined ? " " : "") + part;
        if (joined.length > 150) break;
        if (before.test(joined) || after.test(joined) || cap.test(joined) || fee.test(joined) ||
            dateIso(renewal.exec(joined)?.[1] ?? "")) {
          longest = joined;
          end = j;
        }
      }
      if (longest) { parseLine(longest, includePrice); i = end; }
    }
  }

  if (fixture) {
    scan(String(fixture.text ?? "").split(/\r?\n/));
  } else {
    // Skip contact rows, form controls and hidden subtrees before visiting text.
    // Small local groups preserve label/value layouts without copying the page.
    const contactRows = result.pageKind === "billing" ? "" : ",[role=row],tr,[role=listitem],li";
    const skip = "script,style,noscript,template,nav,footer,form,input,textarea,select,[contenteditable=true]," +
      "[hidden],[inert],[aria-hidden=true],[role=grid],a[href^='mailto:']" + contactRows;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.matches(skip) || !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
              getComputedStyle(node).display !== "contents") return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let group = [], previousBlock = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const line = node.nodeValue.trim();
      if (!line) continue;
      const block = node.parentElement.closest("section,article,li,tr,dl,main,[role=group],[role=row]") ?? document.body;
      if (previousBlock !== block) {
        scan(group);
        group = [];
      }
      if (line.length <= 150 && allowed.test(line)) group.push(line);
      else if (line.length <= 100 && otherProduct.test(line)) group.push("add-on");
      else if (line.length <= 100 && emailPlan.test(line)) group.push("email plan");
      else if (group.at(-1) !== "") group.push("");
      previousBlock = block;
    }
    scan(group);
  }

  for (const [key, found] of Object.entries(values)) {
    if (found.size === 1) detected[key] = found.values().next().value;
    if (found.size > 1) notes.push(`Multiple values for ${key}. Confirm it manually.`);
  }
  if (result.pageKind === "lists" && detected.activeProfiles !== null) {
    notes.push("Confirm the count covers your whole account in Billing.");
  }
  if (Object.values(detected).every(value => value === null)) notes.push("No labeled account totals were visible.");
  return result;
}

export function extractKlaviyoMetricsFromText(pageUrl, pageTitle, bodyText) {
  return readOpenKlaviyoTab({ url: pageUrl, title: pageTitle, text: bodyText });
}
