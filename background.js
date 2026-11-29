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

// ---------------------------------------------------------------------------
// Storage layout
//
//   chrome.storage.local
//     snippets        full list of shortcuts. Every page reads from here (10 MB).
//     syncKnown       ids this device knows are stored in sync.
//     syncLocalOnly   ids that couldn't be synced (item too big, or sync full).
//
//   chrome.storage.sync
//     settings        settings object (small).
//     s:<id>          one shortcut per item, deflate-compressed when large.
//
// chrome.storage.sync allows 8 KB per item and ~100 KB in total, so storing
// each shortcut as its own item (instead of one big array) is what lets
// shortcuts sync between Chrome browsers without hitting the per-item limit.
// The background worker is the only code that talks to the s:<id> items:
// pages write to local, and this file mirrors the changes both ways.
// ---------------------------------------------------------------------------

const SYNC_PREFIX = "s:";
const SYNC_ITEM_LIMIT = 8192; // chrome.storage.sync.QUOTA_BYTES_PER_ITEM
const COMPRESS_OVER = 2048; // only compress shortcuts bigger than this (bytes)

const syncKey = (id) => SYNC_PREFIX + id;
const encoder = new TextEncoder();
const byteLength = (str) => encoder.encode(str).length;

// JSON with sorted keys, so two copies of the same shortcut compare equal
// regardless of property order.
function stable(value) {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object") {
    return (
      "{" +
      Object.keys(value)
        .sort()
        .filter((k) => value[k] !== undefined)
        .map((k) => JSON.stringify(k) + ":" + stable(value[k]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}

async function deflateToBase64(str) {
  const stream = new Blob([str]).stream().pipeThrough(new CompressionStream("deflate"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function inflateFromBase64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Response(stream).text();
}

async function encodeForSync(snippet) {
  const json = JSON.stringify(snippet);
  if (byteLength(json) <= COMPRESS_OVER) return snippet;
  try {
    const z = await deflateToBase64(json);
    return z.length < json.length ? { _z: z } : snippet;
  } catch (_err) {
    return snippet;
  }
}

async function decodeFromSync(value) {
  if (!value || typeof value !== "object") return null;
  if (typeof value._z === "string") {
    try {
      return JSON.parse(await inflateFromBase64(value._z));
    } catch (_err) {
      return null;
    }
  }
  return value;
}

// Run storage jobs one at a time so a pull and a push never interleave.
let storageQueue = Promise.resolve();
function serial(job) {
  const run = storageQueue.then(job, job);
  storageQueue = run.catch(() => {});
  return run;
}

async function readRemoteSnippets() {
  const all = await chrome.storage.sync.get(null);
  const remote = new Map();
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith(SYNC_PREFIX)) continue;
    const snippet = await decodeFromSync(value);
    if (snippet && snippet.id) remote.set(snippet.id, snippet);
  }
  return { all, remote };
}

async function updateSyncState({ known = [], unknown = [], localOnly = [], synced = [] }) {
  const state = await chrome.storage.local.get(["syncKnown", "syncLocalOnly"]);
  const knownSet = new Set(state.syncKnown || []);
  const onlySet = new Set(state.syncLocalOnly || []);
  known.forEach((id) => knownSet.add(id));
  unknown.forEach((id) => knownSet.delete(id));
  localOnly.forEach((id) => onlySet.add(id));
  synced.forEach((id) => onlySet.delete(id));
  await chrome.storage.local.set({ syncKnown: [...knownSet], syncLocalOnly: [...onlySet] });
}

// Write these shortcuts to sync, skipping any that are already identical there.
async function pushSnippets(list) {
  if (!list.length) return;
  const keys = list.map((s) => syncKey(s.id));
  const current = await chrome.storage.sync.get(keys);
  const toSet = {};
  const tooBig = [];

  for (const snippet of list) {
    const key = syncKey(snippet.id);
    const existing = await decodeFromSync(current[key]);
    if (existing && stable(existing) === stable(snippet)) continue;
    const encoded = await encodeForSync(snippet);
    if (byteLength(key + JSON.stringify(encoded)) > SYNC_ITEM_LIMIT) {
      // Leave any older copy in sync alone, so other browsers keep a version
      // instead of deleting it. This browser keeps the full version locally.
      tooBig.push(snippet.id);
      continue;
    }
    toSet[key] = encoded;
  }

  const written = [];
  const failed = [];
  const setKeys = Object.keys(toSet);
  if (setKeys.length) {
    try {
      await chrome.storage.sync.set(toSet);
      written.push(...setKeys);
    } catch (err) {
      // Usually "sync is full". Retry one by one so whatever fits still syncs.
      if (/QUOTA_BYTES|MAX_ITEMS/.test(String(err && err.message))) {
        for (const key of setKeys) {
          try {
            await chrome.storage.sync.set({ [key]: toSet[key] });
            written.push(key);
          } catch (_e) {
            failed.push(key);
          }
        }
      } else {
        // Rate limit or offline: try again on the next startup reconcile.
        return;
      }
    }
  }

  const idOf = (key) => key.slice(SYNC_PREFIX.length);
  const syncedIds = list
    .map((s) => s.id)
    .filter((id) => !tooBig.includes(id) && !failed.map(idOf).includes(id));
  await updateSyncState({
    known: syncedIds,
    localOnly: [...tooBig, ...failed.map(idOf)],
    synced: syncedIds
  });
}

async function removeSnippetsFromSync(ids) {
  if (!ids.length) return;
  try {
    await chrome.storage.sync.remove(ids.map(syncKey));
  } catch (_err) {
    return;
  }
  await updateSyncState({ unknown: ids, synced: ids });
}

// Local list changed (saved in Options, imported, or pulled from sync):
// push only what actually changed.
async function pushLocalDiff(oldList, newList) {
  if (!Array.isArray(oldList) || !Array.isArray(newList)) return;
  const before = new Map(oldList.map((s) => [s.id, stable(s)]));
  const after = new Set(newList.map((s) => s.id));
  const changed = newList.filter((s) => s && s.id && before.get(s.id) !== stable(s));
  const removed = [...before.keys()].filter((id) => !after.has(id));
  await removeSnippetsFromSync(removed);
  await pushSnippets(changed);
}

// Another browser changed sync: apply it to the local list.
async function applyRemoteChanges(changes) {
  const state = await chrome.storage.local.get(["snippets", "syncLocalOnly"]);
  if (!Array.isArray(state.snippets)) return;
  const localOnly = new Set(state.syncLocalOnly || []);
  const list = [...state.snippets];
  const known = [];
  const unknown = [];
  let changed = false;

  for (const [key, change] of Object.entries(changes)) {
    if (!key.startsWith(SYNC_PREFIX)) continue;
    const id = key.slice(SYNC_PREFIX.length);
    if (localOnly.has(id)) continue; // this browser has a newer, unsyncable copy
    const index = list.findIndex((s) => s.id === id);

    if (change.newValue === undefined) {
      unknown.push(id);
      if (index >= 0) {
        list.splice(index, 1);
        changed = true;
      }
      continue;
    }
    const snippet = await decodeFromSync(change.newValue);
    if (!snippet) continue;
    known.push(id);
    if (index < 0) {
      list.push(snippet);
      changed = true;
    } else if (stable(list[index]) !== stable(snippet)) {
      list[index] = snippet;
      changed = true;
    }
  }

  if (changed) await chrome.storage.local.set({ snippets: list });
  if (known.length || unknown.length) await updateSyncState({ known, unknown });
}

// Full two-way catch-up, run on install, browser start and when Options opens.
async function reconcileWithSync() {
  const state = await chrome.storage.local.get(["snippets", "syncKnown", "syncLocalOnly"]);
  const local = Array.isArray(state.snippets) ? state.snippets : [];
  const known = new Set(state.syncKnown || []);
  const localOnly = new Set(state.syncLocalOnly || []);
  const { remote } = await readRemoteSnippets();

  const next = [];
  const toPush = [];
  let changed = false;

  for (const snippet of local) {
    const theirs = remote.get(snippet.id);
    if (localOnly.has(snippet.id)) {
      next.push(snippet);
      toPush.push(snippet); // retry: space may have been freed since
    } else if (theirs) {
      if (stable(theirs) !== stable(snippet)) changed = true;
      next.push(theirs);
    } else if (known.has(snippet.id)) {
      changed = true; // was in sync, now gone: deleted in another browser
    } else {
      next.push(snippet);
      toPush.push(snippet); // never made it to sync yet
    }
  }
  const localIds = new Set(local.map((s) => s.id));
  for (const [id, theirs] of remote) {
    if (!localIds.has(id)) {
      next.push(theirs);
      changed = true;
    }
  }

  if (changed) await chrome.storage.local.set({ snippets: next });
  await chrome.storage.local.set({
    syncKnown: [...remote.keys()].filter((id) => next.some((s) => s.id === id))
  });
  await pushSnippets(toPush);
}

// Strip the old calendar-note toggle from the starter /meet shortcut.
// Only touches snip-meet, and only if the toggle is still there.
function migrateMeetSnippet(list) {
  const CAL_TOGGLE = /\n*\{\{toggle\*?:Include calendar note\|[\s\S]*?\{\{clipboard\}\}\}\}/;
  let changed = false;
  const migrated = list.map((s) => {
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
  return { list: migrated, changed };
}

// Make sure local storage holds the shortcut list, moving data over from the
// old layout (one "snippets" array in sync) if needed, then catch up with sync.
async function ensureStorage() {
  const local = await chrome.storage.local.get(["snippets"]);

  if (!Array.isArray(local.snippets)) {
    const { all, remote } = await readRemoteSnippets();
    let list;
    let pushAll = false;
    if (Array.isArray(all.snippets)) {
      list = all.snippets; // old layout: move it
      pushAll = true;
    } else if (remote.size > 0) {
      list = [...remote.values()]; // new browser, shortcuts already in sync
    } else {
      // Fresh install. Starter shortcuts stay local until edited (or until the
      // next reconcile) so they can't overwrite edited copies still downloading.
      list = DEFAULT_SNIPPETS;
    }
    list = migrateMeetSnippet(list).list;
    await chrome.storage.local.set({
      snippets: list,
      syncKnown: remote.size > 0 && !pushAll ? [...remote.keys()] : [],
      syncLocalOnly: []
    });
    if (Array.isArray(all.snippets)) {
      await chrome.storage.sync.remove("snippets"); // free the 8 KB it used
    }
    if (pushAll) await pushSnippets(list);
    return;
  }

  const meet = migrateMeetSnippet(local.snippets);
  if (meet.changed) await chrome.storage.local.set({ snippets: meet.list });
  await reconcileWithSync();
}

chrome.runtime.onInstalled.addListener(async () => {
  await serial(ensureStorage).catch(() => {});

  const { settings } = await chrome.storage.sync.get(["settings"]);
  const merged =
    settings && typeof settings === "object"
      ? { ...DEFAULT_SETTINGS, ...settings }
      : DEFAULT_SETTINGS;
  await chrome.storage.sync.set({ settings: merged });
  await syncActionBadge(merged.enabled !== false);
});

chrome.runtime.onStartup.addListener(() => {
  serial(ensureStorage).catch(() => {});
  refreshBadgeFromStorage();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes.snippets) {
    const { oldValue, newValue } = changes.snippets;
    serial(() => pushLocalDiff(oldValue, newValue)).catch(() => {});
    return;
  }
  if (areaName !== "sync") return;
  if (Object.keys(changes).some((k) => k.startsWith(SYNC_PREFIX))) {
    serial(() => applyRemoteChanges(changes)).catch(() => {});
  }
  if (changes.settings) {
    const next = changes.settings.newValue || DEFAULT_SETTINGS;
    syncActionBadge(next.enabled !== false);
  }
});

// Options asks for this before it reads storage, so it never sees a
// half-migrated state on first run.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== "ENSURE_STORAGE") return;
  serial(ensureStorage)
    .catch(() => {})
    .then(() => sendResponse({ ok: true }));
  return true;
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
