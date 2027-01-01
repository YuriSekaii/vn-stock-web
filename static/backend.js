// =====================================================================
// VN STOCK AI ADVISOR - DUAL-BACKEND SMART ROUTER (Tailscale -> Cloudflare)
// 100% browser-local privacy: quicklist & auth token live ONLY in browser localStorage.
// =====================================================================
(function () {
  const GH_PAGES_URL = "https://yurisekaii.github.io/vn-stock-web/";
  const PRIMARY_API = "https://phu-ai-lab.tailbca584.ts.net/vn_stock_ai_advisor";
  const RAW_URL_JSON = "https://raw.githubusercontent.com/YuriSekaii/vn-stock-web/main/url.json";
  const AUTH_TOKEN_KEY = "vnstock_auth_token_v1";
  const QUICK_LIST_KEY = "vnstock_quick_list_v1";
  const TAILSCALE_TIMEOUT_MS = 2200;

  const isStaticHost =
    window.location.hostname.endsWith("github.io") ||
    window.location.protocol === "file:";

  const appPrefix = (!isStaticHost && window.location.pathname.startsWith("/vn_stock_ai_advisor"))
    ? "/vn_stock_ai_advisor"
    : "";

  window.GH_PAGES_URL = GH_PAGES_URL;
  window.PRIMARY_API = PRIMARY_API;
  window.IS_STATIC_HOST = isStaticHost;
  window.APP_PREFIX = appPrefix;

  if (appPrefix && !document.querySelector("base")) {
    const b = document.createElement("base");
    b.href = appPrefix + "/";
    document.head.prepend(b);
  }

  // Client-side #ql= quicklist import (URL fragment is NEVER sent to any server)
  try {
    const hash = window.location.hash || "";
    const m = hash.match(/(?:^#|&)ql=([^&]+)/);
    if (m && m[1]) {
      const incoming = decodeURIComponent(m[1])
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z0-9]{1,10}$/.test(s));
      if (incoming.length > 0) {
        let cur = [];
        try {
          const parsed = JSON.parse(localStorage.getItem(QUICK_LIST_KEY) || "[]");
          if (Array.isArray(parsed)) cur = parsed;
        } catch (e) {}
        const merged = Array.from(new Set([...cur, ...incoming]));
        localStorage.setItem(QUICK_LIST_KEY, JSON.stringify(merged));
      }
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  } catch (e) {}

  window.isUserAccountToken = function (tok) {
    return typeof tok === "string" && tok.startsWith("u2.");
  };
  window.getAuthToken = function () {
    try {
      const tok = localStorage.getItem(AUTH_TOKEN_KEY) || "";
      if (tok && !window.isUserAccountToken(tok)) {
        // Force-logout any legacy guest or pre-u2 session token stored in localStorage
        localStorage.removeItem(AUTH_TOKEN_KEY);
        return "";
      }
      return tok;
    } catch (e) { return ""; }
  };
  window.setAuthToken = function (tok) {
    try {
      if (tok && window.isUserAccountToken(tok)) localStorage.setItem(AUTH_TOKEN_KEY, String(tok));
    } catch (e) {}
  };
  window.clearAuthToken = function () {
    try { localStorage.removeItem(AUTH_TOKEN_KEY); } catch (e) {}
  };
  window.redirectToLogin = function () {
    window.clearAuthToken();
    const p = window.location.pathname || "";
    if (!p.endsWith("/login") && !p.endsWith("/login.html") && p !== "/login") {
      window.location.href = window.getLoginUrl();
    }
  };
  window.getLoginUrl = function () {
    if (isStaticHost) return "login.html";
    return appPrefix ? (appPrefix + "/login") : "/login";
  };
  window.getHomeUrl = function () {
    if (isStaticHost) return "./";
    return appPrefix ? (appPrefix + "/") : "/";
  };

  const _origFetch = window.fetch.bind(window);
  let activeBase = isStaticHost ? PRIMARY_API : appPrefix;
  let activeMode = isStaticHost ? "checking" : "direct";
  let backupUrls = [];

  function labelForBase(base) {
    if (base === PRIMARY_API) return "tailscale";
    if (base && base.includes("trycloudflare.com")) return "cloudflare";
    return "backup";
  }

  function updateRoutePill() {
    const pill = document.getElementById("backend-route-pill");
    if (!pill) return;
    if (!isStaticHost) {
      pill.style.display = "none";
      return;
    }
    pill.style.display = "inline-flex";
    if (activeMode === "tailscale") {
      pill.textContent = "🟢 Tailscale";
      pill.title = "Đang kết nối trực tiếp qua Tailscale Funnel. Bấm để đổi tuyến dự phòng.";
      pill.style.borderColor = "rgba(34, 197, 94, 0.45)";
      pill.style.color = "#86efac";
    } else if (activeMode === "cloudflare") {
      pill.textContent = "⚡ Cloudflare";
      pill.title = "Đang chạy tuyến dự phòng Cloudflare. Bấm để thử lại Tailscale.";
      pill.style.borderColor = "rgba(56, 189, 248, 0.5)";
      pill.style.color = "#7dd3fc";
    } else if (activeMode === "backup") {
      pill.textContent = "⚡ Dự Phòng";
      pill.title = "Đang chạy tuyến dự phòng HTTPS ổn định. Bấm để thử lại Tailscale.";
      pill.style.borderColor = "rgba(56, 189, 248, 0.5)";
      pill.style.color = "#7dd3fc";
    } else {
      pill.textContent = "⏳ Đang kết nối...";
    }
  }

  async function fetchBackupUrls() {
    const bust = "?t=" + Date.now();
    for (const u of [RAW_URL_JSON + bust, "./url.json" + bust]) {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 3500);
        const r = await _origFetch(u, { cache: "no-store", signal: ctrl.signal });
        clearTimeout(tid);
        if (!r.ok) continue;
        const j = await r.json();
        const cand = [];
        if (Array.isArray(j.backups)) cand.push(...j.backups);
        if (typeof j.cloudflare === "string") cand.push(j.cloudflare);
        if (typeof j.lhr === "string") cand.push(j.lhr);
        const clean = Array.from(new Set(
          cand
            .map((s) => (typeof s === "string" ? s.trim().replace(/\/+$/, "") : ""))
            .filter((s) => s.startsWith("https://") && s !== PRIMARY_API)
        ));
        if (clean.length > 0) {
          backupUrls = clean;
          return clean;
        }
      } catch (e) {}
    }
    return backupUrls;
  }

  async function probeEndpoint(base, timeoutMs) {
    if (!base) return false;
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await _origFetch(base + "/api/sentinel/ping?t=" + Date.now(), {
        method: "GET",
        cache: "no-store",
        signal: ctrl.signal,
      });
      clearTimeout(tid);
      return r.ok;
    } catch (e) {
      clearTimeout(tid);
      return false;
    }
  }

  async function resolveBackend() {
    if (!isStaticHost) {
      return { base: appPrefix, mode: "direct" };
    }
    const bkPromise = fetchBackupUrls();
    const tsOk = await probeEndpoint(PRIMARY_API, TAILSCALE_TIMEOUT_MS);
    if (tsOk) {
      activeBase = PRIMARY_API;
      activeMode = "tailscale";
      bkPromise.catch(() => {});
      updateRoutePill();
      return { base: activeBase, mode: activeMode };
    }
    const bks = await bkPromise;
    for (const bk of bks) {
      if (await probeEndpoint(bk, 5500)) {
        activeBase = bk;
        activeMode = labelForBase(bk);
        updateRoutePill();
        return { base: activeBase, mode: activeMode };
      }
    }
    activeBase = bks[0] || PRIMARY_API;
    activeMode = labelForBase(activeBase);
    updateRoutePill();
    return { base: activeBase, mode: activeMode };
  }

  window.BACKEND_READY = resolveBackend();

  window.switchBackendMode = async function () {
    if (!isStaticHost) return;
    if (!backupUrls.length) await fetchBackupUrls();
    if (activeMode === "tailscale" && backupUrls.length) {
      for (const bk of backupUrls) {
        if (await probeEndpoint(bk, 5500)) {
          activeBase = bk;
          activeMode = labelForBase(bk);
          updateRoutePill();
          return;
        }
      }
      activeBase = backupUrls[0];
      activeMode = labelForBase(activeBase);
    } else {
      const ok = await probeEndpoint(PRIMARY_API, TAILSCALE_TIMEOUT_MS);
      if (ok) {
        activeBase = PRIMARY_API;
        activeMode = "tailscale";
      } else if (backupUrls.length) {
        activeBase = backupUrls[0];
        activeMode = labelForBase(activeBase);
      }
    }
    updateRoutePill();
  };

  window.openApiEventSource = function (path) {
    const cleanPath = path.startsWith("/") ? path : ("/" + path);
    if (!isStaticHost) {
      return new EventSource(appPrefix + cleanPath);
    }
    const tok = window.getAuthToken();
    const sep = cleanPath.includes("?") ? "&" : "?";
    const full = activeBase + cleanPath + (tok ? (sep + "token=" + encodeURIComponent(tok)) : "");
    return new EventSource(full);
  };

  function withBearerHeaders(init) {
    const next = Object.assign({}, init || {});
    const headers = new Headers(next.headers || {});
    const tok = window.getAuthToken();
    if (tok && !headers.has("Authorization")) {
      headers.set("Authorization", "Bearer " + tok);
    }
    next.headers = headers;
    return next;
  }

  function maybeHandleUnauthorized(input, res) {
    if (res && res.status === 401 && typeof input === "string" && !input.startsWith("/api/auth")) {
      window.redirectToLogin();
    }
    return res;
  }

  window.fetch = async function (input, init) {
    if (typeof input === "string" && input.startsWith("/api/")) {
      if (!isStaticHost) {
        const res = await _origFetch(appPrefix ? (appPrefix + input) : input, init);
        return maybeHandleUnauthorized(input, res);
      }
      await window.BACKEND_READY;
      const reqInit = withBearerHeaders(init);
      const tryBase = activeBase;
      try {
        const res = await _origFetch(tryBase + input, reqInit);
        if (res.status >= 502 && res.status <= 504) {
          throw new Error("Gateway " + res.status);
        }
        return maybeHandleUnauthorized(input, res);
      } catch (err) {
        if (reqInit && reqInit.signal && reqInit.signal.aborted) throw err;
        const bks = backupUrls.length ? backupUrls : await fetchBackupUrls();
        const alts = [PRIMARY_API, ...bks].filter((u) => u && u !== tryBase);
        for (const alt of alts) {
          try {
            const res2 = await _origFetch(alt + input, reqInit);
            if (res2.status >= 502 && res2.status <= 504) continue;
            activeBase = alt;
            activeMode = labelForBase(alt);
            updateRoutePill();
            return maybeHandleUnauthorized(input, res2);
          } catch (e2) {}
        }
        throw err;
      }
    }
    if (!isStaticHost && appPrefix && typeof input === "string" && input.startsWith("/") && !input.startsWith(appPrefix)) {
      return _origFetch(appPrefix + input, init);
    }
    return _origFetch(input, init);
  };

  document.addEventListener("DOMContentLoaded", () => {
    updateRoutePill();
    const pill = document.getElementById("backend-route-pill");
    if (pill) {
      pill.addEventListener("click", () => { window.switchBackendMode(); });
    }
  });
})();
