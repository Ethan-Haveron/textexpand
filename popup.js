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

  let snippets = [];
  let settings = { ...DEFAULT_SETTINGS };
  let activeTab = null;
  let currentHost = "";
  let canInjectPage = false;
  let filtered = [];
  let selectedIndex = 0;
  let statusTimer = null;

  const els = {
    summary: document.getElementById("snippet-summary"),
    enabledToggle: document.getElementById("popup-enabled"),
    enabledText: document.getElementById("popup-enabled-text"),
    siteBar: document.getElementById("site-bar"),
    siteHost: document.getElementById("site-host"),
    btnToggleSite: document.getElementById("btn-toggle-site"),
    search: document.getElementById("popup-search"),
    list: document.getElementById("popup-list"),
    status: document.getElementById("popup-status"),
    btnPalette: document.getElementById("btn-open-palette"),
    btnOptions: document.getElementById("btn-open-options")
  };

  function showStatus(text) {
    els.status.textContent = text;
    els.status.classList.add("visible");
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      els.status.classList.remove("visible");
    }, 2000);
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

  function isHostInBlocklist(host, list) {
    if (!host || !Array.isArray(list)) return false;
    const h = host.toLowerCase();
    const hNoWww = h.replace(/^www\./, "");
    return list.some((entry) => {
      const p = normalizeHostPattern(entry);
      if (!p) return false;
      const pNoWww = p.replace(/^www\./, "");
      return h === p || h.endsWith("." + p) || hNoWww === pNoWww || hNoWww.endsWith("." + pNoWww);
    });
  }

  function scoreMatch(snippet, query) {
    if (!query) return 1;
    const q = query.toLowerCase();
    const trigger = (snippet.trigger || "").toLowerCase();
    const label = (snippet.label || "").toLowerCase();
    const folder = (snippet.folder || "").toLowerCase();
    const body = (snippet.body || "").toLowerCase();

    if (trigger === q) return 100;
    if (trigger.startsWith(q)) return 85;
    if (label.startsWith(q)) return 75;
    if (trigger.includes(q)) return 65;
    if (label.includes(q)) return 55;
    if (folder.includes(q)) return 40;
    if (body.includes(q)) return 25;

    let qi = 0;
    const hay = `${trigger} ${label} ${folder}`;
    for (let i = 0; i < hay.length && qi < q.length; i++) {
      if (hay[i] === q[qi]) qi++;
    }
    return qi === q.length ? 15 : 0;
  }

  function syncHeaderAndSiteUI() {
    const enabledCount = snippets.filter((s) => s.enabled !== false).length;
    els.summary.textContent = `${enabledCount} active snippet${enabledCount === 1 ? "" : "s"}`;

    const isGlobalEnabled = settings.enabled !== false;
    els.enabledToggle.checked = isGlobalEnabled;
    els.enabledText.textContent = isGlobalEnabled ? "Enabled" : "Paused";

    els.siteBar.classList.remove("paused", "restricted");

    if (!canInjectPage || !currentHost) {
      els.siteBar.classList.add("restricted");
      els.siteHost.textContent = "Browser page (click snippet to copy)";
      els.btnToggleSite.hidden = true;
      els.btnPalette.disabled = true;
      return;
    }

    els.btnPalette.disabled = false;
    els.btnToggleSite.hidden = false;

    const siteDisabled = isHostInBlocklist(currentHost, settings.disabledSites);
    if (!isGlobalEnabled) {
      els.siteBar.classList.add("paused");
      els.siteHost.textContent = `${currentHost} · Paused globally`;
      els.btnToggleSite.textContent = siteDisabled ? "Unblock site" : "Block site";
    } else if (siteDisabled) {
      els.siteBar.classList.add("paused");
      els.siteHost.textContent = `Paused on ${currentHost}`;
      els.btnToggleSite.textContent = "Resume site";
    } else {
      els.siteHost.textContent = `Active on ${currentHost}`;
      els.btnToggleSite.textContent = "Pause on site";
    }
  }

  function renderList() {
    const q = (els.search.value || "").trim();
    const enabledSnippets = snippets.filter((s) => s.enabled !== false && s.trigger);
    filtered = enabledSnippets
      .map((s) => ({ snippet: s, score: scoreMatch(s, q) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return (a.snippet.label || "").localeCompare(b.snippet.label || "");
      })
      .map((item) => item.snippet);

    if (selectedIndex >= filtered.length) {
      selectedIndex = Math.max(0, filtered.length - 1);
    }

    els.list.innerHTML = "";
    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent =
        enabledSnippets.length === 0
          ? "No active snippets yet. Click Manage Snippets to create one."
          : "No snippets match your search.";
      els.list.appendChild(empty);
      return;
    }

    filtered.forEach((snippet, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "snippet-row" + (idx === selectedIndex ? " active" : "");
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(idx === selectedIndex));

      const top = document.createElement("div");
      top.className = "snippet-row-top";

      const titleWrap = document.createElement("div");
      titleWrap.className = "snippet-title-wrap";

      const labelEl = document.createElement("span");
      labelEl.className = "snippet-label";
      labelEl.textContent = snippet.label || snippet.trigger;
      titleWrap.appendChild(labelEl);

      if (snippet.folder && snippet.folder.trim()) {
        const folderEl = document.createElement("span");
        folderEl.className = "folder-pill";
        folderEl.textContent = snippet.folder.trim();
        titleWrap.appendChild(folderEl);
      }

      const triggerEl = document.createElement("span");
      triggerEl.className = "trigger-pill";
      triggerEl.textContent = snippet.trigger;

      top.append(titleWrap, triggerEl);

      const preview = document.createElement("div");
      preview.className = "snippet-preview";
      preview.textContent = (snippet.body || "").replace(/\s+/g, " ").trim() || "(empty)";

      btn.append(top, preview);
      btn.addEventListener("mouseenter", () => {
        if (selectedIndex !== idx) {
          selectedIndex = idx;
          updateActiveRow();
        }
      });
      btn.addEventListener("click", () => {
        triggerSnippet(snippet);
      });
      els.list.appendChild(btn);
    });
  }

  function updateActiveRow() {
    const rows = els.list.querySelectorAll(".snippet-row");
    rows.forEach((row, idx) => {
      const isAct = idx === selectedIndex;
      row.classList.toggle("active", isAct);
      row.setAttribute("aria-selected", String(isAct));
    });
    if (rows[selectedIndex]) {
      rows[selectedIndex].scrollIntoView({ block: "nearest" });
    }
  }

  async function triggerSnippet(snippet) {
    if (canInjectPage && activeTab && typeof activeTab.id === "number") {
      try {
        await chrome.tabs.sendMessage(activeTab.id, {
          type: "TRIGGER_SNIPPET_BY_ID",
          snippetId: snippet.id,
          fromPopup: true
        });
        window.close();
        return;
      } catch (_err) {
        // Content script not loaded yet (e.g., tab opened before install) — fall back to clipboard copy
      }
    }

    try {
      await navigator.clipboard.writeText(snippet.body || "");
      showStatus(`Copied "${snippet.trigger}" template to clipboard`);
    } catch (_err) {
      showStatus("Refresh this tab once to insert directly");
    }
  }

  async function saveSettings(patch) {
    settings = { ...settings, ...patch };
    await chrome.storage.sync.set({ settings });
    syncHeaderAndSiteUI();
  }

  async function toggleCurrentSite() {
    if (!currentHost) return;
    const currentList = Array.isArray(settings.disabledSites) ? [...settings.disabledSites] : [];
    const normalizedHost = currentHost.replace(/^www\./, "").toLowerCase();
    const currentlyDisabled = isHostInBlocklist(currentHost, currentList);

    let nextList;
    if (currentlyDisabled) {
      nextList = currentList.filter((entry) => {
        const p = normalizeHostPattern(entry).replace(/^www\./, "");
        return !(
          normalizedHost === p ||
          normalizedHost.endsWith("." + p)
        );
      });
      await saveSettings({ disabledSites: nextList });
      showStatus(`Resumed QuickExpand on ${currentHost}`);
    } else {
      nextList = [...currentList, normalizedHost];
      await saveSettings({ disabledSites: nextList });
      showStatus(`Paused QuickExpand on ${currentHost}`);
    }
  }

  function bindEvents() {
    els.enabledToggle.addEventListener("change", async () => {
      const enabled = els.enabledToggle.checked;
      await saveSettings({ enabled });
      showStatus(enabled ? "QuickExpand enabled" : "QuickExpand paused");
    });

    els.btnToggleSite.addEventListener("click", () => {
      toggleCurrentSite();
    });

    els.search.addEventListener("input", () => {
      selectedIndex = 0;
      renderList();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (filtered.length > 0) {
          selectedIndex = (selectedIndex + 1) % filtered.length;
          updateActiveRow();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (filtered.length > 0) {
          selectedIndex = (selectedIndex - 1 + filtered.length) % filtered.length;
          updateActiveRow();
        }
      } else if (e.key === "Enter" && document.activeElement === els.search) {
        e.preventDefault();
        if (filtered[selectedIndex]) {
          triggerSnippet(filtered[selectedIndex]);
        }
      }
    });

    els.btnPalette.addEventListener("click", async () => {
      if (!canInjectPage || !activeTab || typeof activeTab.id !== "number") return;
      try {
        await chrome.tabs.sendMessage(activeTab.id, {
          type: "OPEN_COMMAND_PALETTE",
          fromPopup: true
        });
        window.close();
      } catch (_err) {
        showStatus("Refresh this tab once to use the palette");
      }
    });

    els.btnOptions.addEventListener("click", () => {
      chrome.runtime.openOptionsPage();
      window.close();
    });
  }

  async function init() {
    const [stored, tabs] = await Promise.all([
      chrome.storage.sync.get(["snippets", "settings"]),
      chrome.tabs.query({ active: true, currentWindow: true })
    ]);

    snippets = Array.isArray(stored.snippets) ? stored.snippets : [];
    settings = { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
    activeTab = tabs && tabs[0] ? tabs[0] : null;

    if (activeTab && typeof activeTab.url === "string") {
      try {
        const parsed = new URL(activeTab.url);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          currentHost = parsed.hostname.toLowerCase();
          canInjectPage = true;
        }
      } catch (_err) {
        // Non-standard URL
      }
    }

    syncHeaderAndSiteUI();
    renderList();
    bindEvents();
    els.search.focus();
  }

  init();
})();
