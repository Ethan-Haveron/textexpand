const DEFAULT_SETTINGS = {
  enabled: true,
  defaultPrefix: "/",
  triggerMode: "immediate", // "immediate" | "delimiter"
  caseSensitive: false,
  undoOnBackspace: true,
  disabledSites: [],
  dateFormat: "YYYY-MM-DD", // "YYYY-MM-DD" | "MM/DD/YYYY" | "DD/MM/YYYY" | "LONG"
  timeFormat: "12h" // "12h" | "24h"
};

const DEFAULT_SNIPPETS = [
  {
    id: "snip-date",
    label: "Current Date",
    description: "Insert today's formatted date",
    folder: "Dates",
    trigger: "/date",
    body: "{{date}}",
    enabled: true
  },
  {
    id: "snip-now",
    label: "Current Date & Time",
    description: "Insert today's date and current time",
    folder: "Dates",
    trigger: "/now",
    body: "{{datetime}}",
    enabled: true
  },
  {
    id: "snip-sig",
    label: "Quick Signature",
    description: "Email sign-off with name, link, and date",
    folder: "Info",
    trigger: "/sig",
    body: "Best regards,\n{{fill:Name}}\n{{link}}\nSent on {{date}}",
    enabled: true
  },
  {
    id: "snip-meet",
    label: "Meeting Follow-up",
    description: "Post-call recap with action items",
    folder: "Templates",
    trigger: "/meet",
    body:
      "Hi {{=fill:Name|there}},\n\nThanks for chatting about **{{fill:Topic|our project}}** on {{day}}. Let's reconnect by {{date+7d}} to review next steps:\n- {{fill:Next step 1|Share updated timeline}}\n- {{fill:Next step 2|Confirm next milestone}}\n\n{{cursor}}\n\nTalk soon, {{=fill:Name|there}}!\nBest,\nAlex",
    enabled: true
  },
  {
    id: "snip-bug",
    label: "Bug Report Template",
    description: "Structured bug report with severity dropdown and reproduction steps",
    folder: "Templates",
    trigger: "/bug",
    body:
      "**Bug Report** ({{iso_date}} {{time}})\n**Severity:** {{choice:Severity|Medium|High|Critical|Low}}\n**Summary:** {{fill:Summary}}\n**Steps to reproduce:**\n{{note:Steps}}\n{{toggle:Include page URL|Page: {{url}}}}",
    enabled: true
  }
];

async function syncActionBadge(enabled) {
  try {
    await chrome.action.setBadgeText({ text: enabled === false ? "OFF" : "" });
    if (enabled === false) {
      await chrome.action.setBadgeBackgroundColor({ color: "#71717a" });
    }
  } catch (_err) {
    // Ignore badge API errors
  }
}

async function refreshBadgeFromStorage() {
  try {
    const { settings } = await chrome.storage.sync.get(["settings"]);
    const enabled = settings ? settings.enabled !== false : true;
    await syncActionBadge(enabled);
  } catch (_err) {
    // Ignore storage errors
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.sync.get(["snippets", "settings"]);
  const updates = {};

  if (!Array.isArray(existing.snippets)) {
    updates.snippets = DEFAULT_SNIPPETS;
  } else {
    // Migration: strip the old calendar-note toggle from the starter /meet snippet.
    // Only touches snip-meet, and only if the toggle is still there (user edits are kept).
    const CAL_TOGGLE = /\n*\{\{toggle\*?:Include calendar note\|[\s\S]*?\{\{clipboard\}\}\}\}/;
    let changed = false;
    const migrated = existing.snippets.map((s) => {
      if (s && s.id === "snip-meet" && typeof s.body === "string" && CAL_TOGGLE.test(s.body)) {
        changed = true;
        return {
          ...s,
          body: s.body.replace(CAL_TOGGLE, ""),
          description:
            s.description === "Post-call recap with action items and optional calendar note"
              ? "Post-call recap with action items"
              : s.description
        };
      }
      return s;
    });
    if (changed) updates.snippets = migrated;
  }
  if (!existing.settings || typeof existing.settings !== "object") {
    updates.settings = DEFAULT_SETTINGS;
  } else {
    updates.settings = { ...DEFAULT_SETTINGS, ...existing.settings };
  }

  if (Object.keys(updates).length > 0) {
    await chrome.storage.sync.set(updates);
  }
  const finalSettings = updates.settings || existing.settings || DEFAULT_SETTINGS;
  await syncActionBadge(finalSettings.enabled !== false);
});

chrome.runtime.onStartup.addListener(() => {
  refreshBadgeFromStorage();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "sync" || !changes.settings) return;
  const next = changes.settings.newValue || DEFAULT_SETTINGS;
  syncActionBadge(next.enabled !== false);
});

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "open-command-palette") return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && typeof tab.id === "number") {
      chrome.tabs.sendMessage(tab.id, { type: "OPEN_COMMAND_PALETTE" }).catch(() => {
        // Page may be a restricted chrome:// or extension URL without content script
      });
    }
  } catch (_err) {
    // Ignore tab query errors
  }
});

// The command palette (content script) can't open extension pages itself,
// so it asks here. "#new" (optionally "#new?name=…") opens a blank shortcut.
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== "OPEN_OPTIONS") return;
  const hash = typeof msg.hash === "string" && msg.hash.startsWith("#") ? msg.hash : "";
  if (!hash) {
    chrome.runtime.openOptionsPage();
    return;
  }
  chrome.tabs.create({ url: chrome.runtime.getURL("options.html" + hash) }).catch(() => {
    chrome.runtime.openOptionsPage();
  });
});
