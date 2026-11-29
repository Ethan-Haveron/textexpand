(() => {
  if (window.__quickExpandInitialized) return;
  window.__quickExpandInitialized = true;

  const DEFAULT_SETTINGS = {
    enabled: true,
    triggerMode: "immediate",
    caseSensitive: false,
    undoOnBackspace: true,
    disabledSites: [],
    dateFormat: "YYYY-MM-DD",
    timeFormat: "12h"
  };

  const SUPPORTED_INPUT_TYPES = new Set([
    "",
    "text",
    "search",
    "email",
    "url",
    "tel"
  ]);

  let snippets = [];
  let allSnippets = [];
  let settings = { ...DEFAULT_SETTINGS };
  let isExpanding = false;
  let modalOpen = false;
  let paletteOpen = false;
  let lastExpansion = null;
  const UNDO_WINDOW_MS = 10000;

  function init() {
    loadData();
    // Shortcuts live in local storage (the background worker mirrors them to
    // sync); settings stay in sync.
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "local" && changes.snippets) {
        allSnippets = normalizeAllSnippets(changes.snippets.newValue);
        snippets = allSnippets.filter((s) => s.enabled);
      }
      if (areaName === "sync" && changes.settings) {
        settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
      }
    });
    if (chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message) return;
        if (message.type === "OPEN_COMMAND_PALETTE") {
          const delay = message.fromPopup ? 80 : 0;
          setTimeout(() => handleCommandPaletteRequest(), delay);
          sendResponse({ ok: true });
        } else if (message.type === "TRIGGER_SNIPPET_BY_ID" && message.snippetId) {
          const delay = message.fromPopup ? 80 : 0;
          setTimeout(() => handleTriggerSnippetById(message.snippetId), delay);
          sendResponse({ ok: true });
        }
      });
    }
    attachListeners();
  }

  function loadData() {
    chrome.storage.local.get(["snippets"], (result) => {
      if (chrome.runtime.lastError) return;
      allSnippets = normalizeAllSnippets(result.snippets);
      snippets = allSnippets.filter((s) => s.enabled);
    });
    chrome.storage.sync.get(["settings"], (result) => {
      if (chrome.runtime.lastError) return;
      settings = { ...DEFAULT_SETTINGS, ...(result.settings || {}) };
    });
  }

  function normalizeAllSnippets(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((s) => s && typeof s.trigger === "string" && s.trigger.trim().length > 0)
      .map((s) => ({
        id: s.id || "",
        label: s.label || s.trigger,
        description: typeof s.description === "string" ? s.description.trim() : "",
        folder: typeof s.folder === "string" ? s.folder.trim() : "",
        trigger: s.trigger,
        body: typeof s.body === "string" ? s.body : "",
        enabled: s.enabled !== false
      }))
      .sort((a, b) => b.trigger.length - a.trigger.length);
  }

  function normalizeHostPattern(raw) {
    if (typeof raw !== "string") return "";
    let s = raw.trim().toLowerCase();
    if (!s) return "";
    s = s.replace(/^[a-z]+:\/\//, "");
    s = s.split(/[/?#]/)[0];
    s = s.split(":")[0];
    s = s.replace(/^\*\./, "").replace(/^\./, "");
    return s;
  }

  function getCurrentPageHostname() {
    try {
      if (window.top && window.top.location && window.top.location.hostname) {
        return window.top.location.hostname.toLowerCase();
      }
    } catch (_err) {
      // Cross-origin iframe; fall back to referrer or own hostname
    }
    if (window !== window.top && document.referrer) {
      try {
        const refHost = new URL(document.referrer).hostname.toLowerCase();
        if (refHost) return refHost;
      } catch (_err) {
        // Ignore invalid referrer
      }
    }
    return (window.location && window.location.hostname ? window.location.hostname : "").toLowerCase();
  }

  function isCurrentSiteDisabled() {
    const list = Array.isArray(settings.disabledSites) ? settings.disabledSites : [];
    if (list.length === 0) return false;
    const host = getCurrentPageHostname();
    if (!host) return false;
    const hostNoWww = host.replace(/^www\./, "");
    return list.some((entry) => {
      const pattern = normalizeHostPattern(entry);
      if (!pattern) return false;
      const patternNoWww = pattern.replace(/^www\./, "");
      return (
        host === pattern ||
        host.endsWith("." + pattern) ||
        hostNoWww === patternNoWww ||
        hostNoWww.endsWith("." + patternNoWww)
      );
    });
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatDate(date, format) {
    const y = date.getFullYear();
    const m = pad2(date.getMonth() + 1);
    const d = pad2(date.getDate());
    switch (format) {
      case "MM/DD/YYYY":
        return `${m}/${d}/${y}`;
      case "DD/MM/YYYY":
        return `${d}/${m}/${y}`;
      case "LONG":
        return date.toLocaleDateString(undefined, {
          year: "numeric",
          month: "long",
          day: "numeric"
        });
      case "YYYY-MM-DD":
      default:
        return `${y}-${m}-${d}`;
    }
  }

  function formatTime(date, format) {
    const hours24 = date.getHours();
    const minutes = pad2(date.getMinutes());
    if (format === "24h") {
      return `${pad2(hours24)}:${minutes}`;
    }
    const period = hours24 >= 12 ? "PM" : "AM";
    const hours12 = hours24 % 12 || 12;
    return `${hours12}:${minutes} ${period}`;
  }

  function applyDateOffset(baseDate, sign, amount, unit) {
    const d = new Date(baseDate.getTime());
    const delta = (sign === "-" ? -1 : 1) * Number(amount);
    if (unit === "d") d.setDate(d.getDate() + delta);
    else if (unit === "w") d.setDate(d.getDate() + delta * 7);
    else if (unit === "bd") return addBusinessDays(d, delta);
    else if (unit === "m" || unit === "y") {
      // Clamp to the last day of the target month (31 Jan + 1 month = 28/29 Feb, not 3 Mar)
      const months = unit === "m" ? delta : delta * 12;
      const dayOfMonth = d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + months);
      const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(dayOfMonth, lastDay));
    }
    return d;
  }

  function addBusinessDays(baseDate, count) {
    const d = new Date(baseDate.getTime());
    const step = count < 0 ? -1 : 1;
    let remaining = Math.abs(count);
    while (remaining > 0) {
      d.setDate(d.getDate() + step);
      const dow = d.getDay();
      if (dow !== 0 && dow !== 6) remaining -= 1;
    }
    return d;
  }

  // ---- Relative dates: {{day@next-fri}}, {{month@+1m}}, {{date@+3bd}} ----
  const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const DATE_SHOW_KINDS = ["date", "iso_date", "day", "daynum", "month", "year", "datetime"];

  function resolveWhen(now, rawWhen) {
    const when = String(rawWhen || "today").trim().toLowerCase().replace(/\s+/g, "");
    const m = when.match(/^(?:today|tomorrow|yesterday|next-(sun|mon|tue|wed|thu|fri|sat)|([+-])(\d{1,4})(bd|d|w|m|y))$/);
    if (!m) return null;
    const base = new Date(now.getTime());
    if (when === "today") return base;
    if (when === "tomorrow") {
      base.setDate(base.getDate() + 1);
      return base;
    }
    if (when === "yesterday") {
      base.setDate(base.getDate() - 1);
      return base;
    }
    if (m[1]) {
      // Always the next occurrence after today, never today itself
      const target = WEEKDAY_KEYS.indexOf(m[1]);
      const diff = ((target - base.getDay() + 7) % 7) || 7;
      base.setDate(base.getDate() + diff);
      return base;
    }
    return applyDateOffset(base, m[2], m[3], m[4]);
  }

  function formatDateShow(date, show) {
    switch (show) {
      case "iso_date":
        return formatDate(date, "YYYY-MM-DD");
      case "day":
        return date.toLocaleDateString(undefined, { weekday: "long" });
      case "daynum":
        return String(date.getDate());
      case "month":
        return date.toLocaleDateString(undefined, { month: "long" });
      case "year":
        return String(date.getFullYear());
      case "datetime":
        return `${formatDate(date, settings.dateFormat)} ${formatTime(date, settings.timeFormat)}`;
      case "date":
      default:
        return formatDate(date, settings.dateFormat);
    }
  }

  function parseIsoLocalDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || "").trim());
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  }

  const CLIPBOARD_TOKEN_REGEX = /\{\{\s*clipboard\s*\}\}/i;

  async function readClipboardText() {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
        return await navigator.clipboard.readText();
      }
    } catch (_err) {
      // Clipboard read unavailable or denied on this page
    }
    return "";
  }

  function resolveDynamicVariables(template, now = new Date(), clipboardText = "") {
    return template.replace(/\{\{\s*([a-zA-Z0-9_+@-]+)\s*\}\}/g, (match, rawToken) => {
      const token = rawToken.toLowerCase();

      if (token === "cursor") return match;

      const atIdx = token.indexOf("@");
      if (atIdx > 0) {
        const show = token.slice(0, atIdx);
        const target = DATE_SHOW_KINDS.includes(show) ? resolveWhen(now, token.slice(atIdx + 1)) : null;
        return target ? formatDateShow(target, show) : match;
      }

      const dateOffsetMatch = token.match(/^date([+-])(\d+)([dwmy])$/);
      if (dateOffsetMatch) {
        const shifted = applyDateOffset(now, dateOffsetMatch[1], dateOffsetMatch[2], dateOffsetMatch[3]);
        return formatDate(shifted, settings.dateFormat);
      }

      switch (token) {
        case "date":
          return formatDate(now, settings.dateFormat);
        case "iso_date":
          return formatDate(now, "YYYY-MM-DD");
        case "time":
          return formatTime(now, settings.timeFormat);
        case "time_24":
          return formatTime(now, "24h");
        case "time_12":
          return formatTime(now, "12h");
        case "datetime":
          return `${formatDate(now, settings.dateFormat)} ${formatTime(now, settings.timeFormat)}`;
        case "day":
          return now.toLocaleDateString(undefined, { weekday: "long" });
        case "month":
          return now.toLocaleDateString(undefined, { month: "long" });
        case "year":
          return String(now.getFullYear());
        case "daynum":
          return String(now.getDate());
        case "timestamp":
          return String(Math.floor(now.getTime() / 1000));
        case "clipboard":
          return clipboardText;
        case "url":
          return window.location.href;
        case "title":
          return document.title;
        default:
          return match;
      }
    });
  }

  const SNIPPET_REF_REGEX = /\{\{\s*snippet\s*:\s*([^}]+?)\s*\}\}/gi;
  const MAX_NEST_DEPTH = 10;

  function normalizeTriggerKey(trigger) {
    const trimmed = (trigger || "").trim();
    return settings.caseSensitive ? trimmed : trimmed.toLowerCase();
  }

  function findSnippetByTrigger(triggerRef) {
    const key = normalizeTriggerKey(triggerRef);
    if (!key) return null;
    return allSnippets.find((s) => normalizeTriggerKey(s.trigger) === key) || null;
  }

  function resolveNestedSnippets(template, rootTrigger = null) {
    function walk(text, visited, depth) {
      if (!text || depth >= MAX_NEST_DEPTH) return text || "";
      return text.replace(SNIPPET_REF_REGEX, (match, rawRef) => {
        const ref = rawRef.trim();
        const refKey = normalizeTriggerKey(ref);
        if (!refKey) return match;
        if (visited.has(refKey)) return "";
        const target = findSnippetByTrigger(ref);
        if (!target) return match;
        const nextVisited = new Set(visited);
        nextVisited.add(refKey);
        return walk(target.body, nextVisited, depth + 1);
      });
    }

    const initialVisited = new Set();
    if (rootTrigger) {
      initialVisited.add(normalizeTriggerKey(rootTrigger));
    }
    return walk(template, initialVisited, 0);
  }

  const INTERACTIVE_REGEX =
    /\{\{\s*(?:(choice|select)\s*:\s*([^|}]+?)\s*\|\s*([^}]+?)|(toggle)(\*)?\s*:\s*([^|}]+?)\s*\|\s*((?:[^{}]|\{\{[^{}]*\}\})+?)|(=)?(name|fill|ask|prompt|note|textarea)(?:\s*:\s*([^|}]+?))?(?:\s*\|\s*([^}]*?))?|(link)(?:\s*:\s*([^|}]+?))?|(pickdate)(?:\s*:\s*([^|}]+?))?(?:\s*\|\s*([^}]*?))?)\s*\}\}/gi;
  const LINK_TOKEN_REGEX =
    /\{\{\s*(?:(link)\s*:\s*([^|}]+?)\s*\|\s*([^}]+?)|(__qe_link__):([^|}]*)\|([^}]*))\s*\}\}|\[([^\]\n]+)\]\(([^)\s]+)\)/gi;
  const BOLD_REGEX = /\*\*([^\s*](?:[^*]*?[^\s*])?)\*\*/;
  const ITALIC_REGEX = /(^|[^*])\*([^\s*](?:[^*]*?[^\s*])?)\*(?!\*)/;
  const UNDERLINE_REGEX = /(^|[^a-zA-Z0-9_])__([^\s_](?:[^_]*?[^\s_])?)__(?![a-zA-Z0-9_])/;
  const BULLET_LINE_REGEX = /^[ \t]*(?:[-•])[ \t]+(.+)$/;
  const NUMBERED_LINE_REGEX = /^[ \t]*\d+\.[ \t]+(.+)$/;

  function normalizeLinkUrl(rawUrl) {
    const trimmed = (rawUrl || "").trim();
    if (!trimmed) return null;
    if (/^(javascript|data|vbscript):/i.test(trimmed)) return null;
    if (/^(https?:|mailto:|tel:)/i.test(trimmed)) return trimmed;
    return "https://" + trimmed;
  }

  function decodeLinkMatch(match, isEncodedIdx, textIdx, urlIdx) {
    if (match[isEncodedIdx]) {
      try {
        return {
          label: decodeURIComponent(match[textIdx] || "").trim(),
          rawUrl: decodeURIComponent(match[urlIdx] || "").trim()
        };
      } catch (_err) {
        return { label: (match[textIdx] || "").trim(), rawUrl: (match[urlIdx] || "").trim() };
      }
    }
    return { label: (match[textIdx] || "").trim(), rawUrl: (match[urlIdx] || "").trim() };
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function hasLinks(str) {
    LINK_TOKEN_REGEX.lastIndex = 0;
    return LINK_TOKEN_REGEX.test(str);
  }

  function hasRichFormatting(str) {
    if (!str) return false;
    if (hasLinks(str)) return true;
    if (BOLD_REGEX.test(str) || ITALIC_REGEX.test(str) || UNDERLINE_REGEX.test(str)) return true;
    return str.split("\n").some((line) => BULLET_LINE_REGEX.test(line) || NUMBERED_LINE_REGEX.test(line));
  }

  function formatInlineMarkdown(rawText) {
    let html = escapeHtml(rawText);
    html = html.replace(/\*\*([^\s*](?:[^*]*?[^\s*])?)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/(^|[^*])\*([^\s*](?:[^*]*?[^\s*])?)\*(?!\*)/g, "$1<em>$2</em>");
    html = html.replace(/(^|[^a-zA-Z0-9_])__([^\s_](?:[^_]*?[^\s_])?)__(?![a-zA-Z0-9_])/g, "$1<u>$2</u>");
    return html;
  }

  function renderInlineRichHtml(line, cursorMarkerId) {
    const parts = [];
    const tokenRegex =
      /\{\{\s*(?:(link)\s*:\s*([^|}]+?)\s*\|\s*([^}]+?)|(__qe_link__):([^|}]*)\|([^}]*))\s*\}\}|\[([^\]\n]+)\]\(([^)\s]+)\)|\{\{\s*cursor\s*\}\}/gi;
    let lastIndex = 0;
    let match;

    while ((match = tokenRegex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        parts.push(formatInlineMarkdown(line.slice(lastIndex, match.index)));
      }
      if (match[1] !== undefined || match[4] !== undefined) {
        const decoded = match[4]
          ? decodeLinkMatch(match, 4, 5, 6)
          : decodeLinkMatch(match, 4, 2, 3);
        const url = normalizeLinkUrl(decoded.rawUrl);
        const displayLabel = decoded.label || decoded.rawUrl || url || "";
        if (url) {
          parts.push(
            `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${formatInlineMarkdown(displayLabel)}</a>`
          );
        } else if (displayLabel) {
          parts.push(formatInlineMarkdown(displayLabel));
        }
      } else if (match[7] !== undefined) {
        const rawLabel = (match[7] || "").trim();
        const rawUrl = (match[8] || "").trim();
        const url = normalizeLinkUrl(rawUrl);
        const displayLabel = rawLabel || rawUrl || url || "";
        if (url) {
          parts.push(
            `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${formatInlineMarkdown(displayLabel)}</a>`
          );
        } else if (displayLabel) {
          parts.push(formatInlineMarkdown(displayLabel));
        }
      } else if (cursorMarkerId) {
        parts.push(`<span id="${cursorMarkerId}">\u200b</span>`);
      }
      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < line.length) {
      parts.push(formatInlineMarkdown(line.slice(lastIndex)));
    }

    return parts.join("");
  }

  function renderPlainWithLinks(str) {
    LINK_TOKEN_REGEX.lastIndex = 0;
    let out = str.replace(LINK_TOKEN_REGEX, (...args) => {
      if (args[7] !== undefined) {
        const label = (args[7] || "").trim();
        const urlRaw = (args[8] || "").trim();
        const url = normalizeLinkUrl(urlRaw);
        if (!url) return label;
        if (!label || label === url || label === urlRaw) return url;
        return `${label} (${url})`;
      }
      const isEncoded = Boolean(args[4]);
      const rawText = isEncoded ? args[5] : args[2];
      const rawUrl = isEncoded ? args[6] : args[3];
      let label = (rawText || "").trim();
      let urlRaw = (rawUrl || "").trim();
      if (isEncoded) {
        try {
          label = decodeURIComponent(label).trim();
          urlRaw = decodeURIComponent(urlRaw).trim();
        } catch (_err) {
          // keep raw values if decoding fails
        }
      }
      const url = normalizeLinkUrl(urlRaw);
      if (!url) return label;
      if (!label || label === url || label === urlRaw) return url;
      return `${label} (${url})`;
    });
    out = out.replace(/\*\*([^\s*](?:[^*]*?[^\s*])?)\*\*/g, "$1");
    out = out.replace(/(^|[^*])\*([^\s*](?:[^*]*?[^\s*])?)\*(?!\*)/g, "$1$2");
    out = out.replace(/(^|[^a-zA-Z0-9_])__([^\s_](?:[^_]*?[^\s_])?)__(?![a-zA-Z0-9_])/g, "$1$2");
    return out;
  }

  // Preview-only: drop {{cursor}} lines (and one adjacent blank line) so the
  // modal/palette preview doesn't render an empty gap where the caret will land.
  function stripCursorForPreview(str) {
    return String(str || "")
      .replace(/\n[ \t]*\{\{\s*cursor\s*\}\}[ \t]*\n(?=[ \t]*\n)/gi, "")
      .replace(/^[ \t]*\{\{\s*cursor\s*\}\}[ \t]*(?:\n|$)/gim, "")
      .replace(/\{\{\s*cursor\s*\}\}/gi, "");
  }

  function renderRichHtmlWithLinks(str, cursorMarkerId) {
    const lines = str.split("\n");
    const blocks = [];
    let listItems = null;
    let listTag = null;

    function flushList() {
      if (listItems && listTag) {
        blocks.push({ type: "list", html: `<${listTag}>${listItems.join("")}</${listTag}>` });
        listItems = null;
        listTag = null;
      }
    }

    lines.forEach((line) => {
      const bulletMatch = line.match(BULLET_LINE_REGEX);
      const numberedMatch = !bulletMatch ? line.match(NUMBERED_LINE_REGEX) : null;
      if (bulletMatch) {
        if (listTag !== "ul") {
          flushList();
          listTag = "ul";
          listItems = [];
        }
        listItems.push(`<li>${renderInlineRichHtml(bulletMatch[1], cursorMarkerId)}</li>`);
      } else if (numberedMatch) {
        if (listTag !== "ol") {
          flushList();
          listTag = "ol";
          listItems = [];
        }
        listItems.push(`<li>${renderInlineRichHtml(numberedMatch[1], cursorMarkerId)}</li>`);
      } else {
        flushList();
        blocks.push({ type: "text", html: renderInlineRichHtml(line, cursorMarkerId) });
      }
    });

    flushList();

    let out = "";
    for (let i = 0; i < blocks.length; i++) {
      if (i > 0 && blocks[i - 1].type === "text" && blocks[i].type === "text") {
        out += "<br>";
      }
      out += blocks[i].html;
    }
    return out;
  }

  function parseInteractiveOccurrences(template) {
    const occurrences = [];
    let indepCount = 0;
    let toggleCount = 0;
    let linkCount = 0;
    let choiceCount = 0;
    let dateCount = 0;
    let match;
    INTERACTIVE_REGEX.lastIndex = 0;

    while ((match = INTERACTIVE_REGEX.exec(template)) !== null) {
      const start = match.index;
      const end = INTERACTIVE_REGEX.lastIndex;

      if (match[1]) {
        const label = match[2].trim();
        const options = match[3]
          .split("|")
          .map((opt) => opt.trim())
          .filter(Boolean);
        if (options.length === 0) continue;
        occurrences.push({
          index: occurrences.length,
          start,
          end,
          key: `__choice_${choiceCount++}`,
          kind: "choice",
          label,
          options,
          defaultValue: options[0],
          synced: false
        });
        continue;
      }

      if (match[4]) {
        const defaultChecked = Boolean(match[5]);
        const label = match[6].trim();
        const blockText = match[7];
        occurrences.push({
          index: occurrences.length,
          start,
          end,
          key: `__toggle_${toggleCount++}`,
          kind: "toggle",
          label,
          blockText,
          defaultChecked,
          synced: false
        });
        continue;
      }

      if (match[14]) {
        const label = match[15] ? match[15].trim() : "Date";
        const defaultWhen = match[16] ? match[16].trim() : "today";
        const defaultDate = resolveWhen(new Date(), defaultWhen) || new Date();
        occurrences.push({
          index: occurrences.length,
          start,
          end,
          key: `__date_${dateCount++}`,
          kind: "datepick",
          label: label || "Date",
          defaultWhen,
          defaultValue: formatDate(defaultDate, "YYYY-MM-DD"),
          synced: false
        });
        continue;
      }

      if (match[12]) {
        const customLabel = match[13] ? match[13].trim() : "";
        occurrences.push({
          index: occurrences.length,
          start,
          end,
          key: `__link_${linkCount++}`,
          kind: "link",
          label: customLabel || "Hyperlink",
          defaultValue: { text: "", url: "" },
          synced: false
        });
        continue;
      }

      const isSynced = Boolean(match[8]);
      const rawKind = match[9].toLowerCase();
      const kind = rawKind === "note" || rawKind === "textarea" ? "textarea" : "prompt";
      const customLabel = match[10] ? match[10].trim() : "";
      const defaultValue = match[11] !== undefined ? match[11].trim() : "";
      const fallbackLabel =
        rawKind === "name" ? "Name" : kind === "textarea" ? "Multi-line Box" : "Field";
      const label = customLabel || fallbackLabel;
      const key = isSynced
        ? `__sync:${label.toLowerCase()}`
        : `__indep_${indepCount++}`;

      occurrences.push({
        index: occurrences.length,
        start,
        end,
        key,
        kind,
        label,
        defaultValue,
        synced: isSynced
      });
    }

    return occurrences;
  }

  function extractPromptFields(template) {
    return parseInteractiveOccurrences(template);
  }

  function applyPromptValues(template, valuesMap) {
    const occurrences = parseInteractiveOccurrences(template);
    if (occurrences.length === 0) return template;

    let out = "";
    let cursor = 0;
    occurrences.forEach((occ) => {
      out += template.slice(cursor, occ.start);
      cursor = occ.end;

      if (occ.kind === "choice") {
        const val =
          valuesMap && Object.prototype.hasOwnProperty.call(valuesMap, occ.key)
            ? valuesMap[occ.key]
            : occ.defaultValue;
        out += val || "";
        return;
      }

      if (occ.kind === "toggle") {
        const isChecked =
          valuesMap && Object.prototype.hasOwnProperty.call(valuesMap, occ.key)
            ? Boolean(valuesMap[occ.key])
            : Boolean(occ.defaultChecked);
        out += isChecked ? occ.blockText : "{{__qe_empty_toggle__}}";
        return;
      }

      if (occ.kind === "datepick") {
        const rawVal =
          valuesMap && typeof valuesMap[occ.key] === "string" && valuesMap[occ.key]
            ? valuesMap[occ.key]
            : occ.defaultValue;
        const picked = parseIsoLocalDate(rawVal);
        out += picked ? formatDate(picked, settings.dateFormat) : "";
        return;
      }

      if (occ.kind === "link") {
        const val = valuesMap && valuesMap[occ.key];
        const text = val && typeof val.text === "string" ? val.text.trim() : "";
        const rawUrl = val && typeof val.url === "string" ? val.url.trim() : "";
        const url = normalizeLinkUrl(rawUrl);
        if (url) {
          const display = text || rawUrl;
          out += `{{__qe_link__:${encodeURIComponent(display)}|${encodeURIComponent(url)}}}`;
        } else {
          out += text;
        }
        return;
      }

      const entered =
        valuesMap && Object.prototype.hasOwnProperty.call(valuesMap, occ.key)
          ? valuesMap[occ.key]
          : "";
      out += entered !== "" ? entered : occ.defaultValue;
    });

    out += template.slice(cursor);

    return out
      .replace(/^[ \t]*\{\{__qe_empty_toggle__\}\}[ \t]*\n/g, "")
      .replace(/\n[ \t]*\{\{__qe_empty_toggle__\}\}[ \t]*(?=\n|$)/g, "")
      .replace(/\{\{__qe_empty_toggle__\}\}/g, "");
  }

  function finalizeExpansion(template, valuesMap, now = new Date(), clipboardText = "") {
    const withPrompts = applyPromptValues(template, valuesMap || {});
    const withDynamic = resolveDynamicVariables(withPrompts, now, clipboardText);
    const containsRich = hasRichFormatting(withDynamic);

    const plainWithCursor = renderPlainWithLinks(withDynamic);
    const cursorToken = /\{\{\s*cursor\s*\}\}/i;
    const match = plainWithCursor.match(cursorToken);

    const cursorOffset = match ? match.index : null;
    const text = match ? plainWithCursor.replace(cursorToken, "") : plainWithCursor;

    return {
      text,
      rawWithLinks: withDynamic,
      containsLinks: containsRich,
      cursorOffset
    };
  }

  const BOUNDARY_BEFORE_REGEX = /[\s([{"'`><\n\r\t]/;
  const DELIMITER_CHAR_REGEX = /^[\s.,;:!?)]$/;

  function isSupportedInput(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.tagName === "TEXTAREA") return true;
    if (el.tagName === "INPUT") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      return SUPPORTED_INPUT_TYPES.has(type);
    }
    return false;
  }

  function getEditableTarget(eventTarget) {
    let el = eventTarget;
    if (!el || el.nodeType !== Node.ELEMENT_NODE) {
      el = document.activeElement;
    }
    while (el && el.shadowRoot && el.shadowRoot.activeElement) {
      el = el.shadowRoot.activeElement;
    }
    if (!el) return null;
    if (isSupportedInput(el)) return { kind: "input", element: el };
    if (el.isContentEditable) return { kind: "contenteditable", element: el };
    const ceAncestor = el.closest && el.closest("[contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only']");
    if (ceAncestor && ceAncestor.isContentEditable) {
      return { kind: "contenteditable", element: ceAncestor };
    }
    return null;
  }

  function findMatchingSnippet(textBeforeCursor) {
    if (!textBeforeCursor || snippets.length === 0) return null;

    let trailingDelimiter = "";
    let candidateText = textBeforeCursor;

    if (settings.triggerMode === "delimiter") {
      const lastChar = textBeforeCursor.slice(-1);
      if (!DELIMITER_CHAR_REGEX.test(lastChar)) return null;
      trailingDelimiter = lastChar;
      candidateText = textBeforeCursor.slice(0, -1);
    }

    const compareCandidate = settings.caseSensitive
      ? candidateText
      : candidateText.toLowerCase();

    for (const snippet of snippets) {
      const compareTrigger = settings.caseSensitive
        ? snippet.trigger
        : snippet.trigger.toLowerCase();

      if (!compareCandidate.endsWith(compareTrigger)) continue;

      const triggerStart = candidateText.length - snippet.trigger.length;
      if (triggerStart > 0) {
        const charBefore = candidateText[triggerStart - 1];
        if (!BOUNDARY_BEFORE_REGEX.test(charBefore)) {
          continue;
        }
      }

      return {
        snippet,
        triggerStart,
        replaceEnd: textBeforeCursor.length,
        trailingDelimiter
      };
    }

    return null;
  }

  function captureInputMatch(el) {
    if (typeof el.selectionStart !== "number" || typeof el.selectionEnd !== "number") {
      return null;
    }
    if (el.selectionStart !== el.selectionEnd) return null;

    const cursorPos = el.selectionStart;
    const textBefore = el.value.slice(0, cursorPos);
    const match = findMatchingSnippet(textBefore);
    if (!match) return null;

    return {
      kind: "input",
      element: el,
      snippet: match.snippet,
      start: match.triggerStart,
      end: match.replaceEnd,
      originalTrigger: el.value.slice(match.triggerStart, match.replaceEnd),
      trailingDelimiter: match.trailingDelimiter
    };
  }

  function captureContentEditableMatch(el) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return null;

    const range = selection.getRangeAt(0);
    let textNode = range.startContainer;
    let offset = range.startOffset;

    if (textNode.nodeType !== Node.TEXT_NODE) {
      if (offset > 0 && textNode.childNodes[offset - 1]?.nodeType === Node.TEXT_NODE) {
        textNode = textNode.childNodes[offset - 1];
        offset = textNode.textContent.length;
      } else {
        return null;
      }
    }

    if (!el.contains(textNode)) return null;

    const textBefore = textNode.textContent.slice(0, offset);
    const match = findMatchingSnippet(textBefore);
    if (!match) return null;

    const replaceRange = document.createRange();
    replaceRange.setStart(textNode, match.triggerStart);
    replaceRange.setEnd(textNode, match.replaceEnd);

    return {
      kind: "contenteditable",
      element: el,
      snippet: match.snippet,
      range: replaceRange,
      textNode,
      start: match.triggerStart,
      end: match.replaceEnd,
      originalTrigger: textNode.textContent.slice(match.triggerStart, match.replaceEnd),
      trailingDelimiter: match.trailingDelimiter
    };
  }

  function applyInputReplacement(context, finalText, cursorOffset) {
    const el = context.element;
    const textToInsert = finalText + context.trailingDelimiter;
    const targetCaret =
      cursorOffset !== null
        ? context.start + cursorOffset
        : context.start + textToInsert.length;

    isExpanding = true;
    try {
      el.focus({ preventScroll: false });
      el.setSelectionRange(context.start, context.end);

      const beforeVal = el.value;
      let insertedViaExec = false;
      try {
        insertedViaExec = document.execCommand("insertText", false, textToInsert);
      } catch (_err) {
        insertedViaExec = false;
      }

      if (!insertedViaExec || el.value === beforeVal) {
        const nextValue =
          beforeVal.slice(0, context.start) + textToInsert + beforeVal.slice(context.end);
        const proto =
          el.tagName === "TEXTAREA"
            ? window.HTMLTextAreaElement.prototype
            : window.HTMLInputElement.prototype;
        const valueSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (valueSetter) {
          valueSetter.call(el, nextValue);
        } else {
          el.value = nextValue;
        }
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            cancelable: false,
            inputType: "insertReplacementText",
            data: textToInsert
          })
        );
      }

      el.setSelectionRange(targetCaret, targetCaret);
      el.dispatchEvent(new Event("change", { bubbles: true }));

      lastExpansion = {
        kind: "input",
        element: el,
        timestamp: Date.now(),
        beforeValue: beforeVal,
        afterValue: el.value,
        afterCaret: targetCaret,
        originalCaret: context.end,
        originalTrigger: typeof context.originalTrigger === "string" ? context.originalTrigger : "",
        snippetLabel: context.snippet ? context.snippet.label : ""
      };
    } finally {
      isExpanding = false;
    }
  }

  function applyContentEditableReplacement(context, expanded) {
    const el = context.element;
    const textToInsert = expanded.text + context.trailingDelimiter;

    isExpanding = true;
    try {
      el.focus({ preventScroll: false });
      const selection = window.getSelection();
      if (!selection) return;

      const range = context.range.cloneRange();
      selection.removeAllRanges();
      selection.addRange(range);

      if (expanded.containsLinks) {
        const markerId =
          expanded.cursorOffset !== null
            ? "qe-cursor-" + Math.random().toString(36).slice(2, 9)
            : null;
        const htmlToInsert = renderRichHtmlWithLinks(
          expanded.rawWithLinks + context.trailingDelimiter,
          markerId
        );

        let insertedHtml = false;
        let fallbackNodes = null;
        try {
          insertedHtml = document.execCommand("insertHTML", false, htmlToInsert);
        } catch (_err) {
          insertedHtml = false;
        }

        if (!insertedHtml) {
          range.deleteContents();
          const temp = document.createElement("div");
          temp.innerHTML = htmlToInsert;
          const frag = document.createDocumentFragment();
          fallbackNodes = [];
          let lastNode = null;
          while (temp.firstChild) {
            lastNode = temp.firstChild;
            fallbackNodes.push(lastNode);
            frag.appendChild(lastNode);
          }
          range.insertNode(frag);
          if (lastNode) {
            const endRange = document.createRange();
            endRange.setStartAfter(lastNode);
            endRange.collapse(true);
            selection.removeAllRanges();
            selection.addRange(endRange);
          }
          el.dispatchEvent(
            new InputEvent("input", {
              bubbles: true,
              cancelable: false,
              inputType: "insertReplacementText"
            })
          );
        }

        if (markerId) {
          const marker = el.querySelector(`#${markerId}`);
          if (marker) {
            const caretRange = document.createRange();
            caretRange.setStartBefore(marker);
            caretRange.collapse(true);
            selection.removeAllRanges();
            selection.addRange(caretRange);
            marker.remove();
          }
        }

        lastExpansion = {
          kind: "contenteditable",
          element: el,
          timestamp: Date.now(),
          usedExecCommand: insertedHtml,
          fallbackNodes,
          originalTrigger: typeof context.originalTrigger === "string" ? context.originalTrigger : "",
          snippetLabel: context.snippet ? context.snippet.label : ""
        };
        return;
      }

      let inserted = false;
      let fallbackNodes = null;
      try {
        inserted = document.execCommand("insertText", false, textToInsert);
      } catch (_err) {
        inserted = false;
      }

      if (!inserted) {
        range.deleteContents();
        const lines = textToInsert.split("\n");
        const frag = document.createDocumentFragment();
        fallbackNodes = [];
        let lastNode = null;
        lines.forEach((line, idx) => {
          if (idx > 0) {
            const br = document.createElement("br");
            frag.appendChild(br);
            fallbackNodes.push(br);
          }
          const node = document.createTextNode(line);
          frag.appendChild(node);
          fallbackNodes.push(node);
          lastNode = node;
        });
        range.insertNode(frag);
        if (lastNode) {
          const endRange = document.createRange();
          endRange.setStart(lastNode, lastNode.textContent.length);
          endRange.collapse(true);
          selection.removeAllRanges();
          selection.addRange(endRange);
        }
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            cancelable: false,
            inputType: "insertReplacementText",
            data: textToInsert
          })
        );
      }

      // Position cursor at {{cursor}} offset when single-line or inside resulting text node
      if (expanded.cursorOffset !== null && !textToInsert.includes("\n")) {
        const currentSel = window.getSelection();
        if (currentSel && currentSel.rangeCount > 0) {
          const curRange = currentSel.getRangeAt(0);
          const container = curRange.startContainer;
          if (container.nodeType === Node.TEXT_NODE) {
            const deltaBack = textToInsert.length - expanded.cursorOffset;
            const desiredOffset = Math.max(0, curRange.startOffset - deltaBack);
            const caretRange = document.createRange();
            caretRange.setStart(container, desiredOffset);
            caretRange.collapse(true);
            currentSel.removeAllRanges();
            currentSel.addRange(caretRange);
          }
        }
      }

      lastExpansion = {
        kind: "contenteditable",
        element: el,
        timestamp: Date.now(),
        usedExecCommand: inserted,
        fallbackNodes,
        originalTrigger: typeof context.originalTrigger === "string" ? context.originalTrigger : "",
        snippetLabel: context.snippet ? context.snippet.label : ""
      };
    } finally {
      isExpanding = false;
    }
  }

  function openPromptModal(snippet, resolvedTemplate, fields, now, clipboardText = "") {
    return new Promise((resolve) => {
      modalOpen = true;

      const host = document.createElement("div");
      host.id = "quickexpand-modal-host";
      host.setAttribute("popover", "manual");
      host.style.cssText = [
        "all: initial",
        "position: fixed !important",
        "inset: 0 !important",
        "width: 100% !important",
        "height: 100% !important",
        "margin: 0 !important",
        "padding: 0 !important",
        "border: 0 !important",
        "background: transparent !important",
        "overflow: visible !important",
        "display: block !important",
        "z-index: 2147483647 !important",
        "pointer-events: auto !important"
      ].join(";");

      const shadow = host.attachShadow({ mode: "open" });

      const style = document.createElement("style");
      style.textContent = `
        :host {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
          color: #09090b;
        }
        * {
          box-sizing: border-box;
        }
        .qe-backdrop {
          position: fixed;
          inset: 0;
          z-index: 2147483647;
          background: rgba(0, 0, 0, 0.5);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          animation: qe-fade-in 120ms ease-out;
        }
        @keyframes qe-fade-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .qe-dialog {
          width: 100%;
          max-width: 600px;
          max-height: 86vh;
          display: flex;
          flex-direction: column;
          background: #ffffff;
          color: #09090b;
          border-radius: 8px;
          border: 1px solid #e4e4e7;
          box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1);
          overflow: hidden;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
        }
        .qe-header {
          padding: 15px 20px 13px;
          border-bottom: 1px solid #e4e4e7;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          background: #ffffff;
        }
        .qe-title-group {
          min-width: 0;
        }
        .qe-title {
          margin: 0;
          font-size: 15px;
          font-weight: 600;
          color: #09090b;
          line-height: 1.3;
        }
        .qe-subtitle {
          margin: 2px 0 0;
          font-size: 12px;
          color: #71717a;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .qe-badge {
          flex-shrink: 0;
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          font-size: 12px;
          font-weight: 600;
          color: #3f3f46;
          background: #f4f4f5;
          border: 1px solid #e4e4e7;
          padding: 3px 9px;
          border-radius: 6px;
        }
        .qe-body {
          flex: 1 1 auto;
          padding: 20px 22px;
          overflow-y: auto;
          background: #fafafa;
        }
        .qe-madlibs-card {
          background: #ffffff;
          border: 1px solid #e4e4e7;
          border-radius: 8px;
          padding: 18px 20px;
          font-size: 14.5px;
          line-height: 1.85;
          color: #27272a;
          word-break: break-word;
          box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.05);
        }
        .qe-madlibs-card a {
          color: #18181b;
          text-decoration: underline;
        }
        .qe-madlibs-card ul,
        .qe-madlibs-card ol {
          margin: 6px 0 6px 22px;
          padding: 0;
        }
        .qe-madlibs-card li {
          margin: 4px 0;
        }
        .qe-inline-slot {
          display: inline;
        }
        .qe-inline-wrap {
          display: inline-flex;
          align-items: center;
          position: relative;
          vertical-align: baseline;
          margin: 0 1px;
        }
        .qe-inline-input {
          appearance: none;
          font: 500 14px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
          color: #09090b;
          background: #f4f4f5;
          border: 1.5px solid #e4e4e7;
          border-radius: 6px;
          padding: 2px 8px;
          min-width: 74px;
          max-width: 100%;
          outline: none;
          transition: border-color 120ms, background 120ms, box-shadow 120ms;
        }
        .qe-madlibs-card strong .qe-inline-input,
        .qe-madlibs-card strong .qe-inline-select,
        .qe-madlibs-card strong .qe-inline-link-input {
          font-weight: 700;
        }
        .qe-inline-input::placeholder {
          color: #71717a;
          opacity: 0.72;
          font-weight: 500;
        }
        .qe-inline-input:hover {
          border-color: #a1a1aa;
          background: #f4f4f5;
        }
        .qe-inline-input:focus {
          background: #ffffff;
          border-color: #a1a1aa;
          box-shadow: 0 0 0 3px rgba(161, 161, 170, 0.5);
        }
        .qe-inline-input.is-filled {
          background: #fafafa;
          border-color: #d4d4d8;
        }
        .qe-inline-input.is-filled:focus {
          background: #ffffff;
          border-color: #a1a1aa;
        }
        .qe-inline-input.is-synced {
          border-style: dashed;
          border-color: #a1a1aa;
          padding-right: 20px;
        }
        .qe-inline-input.is-synced:focus {
          border-style: solid;
          border-color: #a1a1aa;
        }
        .qe-sync-dot {
          position: absolute;
          right: 6px;
          top: 50%;
          transform: translateY(-50%);
          font-size: 10px;
          color: #71717a;
          pointer-events: none;
          user-select: none;
          line-height: 1;
        }
        .qe-inline-textarea {
          display: block;
          width: 100%;
          margin: 6px 0;
          min-height: 70px;
          resize: vertical;
          font: 400 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
          color: #09090b;
          background: #f4f4f5;
          border: 1.5px solid #e4e4e7;
          border-radius: 6px;
          padding: 8px 11px;
          outline: none;
          transition: border-color 120ms, background 120ms, box-shadow 120ms;
        }
        .qe-inline-textarea::placeholder {
          color: #71717a;
          opacity: 0.72;
        }
        .qe-inline-textarea.is-filled {
          background: #fafafa;
          border-color: #d4d4d8;
        }
        .qe-inline-textarea:focus {
          background: #ffffff;
          border-color: #a1a1aa;
          box-shadow: 0 0 0 3px rgba(161, 161, 170, 0.5);
        }
        .qe-inline-date {
          width: auto;
          min-width: 150px;
          padding-right: 8px;
          cursor: pointer;
        }
        .qe-inline-select {
          font: 500 13.5px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
          color: #18181b;
          background: #f4f4f5;
          border: 1.5px solid #e4e4e7;
          border-radius: 6px;
          padding: 2px 24px 2px 8px;
          margin: 0 1px;
          outline: none;
          cursor: pointer;
          transition: border-color 120ms, box-shadow 120ms, background 120ms;
        }
        .qe-inline-select:hover {
          background: #f4f4f5;
          border-color: #a1a1aa;
        }
        .qe-inline-select:focus {
          background: #ffffff;
          border-color: #a1a1aa;
          box-shadow: 0 0 0 3px rgba(161, 161, 170, 0.5);
        }
        .qe-inline-toggle {
          display: inline-flex;
          align-items: baseline;
          gap: 7px;
          padding: 3px 9px;
          margin: 2px 0;
          border-radius: 6px;
          border: 1px solid #d4d4d8;
          background: #fafafa;
          cursor: pointer;
          user-select: none;
          transition: border-color 120ms, background 120ms, opacity 120ms;
          vertical-align: baseline;
          max-width: 100%;
        }
        .qe-inline-toggle:hover {
          border-color: #a1a1aa;
        }
        .qe-inline-toggle.is-checked {
          background: #f4f4f5;
          border-color: #e4e4e7;
        }
        .qe-inline-toggle input[type="checkbox"] {
          margin: 0;
          width: 14px;
          height: 14px;
          accent-color: #18181b;
          cursor: pointer;
          flex-shrink: 0;
          align-self: center;
        }
        .qe-inline-toggle-label {
          font-size: 11px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.03em;
          color: #3f3f46;
          flex-shrink: 0;
        }
        .qe-inline-toggle-text {
          font-size: 13.5px;
          color: #27272a;
        }
        .qe-inline-toggle:not(.is-checked) .qe-inline-toggle-text {
          color: #a1a1aa;
          text-decoration: line-through;
        }
        .qe-inline-link-pill {
          display: inline-flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 5px;
          padding: 3px 7px;
          margin: 0 2px;
          border-radius: 6px;
          background: #fafafa;
          border: 1.5px solid #e4e4e7;
          vertical-align: baseline;
        }
        .qe-inline-link-icon {
          font-size: 12px;
          color: #0284c7;
          user-select: none;
        }
        .qe-inline-link-input {
          font: 500 13px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
          color: #09090b;
          background: #ffffff;
          border: 1px solid #d4d4d8;
          border-radius: 4px;
          padding: 2px 6px;
          min-width: 88px;
          outline: none;
        }
        .qe-inline-link-input:focus {
          border-color: #0284c7;
          box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.16);
        }
        .qe-sizer {
          position: absolute;
          visibility: hidden;
          white-space: pre;
          font: 500 14px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
          padding: 2px 10px;
          pointer-events: none;
        }
        .qe-legend {
          margin-top: 10px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          font-size: 11.5px;
          color: #71717a;
        }
        .qe-footer {
          padding: 12px 20px;
          border-top: 1px solid #e4e4e7;
          background: #ffffff;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }
        .qe-hint {
          font-size: 11.5px;
          color: #71717a;
        }
        .qe-kbd {
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          font-size: 10.5px;
          background: #f4f4f5;
          border: 1px solid #d4d4d8;
          border-radius: 4px;
          padding: 1px 5px;
          color: #3f3f46;
        }
        .qe-actions {
          display: flex;
          gap: 8px;
        }
        .qe-btn {
          appearance: none;
          border: none;
          border-radius: 6px;
          padding: 8px 15px;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          font-family: inherit;
          transition: background 120ms, transform 80ms;
        }
        .qe-btn-cancel {
          background: #ffffff;
          color: #3f3f46;
          border: 1px solid #d4d4d8;
        }
        .qe-btn-cancel:hover {
          background: #f4f4f5;
        }
        .qe-btn-submit {
          background: #18181b;
          color: #fafafa;
        }
        .qe-btn-submit:hover {
          background: #27272a;
        }
      `;

      const backdrop = document.createElement("div");
      backdrop.className = "qe-backdrop";

      const dialog = document.createElement("form");
      dialog.className = "qe-dialog";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.setAttribute("aria-label", snippet.label || "Fill snippet variables");

      const header = document.createElement("div");
      header.className = "qe-header";

      const titleGroup = document.createElement("div");
      titleGroup.className = "qe-title-group";
      const title = document.createElement("h2");
      title.className = "qe-title";
      title.textContent = snippet.label || "Expand Snippet";
      const subtitle = document.createElement("p");
      subtitle.className = "qe-subtitle";
      subtitle.textContent =
        (snippet.description && snippet.description.trim()) ||
        "Fill in the blanks directly below, then press Enter to insert.";
      titleGroup.append(title, subtitle);

      const badge = document.createElement("span");
      badge.className = "qe-badge";
      badge.textContent = snippet.trigger;

      header.append(titleGroup, badge);

      const body = document.createElement("div");
      body.className = "qe-body";

      const sizer = document.createElement("span");
      sizer.className = "qe-sizer";

      const madlibsCard = document.createElement("div");
      madlibsCard.className = "qe-madlibs-card";

      // Replace each interactive occurrence with a unique safe sentinel before rich HTML rendering
      let tokenized = "";
      let cursor = 0;
      fields.forEach((occ, i) => {
        tokenized += resolvedTemplate.slice(cursor, occ.start);
        tokenized += `\uE000QESLOT${i}\uE001`;
        cursor = occ.end;
      });
      tokenized += resolvedTemplate.slice(cursor);

      const withDynamic = stripCursorForPreview(resolveDynamicVariables(tokenized, now, clipboardText));
      const renderedHtml = renderRichHtmlWithLinks(withDynamic, null).replace(
        /\uE000QESLOT(\d+)\uE001/g,
        '<span class="qe-inline-slot" data-qe-slot="$1"></span>'
      );
      madlibsCard.innerHTML = renderedHtml;

      const valuesMap = {};
      const inputElements = [];
      const syncedControlsMap = new Map();

      function resizeInlineInput(inputEl, extraPx = 12) {
        const text = inputEl.value || inputEl.placeholder || "";
        sizer.textContent = text;
        const measured = Math.ceil(sizer.getBoundingClientRect().width) + extraPx;
        inputEl.style.width = `${Math.max(76, Math.min(measured, 460))}px`;
      }

      fields.forEach((field, index) => {
        const slot = madlibsCard.querySelector(`.qe-inline-slot[data-qe-slot="${index}"]`);
        if (!slot) return;

        if (field.kind === "choice") {
          valuesMap[field.key] = field.defaultValue;
          const select = document.createElement("select");
          select.className = "qe-inline-select";
          select.title = field.label;
          field.options.forEach((optText) => {
            const opt = document.createElement("option");
            opt.value = optText;
            opt.textContent = optText;
            select.appendChild(opt);
          });
          select.value = field.defaultValue;
          select.addEventListener("change", () => {
            valuesMap[field.key] = select.value;
          });
          select.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          });
          slot.replaceWith(select);
          inputElements.push(select);
          return;
        }

        if (field.kind === "toggle") {
          valuesMap[field.key] = Boolean(field.defaultChecked);

          const toggleWrap = document.createElement("label");
          toggleWrap.className = "qe-inline-toggle" + (field.defaultChecked ? " is-checked" : "");
          toggleWrap.title = `Toggle "${field.label}"`;

          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.checked = Boolean(field.defaultChecked);
          checkbox.addEventListener("change", () => {
            valuesMap[field.key] = checkbox.checked;
            toggleWrap.classList.toggle("is-checked", checkbox.checked);
          });
          checkbox.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          });

          const lblSpan = document.createElement("span");
          lblSpan.className = "qe-inline-toggle-label";
          lblSpan.textContent = field.label;

          const textSpan = document.createElement("span");
          textSpan.className = "qe-inline-toggle-text";
          textSpan.textContent = resolveDynamicVariables(field.blockText, now, clipboardText)
            .replace(/\s+/g, " ")
            .trim();

          toggleWrap.append(checkbox, lblSpan, textSpan);
          slot.replaceWith(toggleWrap);
          inputElements.push(checkbox);
          return;
        }

        if (field.kind === "datepick") {
          valuesMap[field.key] = field.defaultValue;
          const dateInput = document.createElement("input");
          dateInput.type = "date";
          dateInput.className = "qe-inline-input qe-inline-date is-filled";
          dateInput.value = field.defaultValue;
          dateInput.title = field.label;
          dateInput.setAttribute("aria-label", field.label);
          const onDateChange = () => {
            valuesMap[field.key] = dateInput.value;
            dateInput.classList.toggle("is-filled", Boolean(dateInput.value));
          };
          dateInput.addEventListener("input", onDateChange);
          dateInput.addEventListener("change", onDateChange);
          dateInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          });
          slot.replaceWith(dateInput);
          inputElements.push(dateInput);
          return;
        }

        if (field.kind === "link") {
          valuesMap[field.key] = { text: "", url: "" };

          const pill = document.createElement("span");
          pill.className = "qe-inline-link-pill";

          const icon = document.createElement("span");
          icon.className = "qe-inline-link-icon";
          icon.textContent = "🔗";

          const textInput = document.createElement("input");
          textInput.type = "text";
          textInput.className = "qe-inline-link-input";
          textInput.placeholder = field.label || "Link text";
          textInput.addEventListener("input", () => {
            valuesMap[field.key].text = textInput.value;
            resizeInlineInput(textInput, 14);
          });
          textInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          });

          const urlInput = document.createElement("input");
          urlInput.type = "text";
          urlInput.className = "qe-inline-link-input";
          urlInput.placeholder = "https://...";
          urlInput.addEventListener("input", () => {
            valuesMap[field.key].url = urlInput.value;
            resizeInlineInput(urlInput, 14);
          });
          urlInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          });

          pill.append(icon, textInput, urlInput);
          slot.replaceWith(pill);
          inputElements.push(textInput);
          requestAnimationFrame(() => {
            resizeInlineInput(textInput, 14);
            resizeInlineInput(urlInput, 14);
          });
          return;
        }

        if (!Object.prototype.hasOwnProperty.call(valuesMap, field.key)) {
          valuesMap[field.key] = "";
        }

        if (field.kind === "textarea") {
          const textarea = document.createElement("textarea");
          textarea.className = "qe-inline-textarea";
          textarea.value = valuesMap[field.key] || "";
          textarea.placeholder = field.defaultValue
            ? `${field.label} (default: ${field.defaultValue})`
            : field.label;

          const syncTextarea = (val) => {
            textarea.value = val;
            textarea.classList.toggle("is-filled", val.length > 0);
            textarea.style.height = "auto";
            textarea.style.height = `${Math.max(70, textarea.scrollHeight)}px`;
          };

          if (field.synced) {
            if (!syncedControlsMap.has(field.key)) syncedControlsMap.set(field.key, []);
            syncedControlsMap.get(field.key).push(syncTextarea);
          }

          textarea.addEventListener("input", () => {
            valuesMap[field.key] = textarea.value;
            textarea.classList.toggle("is-filled", textarea.value.length > 0);
            textarea.style.height = "auto";
            textarea.style.height = `${Math.max(70, textarea.scrollHeight)}px`;
            if (field.synced) {
              (syncedControlsMap.get(field.key) || []).forEach((fn) => {
                if (fn !== syncTextarea) fn(textarea.value);
              });
            }
          });

          textarea.addEventListener("keydown", (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          });

          slot.replaceWith(textarea);
          inputElements.push(textarea);
          return;
        }

        // Default: single-line inline blank
        const wrap = document.createElement("span");
        wrap.className = "qe-inline-wrap";

        const input = document.createElement("input");
        input.type = "text";
        input.className = "qe-inline-input" + (field.synced ? " is-synced" : "");
        input.value = valuesMap[field.key] || "";
        input.placeholder = field.defaultValue
          ? `${field.label} (${field.defaultValue})`
          : field.label;
        input.title = field.synced
          ? `${field.label} — synced field (updates all matching blanks)`
          : field.label;

        const extraPx = field.synced ? 26 : 12;

        const syncInput = (val) => {
          input.value = val;
          input.classList.toggle("is-filled", val.length > 0);
          resizeInlineInput(input, extraPx);
        };

        if (field.synced) {
          if (!syncedControlsMap.has(field.key)) syncedControlsMap.set(field.key, []);
          syncedControlsMap.get(field.key).push(syncInput);
        }

        input.addEventListener("input", () => {
          valuesMap[field.key] = input.value;
          input.classList.toggle("is-filled", input.value.length > 0);
          resizeInlineInput(input, extraPx);
          if (field.synced) {
            (syncedControlsMap.get(field.key) || []).forEach((fn) => {
              if (fn !== syncInput) fn(input.value);
            });
          }
        });

        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        });

        wrap.appendChild(input);
        if (field.synced) {
          const dot = document.createElement("span");
          dot.className = "qe-sync-dot";
          dot.textContent = "⇄";
          wrap.appendChild(dot);
        }

        slot.replaceWith(wrap);
        inputElements.push(input);
        requestAnimationFrame(() => resizeInlineInput(input, extraPx));
      });

      body.appendChild(madlibsCard);

      const hasSynced = fields.some((f) => f.synced);
      const hasDefault = fields.some((f) => f.defaultValue && (f.kind === "prompt" || f.kind === "textarea"));
      if (hasSynced || hasDefault) {
        const legend = document.createElement("div");
        legend.className = "qe-legend";
        const parts = [];
        if (hasSynced) parts.push("⇄ Dashed fields stay in sync");
        if (hasDefault) parts.push("Leave blank to use default in parentheses");
        legend.textContent = parts.join(" · ");
        body.appendChild(legend);
      }

      const footer = document.createElement("div");
      footer.className = "qe-footer";

      const hint = document.createElement("span");
      hint.className = "qe-hint";
      hint.innerHTML = fields.some((f) => f.kind === "textarea")
        ? '<span class="qe-kbd">Tab</span> next · <span class="qe-kbd">Ctrl+Enter</span> insert · <span class="qe-kbd">Esc</span> cancel'
        : '<span class="qe-kbd">Tab</span> next · <span class="qe-kbd">Enter</span> insert · <span class="qe-kbd">Esc</span> cancel';

      const actions = document.createElement("div");
      actions.className = "qe-actions";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "qe-btn qe-btn-cancel";
      cancelBtn.textContent = "Cancel";

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "qe-btn qe-btn-submit";
      submitBtn.textContent = "Insert";

      actions.append(cancelBtn, submitBtn);
      footer.append(hint, actions);

      dialog.append(header, body, footer);
      backdrop.appendChild(dialog);
      shadow.append(style, sizer, backdrop);
      document.documentElement.appendChild(host);
      try {
        if (typeof host.showPopover === "function") {
          host.showPopover();
        }
      } catch (_err) {
        // Fallback to fixed z-index overlay if popover API is unavailable
      }

      function cleanup() {
        document.removeEventListener("keydown", onGlobalKeyDown, true);
        try {
          if (typeof host.hidePopover === "function") {
            host.hidePopover();
          }
        } catch (_err) {
          // Ignore if popover was not open
        }
        host.remove();
        modalOpen = false;
      }

      function cancel() {
        cleanup();
        resolve(null);
      }

      function submit() {
        cleanup();
        resolve({ ...valuesMap });
      }

      function onGlobalKeyDown(e) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        }
      }

      document.addEventListener("keydown", onGlobalKeyDown, true);
      backdrop.addEventListener("mousedown", (e) => {
        if (e.target === backdrop) cancel();
      });
      cancelBtn.addEventListener("click", cancel);
      dialog.addEventListener("submit", (e) => {
        e.preventDefault();
        submit();
      });

      requestAnimationFrame(() => {
        if (inputElements[0]) {
          inputElements[0].focus();
          if (typeof inputElements[0].select === "function") {
            inputElements[0].select();
          }
        }
      });
    });
  }

  let toastHost = null;
  let toastTimer = null;

  function showPageToast(message) {
    if (!message) return;
    if (toastHost && toastHost.isConnected) {
      try {
        if (typeof toastHost.hidePopover === "function") toastHost.hidePopover();
      } catch (_err) {
        // ignore
      }
      toastHost.remove();
    }
    clearTimeout(toastTimer);

    const host = document.createElement("div");
    host.id = "quickexpand-toast-host";
    host.setAttribute("popover", "manual");
    host.style.cssText = [
      "all: initial",
      "position: fixed !important",
      "bottom: 20px !important",
      "right: 20px !important",
      "left: auto !important",
      "top: auto !important",
      "margin: 0 !important",
      "padding: 0 !important",
      "border: 0 !important",
      "background: transparent !important",
      "overflow: visible !important",
      "pointer-events: none !important",
      "z-index: 2147483647 !important"
    ].join(";");

    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      .qe-toast {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
        font-size: 12.5px;
        font-weight: 500;
        color: #ffffff;
        background: #09090b;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 6px;
        padding: 9px 14px;
        box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1);
        display: inline-flex;
        align-items: center;
        gap: 8px;
        animation: qeToastIn 140ms ease-out;
      }
      .qe-toast-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #a1a1aa;
        flex-shrink: 0;
      }
      @keyframes qeToastIn {
        from { opacity: 0; transform: translateY(6px); }
        to { opacity: 1; transform: translateY(0); }
      }
    `;
    const pill = document.createElement("div");
    pill.className = "qe-toast";
    const dot = document.createElement("span");
    dot.className = "qe-toast-dot";
    const text = document.createElement("span");
    text.textContent = message;
    pill.append(dot, text);

    shadow.append(style, pill);
    document.documentElement.appendChild(host);
    try {
      if (typeof host.showPopover === "function") host.showPopover();
    } catch (_err) {
      // Fallback to fixed positioning
    }
    toastHost = host;
    toastTimer = setTimeout(() => {
      if (toastHost === host && host.isConnected) {
        try {
          if (typeof host.hidePopover === "function") host.hidePopover();
        } catch (_err) {
          // ignore
        }
        host.remove();
        toastHost = null;
      }
    }, 2300);
  }

  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_err) {
      // Fallback below
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (_err) {
      return false;
    }
  }

  function tryUndoLastExpansion(event) {
    if (settings.undoOnBackspace === false || !lastExpansion) return false;
    if (Date.now() - lastExpansion.timestamp > UNDO_WINDOW_MS) {
      lastExpansion = null;
      return false;
    }

    const record = lastExpansion;
    if (!record.element || !record.element.isConnected) {
      lastExpansion = null;
      return false;
    }

    const activeTarget = getEditableTarget(event.target);
    if (!activeTarget || activeTarget.element !== record.element) {
      lastExpansion = null;
      return false;
    }

    if (record.kind === "input") {
      const el = record.element;
      if (
        el.value !== record.afterValue ||
        el.selectionStart !== record.afterCaret ||
        el.selectionEnd !== record.afterCaret
      ) {
        lastExpansion = null;
        return false;
      }

      event.preventDefault();
      event.stopPropagation();

      isExpanding = true;
      try {
        el.focus({ preventScroll: false });
        const proto =
          el.tagName === "TEXTAREA"
            ? window.HTMLTextAreaElement.prototype
            : window.HTMLInputElement.prototype;
        const valueSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (valueSetter) {
          valueSetter.call(el, record.beforeValue);
        } else {
          el.value = record.beforeValue;
        }
        el.setSelectionRange(record.originalCaret, record.originalCaret);
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            cancelable: false,
            inputType: "historyUndo"
          })
        );
        el.dispatchEvent(new Event("change", { bubbles: true }));
      } finally {
        isExpanding = false;
      }

      lastExpansion = null;
      showPageToast(
        record.originalTrigger
          ? `Undid expansion — restored ${record.originalTrigger}`
          : "Undid snippet insertion"
      );
      return true;
    }

    if (record.kind === "contenteditable") {
      event.preventDefault();
      event.stopPropagation();

      const el = record.element;
      isExpanding = true;
      let undone = false;
      try {
        el.focus({ preventScroll: false });
        if (record.usedExecCommand) {
          try {
            undone = document.execCommand("undo");
          } catch (_err) {
            undone = false;
          }
        }
        if (!undone && Array.isArray(record.fallbackNodes) && record.fallbackNodes.length > 0) {
          const connectedNodes = record.fallbackNodes.filter((n) => n && n.isConnected && el.contains(n));
          if (connectedNodes.length > 0) {
            const firstNode = connectedNodes[0];
            const parent = firstNode.parentNode;
            if (parent) {
              const triggerNode = record.originalTrigger
                ? document.createTextNode(record.originalTrigger)
                : null;
              if (triggerNode) {
                parent.insertBefore(triggerNode, firstNode);
              }
              connectedNodes.forEach((n) => {
                if (n.parentNode) n.parentNode.removeChild(n);
              });
              const sel = window.getSelection();
              if (sel && triggerNode) {
                const r = document.createRange();
                r.setStart(triggerNode, triggerNode.textContent.length);
                r.collapse(true);
                sel.removeAllRanges();
                sel.addRange(r);
              }
              el.dispatchEvent(
                new InputEvent("input", {
                  bubbles: true,
                  cancelable: false,
                  inputType: "historyUndo"
                })
              );
              undone = true;
            }
          }
        }
      } finally {
        isExpanding = false;
      }

      lastExpansion = null;
      if (undone) {
        showPageToast(
          record.originalTrigger
            ? `Undid expansion — restored ${record.originalTrigger}`
            : "Undid snippet insertion"
        );
      }
      return undone;
    }

    lastExpansion = null;
    return false;
  }

  function captureCurrentEditableContext() {
    const target = getEditableTarget(document.activeElement);
    if (!target) return null;

    if (target.kind === "input") {
      const el = target.element;
      const start = typeof el.selectionStart === "number" ? el.selectionStart : el.value.length;
      const end = typeof el.selectionEnd === "number" ? el.selectionEnd : el.value.length;
      return {
        kind: "input",
        element: el,
        start,
        end,
        originalTrigger: el.value.slice(start, end),
        trailingDelimiter: ""
      };
    }

    const el = target.element;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).startContainer)) {
      const range = sel.getRangeAt(0).cloneRange();
      return {
        kind: "contenteditable",
        element: el,
        range,
        originalTrigger: sel.toString(),
        trailingDelimiter: ""
      };
    }

    const endRange = document.createRange();
    endRange.selectNodeContents(el);
    endRange.collapse(false);
    return {
      kind: "contenteditable",
      element: el,
      range: endRange,
      originalTrigger: "",
      trailingDelimiter: ""
    };
  }

  function scoreSnippetMatch(snippet, query) {
    if (!query) return 100;
    const q = query.toLowerCase();
    const trigger = (snippet.trigger || "").toLowerCase();
    const label = (snippet.label || "").toLowerCase();
    const description = (snippet.description || "").toLowerCase();
    const folder = (snippet.folder || "").toLowerCase();
    const body = (snippet.body || "").toLowerCase();

    if (trigger === q || label === q) return 1000;
    if (trigger.startsWith(q)) return 800;
    if (label.startsWith(q)) return 700;
    if (trigger.includes(q)) return 550;
    if (label.includes(q)) return 450;
    if (description.includes(q)) return 360;
    if (folder.includes(q)) return 300;
    if (body.includes(q)) return 150;

    // Subsequence fuzzy match across trigger + label
    const hay = `${trigger} ${label}`;
    let hi = 0;
    for (let qi = 0; qi < q.length; qi += 1) {
      const found = hay.indexOf(q[qi], hi);
      if (found === -1) return 0;
      hi = found + 1;
    }
    return 80;
  }

  const PALETTE_SVG = (paths, size = 12, width = 2.2) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const PALETTE_ICONS = {
    text: PALETTE_SVG('<path d="M4 7V5h16v2M9 19h6M12 5v14"/>'),
    choice: PALETTE_SVG('<path d="m6 9 6 6 6-6"/>'),
    lines: PALETTE_SVG('<path d="M4 6h16M4 12h16M4 18h10"/>'),
    toggle: PALETTE_SVG('<rect x="4" y="4" width="16" height="16" rx="3"/>'),
    calendar: PALETTE_SVG('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
    link: PALETTE_SVG('<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>'),
    search: PALETTE_SVG('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', 18, 2)
  };

  function countPaletteFields(snippet) {
    try {
      const resolved = resolveNestedSnippets(snippet.body || "", snippet.trigger);
      return extractPromptFields(resolved).length;
    } catch (_err) {
      return 0;
    }
  }

  function openOptionsFromPage(hash) {
    try {
      chrome.runtime.sendMessage({ type: "OPEN_OPTIONS", hash: hash || "" }).catch(() => {});
    } catch (_err) {
      // Extension context invalidated (extension reloaded); the page needs a refresh.
      showPageToast("QuickExpand was updated. Refresh this page to use it.");
    }
  }

  function renderPalettePreviewHtml(snippet) {
    const resolved = resolveNestedSnippets(snippet.body || "", snippet.trigger);
    const occurrences = parseInteractiveOccurrences(resolved);
    let tokenized = "";
    let cursor = 0;
    const pillHtmls = [];

    occurrences.forEach((occ, i) => {
      tokenized += resolved.slice(cursor, occ.start);
      tokenized += `\uE000QEPV${i}\uE001`;
      cursor = occ.end;

      let iconKey = "text";
      let pillClass = "qe-pv-pill";
      if (occ.kind === "choice") iconKey = "choice";
      else if (occ.kind === "toggle") iconKey = "toggle";
      else if (occ.kind === "datepick") iconKey = "calendar";
      else if (occ.kind === "link") iconKey = "link";
      else if (occ.kind === "textarea") iconKey = "lines";
      if (occ.synced) pillClass += " qe-pv-pill-sync";
      pillHtmls.push(
        `<span class="${pillClass}">${PALETTE_ICONS[iconKey] || ""}${escapeHtml(occ.label || "")}</span>`
      );
    });
    tokenized += resolved.slice(cursor);

    const withDynamic = stripCursorForPreview(resolveDynamicVariables(tokenized, new Date(), "[Clipboard]"));
    return renderRichHtmlWithLinks(withDynamic, null).replace(
      /\uE000QEPV(\d+)\uE001/g,
      (_m, idxStr) => pillHtmls[Number(idxStr)] || ""
    );
  }

  let activePaletteClose = null;
  let paletteOpenedAt = 0;

  function openCommandPalette(capturedContext) {
    return new Promise((resolve) => {
      paletteOpen = true;
      paletteOpenedAt = Date.now();

      const host = document.createElement("div");
      host.id = "quickexpand-palette-host";
      host.setAttribute("popover", "manual");
      host.style.cssText = [
        "all: initial",
        "position: fixed !important",
        "inset: 0 !important",
        "width: 100% !important",
        "height: 100% !important",
        "margin: 0 !important",
        "padding: 0 !important",
        "border: 0 !important",
        "background: transparent !important",
        "overflow: visible !important",
        "display: block !important",
        "z-index: 2147483647 !important",
        "isolation: isolate !important"
      ].join(";");

      const shadow = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = `
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif; }
        .qe-backdrop {
          position: fixed;
          inset: 0;
          background: rgba(9, 9, 11, 0.45);
          display: flex;
          align-items: flex-start;
          justify-content: center;
          padding: 12vh 16px 24px;
          animation: qeFadeIn 110ms ease-out;
        }
        @keyframes qeFadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .qe-palette {
          width: min(880px, 100%);
          height: min(560px, 80vh);
          background: #ffffff;
          color: #09090b;
          border: 1px solid #e4e4e7;
          border-radius: 8px;
          box-shadow: 0 16px 48px -12px rgba(9, 9, 11, 0.25);
          overflow: hidden;
          display: flex;
          flex-direction: column;
          -webkit-font-smoothing: antialiased;
        }
        .qe-search-bar {
          display: flex;
          align-items: center;
          gap: 12px;
          height: 60px;
          padding: 0 20px;
          border-bottom: 1px solid #e4e4e7;
          flex-shrink: 0;
        }
        .qe-search-icon {
          display: flex;
          color: #71717a;
          flex-shrink: 0;
        }
        .qe-search-input {
          flex: 1;
          min-width: 0;
          border: 0;
          outline: 0;
          padding: 0;
          margin: 0;
          font-size: 15px;
          color: #09090b;
          background: transparent;
        }
        .qe-search-input::placeholder {
          color: #a1a1aa;
        }
        .qe-mode-note {
          font-size: 12px;
          color: #71717a;
          white-space: nowrap;
        }
        .qe-kbd {
          display: inline-block;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 11px;
          font-weight: 500;
          line-height: 16px;
          color: #71717a;
          background: #ffffff;
          border: 1px solid #e4e4e7;
          border-bottom-width: 2px;
          border-radius: 4px;
          padding: 1px 6px;
        }
        .qe-split {
          flex: 1;
          display: grid;
          grid-template-columns: 340px minmax(0, 1fr);
          min-height: 0;
        }
        .qe-split.is-empty {
          grid-template-columns: 1fr;
        }
        .qe-split.is-empty .qe-preview-pane {
          display: none !important;
        }
        .qe-split.is-empty .qe-results {
          border-right: 0;
          display: flex;
        }
        @media (max-width: 720px) {
          .qe-split {
            grid-template-columns: 1fr;
          }
          .qe-results {
            border-right: 0 !important;
          }
          .qe-preview-pane {
            display: none !important;
          }
        }
        .qe-results {
          overflow-y: auto;
          padding: 12px;
          border-right: 1px solid #e4e4e7;
          background: #ffffff;
        }
        .qe-group + .qe-group {
          margin-top: 12px;
        }
        .qe-group-h {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 8px 12px 6px;
          font-size: 11px;
          font-weight: 600;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          color: #71717a;
        }
        .qe-group-count {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 11px;
          font-weight: 500;
          letter-spacing: 0;
          color: #a1a1aa;
        }
        .qe-row {
          width: 100%;
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          gap: 2px 12px;
          margin: 0;
          padding: 10px 12px;
          text-align: left;
          font: inherit;
          color: inherit;
          background: transparent;
          border: 0;
          border-radius: 6px;
          cursor: pointer;
        }
        .qe-row:hover {
          background: #fafafa;
        }
        .qe-row.active {
          background: #f4f4f5;
        }
        .qe-row-label {
          grid-column: 1;
          font-size: 14px;
          font-weight: 500;
          color: #09090b;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .qe-row-preview {
          grid-column: 1;
          font-size: 13px;
          color: #71717a;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .qe-row-trigger {
          grid-column: 2;
          grid-row: 1 / 3;
          align-self: center;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 12px;
          font-weight: 500;
          color: #3f3f46;
          background: #ffffff;
          border: 1px solid #e4e4e7;
          border-radius: 4px;
          padding: 1px 7px;
          white-space: nowrap;
        }
        .qe-preview-pane {
          display: flex;
          flex-direction: column;
          min-height: 0;
          background: #fafafa;
        }
        .qe-pv-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 20px 24px 0;
        }
        .qe-pv-meta {
          display: flex;
          align-items: center;
          gap: 8px;
          min-width: 0;
          font-size: 12px;
          color: #71717a;
          white-space: nowrap;
          overflow: hidden;
        }
        .qe-pv-trig {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        }
        .qe-pv-dot {
          width: 3px;
          height: 3px;
          border-radius: 50%;
          background: #a1a1aa;
          flex-shrink: 0;
        }
        .qe-pv-note {
          font-size: 12px;
          color: #71717a;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .qe-pv-body {
          flex: 1;
          min-height: 0;
          margin: 14px 24px 24px;
          padding: 20px 22px;
          overflow-y: auto;
          background: #ffffff;
          border: 1px solid #e4e4e7;
          border-radius: 8px;
          font-size: 14px;
          line-height: 1.9;
          color: #09090b;
          word-break: break-word;
        }
        .qe-pv-body b,
        .qe-pv-body strong {
          font-weight: 600;
        }
        .qe-pv-body a {
          color: #18181b;
          text-decoration: underline;
          text-underline-offset: 2px;
        }
        .qe-pv-body ul,
        .qe-pv-body ol {
          margin: 4px 0 4px 20px;
          padding: 0;
        }
        .qe-pv-body li {
          margin: 2px 0;
        }
        .qe-pv-pill {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          height: 24px;
          padding: 0 8px;
          margin: 0 1px;
          vertical-align: 1px;
          line-height: 1;
          font-size: 13px;
          font-weight: 500;
          color: #3f3f46;
          background: #f4f4f5;
          border: 1px solid #e4e4e7;
          border-radius: 6px;
        }
        .qe-pv-pill svg {
          color: #71717a;
          flex-shrink: 0;
        }
        .qe-pv-pill-sync {
          background: #ffffff;
          border-style: dashed;
        }
        .qe-pv-placeholder {
          color: #a1a1aa;
        }
        .qe-empty-state {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 12px;
          padding: 24px;
          text-align: center;
          font-size: 14px;
          color: #71717a;
        }
        .qe-btn {
          height: 32px;
          padding: 0 12px;
          font: inherit;
          font-size: 13px;
          font-weight: 500;
          color: #09090b;
          background: #ffffff;
          border: 1px solid #e4e4e7;
          border-radius: 6px;
          cursor: pointer;
        }
        .qe-btn:hover {
          background: #f4f4f5;
        }
        .qe-footer {
          height: 48px;
          flex-shrink: 0;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          padding: 0 20px;
          border-top: 1px solid #e4e4e7;
          background: #ffffff;
          font-size: 12px;
          color: #71717a;
        }
        .qe-keys {
          display: flex;
          align-items: center;
          gap: 16px;
          white-space: nowrap;
        }
        .qe-keys > span {
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .qe-link {
          padding: 0;
          margin: 0;
          font: inherit;
          font-size: 12px;
          font-weight: 500;
          color: #3f3f46;
          background: none;
          border: 0;
          cursor: pointer;
        }
        .qe-link:hover {
          text-decoration: underline;
        }
        .qe-row:focus-visible,
        .qe-btn:focus-visible,
        .qe-link:focus-visible {
          outline: 2px solid #a1a1aa;
          outline-offset: 2px;
        }
        @media (max-width: 560px) {
          .qe-keys-nav {
            display: none !important;
          }
        }
      `;

      const backdrop = document.createElement("div");
      backdrop.className = "qe-backdrop";

      const palette = document.createElement("div");
      palette.className = "qe-palette";
      palette.setAttribute("role", "dialog");
      palette.setAttribute("aria-label", "QuickExpand Command Palette");

      const searchBar = document.createElement("div");
      searchBar.className = "qe-search-bar";

      const icon = document.createElement("span");
      icon.className = "qe-search-icon";
      icon.innerHTML = PALETTE_ICONS.search;

      const searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.className = "qe-search-input";
      searchInput.placeholder = "Search shortcuts…";
      searchInput.autocomplete = "off";
      searchInput.spellcheck = false;
      searchInput.setAttribute("aria-label", "Search shortcuts");

      const escKbd = document.createElement("span");
      escKbd.className = "qe-kbd";
      escKbd.textContent = "Esc";

      if (capturedContext) {
        searchBar.append(icon, searchInput, escKbd);
      } else {
        // No text field focused: Enter copies instead of inserting, so say so.
        const modeNote = document.createElement("span");
        modeNote.className = "qe-mode-note";
        modeNote.textContent = "Copies to clipboard";
        searchBar.append(icon, searchInput, modeNote, escKbd);
      }

      const splitWrap = document.createElement("div");
      splitWrap.className = "qe-split";

      const resultsEl = document.createElement("div");
      resultsEl.className = "qe-results";

      const previewPane = document.createElement("div");
      previewPane.className = "qe-preview-pane";

      splitWrap.append(resultsEl, previewPane);

      const footer = document.createElement("div");
      footer.className = "qe-footer";

      const hintLeft = document.createElement("div");
      hintLeft.className = "qe-keys";
      hintLeft.innerHTML =
        `<span class="qe-keys-nav"><span class="qe-kbd">↑</span><span class="qe-kbd">↓</span> navigate</span>` +
        `<span><span class="qe-kbd">Enter</span> ${capturedContext ? "insert" : "copy"}</span>` +
        `<span class="qe-keys-nav"><span class="qe-kbd">Esc</span> close</span>`;

      const footRight = document.createElement("div");
      footRight.className = "qe-keys";

      const countRight = document.createElement("span");

      const manageLink = document.createElement("button");
      manageLink.type = "button";
      manageLink.className = "qe-link";
      manageLink.textContent = "Manage shortcuts ↗";
      manageLink.addEventListener("click", () => {
        cancel();
        openOptionsFromPage("");
      });

      footRight.append(countRight, manageLink);
      footer.append(hintLeft, footRight);
      palette.append(searchBar, splitWrap, footer);
      backdrop.appendChild(palette);
      shadow.append(style, backdrop);
      document.documentElement.appendChild(host);

      try {
        if (typeof host.showPopover === "function") host.showPopover();
      } catch (_err) {
        // Fallback to fixed overlay
      }

      let filtered = [];
      let selectedIndex = 0;

      function getFilteredSnippets(query) {
        const q = (query || "").trim();
        const scored = snippets
          .map((s) => ({ snippet: s, score: scoreSnippetMatch(s, q) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return (a.snippet.label || "").localeCompare(b.snippet.label || "");
          });
        return scored.map((item) => item.snippet);
      }

      // Group by folder, like the Options list. With no query, folders are A–Z
      // (Unfiled last); while searching, the folder with the best match comes first.
      function groupByFolder(list, isSearching) {
        const map = new Map();
        list.forEach((snippet) => {
          const name = typeof snippet.folder === "string" ? snippet.folder.trim() : "";
          const key = name ? name.toLowerCase() : "__unfiled__";
          if (!map.has(key)) map.set(key, { name: name || "Unfiled", isUnfiled: !name, items: [] });
          map.get(key).items.push(snippet);
        });
        const groups = Array.from(map.values());
        if (!isSearching) {
          groups.sort((a, b) => {
            if (a.isUnfiled !== b.isUnfiled) return a.isUnfiled ? 1 : -1;
            return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
          });
        }
        return groups;
      }

      function renderPreviewPane() {
        previewPane.innerHTML = "";
        const active = filtered[selectedIndex];
        if (!active) return;

        const pvHeader = document.createElement("div");
        pvHeader.className = "qe-pv-header";

        const meta = document.createElement("div");
        meta.className = "qe-pv-meta";
        const folderName = typeof active.folder === "string" && active.folder.trim();
        if (folderName) {
          const f = document.createElement("span");
          f.textContent = folderName;
          const dot = document.createElement("span");
          dot.className = "qe-pv-dot";
          meta.append(f, dot);
        }
        const trig = document.createElement("span");
        trig.className = "qe-pv-trig";
        trig.textContent = active.trigger;
        meta.appendChild(trig);

        const note = document.createElement("div");
        note.className = "qe-pv-note";
        const fieldCount = countPaletteFields(active);
        note.textContent = fieldCount
          ? `${fieldCount} field${fieldCount === 1 ? "" : "s"} to fill after ${capturedContext ? "insert" : "copy"}`
          : capturedContext
            ? "Inserts instantly"
            : "Copies instantly";

        pvHeader.append(meta, note);

        const pvBody = document.createElement("div");
        pvBody.className = "qe-pv-body";
        pvBody.innerHTML =
          renderPalettePreviewHtml(active) || '<span class="qe-pv-placeholder">This shortcut is empty.</span>';

        previewPane.append(pvHeader, pvBody);
      }

      function renderEmptyState(query) {
        const wrap = document.createElement("div");
        wrap.className = "qe-empty-state";
        const msg = document.createElement("div");
        msg.textContent = snippets.length === 0 ? "You don't have any active shortcuts yet." : `No shortcuts match “${query}”`;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "qe-btn";
        btn.textContent = "Create shortcut";
        btn.addEventListener("click", () => {
          cancel();
          openOptionsFromPage(query ? `#new?name=${encodeURIComponent(query)}` : "#new");
        });
        wrap.append(msg, btn);
        resultsEl.appendChild(wrap);
      }

      function renderResults() {
        const query = searchInput.value.trim();
        const groups = groupByFolder(getFilteredSnippets(query), Boolean(query));
        filtered = groups.flatMap((g) => g.items);
        if (selectedIndex >= filtered.length) selectedIndex = Math.max(0, filtered.length - 1);
        resultsEl.innerHTML = "";
        countRight.textContent = `${filtered.length} shortcut${filtered.length === 1 ? "" : "s"}`;

        if (filtered.length === 0) {
          splitWrap.classList.add("is-empty");
          renderEmptyState(query);
          renderPreviewPane();
          return;
        }
        splitWrap.classList.remove("is-empty");

        // Skip the header when nothing is in a folder; a lone "Unfiled" label is noise.
        const showHeaders = !(groups.length === 1 && groups[0].isUnfiled);
        let idx = 0;
        groups.forEach((group) => {
          const groupEl = document.createElement("div");
          groupEl.className = "qe-group";
          if (showHeaders) {
            const h = document.createElement("div");
            h.className = "qe-group-h";
            const name = document.createElement("span");
            name.textContent = group.name;
            const count = document.createElement("span");
            count.className = "qe-group-count";
            count.textContent = String(group.items.length);
            h.append(name, count);
            groupEl.appendChild(h);
          }

          group.items.forEach((snippet) => {
            const rowIdx = idx;
            idx += 1;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.tabIndex = -1;
            btn.className = "qe-row" + (rowIdx === selectedIndex ? " active" : "");

            const labelEl = document.createElement("span");
            labelEl.className = "qe-row-label";
            labelEl.textContent = snippet.label || snippet.trigger;

            const triggerEl = document.createElement("span");
            triggerEl.className = "qe-row-trigger";
            triggerEl.textContent = snippet.trigger;

            const preview = document.createElement("span");
            preview.className = "qe-row-preview";
            preview.textContent =
              (snippet.description && snippet.description.trim()) ||
              (snippet.body || "").replace(/\s+/g, " ").trim() ||
              "(empty)";

            btn.append(labelEl, triggerEl, preview);
            btn.addEventListener("mouseenter", () => {
              if (selectedIndex !== rowIdx) {
                selectedIndex = rowIdx;
                updateActiveClass();
              }
            });
            btn.addEventListener("mousedown", (e) => {
              e.preventDefault();
              choose(snippet);
            });
            groupEl.appendChild(btn);
          });
          resultsEl.appendChild(groupEl);
        });

        renderPreviewPane();
      }

      function updateActiveClass() {
        const rows = resultsEl.querySelectorAll(".qe-row");
        rows.forEach((row, idx) => {
          row.classList.toggle("active", idx === selectedIndex);
        });
        if (rows[selectedIndex]) {
          rows[selectedIndex].scrollIntoView({ block: "nearest" });
        }
        renderPreviewPane();
      }

      function cleanup() {
        document.removeEventListener("keydown", onKeyDown, true);
        try {
          if (typeof host.hidePopover === "function") host.hidePopover();
        } catch (_err) {
          // ignore
        }
        host.remove();
        paletteOpen = false;
        activePaletteClose = null;
      }

      function cancel() {
        cleanup();
        resolve(null);
      }

      function choose(snippet) {
        cleanup();
        resolve(snippet);
      }

      activePaletteClose = cancel;

      function onKeyDown(e) {
        // Don't act on keys that confirm an IME composition (Japanese, Chinese, Korean input)
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancel();
          return;
        }
        if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "n")) {
          e.preventDefault();
          e.stopPropagation();
          if (filtered.length > 0) {
            selectedIndex = (selectedIndex + 1) % filtered.length;
            updateActiveClass();
          }
          return;
        }
        if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "p")) {
          e.preventDefault();
          e.stopPropagation();
          if (filtered.length > 0) {
            selectedIndex = (selectedIndex - 1 + filtered.length) % filtered.length;
            updateActiveClass();
          }
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          if (filtered[selectedIndex]) {
            choose(filtered[selectedIndex]);
          }
        }
      }

      searchInput.addEventListener("input", () => {
        selectedIndex = 0;
        renderResults();
      });
      backdrop.addEventListener("mousedown", (e) => {
        if (e.target === backdrop) cancel();
      });
      document.addEventListener("keydown", onKeyDown, true);

      renderResults();
      requestAnimationFrame(() => {
        searchInput.focus();
      });
    });
  }

  async function executeSnippetFromExternal(chosenSnippet, capturedContext) {
    if (capturedContext && capturedContext.element && capturedContext.element.isConnected) {
      await handleExpansion({
        ...capturedContext,
        snippet: chosenSnippet
      });
      return;
    }

    // No editable field focused: expand snippet (with prompt if needed) and copy to clipboard
    const now = new Date();
    const resolvedTemplate = resolveNestedSnippets(chosenSnippet.body, chosenSnippet.trigger);
    const clipboardText = CLIPBOARD_TOKEN_REGEX.test(resolvedTemplate)
      ? await readClipboardText()
      : "";
    const fields = extractPromptFields(resolvedTemplate);
    let valuesMap = {};

    if (fields.length > 0) {
      const userValues = await openPromptModal(
        chosenSnippet,
        resolvedTemplate,
        fields,
        now,
        clipboardText
      );
      if (userValues === null) return;
      valuesMap = userValues;
    }

    const expanded = finalizeExpansion(resolvedTemplate, valuesMap, now, clipboardText);
    const copied = await copyTextToClipboard(expanded.text);
    showPageToast(
      copied
        ? `Copied "${chosenSnippet.label || chosenSnippet.trigger}" to clipboard`
        : "Could not access clipboard on this page"
    );
  }

  async function handleTriggerSnippetById(snippetId) {
    if (modalOpen || paletteOpen) return;
    const isTop = window === window.top;
    const hasFocus = document.hasFocus();
    if (!hasFocus) {
      if (!isTop) return;
      if (document.activeElement && document.activeElement.tagName === "IFRAME") return;
    }

    const targetSnippet = allSnippets.find((s) => s.id === snippetId);
    if (!targetSnippet) return;
    const capturedContext = captureCurrentEditableContext();
    await executeSnippetFromExternal(targetSnippet, capturedContext);
  }

  async function handleCommandPaletteRequest() {
    if (modalOpen) return;
    if (paletteOpen) {
      if (Date.now() - paletteOpenedAt > 300 && typeof activePaletteClose === "function") {
        activePaletteClose();
      }
      return;
    }

    // In all_frames mode, only the focused frame (or top frame when no child iframe is focused) should open
    const isTop = window === window.top;
    const hasFocus = document.hasFocus();
    if (!hasFocus) {
      if (!isTop) return;
      if (document.activeElement && document.activeElement.tagName === "IFRAME") return;
    }

    const capturedContext = captureCurrentEditableContext();
    const chosenSnippet = await openCommandPalette(capturedContext);
    if (!chosenSnippet) {
      if (capturedContext && capturedContext.element && capturedContext.element.isConnected) {
        capturedContext.element.focus({ preventScroll: false });
      }
      return;
    }

    await executeSnippetFromExternal(chosenSnippet, capturedContext);
  }

  async function handleExpansion(context) {
    const now = new Date();
    const resolvedTemplate = resolveNestedSnippets(context.snippet.body, context.snippet.trigger);
    const clipboardText = CLIPBOARD_TOKEN_REGEX.test(resolvedTemplate)
      ? await readClipboardText()
      : "";
    const fields = extractPromptFields(resolvedTemplate);
    let valuesMap = {};

    if (fields.length > 0) {
      const userValues = await openPromptModal(
        context.snippet,
        resolvedTemplate,
        fields,
        now,
        clipboardText
      );
      if (userValues === null) {
        context.element.focus({ preventScroll: false });
        return;
      }
      valuesMap = userValues;
    }

    const expanded = finalizeExpansion(resolvedTemplate, valuesMap, now, clipboardText);

    if (context.kind === "input") {
      applyInputReplacement(context, expanded.text, expanded.cursorOffset);
    } else {
      applyContentEditableReplacement(context, expanded);
    }
  }

  function onInputEvent(event) {
    if (isExpanding) return;
    lastExpansion = null;
    if (!settings.enabled || modalOpen || paletteOpen) return;
    if (isCurrentSiteDisabled()) return;
    if (event.isComposing) return;

    // Ignore deletions so backspacing into a shortcut doesn't re-trigger expansion
    if (event.inputType && event.inputType.startsWith("delete")) return;

    const target = getEditableTarget(event.target);
    if (!target) return;

    const matchContext =
      target.kind === "input"
        ? captureInputMatch(target.element)
        : captureContentEditableMatch(target.element);

    if (!matchContext) return;
    handleExpansion(matchContext);
  }

  function onGlobalKeyDown(event) {
    if (isExpanding || modalOpen) return;

    // Fallback shortcut for Command Palette: Alt+Shift+E
    if (
      event.altKey &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      (event.code === "KeyE" || event.key.toLowerCase() === "e")
    ) {
      event.preventDefault();
      event.stopPropagation();
      handleCommandPaletteRequest();
      return;
    }

    if (paletteOpen) return;

    if (
      event.key === "Backspace" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      !event.isComposing
    ) {
      if (tryUndoLastExpansion(event)) return;
    }

    // Any navigation or non-modifier key clears the instant-undo window
    if (
      lastExpansion &&
      !["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(event.key)
    ) {
      lastExpansion = null;
    }
  }

  function onGlobalMouseDown() {
    if (lastExpansion) {
      lastExpansion = null;
    }
  }

  function attachListeners() {
    document.addEventListener("input", onInputEvent, true);
    document.addEventListener("keydown", onGlobalKeyDown, true);
    document.addEventListener("mousedown", onGlobalMouseDown, true);
  }

  init();
})();
