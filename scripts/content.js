(() => {
  "use strict";

  const FRAME_NAME = "xsv-detail-frame";
  const MIN_VIEWPORT_WIDTH = 1024;
  const MIN_DETAIL_WIDTH = 340;
  const MIN_TIMELINE_WIDTH = 480;
  const MAX_TIMELINE_WIDTH = 780;

  const DEFAULT_SETTINGS = {
    enabled: true,
    timelineWidth: 600,
    detailMaxWidth: 760,
    pauseTimelineVideo: true,
  };

  const EXCLUDED_PATH_RE =
    /^\/(messages|i\/chat|settings|i\/grok|compose|i\/flow|login|logout)(\/|$)/i;

  const STATUS_PATH_RE = /^\/([^/]+)\/status\/(\d+)(?:\/)?$/;
  const ANY_STATUS_PATH_RE = /^\/([^/]+)\/status\/(\d+)(?:\/|$)/;

  const isDetailFrame =
    window.self !== window.top && window.name === FRAME_NAME;

  const isTopWindow = window.self === window.top;

  // Ignore unrelated iframes on x.com (e.g. embeds, auth, captcha)
  if (!isTopWindow && !isDetailFrame) {
    return;
  }

  function applyDetailMaxWidth(px) {
    const val = px === 0 ? "100%" : `${px}px`;
    document.documentElement.style.setProperty("--xsv-detail-max-width", val);
  }

  function loadSettings(callback) {
    if (!chrome?.storage?.local) {
      callback({ ...DEFAULT_SETTINGS });
      return;
    }
    chrome.storage.local.get(DEFAULT_SETTINGS, (res) => {
      callback({ ...DEFAULT_SETTINGS, ...res });
    });
  }

  // =========================================================================
  // PART 1: Detail Iframe Mode (window.name === "xsv-detail-frame")
  // =========================================================================
  if (isDetailFrame) {
    document.documentElement.classList.add("xsv-frame");

    let spaNavMode = "auto"; // "auto" | "spa" | "reload"
    let lastNotifiedHref = "";
    let navSeq = 0;

    loadSettings((s) => applyDetailMaxWidth(s.detailMaxWidth));

    if (chrome?.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.detailMaxWidth) {
          applyDetailMaxWidth(changes.detailMaxWidth.newValue);
        }
      });
    }

    function postToParent(payload) {
      try {
        window.parent.postMessage(payload, window.location.origin);
      } catch (_) {
        // Ignore cross-origin errors
      }
    }

    function notifyLocation() {
      const href = window.location.href;
      if (href === lastNotifiedHref) return;
      lastNotifiedHref = href;
      postToParent({
        type: "xsv:location",
        url: href,
        pathname: window.location.pathname,
        title: document.title,
      });
    }

    function navigateViaSpaOrReload(targetUrl, statusId) {
      const currentSeq = ++navSeq;
      let parsed;
      try {
        parsed = new URL(targetUrl, window.location.origin);
      } catch (_) {
        return;
      }

      if (parsed.pathname === window.location.pathname) {
        window.scrollTo({ top: 0, behavior: "smooth" });
        postToParent({ type: "xsv:loaded", url: window.location.href });
        return;
      }

      const primary = document.querySelector('[data-testid="primaryColumn"]');
      if (!primary || spaNavMode === "reload") {
        postToParent({ type: "xsv:reloading" });
        window.location.replace(parsed.href);
        return;
      }

      // Snapshot current DOM to verify whether React Router responded to popstate
      const prevFirstLink = primary.querySelector('a[href*="/status/"]')?.getAttribute("href") || "";

      try {
        const fakeState = {
          key: Math.random().toString(36).slice(2, 10),
          state: null,
        };
        window.history.replaceState(fakeState, "", parsed.pathname + parsed.search + parsed.hash);
        window.dispatchEvent(new PopStateEvent("popstate", { state: fakeState }));
        window.scrollTo(0, 0);
      } catch (_) {
        window.location.replace(parsed.href);
        return;
      }

      let settled = false;
      let observer;

      const markSpaSuccess = () => {
        if (settled || currentSeq !== navSeq) return;
        settled = true;
        spaNavMode = "spa";
        observer?.disconnect();
        clearTimeout(fallbackTimer);
        notifyLocation();
        postToParent({ type: "xsv:loaded", url: window.location.href });
      };

      const checkChanged = () => {
        if (settled || currentSeq !== navSeq) return;
        const col = document.querySelector('[data-testid="primaryColumn"]');
        if (!col) return;
        if (col.querySelector('[role="progressbar"]')) {
          markSpaSuccess();
          return;
        }
        if (statusId && col.querySelector(`a[href*="/status/${statusId}"]`)) {
          markSpaSuccess();
          return;
        }
        const nowFirstLink = col.querySelector('a[href*="/status/"]')?.getAttribute("href") || "";
        if (nowFirstLink && nowFirstLink !== prevFirstLink) {
          markSpaSuccess();
        }
      };

      observer = new MutationObserver(checkChanged);
      observer.observe(primary, { childList: true, subtree: true });

      const fallbackTimer = setTimeout(() => {
        if (settled || currentSeq !== navSeq) return;
        settled = true;
        observer.disconnect();
        spaNavMode = "reload";
        postToParent({ type: "xsv:reloading" });
        window.location.replace(parsed.href);
      }, 450);
    }

    window.addEventListener("message", (event) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;

      if (data.type === "xsv:navigate" && typeof data.url === "string") {
        navigateViaSpaOrReload(data.url, data.statusId);
      } else if (data.type === "xsv:back") {
        window.history.back();
      } else if (data.type === "xsv:settings" && typeof data.detailMaxWidth === "number") {
        applyDetailMaxWidth(data.detailMaxWidth);
      }
    });

    // Forward Esc key from iframe to parent so Esc always closes the detail pane
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape") return;
        const active = document.activeElement;
        if (
          active &&
          (active.tagName === "INPUT" ||
            active.tagName === "TEXTAREA" ||
            active.isContentEditable)
        ) {
          return;
        }
        if (document.querySelector('[role="dialog"]')) {
          return;
        }
        postToParent({ type: "xsv:close" });
      },
      true
    );

    // Intercept X's native back arrow inside the detail iframe to prevent loading /home inside the right pane
    document.addEventListener(
      "click",
      (event) => {
        const backBtn = event.target?.closest?.('[data-testid="app-bar-back"]');
        if (!backBtn) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        postToParent({ type: "xsv:back-or-close" });
      },
      true
    );

    // Notify parent once ready and whenever SPA route changes inside the iframe
    const onReady = () => {
      postToParent({
        type: "xsv:ready",
        url: window.location.href,
        pathname: window.location.pathname,
      });
      notifyLocation();

      const locObserver = new MutationObserver(() => {
        notifyLocation();
      });
      if (document.body) {
        locObserver.observe(document.body, { childList: true, subtree: true });
      }
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", onReady, { once: true });
    } else {
      onReady();
    }

    window.addEventListener("load", () => {
      notifyLocation();
      postToParent({ type: "xsv:loaded", url: window.location.href });
    });

    window.addEventListener("popstate", notifyLocation);

    return;
  }

  // =========================================================================
  // PART 2: Top Window Mode (Timeline + Split Detail Pane)
  // =========================================================================
  document.documentElement.classList.add("xsv-top");

  // Unregister X's Service Worker so cached X-Frame-Options/CSP responses don't bypass DNR rules
  async function ensureServiceWorkerCleared() {
    let hadActiveSw = false;
    try {
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        if (regs.length > 0) {
          hadActiveSw = true;
          await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
        }
      }
      if ("caches" in window) {
        const keys = await caches.keys();
        if (keys.length > 0) {
          await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
        }
      }
    } catch (_) {}

    if (hadActiveSw && chrome?.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ type: "xsv:clear-sw" }, () => {
        void chrome.runtime.lastError;
      });
    }
  }
  ensureServiceWorkerCleared();

  let settings = { ...DEFAULT_SETTINGS };
  let paneEl = null;
  let iframeEl = null;
  let titleEl = null;
  let subtitleEl = null;
  let backBtnEl = null;
  let openNewTabEl = null;
  let copyLinkBtnEl = null;
  let resizeHandleEl = null;

  let isPaneOpen = false;
  let iframeInitialized = false;
  let iframeReady = false;
  let pendingNav = null;
  let activeStatusId = null;
  let currentDetailUrl = "";
  let detailHistory = [];
  let primaryColumnObserver = null;
  let observedPrimaryColumn = null;
  let highlightRaf = 0;

  function isSplitEligible() {
    if (window.innerWidth < MIN_VIEWPORT_WIDTH) return false;
    return !EXCLUDED_PATH_RE.test(window.location.pathname);
  }

  function applySettingsToDom() {
    document.documentElement.classList.toggle("xsv-enabled", Boolean(settings.enabled));
    document.documentElement.style.setProperty(
      "--xsv-timeline-width",
      `${clamp(settings.timelineWidth, MIN_TIMELINE_WIDTH, MAX_TIMELINE_WIDTH)}px`
    );
    applyDetailMaxWidth(settings.detailMaxWidth);

    if (!settings.enabled && isPaneOpen) {
      closePane();
    }

    if (iframeEl?.contentWindow && iframeReady) {
      try {
        iframeEl.contentWindow.postMessage(
          { type: "xsv:settings", detailMaxWidth: settings.detailMaxWidth },
          window.location.origin
        );
      } catch (_) {}
    }

    syncEligibilityAndPosition();
  }

  function clamp(num, min, max) {
    return Math.min(Math.max(num, min), max);
  }

  // Detect X's Light / Dim / Lights-Out theme from body background color
  function syncTheme() {
    if (!document.body) return;
    const bg =
      document.body.style.backgroundColor ||
      window.getComputedStyle(document.body).backgroundColor ||
      "rgb(255, 255, 255)";
    const root = document.documentElement.style;

    if (bg === "rgb(0, 0, 0)") {
      // Lights Out (Dark)
      root.setProperty("--xsv-bg", "#000000");
      root.setProperty("--xsv-header-bg", "rgba(0, 0, 0, 0.84)");
      root.setProperty("--xsv-border", "#2f3336");
      root.setProperty("--xsv-text", "#e7e9ea");
      root.setProperty("--xsv-muted", "#71767b");
      root.setProperty("--xsv-hover", "rgba(231, 233, 234, 0.1)");
      root.setProperty("--xsv-active-bg", "rgba(29, 155, 240, 0.1)");
    } else if (bg === "rgb(21, 32, 43)") {
      // Dim
      root.setProperty("--xsv-bg", "#15202b");
      root.setProperty("--xsv-header-bg", "rgba(21, 32, 43, 0.86)");
      root.setProperty("--xsv-border", "#38444d");
      root.setProperty("--xsv-text", "#f7f9f9");
      root.setProperty("--xsv-muted", "#8b98a5");
      root.setProperty("--xsv-hover", "rgba(247, 249, 249, 0.1)");
      root.setProperty("--xsv-active-bg", "rgba(29, 155, 240, 0.1)");
    } else {
      // Light
      root.setProperty("--xsv-bg", "#ffffff");
      root.setProperty("--xsv-header-bg", "rgba(255, 255, 255, 0.88)");
      root.setProperty("--xsv-border", "#eff3f4");
      root.setProperty("--xsv-text", "#0f1419");
      root.setProperty("--xsv-muted", "#536471");
      root.setProperty("--xsv-hover", "rgba(15, 20, 25, 0.08)");
      root.setProperty("--xsv-active-bg", "rgba(29, 155, 240, 0.06)");
    }
  }

  function hasRoomForDetailPane() {
    if (!isSplitEligible()) return false;
    const primary = document.querySelector('[data-testid="primaryColumn"]');
    if (!primary) return window.innerWidth >= MIN_VIEWPORT_WIDTH;
    const rect = primary.getBoundingClientRect();
    return window.innerWidth - rect.right >= MIN_DETAIL_WIDTH;
  }

  function syncPanePosition() {
    if (!paneEl) return;
    const primary = document.querySelector('[data-testid="primaryColumn"]');
    if (!primary) return;
    const rect = primary.getBoundingClientRect();
    if (rect.width <= 0) return;

    const leftPx = Math.round(rect.right);
    if (window.innerWidth - leftPx < MIN_DETAIL_WIDTH) {
      if (isPaneOpen) closePane();
      return;
    }
    paneEl.style.left = `${leftPx}px`;
  }

  function attachPrimaryColumnObserver() {
    const primary = document.querySelector('[data-testid="primaryColumn"]');
    if (!primary || primary === observedPrimaryColumn) return;

    primaryColumnObserver?.disconnect();
    observedPrimaryColumn = primary;
    primaryColumnObserver = new ResizeObserver(() => {
      syncPanePosition();
    });
    primaryColumnObserver.observe(primary);
    syncPanePosition();
  }

  function syncEligibilityAndPosition() {
    const eligible = settings.enabled && isSplitEligible();
    document.documentElement.classList.toggle("xsv-split-eligible", eligible);
    if (!eligible && isPaneOpen) {
      closePane();
    }
    attachPrimaryColumnObserver();
    syncPanePosition();
  }

  function ensurePaneCreated() {
    if (paneEl || !document.body) return;

    paneEl = document.createElement("aside");
    paneEl.id = "xsv-detail-pane";
    paneEl.setAttribute("aria-label", "帖子详情侧边栏");

    paneEl.innerHTML = `
      <div id="xsv-resize-handle" title="拖拽调整时间线宽度"></div>
      <div id="xsv-header">
        <div id="xsv-header-left">
          <button id="xsv-back-btn" class="xsv-icon-btn" type="button" title="返回上一条" disabled>
            <svg viewBox="0 0 24 24"><path d="M7.414 13l5.043 5.04-1.414 1.42L3.586 12l7.457-7.46 1.414 1.42L7.414 11H21v2H7.414z"></path></svg>
          </button>
          <span id="xsv-title">帖子详情</span>
          <span id="xsv-subtitle"></span>
        </div>
        <div id="xsv-header-actions">
          <button id="xsv-copy-btn" class="xsv-icon-btn" type="button" title="复制帖子链接">
            <svg viewBox="0 0 24 24"><path d="M18.36 5.64c-1.95-1.96-5.11-1.96-7.07 0L9.88 7.05 8.46 5.64l1.42-1.42c2.73-2.73 7.16-2.73 9.9 0 2.73 2.74 2.73 7.17 0 9.9l-1.42 1.42-1.41-1.42 1.41-1.41c1.96-1.96 1.96-5.12 0-7.07zm-2.12 3.53l-7.07 7.07-1.41-1.41 7.07-7.07 1.41 1.41zm-12.02.71l1.42-1.42 1.41 1.42-1.41 1.41c-1.96 1.96-1.96 5.12 0 7.07 1.95 1.96 5.11 1.96 7.07 0l1.41-1.41 1.42 1.41-1.42 1.42c-2.73 2.73-7.16 2.73-9.9 0-2.73-2.74-2.73-7.17 0-9.9z"></path></svg>
          </button>
          <a id="xsv-open-tab" class="xsv-icon-btn" target="_blank" rel="noopener noreferrer" title="在新标签页打开">
            <svg viewBox="0 0 24 24"><path d="M14 3h7v7h-2V6.414l-9.293 9.293-1.414-1.414L17.586 5H14V3zM5 5h6v2H7v10h10v-4h2v6H5V5z"></path></svg>
          </a>
          <button id="xsv-close-btn" class="xsv-icon-btn" type="button" title="关闭详情 (Esc)">
            <svg viewBox="0 0 24 24"><path d="M10.59 12L4.54 5.96l1.42-1.42L12 10.59l6.04-6.05 1.42 1.42L13.41 12l6.05 6.04-1.42 1.42L12 13.41l-6.04 6.05-1.42-1.42L10.59 12z"></path></svg>
          </button>
        </div>
        <div id="xsv-progress"></div>
      </div>
      <div id="xsv-frame-wrap">
        <div id="xsv-drag-shield"></div>
        <iframe id="xsv-iframe" name="${FRAME_NAME}" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture"></iframe>
      </div>
    `;

    document.body.appendChild(paneEl);

    iframeEl = paneEl.querySelector("#xsv-iframe");
    titleEl = paneEl.querySelector("#xsv-title");
    subtitleEl = paneEl.querySelector("#xsv-subtitle");
    backBtnEl = paneEl.querySelector("#xsv-back-btn");
    openNewTabEl = paneEl.querySelector("#xsv-open-tab");
    copyLinkBtnEl = paneEl.querySelector("#xsv-copy-btn");
    resizeHandleEl = paneEl.querySelector("#xsv-resize-handle");

    paneEl.querySelector("#xsv-close-btn").addEventListener("click", closePane);

    backBtnEl.addEventListener("click", goBackInDetail);

    copyLinkBtnEl.addEventListener("click", async () => {
      if (!currentDetailUrl) return;
      try {
        await navigator.clipboard.writeText(currentDetailUrl);
        copyLinkBtnEl.classList.add("xsv-copied");
        setTimeout(() => copyLinkBtnEl.classList.remove("xsv-copied"), 1200);
      } catch (_) {}
    });

    iframeEl.addEventListener("load", () => {
      paneEl.classList.remove("xsv-loading");
    });

    setupResizeHandle();
    syncPanePosition();
  }

  function setupResizeHandle() {
    if (!resizeHandleEl) return;

    resizeHandleEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();

      const primary = document.querySelector('[data-testid="primaryColumn"]');
      if (!primary) return;

      const startX = e.clientX;
      const startWidth = primary.getBoundingClientRect().width;
      const navRight = primary.getBoundingClientRect().left;
      const maxAllowed = Math.min(
        MAX_TIMELINE_WIDTH,
        window.innerWidth - navRight - MIN_DETAIL_WIDTH
      );

      paneEl.classList.add("xsv-resizing");
      resizeHandleEl.setPointerCapture(e.pointerId);

      const onMove = (moveEvent) => {
        const delta = moveEvent.clientX - startX;
        const nextWidth = Math.round(
          clamp(startWidth + delta, MIN_TIMELINE_WIDTH, Math.max(MIN_TIMELINE_WIDTH, maxAllowed))
        );
        settings.timelineWidth = nextWidth;
        document.documentElement.style.setProperty("--xsv-timeline-width", `${nextWidth}px`);
        syncPanePosition();
      };

      const onUp = () => {
        paneEl.classList.remove("xsv-resizing");
        resizeHandleEl.removeEventListener("pointermove", onMove);
        resizeHandleEl.removeEventListener("pointerup", onUp);
        resizeHandleEl.removeEventListener("pointercancel", onUp);
        if (chrome?.storage?.local) {
          chrome.storage.local.set({ timelineWidth: settings.timelineWidth });
        }
      };

      resizeHandleEl.addEventListener("pointermove", onMove);
      resizeHandleEl.addEventListener("pointerup", onUp);
      resizeHandleEl.addEventListener("pointercancel", onUp);
    });
  }

  function updateHeaderUi(url) {
    currentDetailUrl = url;
    if (openNewTabEl) {
      openNewTabEl.href = url;
    }

    let label = "帖子详情";
    let sub = "";
    try {
      const parsed = new URL(url, window.location.origin);
      const m = parsed.pathname.match(STATUS_PATH_RE);
      if (m) {
        label = `@${m[1]}`;
        sub = "帖子详情";
      } else {
        const seg = parsed.pathname.split("/").filter(Boolean)[0];
        if (seg) {
          label = `@${seg}`;
          sub = "";
        }
      }
    } catch (_) {}

    if (titleEl) titleEl.textContent = label;
    if (subtitleEl) subtitleEl.textContent = sub;
    if (backBtnEl) backBtnEl.disabled = detailHistory.length <= 1;
  }

  function pauseTimelineVideos() {
    if (!settings.pauseTimelineVideo) return;
    const primary = document.querySelector('[data-testid="primaryColumn"]');
    if (!primary) return;
    primary.querySelectorAll("video").forEach((v) => {
      if (!v.paused) {
        try {
          v.pause();
        } catch (_) {}
      }
    });
  }

  function navigateDetailFrame(url, statusId) {
    paneEl.classList.add("xsv-loading");

    if (!iframeInitialized) {
      iframeInitialized = true;
      iframeEl.src = url;
      return;
    }

    if (iframeReady && iframeEl.contentWindow) {
      iframeEl.contentWindow.postMessage(
        { type: "xsv:navigate", url, statusId },
        window.location.origin
      );
    } else {
      pendingNav = { url, statusId };
      iframeEl.src = url;
    }
  }

  function normalizeUrlKey(url) {
    try {
      const u = new URL(url, window.location.origin);
      return `${u.origin}${u.pathname}`.replace(/\/+$/, "").toLowerCase();
    } catch (_) {
      return String(url || "").toLowerCase();
    }
  }

  function openInRightPane(url, statusId, { resetHistory = true } = {}) {
    ensurePaneCreated();
    if (!paneEl) return;

    syncPanePosition();
    pauseTimelineVideos();

    if (resetHistory) {
      detailHistory = [url];
    } else if (
      normalizeUrlKey(detailHistory[detailHistory.length - 1]) !== normalizeUrlKey(url)
    ) {
      detailHistory.push(url);
    }

    activeStatusId = statusId || activeStatusId;
    isPaneOpen = true;
    document.documentElement.classList.add("xsv-pane-open");

    updateHeaderUi(url);
    scheduleHighlightSync();
    navigateDetailFrame(url, statusId);
  }

  function goBackInDetail() {
    if (detailHistory.length <= 1) {
      closePane();
      return;
    }
    detailHistory.pop();
    const prevUrl = detailHistory[detailHistory.length - 1];
    const m = new URL(prevUrl, window.location.origin).pathname.match(STATUS_PATH_RE);
    const prevStatusId = m ? m[2] : null;
    updateHeaderUi(prevUrl);
    navigateDetailFrame(prevUrl, prevStatusId);
  }

  function closePane() {
    isPaneOpen = false;
    activeStatusId = null;
    detailHistory = [];
    document.documentElement.classList.remove("xsv-pane-open");
    paneEl?.classList.remove("xsv-loading");
    scheduleHighlightSync();
  }

  // Highlight active tweet in virtualized timeline
  function syncActiveTweetHighlight() {
    highlightRaf = 0;
    const articles = document.querySelectorAll('article[data-testid="tweet"]');
    for (const article of articles) {
      if (!activeStatusId || !isPaneOpen) {
        article.classList.remove("xsv-active-tweet");
        continue;
      }
      const info = extractMainTweetStatus(article);
      const isMatch = info && info.statusId === activeStatusId;
      article.classList.toggle("xsv-active-tweet", Boolean(isMatch));
    }
  }

  function scheduleHighlightSync() {
    if (highlightRaf) return;
    highlightRaf = requestAnimationFrame(syncActiveTweetHighlight);
  }

  function normalizeStatusUrl(href, { allowSubpath = false } = {}) {
    if (!href) return null;
    try {
      const parsed = new URL(href, window.location.origin);
      if (parsed.origin !== window.location.origin) return null;
      const re = allowSubpath ? ANY_STATUS_PATH_RE : STATUS_PATH_RE;
      const m = parsed.pathname.match(re);
      if (!m) return null;
      return {
        url: `${window.location.origin}/${m[1]}/status/${m[2]}`,
        username: m[1],
        statusId: m[2],
      };
    } catch (_) {
      return null;
    }
  }

  function resolveQuotedTweetStatus(nestedRoleLink, outerStatusId) {
    // 1. Check any status links directly belonging to this quote card (including /photo/1, /video/1)
    const links = nestedRoleLink.querySelectorAll('a[href*="/status/"]');
    for (const link of links) {
      if (link.closest('div[role="link"]') !== nestedRoleLink) continue;
      const info = normalizeStatusUrl(link.getAttribute("href"), {
        allowSubpath: true,
      });
      if (info && info.statusId !== outerStatusId) {
        return info;
      }
    }

    // 2. Ask MAIN-world React Fiber bridge synchronously (works for pure-text quotes with zero <a> tags)
    try {
      nestedRoleLink.dataset.xsvOuterId = outerStatusId || "";
      delete nestedRoleLink.dataset.xsvQuoteUrl;
      nestedRoleLink.dispatchEvent(
        new CustomEvent("xsv:resolve-quote", { bubbles: true })
      );
      const resolvedUrl = nestedRoleLink.dataset.xsvQuoteUrl;
      delete nestedRoleLink.dataset.xsvOuterId;
      delete nestedRoleLink.dataset.xsvQuoteUrl;
      if (resolvedUrl) {
        const info = normalizeStatusUrl(resolvedUrl, { allowSubpath: true });
        if (info && info.statusId !== outerStatusId) {
          return info;
        }
      }
    } catch (_) {}

    return null;
  }

  // Find the canonical status URL of the outer tweet (skipping nested quoted tweets / cards)
  function extractMainTweetStatus(article) {
    const timeLinks = article.querySelectorAll('a[href*="/status/"] time');
    for (const timeEl of timeLinks) {
      const link = timeEl.closest("a[href]");
      if (!link) continue;
      // Skip links belonging to a nested quoted tweet or card
      const nestedRoleLink = link.closest('div[role="link"]');
      if (nestedRoleLink && article.contains(nestedRoleLink)) continue;
      if (link.closest('[data-testid="card.wrapper"]')) continue;

      const parsed = normalizeStatusUrl(link.getAttribute("href"));
      if (parsed) return parsed;
    }

    // Fallback: any direct status link containing <time>
    for (const timeEl of timeLinks) {
      const link = timeEl.closest("a[href]");
      const parsed = normalizeStatusUrl(link?.getAttribute("href"));
      if (parsed) return parsed;
    }

    return null;
  }

  // Decide whether a click inside a tweet should open in the right pane
  function resolveClickTargetStatus(event) {
    const target = event.target;
    if (!(target instanceof Element)) return null;

    // Ignore clicks outside main timeline (e.g. header nav, modals in #layers, our own detail pane)
    if (
      target.closest("#xsv-detail-pane") ||
      target.closest("#layers") ||
      target.closest('header[role="banner"]')
    ) {
      return null;
    }

    const article = target.closest('article[data-testid="tweet"]');
    if (!article) return null;

    const nestedRoleLink = target.closest('div[role="link"]');
    const isInsideQuoteCard = Boolean(
      nestedRoleLink && article.contains(nestedRoleLink)
    );

    // Allow "Show more" on long posts (outer or quoted) to open directly in the detail pane
    const showMore = target.closest('[data-testid="tweet-text-show-more-link"]');
    if (showMore) {
      const mainInfo = extractMainTweetStatus(article);
      if (isInsideQuoteCard) {
        return (
          resolveQuotedTweetStatus(nestedRoleLink, mainInfo?.statusId) ||
          mainInfo
        );
      }
      return mainInfo;
    }

    // Never hijack videos, polls, external cards, or interactive buttons/controls
    if (
      target.closest(
        'button, [role="button"], input, textarea, select, video, audio, ' +
          '[data-testid="videoPlayer"], [data-testid="videoComponent"], ' +
          '[data-testid="card.wrapper"], [data-testid="cardPoll"], ' +
          '[data-testid="birdwatch-pivot"], [data-testid="caret"]'
      )
    ) {
      return null;
    }

    // Keep native photo lightbox when the photo has a /photo/ link;
    // inside quote cards where photos have no /photo/ link, X navigates to the quote tweet, so open it in the right pane
    const tweetPhoto = target.closest('[data-testid="tweetPhoto"]');
    if (tweetPhoto) {
      const photoLink = tweetPhoto.closest('a[href*="/photo/"]');
      if (photoLink || !isInsideQuoteCard) {
        return null;
      }
      const mainInfo = extractMainTweetStatus(article);
      return resolveQuotedTweetStatus(nestedRoleLink, mainInfo?.statusId);
    }

    // Skip clickable user avatars (which navigate to profile), but not static avatars inside quote cards
    const avatar = target.closest('[data-testid="Tweet-User-Avatar"]');
    if (avatar && (avatar.closest("a[href]") || avatar.querySelector("a[href]"))) {
      return null;
    }

    // Check explicit <a> links
    const anchor = target.closest("a[href]");
    if (anchor) {
      // Intercept direct status links (timestamp links or inline status links); keep profiles, hashtags, external links, analytics native
      const parsed = normalizeStatusUrl(anchor.getAttribute("href"));
      if (parsed) {
        return parsed;
      }
      return null;
    }

    // Check if user clicked inside a nested quoted tweet card (div[role="link"])
    if (isInsideQuoteCard) {
      const mainInfo = extractMainTweetStatus(article);
      return resolveQuotedTweetStatus(nestedRoleLink, mainInfo?.statusId);
    }

    return extractMainTweetStatus(article);
  }

  // Capture-phase click interceptor on left timeline
  document.addEventListener(
    "click",
    (event) => {
      if (!settings.enabled) return;
      if (event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!hasRoomForDetailPane()) return;

      // Don't hijack when the user is selecting text to copy
      const sel = window.getSelection();
      if (sel && sel.toString().trim().length > 0) return;

      const statusInfo = resolveClickTargetStatus(event);
      if (!statusInfo) return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      openInRightPane(statusInfo.url, statusInfo.statusId, { resetHistory: true });
    },
    true
  );

  // Close pane with Escape key in top window
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || !isPaneOpen) return;
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.isContentEditable)
      ) {
        return;
      }
      // Let X close its own modals/lightboxes first
      if (document.querySelector('#layers [role="dialog"]')) {
        return;
      }
      closePane();
    },
    true
  );

  // Receive messages from our detail iframe
  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin) return;
    if (!iframeEl || event.source !== iframeEl.contentWindow) return;

    const data = event.data;
    if (!data || typeof data !== "object") return;

    if (data.type === "xsv:ready") {
      iframeReady = true;
      paneEl?.classList.remove("xsv-loading");
      iframeEl.contentWindow.postMessage(
        { type: "xsv:settings", detailMaxWidth: settings.detailMaxWidth },
        window.location.origin
      );
      if (pendingNav) {
        const nav = pendingNav;
        pendingNav = null;
        if (nav.url !== data.url) {
          navigateDetailFrame(nav.url, nav.statusId);
        }
      }
    } else if (data.type === "xsv:reloading") {
      iframeReady = false;
    } else if (data.type === "xsv:loaded") {
      paneEl?.classList.remove("xsv-loading");
    } else if (data.type === "xsv:location" && typeof data.url === "string") {
      paneEl?.classList.remove("xsv-loading");
      // If the iframe somehow navigated to /home, ignore/close instead of showing a second timeline
      if (/^\/home\/?$/.test(data.pathname || "")) {
        closePane();
        return;
      }
      const lastUrl = detailHistory[detailHistory.length - 1];
      if (!lastUrl || normalizeUrlKey(lastUrl) !== normalizeUrlKey(data.url)) {
        detailHistory.push(data.url);
      } else {
        detailHistory[detailHistory.length - 1] = data.url;
      }
      updateHeaderUi(data.url);
    } else if (data.type === "xsv:close") {
      closePane();
    } else if (data.type === "xsv:back-or-close") {
      goBackInDetail();
    }
  });

  // Load initial settings & subscribe to popup updates
  loadSettings((loaded) => {
    settings = loaded;
    applySettingsToDom();
  });

  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const [k, v] of Object.entries(changes)) {
        settings[k] = v.newValue;
      }
      applySettingsToDom();
    });
  }

  // Bootstrap observers once DOM is available
  function initObservers() {
    syncTheme();
    syncEligibilityAndPosition();

    // Watch body background for Light/Dim/Dark theme changes
    if (document.body) {
      const themeObserver = new MutationObserver(syncTheme);
      themeObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ["style"],
      });

      // Watch SPA route transitions and virtualized tweet mounting
      let lastPath = window.location.pathname;
      const rootObserver = new MutationObserver(() => {
        if (window.location.pathname !== lastPath) {
          lastPath = window.location.pathname;
          syncEligibilityAndPosition();
        } else if (!observedPrimaryColumn || !observedPrimaryColumn.isConnected) {
          attachPrimaryColumnObserver();
        }
        if (isPaneOpen && activeStatusId) {
          scheduleHighlightSync();
        }
      });
      rootObserver.observe(document.body, { childList: true, subtree: true });
    }

    window.addEventListener("resize", () => {
      syncEligibilityAndPosition();
    });
    window.addEventListener("popstate", () => {
      syncEligibilityAndPosition();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initObservers, { once: true });
  } else {
    initObservers();
  }
})();
