(() => {
  const DEFAULT_SETTINGS = {
    enabled: true,
    defaultPrefix: "/",
    triggerMode: "immediate",
    caseSensitive: false,
    undoOnBackspace: true,
    disabledSites: [],
    dateFormat: "YYYY-MM-DD",
    timeFormat: "12h"
  };

  // Ordered longest-first so "//" and ";;" match before "/" and ";"
  const KNOWN_PREFIXES = ["//", ";;", "/", ";", ":", "!", ".", "@"];

  const FALLBACK_SNIPPETS = [
    {
      id: "snip-date",
      label: "Current Date",
      folder: "Dates",
      description: "Inserts today's date in your chosen format",
      trigger: "/date",
      body: "{{date}}",
      enabled: true
    },
    {
      id: "snip-sig",
      label: "Quick Signature",
      folder: "Info",
      description: "Personal sign-off with dynamic name and link",
      trigger: "/sig",
      body: "Best regards,\n**{{=name|Alex}}**\n{{link}}\nSent on {{date}}",
      enabled: true
    },
    {
      id: "snip-meet",
      label: "Meeting Follow-up",
      folder: "Templates",
      description: "Post-call recap email with synced attendee name, tone picker, and optional next-steps block",
      trigger: "/meet",
      body: "Hi {{=name|there}},\n\nThanks for meeting about **{{fill:Topic}}** today! Great chatting with you, {{=name|there}}.\n\n**Next Steps:**\n1. {{fill:First step}}\n2. {{fill:Second step}}\n\n{{toggle*:Include recap offer|Feel free to reply anytime if anything changes.}}\n\nTone: {{choice:Tone|Warm & friendly|Short & direct|Formal}}\n\n{{snippet:/sig}}",
      enabled: true
    },
    {
      id: "snip-bug",
      label: "Bug Report",
      folder: "Work",
      description: "Structured bug template with severity dropdown and steps",
      trigger: "/bug",
      body: "**Bug Summary:** {{fill:Short summary}}\n**Severity:** {{choice:Severity|Low|Medium|High|Critical}}\n**Steps to Reproduce:**\n- {{fill:Step 1}}\n- {{fill:Step 2}}\n\n**Details:**\n{{note:Extra context}}\n\nReported on {{datetime}}",
      enabled: true
    }
  ];

  const hasChromeStorage =
    typeof chrome !== "undefined" &&
    chrome.storage &&
    chrome.storage.sync;

  let snippets = [];
  let settings = { ...DEFAULT_SETTINGS };
  let activeSnippetId = null;
  let searchQuery = "";
  let toastTimer = null;
  let editorBaseline = null;
  let editorMode = "visual"; // "visual" | "source"
  let savedVisualRange = null;
  let editingPillEl = null;
  const collapsedFolders = new Set();

  const els = {
    navTabs: Array.from(document.querySelectorAll("[data-view]")),
    viewPanels: {
      shortcuts: document.getElementById("view-shortcuts"),
      sandbox: document.getElementById("view-sandbox"),
      settings: document.getElementById("view-settings")
    },
    globalEnabled: document.getElementById("global-enabled"),
    globalEnabledText: document.getElementById("global-enabled-text"),
    btnExport: document.getElementById("btn-export"),
    btnImport: document.getElementById("btn-import"),
    importFile: document.getElementById("import-file"),
    btnNew: document.getElementById("btn-new"),
    snippetCount: document.getElementById("snippet-count"),
    searchInput: document.getElementById("search-input"),
    snippetList: document.getElementById("snippet-list"),
    editorHeading: document.getElementById("editor-heading"),
    editorModePill: document.getElementById("editor-mode-pill"),
    snippetForm: document.getElementById("snippet-form"),
    fieldLabel: document.getElementById("field-label"),
    fieldFolder: document.getElementById("field-folder"),
    folderSuggestions: document.getElementById("folder-suggestions"),
    fieldPrefix: document.getElementById("field-prefix"),
    fieldPrefixLock: document.getElementById("field-prefix-lock"),
    fieldTrigger: document.getElementById("field-trigger"),
    fieldDescription: document.getElementById("field-description"),
    wysiwygWrap: document.getElementById("wysiwyg-wrap"),
    wysiwygEditor: document.getElementById("wysiwyg-editor"),
    fieldBody: document.getElementById("field-body"),
    btnModeVisual: document.getElementById("btn-mode-visual"),
    btnModeSource: document.getElementById("btn-mode-source"),
    bodyStats: document.getElementById("body-stats"),
    fieldEnabled: document.getElementById("field-enabled"),
    formError: document.getElementById("form-error"),
    btnDuplicate: document.getElementById("btn-duplicate"),
    btnDelete: document.getElementById("btn-delete"),
    btnTbLink: document.getElementById("btn-tb-link"),
    btnCancel: document.getElementById("btn-cancel"),
    insertPanel: document.getElementById("insert-panel"),
    nestList: document.getElementById("nest-list"),
    // Field builder modal
    fieldModalBackdrop: document.getElementById("field-modal-backdrop"),
    fieldModalTitle: document.getElementById("field-modal-title"),
    fieldModalClose: document.getElementById("field-modal-close"),
    fieldModalCancel: document.getElementById("field-modal-cancel"),
    fieldModalSubmit: document.getElementById("field-modal-submit"),
    fieldTypeGrid: document.getElementById("field-type-grid"),
    fmRowLabel: document.getElementById("fm-row-label"),
    fmLabel: document.getElementById("fm-label"),
    fmRowFallback: document.getElementById("fm-row-fallback"),
    fmFallback: document.getElementById("fm-fallback"),
    fmRowOptions: document.getElementById("fm-row-options"),
    fmOptions: document.getElementById("fm-options"),
    fmRowToggleText: document.getElementById("fm-row-toggle-text"),
    fmToggleText: document.getElementById("fm-toggle-text"),
    fmRowToggleChecked: document.getElementById("fm-row-toggle-checked"),
    fmToggleChecked: document.getElementById("fm-toggle-checked"),
    fmRowSync: document.getElementById("fm-row-sync"),
    fmSync: document.getElementById("fm-sync"),
    fmRowDateDefault: document.getElementById("fm-row-date-default"),
    fmDateDefault: document.getElementById("fm-date-default"),
    // Date options modal
    dateModalBackdrop: document.getElementById("date-modal-backdrop"),
    dateModalTitle: document.getElementById("date-modal-title"),
    dateModalClose: document.getElementById("date-modal-close"),
    dateModalCancel: document.getElementById("date-modal-cancel"),
    dateModalSubmit: document.getElementById("date-modal-submit"),
    dmShow: document.getElementById("dm-show"),
    dmWhen: document.getElementById("dm-when"),
    dmRowCustom: document.getElementById("dm-row-custom"),
    dmCustomAmount: document.getElementById("dm-custom-amount"),
    dmCustomUnit: document.getElementById("dm-custom-unit"),
    dmCustomDir: document.getElementById("dm-custom-dir"),
    dmPreview: document.getElementById("dm-preview"),
    // Link modal
    linkModalBackdrop: document.getElementById("link-modal-backdrop"),
    linkModalClose: document.getElementById("link-modal-close"),
    linkModalCancel: document.getElementById("link-modal-cancel"),
    linkModalSubmit: document.getElementById("link-modal-submit"),
    lmText: document.getElementById("lm-text"),
    lmUrl: document.getElementById("lm-url"),
    lmSwitchDynamic: document.getElementById("lm-switch-dynamic"),
    // Settings
    settingDefaultPrefix: document.getElementById("setting-default-prefix"),
    settingTriggerMode: document.getElementById("setting-trigger-mode"),
    settingDateFormat: document.getElementById("setting-date-format"),
    settingTimeFormat: document.getElementById("setting-time-format"),
    settingCaseSensitive: document.getElementById("setting-case-sensitive"),
    settingUndoBackspace: document.getElementById("setting-undo-backspace"),
    settingDisabledSiteInput: document.getElementById("setting-disabled-site-input"),
    btnAddDisabledSite: document.getElementById("btn-add-disabled-site"),
    disabledSitesList: document.getElementById("disabled-sites-list"),
    // Sandbox
    btnSandboxPalette: document.getElementById("btn-sandbox-palette"),
    sandboxTextarea: document.getElementById("sandbox-textarea"),
    sandboxCe: document.getElementById("sandbox-ce"),
    toast: document.getElementById("toast")
  };

  // Show the palette shortcut the user actually has (it can be changed at
  // chrome://extensions/shortcuts), instead of always saying Alt+Shift+E.
  function syncPaletteShortcutLabels() {
    if (typeof chrome === "undefined" || !chrome.commands || !chrome.commands.getAll) return;
    chrome.commands.getAll((commands) => {
      if (chrome.runtime.lastError || !Array.isArray(commands)) return;
      const cmd = commands.find((c) => c.name === "open-command-palette");
      const label = cmd && cmd.shortcut ? cmd.shortcut : "no shortcut set";
      document.querySelectorAll(".js-palette-key").forEach((el) => {
        el.textContent = label;
      });
    });
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove("visible");
    }, 2400);
  }

  function generateId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return "snip-" + crypto.randomUUID().slice(0, 8);
    }
    return "snip-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
  }

  // Ask the background worker to finish any storage migration and catch up
  // with sync first, so this page never reads a half-moved state. Times out
  // so a sleeping or broken worker can't block the page.
  function ensureStorageReady() {
    if (!hasChromeStorage || !chrome.runtime || !chrome.runtime.sendMessage) {
      return Promise.resolve();
    }
    return Promise.race([
      chrome.runtime.sendMessage({ type: "ENSURE_STORAGE" }).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 3000))
    ]);
  }

  async function loadStorage() {
    if (!hasChromeStorage) {
      snippets = [...FALLBACK_SNIPPETS];
      settings = { ...DEFAULT_SETTINGS };
      return;
    }
    await ensureStorageReady();
    // Shortcuts: local (mirrored to sync by the background worker).
    // Settings: sync.
    const [local, synced] = await Promise.all([
      chrome.storage.local.get(["snippets"]),
      chrome.storage.sync.get(["settings"])
    ]);
    snippets = Array.isArray(local.snippets) ? local.snippets : [...FALLBACK_SNIPPETS];
    settings = { ...DEFAULT_SETTINGS, ...(synced.settings || {}) };
  }

  // Storage can reject writes (e.g. the 10 MB local limit). Tell the user
  // instead of failing silently, and re-throw so callers stop (the editor
  // keeps the unsaved edits and stays marked as changed).
  function reportSaveError(err) {
    const msg = String((err && err.message) || err || "");
    showToast(
      /quota/i.test(msg)
        ? "Couldn't save: storage is full. Delete some shortcuts, or export a backup."
        : "Couldn't save your changes. Please try again."
    );
    throw err;
  }

  function saveSnippets() {
    if (hasChromeStorage) {
      return chrome.storage.local.set({ snippets }).catch(reportSaveError);
    }
    return Promise.resolve();
  }

  function saveSettings() {
    if (hasChromeStorage) {
      return chrome.storage.sync.set({ settings }).catch(reportSaveError);
    }
    return Promise.resolve();
  }

  // ---- Shortcuts changed outside this page (another browser via sync, or
  // another Options tab). Our own saves come back here too and are ignored.
  function sameList(a, b) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch (_err) {
      return false;
    }
  }

  function applyExternalSnippets(next) {
    if (!Array.isArray(next) || sameList(next, snippets)) return;
    snippets = next;
    renderList();
    renderNestList();
    // Never overwrite edits in progress. Otherwise refresh the open shortcut.
    if (isEditorDirty()) return;
    if (activeSnippetId && snippets.some((s) => s.id === activeSnippetId)) {
      selectSnippet(activeSnippetId, { skipDirtyCheck: true });
    } else if (activeSnippetId) {
      if (snippets.length > 0) selectSnippet(snippets[0].id, { skipDirtyCheck: true });
      else startNewSnippet({ skipDirtyCheck: true });
    }
  }

  // ---- Sync status meter (Settings > Sync & backup)
  const SYNC_QUOTA_BYTES = (hasChromeStorage && chrome.storage.sync.QUOTA_BYTES) || 102400;
  let syncStatusTimer = null;

  function scheduleSyncStatus() {
    clearTimeout(syncStatusTimer);
    syncStatusTimer = setTimeout(renderSyncStatus, 250);
  }

  async function renderSyncStatus() {
    const bar = document.getElementById("sync-meter-bar");
    const label = document.getElementById("sync-meter-label");
    const warn = document.getElementById("sync-warning");
    if (!bar || !label || !warn || !hasChromeStorage) return;
    try {
      const [used, local] = await Promise.all([
        chrome.storage.sync.getBytesInUse(null),
        chrome.storage.local.get(["syncLocalOnly"])
      ]);
      const pct = Math.min(100, Math.round((used / SYNC_QUOTA_BYTES) * 100));
      bar.style.width = pct + "%";
      bar.classList.toggle("is-high", pct >= 85);
      label.textContent =
        (used / 1024).toFixed(1) + " KB of " + Math.round(SYNC_QUOTA_BYTES / 1024) + " KB used";

      const ids = new Set(local.syncLocalOnly || []);
      const count = snippets.filter((s) => ids.has(s.id)).length;
      warn.hidden = count === 0;
      if (count > 0) {
        warn.textContent =
          (count === 1 ? "1 shortcut is" : count + " shortcuts are") +
          " saved on this device only, because " +
          (count === 1 ? "it's" : "they're") +
          " too large to sync or sync storage is full. Export a backup to move " +
          (count === 1 ? "it" : "them") +
          " to another browser.";
      }
    } catch (_err) {
      label.textContent = "Sync status unavailable";
    }
  }

  function switchView(viewName) {
    Object.entries(els.viewPanels).forEach(([key, panel]) => {
      if (panel) panel.classList.toggle("active", key === viewName);
    });
    els.navTabs.forEach((tab) => {
      tab.setAttribute("aria-pressed", String(tab.dataset.view === viewName));
    });
    window.scrollTo(0, 0);
  }

  function bindNavigation() {
    els.navTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        switchView(tab.dataset.view || "shortcuts");
      });
    });
  }

  async function init() {
    await loadStorage();
    bindNavigation();
    bindSettingsControls();
    bindImportExport();
    bindEditorEvents();
    bindPlayground();

    if (hasChromeStorage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === "local" && changes.snippets) {
          applyExternalSnippets(changes.snippets.newValue);
        }
        if (areaName === "local" && changes.syncLocalOnly) {
          scheduleSyncStatus();
        }
        if (areaName === "sync") {
          scheduleSyncStatus();
          if (changes.settings) {
            settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
            syncSettingsUI();
          }
        }
      });
      renderSyncStatus();
    }

    syncPaletteShortcutLabels();
    window.addEventListener("focus", syncPaletteShortcutLabels);

    // Opened from the command palette's "Create shortcut" button: #new or #new?name=…
    const newMatch = /^#new(?:\?name=(.*))?$/.exec(window.location.hash || "");
    if (newMatch) {
      startNewSnippet({ skipDirtyCheck: true });
      if (newMatch[1]) {
        try {
          els.fieldLabel.value = decodeURIComponent(newMatch[1]).slice(0, 80);
        } catch (_err) {
          // Ignore malformed names
        }
      }
      history.replaceState(null, "", window.location.pathname);
    } else if (snippets.length > 0) {
      selectSnippet(snippets[0].id, { skipDirtyCheck: true });
    } else {
      startNewSnippet({ skipDirtyCheck: true });
    }
    renderList();
    syncSettingsUI();
  }
  function getFilteredSnippets() {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return snippets;
    return snippets.filter(
      (s) =>
        (s.label || "").toLowerCase().includes(q) ||
        (s.description || "").toLowerCase().includes(q) ||
        (s.folder || "").toLowerCase().includes(q) ||
        (s.trigger || "").toLowerCase().includes(q) ||
        (s.body || "").toLowerCase().includes(q)
    );
  }

  function groupSnippetsByFolder(list) {
    const groupsMap = new Map();
    list.forEach((snippet) => {
      const folderName = typeof snippet.folder === "string" ? snippet.folder.trim() : "";
      const key = folderName ? folderName.toLowerCase() : "__unfiled__";
      if (!groupsMap.has(key)) {
        groupsMap.set(key, {
          key,
          name: folderName || "Unfiled",
          isUnfiled: !folderName,
          items: []
        });
      }
      groupsMap.get(key).items.push(snippet);
    });

    return Array.from(groupsMap.values()).sort((a, b) => {
      if (a.isUnfiled !== b.isUnfiled) return a.isUnfiled ? 1 : -1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
  }

  function buildSnippetListItem(snippet) {
    const li = document.createElement("li");
    li.className = "snippet-item";
    if (snippet.id === activeSnippetId) li.classList.add("active");
    if (snippet.enabled === false) li.classList.add("disabled");
    li.tabIndex = 0;

    const row = document.createElement("div");
    row.className = "snippet-row";

    const label = document.createElement("span");
    label.className = "snippet-label";
    label.textContent = snippet.label || "(Untitled)";

    const trigger = document.createElement("span");
    trigger.className = "trigger-badge";
    trigger.textContent = snippet.trigger;

    row.append(label, trigger);

    const preview = document.createElement("div");
    preview.className = "snippet-preview";
    const desc = (snippet.description || "").trim();
    preview.textContent = desc || (snippet.body || "").replace(/\s+/g, " ").trim() || "(empty)";

    li.append(row, preview);

    li.addEventListener("click", () => selectSnippet(snippet.id));
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        selectSnippet(snippet.id);
      }
    });

    return li;
  }

  function renderList() {
    const filtered = getFilteredSnippets();
    els.snippetCount.textContent = String(snippets.length);
    els.snippetList.innerHTML = "";

    if (filtered.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent = searchQuery
        ? "No shortcuts match your search."
        : "No shortcuts yet. Click '+ New' to create one.";
      els.snippetList.appendChild(empty);
      return;
    }

    const hasAnyFolders = snippets.some((s) => typeof s.folder === "string" && s.folder.trim().length > 0);
    if (!hasAnyFolders) {
      filtered.forEach((snippet) => {
        els.snippetList.appendChild(buildSnippetListItem(snippet));
      });
      return;
    }

    const isSearching = searchQuery.trim().length > 0;
    const groups = groupSnippetsByFolder(filtered);

    groups.forEach((group) => {
      const groupLi = document.createElement("li");
      groupLi.className = "folder-group";

      const isCollapsed = !isSearching && collapsedFolders.has(group.key);

      const headerBtn = document.createElement("button");
      headerBtn.type = "button";
      headerBtn.className = "folder-header" + (isCollapsed ? " collapsed" : "");
      headerBtn.setAttribute("aria-expanded", String(!isCollapsed));

      const left = document.createElement("span");
      left.className = "folder-header-left";

      const chevron = document.createElement("span");
      chevron.className = "folder-chevron";
      chevron.textContent = "▾";

      const nameEl = document.createElement("span");
      nameEl.className = "folder-name";
      nameEl.textContent = group.name;

      left.append(chevron, nameEl);

      const countEl = document.createElement("span");
      countEl.className = "folder-count";
      countEl.textContent = String(group.items.length);

      headerBtn.append(left, countEl);

      const itemsUl = document.createElement("ul");
      itemsUl.className = "folder-items" + (isCollapsed ? " collapsed" : "");

      group.items.forEach((snippet) => {
        itemsUl.appendChild(buildSnippetListItem(snippet));
      });

      headerBtn.addEventListener("click", () => {
        if (collapsedFolders.has(group.key)) {
          collapsedFolders.delete(group.key);
        } else {
          collapsedFolders.add(group.key);
        }
        renderList();
      });

      groupLi.append(headerBtn, itemsUl);
      els.snippetList.appendChild(groupLi);
    });
  }

  function renderFolderSuggestions() {
    if (!els.folderSuggestions) return;
    const seen = new Map();
    ["Info", "Dates", "Templates", "Work"].forEach((name) => {
      seen.set(name.toLowerCase(), name);
    });
    snippets.forEach((s) => {
      const f = typeof s.folder === "string" ? s.folder.trim() : "";
      if (f && !seen.has(f.toLowerCase())) {
        seen.set(f.toLowerCase(), f);
      }
    });
    els.folderSuggestions.innerHTML = "";
    Array.from(seen.values())
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
      .forEach((name) => {
        const opt = document.createElement("option");
        opt.value = name;
        els.folderSuggestions.appendChild(opt);
      });
  }

  function splitTrigger(fullTrigger) {
    const raw = (fullTrigger || "").trim();
    for (const prefix of KNOWN_PREFIXES) {
      if (raw.startsWith(prefix) && raw.length > prefix.length) {
        return { prefix, keyword: raw.slice(prefix.length) };
      }
    }
    return { prefix: "", keyword: raw };
  }

  function updatePrefixLockUI(prefix) {
    els.fieldPrefix.value = prefix;
    els.fieldPrefixLock.textContent = prefix;
    els.fieldPrefixLock.classList.toggle("empty", !prefix);
  }

  function getComposedTrigger() {
    const prefix = els.fieldPrefix.value || "";
    const keyword = els.fieldTrigger.value.trim();
    return { prefix, keyword, fullTrigger: prefix + keyword };
  }

  function renderNestList() {
    if (!els.nestList) return;
    els.nestList.innerHTML = "";
    const candidates = snippets.filter((s) => s.id !== activeSnippetId && s.trigger);
    if (candidates.length === 0) {
      const empty = document.createElement("div");
      empty.style.cssText = "padding:6px 10px;font-size:12px;color:#71717a;font-style:italic;";
      empty.textContent = "Save another shortcut to nest it";
      els.nestList.appendChild(empty);
      return;
    }

    candidates.forEach((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "popover-item";
      btn.dataset.insertToken = `{{snippet:${s.trigger}}}`;

      const nameSpan = document.createElement("span");
      nameSpan.textContent = s.label || s.trigger;
      nameSpan.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";

      const trigSpan = document.createElement("span");
      trigSpan.className = "popover-item-sub";
      trigSpan.textContent = s.trigger;

      btn.append(nameSpan, trigSpan);
      els.nestList.appendChild(btn);
    });
  }

  function getCurrentBodyTemplate() {
    if (editorMode === "visual") {
      return editorDomToTemplate(els.wysiwygEditor);
    }
    return els.fieldBody.value;
  }

  function getCurrentEditorSnapshot() {
    return {
      label: els.fieldLabel.value,
      folder: els.fieldFolder.value,
      description: els.fieldDescription.value,
      prefix: els.fieldPrefix.value,
      trigger: els.fieldTrigger.value,
      body: getCurrentBodyTemplate(),
      enabled: els.fieldEnabled.checked
    };
  }

  function captureEditorBaseline() {
    editorBaseline = getCurrentEditorSnapshot();
    updateDirtyState();
  }

  function isEditorDirty() {
    if (!editorBaseline) return false;
    const cur = getCurrentEditorSnapshot();
    return (
      cur.label !== editorBaseline.label ||
      cur.folder !== editorBaseline.folder ||
      cur.description !== editorBaseline.description ||
      cur.prefix !== editorBaseline.prefix ||
      cur.trigger !== editorBaseline.trigger ||
      cur.body !== editorBaseline.body ||
      cur.enabled !== editorBaseline.enabled
    );
  }

  function updateDirtyState() {
    const dirty = isEditorDirty();
    els.editorModePill.classList.toggle("dirty", dirty);
    if (dirty) {
      els.editorModePill.textContent = "Unsaved changes";
    } else if (activeSnippetId) {
      const current = snippets.find((s) => s.id === activeSnippetId);
      els.editorModePill.textContent = current ? current.trigger : "Ready";
    } else {
      els.editorModePill.textContent = "New";
    }
  }

  function confirmDiscardIfDirty() {
    if (!isEditorDirty()) return true;
    return window.confirm("You have unsaved changes in the editor. Discard them?");
  }

  function updateBodyStats() {
    if (!els.bodyStats) return;
    const text = getCurrentBodyTemplate() || "";
    const chars = text.length;
    const trimmed = text.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    els.bodyStats.textContent = `${chars} ${chars === 1 ? "char" : "chars"} · ${words} ${words === 1 ? "word" : "words"}`;
  }
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeLinkUrl(rawUrl) {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) return "";
    if (/^(https?:|mailto:|tel:)/i.test(trimmed)) return trimmed;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return "";
    return "https://" + trimmed;
  }

  function parseTokenInfo(rawToken) {
    const token = String(rawToken || "").trim();
    const m = token.match(/^\{\{([\s\S]+)\}\}$/);
    if (!m) {
      return {
        raw: token,
        kind: "system",
        fieldType: null,
        editable: false,
        synced: false,
        icon: "✨",
        displayLabel: token
      };
    }

    const inner = m[1].trim();
    const lower = inner.toLowerCase();

    const DATE_SHOW_LABELS = {
      date: "Date",
      iso_date: "ISO Date",
      day: "Day",
      daynum: "Day number",
      month: "Month",
      year: "Year",
      datetime: "Date & Time"
    };

    // Relative date: {{day@next-fri}}, {{month@+1m}}, {{date@+3bd}}
    const relDateMatch = lower.match(/^(date|iso_date|day|daynum|month|year|datetime)\s*@\s*([a-z0-9+-]+)$/);
    if (relDateMatch && sbResolveWhen(new Date(), relDateMatch[2])) {
      const show = relDateMatch[1];
      const when = relDateMatch[2];
      return {
        raw: token,
        kind: "date",
        fieldType: null,
        editable: false,
        synced: false,
        icon: "📅",
        displayLabel: `${DATE_SHOW_LABELS[show]} · ${describeWhen(when)}`,
        dateShow: show,
        dateWhen: when
      };
    }

    // Date & Time
    if (
      lower === "date" ||
      lower === "iso_date" ||
      /^date\s*[+-]\s*\d+\s*[dwmy]$/i.test(inner) ||
      lower === "time" ||
      lower === "time_12" ||
      lower === "time_24" ||
      lower === "datetime" ||
      lower === "day" ||
      lower === "month" ||
      lower === "year" ||
      lower === "timestamp"
    ) {
      const labelMap = {
        date: "Date",
        iso_date: "ISO Date",
        time: "Time",
        time_12: "Time (12h)",
        time_24: "Time (24h)",
        datetime: "Date & Time",
        day: "Day",
        month: "Month",
        year: "Year",
        timestamp: "Timestamp"
      };
      let dateShow = DATE_SHOW_LABELS[lower] ? lower : null;
      let dateWhen = "today";
      const legacyOffset = inner.match(/^date\s*([+-])\s*(\d+)\s*([dwmy])$/i);
      if (legacyOffset) {
        dateShow = "date";
        dateWhen = `${legacyOffset[1]}${legacyOffset[2]}${legacyOffset[3].toLowerCase()}`;
      }
      return {
        raw: token,
        kind: "date",
        fieldType: null,
        editable: false,
        synced: false,
        icon: "📅",
        displayLabel: legacyOffset
          ? `Date · ${describeWhen(dateWhen)}`
          : labelMap[lower] || inner,
        dateShow,
        dateWhen
      };
    }

    // System tokens
    if (lower === "clipboard") {
      return {
        raw: token,
        kind: "system",
        fieldType: null,
        editable: false,
        synced: false,
        icon: "📋",
        displayLabel: "Clipboard"
      };
    }
    if (lower === "cursor") {
      return {
        raw: token,
        kind: "system",
        fieldType: null,
        editable: false,
        synced: false,
        icon: "┃",
        displayLabel: "Cursor"
      };
    }
    if (lower === "url" || lower === "title") {
      return {
        raw: token,
        kind: "system",
        fieldType: null,
        editable: false,
        synced: false,
        icon: lower === "url" ? "🌐" : "📄",
        displayLabel: lower === "url" ? "Page URL" : "Page Title"
      };
    }

    // Nested snippet
    const snipMatch = inner.match(/^snippet\s*:\s*(.+)$/i);
    if (snipMatch) {
      return {
        raw: token,
        kind: "snippet",
        fieldType: null,
        editable: false,
        synced: false,
        icon: "🧩",
        displayLabel: snipMatch[1].trim()
      };
    }

    // Check synced prefix '='
    let synced = false;
    let body = inner;
    if (body.startsWith("=")) {
      synced = true;
      body = body.slice(1).trim();
    }

    // Date picker: pickdate | pickdate:Label | pickdate:Label|defaultWhen
    const pickMatch = body.match(/^pickdate(?:\s*:\s*([^|]*))?(?:\|([\s\S]*))?$/i);
    if (pickMatch) {
      const label = (pickMatch[1] || "").trim() || "Date";
      const fallback = (pickMatch[2] || "").trim().toLowerCase() || "today";
      return {
        raw: token,
        kind: "input",
        fieldType: "datepick",
        editable: true,
        synced: false,
        icon: "📅",
        displayLabel: `Pick: ${label}`,
        label,
        fallback
      };
    }

    // Toggle block: toggle:Label|Text or toggle*:Label|Text
    const toggleMatch = body.match(/^toggle(\*)?\s*:\s*([\s\S]+)$/i);
    if (toggleMatch) {
      const defaultChecked = Boolean(toggleMatch[1]);
      const rest = toggleMatch[2];
      const pipeIdx = rest.indexOf("|");
      const label = (pipeIdx >= 0 ? rest.slice(0, pipeIdx) : rest).trim() || "Optional block";
      const toggleText = pipeIdx >= 0 ? rest.slice(pipeIdx + 1) : "";
      return {
        raw: token,
        kind: "toggle",
        fieldType: "toggle",
        editable: true,
        synced,
        icon: defaultChecked ? "☑" : "☐",
        displayLabel: label,
        label,
        toggleText,
        defaultChecked
      };
    }

    // Choice dropdown: choice:Label|Opt1|Opt2 (or select:...)
    const choiceMatch = body.match(/^(?:choice|select)\s*:\s*([\s\S]+)$/i);
    if (choiceMatch) {
      const parts = choiceMatch[1].split("|");
      const label = (parts[0] || "").trim() || "Choice";
      const options = parts.slice(1).map((o) => o.trim()).filter(Boolean);
      return {
        raw: token,
        kind: "choice",
        fieldType: "choice",
        editable: true,
        synced,
        icon: "▾",
        displayLabel: options.length ? `${label} (${options.length})` : label,
        label,
        options
      };
    }

    // Link prompt: link | link:Label | link:Label|fallback (or static {{link:Text|https://...}})
    const linkMatch = body.match(/^link(?:\s*:\s*([\s\S]*))?$/i);
    if (linkMatch) {
      const rest = linkMatch[1] || "";
      const pipeIdx = rest.indexOf("|");
      const label = (pipeIdx >= 0 ? rest.slice(0, pipeIdx) : rest).trim();
      const fallback = pipeIdx >= 0 ? rest.slice(pipeIdx + 1).trim() : "";
      const isStaticUrl = pipeIdx >= 0 && /^(https?:\/\/|mailto:|tel:|www\.)/i.test(fallback);
      if (isStaticUrl) {
        return {
          raw: token,
          kind: "link",
          fieldType: null,
          editable: false,
          synced: false,
          icon: "🔗",
          displayLabel: label || fallback
        };
      }
      return {
        raw: token,
        kind: "link",
        fieldType: "link",
        editable: true,
        synced,
        icon: "🔗",
        displayLabel: label || "Link",
        label,
        fallback
      };
    }

    // Name prompt: name | name|fallback | name:Label | name:Label|fallback
    const nameMatch = body.match(/^name(?:\s*:\s*([\s\S]*))?(?:\|([\s\S]*))?$/i);
    if (nameMatch && /^name(\s*:|\s*\||$)/i.test(body)) {
      const restAfterName = body.slice(4);
      let label = "";
      let fallback = "";
      if (restAfterName.trim().startsWith(":")) {
        const afterColon = restAfterName.slice(restAfterName.indexOf(":") + 1);
        const pIdx = afterColon.indexOf("|");
        label = (pIdx >= 0 ? afterColon.slice(0, pIdx) : afterColon).trim();
        fallback = pIdx >= 0 ? afterColon.slice(pIdx + 1).trim() : "";
      } else if (restAfterName.includes("|")) {
        fallback = restAfterName.slice(restAfterName.indexOf("|") + 1).trim();
      }
      return {
        raw: token,
        kind: "input",
        fieldType: "name",
        editable: true,
        synced,
        icon: "👤",
        displayLabel: label || "Name",
        label,
        fallback
      };
    }

    // Multi-line note / textarea (supports {{note}}, {{note|fallback}}, {{note:Label}}, {{note:Label|fallback}})
    if (/^(?:note|textarea)(?:\s*:|\s*\||$)/i.test(body)) {
      const restAfter = body.replace(/^(?:note|textarea)/i, "");
      let label = "";
      let fallback = "";
      if (restAfter.trim().startsWith(":")) {
        const afterColon = restAfter.slice(restAfter.indexOf(":") + 1);
        const pIdx = afterColon.indexOf("|");
        label = (pIdx >= 0 ? afterColon.slice(0, pIdx) : afterColon).trim();
        fallback = pIdx >= 0 ? afterColon.slice(pIdx + 1).trim() : "";
      } else if (restAfter.includes("|")) {
        fallback = restAfter.slice(restAfter.indexOf("|") + 1).trim();
      }
      return {
        raw: token,
        kind: "input",
        fieldType: "note",
        editable: true,
        synced,
        icon: "¶",
        displayLabel: label || "Long text",
        label,
        fallback
      };
    }

    // Short fill / ask / prompt / input (supports {{fill}}, {{fill|fallback}}, {{fill:Label}}, {{fill:Label|fallback}})
    if (/^(?:fill|ask|prompt|input)(?:\s*:|\s*\||$)/i.test(body)) {
      const restAfter = body.replace(/^(?:fill|ask|prompt|input)/i, "");
      let label = "";
      let fallback = "";
      if (restAfter.trim().startsWith(":")) {
        const afterColon = restAfter.slice(restAfter.indexOf(":") + 1);
        const pIdx = afterColon.indexOf("|");
        label = (pIdx >= 0 ? afterColon.slice(0, pIdx) : afterColon).trim();
        fallback = pIdx >= 0 ? afterColon.slice(pIdx + 1).trim() : "";
      } else if (restAfter.includes("|")) {
        fallback = restAfter.slice(restAfter.indexOf("|") + 1).trim();
      }
      return {
        raw: token,
        kind: "input",
        fieldType: "fill",
        editable: true,
        synced,
        icon: "✎",
        displayLabel: label || "Field",
        label,
        fallback
      };
    }

    // Fallback generic token
    return {
      raw: token,
      kind: "system",
      fieldType: null,
      editable: false,
      synced,
      icon: "✨",
      displayLabel: body
    };
  }

  function createPillHtml(rawToken) {
    const info = parseTokenInfo(rawToken);
    const cls = "qe-pill" + (info.synced ? " synced" : "");
    const title = info.editable || info.dateShow
      ? `${info.raw} — Click to edit`
      : info.raw;
    const syncHtml = info.synced
      ? `<span class="qe-pill-sync" title="Synced with matching fields">⇄</span>`
      : "";
    return (
      `<span class="${cls}" contenteditable="false" ` +
      `data-token="${escapeHtml(info.raw)}" ` +
      `data-kind="${escapeHtml(info.kind)}" ` +
      `data-editable="${info.editable ? "1" : "0"}" ` +
      (info.dateShow ? `data-date-editable="1" ` : "") +
      `title="${escapeHtml(title)}">` +
      `<span class="qe-pill-icon">${escapeHtml(info.icon)}</span>` +
      `<span class="qe-pill-label">${escapeHtml(info.displayLabel)}</span>` +
      syncHtml +
      `<span class="qe-pill-x" data-pill-remove="1" title="Remove">×</span>` +
      `</span>`
    );
  }

  function createPillElement(rawToken) {
    const temp = document.createElement("span");
    temp.innerHTML = createPillHtml(rawToken);
    return temp.firstElementChild;
  }

  function buildTokenFromConfig(cfg) {
    const syncPrefix = cfg.synced ? "=" : "";
    const label = (cfg.label || "").replace(/[{}|]/g, "").trim();
    const fallback = (cfg.fallback || "").replace(/[{}]/g, "").trim();

    if (cfg.fieldType === "name") {
      if (label && fallback) return `{{${syncPrefix}name:${label}|${fallback}}}`;
      if (label) return `{{${syncPrefix}name:${label}}}`;
      if (fallback) return `{{${syncPrefix}name|${fallback}}}`;
      return `{{${syncPrefix}name}}`;
    }

    if (cfg.fieldType === "note") {
      if (label && fallback) return `{{${syncPrefix}note:${label}|${fallback}}}`;
      if (label) return `{{${syncPrefix}note:${label}}}`;
      if (fallback) return `{{${syncPrefix}note:Notes|${fallback}}}`;
      return `{{${syncPrefix}note}}`;
    }

    if (cfg.fieldType === "link") {
      if (label && fallback) return `{{${syncPrefix}link:${label}|${fallback}}}`;
      if (label) return `{{${syncPrefix}link:${label}}}`;
      return `{{${syncPrefix}link}}`;
    }

    if (cfg.fieldType === "choice") {
      const cleanLabel = label || "Option";
      const opts = (cfg.options || [])
        .map((o) => o.replace(/[{}|]/g, "").trim())
        .filter(Boolean);
      const finalOpts = opts.length > 0 ? opts : ["Option 1", "Option 2"];
      return `{{${syncPrefix}choice:${cleanLabel}|${finalOpts.join("|")}}}`;
    }

    if (cfg.fieldType === "datepick") {
      const cleanLabel = label || "Date";
      const when = String(cfg.dateDefault || "today").trim().toLowerCase();
      return when && when !== "today"
        ? `{{pickdate:${cleanLabel}|${when}}}`
        : `{{pickdate:${cleanLabel}}}`;
    }

    if (cfg.fieldType === "toggle") {
      const cleanLabel = label || "Optional block";
      const text = (cfg.toggleText || "").replace(/[{}]/g, "").trim();
      const star = cfg.defaultChecked ? "*" : "";
      return `{{${syncPrefix}toggle${star}:${cleanLabel}|${text}}}`;
    }

    // Default: fill (Text field)
    const cleanLabel = label || "Field";
    if (fallback) return `{{${syncPrefix}fill:${cleanLabel}|${fallback}}}`;
    return `{{${syncPrefix}fill:${cleanLabel}}}`;
  }

  function renderInlineTemplateToHtml(lineText) {
    const placeholders = [];
    const stash = (html) => {
      const idx = placeholders.length;
      placeholders.push(html);
      return `\uE000P${idx}\uE001`;
    };

    // 1. Protect {{...}} tokens (supporting one level of nested {{...}} inside toggle blocks)
    let work = String(lineText || "").replace(/\{\{(?:[^{}]|\{\{[^{}]*\}\})+?\}\}/g, (match) => {
      return stash(createPillHtml(match));
    });

    // 2. Escape remaining raw HTML characters
    work = escapeHtml(work);

    // 3. Markdown links [text](url)
    work = work.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, url) => {
      const safe = sanitizeLinkUrl(url);
      if (!safe) return text;
      return stash(`<a href="${escapeHtml(safe)}" data-qe-link="1">${text}</a>`);
    });

    // 4. Bold **text**
    work = work.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
    // 5. Underline __text__
    work = work.replace(/__([^_\n]+?)__/g, "<u>$1</u>");
    // 6. Italic *text*
    work = work.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");

    // 7. Restore stashed pills & links (may be nested inside bold/italic/underline)
    work = work.replace(/\uE000P(\d+)\uE001/g, (_, idx) => placeholders[Number(idx)] || "");
    return work;
  }

  function templateToEditorHtml(templateStr) {
    const normalized = String(templateStr || "").replace(/\r\n/g, "\n");
    if (!normalized) return "";

    const lines = normalized.split("\n");
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Bullet list group
      if (/^[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
          const content = lines[i].replace(/^[-*]\s+/, "");
          items.push(`<li>${renderInlineTemplateToHtml(content) || "<br>"}</li>`);
          i += 1;
        }
        blocks.push(`<ul>${items.join("")}</ul>`);
        continue;
      }

      // Numbered list group
      if (/^\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
          const content = lines[i].replace(/^\d+\.\s+/, "");
          items.push(`<li>${renderInlineTemplateToHtml(content) || "<br>"}</li>`);
          i += 1;
        }
        blocks.push(`<ol>${items.join("")}</ol>`);
        continue;
      }

      // Normal line
      const rendered = renderInlineTemplateToHtml(line);
      blocks.push(`<div>${rendered || "<br>"}</div>`);
      i += 1;
    }

    return blocks.join("");
  }

  function serializeInlineNodes(node) {
    if (!node) return "";

    if (node.nodeType === Node.TEXT_NODE) {
      return (node.nodeValue || "").replace(/\u200B/g, "").replace(/\u00A0/g, " ");
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return "";

    const el = node;
    const tag = el.tagName.toLowerCase();

    if (el.classList && el.classList.contains("qe-pill")) {
      return el.dataset.token || "";
    }

    if (tag === "br") {
      return "\n";
    }

    if (tag === "a") {
      const href = el.getAttribute("href") || "";
      let inner = "";
      el.childNodes.forEach((child) => {
        inner += serializeInlineNodes(child);
      });
      inner = inner.trim();
      if (!href) return inner;
      return `[${inner || href}](${href})`;
    }

    let inner = "";
    el.childNodes.forEach((child) => {
      inner += serializeInlineNodes(child);
    });

    if (tag === "strong" || tag === "b") {
      return inner ? `**${inner}**` : "";
    }
    if (tag === "em" || tag === "i") {
      return inner ? `*${inner}*` : "";
    }
    if (tag === "u") {
      return inner ? `__${inner}__` : "";
    }

    if (tag === "span") {
      let out = inner;
      const fw = el.style && el.style.fontWeight;
      const fs = el.style && el.style.fontStyle;
      const td = el.style && (el.style.textDecoration || el.style.textDecorationLine);
      if (out && td && td.includes("underline")) out = `__${out}__`;
      if (out && fs === "italic") out = `*${out}*`;
      if (out && (fw === "bold" || Number(fw) >= 600)) out = `**${out}**`;
      return out;
    }

    return inner;
  }

  function editorDomToTemplate(root) {
    if (!root) return "";
    const lines = [];
    let currentInline = "";

    const flushInline = () => {
      if (currentInline !== "") {
        lines.push(currentInline);
        currentInline = "";
      }
    };

    const serializeBlockLine = (blockEl) => {
      // An empty div containing only a single <br> represents one blank line
      const kids = Array.from(blockEl.childNodes);
      if (kids.length === 1 && kids[0].nodeType === Node.ELEMENT_NODE && kids[0].tagName === "BR") {
        return "";
      }
      let out = "";
      kids.forEach((child, idx) => {
        // Ignore browser sentinel trailing <br> after text/pills inside a block
        if (
          idx === kids.length - 1 &&
          child.nodeType === Node.ELEMENT_NODE &&
          child.tagName === "BR" &&
          out.length > 0
        ) {
          return;
        }
        out += serializeInlineNodes(child);
      });
      return out;
    };

    const walkBlockChildren = (container) => {
      Array.from(container.childNodes).forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = (child.nodeValue || "").replace(/\u200B/g, "").replace(/\u00A0/g, " ");
          if (text) currentInline += text;
          return;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) return;

        const tag = child.tagName.toLowerCase();

        if (tag === "ul") {
          flushInline();
          Array.from(child.children).forEach((li) => {
            if (li.tagName.toLowerCase() === "li") {
              lines.push("- " + serializeBlockLine(li));
            }
          });
          return;
        }

        if (tag === "ol") {
          flushInline();
          let num = 1;
          Array.from(child.children).forEach((li) => {
            if (li.tagName.toLowerCase() === "li") {
              lines.push(`${num}. ` + serializeBlockLine(li));
              num += 1;
            }
          });
          return;
        }

        if (tag === "div" || tag === "p" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "blockquote") {
          flushInline();
          // Handle nested block elements if pasted
          const hasNestedBlocks = Array.from(child.children).some((c) =>
            ["div", "p", "ul", "ol"].includes(c.tagName.toLowerCase())
          );
          if (hasNestedBlocks) {
            walkBlockChildren(child);
          } else {
            lines.push(serializeBlockLine(child));
          }
          return;
        }

        if (tag === "br") {
          lines.push(currentInline);
          currentInline = "";
          return;
        }

        currentInline += serializeInlineNodes(child);
      });
    };

    walkBlockChildren(root);
    flushInline();

    // Trim trailing single sentinel empty line if editor is completely empty
    if (lines.length === 1 && lines[0] === "") return "";
    return lines.join("\n").replace(/\r\n/g, "\n");
  }

  function setEditorBodyTemplate(templateStr) {
    const val = String(templateStr || "");
    els.fieldBody.value = val;
    els.wysiwygEditor.innerHTML = templateToEditorHtml(val);
    updateBodyStats();
  }

  function setEditorMode(nextMode) {
    if (nextMode !== "visual" && nextMode !== "source") return;
    if (nextMode === editorMode) return;

    if (nextMode === "source") {
      // Visual -> Source
      els.fieldBody.value = editorDomToTemplate(els.wysiwygEditor);
      editorMode = "source";
      els.wysiwygWrap.classList.add("source-mode");
      els.btnModeVisual.classList.remove("active");
      els.btnModeSource.classList.add("active");
      els.fieldBody.focus();
    } else {
      // Source -> Visual
      els.wysiwygEditor.innerHTML = templateToEditorHtml(els.fieldBody.value);
      editorMode = "visual";
      els.wysiwygWrap.classList.remove("source-mode");
      els.btnModeSource.classList.remove("active");
      els.btnModeVisual.classList.add("active");
      els.wysiwygEditor.focus();
    }

    updateBodyStats();
    updateDirtyState();
  }
  function saveVisualRange() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (els.wysiwygEditor.contains(range.commonAncestorContainer)) {
      savedVisualRange = range.cloneRange();
    }
  }

  function restoreVisualRange() {
    els.wysiwygEditor.focus();
    const sel = window.getSelection();
    if (!sel) return null;

    if (savedVisualRange && els.wysiwygEditor.contains(savedVisualRange.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedVisualRange);
      return savedVisualRange;
    }

    const range = document.createRange();
    range.selectNodeContents(els.wysiwygEditor);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    savedVisualRange = range.cloneRange();
    return range;
  }

  function insertNodeAtVisualCursor(node, addTrailingSpace = true) {
    const range = restoreVisualRange();
    if (!range) return;

    range.deleteContents();
    range.insertNode(node);

    const afterRange = document.createRange();
    if (addTrailingSpace) {
      const space = document.createTextNode("\u00A0");
      node.after(space);
      afterRange.setStartAfter(space);
    } else {
      afterRange.setStartAfter(node);
    }
    afterRange.collapse(true);

    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(afterRange);
    }
    savedVisualRange = afterRange.cloneRange();
    updateBodyStats();
    updateDirtyState();
  }

  function insertTextInTextarea(textarea, text) {
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    const val = textarea.value;
    textarea.value = val.slice(0, start) + text + val.slice(end);
    const caret = start + text.length;
    textarea.focus();
    textarea.setSelectionRange(caret, caret);
    updateBodyStats();
    updateDirtyState();
  }

  function insertTokenAtCursor(rawToken) {
    if (!rawToken) return;
    if (editorMode === "source") {
      insertTextInTextarea(els.fieldBody, rawToken);
      return;
    }
    const pill = createPillElement(rawToken);
    if (pill) {
      insertNodeAtVisualCursor(pill, true);
    }
  }

  function wrapTextareaSelection(prefix, suffix, placeholder) {
    const ta = els.fieldBody;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? ta.value.length;
    const selected = ta.value.slice(start, end) || placeholder;
    const inserted = prefix + selected + suffix;
    ta.value = ta.value.slice(0, start) + inserted + ta.value.slice(end);
    ta.focus();
    const selStart = start + prefix.length;
    ta.setSelectionRange(selStart, selStart + selected.length);
    updateBodyStats();
    updateDirtyState();
  }

  function applyListInTextarea(ordered) {
    const ta = els.fieldBody;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? ta.value.length;
    const val = ta.value;
    const lineStart = val.lastIndexOf("\n", start - 1) + 1;
    const nextNewline = val.indexOf("\n", end);
    const lineEnd = nextNewline === -1 ? val.length : nextNewline;
    const block = val.slice(lineStart, lineEnd);
    const lines = block.split("\n");
    const formatted = lines
      .map((line, idx) => {
        const clean = line.replace(/^([-*]|\d+\.)\s+/, "");
        return ordered ? `${idx + 1}. ${clean}` : `- ${clean}`;
      })
      .join("\n");
    ta.value = val.slice(0, lineStart) + formatted + val.slice(lineEnd);
    ta.focus();
    ta.setSelectionRange(lineStart, lineStart + formatted.length);
    updateBodyStats();
    updateDirtyState();
  }

  function runFormattingCommand(cmd) {
    if (editorMode === "source") {
      if (cmd === "bold") wrapTextareaSelection("**", "**", "bold text");
      else if (cmd === "italic") wrapTextareaSelection("*", "*", "italic text");
      else if (cmd === "underline") wrapTextareaSelection("__", "__", "underlined text");
      else if (cmd === "ul") applyListInTextarea(false);
      else if (cmd === "ol") applyListInTextarea(true);
      return;
    }

    restoreVisualRange();
    if (cmd === "bold") document.execCommand("bold", false, null);
    else if (cmd === "italic") document.execCommand("italic", false, null);
    else if (cmd === "underline") document.execCommand("underline", false, null);
    else if (cmd === "ul") document.execCommand("insertUnorderedList", false, null);
    else if (cmd === "ol") document.execCommand("insertOrderedList", false, null);
    else if (cmd === "clear") {
      document.execCommand("removeFormat", false, null);
      document.execCommand("unlink", false, null);
    }

    saveVisualRange();
    updateToolbarActiveStates();
    updateBodyStats();
    updateDirtyState();
  }

  function updateToolbarActiveStates() {
    const cmdButtons = document.querySelectorAll(".editor-toolbar .tb-btn[data-cmd]");
    if (editorMode !== "visual") {
      cmdButtons.forEach((b) => b.classList.remove("active"));
      return;
    }
    const sel = window.getSelection();
    const inside = sel && sel.rangeCount > 0 && els.wysiwygEditor.contains(sel.anchorNode);
    if (!inside) {
      cmdButtons.forEach((b) => b.classList.remove("active"));
      return;
    }

    const map = {
      bold: "bold",
      italic: "italic",
      underline: "underline",
      ul: "insertUnorderedList",
      ol: "insertOrderedList"
    };
    cmdButtons.forEach((btn) => {
      const execName = map[btn.dataset.cmd];
      let active = false;
      try {
        active = execName ? document.queryCommandState(execName) : false;
      } catch {
        active = false;
      }
      btn.classList.toggle("active", active);
    });
  }

  // ---- Field Builder / Pill Editor Modal ----
  let selectedFieldType = "fill";

  function setFieldModalType(type) {
    selectedFieldType = type || "fill";
    const buttons = els.fieldTypeGrid.querySelectorAll(".field-type-btn");
    buttons.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.fieldType === selectedFieldType);
    });

    const showFallback = ["fill", "name", "note"].includes(selectedFieldType);
    const showOptions = selectedFieldType === "choice";
    const showToggle = selectedFieldType === "toggle";
    const showSync = ["fill", "name", "note"].includes(selectedFieldType);

    els.fmRowLabel.style.display = "flex";
    els.fmRowFallback.style.display = showFallback ? "flex" : "none";
    els.fmRowOptions.style.display = showOptions ? "flex" : "none";
    els.fmRowToggleText.style.display = showToggle ? "flex" : "none";
    els.fmRowToggleChecked.style.display = showToggle ? "inline-flex" : "none";
    els.fmRowSync.style.display = showSync ? "inline-flex" : "none";
    els.fmRowDateDefault.style.display = selectedFieldType === "datepick" ? "flex" : "none";
    if (!showSync) els.fmSync.checked = false;

    // Helpful contextual placeholder
    const placeholderMap = {
      fill: "e.g., Topic, Company, Action Item",
      name: "Optional (defaults to Name)",
      note: "e.g., Details, Summary, Extra Notes",
      choice: "e.g., Tone, Severity, Department",
      toggle: "e.g., Include recap offer",
      link: "Optional (e.g., Booking Link)",
      datepick: "e.g., Delivery date, Meeting day"
    };
    els.fmLabel.placeholder = placeholderMap[selectedFieldType] || "Field Name";
  }

  function openFieldModal({ pillEl = null, initialType = "fill" } = {}) {
    saveVisualRange();
    editingPillEl = pillEl;

    if (pillEl) {
      const info = parseTokenInfo(pillEl.dataset.token || "");
      els.fieldModalTitle.textContent = "Edit field";
      els.fieldModalSubmit.textContent = "Update field";
      // Legacy {{name}} fields open as a Text field labelled "Name"
      const isLegacyName = info.fieldType === "name";
      setFieldModalType(isLegacyName ? "fill" : info.fieldType || "fill");
      els.fmLabel.value = info.label || (isLegacyName ? "Name" : "");
      els.fmFallback.value = info.fallback || "";
      els.fmOptions.value = Array.isArray(info.options) ? info.options.join("\n") : "";
      els.fmToggleText.value = info.toggleText || "";
      els.fmToggleChecked.checked = Boolean(info.defaultChecked);
      els.fmSync.checked = Boolean(info.synced);
      setFmDateDefault(info.fieldType === "datepick" ? info.fallback : "today");
    } else {
      els.fieldModalTitle.textContent = "Add field";
      els.fieldModalSubmit.textContent = "Add field";
      setFieldModalType(initialType);
      els.fmLabel.value = "";
      els.fmFallback.value = "";
      els.fmOptions.value = "";
      els.fmToggleText.value = "";
      els.fmToggleChecked.checked = true;
      els.fmSync.checked = false;
      setFmDateDefault("today");
    }

    els.fieldModalBackdrop.classList.add("open");
    setTimeout(() => els.fmLabel.focus(), 10);
  }

  function closeFieldModal() {
    els.fieldModalBackdrop.classList.remove("open");
    editingPillEl = null;
  }

  function submitFieldModal() {
    const rawOpts = (els.fmOptions.value || "")
      .split(/\n|\|/)
      .map((s) => s.trim())
      .filter(Boolean);

    const token = buildTokenFromConfig({
      fieldType: selectedFieldType,
      label: els.fmLabel.value,
      fallback: els.fmFallback.value,
      options: rawOpts,
      toggleText: els.fmToggleText.value,
      defaultChecked: els.fmToggleChecked.checked,
      synced: els.fmSync.checked,
      dateDefault: els.fmDateDefault.value
    });

    if (editingPillEl && editingPillEl.parentNode) {
      const nextPill = createPillElement(token);
      if (nextPill) {
        editingPillEl.replaceWith(nextPill);
        updateBodyStats();
        updateDirtyState();
      }
      closeFieldModal();
      els.wysiwygEditor.focus();
      return;
    }

    closeFieldModal();
    insertTokenAtCursor(token);
  }

  function setFmDateDefault(rawWhen) {
    const when = String(rawWhen || "today").trim().toLowerCase();
    const exists = Array.from(els.fmDateDefault.options).some((o) => o.value === when);
    if (!exists && sbResolveWhen(new Date(), when)) {
      const opt = document.createElement("option");
      opt.value = when;
      opt.textContent = describeWhen(when).replace(/^./, (c) => c.toUpperCase());
      els.fmDateDefault.appendChild(opt);
    }
    els.fmDateDefault.value = exists || sbResolveWhen(new Date(), when) ? when : "today";
  }

  // ---- Date Options Modal (Show + When) ----
  let editingDatePillEl = null;

  function setDateModalWhen(rawWhen) {
    const when = String(rawWhen || "today").trim().toLowerCase().replace(/\s+/g, "");
    const isPreset = Array.from(els.dmWhen.options).some((o) => o.value === when && o.value !== "custom");
    if (isPreset) {
      els.dmWhen.value = when;
    } else {
      els.dmWhen.value = "custom";
      const m = when.match(/^([+-])(\d{1,4})(bd|d|w|m|y)$/);
      els.dmCustomDir.value = m ? m[1] : "+";
      els.dmCustomAmount.value = m ? m[2] : "1";
      els.dmCustomUnit.value = m ? m[3] : "d";
    }
  }

  function readDateModalWhen() {
    if (els.dmWhen.value !== "custom") return els.dmWhen.value;
    const n = Math.max(0, Math.min(999, parseInt(els.dmCustomAmount.value, 10) || 0));
    if (n === 0) return "today";
    return `${els.dmCustomDir.value}${n}${els.dmCustomUnit.value}`;
  }

  function buildDateToken(show, when) {
    if (when === "today" && show !== "daynum") return `{{${show}}}`;
    return `{{${show}@${when}}}`;
  }

  function updateDateModalPreview() {
    els.dmRowCustom.style.display = els.dmWhen.value === "custom" ? "flex" : "none";
    const show = els.dmShow.value;
    const target = sbResolveWhen(new Date(), readDateModalWhen());
    if (!target) {
      els.dmPreview.textContent = "Pick a valid date rule.";
      return;
    }
    const shown = sbFormatShow(target, show);
    const full = sbFormatDate(target, settings.dateFormat);
    const extra = ["day", "daynum", "month", "year"].includes(show) ? ` (${full})` : "";
    els.dmPreview.textContent = `Used right now, this shows: ${shown}${extra}. It's worked out again every time the shortcut expands.`;
  }

  function openDateModal({ pillEl = null, initialShow = "date" } = {}) {
    saveVisualRange();
    editingDatePillEl = pillEl;

    let show = initialShow;
    let when = "today";
    if (pillEl) {
      const info = parseTokenInfo(pillEl.dataset.token || "");
      show = info.dateShow || "date";
      when = info.dateWhen || "today";
    }
    const showExists = Array.from(els.dmShow.options).some((o) => o.value === show);
    els.dmShow.value = showExists ? show : "date";
    setDateModalWhen(when);

    els.dateModalTitle.textContent = pillEl ? "Edit date" : "Insert date";
    els.dateModalSubmit.textContent = pillEl ? "Update" : "Insert";
    updateDateModalPreview();
    els.dateModalBackdrop.classList.add("open");
    setTimeout(() => els.dmWhen.focus(), 10);
  }

  function closeDateModal() {
    els.dateModalBackdrop.classList.remove("open");
    editingDatePillEl = null;
  }

  function submitDateModal() {
    const when = readDateModalWhen();
    if (!sbResolveWhen(new Date(), when)) {
      showToast("Pick a valid date rule");
      return;
    }
    const token = buildDateToken(els.dmShow.value, when);

    if (editingDatePillEl && editingDatePillEl.parentNode) {
      const nextPill = createPillElement(token);
      if (nextPill) {
        editingDatePillEl.replaceWith(nextPill);
        updateBodyStats();
        updateDirtyState();
      }
      closeDateModal();
      els.wysiwygEditor.focus();
      return;
    }

    closeDateModal();
    insertTokenAtCursor(token);
  }

  // ---- Static Link Modal ----
  function openLinkModal() {
    saveVisualRange();

    let selectedText = "";
    if (editorMode === "visual") {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && els.wysiwygEditor.contains(sel.anchorNode)) {
        selectedText = sel.toString().trim();
      }
    } else {
      const ta = els.fieldBody;
      selectedText = ta.value.slice(ta.selectionStart || 0, ta.selectionEnd || 0).trim();
    }

    els.lmText.value = selectedText;
    els.lmUrl.value = "";
    els.linkModalBackdrop.classList.add("open");
    setTimeout(() => {
      if (selectedText) els.lmUrl.focus();
      else els.lmText.focus();
    }, 10);
  }

  function closeLinkModal() {
    els.linkModalBackdrop.classList.remove("open");
  }

  function submitLinkModal() {
    const safeUrl = sanitizeLinkUrl(els.lmUrl.value);
    if (!safeUrl) {
      showToast("Please enter a valid URL");
      els.lmUrl.focus();
      return;
    }
    const displayText = els.lmText.value.trim() || safeUrl;
    closeLinkModal();

    if (editorMode === "source") {
      insertTextInTextarea(els.fieldBody, `[${displayText}](${safeUrl})`);
      return;
    }

    const a = document.createElement("a");
    a.href = safeUrl;
    a.dataset.qeLink = "1";
    a.textContent = displayText;
    insertNodeAtVisualCursor(a, true);
  }

  // ---- Snippet CRUD ----
  function clearFormError() {
    els.formError.textContent = "";
  }

  function setFormError(msg) {
    els.formError.textContent = msg;
  }

  function selectSnippet(id, { skipDirtyCheck = false } = {}) {
    if (!skipDirtyCheck && id !== activeSnippetId && !confirmDiscardIfDirty()) {
      return;
    }
    const snippet = snippets.find((s) => s.id === id);
    if (!snippet) return;

    activeSnippetId = snippet.id;
    els.editorHeading.textContent = "Edit Shortcut";
    els.fieldLabel.value = snippet.label || "";
    els.fieldFolder.value = snippet.folder || "";
    els.fieldDescription.value = snippet.description || "";

    const parts = splitTrigger(snippet.trigger);
    updatePrefixLockUI(parts.prefix);
    els.fieldTrigger.value = parts.keyword;

    setEditorBodyTemplate(snippet.body || "");
    els.fieldEnabled.checked = snippet.enabled !== false;
    els.btnDelete.style.display = "inline-flex";
    els.btnDuplicate.style.display = "inline-flex";

    clearFormError();
    renderFolderSuggestions();
    renderNestList();
    renderList();
    captureEditorBaseline();
  }

  function handleCancelEdit() {
    if (activeSnippetId && snippets.some((s) => s.id === activeSnippetId)) {
      selectSnippet(activeSnippetId, { skipDirtyCheck: true });
    } else if (snippets.length > 0) {
      selectSnippet(snippets[0].id, { skipDirtyCheck: true });
    } else {
      startNewSnippet({ skipDirtyCheck: true });
    }
  }

  function startNewSnippet({ skipDirtyCheck = false } = {}) {
    if (!skipDirtyCheck && !confirmDiscardIfDirty()) {
      return;
    }
    activeSnippetId = null;
    els.editorHeading.textContent = "New Shortcut";
    els.fieldLabel.value = "";
    els.fieldFolder.value = "";
    els.fieldDescription.value = "";
    updatePrefixLockUI(settings.defaultPrefix ?? "/");
    els.fieldTrigger.value = "";
    setEditorBodyTemplate("");
    els.fieldEnabled.checked = true;
    els.btnDelete.style.display = "none";
    els.btnDuplicate.style.display = "none";

    clearFormError();
    renderFolderSuggestions();
    renderNestList();
    renderList();
    captureEditorBaseline();
    els.fieldLabel.focus();
  }

  function escapeRegexLiteral(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function updateNestedSnippetReferences(oldTrigger, newTrigger) {
    if (!oldTrigger || !newTrigger || oldTrigger === newTrigger) return 0;
    const pattern = new RegExp(`\\{\\{\\s*snippet\\s*:\\s*${escapeRegexLiteral(oldTrigger)}\\s*\\}\\}`, "gi");
    let updatedCount = 0;
    snippets = snippets.map((s) => {
      if (typeof s.body === "string" && pattern.test(s.body)) {
        updatedCount += 1;
        return { ...s, body: s.body.replace(pattern, `{{snippet:${newTrigger}}}`) };
      }
      return s;
    });
    return updatedCount;
  }

  async function handleSaveSnippet(e) {
    e.preventDefault();
    clearFormError();

    const label = els.fieldLabel.value.trim();
    const folder = els.fieldFolder.value.trim();
    const description = els.fieldDescription.value.trim();
    const { keyword, fullTrigger } = getComposedTrigger();
    const body = getCurrentBodyTemplate();
    const enabled = els.fieldEnabled.checked;

    if (!keyword) {
      setFormError("Please enter a trigger keyword.");
      els.fieldTrigger.focus();
      return;
    }
    if (/\s/.test(fullTrigger)) {
      setFormError("Triggers cannot contain spaces.");
      els.fieldTrigger.focus();
      return;
    }
    if (!body.trim()) {
      setFormError("Please enter snippet content.");
      if (editorMode === "visual") els.wysiwygEditor.focus();
      else els.fieldBody.focus();
      return;
    }

    const dup = snippets.find(
      (s) => s.id !== activeSnippetId && s.trigger.toLowerCase() === fullTrigger.toLowerCase()
    );
    if (dup) {
      setFormError(`Trigger "${fullTrigger}" is already used by "${dup.label || dup.trigger}".`);
      els.fieldTrigger.focus();
      return;
    }

    let updatedRefs = 0;
    if (activeSnippetId) {
      const idx = snippets.findIndex((s) => s.id === activeSnippetId);
      if (idx >= 0) {
        const prevTrigger = snippets[idx].trigger;
        snippets[idx] = {
          ...snippets[idx],
          label: label || fullTrigger,
          folder,
          description,
          trigger: fullTrigger,
          body,
          enabled
        };
        if (prevTrigger && prevTrigger !== fullTrigger) {
          updatedRefs = updateNestedSnippetReferences(prevTrigger, fullTrigger);
        }
      }
    } else {
      const newSnippet = {
        id: generateId(),
        label: label || fullTrigger,
        folder,
        description,
        trigger: fullTrigger,
        body,
        enabled
      };
      snippets.unshift(newSnippet);
      activeSnippetId = newSnippet.id;
    }

    await saveSnippets();
    els.editorHeading.textContent = "Edit Shortcut";
    els.btnDelete.style.display = "inline-flex";
    els.btnDuplicate.style.display = "inline-flex";
    renderFolderSuggestions();
    renderNestList();
    renderList();
    captureEditorBaseline();

    if (updatedRefs > 0) {
      showToast(`Saved · Updated ${updatedRefs} nested reference${updatedRefs === 1 ? "" : "s"}`);
    } else {
      showToast("Shortcut saved");
    }
  }

  async function handleDuplicateSnippet() {
    if (!activeSnippetId) return;
    const orig = snippets.find((s) => s.id === activeSnippetId);
    if (!orig) return;

    const existing = new Set(snippets.map((s) => (s.trigger || "").toLowerCase()));
    let suffix = 2;
    let candidate = `${orig.trigger}${suffix}`;
    while (existing.has(candidate.toLowerCase())) {
      suffix += 1;
      candidate = `${orig.trigger}${suffix}`;
    }

    const copy = {
      ...orig,
      id: generateId(),
      label: `${orig.label || orig.trigger} (Copy)`,
      trigger: candidate
    };
    const origIdx = snippets.findIndex((s) => s.id === orig.id);
    snippets.splice(origIdx + 1, 0, copy);
    await saveSnippets();
    selectSnippet(copy.id, { skipDirtyCheck: true });
    showToast(`Duplicated as ${candidate}`);
  }

  async function handleDeleteSnippet() {
    if (!activeSnippetId) return;
    const current = snippets.find((s) => s.id === activeSnippetId);
    if (!current) return;

    const confirmed = window.confirm(`Delete shortcut "${current.label || current.trigger}" (${current.trigger})?`);
    if (!confirmed) return;

    snippets = snippets.filter((s) => s.id !== activeSnippetId);
    await saveSnippets();

    if (snippets.length > 0) {
      selectSnippet(snippets[0].id, { skipDirtyCheck: true });
    } else {
      startNewSnippet({ skipDirtyCheck: true });
    }
    showToast("Shortcut deleted");
  }

  function bindEditorEvents() {
    els.searchInput.addEventListener("input", () => {
      searchQuery = els.searchInput.value;
      renderList();
    });

    els.btnNew.addEventListener("click", () => startNewSnippet());
    els.btnDuplicate.addEventListener("click", handleDuplicateSnippet);
    els.btnDelete.addEventListener("click", handleDeleteSnippet);
    els.btnCancel.addEventListener("click", handleCancelEdit);
    els.snippetForm.addEventListener("submit", handleSaveSnippet);

    // Track dirty state on metadata fields
    [els.fieldLabel, els.fieldFolder, els.fieldDescription, els.fieldTrigger].forEach((el) => {
      el.addEventListener("input", () => {
        clearFormError();
        updateDirtyState();
      });
    });
    els.fieldEnabled.addEventListener("change", updateDirtyState);

    els.fieldPrefix.addEventListener("change", () => {
      updatePrefixLockUI(els.fieldPrefix.value);
      clearFormError();
      updateDirtyState();
    });

    // Mode switch
    els.btnModeVisual.addEventListener("click", () => setEditorMode("visual"));
    els.btnModeSource.addEventListener("click", () => setEditorMode("source"));

    // Raw source editor
    els.fieldBody.addEventListener("input", () => {
      updateBodyStats();
      updateDirtyState();
    });

    // WYSIWYG editor events
    els.wysiwygEditor.addEventListener("input", () => {
      saveVisualRange();
      updateBodyStats();
      updateDirtyState();
    });

    els.wysiwygEditor.addEventListener("keyup", () => {
      saveVisualRange();
      updateToolbarActiveStates();
    });

    els.wysiwygEditor.addEventListener("mouseup", () => {
      saveVisualRange();
      updateToolbarActiveStates();
    });

    els.wysiwygEditor.addEventListener("click", (e) => {
      const removeBtn = e.target.closest("[data-pill-remove]");
      if (removeBtn) {
        e.preventDefault();
        e.stopPropagation();
        const pill = removeBtn.closest(".qe-pill");
        if (pill) {
          pill.remove();
          updateBodyStats();
          updateDirtyState();
          els.wysiwygEditor.focus();
        }
        return;
      }

      const pill = e.target.closest(".qe-pill");
      if (pill) {
        e.preventDefault();
        if (pill.dataset.editable === "1") {
          openFieldModal({ pillEl: pill });
        } else if (pill.dataset.dateEditable === "1") {
          openDateModal({ pillEl: pill });
        } else {
          showToast(`${pill.dataset.token} (static variable)`);
        }
        return;
      }

      const anchor = e.target.closest("a");
      if (anchor && (e.ctrlKey || e.metaKey)) {
        window.open(anchor.href, "_blank", "noopener");
      }
    });

    // Clean plain-text paste that turns pasted {{...}} tokens into pills
    els.wysiwygEditor.addEventListener("paste", (e) => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData("text/plain");
      if (!text) return;

      const lines = text.replace(/\r\n/g, "\n").split("\n");
      const html = lines.map((line) => renderInlineTemplateToHtml(line)).join("<br>");
      document.execCommand("insertHTML", false, html);
      saveVisualRange();
      updateBodyStats();
      updateDirtyState();
    });

    // Formatting toolbar buttons
    document.querySelectorAll(".editor-toolbar .tb-btn[data-cmd]").forEach((btn) => {
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault(); // Preserve selection in editor
      });
      btn.addEventListener("click", () => {
        runFormattingCommand(btn.dataset.cmd);
      });
    });

    els.btnTbLink.addEventListener("mousedown", (e) => e.preventDefault());
    els.btnTbLink.addEventListener("click", openLinkModal);

    // Insert panel: fill-in chips, variables, and nested shortcuts
    if (els.insertPanel) {
      els.insertPanel.addEventListener("mousedown", (e) => {
        if (e.target.closest("button")) e.preventDefault(); // Keep the editor selection
      });
      els.insertPanel.addEventListener("click", (e) => {
        const fieldBtn = e.target.closest("[data-open-field]");
        if (fieldBtn) {
          openFieldModal({ initialType: fieldBtn.dataset.openField });
          return;
        }
        const dateBtn = e.target.closest("[data-open-date]");
        if (dateBtn) {
          openDateModal({ initialShow: dateBtn.dataset.openDate });
          return;
        }
        const item = e.target.closest("[data-insert-token]");
        if (item) insertTokenAtCursor(item.dataset.insertToken);
      });
    }

    // Field builder modal events
    els.fieldTypeGrid.addEventListener("click", (e) => {
      const btn = e.target.closest(".field-type-btn");
      if (!btn) return;
      setFieldModalType(btn.dataset.fieldType);
    });

    els.fieldModalClose.addEventListener("click", closeFieldModal);
    els.fieldModalCancel.addEventListener("click", closeFieldModal);
    els.fieldModalSubmit.addEventListener("click", submitFieldModal);
    els.fieldModalBackdrop.addEventListener("click", (e) => {
      if (e.target === els.fieldModalBackdrop) closeFieldModal();
    });

    // Link modal events
    els.linkModalClose.addEventListener("click", closeLinkModal);
    els.linkModalCancel.addEventListener("click", closeLinkModal);
    els.linkModalSubmit.addEventListener("click", submitLinkModal);
    els.linkModalBackdrop.addEventListener("click", (e) => {
      if (e.target === els.linkModalBackdrop) closeLinkModal();
    });
    // Date options modal events
    els.dateModalClose.addEventListener("click", closeDateModal);
    els.dateModalCancel.addEventListener("click", closeDateModal);
    els.dateModalSubmit.addEventListener("click", submitDateModal);
    els.dateModalBackdrop.addEventListener("click", (e) => {
      if (e.target === els.dateModalBackdrop) closeDateModal();
    });
    [els.dmShow, els.dmWhen, els.dmCustomUnit, els.dmCustomDir].forEach((sel) => {
      sel.addEventListener("change", updateDateModalPreview);
    });
    els.dmCustomAmount.addEventListener("input", updateDateModalPreview);
    els.dmCustomAmount.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitDateModal();
      }
    });

    els.lmSwitchDynamic.addEventListener("click", () => {
      closeLinkModal();
      openFieldModal({ initialType: "link" });
    });

    // Enter key submits single-line modal inputs
    [els.fmLabel, els.fmFallback].forEach((input) => {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          submitFieldModal();
        }
      });
    });
    [els.lmText, els.lmUrl].forEach((input) => {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          submitLinkModal();
        }
      });
    });

    // Global keyboard shortcuts

    document.addEventListener("selectionchange", () => {
      if (editorMode === "visual") {
        saveVisualRange();
        updateToolbarActiveStates();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (els.fieldModalBackdrop.classList.contains("open")) {
          closeFieldModal();
          return;
        }
        if (els.linkModalBackdrop.classList.contains("open")) {
          closeLinkModal();
          return;
        }
        if (els.dateModalBackdrop.classList.contains("open")) {
          closeDateModal();
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        const shortcutsActive = els.viewPanels.shortcuts.classList.contains("active");
        if (shortcutsActive) {
          e.preventDefault();
          els.snippetForm.requestSubmit();
        }
      }
    });
  }
  function normalizeSiteDomain(raw) {
    let val = String(raw || "").trim().toLowerCase();
    if (!val) return "";
    val = val.replace(/^https?:\/\//, "");
    val = val.split(/[/?#]/)[0];
    val = val.replace(/:\d+$/, "");
    val = val.replace(/^www\./, "");
    return val;
  }

  function renderDisabledSites() {
    if (!els.disabledSitesList) return;
    els.disabledSitesList.innerHTML = "";
    const sites = Array.isArray(settings.disabledSites) ? settings.disabledSites : [];

    if (sites.length === 0) {
      const empty = document.createElement("span");
      empty.className = "sites-empty";
      empty.textContent = "No paused websites. QuickExpand is active on all sites.";
      els.disabledSitesList.appendChild(empty);
      return;
    }

    sites.forEach((site) => {
      const chip = document.createElement("span");
      chip.className = "site-chip";

      const name = document.createElement("span");
      name.textContent = site;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "site-chip-remove";
      btn.title = `Resume on ${site}`;
      btn.setAttribute("aria-label", `Remove ${site}`);
      btn.textContent = "×";
      btn.addEventListener("click", async () => {
        settings.disabledSites = (settings.disabledSites || []).filter((s) => s !== site);
        await saveSettings();
        renderDisabledSites();
        showToast(`Resumed on ${site}`);
      });

      chip.append(name, btn);
      els.disabledSitesList.appendChild(chip);
    });
  }

  function syncSettingsUI() {
    const enabled = settings.enabled !== false;
    els.globalEnabled.checked = enabled;
    els.globalEnabledText.textContent = enabled ? "Enabled" : "Paused";

    els.settingDefaultPrefix.value = settings.defaultPrefix ?? "/";
    els.settingTriggerMode.value = settings.triggerMode || "immediate";
    els.settingDateFormat.value = settings.dateFormat || "YYYY-MM-DD";
    els.settingTimeFormat.value = settings.timeFormat || "12h";
    els.settingCaseSensitive.checked = Boolean(settings.caseSensitive);
    els.settingUndoBackspace.checked = settings.undoOnBackspace !== false;

    renderDisabledSites();
  }

  async function addDisabledSite() {
    const domain = normalizeSiteDomain(els.settingDisabledSiteInput.value);
    if (!domain) {
      showToast("Enter a domain like github.com");
      els.settingDisabledSiteInput.focus();
      return;
    }

    const current = Array.isArray(settings.disabledSites) ? settings.disabledSites : [];
    if (current.includes(domain)) {
      showToast(`${domain} is already paused`);
      els.settingDisabledSiteInput.value = "";
      return;
    }

    settings.disabledSites = [...current, domain].sort();
    els.settingDisabledSiteInput.value = "";
    await saveSettings();
    renderDisabledSites();
    showToast(`Paused on ${domain}`);
  }

  function bindSettingsControls() {
    els.globalEnabled.addEventListener("change", async () => {
      settings.enabled = els.globalEnabled.checked;
      els.globalEnabledText.textContent = settings.enabled ? "Enabled" : "Paused";
      await saveSettings();
      showToast(settings.enabled ? "QuickExpand enabled" : "QuickExpand paused globally");
    });

    els.settingDefaultPrefix.addEventListener("change", async () => {
      settings.defaultPrefix = els.settingDefaultPrefix.value;
      await saveSettings();
      if (!activeSnippetId) {
        updatePrefixLockUI(settings.defaultPrefix);
      }
      showToast("Default prefix updated");
    });

    els.settingTriggerMode.addEventListener("change", async () => {
      settings.triggerMode = els.settingTriggerMode.value;
      await saveSettings();
      showToast("Trigger behavior updated");
    });

    els.settingDateFormat.addEventListener("change", async () => {
      settings.dateFormat = els.settingDateFormat.value;
      await saveSettings();
      showToast("Date format updated");
    });

    els.settingTimeFormat.addEventListener("change", async () => {
      settings.timeFormat = els.settingTimeFormat.value;
      await saveSettings();
      showToast("Time format updated");
    });

    els.settingCaseSensitive.addEventListener("change", async () => {
      settings.caseSensitive = els.settingCaseSensitive.checked;
      await saveSettings();
      showToast("Case sensitivity updated");
    });

    els.settingUndoBackspace.addEventListener("change", async () => {
      settings.undoOnBackspace = els.settingUndoBackspace.checked;
      await saveSettings();
      showToast("Undo setting updated");
    });

    els.btnAddDisabledSite.addEventListener("click", addDisabledSite);
    els.settingDisabledSiteInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addDisabledSite();
      }
    });
  }

  function bindImportExport() {
    els.btnExport.addEventListener("click", () => {
      const payload = {
        version: 2,
        exportedAt: new Date().toISOString(),
        settings,
        snippets
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `quickexpand-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`Exported ${snippets.length} shortcuts`);
    });

    els.btnImport.addEventListener("click", () => {
      els.importFile.value = "";
      els.importFile.click();
    });

    els.importFile.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;

      try {
        const text = await file.text();
        const data = JSON.parse(text);
        const importedSnippets = Array.isArray(data) ? data : data.snippets;

        if (!Array.isArray(importedSnippets)) {
          showToast("Invalid backup file format");
          return;
        }

        const cleaned = importedSnippets
          .filter((item) => item && typeof item.trigger === "string" && item.trigger.trim())
          .map((item) => ({
            id: typeof item.id === "string" && item.id ? item.id : generateId(),
            label: typeof item.label === "string" && item.label.trim() ? item.label.trim() : item.trigger.trim(),
            folder: typeof item.folder === "string" ? item.folder.trim() : "",
            description: typeof item.description === "string" ? item.description.trim() : "",
            trigger: item.trigger.trim(),
            body: typeof item.body === "string" ? item.body : "",
            enabled: item.enabled !== false
          }));

        if (cleaned.length === 0) {
          showToast("No valid shortcuts found in file");
          return;
        }

        // Merge by trigger (new overwrites matching trigger, keeps existing unique ones)
        const byTrigger = new Map();
        snippets.forEach((s) => byTrigger.set(s.trigger.toLowerCase(), s));
        cleaned.forEach((s) => byTrigger.set(s.trigger.toLowerCase(), s));
        snippets = Array.from(byTrigger.values());

        if (data && data.settings && typeof data.settings === "object") {
          settings = { ...DEFAULT_SETTINGS, ...settings, ...data.settings };
          await saveSettings();
          syncSettingsUI();
        }

        await saveSnippets();
        renderList();
        renderFolderSuggestions();
        renderNestList();
        if (snippets.length > 0) {
          selectSnippet(snippets[0].id, { skipDirtyCheck: true });
        }
        showToast(`Imported ${cleaned.length} shortcuts`);
      } catch (err) {
        showToast("Failed to read JSON file");
      }
    });
  }
  // ---- Sandbox Expansion Engine (matches content.js behavior inside Options) ----
  const SB_DELIMITER_REGEX = /^[\s.,!?;:)\]]$/;
  const SB_BOUNDARY_CHARS = new Set([" ", "\t", "\n", "\r", "(", "[", "{", "\"", "'", "`", "\u00A0"]);
  const SB_MAX_NESTING_DEPTH = 10;
  let sbModalOpen = false;
  let sbPaletteOpen = false;
  let sbLastExpansion = null;

  function sbPad2(n) {
    return String(n).padStart(2, "0");
  }

  function sbFormatDate(date, format) {
    const yyyy = date.getFullYear();
    const mm = sbPad2(date.getMonth() + 1);
    const dd = sbPad2(date.getDate());
    const monthsLong = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];
    const monthsShort = [
      "Jan", "Feb", "Mar", "Apr", "May", "Jun",
      "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
    ];
    switch (format) {
      case "MM/DD/YYYY":
        return `${mm}/${dd}/${yyyy}`;
      case "DD/MM/YYYY":
        return `${dd}/${mm}/${yyyy}`;
      case "LONG":
      case "MMMM D, YYYY":
        return `${monthsLong[date.getMonth()]} ${date.getDate()}, ${yyyy}`;
      case "MMM D, YYYY":
        return `${monthsShort[date.getMonth()]} ${date.getDate()}, ${yyyy}`;
      case "YYYY-MM-DD":
      default:
        return `${yyyy}-${mm}-${dd}`;
    }
  }

  function sbFormatTime(date, timeFormat) {
    const hours24 = date.getHours();
    const mins = sbPad2(date.getMinutes());
    if (timeFormat === "24h") return `${sbPad2(hours24)}:${mins}`;
    const period = hours24 >= 12 ? "PM" : "AM";
    const hours12 = hours24 % 12 || 12;
    return `${hours12}:${mins} ${period}`;
  }

  function sbApplyDateOffset(baseDate, sign, amount, unit) {
    const d = new Date(baseDate.getTime());
    const delta = (sign === "-" ? -1 : 1) * Number(amount);
    if (unit === "d") d.setDate(d.getDate() + delta);
    else if (unit === "w") d.setDate(d.getDate() + delta * 7);
    else if (unit === "bd") return sbAddBusinessDays(d, delta);
    else if (unit === "m" || unit === "y") {
      // Clamp to the last day of the target month (31 Jan + 1 month = 28/29 Feb)
      const months = unit === "m" ? delta : delta * 12;
      const dayOfMonth = d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + months);
      const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(dayOfMonth, lastDay));
    }
    return d;
  }

  function sbAddBusinessDays(baseDate, count) {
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

  // Relative date rules (mirrors content.js resolveWhen): today | tomorrow | yesterday |
  // next-mon..next-sun | +3d | -2d | +3bd | +1w | +1m | +1y
  function sbResolveWhen(now, rawWhen) {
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
      const target = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(m[1]);
      const diff = ((target - base.getDay() + 7) % 7) || 7;
      base.setDate(base.getDate() + diff);
      return base;
    }
    return sbApplyDateOffset(base, m[2], m[3], m[4]);
  }

  function sbFormatShow(date, show) {
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const months = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];
    switch (show) {
      case "iso_date":
        return sbFormatDate(date, "YYYY-MM-DD");
      case "day":
        return days[date.getDay()];
      case "daynum":
        return String(date.getDate());
      case "month":
        return months[date.getMonth()];
      case "year":
        return String(date.getFullYear());
      case "datetime":
        return `${sbFormatDate(date, settings.dateFormat)} ${sbFormatTime(date, settings.timeFormat)}`;
      case "date":
      default:
        return sbFormatDate(date, settings.dateFormat);
    }
  }

  function sbParseIsoLocal(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || "").trim());
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  }

  function sbDefaultPickDateIso(whenRule) {
    const d = sbResolveWhen(new Date(), whenRule) || new Date();
    return sbFormatDate(d, "YYYY-MM-DD");
  }

  function describeWhen(rawWhen) {
    const when = String(rawWhen || "today").trim().toLowerCase().replace(/\s+/g, "");
    if (when === "today" || when === "tomorrow" || when === "yesterday") return when;
    const dayNames = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };
    const nextMatch = when.match(/^next-(sun|mon|tue|wed|thu|fri|sat)$/);
    if (nextMatch) return `next ${dayNames[nextMatch[1]]}`;
    const m = when.match(/^([+-])(\d{1,4})(bd|d|w|m|y)$/);
    if (!m) return when;
    const n = Number(m[2]);
    const unitNames = { d: "day", bd: "business day", w: "week", m: "month", y: "year" };
    const unit = unitNames[m[3]] + (n === 1 ? "" : "s");
    return m[1] === "-" ? `${n} ${unit} ago` : `in ${n} ${unit}`;
  }

  function sbFindSnippetByTrigger(trigger) {
    const target = String(trigger || "").trim();
    if (!target) return null;
    if (settings.caseSensitive) {
      return snippets.find((s) => s.trigger === target) || null;
    }
    const lower = target.toLowerCase();
    return snippets.find((s) => (s.trigger || "").toLowerCase() === lower) || null;
  }

  function sbResolveNestedSnippets(body, rootTrigger, visited = new Set(), depth = 0) {
    if (depth >= SB_MAX_NESTING_DEPTH) return body;
    const seen = new Set(visited);
    if (rootTrigger) seen.add(rootTrigger.toLowerCase());

    return String(body || "").replace(/\{\{\s*snippet\s*:\s*([^}]+?)\s*\}\}/gi, (match, ref) => {
      const targetTrigger = ref.trim();
      const key = targetTrigger.toLowerCase();
      if (!targetTrigger || seen.has(key)) return "";
      const found = sbFindSnippetByTrigger(targetTrigger);
      if (!found || found.enabled === false) return "";
      const nextSeen = new Set(seen);
      nextSeen.add(key);
      return sbResolveNestedSnippets(found.body || "", found.trigger, nextSeen, depth + 1);
    });
  }

  function sbResolveStaticVariables(template, now, clipboardText = "") {
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const months = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];

    return String(template || "").replace(/\{\{\s*([^}]+?)\s*\}\}/g, (match, rawInner) => {
      const inner = rawInner.trim();
      const lower = inner.toLowerCase();

      const relMatch = lower.match(/^(date|iso_date|day|daynum|month|year|datetime)\s*@\s*([a-z0-9+-]+)$/);
      if (relMatch) {
        const target = sbResolveWhen(now, relMatch[2]);
        return target ? sbFormatShow(target, relMatch[1]) : match;
      }
      if (lower === "daynum") return String(now.getDate());
      if (lower === "date") return sbFormatDate(now, settings.dateFormat);
      if (lower === "iso_date") return sbFormatDate(now, "YYYY-MM-DD");
      const offsetMatch = inner.match(/^date\s*([+-])\s*(\d+)\s*([dwmy])$/i);
      if (offsetMatch) {
        const shifted = sbApplyDateOffset(now, offsetMatch[1], offsetMatch[2], offsetMatch[3].toLowerCase());
        return sbFormatDate(shifted, settings.dateFormat);
      }
      if (lower === "time") return sbFormatTime(now, settings.timeFormat);
      if (lower === "time_12") return sbFormatTime(now, "12h");
      if (lower === "time_24") return sbFormatTime(now, "24h");
      if (lower === "datetime") {
        return `${sbFormatDate(now, settings.dateFormat)} ${sbFormatTime(now, settings.timeFormat)}`;
      }
      if (lower === "day") return days[now.getDay()];
      if (lower === "month") return months[now.getMonth()];
      if (lower === "year") return String(now.getFullYear());
      if (lower === "timestamp") return String(Math.floor(now.getTime() / 1000));
      if (lower === "clipboard") return clipboardText;
      if (lower === "url") return window.location.href;
      if (lower === "title") return document.title;
      return match;
    });
  }

  function sbParseInteractiveOccurrences(template) {
    const occurrences = [];
    let indepCount = 0;
    const regex = /\{\{((?:[^{}]|\{\{[^{}]*\}\})+?)\}\}/g;
    let m;

    while ((m = regex.exec(template)) !== null) {
      const raw = m[0];
      const info = parseTokenInfo(raw);
      if (!info.editable) continue;

      let fieldKey;
      if (info.synced) {
        fieldKey = `sync::${info.fieldType}::${(info.label || info.displayLabel || "").toLowerCase()}`;
      } else {
        indepCount += 1;
        fieldKey = `indep::${indepCount}`;
      }

      occurrences.push({
        index: m.index,
        length: raw.length,
        raw,
        fieldKey,
        fieldType: info.fieldType,
        synced: info.synced,
        label: info.label || info.displayLabel || "Field",
        fallback: info.fallback || "",
        options: info.options || [],
        toggleText: info.toggleText || "",
        defaultChecked: Boolean(info.defaultChecked)
      });
    }

    return occurrences;
  }

  function sbApplyFieldValues(template, occurrences, valuesByKey) {
    if (!occurrences.length) return template;
    let out = "";
    let lastIdx = 0;

    occurrences.forEach((occ) => {
      out += template.slice(lastIdx, occ.index);
      const val = valuesByKey[occ.fieldKey];

      if (occ.fieldType === "toggle") {
        out += val ? occ.toggleText : "";
      } else if (occ.fieldType === "datepick") {
        const iso = typeof val === "string" && val ? val : sbDefaultPickDateIso(occ.fallback);
        const picked = sbParseIsoLocal(iso);
        out += picked ? sbFormatDate(picked, settings.dateFormat) : "";
      } else if (occ.fieldType === "link") {
        const url = val && val.url ? sanitizeLinkUrl(val.url) : "";
        const text = val && val.text ? val.text.trim() : "";
        if (url) {
          out += `[${text || url}](${url})`;
        } else if (text) {
          out += text;
        } else if (occ.fallback) {
          out += occ.fallback;
        }
      } else {
        const str = typeof val === "string" ? val : "";
        out += str !== "" ? str : occ.fallback;
      }

      lastIdx = occ.index + occ.length;
    });

    out += template.slice(lastIdx);
    return out;
  }

  function sbTemplateToPlainText(str) {
    let text = String(str || "");
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => (label === url ? url : `${label} (${url})`));
    text = text.replace(/\*\*([^*\n]+?)\*\*/g, "$1");
    text = text.replace(/__([^_\n]+?)__/g, "$1");
    text = text.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1$2");
    return text;
  }

  function sbRenderInlineRichHtml(line, cursorMarkerId) {
    const placeholders = [];
    const stash = (html) => {
      const idx = placeholders.length;
      placeholders.push(html);
      return `\uE000R${idx}\uE001`;
    };

    let work = String(line || "");
    if (cursorMarkerId) {
      work = work.replace(/\{\{\s*cursor\s*\}\}/i, () =>
        stash(`<span id="${cursorMarkerId}" data-qe-cursor="1"></span>`)
      );
    }

    work = escapeHtml(work);

    work = work.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, url) => {
      const safe = sanitizeLinkUrl(url);
      if (!safe) return text;
      return stash(`<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${text}</a>`);
    });

    work = work.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
    work = work.replace(/__([^_\n]+?)__/g, "<u>$1</u>");
    work = work.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");

    return work.replace(/\uE000R(\d+)\uE001/g, (_, idx) => placeholders[Number(idx)] || "");
  }

  function sbTemplateToRichHtml(template, cursorMarkerId) {
    const normalized = String(template || "").replace(/\r\n/g, "\n");
    const lines = normalized.split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      if (/^[-*]\s+/.test(lines[i])) {
        const items = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
          items.push(`<li>${sbRenderInlineRichHtml(lines[i].replace(/^[-*]\s+/, ""), cursorMarkerId)}</li>`);
          i += 1;
        }
        out.push(`<ul>${items.join("")}</ul>`);
        continue;
      }

      if (/^\d+\.\s+/.test(lines[i])) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${sbRenderInlineRichHtml(lines[i].replace(/^\d+\.\s+/, ""), cursorMarkerId)}</li>`);
          i += 1;
        }
        out.push(`<ol>${items.join("")}</ol>`);
        continue;
      }

      out.push(sbRenderInlineRichHtml(lines[i], cursorMarkerId));
      if (i < lines.length - 1 && !/^[-*]\s+/.test(lines[i + 1]) && !/^\d+\.\s+/.test(lines[i + 1])) {
        out.push("<br>");
      }
      i += 1;
    }

    return out.join("");
  }

  function sbFindMatchingSnippet(textBeforeCaret) {
    if (!textBeforeCaret) return null;
    const isDelimiterMode = settings.triggerMode === "delimiter";
    let delimiterChar = "";
    let candidateText = textBeforeCaret;

    if (isDelimiterMode) {
      const lastChar = textBeforeCaret.slice(-1);
      if (!SB_DELIMITER_REGEX.test(lastChar)) return null;
      delimiterChar = lastChar;
      candidateText = textBeforeCaret.slice(0, -1);
    }

    const active = snippets
      .filter((s) => s.enabled !== false && s.trigger)
      .sort((a, b) => b.trigger.length - a.trigger.length);

    for (const snippet of active) {
      const trigger = snippet.trigger;
      if (candidateText.length < trigger.length) continue;
      const tail = candidateText.slice(-trigger.length);
      const matched = settings.caseSensitive
        ? tail === trigger
        : tail.toLowerCase() === trigger.toLowerCase();
      if (!matched) continue;

      const prevIdx = candidateText.length - trigger.length - 1;
      if (prevIdx >= 0 && !SB_BOUNDARY_CHARS.has(candidateText[prevIdx])) {
        continue;
      }

      return {
        snippet,
        matchedTrigger: tail,
        delimiterChar,
        replaceLength: tail.length + delimiterChar.length
      };
    }

    return null;
  }

  async function sbReadClipboardSafe() {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        return await navigator.clipboard.readText();
      }
    } catch {
      // Clipboard permission not available
    }
    return "";
  }

  function sbApplyInTextarea(ta, replaceLength, finalTemplate, delimiterChar, matchedTrigger) {
    const end = ta.selectionStart ?? ta.value.length;
    const start = Math.max(0, end - replaceLength);
    const prevValue = ta.value;
    const prevCaret = end;

    const plainWithCursor = sbTemplateToPlainText(finalTemplate);
    const cursorIdx = plainWithCursor.search(/\{\{\s*cursor\s*\}\}/i);
    const cleanText = plainWithCursor.replace(/\{\{\s*cursor\s*\}\}/gi, "") + delimiterChar;

    ta.value = prevValue.slice(0, start) + cleanText + prevValue.slice(end);
    const newCaret = cursorIdx >= 0 ? start + cursorIdx : start + cleanText.length;
    ta.focus();
    ta.setSelectionRange(newCaret, newCaret);

    sbLastExpansion = {
      type: "textarea",
      el: ta,
      prevValue,
      prevCaret,
      expectedValue: ta.value,
      expectedCaret: newCaret,
      trigger: matchedTrigger
    };
  }

  function sbApplyInContentEditable(ce, range, replaceLength, finalTemplate, delimiterChar, matchedTrigger) {
    const prevHtml = ce.innerHTML;
    ce.focus();

    const sel = window.getSelection();
    if (!sel) return;

    const r = range ? range.cloneRange() : (sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null);
    if (!r) return;

    // Delete matched trigger backwards from the current text node
    if (replaceLength > 0 && r.startContainer.nodeType === Node.TEXT_NODE) {
      const startOff = Math.max(0, r.startOffset - replaceLength);
      r.setStart(r.startContainer, startOff);
      r.deleteContents();
    } else {
      r.deleteContents();
    }

    const markerId = "qe-sb-cursor-" + Date.now();
    const hasCursorToken = /\{\{\s*cursor\s*\}\}/i.test(finalTemplate);
    const html = sbTemplateToRichHtml(finalTemplate + delimiterChar, hasCursorToken ? markerId : null);

    const frag = r.createContextualFragment(html);
    const lastNode = frag.lastChild;
    r.insertNode(frag);

    const marker = hasCursorToken ? ce.querySelector(`#${markerId}`) : null;
    const nextRange = document.createRange();
    if (marker) {
      nextRange.setStartBefore(marker);
      nextRange.collapse(true);
      marker.remove();
    } else if (lastNode) {
      nextRange.setStartAfter(lastNode);
      nextRange.collapse(true);
    } else {
      nextRange.selectNodeContents(ce);
      nextRange.collapse(false);
    }

    sel.removeAllRanges();
    sel.addRange(nextRange);

    sbLastExpansion = {
      type: "ce",
      el: ce,
      prevHtml,
      expectedHtml: ce.innerHTML,
      trigger: matchedTrigger
    };
  }

  function trySandboxUndo(e) {
    if (!settings.undoOnBackspace || !sbLastExpansion) return false;
    const target = e.target;

    if (sbLastExpansion.type === "textarea" && target === sbLastExpansion.el) {
      if (
        target.value === sbLastExpansion.expectedValue &&
        target.selectionStart === sbLastExpansion.expectedCaret &&
        target.selectionEnd === sbLastExpansion.expectedCaret
      ) {
        e.preventDefault();
        target.value = sbLastExpansion.prevValue;
        target.setSelectionRange(sbLastExpansion.prevCaret, sbLastExpansion.prevCaret);
        const trig = sbLastExpansion.trigger;
        sbLastExpansion = null;
        showToast(`Undid ${trig}`);
        return true;
      }
    }

    if (sbLastExpansion.type === "ce" && (target === sbLastExpansion.el || sbLastExpansion.el.contains(target))) {
      if (sbLastExpansion.el.innerHTML === sbLastExpansion.expectedHtml) {
        e.preventDefault();
        sbLastExpansion.el.innerHTML = sbLastExpansion.prevHtml;
        const r = document.createRange();
        r.selectNodeContents(sbLastExpansion.el);
        r.collapse(false);
        const sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(r);
        }
        const trig = sbLastExpansion.trigger;
        sbLastExpansion = null;
        showToast(`Undid ${trig}`);
        return true;
      }
    }

    sbLastExpansion = null;
    return false;
  }
  // ---- Sandbox Inline Mad Libs Prompt Modal & Split-Pane Command Palette ----
  function sbOpenPromptModal(snippet, staticResolvedTemplate, occurrences) {
    return new Promise((resolve) => {
      sbModalOpen = true;

      // Initial values per fieldKey
      const values = {};
      occurrences.forEach((occ) => {
        if (occ.fieldKey in values) return;
        if (occ.fieldType === "toggle") {
          values[occ.fieldKey] = Boolean(occ.defaultChecked);
        } else if (occ.fieldType === "choice") {
          values[occ.fieldKey] = occ.options[0] || "";
        } else if (occ.fieldType === "link") {
          values[occ.fieldKey] = { text: "", url: "" };
        } else if (occ.fieldType === "datepick") {
          values[occ.fieldKey] = sbDefaultPickDateIso(occ.fallback);
        } else {
          values[occ.fieldKey] = "";
        }
      });

      const backdrop = document.createElement("div");
      backdrop.className = "modal-backdrop open";
      backdrop.style.zIndex = "3200";

      const card = document.createElement("div");
      card.className = "modal-card";
      card.style.maxWidth = "640px";

      const header = document.createElement("div");
      header.className = "modal-header";
      header.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <h3 style="margin:0;font-size:15px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(snippet.label || snippet.trigger)}</h3>
          <span class="trigger-badge">${escapeHtml(snippet.trigger)}</span>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-sb-close="1" aria-label="Close">✕</button>
      `;

      const bodyWrap = document.createElement("div");
      bodyWrap.className = "modal-body";
      bodyWrap.style.maxHeight = "66vh";
      bodyWrap.style.overflowY = "auto";
      bodyWrap.style.gap = "12px";

      const hint = document.createElement("div");
      hint.className = "help-hint";
      hint.textContent = "Fill in the highlighted blanks directly in context · Synced fields update together · Ctrl+Enter to insert";

      const docBox = document.createElement("div");
      docBox.style.cssText =
        "background:#fafafa;border:1px solid #e4e4e7;border-radius:8px;padding:16px 18px;" +
        "font-size:14px;line-height:1.85;color:#09090b;white-space:pre-wrap;word-break:break-word;";

      // Group controls by fieldKey so synced inputs mirror each other in real time
      const controlsByKey = new Map();
      const focusables = [];

      const registerControl = (key, el) => {
        if (!controlsByKey.has(key)) controlsByKey.set(key, []);
        controlsByKey.get(key).push(el);
        focusables.push(el);
      };

      const syncSiblings = (key, sourceEl, nextVal) => {
        values[key] = nextVal;
        const list = controlsByKey.get(key) || [];
        list.forEach((ctrl) => {
          if (ctrl === sourceEl) return;
          if (ctrl.type === "checkbox") {
            ctrl.checked = Boolean(nextVal);
          } else if (ctrl.dataset.linkPart) {
            ctrl.value = nextVal[ctrl.dataset.linkPart] || "";
          } else {
            ctrl.value = typeof nextVal === "string" ? nextVal : "";
            autoSizeInlineInput(ctrl);
          }
        });
      };

      const autoSizeInlineInput = (inputEl) => {
        if (!inputEl || inputEl.tagName !== "INPUT") return;
        const len = Math.max((inputEl.value || "").length, (inputEl.placeholder || "").length, 6);
        inputEl.style.width = `${Math.min(Math.max(len + 3, 9), 34)}ch`;
      };

      const appendFormattedStaticText = (container, textChunk) => {
        if (!textChunk) return;
        const span = document.createElement("span");
        span.innerHTML = sbRenderInlineRichHtml(textChunk, null).replace(/\n/g, "<br>");
        container.appendChild(span);
      };

      let cursor = 0;
      occurrences.forEach((occ) => {
        const before = staticResolvedTemplate.slice(cursor, occ.index);
        appendFormattedStaticText(docBox, before);
        cursor = occ.index + occ.length;

        const baseStyle =
          "font:inherit;font-size:13.5px;line-height:1.4;color:#09090b;background:#ffffff;" +
          `border:1.5px ${occ.synced ? "dashed #71717a" : "solid #d4d4d8"};` +
          "border-radius:6px;padding:2px 8px;margin:0 2px;vertical-align:baseline;outline:none;" +
          "transition:border-color 0.12s,box-shadow 0.12s;";

        if (occ.fieldType === "note") {
          const ta = document.createElement("textarea");
          ta.rows = 3;
          ta.placeholder = occ.fallback ? `${occ.label} (${occ.fallback})` : occ.label;
          ta.style.cssText =
            "display:block;width:100%;margin:6px 0;padding:8px 10px;font:inherit;font-size:13.5px;" +
            `line-height:1.5;color:#09090b;background:#fff;border:1.5px ${occ.synced ? "dashed #71717a" : "solid #d4d4d8"};` +
            "border-radius:6px;resize:vertical;outline:none;";
          ta.addEventListener("input", () => syncSiblings(occ.fieldKey, ta, ta.value));
          registerControl(occ.fieldKey, ta);
          docBox.appendChild(ta);
        } else if (occ.fieldType === "choice") {
          const sel = document.createElement("select");
          sel.style.cssText = baseStyle + "cursor:pointer;background:#fafafa;border-color:#d4d4d8;";
          occ.options.forEach((opt) => {
            const o = document.createElement("option");
            o.value = opt;
            o.textContent = opt;
            sel.appendChild(o);
          });
          sel.value = values[occ.fieldKey];
          sel.addEventListener("change", () => syncSiblings(occ.fieldKey, sel, sel.value));
          registerControl(occ.fieldKey, sel);
          docBox.appendChild(sel);
        } else if (occ.fieldType === "toggle") {
          const wrap = document.createElement("label");
          wrap.style.cssText =
            "display:inline-flex;align-items:center;gap:6px;padding:2px 9px;margin:2px 2px;" +
            "background:#fafafa;border:1px solid #d4d4d8;border-radius:6px;cursor:pointer;vertical-align:middle;";

          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = Boolean(values[occ.fieldKey]);
          cb.style.accentColor = "#18181b";

          const txt = document.createElement("span");
          txt.style.cssText = "font-size:12.5px;font-weight:600;color:#166534;";
          txt.textContent = occ.label;

          const preview = document.createElement("span");
          preview.style.cssText = "font-size:12px;color:#52525b;font-style:italic;";
          preview.textContent = occ.toggleText ? `— "${occ.toggleText.slice(0, 42)}${occ.toggleText.length > 42 ? "…" : ""}"` : "";
          preview.style.opacity = cb.checked ? "1" : "0.45";

          cb.addEventListener("change", () => {
            preview.style.opacity = cb.checked ? "1" : "0.45";
            syncSiblings(occ.fieldKey, cb, cb.checked);
          });
          registerControl(occ.fieldKey, cb);
          wrap.append(cb, txt, preview);
          docBox.appendChild(wrap);
        } else if (occ.fieldType === "datepick") {
          const dateInput = document.createElement("input");
          dateInput.type = "date";
          dateInput.value = values[occ.fieldKey] || "";
          dateInput.title = occ.label;
          dateInput.setAttribute("aria-label", occ.label);
          dateInput.style.cssText = baseStyle + "cursor:pointer;width:auto;";
          const onDate = () => syncSiblings(occ.fieldKey, dateInput, dateInput.value);
          dateInput.addEventListener("input", onDate);
          dateInput.addEventListener("change", onDate);
          registerControl(occ.fieldKey, dateInput);
          docBox.appendChild(dateInput);
        } else if (occ.fieldType === "link") {
          const group = document.createElement("span");
          group.style.cssText =
            "display:inline-flex;align-items:center;gap:4px;padding:2px 6px;margin:2px;" +
            "background:#fafafa;border:1.5px solid #d4d4d8;border-radius:6px;vertical-align:baseline;";

          const textInput = document.createElement("input");
          textInput.type = "text";
          textInput.placeholder = occ.label ? `${occ.label} text` : "Link text";
          textInput.dataset.linkPart = "text";
          textInput.style.cssText = "font:inherit;font-size:13px;border:none;background:transparent;outline:none;width:12ch;";
          autoSizeInlineInput(textInput);

          const sep = document.createElement("span");
          sep.textContent = "→";
          sep.style.cssText = "color:#a21caf;font-size:12px;";

          const urlInput = document.createElement("input");
          urlInput.type = "url";
          urlInput.placeholder = occ.fallback || "https://...";
          urlInput.dataset.linkPart = "url";
          urlInput.style.cssText = "font:inherit;font-size:13px;border:none;background:transparent;outline:none;width:16ch;color:#2563eb;";
          autoSizeInlineInput(urlInput);

          textInput.addEventListener("input", () => {
            autoSizeInlineInput(textInput);
            const next = { ...(values[occ.fieldKey] || {}), text: textInput.value };
            syncSiblings(occ.fieldKey, textInput, next);
          });
          urlInput.addEventListener("input", () => {
            autoSizeInlineInput(urlInput);
            const next = { ...(values[occ.fieldKey] || {}), url: urlInput.value };
            syncSiblings(occ.fieldKey, urlInput, next);
          });

          registerControl(occ.fieldKey, textInput);
          registerControl(occ.fieldKey, urlInput);
          group.append(textInput, sep, urlInput);
          docBox.appendChild(group);
        } else {
          const input = document.createElement("input");
          input.type = "text";
          input.placeholder = occ.fallback ? `${occ.label} (${occ.fallback})` : occ.label;
          input.style.cssText = baseStyle;
          autoSizeInlineInput(input);
          input.addEventListener("focus", () => {
            input.style.borderColor = "#a1a1aa";
            input.style.boxShadow = "0 0 0 3px rgba(161, 161, 170, 0.5)";
          });
          input.addEventListener("blur", () => {
            input.style.borderColor = occ.synced ? "#71717a" : "#d4d4d8";
            input.style.boxShadow = "none";
          });
          input.addEventListener("input", () => {
            autoSizeInlineInput(input);
            syncSiblings(occ.fieldKey, input, input.value);
          });
          registerControl(occ.fieldKey, input);
          docBox.appendChild(input);
        }
      });

      appendFormattedStaticText(docBox, staticResolvedTemplate.slice(cursor));
      bodyWrap.append(hint, docBox);

      const footer = document.createElement("div");
      footer.className = "modal-footer";
      footer.innerHTML = `
        <button type="button" class="btn btn-secondary" data-sb-close="1">Cancel</button>
        <button type="button" class="btn btn-primary" data-sb-submit="1">Insert Shortcut</button>
      `;

      card.append(header, bodyWrap, footer);
      backdrop.appendChild(card);
      document.body.appendChild(backdrop);

      const cleanup = (result) => {
        sbModalOpen = false;
        document.removeEventListener("keydown", onKeyDown, true);
        backdrop.remove();
        resolve(result);
      };

      const doSubmit = () => {
        const finalText = sbApplyFieldValues(staticResolvedTemplate, occurrences, values);
        cleanup(finalText);
      };

      const onKeyDown = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          cleanup(null);
          return;
        }
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          doSubmit();
          return;
        }
        if (e.key === "Enter" && e.target.tagName !== "TEXTAREA") {
          e.preventDefault();
          const idx = focusables.indexOf(e.target);
          if (idx >= 0 && idx < focusables.length - 1) {
            focusables[idx + 1].focus();
          } else {
            doSubmit();
          }
        }
      };

      document.addEventListener("keydown", onKeyDown, true);
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop || e.target.closest("[data-sb-close]")) {
          cleanup(null);
        } else if (e.target.closest("[data-sb-submit]")) {
          doSubmit();
        }
      });

      setTimeout(() => {
        if (focusables[0]) focusables[0].focus();
      }, 15);
    });
  }

  function sbScoreSnippet(snippet, q) {
    if (!q) return 100;
    const query = q.toLowerCase();
    const trigger = (snippet.trigger || "").toLowerCase();
    const label = (snippet.label || "").toLowerCase();
    const desc = (snippet.description || "").toLowerCase();
    const folder = (snippet.folder || "").toLowerCase();
    const body = (snippet.body || "").toLowerCase();

    if (trigger === query) return 1000;
    if (trigger.startsWith(query)) return 850;
    if (label.startsWith(query)) return 700;
    if (trigger.includes(query)) return 560;
    if (label.includes(query)) return 460;
    if (desc.includes(query)) return 360;
    if (folder.includes(query)) return 240;
    if (body.includes(query)) return 140;
    return 0;
  }

  function sbRenderPalettePreviewHtml(snippet) {
    const resolved = sbResolveNestedSnippets(snippet.body || "", snippet.trigger);
    const withDates = sbResolveStaticVariables(resolved, new Date(), "[clipboard]");
    return templateToEditorHtml(withDates);
  }

  function sbOpenCommandPalette() {
    return new Promise((resolve) => {
      if (sbPaletteOpen) {
        resolve(null);
        return;
      }
      sbPaletteOpen = true;

      const backdrop = document.createElement("div");
      backdrop.className = "modal-backdrop open";
      backdrop.style.zIndex = "3300";
      backdrop.style.alignItems = "flex-start";
      backdrop.style.paddingTop = "8vh";

      const dialog = document.createElement("div");
      dialog.style.cssText =
        "width:100%;max-width:780px;background:#fff;border:1px solid #e4e4e7;border-radius:8px;" +
        "box-shadow:0 10px 15px -3px rgba(0,0,0,0.1),0 4px 6px -4px rgba(0,0,0,0.1);overflow:hidden;display:flex;flex-direction:column;";

      const searchBar = document.createElement("div");
      searchBar.style.cssText = "padding:12px 14px;border-bottom:1px solid #e4e4e7;display:flex;align-items:center;gap:10px;";

      const searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.placeholder = "Search shortcuts by name, trigger, description, or folder...";
      searchInput.style.cssText =
        "flex:1;border:none;outline:none;font-size:14.5px;font-family:inherit;color:#09090b;background:transparent;";

      const escBadge = document.createElement("span");
      escBadge.className = "shortcut-kbd";
      escBadge.textContent = "ESC";

      searchBar.append(searchInput, escBadge);

      const split = document.createElement("div");
      split.style.cssText = "display:grid;grid-template-columns:280px 1fr;height:360px;";

      const listEl = document.createElement("div");
      listEl.style.cssText = "border-right:1px solid #e4e4e7;overflow-y:auto;padding:6px;display:flex;flex-direction:column;gap:3px;";

      const previewPane = document.createElement("div");
      previewPane.style.cssText = "padding:16px 18px;overflow-y:auto;background:#fafafa;display:flex;flex-direction:column;gap:10px;";

      split.append(listEl, previewPane);

      const footer = document.createElement("div");
      footer.style.cssText =
        "padding:8px 14px;border-top:1px solid #e4e4e7;background:#fff;font-size:11.5px;color:#71717a;" +
        "display:flex;justify-content:space-between;";
      footer.innerHTML = `<span>↑↓ Navigate · Enter Insert</span><span>QuickExpand Command Palette</span>`;

      dialog.append(searchBar, split, footer);
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);

      let matches = [];
      let selectedIdx = 0;

      const cleanup = (chosen) => {
        sbPaletteOpen = false;
        document.removeEventListener("keydown", onKeyDown, true);
        backdrop.remove();
        resolve(chosen);
      };

      const renderPreview = () => {
        const current = matches[selectedIdx];
        if (!current) {
          previewPane.innerHTML = `<div style="color:#71717a;font-size:13px;padding-top:40px;text-align:center;">No matching shortcut</div>`;
          return;
        }
        const metaLine = [current.folder, current.description].filter(Boolean).join(" · ");
        previewPane.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:14.5px;color:#09090b;">${escapeHtml(current.label || current.trigger)}</strong>
            <span class="trigger-badge">${escapeHtml(current.trigger)}</span>
          </div>
          ${metaLine ? `<div style="font-size:12px;color:#71717a;">${escapeHtml(metaLine)}</div>` : ""}
          <div style="background:#fff;border:1px solid #e4e4e7;border-radius:6px;padding:12px 14px;font-size:13.5px;line-height:1.65;color:#27272a;">
            ${sbRenderPalettePreviewHtml(current)}
          </div>
        `;
      };

      const renderResults = () => {
        const q = searchInput.value.trim();
        matches = snippets
          .filter((s) => s.enabled !== false)
          .map((s) => ({ s, score: sbScoreSnippet(s, q) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => b.score - a.score)
          .map((item) => item.s);

        if (selectedIdx >= matches.length) selectedIdx = Math.max(0, matches.length - 1);
        listEl.innerHTML = "";

        if (matches.length === 0) {
          listEl.innerHTML = `<div style="padding:20px 10px;text-align:center;font-size:12.5px;color:#71717a;">No shortcuts found</div>`;
          renderPreview();
          return;
        }

        matches.forEach((s, idx) => {
          const item = document.createElement("button");
          item.type = "button";
          item.style.cssText =
            "text-align:left;border:1px solid transparent;border-radius:6px;padding:8px 10px;cursor:pointer;" +
            "display:flex;flex-direction:column;gap:2px;font-family:inherit;width:100%;" +
            (idx === selectedIdx
              ? "background:#f4f4f5;border-color:#e4e4e7;"
              : "background:transparent;");

          item.innerHTML = `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
              <span style="font-size:13px;font-weight:600;color:#09090b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(s.label || s.trigger)}</span>
              <span class="trigger-badge">${escapeHtml(s.trigger)}</span>
            </div>
            ${s.description ? `<span style="font-size:11.5px;color:#71717a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(s.description)}</span>` : ""}
          `;
          item.addEventListener("mouseenter", () => {
            selectedIdx = idx;
            renderResults();
          });
          item.addEventListener("click", () => cleanup(s));
          listEl.appendChild(item);
        });

        renderPreview();
      };

      const onKeyDown = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          cleanup(null);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          if (matches.length) {
            selectedIdx = (selectedIdx + 1) % matches.length;
            renderResults();
          }
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          if (matches.length) {
            selectedIdx = (selectedIdx - 1 + matches.length) % matches.length;
            renderResults();
          }
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (matches[selectedIdx]) cleanup(matches[selectedIdx]);
        }
      };

      searchInput.addEventListener("input", () => {
        selectedIdx = 0;
        renderResults();
      });

      document.addEventListener("keydown", onKeyDown, true);
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) cleanup(null);
      });

      renderResults();
      setTimeout(() => searchInput.focus(), 10);
    });
  }

  async function sbRunExpansion({ targetType, el, range, snippet, replaceLength, delimiterChar, matchedTrigger }) {
    const now = new Date();
    const nested = sbResolveNestedSnippets(snippet.body || "", snippet.trigger);
    const needsClipboard = /\{\{\s*clipboard\s*\}\}/i.test(nested);
    const clipboardText = needsClipboard ? await sbReadClipboardSafe() : "";
    const staticResolved = sbResolveStaticVariables(nested, now, clipboardText);
    const occurrences = sbParseInteractiveOccurrences(staticResolved);

    let finalTemplate = staticResolved;
    if (occurrences.length > 0) {
      const filled = await sbOpenPromptModal(snippet, staticResolved, occurrences);
      if (filled === null) return; // Cancelled
      finalTemplate = filled;
    }

    if (targetType === "textarea") {
      sbApplyInTextarea(el, replaceLength, finalTemplate, delimiterChar, matchedTrigger);
    } else {
      sbApplyInContentEditable(el, range, replaceLength, finalTemplate, delimiterChar, matchedTrigger);
    }
  }

  function bindPlayground() {
    let lastSandboxTarget = { type: "textarea", el: els.sandboxTextarea, range: null };

    els.sandboxTextarea.addEventListener("focus", () => {
      lastSandboxTarget = { type: "textarea", el: els.sandboxTextarea, range: null };
    });

    els.sandboxCe.addEventListener("focus", () => {
      lastSandboxTarget = { type: "ce", el: els.sandboxCe, range: null };
    });

    els.sandboxTextarea.addEventListener("keydown", (e) => {
      if (e.key === "Backspace") {
        trySandboxUndo(e);
      }
    });

    els.sandboxCe.addEventListener("keydown", (e) => {
      if (e.key === "Backspace") {
        trySandboxUndo(e);
      }
    });

    els.sandboxTextarea.addEventListener("input", () => {
      if (!settings.enabled || sbModalOpen || sbPaletteOpen) return;
      const pos = els.sandboxTextarea.selectionStart ?? 0;
      const before = els.sandboxTextarea.value.slice(0, pos);
      const match = sbFindMatchingSnippet(before);
      if (!match) return;

      sbRunExpansion({
        targetType: "textarea",
        el: els.sandboxTextarea,
        range: null,
        snippet: match.snippet,
        replaceLength: match.replaceLength,
        delimiterChar: match.delimiterChar,
        matchedTrigger: match.matchedTrigger
      });
    });

    els.sandboxCe.addEventListener("input", () => {
      if (!settings.enabled || sbModalOpen || sbPaletteOpen) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (!range.collapsed || range.startContainer.nodeType !== Node.TEXT_NODE) return;

      const textBefore = (range.startContainer.nodeValue || "").slice(0, range.startOffset);
      const match = sbFindMatchingSnippet(textBefore);
      if (!match) return;

      const savedRange = range.cloneRange();
      sbRunExpansion({
        targetType: "ce",
        el: els.sandboxCe,
        range: savedRange,
        snippet: match.snippet,
        replaceLength: match.replaceLength,
        delimiterChar: match.delimiterChar,
        matchedTrigger: match.matchedTrigger
      });
    });

    const triggerPaletteInsert = async () => {
      if (sbModalOpen || sbPaletteOpen) return;

      // Capture current selection if focus is in sandboxCe
      if (document.activeElement === els.sandboxCe || els.sandboxCe.contains(document.activeElement)) {
        const sel = window.getSelection();
        const r = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
        lastSandboxTarget = { type: "ce", el: els.sandboxCe, range: r };
      } else if (document.activeElement === els.sandboxTextarea) {
        lastSandboxTarget = { type: "textarea", el: els.sandboxTextarea, range: null };
      }

      const chosen = await sbOpenCommandPalette();
      if (!chosen) return;

      sbRunExpansion({
        targetType: lastSandboxTarget.type,
        el: lastSandboxTarget.el,
        range: lastSandboxTarget.range,
        snippet: chosen,
        replaceLength: 0,
        delimiterChar: "",
        matchedTrigger: chosen.trigger
      });
    };

    if (els.btnSandboxPalette) {
      els.btnSandboxPalette.addEventListener("click", triggerPaletteInsert);
    }

    document.addEventListener("keydown", (e) => {
      if (e.altKey && e.shiftKey && e.key.toLowerCase() === "e") {
        const sandboxActive = els.viewPanels.sandbox && els.viewPanels.sandbox.classList.contains("active");
        if (sandboxActive) {
          e.preventDefault();
          triggerPaletteInsert();
        }
      }
    });
  }

  init();
})();
