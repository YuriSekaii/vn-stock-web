// =====================================================================
// VN STOCK AI ADVISOR - FRONTEND CONTROLLER (SSI iBOARD THEME)
// Routing & Auth Interceptor handled by static/backend.js
// =====================================================================

const APP_PREFIX = window.APP_PREFIX || (window.location.pathname.startsWith('/vn_stock_ai_advisor') ? '/vn_stock_ai_advisor' : '');

let currentTicker = "SSI";
let currentDate = "";
let currentStockData = null;
let activeStockPlanTab = null;
let stockLoadSeq = 0;
let stockAbortCtrl = null;
let watchlistLoadSeq = 0;
let idleSecondsLeft = 900;
let idleInterval = null;

// Safe DOM helpers to eliminate any null-reference runtime exceptions
function safeSetText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = (text !== undefined && text !== null) ? text : "";
}

function safeSetHTML(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = (html !== undefined && html !== null) ? html : "";
}

function safeSetDisplay(id, display) {
  const el = document.getElementById(id);
  if (el) el.style.display = display;
}

// ================= Personal Quick List (saved in this browser) =================
// Starts empty; the user builds it with the ⭐ buttons.
const QUICK_LIST_KEY = "vnstock_quick_list_v1";

function getSavedQuickList() {
  try {
    const list = JSON.parse(localStorage.getItem(QUICK_LIST_KEY) || "[]");
    return Array.isArray(list) ? list.filter(s => typeof s === "string" && /^[A-Z0-9]{1,10}$/.test(s)) : [];
  } catch (err) {
    return [];
  }
}

let currentUser = null;

function saveQuickList(list) {
  try {
    localStorage.setItem(QUICK_LIST_KEY, JSON.stringify(list));
  } catch (err) {
    showToast("Trình duyệt không cho lưu danh sách (chế độ ẩn danh?)");
  }
  if (currentUser && currentUser.username) {
    fetch("/api/quicklist", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbols: list })
    }).catch(() => {});
  }
}

async function initUserSession({ skipWatchlist = false } = {}) {
  try {
    const res = await fetch("/api/me");
    if (res.status === 401) {
      if (window.redirectToLogin) window.redirectToLogin();
      else window.location.href = window.getLoginUrl ? window.getLoginUrl() : (APP_PREFIX ? (APP_PREFIX + "/login") : "/login");
      return;
    }
    if (!res.ok) return;
    currentUser = await res.json();
    if (!currentUser || !currentUser.username) {
      if (window.redirectToLogin) window.redirectToLogin();
      return;
    }
    const pill = document.getElementById("user-account-pill");
    if (pill) {
      pill.style.display = "inline-flex";
      pill.textContent = `👤 ${currentUser.display_name || currentUser.username}`;
      pill.title = `Tài khoản riêng ${currentUser.username} (bấm để đổi mật khẩu)`;
    }
    const qr = await fetch("/api/quicklist");
    if (qr.ok) {
      const qd = await qr.json();
      const remote = Array.isArray(qd.symbols) ? qd.symbols : [];
      if (remote.length > 0) {
        localStorage.setItem(QUICK_LIST_KEY, JSON.stringify(remote));
        updateStarButton();
        if (!skipWatchlist) loadWatchlist();
      } else {
        const local = getSavedQuickList();
        if (local.length > 0) saveQuickList(local);
      }
    }
  } catch (err) {
    console.error("Error loading user session:", err);
  }
}

function initAccountDialog() {
  const pill = document.getElementById("user-account-pill");
  const dlg = document.getElementById("account-dialog");
  const closeBtn = document.getElementById("account-cancel");
  const saveBtn = document.getElementById("account-save-pwd");
  if (!pill || !dlg) return;
  pill.addEventListener("click", () => {
    if (!currentUser || !currentUser.username) return;
    safeSetText("account-dialog-title", `👤 Tài khoản: ${currentUser.username}`);
    safeSetText("account-dialog-info",
      "Danh mục đang giữ, kế hoạch xử lý lỗ và Bấm Nhanh của bạn được lưu riêng và tự đồng bộ trên mọi máy đăng nhập tài khoản này.");
    safeSetDisplay("account-pwd-section", "block");
    dlg.style.display = "block";
  });
  if (closeBtn) closeBtn.addEventListener("click", () => { dlg.style.display = "none"; });
  if (saveBtn) saveBtn.addEventListener("click", async () => {
    const oldPwd = (document.getElementById("acc-old-pwd") || {}).value || "";
    const newPwd = (document.getElementById("acc-new-pwd") || {}).value || "";
    if (newPwd.length < 6) {
      showToast("Mật khẩu mới cần ít nhất 6 ký tự");
      return;
    }
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ old_password: oldPwd, new_password: newPwd })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      if (data.token && window.setAuthToken) window.setAuthToken(data.token);
      document.getElementById("acc-old-pwd").value = "";
      document.getElementById("acc-new-pwd").value = "";
      dlg.style.display = "none";
      showToast("🔑 Đã đổi mật khẩu thành công!");
    } catch (err) {
      showToast(`Chưa đổi được mật khẩu: ${err.message}`);
    }
  });
}

function addToQuickList(symbol) {
  const list = getSavedQuickList();
  if (list.includes(symbol)) {
    showToast(`Mã ${symbol} đã có trong Bấm Nhanh`);
    return;
  }
  list.push(symbol);
  saveQuickList(list);
  showToast(`⭐ Đã lưu ${symbol} vào Bấm Nhanh`);
  updateStarButton();
  loadWatchlist();
}

function removeFromQuickList(symbol) {
  saveQuickList(getSavedQuickList().filter(s => s !== symbol));
  updateStarButton();
  loadWatchlist();
}

// Star toggle in the stock header reflects whether the open stock is saved
function updateStarButton() {
  updateHoldingButton();
  const btn = document.getElementById("btn-star-ticker");
  if (!btn) return;
  const saved = getSavedQuickList().includes(currentTicker);
  btn.classList.toggle("saved", saved);
  btn.textContent = saved ? "★ Đã lưu" : "☆ Lưu Bấm Nhanh";
  btn.title = saved ? `Bỏ ${currentTicker} khỏi Bấm Nhanh` : `Lưu ${currentTicker} vào Bấm Nhanh`;
}

// Initialize when DOM is ready
document.addEventListener("DOMContentLoaded", () => {
  if (window.IS_STATIC_HOST && !window.getAuthToken()) {
    window.location.href = window.getLoginUrl();
    return;
  }
  const logoutBtn = document.getElementById("btn-logout");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", (e) => {
      if (window.clearAuthToken) window.clearAuthToken();
      if (window.IS_STATIC_HOST) {
        e.preventDefault();
        window.location.href = window.getLoginUrl();
      }
    });
  }
  const migrateBtn = document.getElementById("btn-open-stable-web");
  if (migrateBtn && !window.IS_STATIC_HOST && window.location.hostname.includes("ts.net") && window.GH_PAGES_URL) {
    migrateBtn.style.display = "block";
    migrateBtn.addEventListener("click", () => {
      const ql = getSavedQuickList();
      const hash = ql.length ? ("#ql=" + encodeURIComponent(ql.join(","))) : "";
      window.location.href = window.GH_PAGES_URL + hash;
    });
  }
  initEventListeners();
  syncAppVersion();
  initAccountDialog();
  initMarketView();
  initPortfolioView();
  initRankingView();
  initNewsView();
  Promise.all([initUserSession({ skipWatchlist: true }), loadDates({ deferInitialLoads: true })]).then(() => {
    loadWatchlist();
    loadStockDetail(currentTicker);
  });
  startIdleWatchdog();
  initAlerts();
  initHoldingDialog();
});

function initEventListeners() {
  // Search custom ticker
  const searchInput = document.getElementById("search-ticker-input");
  const searchBtn = document.getElementById("btn-search-ticker");
  
  const performSearch = () => {
    const val = searchInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!val) return;
    if (val === "VNINDEX" || val === "VNI") {
      openMarketIndex("VNINDEX");
      return;
    }
    if (val === "VN30") {
      openMarketIndex("VN30");
      return;
    }
    if (val === "VN30F1M" || val === "F1M") {
      openMarketIndex("VN30F1M");
      return;
    }
    selectTicker(val);
  };

  searchBtn.addEventListener("click", performSearch);
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") performSearch();
  });

  // Save searched ticker (or the one on screen) into the personal quick list
  document.getElementById("btn-save-ticker").addEventListener("click", () => {
    const val = searchInput.value.trim().toUpperCase() || currentTicker;
    if (!/^[A-Z0-9]{1,10}$/.test(val)) {
      showToast("Mã cổ phiếu không hợp lệ");
      return;
    }
    if (val !== currentTicker) selectTicker(val);
    addToQuickList(val);
    searchInput.value = "";
  });

  document.getElementById("btn-star-ticker").addEventListener("click", () => {
    if (getSavedQuickList().includes(currentTicker)) removeFromQuickList(currentTicker);
    else addToQuickList(currentTicker);
  });
  updateStarButton();

  document.getElementById("btn-reset-quick").addEventListener("click", () => {
    if (!confirm("Xóa hết các mã trong Bấm Nhanh?")) return;
    saveQuickList([]);
    updateStarButton();
    loadWatchlist();
  });

  // Date select changed
  const dateSelect = document.getElementById("date-selector");
  dateSelect.addEventListener("change", (e) => {
    currentDate = e.target.value;
    activeStockPlanTab = null;
    loadWatchlist();
    loadStockDetail(currentTicker);
  });

  // Tabs switching
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach(c => c.classList.remove("active"));
      
      btn.classList.add("active");
      const targetId = btn.getAttribute("data-target");
      const targetContent = document.getElementById(targetId);
      if (targetContent) targetContent.classList.add("active");
    });
  });

  // AI Re-Analyze Button
  const btnAi = document.getElementById("btn-trigger-ai");
  btnAi.addEventListener("click", triggerAiAnalysis);

  // User activity resets idle timer
  window.addEventListener("click", resetIdleHeartbeat);
  window.addEventListener("keydown", resetIdleHeartbeat);
}

// ================= API Loaders =================
async function loadDates({ deferInitialLoads = false } = {}) {
  try {
    const res = await fetch("/api/dates");
    if (res.status === 401) {
      if (window.IS_STATIC_HOST && window.clearAuthToken) window.clearAuthToken();
      window.location.href = window.getLoginUrl ? window.getLoginUrl() : (APP_PREFIX ? (APP_PREFIX + "/login") : "/login");
      return;
    }
    const data = await res.json();
    const select = document.getElementById("date-selector");
    select.innerHTML = "";
    
    data.dates.forEach(d => {
      const opt = document.createElement("option");
      opt.value = d;
      opt.textContent = `📅 ${d}`;
      select.appendChild(opt);
    });

    currentDate = data.default_date || data.dates[0];
    select.value = currentDate;
    
    if (!deferInitialLoads) {
      // Load Watchlist & initial stock
      loadWatchlist();
      loadStockDetail(currentTicker);
    }
  } catch (err) {
    console.error("Error loading dates:", err);
  }
}

async function loadWatchlist(attempt = 0) {
  const seq = ++watchlistLoadSeq;
  const saved = getSavedQuickList();
  const container = document.getElementById("watchlist-grid");
  if (!container) return;
  try {
    safeSetDisplay("btn-reset-quick", saved.length > 0 ? "inline-block" : "none");

    if (saved.length === 0) {
      container.innerHTML = `<div class="quick-list-empty">Chưa có mã nào. Mở một mã rồi bấm ☆ Lưu Bấm Nhanh, hoặc gõ mã ở ô tìm kiếm rồi bấm ⭐ Lưu.</div>`;
      safeSetText("watchlist-count", "0");
      return;
    }

    safeSetText("watchlist-count", String(saved.length));
    if (!container.querySelector(".stock-pill")) {
      container.innerHTML = `<div class="quick-list-empty">Đang tải ${saved.length} mã Bấm Nhanh...</div>`;
    }

    const url = `/api/watchlist?date=${encodeURIComponent(currentDate)}&symbols=${encodeURIComponent(saved.join(","))}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !Array.isArray(data.watchlist)) throw new Error("Invalid watchlist payload");
    if (seq !== watchlistLoadSeq) return;
    container.innerHTML = "";
    safeSetText("watchlist-count", String(data.watchlist.length));

    data.watchlist.forEach(item => {
      const pill = document.createElement("div");
      pill.className = `stock-pill ${item.symbol === currentTicker ? 'active' : ''}`;
      pill.setAttribute("data-symbol", item.symbol);
      pill.addEventListener("click", () => selectTicker(item.symbol));

      let actionClass = "action-pill-hold";
      if (!item.has_advice) actionClass = "action-pill-pending";
      else if (item.action.includes("MUA")) actionClass = "action-pill-buy";
      else if (item.action.includes("CẮT LỖ") || item.action.includes("BÁN HẠ TỶ TRỌNG")) actionClass = "action-pill-stop";
      else if (item.action.includes("BÁN") || item.action.includes("CHỐT LỜI")) actionClass = "action-pill-sell";

      let changeColor = item.change_pct > 0 ? "var(--color-up)" : (item.change_pct < 0 ? "var(--color-down)" : "var(--color-ref)");
      let changePrefix = item.change_pct > 0 ? "+" : "";

      pill.innerHTML = `
        <div class="stock-pill-symbol">${item.symbol}</div>
        <div style="font-size: 11px; font-weight: 700; color: ${changeColor};">
          ${item.current_price ? (item.current_price.toLocaleString('vi-VN') + 'đ') : item.exchange}
        </div>
        <div class="stock-pill-action ${actionClass}">${item.action}</div>
      `;

      const holdBtn = document.createElement("button");
      holdBtn.className = `stock-pill-hold ${item.holding ? "on" : ""}`;
      holdBtn.title = item.holding ? `Sửa giá vốn và số cổ phiếu ${item.symbol} bạn đang giữ` : `Nhập giá vốn và số cổ phiếu nếu bạn đang giữ ${item.symbol}`;
      holdBtn.innerHTML = item.holding ? holdingLine(item.holding) : "💼 Nhập giá vốn";
      holdBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openHoldingDialog(item.symbol, item.holding);
      });
      pill.appendChild(holdBtn);

      const removeBtn = document.createElement("button");
      removeBtn.className = "stock-pill-remove";
      removeBtn.title = `Bỏ ${item.symbol} khỏi Bấm Nhanh`;
      removeBtn.textContent = "✕";
      removeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        removeFromQuickList(item.symbol);
      });
      pill.appendChild(removeBtn);

      container.appendChild(pill);
    });
  } catch (err) {
    console.error("Error loading watchlist:", err);
    if (seq !== watchlistLoadSeq) return;
    if (!container.querySelector(".stock-pill") && saved.length > 0) {
      container.innerHTML = "";
      saved.forEach(sym => {
        const pill = document.createElement("div");
        pill.className = `stock-pill ${sym === currentTicker ? 'active' : ''}`;
        pill.setAttribute("data-symbol", sym);
        pill.addEventListener("click", () => selectTicker(sym));
        pill.innerHTML = `<div class="stock-pill-symbol">${sym}</div><div class="stock-pill-action action-pill-pending">Đang tải lại...</div>`;
        container.appendChild(pill);
      });
    }
    if (attempt < 2) {
      setTimeout(() => {
        if (seq === watchlistLoadSeq) loadWatchlist(attempt + 1);
      }, 1500 * (attempt + 1));
    }
  }
}

// ================= Holdings (average buy price + shares, kept on the server) =================
// The server uses them for the advice (hold / take profit at avg + 2 ATR) and for the sell price alerts.
function holdingLine(h) {
  if (!h) return "";
  const pnl = h.pnl_pct == null ? "" :
    `<span style="color: ${h.pnl_pct >= 0 ? "var(--color-up)" : "var(--color-down)"};">${h.pnl_pct > 0 ? "+" : ""}${Number(h.pnl_pct).toLocaleString('vi-VN')}%</span>`;
  return `💼 ${Number(h.shares).toLocaleString('vi-VN')} cp · vốn ${Number(h.avg_price).toLocaleString('vi-VN')}đ ${pnl}`;
}

// "25.300", "25300" -> 25300; "25,3" or "25.3" -> 25300 (prices are often typed in thousands)
function parseVnPrice(text) {
  const s = String(text || "").trim().replace(/\s|đ/gi, "");
  if (!s) return 0;
  let v = /^\d{1,3}([.,]\d{3})+$/.test(s) ? Number(s.replace(/[.,]/g, "")) : Number(s.replace(",", "."));
  if (!isFinite(v) || v <= 0) return NaN;
  if (v < 1000) v = Math.round(v * 1000);
  return Math.round(v);
}

let holdingSymbol = null;
let holdingsMap = {};

async function loadHoldings() {
  try {
    const res = await fetch("/api/holdings");
    if (res.ok) holdingsMap = (await res.json()).holdings || {};
  } catch (e) { /* keep the last map */ }
  updateHoldingButton();
}

// Header button for the open stock: enter or edit what you hold
function updateHoldingButton() {
  const btn = document.getElementById("btn-holding-ticker");
  if (!btn) return;
  const h = holdingsMap[currentTicker];
  btn.classList.toggle("saved", !!h);
  btn.textContent = h ? `💼 Đang giữ ${Number(h.shares).toLocaleString('vi-VN')} cp · vốn ${Number(h.avg_price).toLocaleString('vi-VN')}đ`
                      : "💼 Nhập giá vốn";
  btn.title = h ? `Sửa giá vốn và số cổ phiếu ${currentTicker} bạn đang giữ` : `Bạn đang giữ ${currentTicker}? Nhập giá vốn và số cổ phiếu`;
}

function openHoldingDialog(symbol, h) {
  holdingSymbol = symbol;
  document.getElementById("holding-title").textContent = `💼 ${symbol}: bạn đang giữ bao nhiêu?`;
  document.getElementById("holding-price").value = h ? Number(h.avg_price).toLocaleString('vi-VN') : "";
  document.getElementById("holding-shares").value = h ? String(h.shares) : "";
  const bdEl = document.getElementById("holding-buy-date");
  if (bdEl) bdEl.value = (h && h.buy_date) ? String(h.buy_date).slice(0, 10) : new Date().toISOString().slice(0, 10);
  document.getElementById("holding-remove").style.display = h ? "inline-block" : "none";
  updateHoldingPreview();
  document.getElementById("holding-dialog").style.display = "block";
  document.getElementById("holding-price").focus();
}

function closeHoldingDialog() {
  document.getElementById("holding-dialog").style.display = "none";
  holdingSymbol = null;
}

function updateHoldingPreview() {
  const price = parseVnPrice(document.getElementById("holding-price").value);
  const shares = Number(String(document.getElementById("holding-shares").value).replace(/[.,\s]/g, ""));
  const el = document.getElementById("holding-preview");
  if (!price || !shares) { el.textContent = ""; return; }
  el.textContent = isNaN(price) || !isFinite(shares)
    ? "Giá hoặc số cổ phiếu chưa đúng"
    : `Giá vốn ${price.toLocaleString('vi-VN')}đ × ${shares.toLocaleString('vi-VN')} cp = ${(price * shares).toLocaleString('vi-VN')}đ`;
}

async function saveHolding(remove) {
  const sym = holdingSymbol;
  if (!sym) return;
  let price = 0, shares = 0;
  if (!remove) {
    price = parseVnPrice(document.getElementById("holding-price").value);
    shares = Number(String(document.getElementById("holding-shares").value).replace(/[.,\s]/g, ""));
    if (!price || isNaN(price) || !Number.isInteger(shares) || shares <= 0) {
      showToast("Nhập giá vốn (ví dụ 25.300) và số cổ phiếu (ví dụ 1000)");
      return;
    }
  }
  try {
    const bdEl = document.getElementById("holding-buy-date");
    const buyDate = (!remove && bdEl && bdEl.value) ? bdEl.value.trim() : null;
    const res = await fetch(`/api/holdings/${encodeURIComponent(sym)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ avg_price: price, shares: shares, buy_date: buyDate })
    });
    if (!res.ok) throw new Error((await res.json()).detail || `HTTP ${res.status}`);
    closeHoldingDialog();
    await loadHoldings();
    showToast(remove ? `Đã bỏ ${sym} khỏi danh sách đang giữ` : `💼 Đã lưu ${sym}. Lời khuyên sẽ được làm lại theo giá vốn của bạn.`);
    loadWatchlist();
    loadAlerts();
    if (sym === currentTicker) loadStockDetail(sym);
    const pfEl = document.getElementById("view-portfolio");
    if (pfEl && pfEl.style.display !== "none") loadPortfolioPlan();
  } catch (err) {
    showToast(`Chưa lưu được: ${err.message}`);
  }
}

function initHoldingDialog() {
  document.getElementById("btn-holding-ticker").addEventListener("click", () => openHoldingDialog(currentTicker, holdingsMap[currentTicker]));
  loadHoldings();
  document.getElementById("holding-save").addEventListener("click", () => saveHolding(false));
  document.getElementById("holding-remove").addEventListener("click", () => saveHolding(true));
  document.getElementById("holding-cancel").addEventListener("click", closeHoldingDialog);
  ["holding-price", "holding-shares"].forEach(id => {
    const el = document.getElementById(id);
    el.addEventListener("input", updateHoldingPreview);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") saveHolding(false); if (e.key === "Escape") closeHoldingDialog(); });
  });
}

function selectTicker(symbol, opts = {}) {
  closeJobStream();
  currentTicker = symbol.toUpperCase();
  activeStockPlanTab = (opts && opts.planTab && opts.planTab !== "current") ? opts.planTab : null;
  document.querySelectorAll(".stock-pill").forEach(p => {
    p.classList.toggle("active", p.getAttribute("data-symbol") === currentTicker);
  });
  safeSetText("header-ticker", currentTicker);
  safeSetText("header-price-change", "Đang tải...");
  updateStarButton();
  loadStockDetail(currentTicker);
}

function getEffectiveStockView(rawData) {
  if (!rawData || !rawData.advice || rawData.advice.has_position) return rawData;
  const tabPlans = rawData.advice.active_tab_plans;
  if (!tabPlans || !activeStockPlanTab || !tabPlans[activeStockPlanTab]) return rawData;
  const tp = tabPlans[activeStockPlanTab];
  const baseAdv = rawData.advice;
  const advCopy = {
    ...baseAdv,
    action: tp.action || baseAdv.action,
    recommended_position_pct: tp.allocation_pct ?? baseAdv.recommended_position_pct,
    buy_zone_min: tp.buy_zone_min || baseAdv.buy_zone_min,
    buy_zone_max: tp.buy_zone_max || baseAdv.buy_zone_max,
    sell_target_min: tp.sell_target_min || baseAdv.sell_target_min,
    sell_target_max: tp.sell_target_max || baseAdv.sell_target_max,
    stop_loss_price: tp.stop_loss_price || 0,
    expected_holding_days: tp.expected_holding_days || baseAdv.expected_holding_days,
    orders: Array.isArray(tp.orders) && tp.orders.length ? tp.orders : baseAdv.orders,
    order_placeable: tp.order_placeable !== undefined ? Boolean(tp.order_placeable) : true,
    _activePlanTab: tp.tab_key,
    _activePlanMeta: tp,
  };
  if (tp.reason_vi) {
    advCopy.cycle_summary_vi = tp.reason_vi;
    const plain = v => Number(v || 0).toLocaleString("vi-VN");
    const holdD = tp.expected_holding_days || 7;
    const waitD = tp.order_valid_sessions || 2;
    const stopTxt = tp.stop_loss_price > 0 ? ` Cắt lỗ nếu đóng cửa từ ${plain(tp.stop_loss_price)}đ trở xuống (-5%).` : "";
    const sellSigTxt = tp.sell_signal_exit_pct ? ` Sau T+2.5, nếu Bán Ngay từ ${tp.sell_signal_exit_pct}% trở lên thì chủ động hạ dần lệnh LO bán về sát giá tham chiếu.` : "";
    const tpOrds = Array.isArray(tp.orders) ? tp.orders : [];
    let ordBullet = "";
    let verdictPlan = "";
    if (tpOrds.length > 1) {
      const parts = tpOrds.map(o => `lệnh ${Number(o.n)} (${Number(o.pct || 0)}% vốn) mua ${plain(o.buy)}đ → bán ${plain(o.sell)}đ`);
      ordBullet = `Chia 2 lệnh mua LO (tổng ${tp.allocation_pct}% vốn, hiệu lực ${waitD} phiên): ${parts.join("; ")}.${stopTxt}`;
      verdictPlan = `chia 2 lệnh LO (${parts.join("; ")}, hiệu lực ${waitD} phiên), giữ tối đa ${holdD} phiên`;
    } else {
      ordBullet = `Đặt lệnh mua LO sát giá ở ${plain(tp.buy_zone_max)}đ (tỷ trọng ${tp.allocation_pct}% vốn, hiệu lực ${waitD} phiên). Khớp thì kê bán chốt lời nhanh ở ${plain(tp.sell_target_min)}đ.${stopTxt}`;
      verdictPlan = `kê lệnh mua LO sát giá ở ${plain(tp.buy_zone_max)}đ (hiệu lực ${waitD} phiên), chốt lời nhanh ${plain(tp.sell_target_min)}đ, giữ tối đa ${holdD} phiên`;
    }
    advCopy.advice_bullets_vi = [
      `Kế hoạch theo bảng "${tp.tab_label_vi}": ${tp.reason_vi}`,
      ordBullet,
      `Giữ tối đa ${holdD} phiên; quá hạn chưa khớp mục tiêu bán thì bán đóng cửa.${sellSigTxt}`,
    ];
    if (baseAdv.now_signal && typeof baseAdv.now_signal === "object") {
      advCopy.now_signal = {
        ...baseAdv.now_signal,
        verdict_vi: `Đang xem kế hoạch "${tp.tab_label_vi}": ${verdictPlan}.`,
      };
    }
  }
  if (baseAdv.price_forecast && typeof baseAdv.price_forecast === "object") {
    const fcCopy = { ...baseAdv.price_forecast };
    if (advCopy.now_signal) fcCopy.now_signal = advCopy.now_signal;
    if (fcCopy.next_day_reach && typeof fcCopy.next_day_reach === "object") {
      const nrCopy = { ...fcCopy.next_day_reach };
      if (Array.isArray(tp.order_markers)) nrCopy.order_markers = tp.order_markers;
      if (nrCopy.reach_30m && Array.isArray(tp.reach_30m_order_markers)) {
        nrCopy.reach_30m = { ...nrCopy.reach_30m, order_markers: tp.reach_30m_order_markers };
        fcCopy.reach_30m = nrCopy.reach_30m;
      }
      if (nrCopy.next_session_preview && Array.isArray(tp.next_preview_order_markers)) {
        nrCopy.next_session_preview = { ...nrCopy.next_session_preview, order_markers: tp.next_preview_order_markers };
      }
      fcCopy.next_day_reach = nrCopy;
    }
    advCopy.price_forecast = fcCopy;
  }
  return { ...rawData, advice: advCopy };
}

async function loadStockDetail(ticker, forceRefresh = false, autoTrigger = true) {
  const seq = ++stockLoadSeq;
  if (stockAbortCtrl) {
    try { stockAbortCtrl.abort(); } catch (e) {}
  }
  const ctrl = new AbortController();
  stockAbortCtrl = ctrl;
  showLoadingState();
  try {
    const url = `/api/stock/${encodeURIComponent(ticker)}?date=${encodeURIComponent(currentDate)}&force_refresh=${forceRefresh}&auto_trigger=${autoTrigger}`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) {
      throw new Error(`HTTP Error: ${res.status}`);
    }
    const data = await res.json();
    if (seq !== stockLoadSeq) return;
    currentStockData = data;
    renderStockDetail(data);
    renderPlotlyChart(getEffectiveStockView(data));

    if (data.needs_ai && data.job_id) {
      showToast(`🤖 Đã kích hoạt Antigravity AI Agent phân tích chuyên sâu cho mã ${ticker}...`);
      subscribeToJobTrigger(data.job_id, ticker);
    }
  } catch (err) {
    if (err && err.name === "AbortError") return;
    if (seq !== stockLoadSeq) return;
    console.error("Error loading stock detail:", err);
    showToast(`Lỗi tải dữ liệu cho mã ${ticker}: ${err.message}`);
    finishAnalyzingState();
  }
}

function showLoadingState() {
  const btn = document.getElementById("btn-trigger-ai");
  if (btn) btn.disabled = true;
  const txt = document.getElementById("btn-trigger-ai-text");
  if (txt) txt.textContent = "Đang tải dữ liệu...";
}

// ================= Render Views =================
function renderStockDetail(rawData) {
  if (!rawData || !rawData.metadata) {
    console.warn("Invalid stock data passed to renderStockDetail:", rawData);
    return;
  }
  const rawTabPlans = (!rawData.advice || rawData.advice.has_position) ? null : (rawData.advice.active_tab_plans || null);
  if (activeStockPlanTab && (!rawTabPlans || !rawTabPlans[activeStockPlanTab])) {
    activeStockPlanTab = null;
  }
  const data = getEffectiveStockView(rawData);
  const meta = data.metadata || {};
  const analysis = data.analysis || {};
  const adv = data.advice;
  const hasAuthenticAdvice = Boolean(adv && adv.action && !data.needs_ai);

  // 1. Stock Header (Hard Facts: Current Price, Reference Price, Ceiling, Floor, Timestamp)
  safeSetText("header-ticker", meta.symbol || "--");
  safeSetText("header-exchange", meta.exchange ? `Sàn ${meta.exchange}` : "--");
  safeSetText("header-timestamp", `Cập nhật: ${meta.current_timestamp || '--'}`);

  const currentPrice = Number(meta.current_price) || 0;
  const refPrice = Number(meta.reference_price) || 0;
  const priceChange = currentPrice - refPrice;
  const pctChange = refPrice > 0 ? ((priceChange / refPrice) * 100) : 0;

  const bigPriceEl = document.getElementById("header-current-price");
  const changeSubEl = document.getElementById("header-price-change");

  if (bigPriceEl) {
    bigPriceEl.textContent = `${currentPrice.toLocaleString('vi-VN')} VNĐ`;
  }
  let sign = priceChange > 0 ? "+" : "";
  if (changeSubEl) {
    changeSubEl.textContent = `${sign}${priceChange.toLocaleString('vi-VN')} (${sign}${pctChange.toFixed(2)}%)`;
  }

  let changeColor = "var(--color-ref)";
  if (priceChange > 0) changeColor = "var(--color-up)";
  else if (priceChange < 0) changeColor = "var(--color-down)";

  if (bigPriceEl) bigPriceEl.style.color = changeColor;
  if (changeSubEl) changeSubEl.style.color = changeColor;

  safeSetText("header-ceiling-price", meta.ceiling_price ? meta.ceiling_price.toLocaleString('vi-VN') : "--");
  safeSetText("header-ref-price", meta.reference_price ? meta.reference_price.toLocaleString('vi-VN') : "--");
  safeSetText("header-floor-price", meta.floor_price ? meta.floor_price.toLocaleString('vi-VN') : "--");
  // Round away float noise like 7.000000000000001 (also covers older cached values)
  const limitPct = Number((meta.limit_pct || 7).toFixed(2));
  safeSetText("header-ceiling-label", `TRẦN (+${limitPct}%)`);
  safeSetText("header-floor-label", `SÀN (-${limitPct}%)`);

  // 2. Action Card Control
  if (!hasAuthenticAdvice) {
    safeSetDisplay("card-ai-waiting", "block");
    safeSetDisplay("card-advice-content", "none");
    safeSetText("waiting-status-text", "⏳ Đang tính khuyến nghị...");
  } else {
    safeSetDisplay("card-ai-waiting", "none");
    safeSetDisplay("card-advice-content", "block");

    const actionStr = String(adv.action || "QUAN SÁT").toUpperCase();
    const badgeEl = document.getElementById("card-action-badge");
    if (badgeEl) {
      badgeEl.textContent = `KHUYẾN NGHỊ: ${actionStr}`;
      badgeEl.className = "action-badge";
      if (actionStr.includes("MUA")) badgeEl.classList.add("badge-buy");
      else if (actionStr.includes("CẮT LỖ") || actionStr.includes("BÁN HẠ TỶ TRỌNG")) badgeEl.classList.add("badge-stop");
      else if (actionStr.includes("BÁN") || actionStr.includes("CHỐT LỜI")) badgeEl.classList.add("badge-sell");
      else badgeEl.classList.add("badge-hold");
    }

    const coded = adv.source === "Ma_Kiem_Chung_V11";
    const setupText = coded ? "" : (adv.setup_type && adv.setup_type !== "NONE" ? `⚡ ${adv.setup_type}` : "");
    safeSetText("card-setup-badge", setupText);
    safeSetDisplay("card-setup-badge", setupText ? "" : "none");
    safeSetText("card-pos-badge", `💼 TỶ TRỌNG: ${adv.recommended_position_pct ?? 0}%`);
    const convEl = document.getElementById("card-conviction-badge");
    if (convEl) {
      const scoreTxt = adv.score_label_vi ? `🎯 ${adv.score_label_vi}` : `🎯 ${adv.action_conviction_score ?? 85}%`;
      convEl.innerHTML = `${escapeHtml(scoreTxt)} <span class="help-dot" aria-hidden="true">?</span>`;
    }

    // Active Tab 2 / Tab 3 Plan Switcher (keeps Stock Detail & Reachability Chart 100% coherent with Ranking cards)
    const swEl = document.getElementById("card-plan-switcher");
    if (swEl) {
      const tabKeys = rawTabPlans ? Object.keys(rawTabPlans) : [];
      if (tabKeys.length > 0) {
        const plainSw = v => Number(v || 0).toLocaleString("vi-VN");
        const btns = [];
        tabKeys.forEach(tk => {
          const tp = rawTabPlans[tk];
          const isAct = activeStockPlanTab === tk;
          const icon = tk === "buy_signal" ? "⚡" : "✨";
          const pxTxt = tp.buy_zone_max > 0 ? ` (${plainSw(tp.buy_zone_max)}đ → ${plainSw(tp.sell_target_min)}đ)` : "";
          btns.push(`<button type="button" class="plan-sw-btn is-sb${isAct ? " active" : ""}" data-plan-tab="${escapeHtml(tk)}">${icon} ${escapeHtml(tp.tab_label_vi)}${pxTxt}</button>`);
        });
        btns.push(`<button type="button" class="plan-sw-btn${!activeStockPlanTab ? " active" : ""}" data-plan-tab="current">📊 Gom chỉnh 20p (Hiện tại)</button>`);
        swEl.innerHTML = `<span class="plan-switcher-label">Kế hoạch đang xem:</span>${btns.join("")}`;
        swEl.style.display = "flex";
        swEl.querySelectorAll(".plan-sw-btn").forEach(btn => {
          btn.addEventListener("click", () => {
            const nextTab = btn.getAttribute("data-plan-tab");
            activeStockPlanTab = (nextTab && nextTab !== "current") ? nextTab : null;
            if (currentStockData) {
              renderStockDetail(currentStockData);
              renderPlotlyChart(getEffectiveStockView(currentStockData));
            }
          });
        });
      } else {
        swEl.style.display = "none";
        swEl.innerHTML = "";
      }
    }

    const fc = adv.price_forecast || null;

    // KPIs
    const buyMin = Number(adv.buy_zone_min) || 0;
    const buyMax = Number(adv.buy_zone_max) || 0;
    const sellMin = Number(adv.sell_target_min) || 0;
    const sellMax = Number(adv.sell_target_max) || 0;
    const stopLoss = Number(adv.stop_loss_price) || 0;
    const holdDays = Number(adv.expected_holding_days) || 0;

    const plain = v => Number(v).toLocaleString('vi-VN');
    const ords = Array.isArray(adv.orders) ? adv.orders : [];
    const sells = Array.isArray(adv.sells) ? adv.sells : [];
    const lines = (xs, key) => xs.map(o => `Lệnh ${Number(o.n)}: ${plain(o[key])}`).join("<br>");
    const buyEl = document.getElementById("kpi-buy-zone");
    const sellEl = document.getElementById("kpi-sell-target");
    const ob3Live = fc && fc.orderbook_flow && fc.orderbook_flow.ob3;
    const isFloorLocked = Boolean(
      (ob3Live && (ob3Live.ob_signal_tier === "floor_lock" || ob3Live.floor_lock))
      || /kẹt sàn/i.test(String(adv.cycle_summary_vi || ""))
    );
    const tfCard = (adv && adv.toxic_filter) || (analysis && analysis.toxic_filter) || null;
    const isToxicExcluded = Boolean(tfCard && tfCard.tier === "exclude");
    const buyPlaceable = ords.length > 0 ? ords.some(o => o.placeable !== false) : adv.order_placeable;
    let buySubHtml = "";
    if (isToxicExcluded && !adv.has_position) {
      buySubHtml = `<div class="kpi-sub kpi-sub-warn">Tạm ngưng mua (rủi ro cao)</div>`;
    } else if ((ords.length > 0 || buyMin > 0) && isFloorLocked && (actionStr.includes("QUAN SÁT") || adv.buy_more_eligible)) {
      buySubHtml = `<div class="kpi-sub kpi-sub-warn">Tạm ngưng mua (kẹt sàn)</div>`;
    } else if (adv.buy_more_eligible && (ords.length > 0 || buyMin > 0)) {
      const rankTag = adv.list_rank ? ` (Top ${Number(adv.list_rank)} gợi ý)` : "";
      const sessTxt = adv.order_session_today ? "phiên nay" : "phiên mai";
      const flrNote = (buyPlaceable === false && Number(adv.order_floor) > 0)
        ? ` • chưa đặt được ${sessTxt} (sàn ${plain(adv.order_floor)}đ)`
        : "";
      buySubHtml = `<div class="kpi-sub">Mua thêm hạ giá vốn${rankTag}${flrNote}</div>`;
    } else if (ords.length > 0 && buyPlaceable === false && Number(adv.order_floor) > 0) {
      const sessTxt = adv.order_session_today ? "phiên nay" : "phiên mai";
      buySubHtml = `<div class="kpi-sub">Chưa đặt được ${sessTxt} (sàn ${plain(adv.order_floor)}đ)</div>`;
    }
    if (buyEl) {
      const buyMainHtml = ords.length > 1
        ? lines(ords, "buy")
        : escapeHtml(buyMin > 0 ? fmtRange(buyMin, buyMax, plain) : (isToxicExcluded && !adv.has_position ? "Không mua mới" : (adv.has_position ? "Không mua thêm" : "Chờ điểm mua")));
      buyEl.innerHTML = buyMainHtml + buySubHtml;
    }
    if (sellEl) {
      if (sells.length > 1) {
        const isRec = sells.some(x => x.recovery_mode);
        sellEl.innerHTML = isRec
          ? sells.map(x => `Mốc ${Number(x.n)} (50%): ${plain(x.sell)}`).join("<br>")
          : sells.map(x => `${plain(x.sell)} (mua ${plain(x.buy)})`).join("<br>");
      } else if (ords.length > 1 && !sells.length) {
        const ordSells = ords.map(o => Number(o.sell) || 0).filter(v => v > 0);
        const allSameSell = ordSells.length === ords.length && ordSells.every(v => v === ordSells[0]);
        sellEl.innerHTML = allSameSell
          ? escapeHtml(`Chung ${ords.length} lệnh: ${plain(ordSells[0])}đ`)
          : lines(ords, "sell");
      } else {
        sellEl.innerHTML = escapeHtml(sellMin > 0 ? fmtRange(sellMin, sellMax, plain) : "Theo dõi cản");
      }
    }
    const activeTp = adv._activePlanMeta || null;
    if (activeTp && stopLoss > 0) {
      safeSetText("kpi-stop-loss", `Đóng cửa ≤ ${stopLoss.toLocaleString('vi-VN')} (-5%)`);
    } else {
      safeSetText("kpi-stop-loss", stopLoss > 0 ? `Thủng ${stopLoss.toLocaleString('vi-VN')}` : `Bán sau ${holdDays || 20} phiên`);
    }
    if (activeTp && activeTp.order_valid_sessions) {
      safeSetText("kpi-holding-days", `≤${holdDays || 7} phiên (lệnh ${activeTp.order_valid_sessions}p)`);
    } else {
      safeSetText("kpi-holding-days", `~${holdDays || 5} phiên`);
    }

    // Situational Price Forecast, Calibrated Direction & Stopping Zones, and Underwater Recovery Strip
    const fcEl = document.getElementById("card-forecast-strip");
    if (fcEl) {
      let toxicHtml = "";
      if (tfCard && tfCard.tier && tfCard.tier !== "clean") {
        const isExcl = tfCard.tier === "exclude";
        const tCls = isExcl ? "tf-exclude" : "tf-half";
        const tIcon = isExcl ? "🚫" : "⚠️";
        const tTitle = isExcl
          ? "BỘ LỌC RỦI RO CAO — TỰ ĐỘNG LOẠI MUA MỚI"
          : "BỘ LỌC RỦI RO — TỰ ĐỘNG GIẢM 1/2 TỶ TRỌNG";
        toxicHtml = `<div class="tf-banner ${tCls}">
          <div class="tf-head">${tIcon} <b>${tTitle}</b>${tfCard.badge_vi ? ` <span class="tf-badge">${escapeHtml(tfCard.badge_vi)}</span>` : ""}</div>
          ${tfCard.summary_vi ? `<div class="tf-body">${escapeHtml(tfCard.summary_vi)}</div>` : ""}
        </div>`;
      }
      if (fc && (fc.situational || fc.direction || fc.stopping_zones || fc.recovery_exit || fc.orderbook_flow)) {
        // V31 Unified Calibrated "Buy Now % / Sell Now %" Top-Level Readout
        let nowHtml = "";
        const ns = (adv && adv.now_signal) || fc.now_signal || null;
        if (ns && ns.buy_now_pct != null && ns.sell_now_pct != null) {
          const bPct = Number(ns.buy_now_pct);
          const sPct = Number(ns.sell_now_pct);
          const isHeld = Boolean(ns.position_aware || (adv && adv.has_position));
          const isLive = ns.session_mode === "in_session";
          const bCls = ns.buy_tier === "buy_now" ? "ns-strong-up" : (ns.buy_tier === "small_probe" ? "ns-mild-up" : (ns.buy_tier === "wait_dip" ? "ns-neutral" : "ns-down"));
          const sCls = ns.sell_tier === "sell_now" ? "ns-strong-down" : (ns.sell_tier === "trim_bounce" ? "ns-mild-down" : "ns-safe");
          const buyTitle = isHeld ? "MUA THÊM / T0" : "MUA NGAY";
          const sellTitle = isHeld ? "BÁN NGAY" : "ÁP LỰC BÁN / CHỐT";
          const modePill = isLive
            ? `<span class="ns-mode-pill ns-live">⚡ TRONG PHIÊN</span>`
            : `<span class="ns-mode-pill">🌙 PHIÊN TỚI</span>`;
          const bDrivers = Array.isArray(ns.buy_drivers_vi) && ns.buy_drivers_vi.length
            ? `<div class="ns-drv-col"><div class="ns-drv-title">📌 Góc nhìn chiều mua</div><ul>${ns.buy_drivers_vi.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>` : "";
          const sDrivers = Array.isArray(ns.sell_drivers_vi) && ns.sell_drivers_vi.length
            ? `<div class="ns-drv-col"><div class="ns-drv-title">📌 Góc nhìn chiều bán</div><ul>${ns.sell_drivers_vi.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>` : "";
          nowHtml = `<div class="ns-card${isHeld ? " ns-held" : ""}">
            <div class="ns-head">
              <div class="ns-title-wrap">
                <span class="ns-title">🧭 TỔNG HỢP HÀNH ĐỘNG NGAY</span>
                ${modePill}
                <span class="help-dot" data-help="fc-now-signal" tabindex="0" aria-label="Giải thích tỷ lệ mua ngay bán ngay">?</span>
              </div>
              <span class="ns-sub-note">Tổng hợp toàn bộ các bảng dự báo • 2 chỉ số độc lập</span>
            </div>
            <div class="ns-gauges">
              <div class="ns-gauge ${bCls}${!isHeld ? " ns-primary" : ""}">
                <div class="ns-g-top">
                  <span class="ns-g-label">${buyTitle}</span>
                  <span class="ns-g-pct">${bPct.toFixed(0)}%</span>
                </div>
                <div class="ns-bar-track"><div class="ns-bar-fill" style="width:${Math.min(100, Math.max(0, bPct))}%"></div></div>
                <div class="ns-g-tier">${escapeHtml(ns.buy_label_vi || "")}</div>
              </div>
              <div class="ns-gauge ${sCls}${isHeld ? " ns-primary" : " ns-secondary"}">
                <div class="ns-g-top">
                  <span class="ns-g-label">${sellTitle}</span>
                  <span class="ns-g-pct">${sPct.toFixed(0)}%</span>
                </div>
                <div class="ns-bar-track"><div class="ns-bar-fill" style="width:${Math.min(100, Math.max(0, sPct))}%"></div></div>
                <div class="ns-g-tier">${escapeHtml(ns.sell_label_vi || "")}</div>
              </div>
            </div>
            ${ns.verdict_vi ? `<div class="ns-verdict">${escapeHtml(ns.verdict_vi)}</div>` : ""}
            ${(bDrivers || sDrivers) ? `<div class="ns-drivers">${bDrivers}${sDrivers}</div>` : ""}
          </div>`;
        }

        const pills = [];
        const sz = fc.stopping_zones || null;
        if (sz && sz.floor_5d_min && sz.floor_5d_max) {
          const zTxt = sz.floor_5d_min === sz.floor_5d_max
            ? `${plain(sz.floor_5d_min)}đ`
            : `${plain(sz.floor_5d_min)} – ${plain(sz.floor_5d_max)}đ`;
          pills.push(`<span class="fc-pill fc-floor" data-help="fc-floor" tabindex="0">📉 Vùng dừng giảm 5p: <b>${zTxt}</b></span>`);
        } else if (fc.expected_floor_5d) {
          pills.push(`<span class="fc-pill fc-floor" data-help="fc-floor" tabindex="0">📉 Đáy 5p: <b>${plain(fc.expected_floor_5d)}đ</b></span>`);
        }
        if (sz && sz.ceil_20d_min && sz.ceil_20d_max) {
          const zTxt = sz.ceil_20d_min === sz.ceil_20d_max
            ? `${plain(sz.ceil_20d_min)}đ`
            : `${plain(sz.ceil_20d_min)} – ${plain(sz.ceil_20d_max)}đ`;
          pills.push(`<span class="fc-pill fc-ceil" data-help="fc-ceil" tabindex="0">📈 Vùng gặp cản 20p: <b>${zTxt}</b></span>`);
        } else if (fc.expected_ceil_20d) {
          pills.push(`<span class="fc-pill fc-ceil" data-help="fc-ceil" tabindex="0">📈 Đỉnh 20p: <b>${plain(fc.expected_ceil_20d)}đ</b></span>`);
        }
        const isIntraFc = fc.session_mode === "intraday" && fc.intraday_range_low && fc.intraday_range_high;
        if (isIntraFc) {
          pills.push(`<span class="fc-pill fc-day1" data-help="fc-day1" tabindex="0">⏱️ Hôm nay dự kiến: <b>${plain(fc.intraday_range_low)} – ${plain(fc.intraday_range_high)}đ</b></span>`);
        } else if (fc.next_day_low && fc.next_day_high) {
          pills.push(`<span class="fc-pill fc-day1" data-help="fc-day1" tabindex="0">⏱️ Phiên tới: <b>${plain(fc.next_day_low)} – ${plain(fc.next_day_high)}đ</b></span>`);
        }
        if (fc.dynamic_sell && fc.dynamic_sell.sell_price) {
          const stg = fc.dynamic_sell.stage === "T+2" ? "T+2" : "T+0";
          pills.push(`<span class="fc-pill fc-dyn" data-help="fc-dyn" tabindex="0">🔄 Bán động (${stg}): <b>${plain(fc.dynamic_sell.sell_price)}đ</b></span>`);
        }

        // Calibrated Multi-Horizon Directional & Risk Bar (Pillar 1)
        let dirHtml = "";
        const dr = fc.direction || null;
        if (dr) {
          const tone = dr.tilt_tone === "up" ? "tone-up" : (dr.tilt_tone === "down" ? "tone-down" : "tone-neutral");
          const dPills = [];
          if (dr.tilt_label_vi) dPills.push(`<span class="fc-dir-badge ${tone}" data-help="fc-tilt" tabindex="0">${escapeHtml(dr.tilt_label_vi)}</span>`);
          if (dr.p_up_1d != null) dPills.push(`<span class="fc-dir-item" data-help="fc-up1" tabindex="0">Tăng 1p: <b>${dr.p_up_1d}%</b></span>`);
          if (dr.p_up_5d != null) dPills.push(`<span class="fc-dir-item" data-help="fc-up5" tabindex="0">Tăng 5p: <b>${dr.p_up_5d}%</b></span>`);
          if (dr.p_up_20d != null) dPills.push(`<span class="fc-dir-item" data-help="fc-up20" tabindex="0">Tăng 20p: <b>${dr.p_up_20d}%</b></span>`);
          if (dr.p_reb5_5d != null) dPills.push(`<span class="fc-dir-item dir-up" data-help="fc-reb5" tabindex="0">Hồi ≥5% (5p): <b>${dr.p_reb5_5d}%</b></span>`);
          if (dr.p_drop5_5d != null) dPills.push(`<span class="fc-dir-item dir-down" data-help="fc-drop5" tabindex="0">Giảm ≥5% (5p): <b>${dr.p_drop5_5d}%</b></span>`);
          if (dr.p_sup_hold_1d != null) dPills.push(`<span class="fc-dir-item" data-help="fc-sup1" tabindex="0">Giữ hỗ trợ 1p: <b>${dr.p_sup_hold_1d}%</b></span>`);
          if (dr.p_sup_hold_5d != null) dPills.push(`<span class="fc-dir-item" data-help="fc-sup" tabindex="0">Giữ hỗ trợ 5p: <b>${dr.p_sup_hold_5d}%</b></span>`);
          if (dr.p_floor_hit_5d != null && dr.p_floor_hit_5d >= 12) {
            dPills.push(`<span class="fc-dir-item dir-down" data-help="fc-flr-hit" tabindex="0">Nguy cơ sàn 5p: <b>${dr.p_floor_hit_5d}%</b></span>`);
          }
          const llNote = dr.low_liquidity_fallback ? `<span class="fc-dir-ll" data-help="fc-ll" tabindex="0">⚠️ Thanh khoản thấp (tham khảo)</span>` : "";
          dirHtml = `<div class="fc-dir-row">${dPills.join("")}${llNote}</div>`;
        }

        // Next-Session / In-Session / 30-Min Immediate-Action Price Reachability Horizon Graph (V25/V27/V30)
        let reachHtml = "";
        const nr = fc.next_day_reach || null;
        if (nr && Array.isArray(nr.bars) && nr.bars.length >= 3) {
          const has30mInit = Boolean(nr.session_mode === "intraday" && nr.reach_30m && Array.isArray(nr.reach_30m.bars) && nr.reach_30m.bars.length >= 3);
          const hasNextInit = Boolean(nr.session_mode === "intraday" && nr.next_session_preview && Array.isArray(nr.next_session_preview.bars) && nr.next_session_preview.bars.length >= 3);
          const initTab = has30mInit ? "30m" : "today";
          const initNr = has30mInit ? nr.reach_30m : nr;
          reachHtml = renderNextDayReachCard(initNr, plain, {
            has30m: has30mInit,
            hasNextPreview: hasNextInit,
            sessionTab: initTab,
            viewMode: "chart",
          });
        }

        // V29 Real Buyer Support-Barrier Map (Tường Cầu Thực)
        let barrierHtml = "";
        const sb = fc.support_barriers || null;
        if (sb) {
          const stKey = sb.status_key || "weak_support";
          const bTone = stKey === "strong_wall" ? "tone-up" : (stKey === "good_support" ? "tone-good" : (stKey === "weak_support" ? "tone-neutral" : "tone-down"));
          const zonesList = Array.isArray(sb.zones) ? sb.zones : [];
          let zRowsHtml = "";
          if (zonesList.length) {
            const items = zonesList.map(z => {
              const zTone = z.tier_key === "strong_wall" ? "z-strong" : (z.tier_key === "good_support" ? "z-good" : (z.tier_key === "weak_support" ? "z-weak" : "z-trap"));
              const wrkCls = Number(z.p_wreck7) <= 25 ? "dir-up" : (Number(z.p_wreck7) >= 38 ? "dir-down" : "");
              const absCls = Number(z.p_absorb) >= 60 ? "dir-up" : (Number(z.p_absorb) < 50 ? "dir-down" : "");
              const t1Txt = z.p_touch_1d != null && z.in_next_day_band ? ` (1p: ${z.p_touch_1d}%)` : "";
              const tags = Array.isArray(z.tags_vi) ? z.tags_vi.map(t => `<span class="fc-bar-tag">${escapeHtml(t)}</span>`).join("") : "";
              const bestBadge = z.is_best ? `<span class="fc-bar-best">★ Tốt nhất</span>` : "";
              return `<div class="fc-bar-row ${zTone}${z.is_best ? " is-best" : ""}">
                <div class="fc-bar-px-col">
                  <div class="fc-bar-px"><b>${plain(z.price)}đ</b> <span class="fc-bar-dist">(${z.dist_pct}%)</span>${bestBadge}</div>
                  <div class="fc-bar-tags">${tags}</div>
                </div>
                <div class="fc-bar-score-col">
                  <span class="fc-bar-score ${zTone}"><b>${Math.round(Number(z.barrier_score || 0))}</b>/100</span>
                  <span class="fc-bar-tier ${zTone}">${escapeHtml(z.tier_vi || "")}</span>
                </div>
                <div class="fc-bar-metrics">
                  <span>Chạm 5p: <b>${z.p_touch_5d}%</b>${t1Txt}</span>
                  <span>Lực đỡ phiên chạm: <b class="${absCls}">${z.p_absorb}%</b></span>
                  <span>Giữ 5p sau chạm: <b>${z.p_hold5}%</b></span>
                  <span>Nguy cơ thủng ≥7%: <b class="${wrkCls}">${z.p_wreck7}%</b></span>
                </div>
              </div>`;
            }).join("");
            zRowsHtml = `<div class="fc-bar-list">${items}</div>`;
          }
          const sumTxt = sb.summary_vi ? `<div class="fc-bar-sum">${escapeHtml(sb.summary_vi)}</div>` : "";
          const sizTxt = sb.sizing_note_vi ? `<div class="fc-bar-sizing">⚖️ ${escapeHtml(sb.sizing_note_vi)}</div>` : "";
          barrierHtml = `<div class="fc-bar-box ${bTone}">
            <div class="fc-bar-head">
              <div class="fc-bar-title-wrap">
                <span class="fc-bar-title">🧱 VÙNG CẦU THỰC — TƯỜNG ĐỠ GIÁ</span>
                <span class="help-dot" data-help="fc-barrier" tabindex="0" aria-label="Giải thích vùng cầu thực">?</span>
              </div>
              <span class="fc-bar-status ${bTone}">${escapeHtml(sb.status_vi || "")}</span>
            </div>
            ${sumTxt}${zRowsHtml}${sizTxt}
          </div>`;
        }

        // Underwater / Deep-Drop Recovery Exit Card (Pillar 3)
        let recHtml = "";
        const rx = fc.recovery_exit || null;
        if (rx && rx.active) {
          const isCut = rx.mode === "CUT_NOW";
          const cls = isCut ? "fc-rec-box rec-cut" : "fc-rec-box rec-wait";
          const stopTag = rx.support_stop_price
            ? ` • 🛡️ Cắt dứt khoát nếu đóng cửa < <b>${plain(rx.support_stop_price)}đ</b>` : "";
          let planLine = "";
          if (isCut && rx.staged_cut && rx.target2_price > rx.target1_price) {
            planLine = `Lệnh LO 1 (50%): <b>${plain(rx.target1_price)}đ</b> (hạ rủi ro ngay) `
              + `• Lệnh LO 2 (50%): <b>${plain(rx.target2_price)}đ</b> (+${rx.target2_gain_pct}% canh nhịp nảy)${stopTag}`;
          } else if (isCut) {
            const bRef = rx.expected_peak_20d_price > rx.current_price
              ? ` • Nhịp nảy tham khảo 20p: <b>${plain(rx.expected_peak_20d_price)}đ</b>` : "";
            planLine = `Ưu tiên đặt lệnh LO bán hạ tỷ trọng quanh <b>${plain(rx.current_price)}đ</b>${bRef}`;
          } else if ((rx.mode === "SCALE_OUT_2T" || rx.mode === "WAIT_BOUNCE_2T") && rx.target2_price > rx.target1_price) {
            planLine = `Lệnh LO 1 (50%): <b>${plain(rx.target1_price)}đ</b> (+${rx.target1_gain_pct}%, ~${rx.fill_prob_1_pct}% khớp, lỗ còn ${rx.loss_at_t1_pct}%) `
              + `• Lệnh LO 2 (50%): <b>${plain(rx.target2_price)}đ</b> (+${rx.target2_gain_pct}%, ~${rx.fill_prob_2_pct}% khớp, lỗ còn ${rx.loss_at_t2_pct}%)${stopTag}`;
          } else {
            planLine = `Mốc LO bán hồi 20p: <b>${plain(rx.target1_price)}đ</b> (+${rx.target1_gain_pct}%, ~${rx.fill_prob_1_pct}% khớp, giảm lỗ về ${rx.loss_at_t1_pct}%)${stopTag}`;
          }
          const oldCmp = rx.old_naive_target ? `<div class="fc-rec-sub">Mức bán cũ theo giá vốn (${plain(rx.old_naive_target)}đ) quá xa — luôn dùng lệnh <b>LO</b> (chỉ khớp ở giá bạn nhập hoặc cao hơn, không bán tháo ATO/MP).</div>` : "";
          const capNote = rx.max_shares_per_session ? ` (tối đa ~${Number(rx.max_shares_per_session).toLocaleString("vi-VN")} cp/phiên xanh)` : "";
          const llWarn = (rx.low_liquidity_warning || rx.max_shares_per_session)
            ? `<div class="fc-rec-warn">⚠️ Thanh khoản mỏng: chia nhỏ lệnh LO bán dần${capNote}, tuyệt đối không bán tháo 1 cục.</div>` : "";
          recHtml = `<div class="${cls}" data-help="fc-rec" tabindex="0">
            <div class="fc-rec-head">🛡️ XỬ LÝ MÃ ĐANG LỖ (${rx.drawdown_pct}%): <b>${escapeHtml(rx.action_vi || "")}</b> <span class="help-dot" aria-hidden="true">?</span></div>
            <div class="fc-rec-plan">${planLine}</div>
            ${oldCmp}${llWarn}
          </div>`;
        }

        // Live 3-Level Order-Book & Institutional Flow Card (Stage-2 Specialist)
        let obHtml = "";
        const obf = fc.orderbook_flow || null;
        if (obf && (obf.ob3 || obf.flow)) {
          const ob = obf.ob3 || null;
          const fl = obf.flow || null;
          const tone = ob ? (ob.tone === "up" ? "tone-up" : (ob.tone === "down" ? "tone-down" : "tone-neutral")) : "tone-neutral";
          const headTitle = ob ? escapeHtml(ob.label_vi || "Sổ lệnh 3 mức") : "Dòng tiền 5 phiên gần nhất";
          const obLines = [];
          if (ob) {
            const fmtVol = (v) => Number(v || 0).toLocaleString("vi-VN");
            // SSI iBoard order: smallest -> largest price left-to-right (M3 M2 M1 | Khớp | B1 B2 B3)
            const bidItems = (ob.bids || [])
              .map((x, idx) => ({ ...x, lv: idx + 1 }))
              .filter(x => x.price > 0 || x.vol > 0)
              .sort((a, b) => (a.price !== b.price ? a.price - b.price : b.lv - a.lv));
            const askItems = (ob.asks || [])
              .map((x, idx) => ({ ...x, lv: idx + 1 }))
              .filter(x => x.price > 0 || x.vol > 0)
              .sort((a, b) => (a.price !== b.price ? a.price - b.price : a.lv - b.lv));
            const bidRow = bidItems
              .map(x => `<span class="ob-lv ob-bid">M${x.lv}: <b>${plain(x.price)}</b> (${fmtVol(x.vol)})</span>`).join("");
            const askRow = askItems
              .map(x => `<span class="ob-lv ob-ask">B${x.lv}: <b>${plain(x.price)}</b> (${fmtVol(x.vol)})</span>`).join("");
            const curPx = (meta && meta.current_price) || ob.close_price || 0;
            const midChip = curPx > 0 ? `<span class="ob-lv ob-mid">Khớp: <b>${plain(curPx)}</b></span>` : `<span class="ob-sep">|</span>`;
            const obiVal = Number(ob.obi_w_pct || 0);
            const obiTone = obiVal >= 15 ? "imb-up" : (obiVal <= -15 ? "imb-down" : "imb-mid");
            const obiSign = obiVal > 0 ? "+" : "";
            obLines.push(`<div class="fc-ob-stats">Tổng dư mua 3 mức: <b class="dir-up">${fmtVol(ob.total_bid_3)}</b> (sát giá 1: ${ob.bid1_share_pct}%) • Tổng dư bán 3 mức: <b class="dir-down">${fmtVol(ob.total_ask_3)}</b> <span class="ob-imb-pill ${obiTone}" data-help="fc-ob-imb" tabindex="0">Lệch sổ lệnh: <b>${obiSign}${ob.obi_w_pct}%</b><span class="help-dot">?</span></span></div>`);
            if (bidRow || askRow) {
              obLines.push(`<div class="fc-ob-ladder">${bidRow}${midChip}${askRow}</div>`);
            }
            const hasPos = Boolean(adv && adv.has_position);
            const guardTxt = hasPos ? ob.sell_guard_vi : ob.buy_guard_vi;
            if (ob.action_state_vi) {
              const aTone = ob.action_state_tone === "up" ? "dir-up" : (ob.action_state_tone === "down" ? "dir-down" : "");
              const mvTxt = (ob.p_big_range_1d != null) ? ` • Khả năng rung lắc mạnh phiên tới: <b>${ob.p_big_range_1d}%</b>` : "";
              obLines.push(`<div class="fc-ob-state">🔎 Hành vi sổ lệnh: <b class="${aTone}">${escapeHtml(ob.action_state_vi)}</b>${mvTxt}</div>`);
            }
            if (ob.vol_alert_vi && ob.vol_level === "high") {
              obLines.push(`<div class="fc-rec-warn">⚡ ${escapeHtml(ob.vol_alert_vi)}</div>`);
            }
            if (guardTxt) {
              obLines.push(`<div class="fc-ob-guard">💡 <b>Gợi ý đặt lệnh:</b> ${escapeHtml(guardTxt)} ${ob.atc_vi ? escapeHtml(ob.atc_vi) : ""}</div>`);
            }
          }
          if (fl) {
            const flParts = [];
            if (fl.whale_vi) flParts.push(escapeHtml(fl.whale_vi));
            if (fl.foreign_5d_bil != null) flParts.push(`Khối ngoại 5p: <b>${fl.foreign_5d_bil >= 0 ? "+" : ""}${fl.foreign_5d_bil} tỷ</b>`);
            if (fl.prop_5d_bil != null && fl.prop_5d_bil !== 0) flParts.push(`Tự doanh 5p: <b>${fl.prop_5d_bil >= 0 ? "+" : ""}${fl.prop_5d_bil} tỷ</b>`);
            if (flParts.length) obLines.push(`<div class="fc-ob-flow">🐋 ${flParts.join(" • ")}</div>`);
            if (fl.retail_trap_vi) obLines.push(`<div class="fc-rec-warn">⚠️ ${escapeHtml(fl.retail_trap_vi)}</div>`);
          }
          obHtml = `<div class="fc-ob-box ${tone}">
            <div class="fc-ob-head">📊 SỔ LỆNH 3 MỨC & DÒNG TIỀN: <b>${headTitle}</b></div>
            ${obLines.join("")}
          </div>`;
        }

        const noteHtml = fc.market_note_vi ? `<div class="fc-note">🌍 ${escapeHtml(fc.market_note_vi)}</div>` : "";
        const pd = (analysis && analysis.pro_desk) || null;
        let proHtml = "";
        if (pd) {
          const alertsHtml = (pd.top_alerts || []).map(a =>
            `<div class="pro-alert-pill pro-alert-${escapeHtml(a.tone || "info")}">${escapeHtml(a.text || "")}</div>`
          ).join("");
          const tiles = [];
          const f = pd.fundamentals;
          if (f) {
            const qRaw = String(f.latest_quarter || "").trim();
            const qMatch = qRaw.match(/^(\d{4})-Q([1-4])$/i);
            const qVi = f.latest_quarter_vi || (qMatch ? `quý ${qMatch[2]}/${qMatch[1]}` : qRaw);
            const qShort = f.latest_quarter_short || (qMatch ? `Q${qMatch[2]}/${qMatch[1]}` : qRaw);
            const fMetrics = [];
            if (f.roe_pct != null) fMetrics.push(`Sinh lời vốn: <b>${f.roe_pct}%</b>`);
            if (f.q_loss && f.q_profit_bn != null) {
              const qLbl = qShort ? `LN ${escapeHtml(qShort)}` : "LN quý";
              fMetrics.push(`${qLbl}: <b>Lỗ ${Math.abs(Number(f.q_profit_bn)).toLocaleString("vi-VN")} tỷ</b>`);
            } else if (f.q_np_growth_pct != null) {
              const qLbl = qShort ? `LN ${escapeHtml(qShort)}` : "LN quý";
              fMetrics.push(`${qLbl}: <b>${f.q_np_growth_pct >= 0 ? "+" : ""}${f.q_np_growth_pct}%</b>`);
            }
            if (f.pe != null) fMetrics.push(`P/E: <b>${f.pe}</b>`);
            if (f.pb != null) fMetrics.push(`P/B: <b>${f.pb}</b>`);
            const fTone = f.tone === "danger" ? "pro-tone-down" : (f.tone === "strong" || f.tone === "good" ? "pro-tone-up" : "pro-tone-neutral");
            const periodBadge = f.is_stale && qVi
              ? ` <span class="pro-stale-tag" title="Dữ liệu báo cáo tài chính gần nhất">🕒 ${escapeHtml(qVi)}</span>`
              : (qShort ? ` <span class="pro-fresh-tag" title="Cập nhật báo cáo tài chính mới nhất">📅 ${escapeHtml(qShort)}</span>` : "");
            const rqList = Array.isArray(f.recent_quarters) ? f.recent_quarters : [];
            const rqHtml = rqList.length >= 2
              ? `<div class="pro-q-strip"><span class="pro-q-lbl">LN 4 quý gần nhất:</span> ${rqList.map(q => {
                  const v = Number(q.profit_bn);
                  const cls = v < 0 ? "q-neg" : "q-pos";
                  const sign = v > 0 ? "+" : "";
                  return `<span class="pro-q-chip ${cls}">${escapeHtml(q.label || "")}: <b>${sign}${v.toLocaleString("vi-VN")} tỷ</b></span>`;
                }).join(" ")}</div>`
              : "";
            tiles.push(`<div class="pro-tile pro-tile-clickable ${fTone}" data-help="pro-fund" data-expand-box="1" tabindex="0">
              <div class="pro-tile-head">🏛️ Sức Khỏe Tài Chính: <b>${f.quality_score}/100</b> (${escapeHtml(f.grade_vi)})${periodBadge} <span class="help-dot" aria-hidden="true">?</span></div>
              ${fMetrics.length ? `<div class="pro-tile-metrics">${fMetrics.join(" • ")}</div>` : ""}
              ${rqHtml}
              <div class="pro-tile-desc">${escapeHtml(f.summary_vi || "")}</div>
            </div>`);
          }
          const cyq = pd.cyq;
          if (cyq) {
            const cTone = cyq.tone === "clear_sky" ? "pro-tone-up" : ((cyq.tone === "heavy_overhead" || cyq.tone === "overhead_wall") ? "pro-tone-down" : "pro-tone-neutral");
            tiles.push(`<div class="pro-tile pro-tile-clickable ${cTone}" data-help="pro-cyq" data-expand-box="1" tabindex="0">
              <div class="pro-tile-head">📦 Vùng Kẹp Hàng: <b>${escapeHtml(cyq.label_vi)}</b> <span class="help-dot" aria-hidden="true">?</span></div>
              <div class="pro-tile-metrics">Giá vốn chung: <b>${Number(cyq.avg_cost || 0).toLocaleString("vi-VN")}đ</b> • Đang lãi: <b>${cyq.profit_ratio_pct}%</b> • Hàng kẹp phía trên: <b>${cyq.overhead_15_pct}%</b></div>
              <div class="pro-tile-desc">${escapeHtml(cyq.summary_vi || "")}</div>
            </div>`);
          }
          const ldr = pd.leader;
          const sz = pd.sizing;
          const tl = pd.trailing_lock;
          const fu = pd.vn30f1m;
          const extraLines = [];
          if (ldr && ldr.summary_vi) extraLines.push(`🧭 ${escapeHtml(ldr.summary_vi)}`);
          if (sz && sz.sizing_note_vi) extraLines.push(`⚖️ ${escapeHtml(sz.sizing_note_vi)}`);
          if (tl && tl.summary_vi) extraLines.push(`🛡️ <b>Khóa lãi tự động:</b> ${escapeHtml(tl.summary_vi)}`);
          else if (fc.trailing_lock_rule && fc.trailing_lock_rule.summary_vi) extraLines.push(`🛡️ <b>Nguyên tắc khóa lãi:</b> ${escapeHtml(fc.trailing_lock_rule.summary_vi)}`);
          if (fu && fu.matched_price) extraLines.push(`📊 Phái sinh VN30: <b>${fu.matched_price}</b> (${fu.change_pts >= 0 ? "+" : ""}${fu.change_pts} điểm • Hợp đồng mở: ${Number(fu.open_interest || 0).toLocaleString("vi-VN")})`);
          if (extraLines.length) {
            tiles.push(`<div class="pro-tile pro-tile-clickable pro-tone-neutral" data-help="pro-trail" data-expand-box="1" tabindex="0">
              <div class="pro-tile-head">🎯 Đầu Ngành, Quản Trị Vốn &amp; Khóa Lãi <span class="help-dot" aria-hidden="true">?</span></div>
              ${extraLines.map(x => `<div class="pro-tile-desc">${x}</div>`).join("")}
            </div>`);
          }
          let newsBoxHtml = "";
          if (pd.news && Array.isArray(pd.news.items) && pd.news.items.length) {
            const nRows = pd.news.items.map(n => {
              const badge = n.tone === "bearish" ? `<span class="pro-nb pro-nb-down">Tin xấu</span>` : (n.tone === "bullish" ? `<span class="pro-nb pro-nb-up">Tin tốt</span>` : `<span class="pro-nb">Tin liên quan</span>`);
              const link = n.url ? `<a href="${escapeHtml(n.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(n.title)}</a>` : escapeHtml(n.title);
              return `<div class="pro-news-row">${badge} <span class="pro-news-date">${escapeHtml(n.date || "")}</span> ${link}</div>`;
            }).join("");
            newsBoxHtml = `<div class="pro-news-box"><div class="pro-tile-head">📰 Tin Nóng Trực Tiếp Về ${escapeHtml(pd.symbol || "")}</div>${nRows}</div>`;
          }
          if (alertsHtml || tiles.length || newsBoxHtml) {
            proHtml = `<div class="pro-desk-wrap">${alertsHtml ? `<div class="pro-alerts">${alertsHtml}</div>` : ""}${tiles.length ? `<div class="pro-grid">${tiles.join("")}</div>` : ""}${newsBoxHtml}</div>`;
          }
        }
        fcEl.innerHTML = `${toxicHtml}${nowHtml}${pills.length ? `<div class="fc-pills">${pills.join("")}</div>` : ""}${dirHtml}${reachHtml}${barrierHtml}${obHtml}${proHtml}${recHtml}${noteHtml}`;
        fcEl.style.display = (toxicHtml || nowHtml || pills.length || dirHtml || reachHtml || barrierHtml || obHtml || proHtml || recHtml || noteHtml) ? "block" : "none";
        if (reachHtml && nr) {
          const has30mInit = Boolean(nr.session_mode === "intraday" && nr.reach_30m && Array.isArray(nr.reach_30m.bars) && nr.reach_30m.bars.length >= 3);
          fc._activeReach = has30mInit ? nr.reach_30m : nr;
          wireNextDayReachCard(fcEl, nr, plain, fc, { sessionTab: has30mInit ? "30m" : "today", viewMode: "chart" });
        }
      } else if (toxicHtml) {
        fcEl.innerHTML = toxicHtml;
        fcEl.style.display = "block";
      } else {
        fcEl.style.display = "none";
      }
    }
    window._lastHelpCtx = { adv, fc, meta };

    // Summary Banner
    const tSafe = coded ? (adv.recommended_position_pct ?? 0) > 0 : (adv.t_plus_2_5_safe ?? true);
    const tBanner = document.getElementById("card-t25-banner");
    const summaryText = (adv.cycle_summary_vi || "").trim();
    if (tBanner) {
      if (summaryText) {
        tBanner.style.display = "";
        tBanner.className = `t25-banner ${tSafe ? 't25-safe' : 't25-danger'}`;
        tBanner.innerHTML = `
          <span style="font-weight: 800; color: ${tSafe ? 'var(--color-up)' : 'var(--color-down)'};">
            ${coded ? '📌 TÓM TẮT' : (tSafe ? '✓ T+2.5 AN TOÀN' : '⚠️ RỦI RO T+2.5')}:
          </span>
          <span>${escapeHtml(summaryText)}</span>
        `;
      } else {
        tBanner.style.display = "none";
      }
    }

    // Action Bullets (skip duplicate "Vì sao:" bullet and strip legacy 2020-2024 backtest boilerplate)
    const bulletsContainer = document.getElementById("card-bullets-container");
    if (bulletsContainer) {
      bulletsContainer.innerHTML = "";
      const rawBullets = (adv.advice_bullets_vi || []).filter((b, idx) => {
        if (idx === 0 && summaryText && /^Vì sao:/i.test(String(b || "").trim())) return false;
        return Boolean(String(b || "").trim());
      });
      rawBullets.forEach(b => {
        const clean = String(b)
          .replace(/\s*Kiểm chứng 2020-2024[^.]*\./g, "")
          .replace(/\s*Với các mã ngoài danh sách, cách đặt lệnh này gần như không có lãi[^.]*\./g, "")
          .trim();
        if (!clean) return;
        const item = document.createElement("div");
        item.className = "bullet-item";
        item.textContent = `• ${clean}`;
        bulletsContainer.appendChild(item);
      });
    }
  }

  // AI Button State Control
  const btnAi = document.getElementById("btn-trigger-ai");
  const txtAi = document.getElementById("btn-trigger-ai-text");
  if (!hasAuthenticAdvice) {
    if (btnAi) btnAi.disabled = true;
    if (txtAi) txtAi.textContent = "⏳ Đang tính khuyến nghị...";
  } else {
    if (btnAi) btnAi.disabled = false;
    if (txtAi) txtAi.textContent = `🔄 Tính Lại Khuyến Nghị (${data.date})`;
  }

  // 3. Render Table Tabs (Hard Facts: Turning Points, S/R Zones, Limits)
  renderTables(analysis, {
    currentPrice,
    dr: adv && adv.price_forecast && adv.price_forecast.direction
  });
}

// ================= Plotly Interactive Chart =================
function renderPlotlyChart(data) {
  if (typeof Plotly === 'undefined') {
    console.warn("Plotly not loaded yet");
    return;
  }
  const candles = data.candles || [];
  const analysis = data.analysis || {};
  const adv = data.advice || {};

  const dates = candles.map(c => c.time);
  const opens = candles.map(c => c.open);
  const highs = candles.map(c => c.high);
  const lows = candles.map(c => c.low);
  const closes = candles.map(c => c.close);
  const volumes = candles.map(c => c.volume);
  const volColors = closes.map((c, i) => c >= opens[i] ? "#22c55e" : "#ef4444");

  // Candlestick trace
  const candleTrace = {
    x: dates,
    open: opens,
    high: highs,
    low: lows,
    close: closes,
    name: "Nến Giá",
    type: "candlestick",
    xaxis: "x",
    yaxis: "y",
    increasing: { line: { color: "#22c55e", width: 1 }, fillcolor: "#22c55e" },
    decreasing: { line: { color: "#ef4444", width: 1 }, fillcolor: "#ef4444" }
  };

  // Volume trace
  const volTrace = {
    x: dates,
    y: volumes,
    name: "Khối Lượng",
    type: "bar",
    xaxis: "x",
    yaxis: "y2",
    marker: { color: volColors, opacity: 0.7 }
  };

  const traces = [candleTrace, volTrace];

  // Peaks markers
  const peaks = (analysis.regional_extrema || []).filter(e => e.type === "REGIONAL_PEAK");
  if (peaks.length > 0) {
    traces.push({
      x: peaks.map(p => p.timestamp.split(" ")[0]),
      y: peaks.map(p => p.price),
      mode: "markers+text",
      name: "Đỉnh Ngắn Hạn",
      xaxis: "x",
      yaxis: "y",
      marker: { symbol: "triangle-down", size: 13, color: "#ef4444", line: { width: 1, color: "#ffffff" } },
      text: peaks.map(p => `${p.price.toLocaleString('vi-VN')}`),
      textposition: "top center",
      textfont: { color: "#ef4444", size: 11, family: "Arial Black" }
    });
  }

  // Floors markers
  const floors = (analysis.regional_extrema || []).filter(e => e.type === "REGIONAL_FLOOR");
  if (floors.length > 0) {
    traces.push({
      x: floors.map(f => f.timestamp.split(" ")[0]),
      y: floors.map(f => f.price),
      mode: "markers+text",
      name: "Đáy Ngắn Hạn",
      xaxis: "x",
      yaxis: "y",
      marker: { symbol: "triangle-up", size: 13, color: "#22c55e", line: { width: 1, color: "#ffffff" } },
      text: floors.map(f => `${f.price.toLocaleString('vi-VN')}`),
      textposition: "bottom center",
      textfont: { color: "#22c55e", size: 11, family: "Arial Black" }
    });
  }

  // Ceiling Limit Hits
  const ceilHits = (analysis.ceiling_floor_hits || []).filter(c => c.event === "CEILING_HIT");
  if (ceilHits.length > 0) {
    traces.push({
      x: ceilHits.map(c => c.timestamp),
      y: ceilHits.map(c => c.close),
      mode: "markers",
      name: "Chạm Trần",
      xaxis: "x",
      yaxis: "y",
      marker: { symbol: "star", size: 12, color: "#d946ef" }
    });
  }

  // Layout with Buy/Sell Shaded Bands
  const shapes = [];
  const annotations = [];

  const buyMin = adv.buy_zone_min || 0;
  const buyMax = adv.buy_zone_max || 0;
  const sellMin = adv.sell_target_min || 0;
  const sellMax = adv.sell_target_max || 0;
  const stopLoss = adv.stop_loss_price || 0;

  if (buyMin > 0 && buyMax === buyMin) {
    shapes.push({
      type: "line",
      xref: "paper",
      yref: "y",
      x0: 0,
      x1: 1,
      y0: buyMin,
      y1: buyMin,
      line: { color: "#22c55e", width: 2, dash: "dash" }
    });
    annotations.push({
      xref: "paper",
      yref: "y",
      x: 0.02,
      y: buyMin,
      yshift: 10,
      text: `${adv.buy_more_eligible ? "Mua Thêm" : "Điểm Mua"}: ${Number(buyMin).toLocaleString('vi-VN')}đ`,
      showarrow: false,
      font: { color: "#22c55e", size: 12, weight: 700 }
    });
  } else if (buyMin > 0 && buyMax > buyMin) {
    shapes.push({
      type: "rect",
      xref: "paper",
      yref: "y",
      x0: 0,
      x1: 1,
      y0: buyMin,
      y1: buyMax,
      fillcolor: "rgba(34, 197, 94, 0.15)",
      line: { color: "#22c55e", width: 1, dash: "dash" }
    });
    annotations.push({
      xref: "paper",
      yref: "y",
      x: 0.02,
      y: buyMax,
      text: adv.buy_more_eligible ? "Vùng Mua Thêm" : "Vùng Mua Gom",
      showarrow: false,
      font: { color: "#22c55e", size: 12, weight: 700 }
    });
  }

  if (sellMin > 0 && (sellMax === sellMin || sellMax === 0)) {
    shapes.push({
      type: "line",
      xref: "paper",
      yref: "y",
      x0: 0,
      x1: 1,
      y0: sellMin,
      y1: sellMin,
      line: { color: "#d946ef", width: 2, dash: "dash" }
    });
    annotations.push({
      xref: "paper",
      yref: "y",
      x: 0.02,
      y: sellMin,
      yshift: 10,
      text: `Mục Tiêu Chốt Lời: ${Number(sellMin).toLocaleString('vi-VN')}đ`,
      showarrow: false,
      font: { color: "#d946ef", size: 12, weight: 700 }
    });
  } else if (sellMin > 0 && sellMax > sellMin) {
    shapes.push({
      type: "rect",
      xref: "paper",
      yref: "y",
      x0: 0,
      x1: 1,
      y0: sellMin,
      y1: sellMax,
      fillcolor: "rgba(217, 70, 239, 0.15)",
      line: { color: "#d946ef", width: 1, dash: "dash" }
    });
    annotations.push({
      xref: "paper",
      yref: "y",
      x: 0.02,
      y: sellMax,
      text: "Vùng Chốt Lời",
      showarrow: false,
      font: { color: "#d946ef", size: 12, weight: 700 }
    });
  }

  if (stopLoss > 0) {
    shapes.push({
      type: "line",
      xref: "paper",
      yref: "y",
      x0: 0,
      x1: 1,
      y0: stopLoss,
      y1: stopLoss,
      line: { color: "#ef4444", width: 1.5, dash: "dot" }
    });
    annotations.push({
      xref: "paper",
      yref: "y",
      x: 0.02,
      y: stopLoss,
      text: `Cắt Lỗ: ${stopLoss.toLocaleString('vi-VN')}`,
      showarrow: false,
      font: { color: "#ef4444", size: 11 }
    });
  }

  const layout = {
    dragmode: "zoom",
    margin: { l: 40, r: 40, t: 30, b: 30 },
    showlegend: true,
    legend: { orientation: "h", y: 1.05, x: 1, xanchor: "right" },
    paper_bgcolor: "#182030",
    plot_bgcolor: "#121824",
    grid: { rows: 2, columns: 1, pattern: "independent", roworder: "top to bottom" },
    xaxis: {
      rangeslider: { visible: false },
      type: "category",
      color: "#94a3b8",
      gridcolor: "#1e293b"
    },
    yaxis: {
      domain: [0.25, 1],
      color: "#94a3b8",
      gridcolor: "#1e293b",
      title: "Giá (VNĐ)"
    },
    yaxis2: {
      domain: [0, 0.20],
      color: "#94a3b8",
      gridcolor: "#1e293b",
      title: "Khối Lượng"
    },
    shapes: shapes,
    annotations: annotations
  };

  _ensurePlotlyViLocale();
  Plotly.react("plotly-stock-chart", traces, layout, { responsive: true, displayModeBar: false, locale: "vi" });
}

function _ensurePlotlyViLocale() {
  if (typeof Plotly === "undefined" || window._plotlyViReady) return;
  try {
    Plotly.register({
      moduleType: "locale",
      name: "vi",
      dictionary: {
        "Double-click to zoom back out": "Nhấp đúp chuột vào biểu đồ để thu nhỏ lại như ban đầu",
        "Double-click on legend to isolate one trace": "Nhấp đúp vào chú thích để xem riêng một đường",
        "Click and drag to zoom": "Kéo chuột để phóng to vùng cần xem",
        "Click and drag to pan": "Kéo chuột để di chuyển biểu đồ",
        "Zoom": "Phóng to",
        "Pan": "Di chuyển",
        "Autoscale": "Tự căn chỉnh",
        "Reset axes": "Đặt lại biểu đồ"
      },
      format: {
        days: ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"],
        shortDays: ["CN", "T2", "T3", "T4", "T5", "T6", "T7"],
        months: ["Tháng 1", "Tháng 2", "Tháng 3", "Tháng 4", "Tháng 5", "Tháng 6", "Tháng 7", "Tháng 8", "Tháng 9", "Tháng 10", "Tháng 11", "Tháng 12"],
        shortMonths: ["Th1", "Th2", "Th3", "Th4", "Th5", "Th6", "Th7", "Th8", "Th9", "Th10", "Th11", "Th12"]
      }
    });
    window._plotlyViReady = true;
  } catch (_) {}
}

// ================= Tables Render =================
function renderTables(analysis, opts = {}) {
  if (!analysis) return;
  const ctxDr = opts.dr
    || (currentStockData && currentStockData.advice && currentStockData.advice.price_forecast && currentStockData.advice.price_forecast.direction)
    || null;
  const ctxPrice = Number(opts.currentPrice
    || (currentStockData && currentStockData.metadata && currentStockData.metadata.current_price)
    || 0);

  // Tab 1: Extrema
  const extBody = document.getElementById("extrema-table-body");
  if (extBody) {
    extBody.innerHTML = "";
    (analysis.regional_extrema || []).forEach(e => {
      const tr = document.createElement("tr");
      const isPeak = e.type === "REGIONAL_PEAK";
      const p = Number(e.price) || 0;
      tr.innerHTML = `
        <td>${e.timestamp || '--'}</td>
        <td style="color: ${isPeak ? 'var(--color-down)' : 'var(--color-up)'}; font-weight: 700;">${e.type_vi || e.type || '--'}</td>
        <td><b>${p.toLocaleString('vi-VN')}</b></td>
        <td>${e.delta_bars ?? '--'} phiên</td>
        <td>${e.delta_calendar_days ?? '--'} ngày</td>
        <td style="color: ${(e.delta_pct || 0) >= 0 ? 'var(--color-up)' : 'var(--color-down)'};">${(e.delta_pct || 0) > 0 ? '+' : ''}${e.delta_pct ?? 0}%</td>
        <td>${e.vol_ratio ?? 1}x</td>
      `;
      extBody.appendChild(tr);
    });
  }

  // Cycle stats
  const cs = analysis.cycle_stats || {};
  const upBars = Number(cs.avg_upswing_bars) || 0;
  const upDays = Number(cs.avg_upswing_days) || 0;
  const pullBars = Number(cs.avg_pullback_bars) || 0;
  const pullDays = Number(cs.avg_pullback_days) || 0;
  safeSetText("stat-avg-up", `${upBars.toFixed(1)} phiên (~${upDays.toFixed(0)} ngày)`);
  safeSetText("stat-avg-pull", `${pullBars.toFixed(1)} phiên (~${pullDays.toFixed(0)} ngày)`);
  safeSetText("stat-bars-ext", `${analysis.bars_since_last_extrema || 0} phiên`);

  // Tab 2: S/R
  const supBody = document.getElementById("support-table-body");
  if (supBody) {
    supBody.innerHTML = "";
    (analysis.support_zones || []).forEach(z => {
      const tr = document.createElement("tr");
      const zMin = Number(z.zone_min) || 0;
      const zMax = Number(z.zone_max) || 0;
      const zMid = Number(z.zone_mid) || 0;
      const isWeakSup = Boolean(z.testing_or_weak === true)
        || Boolean(ctxDr && ctxDr.sup_broken_warning && ctxPrice > 0 && zMax >= ctxPrice * 0.99);
      const weakTag = isWeakSup
        ? ` <span class="sr-weak-tag">Đang kiểm định / dễ thủng</span>`
        : "";
      const touchColor = isWeakSup ? "#f59e0b" : "var(--color-up)";
      tr.innerHTML = `
        <td>${zMin.toLocaleString('vi-VN')}</td>
        <td>${zMax.toLocaleString('vi-VN')}</td>
        <td><b>${zMid.toLocaleString('vi-VN')}</b></td>
        <td><span style="color: ${touchColor}; font-weight: 800;">${z.touches ?? 1} lần</span>${weakTag}</td>
      `;
      supBody.appendChild(tr);
    });
  }

  const resBody = document.getElementById("resistance-table-body");
  if (resBody) {
    resBody.innerHTML = "";
    (analysis.resistance_zones || []).forEach(z => {
      const tr = document.createElement("tr");
      const zMin = Number(z.zone_min) || 0;
      const zMax = Number(z.zone_max) || 0;
      const zMid = Number(z.zone_mid) || 0;
      tr.innerHTML = `
        <td>${zMin.toLocaleString('vi-VN')}</td>
        <td>${zMax.toLocaleString('vi-VN')}</td>
        <td><b>${zMid.toLocaleString('vi-VN')}</b></td>
        <td><span style="color: var(--color-ceiling); font-weight: 800;">${z.touches ?? 1} lần</span></td>
      `;
      resBody.appendChild(tr);
    });
  }

  // Tab 3: Limits
  const limBody = document.getElementById("limits-table-body");
  if (limBody) {
    limBody.innerHTML = "";
    (analysis.ceiling_floor_hits || []).forEach(h => {
      const tr = document.createElement("tr");
      const c = Number(h.close) || 0;
      tr.innerHTML = `
        <td>${h.timestamp || '--'}</td>
        <td style="color: ${h.event === 'CEILING_HIT' ? 'var(--color-ceiling)' : 'var(--color-floor)'}; font-weight: 700;">${h.event_vi || h.event || '--'}</td>
        <td><b>${c.toLocaleString('vi-VN')}</b></td>
        <td>${h.vol_ratio ?? 1}x</td>
        <td>${h.closed_at_limit ? 'Có' : 'Không'}</td>
      `;
      limBody.appendChild(tr);
    });
  }
}

// ================= Trigger AI Analysis & Non-Blocking Polling =================
let currentEventSource = null;

async function triggerAiAnalysis() {
  const btn = document.getElementById("btn-trigger-ai");
  if (btn) btn.disabled = true;
  safeSetText("btn-trigger-ai-text", "⏳ Đang tính lại...");

  safeSetDisplay("card-ai-waiting", "block");
  safeSetDisplay("card-advice-content", "none");
  safeSetText("waiting-status-text", "⏳ Đang tính lại khuyến nghị...");

  try {
    const res = await fetch(`/api/analyze/${encodeURIComponent(currentTicker)}?date=${encodeURIComponent(currentDate)}`, {
      method: "POST"
    });
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.message || "Failed to trigger AI");
    }

    showToast(`🔄 Đang tính lại khuyến nghị cho mã ${currentTicker}...`);
    subscribeToJobTrigger(data.job_id, currentTicker);
  } catch (err) {
    console.error("AI trigger error:", err);
    showToast(`Lỗi kích hoạt AI: ${err.message}`);
    finishAnalyzingState();
  }
}

function closeJobStream() {
  if (currentEventSource) {
    currentEventSource.close();
    currentEventSource = null;
  }
}

// No polling: the server pushes 'complete' over SSE the moment Antigravity writes
// output_<ticker>.json, and only then does the page fetch the new advice.
function subscribeToJobTrigger(jobId, ticker) {
  closeJobStream();

  const source = window.openApiEventSource
    ? window.openApiEventSource(`/api/events/${encodeURIComponent(jobId)}`)
    : new EventSource(`${APP_PREFIX}/api/events/${encodeURIComponent(jobId)}`);
  currentEventSource = source;

  const readEvent = (e) => {
    try { return JSON.parse(e.data); } catch (err) { return {}; }
  };

  source.addEventListener("progress", (e) => {
    const data = readEvent(e);
    if (data.message) {
      safeSetText("waiting-status-text", `⏳ ${data.message}`);
      safeSetText("placeholder-status-text", `⏳ ${data.message}`);
      safeSetText("btn-trigger-ai-text", `⏳ ${data.message}`);
    }
  });

  source.addEventListener("complete", (e) => {
    const data = readEvent(e);
    closeJobStream();
    showToast(`✅ Đã có khuyến nghị cho ${data.ticker || ticker}!`);
    finishAnalyzingState();
    // The page is still on this stock: fetch the fresh AI advice now
    if ((data.ticker || ticker) === currentTicker) {
      loadStockDetail(currentTicker, false, false);
    }
    loadWatchlist();
  });

  source.addEventListener("failed", (e) => {
    const data = readEvent(e);
    closeJobStream();
    showToast(`⚠️ ${data.message || 'Lỗi phân tích AI'}`);
    finishAnalyzingState();
    safeSetText("waiting-status-text", `⚠️ Phân tích gián đoạn: ${data.message || 'Lỗi kết nối'}`);
  });

  source.onerror = () => {
    // EventSource reconnects by itself after a network blip; CLOSED means the
    // server refused the stream (e.g. job lost after a server restart).
    if (source.readyState === EventSource.CLOSED && currentEventSource === source) {
      currentEventSource = null;
      finishAnalyzingState();
      safeSetText("waiting-status-text", "⚠️ Mất kết nối với máy chủ. Bạn có thể bấm 'Nhờ AI Phân Tích Lại'.");
    }
  };
}

function finishAnalyzingState() {
  closeJobStream();
  const btn = document.getElementById("btn-trigger-ai");
  if (btn) btn.disabled = false;
  safeSetText("btn-trigger-ai-text", `🔄 Tính Lại Khuyến Nghị (${currentDate})`);
  safeSetText("waiting-status-text", "✓ Hoàn thành!");
}

// ================= Idle Heartbeat =================
function startIdleWatchdog() {
  updateIdleDisplay();
  idleInterval = setInterval(() => {
    if (idleSecondsLeft > 0) {
      idleSecondsLeft -= 1;
      updateIdleDisplay();
    }
  }, 1000);
}

function updateIdleDisplay() {
  const mins = Math.floor(idleSecondsLeft / 60);
  const secs = idleSecondsLeft % 60;
  const pad = (n) => n < 10 ? '0' + n : n;
  const el = document.getElementById("idle-countdown");
  if (el) el.textContent = `${pad(mins)}:${pad(secs)}`;
}

let lastResetTime = 0;
function resetIdleHeartbeat() {
  const now = Date.now();
  if (now - lastResetTime > 5000) {
    lastResetTime = now;
    idleSecondsLeft = 900;
    fetch("/api/sentinel/heartbeat", { method: "POST" }).catch(() => {});
  }
}

function showToast(msg) {
  const toast = document.getElementById("app-toast");
  toast.textContent = msg;
  toast.style.display = "block";
  setTimeout(() => {
    toast.style.display = "none";
  }, 4000);
}

// ================= Ranking View ("Gợi Ý Mã Nên Mua") =================
// The server filters stocks by rules, then sends ONE prompt to Antigravity (one subagent
// per candidate). Progress and completion arrive over SSE, like the single-stock view.
const INVEST_AMOUNT_KEY = "vnstock_invest_amount_v1";
let rankingDate = "";
let rankingData = null;
let activeRankingTab = "current";
let rankingEventSource = null;
let rankingViewLoaded = false;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

function fmtVnd(v) {
  const n = Number(v) || 0;
  return `${Math.round(n).toLocaleString('vi-VN')}đ`;
}

// "a – b", or one price when both ends are the same (the tested order has one buy and one sell price)
function fmtRange(a, b, fmt = fmtVnd) {
  return Number(a) === Number(b) ? fmt(a) : `${fmt(a)} – ${fmt(b)}`;
}

function getInvestAmount() {
  const el = document.getElementById("invest-amount");
  return el ? (Number(String(el.value).replace(/\D/g, "")) || 0) : 0;
}

// ================= Portfolio Triage Tab ("🛡️ Xử Lý Danh Mục") =================
let portfolioLoading = false;
let portfolioAutoTimer = null;

function initPortfolioView() {
  const btn = document.getElementById("btn-refresh-portfolio");
  if (btn) btn.addEventListener("click", () => loadPortfolioPlan(true));
  if (!portfolioAutoTimer) {
    portfolioAutoTimer = setInterval(() => {
      const pfEl = document.getElementById("view-portfolio");
      if (pfEl && pfEl.style.display !== "none" && !document.hidden) {
        loadPortfolioPlan(false);
      }
    }, 5 * 60 * 1000);
  }
}

async function loadPortfolioPlan(forceRefresh = false) {
  if (portfolioLoading) return;
  portfolioLoading = true;
  const tiersEl = document.getElementById("portfolio-tiers");
  if (tiersEl && !tiersEl.innerHTML.trim()) {
    tiersEl.innerHTML = `<div class="rank-card" style="text-align:center;color:var(--text-secondary);padding:28px;">⏳ Đang tính kế hoạch xử lý cho toàn bộ danh mục đang giữ...</div>`;
  }
  try {
    const params = new URLSearchParams();
    if (currentDate) params.set("date", currentDate);
    if (forceRefresh) params.set("refresh", "true");
    const qs = params.toString() ? `?${params.toString()}` : "";
    const res = await fetch(`/api/portfolio/plan${qs}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    renderPortfolioPlan(data);
    if (forceRefresh) {
      showToast("🔄 Đang tải nến mới nhất cho danh mục trong nền — tự cập nhật sau vài giây...");
      setTimeout(() => loadPortfolioPlan(false), 12000);
    }
  } catch (err) {
    if (tiersEl) tiersEl.innerHTML = `<div class="rank-card" style="color:var(--color-down);padding:20px;">Không tải được kế hoạch danh mục: ${escapeHtml(err.message)}</div>`;
  } finally {
    portfolioLoading = false;
  }
}

function renderPortfolioPlan(data) {
  const sum = data.summary || {};
  const ar = data.auto_refresh || {};
  const slots = Array.isArray(ar.slots) && ar.slots.length ? ar.slots : ["09:20", "11:35", "13:45", "15:05"];
  const lastTxt = ar.running
    ? " • ⏳ Đang tự động tải giá mới..."
    : (ar.last_run_at ? ` • Cập nhật gần nhất: <b>${escapeHtml(ar.last_run_at)}</b>` : "");
  safeSetHTML(
    "portfolio-schedule-line",
    `⏰ Tự động cập nhật giá &amp; kế hoạch LO (Thứ 2 – Thứ 6, giờ VN, ${slots.length} lần/ngày): `
    + slots.map(s => `<b>${escapeHtml(s)}</b>`).join(" • ")
    + lastTxt
  );
  const fmtM = v => `${Math.round(Number(v || 0)).toLocaleString("vi-VN")}đ`;
  const fmtSigned = v => {
    const n = Math.round(Number(v || 0));
    return `${n > 0 ? "+" : ""}${n.toLocaleString("vi-VN")}đ`;
  };

  const guideTxt = data.market_guidance_vi
    ? `<b>💡 Nguyên tắc đặt lệnh an toàn:</b> ${escapeHtml(data.lo_guide_vi || "")}<div class="pf-mkt-guide">🧭 <b>Chiến lược vốn lúc này:</b> ${escapeHtml(data.market_guidance_vi)}</div>`
    : `<b>💡 Nguyên tắc đặt lệnh an toàn:</b> ${escapeHtml(data.lo_guide_vi || "")}`;
  safeSetHTML("portfolio-lo-guide", guideTxt);

  const pnlCls = Number(sum.total_pnl || 0) >= 0 ? "color-up" : "color-down";
  safeSetHTML("portfolio-summary-kpis", `
    <div class="kpi-box">
      <div class="kpi-title">💼 Tổng Giá Trị Cổ Phiếu</div>
      <div class="kpi-value">${fmtM(sum.total_value)}</div>
      <div class="pf-kpi-sub">${sum.count || 0} mã đang giữ</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-title">📊 Lãi / Lỗ Tạm Tính</div>
      <div class="kpi-value ${pnlCls}">${fmtSigned(sum.total_pnl)}</div>
      <div class="pf-kpi-sub ${pnlCls}">${Number(sum.total_pnl_pct || 0) > 0 ? "+" : ""}${sum.total_pnl_pct || 0}% so với giá vốn</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-title">💵 Tiền Dự Kiến Thu Về (Nhóm 1+2+4)</div>
      <div class="kpi-value color-up">${fmtM(sum.freed_cash_est)}</div>
      <div class="pf-kpi-sub">~${sum.freed_cash_pct || 0}% danh mục về tiền mặt an toàn</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-title">🟡 Giữ Chờ Nhịp Hồi (Nhóm 3)</div>
      <div class="kpi-value" style="color:#facc15;">${sum.hold_count || 0} mã</div>
      <div class="pf-kpi-sub">${fmtM(sum.hold_value)}</div>
    </div>
  `);

  const warns = Array.isArray(data.warnings_vi) ? data.warnings_vi : [];
  const warnEl = document.getElementById("portfolio-warnings");
  if (warnEl) {
    if (warns.length) {
      warnEl.style.display = "block";
      warnEl.innerHTML = `<div class="pf-warn-title">⚠️ Cảnh báo tập trung &amp; quản trị rủi ro</div>`
        + warns.map(w => `<div class="pf-warn-line">• ${escapeHtml(w)}</div>`).join("");
    } else {
      warnEl.style.display = "none";
    }
  }

  // Pro-Desk Sector Concentration, Correlation Clusters & Market Derivatives Card
  const riskEl = document.getElementById("portfolio-risk-card");
  const pr = data.portfolio_risk || null;
  const md = data.market_derivatives || null;
  if (riskEl) {
    if (pr && pr.has_holdings) {
      riskEl.style.display = "block";
      const secBars = (pr.sectors || []).map(s => {
        const cls = s.weight_pct >= 45 ? "pf-bar-danger" : (s.overweight ? "pf-bar-warn" : "pf-bar-ok");
        const w = Math.min(100, Math.max(2, Number(s.weight_pct || 0)));
        return `<div class="pf-sec-row">
          <div class="pf-sec-lbl"><b>${escapeHtml(s.sector)}</b> <span class="pf-sec-syms">(${escapeHtml((s.symbols || []).join(", "))})</span></div>
          <div class="pf-sec-track"><div class="pf-sec-fill ${cls}" style="width:${w}%"></div></div>
          <div class="pf-sec-pct ${s.overweight ? "color-down" : ""}">${s.weight_pct}%</div>
        </div>`;
      }).join("");
      const corrPills = (pr.high_corr_pairs || []).slice(0, 6).map(p =>
        `<span class="pf-corr-pill">${escapeHtml(p.a)} – ${escapeHtml(p.b)} (${Math.round(p.corr * 100)}%)</span>`
      ).join("");
      const metaParts = [];
      if (pr.portfolio_beta != null) metaParts.push(`Độ nhạy so với VN-Index: <b>${pr.portfolio_beta} lần</b>`);
      if (pr.daily_var95_pct != null) metaParts.push(`Biến động rủi ro 1 phiên xấu: <b>±${pr.daily_var95_pct}%</b>`);
      if (md && md.vn30f1m && md.vn30f1m.matched_price) metaParts.push(`Phái sinh VN30: <b>${md.vn30f1m.matched_price}</b> (${md.vn30f1m.change_pts >= 0 ? "+" : ""}${md.vn30f1m.change_pts} điểm)`);
      if (md && md.calendar && md.calendar.days_to_expiry != null) metaParts.push(`Đáo hạn phái sinh kế tiếp: <b>còn ${md.calendar.days_to_expiry} ngày</b>`);
      riskEl.innerHTML = `
        <div class="pf-risk-head">📊 Phân Bổ Tỷ Trọng Ngành &amp; Liên Kết Rủi Ro Danh Mục</div>
        ${metaParts.length ? `<div class="pf-risk-meta">${metaParts.join(" • ")}</div>` : ""}
        <div class="pf-sec-list">${secBars}</div>
        ${corrPills ? `<div class="pf-corr-wrap"><span class="pf-corr-lbl">Các cặp mã hay tăng giảm cùng nhau:</span> ${corrPills}</div>` : ""}
      `;
    } else {
      riskEl.style.display = "none";
    }
  }

  const tiersEl = document.getElementById("portfolio-tiers");
  if (!tiersEl) return;
  if (!sum.count) {
    tiersEl.innerHTML = `<div class="rank-card" style="text-align:center;color:var(--text-secondary);padding:28px;">Chưa có mã nào được nhập giá vốn. Mở tab <b>Xem Từng Mã</b> và bấm <b>💼 Nhập giá vốn</b> để hệ thống tự lập kế hoạch xử lý danh mục.</div>`;
    return;
  }

  tiersEl.innerHTML = (data.tiers || []).filter(t => t.count > 0).map(tier => {
    const isHoldTier = tier.id === "HOLD_BOUNCE";
    const rowsHtml = tier.items.map((it, idx) => {
      const pCls = it.pnl_pct >= 0 ? "color-up" : "color-down";
      const prRank = it.priority_rank || (idx + 1);
      const prCls = isHoldTier ? "pf-prio-hold" : (prRank <= 2 ? "pf-prio-top" : "pf-prio-mid");
      const prLbl = isHoldTier ? `Giữ #${prRank}` : `Bán #${prRank}`;
      const prTagHtml = it.priority_tag_vi
        ? `<div class="pf-prio-tag">${escapeHtml(it.priority_tag_vi)}</div>` : "";
      const stepsHtml = (it.lo_steps || []).map(s => `<div class="pf-step">• ${escapeHtml(s)}</div>`).join("");
      const stopHtml = it.hard_stop_price
        ? `<div class="pf-stop-chip">🛡️ Cắt dứt khoát nếu đóng cửa &lt; <b>${fmtM(it.hard_stop_price)}</b></div>` : "";
      const shSub = it.odd_shares ? `${Number(it.round_shares).toLocaleString("vi-VN")} chẵn + ${it.odd_shares} lẻ` : `${Number(it.shares).toLocaleString("vi-VN")} cp`;
      const sg = it.signals || {};
      const sigLines = [];
      if (it.news_alert) {
        sigLines.push(`<div class="pf-news-badge">📰 Tin xấu (${it.news_alert.count || 1}): ${escapeHtml(String(it.news_alert.title || "").slice(0, 68))}</div>`);
      }
      const bounceParts = [];
      if (sg.p_reb5_5d != null) bounceParts.push(`Hồi +5% (5p): <b>${sg.p_reb5_5d}%</b>`);
      if (sg.expected_peak_20d_price) {
        const pkPct = sg.expected_peak_20d_pct != null ? ` (${sg.expected_peak_20d_pct > 0 ? "+" : ""}${sg.expected_peak_20d_pct}%)` : "";
        bounceParts.push(`Đỉnh hồi 20p: <b>${fmtM(sg.expected_peak_20d_price)}</b>${pkPct}`);
      }
      if (bounceParts.length) sigLines.push(`<div class="pf-sig-line pf-sig-up">📈 ${bounceParts.join(" • ")}</div>`);
      const riskParts = [];
      if (sg.p_drop5_5d != null) riskParts.push(`Rơi -5% (5p): <b>${sg.p_drop5_5d}%</b>`);
      if (sg.floor_zone_lo_price && sg.floor_zone_hi_price) {
        riskParts.push(`Đáy 5p: <b>${fmtM(sg.floor_zone_lo_price)}–${fmtM(sg.floor_zone_hi_price)}</b>`);
      }
      if (riskParts.length) sigLines.push(`<div class="pf-sig-line pf-sig-down">📉 ${riskParts.join(" • ")}</div>`);
      if (sg.ceil_zone_lo_price && sg.ceil_zone_hi_price) {
        sigLines.push(`<div class="pf-sig-line">🎯 Trần hồi 20p: <b>${fmtM(sg.ceil_zone_lo_price)}–${fmtM(sg.ceil_zone_hi_price)}</b></div>`);
      }
      const verdictHtml = it.verdict_vi
        ? `<div class="pf-verdict pf-verdict-${escapeHtml(it.verdict_tone || "cash")}">${escapeHtml(it.verdict_vi)}</div>` : "";
      return `
        <tr>
          <td>
            <div class="pf-prio-row"><span class="pf-prio-badge ${prCls}">${prLbl}</span></div>
            <button class="focus-ticker pf-open-stock" data-pf-ticker="${escapeHtml(it.ticker)}">${escapeHtml(it.ticker)} →</button>
            <div class="pf-cell-sub">${escapeHtml(it.exchange)} • ${it.weight_pct}% DM</div>
            ${prTagHtml}
            <button class="pf-edit-btn" data-pf-edit="${escapeHtml(it.ticker)}">💼 Sửa vốn</button>
          </td>
          <td>
            <div class="pf-val-main">${fmtM(it.market_value)}</div>
            <div class="pf-cell-sub">${shSub}</div>
          </td>
          <td>
            <div class="${pCls}" style="font-weight:700;">${fmtSigned(it.pnl_vnd)} (${it.pnl_pct > 0 ? "+" : ""}${it.pnl_pct}%)</div>
            <div class="pf-cell-sub">Vốn ${fmtM(it.avg_price)} • TT ${fmtM(it.current_price)}</div>
          </td>
          <td>
            <div class="pf-steps">${stepsHtml}</div>
            ${stopHtml}
          </td>
          <td>
            ${sigLines.join("")}
            <div class="pf-reason">${escapeHtml(it.reason_vi || "")}</div>
            ${verdictHtml}
          </td>
        </tr>`;
    }).join("");

    return `
      <section class="rank-card pf-tier-card pf-tier-${escapeHtml(tier.id)}">
        <div class="pf-tier-head">
          <div>
            <div class="pf-tier-title">${escapeHtml(tier.title_vi)} <span class="pf-tier-count">${tier.count} mã • ${fmtM(tier.total_value)}</span></div>
            <div class="pf-tier-sub">${escapeHtml(tier.subtitle_vi)}</div>
          </div>
          <div class="pf-tier-pnl ${tier.total_pnl >= 0 ? "color-up" : "color-down"}">${fmtSigned(tier.total_pnl)}</div>
        </div>
        <div class="news-table-wrap">
          <table class="styled-table pf-table">
            <thead>
              <tr>
                <th style="width:120px;">Mã</th>
                <th style="width:140px;">Giá trị / KL</th>
                <th style="width:170px;">Lãi / Lỗ</th>
                <th>Kế hoạch đặt lệnh LO</th>
                <th style="width:265px;">Tín hiệu 3 Trụ cột &amp; Kết luận</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </section>`;
  }).join("");

  tiersEl.querySelectorAll("[data-pf-ticker]").forEach(btn => {
    btn.addEventListener("click", () => {
      const sym = btn.getAttribute("data-pf-ticker");
      showView("view-stock");
      selectTicker(sym);
    });
  });
  tiersEl.querySelectorAll("[data-pf-edit]").forEach(btn => {
    btn.addEventListener("click", () => {
      const sym = btn.getAttribute("data-pf-edit");
      openHoldingDialog(sym, holdingsMap[sym]);
    });
  });
  loadTradeJournal();
}

async function loadTradeJournal() {
  const el = document.getElementById("portfolio-journal-card");
  if (!el) return;
  try {
    const res = await fetch("/api/journal?limit=30");
    if (!res.ok) return;
    renderTradeJournal(await res.json());
  } catch (err) { /* non-blocking */ }
}

function renderTradeJournal(j) {
  const el = document.getElementById("portfolio-journal-card");
  if (!el) return;
  const coach = (j.coach_vi || []).map(c => `<div class="pf-j-coach">💡 ${escapeHtml(c)}</div>`).join("");
  const stats = j.closed_trades > 0
    ? `<div class="pf-j-stats">Đã chốt: <b>${j.closed_trades} lệnh</b> • Tỷ lệ thắng: <b>${j.win_rate_pct}%</b> • TB mỗi lệnh: <b class="${j.avg_pnl_pct >= 0 ? "color-up" : "color-down"}">${j.avg_pnl_pct >= 0 ? "+" : ""}${j.avg_pnl_pct}%</b> • Tổng lãi/lỗ: <b class="${j.total_pnl_vnd >= 0 ? "color-up" : "color-down"}">${Number(j.total_pnl_vnd || 0).toLocaleString("vi-VN")}đ</b>${j.avg_slippage_pct != null ? ` • Lệch khớp TB: <b>${j.avg_slippage_pct >= 0 ? "+" : ""}${j.avg_slippage_pct}%</b>` : ""}</div>`
    : "";
  const rows = (j.entries || []).slice(0, 12).map(e => {
    const sideCls = e.side === "BUY" ? "color-up" : "color-down";
    const sideVi = e.side === "BUY" ? "MUA" : "BÁN";
    const pnlTxt = e.realized_pnl_pct != null ? `<span class="${e.realized_pnl_pct >= 0 ? "color-up" : "color-down"}">${e.realized_pnl_pct >= 0 ? "+" : ""}${e.realized_pnl_pct}%</span>` : "—";
    const slipTxt = e.slippage_pct != null ? `${e.slippage_pct >= 0 ? "+" : ""}${e.slippage_pct}%` : "—";
    return `<tr>
      <td>${escapeHtml(e.date || "")}</td>
      <td><b>${escapeHtml(e.symbol || "")}</b></td>
      <td class="${sideCls}"><b>${sideVi}</b></td>
      <td>${Number(e.exec_price || 0).toLocaleString("vi-VN")}đ</td>
      <td>${Number(e.shares || 0).toLocaleString("vi-VN")}</td>
      <td>${pnlTxt}</td>
      <td>${slipTxt}</td>
      <td><button class="pf-j-del" data-j-del="${escapeHtml(e.id)}" title="Xóa dòng này">✕</button></td>
    </tr>`;
  }).join("");

  el.innerHTML = `
    <div class="pf-risk-head">📓 Nhật Ký Giao Dịch Thực Tế &amp; Kiểm Soát Độ Lệch Khớp Lệnh</div>
    ${coach}
    ${stats}
    <form class="pf-journal-form" id="pf-journal-form">
      <input type="text" id="j-sym" placeholder="Mã (vd: SSI)" maxlength="6" required>
      <select id="j-side"><option value="BUY">MUA</option><option value="SELL">BÁN</option></select>
      <input type="number" id="j-px" placeholder="Giá khớp (đ)" step="10" min="100" required>
      <input type="number" id="j-sh" placeholder="Số CP" step="100" min="1" required>
      <input type="number" id="j-entry" placeholder="Giá vốn (nếu BÁN)" step="10" min="0">
      <input type="number" id="j-ai" placeholder="Giá gợi ý (tùy chọn)" step="10" min="0">
      <button type="submit" class="btn-trigger-ai" style="padding:7px 14px;font-size:12.5px;">+ Ghi Lệnh</button>
    </form>
    ${rows ? `<div class="news-table-wrap" style="margin-top:10px;"><table class="styled-table">
      <thead><tr><th>Ngày</th><th>Mã</th><th>Lệnh</th><th>Giá khớp</th><th>SL</th><th>Lãi/Lỗ</th><th>Lệch gợi ý</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>` : ""}
  `;

  const form = document.getElementById("pf-journal-form");
  if (form) {
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const body = {
        symbol: document.getElementById("j-sym").value.trim().toUpperCase(),
        side: document.getElementById("j-side").value,
        exec_price: Number(document.getElementById("j-px").value),
        shares: parseInt(document.getElementById("j-sh").value, 10),
        entry_price: Number(document.getElementById("j-entry").value) || null,
        ai_suggested_price: Number(document.getElementById("j-ai").value) || null,
      };
      const r = await fetch("/api/journal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (r.ok) {
        const d = await r.json();
        if (d.summary) renderTradeJournal(d.summary);
      }
    });
  }
  el.querySelectorAll("[data-j-del]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-j-del");
      const r = await fetch(`/api/journal/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (r.ok) {
        const d = await r.json();
        if (d.summary) renderTradeJournal(d.summary);
      }
    });
  });
}

function initRankingView() {
  document.querySelectorAll(".view-btn").forEach(btn => {
    btn.addEventListener("click", () => showView(btn.getAttribute("data-view")));
  });

  document.getElementById("btn-run-ranking").addEventListener("click", runRanking);
  document.getElementById("ranking-focus").addEventListener("click", (e) => {
    const b = e.target.closest("[data-focus-ticker]");
    if (b) openStockFromRanking(b.dataset.focusTicker, b.dataset.focusDate, "current");
  });
  setInterval(() => {   // reads the server's last prices only, no vnstock call
    if (document.getElementById("view-ranking").style.display !== "none") loadFocus();
  }, 60000);
  setInterval(async () => {   // live price for the open stock during the session (9:00-15:00 VN)
    const h = new Date().getHours(), d = new Date().getDay();
    if (d === 0 || d === 6 || h < 9 || h >= 15 || document.hidden) return;
    if (document.getElementById("view-stock").style.display !== "none") await loadStockDetail(currentTicker, true, false);
    loadWatchlist();   // after the stock, so both read prices from the same minute
  }, 60000);

  document.getElementById("ranking-date-selector").addEventListener("change", (e) => {
    rankingDate = e.target.value;
    loadRanking();
  });

  const amountEl = document.getElementById("invest-amount");
  try {
    const saved = Number(localStorage.getItem(INVEST_AMOUNT_KEY)) || 0;
    if (saved > 0) amountEl.value = saved.toLocaleString('vi-VN');
  } catch (err) { /* storage blocked: start empty */ }
  amountEl.addEventListener("input", () => {
    const n = getInvestAmount();
    amountEl.value = n > 0 ? n.toLocaleString('vi-VN') : "";
    try { localStorage.setItem(INVEST_AMOUNT_KEY, String(n)); } catch (err) { /* ignore */ }
    if (rankingData) renderRankingList(rankingData);
    loadFocus();
  });
}

// ---- "Sắp tới giá mua": open buy orders, closest to the buy price first (no vnstock call) ----
async function loadFocus() {
  try {
    const res = await fetch("/api/focus");
    if (res.ok) renderFocus(await res.json());
  } catch (err) { /* keep what is shown */ }
}

function vnPct(v) {
  return Math.abs(v).toFixed(1).replace(".", ",");
}

function renderFocus(data) {
  const box = document.getElementById("ranking-focus");
  if (!box) return;
  const items = data.items || [];
  const amount = getInvestAmount();
  const priceNote = data.checked_at
    ? `Cập nhật ${escapeHtml(data.checked_at.slice(11))}`
    : (data.market_open ? "Đang cập nhật giá..." : "Ngoài giờ GD");
  let html = `<div class="focus-title">🎯 Sắp tới giá mua <span class="focus-note" style="font-weight:500; font-size:12px; margin-left:8px;">(${priceNote})</span></div>`;
  if (data.slots_full === true && data.slots_note_vi) {
    html += `<div class="focus-banner focus-banner-warn">🛡️ ${escapeHtml(data.slots_note_vi)}</div>`;
  } else if (data.slots_note_vi) {
    html += `<div class="focus-banner focus-banner-info">📋 ${escapeHtml(data.slots_note_vi)}</div>`;
  }
  if (!items.length) {
    html += `<div class="focus-empty">Chưa có lệnh mua chờ. Bấm <b>🔍 Quét &amp; Xếp Hạng Hôm Nay</b> để tạo danh sách.</div>`;
    box.innerHTML = html;
    box.style.display = "block";
    return;
  }
  if (data.placeable_note_vi && Number(data.placeable_count) === 0) {
    html += `<div class="focus-banner focus-banner-muted">⏸ ${escapeHtml(data.placeable_note_vi)}</div>`;
  } else if (data.placeable_note_vi) {
    html += `<div class="focus-banner focus-banner-info">✅ ${escapeHtml(data.placeable_note_vi)}</div>`;
  }
  html += `<div class="focus-list">`;
  items.forEach(w => {
    const has = w.gap_pct !== undefined && w.gap_pct !== null;
    const chip = !has ? ["far", "Chưa có giá"]
      : w.status === "hit" ? ["hit", "Đã chạm giá mua"]
      : w.status === "near" ? ["near", "Rất gần"] : ["far", "Còn xa"];
    const close = has ? Math.max(4, Math.min(100, 100 - Math.max(0, w.gap_pct) * 8)) : 0;
    const gapText = !has ? "" : w.status === "hit"
      ? `đã chạm giá mua`
      : `cách <b>${vnPct(w.gap_pct)}%</b>`;
    const odds = !has || w.status === "hit" ? "" :
      `<span class="rank-level">Khớp ~<b>1/${w.fill_one_in}</b></span>`;
    let place = "";
    if (w.placeable_label_vi) {
      const floorExtra = (!w.placeable && Number(w.floor) > 0) ? ` — sàn ${fmtVnd(w.floor)}` : "";
      place = w.placeable
        ? `<span class="rank-level place-ok">✅ ${escapeHtml(w.placeable_label_vi)}</span>`
        : `<span class="rank-level place-wait">⏸ ${escapeHtml(w.placeable_label_vi)}${floorExtra}</span>`;
    } else if (Number(w.floor) > 0) {
      place = w.placeable
        ? `<span class="rank-level place-ok">✅ Đặt được LO</span>`
        : `<span class="rank-level place-wait">⏸ Chưa đặt được (sàn ${fmtVnd(w.floor)})</span>`;
    }
    const isBackup = Boolean(w.slots_full || String(w.action || "").toUpperCase() === "DỰ PHÒNG");
    let money = "";
    const pct = Number(w.position_pct) || 0;
    if (pct > 0 && amount > 0) {
      const m = amount * pct / 100;
      const shares = Math.floor(m / w.buy / 100) * 100;
      money = `<span class="rank-level">${pct}% ≈ <b>${fmtVnd(m)}</b>${shares > 0 ? ` (~${shares.toLocaleString('vi-VN')} cp)` : ""}</span>`;
    }
    html += `
      <div class="focus-item focus-${chip[0]}">
        <div class="focus-head">
          <button class="focus-ticker" data-focus-ticker="${escapeHtml(w.ticker)}" data-focus-date="${escapeHtml(w.advice_date)}" title="Xem chi tiết ${escapeHtml(w.ticker)}">${escapeHtml(w.ticker)} →</button>
          ${w.order_no ? `<span class="focus-order">Lệnh ${Number(w.order_no)}</span>` : ""}
          ${isBackup ? `<span class="focus-backup-chip">Dự phòng</span>` : ""}
          <span class="focus-chip ${chip[0]}">${chip[1]}</span>
          <span class="focus-gap">${has ? `Giá <b>${fmtVnd(w.price)}</b> • ` : ""}${gapText}</span>
        </div>
        ${has ? `<div class="focus-track"><div class="focus-fill" style="width:${close}%"></div></div>` : ""}
        <div class="rank-levels focus-levels">
          <span class="rank-level">🎯 Mua <b style="color:var(--color-up)">${fmtVnd(w.buy)}</b> (${w.sessions_left}p)</span>
          ${place}
          ${Number(w.sell) > 0 ? `<span class="rank-level">🚀 Bán <b style="color:var(--color-ceiling)">${fmtVnd(w.sell)}</b></span>` : ""}
          ${odds}${money}
        </div>
      </div>`;
  });
  html += `</div>`;
  box.innerHTML = html;
  box.style.display = "block";
}

function showView(viewId) {
  document.querySelectorAll(".view-btn").forEach(b => b.classList.toggle("active", b.getAttribute("data-view") === viewId));
  document.querySelectorAll(".view-panel").forEach(p => {
    p.style.display = p.id === viewId ? "" : "none";
  });
  if (viewId === "view-market") {
    loadMarketOverview(false);
    if (typeof Plotly !== "undefined") {
      setTimeout(() => { try { Plotly.Plots.resize("plotly-market-chart"); } catch (_) {} }, 60);
    }
  }
  if (viewId === "view-portfolio") loadPortfolioPlan();
  if (viewId === "view-ranking") loadFocus();
  if (viewId === "view-ranking" && !rankingViewLoaded) {
    rankingViewLoaded = true;
    loadRankingDates();
  }
  if (viewId === "view-news") {
    loadNews();
  }
  if (viewId === "view-stock" && typeof Plotly !== "undefined") {
    // The chart was laid out while hidden; let it re-measure its width
    setTimeout(() => Plotly.Plots.resize("plotly-stock-chart"), 50);
  }
}

async function loadRankingDates() {
  try {
    const res = await fetch("/api/dates");
    const data = await res.json();
    const select = document.getElementById("ranking-date-selector");
    select.innerHTML = "";
    data.dates.forEach(d => {
      const opt = document.createElement("option");
      opt.value = d;
      opt.textContent = `📅 ${d}`;
      select.appendChild(opt);
    });
    rankingDate = data.default_date || data.dates[0];
    select.value = rankingDate;
    loadRanking();
  } catch (err) {
    console.error("Error loading ranking dates:", err);
  }
}

async function loadRanking() {
  try {
    const res = await fetch(`/api/ranking?date=${encodeURIComponent(rankingDate)}`);
    if (res.status === 401) {
      if (window.IS_STATIC_HOST && window.clearAuthToken) window.clearAuthToken();
      window.location.href = window.getLoginUrl ? window.getLoginUrl() : (APP_PREFIX ? (APP_PREFIX + "/login") : "/login");
      return;
    }
    const data = await res.json();
    rankingData = data;
    renderQuota(data.quota);
    renderRankingList(data);
    renderFilterResults(data.scan);

    const btn = document.getElementById("btn-run-ranking");
    btn.style.display = data.is_today ? "" : "none";
    if (data.job_id) {
      showRankingProgress(data.job_message || "Đang quét...", null);
      subscribeRankingJob(data.job_id);
    } else {
      hideRankingProgress();
    }
    loadFocus();     // a new ranking brings new buy orders
  } catch (err) {
    console.error("Error loading ranking:", err);
    showToast("Lỗi tải bảng xếp hạng");
  }
}

function renderQuota(q) {
  const el = document.getElementById("ranking-quota");
  if (!el) return;
  if (!q) {
    el.style.display = "none";
    return;
  }
  const leftDay = Math.max(0, q.limits.day - q.used.day);
  if (leftDay >= 500) {
    el.style.display = "none";
    return;
  }
  el.style.display = "";
  el.innerHTML = `⚠️ Hạn mức dữ liệu hôm nay còn <b>${leftDay}/${q.limits.day}</b> lượt.`;
}

function initRankingTabs() {
  const bar = document.getElementById("ranking-tabs-bar");
  if (!bar || bar.dataset.bound) return;
  bar.dataset.bound = "1";
  bar.querySelectorAll(".rank-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const tabKey = btn.getAttribute("data-rank-tab") || "current";
      if (tabKey === activeRankingTab) return;
      activeRankingTab = tabKey;
      updateRankingTabButtons();
      if (rankingData) renderRankingList(rankingData);
    });
  });
}

function updateRankingTabButtons() {
  const bar = document.getElementById("ranking-tabs-bar");
  if (!bar) return;
  bar.querySelectorAll(".rank-tab-btn").forEach(btn => {
    const isAct = (btn.getAttribute("data-rank-tab") || "current") === activeRankingTab;
    btn.classList.toggle("active", isAct);
    btn.setAttribute("aria-selected", isAct ? "true" : "false");
  });
}

function _resolveActiveRankingTab(ranking) {
  if (!ranking) return null;
  const tabs = ranking.tabs && typeof ranking.tabs === "object" ? ranking.tabs : null;
  if (tabs && tabs[activeRankingTab]) {
    return tabs[activeRankingTab];
  }
  if (activeRankingTab === "current") {
    return {
      id: "current",
      label_vi: "Hiện tại",
      short_desc_vi: "Chiến lược gốc đặt lệnh mua chờ nhịp chỉnh sâu và nắm giữ tối đa 20 phiên.",
      benchmark_vi: "Kiểm chứng 6 năm (2021–2026): +49,1%/năm • Sụt giảm tối đa -17,8% • Tỷ lệ thắng 74,3%",
      summary_vi: ranking.summary_vi || "",
      cash_pct: ranking.cash_pct,
      ranking: ranking.ranking || [],
      toxic_excluded: ranking.toxic_excluded || [],
    };
  }
  return null;
}

function renderRankingList(data) {
  initRankingTabs();
  const list = document.getElementById("ranking-list");
  const summary = document.getElementById("ranking-summary");
  const tabsBar = document.getElementById("ranking-tabs-bar");
  const ranking = data.ranking;
  list.innerHTML = "";

  if (!ranking) {
    if (tabsBar) tabsBar.style.display = "none";
    summary.style.display = "none";
    let emptyText = "Ngày này không có bảng xếp hạng.";
    if (data.job_id) emptyText = "Đang quét và xếp hạng. Bảng xếp hạng sẽ tự hiện ở đây khi xong.";
    else if (data.is_today) emptyText = "Chưa có bảng xếp hạng cho hôm nay.<br>Bấm <b>🔍 Quét &amp; Xếp Hạng Hôm Nay</b> để bắt đầu.";
    list.innerHTML = `<div class="rank-card rank-empty">${emptyText}</div>`;
    return;
  }

  if (tabsBar) {
    tabsBar.style.display = "";
    const hasTabs = !!(ranking.tabs && typeof ranking.tabs === "object" && ranking.tabs.sweet_spot && ranking.tabs.buy_signal);
    tabsBar.querySelectorAll(".rank-tab-btn").forEach(btn => {
      const k = btn.getAttribute("data-rank-tab");
      btn.disabled = !hasTabs && k !== "current";
      btn.title = (!hasTabs && k !== "current") ? "Bấm Quét & Xếp Hạng Hôm Nay để tính bảng mới này." : "";
    });
    if (!hasTabs && activeRankingTab !== "current") {
      activeRankingTab = "current";
    }
    updateRankingTabButtons();
  }

  const tabObj = _resolveActiveRankingTab(ranking);
  if (!tabObj) {
    summary.style.display = "none";
    list.innerHTML = `<div class="rank-card rank-empty">Bảng này chưa có dữ liệu cho ngày này. Hãy bấm <b>🔍 Quét &amp; Xếp Hạng Hôm Nay</b> để cập nhật đầy đủ 3 bảng.</div>`;
    return;
  }

  const rows = (tabObj.ranking || []).slice().sort((a, b) => (a.rank || 99) - (b.rank || 99));
  const amount = getInvestAmount();
  const buyRows = rows.filter(r => Number(r.allocation_pct) > 0);
  const cashPct = Number(tabObj.cash_pct ?? Math.max(0, 100 - buyRows.reduce((s, r) => s + Number(r.allocation_pct), 0)));
  const palette = ["#16a34a", "#2563eb", "#9333ea", "#0891b2", "#ca8a04", "#db2777"];

  const segs = buyRows.map((r, i) =>
    `<div class="alloc-seg" style="width:${Number(r.allocation_pct)}%; background:${palette[i % palette.length]};" title="${escapeHtml(r.ticker)} ${Number(r.allocation_pct)}%">${escapeHtml(r.ticker)} ${Number(r.allocation_pct)}%</div>`
  ).join("");
  const cashSeg = cashPct > 0 ? `<div class="alloc-seg cash" style="width:${cashPct}%;" title="Tiền mặt ${cashPct}%">Tiền mặt ${cashPct}%</div>` : "";
  const scanTime = data.scan && data.scan.scanned_at ? `Quét lúc ${escapeHtml(data.scan.scanned_at)}` : "";
  const cleanSummary = String(tabObj.summary_vi || "")
    .replace(/\s*Kiểm chứng 2020-2024.*$/s, "")
    .trim();
  const toxicEx = Array.isArray(tabObj.toxic_excluded) && tabObj.toxic_excluded.length
    ? tabObj.toxic_excluded
    : (Array.isArray(ranking.toxic_excluded) && ranking.toxic_excluded.length
      ? ranking.toxic_excluded
      : (data.scan && Array.isArray(data.scan.toxic_excluded) ? data.scan.toxic_excluded : []));
  const toxicBarHtml = toxicEx.length
    ? `<div class="rank-toxic-bar">
        <span class="rank-toxic-lbl">🛡️ Bộ lọc rủi ro đã tự động loại (${toxicEx.length}):</span>
        ${toxicEx.slice(0, 8).map(x => `<button type="button" class="rank-toxic-chip" data-tk="${escapeHtml(x.ticker || "")}" title="${escapeHtml(x.summary_vi || x.badge_vi || "")}">🚫 ${escapeHtml(x.ticker || "")}${x.orig_rank ? ` (#${Number(x.orig_rank)})` : ""} • ${escapeHtml(x.badge_vi || "Rủi ro cao")}</button>`).join("")}
      </div>`
    : "";
  const tabMetaHtml = (tabObj.short_desc_vi || tabObj.benchmark_vi)
    ? `<div class="rank-tab-meta">
        ${tabObj.short_desc_vi ? `<div class="rank-tab-desc">${escapeHtml(tabObj.short_desc_vi)}</div>` : ""}
        ${tabObj.benchmark_vi ? `<div class="rank-tab-bench">📊 ${escapeHtml(tabObj.benchmark_vi)}</div>` : ""}
      </div>`
    : "";
  summary.style.display = "block";
  summary.innerHTML = `
    ${tabMetaHtml}
    <div class="rank-summary-text">${escapeHtml(cleanSummary)}</div>
    <div class="alloc-bar">${segs}${cashSeg}</div>
    <div class="rank-summary-meta">${scanTime}${amount > 0 && cashPct > 0 ? ` • Tiền mặt: <b>${fmtVnd(amount * cashPct / 100)}</b>` : ""}</div>
    ${toxicBarHtml}
  `;
  summary.querySelectorAll(".rank-toxic-chip").forEach(btn => {
    btn.addEventListener("click", () => {
      const tk = btn.getAttribute("data-tk");
      if (tk) openStockFromRanking(tk);
    });
  });

  if (rows.length === 0) {
    list.innerHTML = `<div class="rank-card rank-empty">Không có mã nào đủ tốt để mua lúc này. Giữ tiền là lựa chọn an toàn.</div>`;
    return;
  }

  rows.forEach(r => {
    const alloc = Number(r.allocation_pct) || 0;
    const score = Math.max(0, Math.min(100, Number(r.score) || 0));
    const action = String(r.action || "").toUpperCase();
    const buyMax = Number(r.buy_zone_max) || 0;
    const ords = Array.isArray(r.orders) && r.orders.length > 0 ? r.orders : [];
    const isShortBounce = String(r.execution_style || "") === "short_bounce";
    let moneyText = "";
    if (alloc > 0 && amount > 0 && ords.length > 1) {
      const lots = ords.map(o => {
        const bp = Number(o.buy);
        const sh = bp > 0 ? Math.floor(amount * Number(o.pct) / 100 / bp / 100) * 100 : 0;
        return `L${Number(o.n)}: ~${sh.toLocaleString('vi-VN')} cp`;
      });
      moneyText = ` <span class="money">≈ ${fmtVnd(amount * alloc / 100)} (${lots.join(", ")})</span>`;
    } else if (alloc > 0 && amount > 0) {
      const money = amount * alloc / 100;
      const refBuy = ords.length === 1 && Number(ords[0].buy) > 0 ? Number(ords[0].buy) : buyMax;
      const shares = refBuy > 0 ? Math.floor(money / refBuy / 100) * 100 : 0;
      moneyText = ` <span class="money">≈ ${fmtVnd(money)}${shares > 0 ? ` (~${shares.toLocaleString('vi-VN')} cp)` : " (<100 cp)"}</span>`;
    }

    let actionClass = "action-pill-hold";
    if (action.includes("MUA") && !action.includes("CHỜ")) actionClass = "action-pill-buy";
    else if (action.includes("CẮT LỖ") || action.includes("BÁN HẠ TỶ TRỌNG") || action.includes("CHƯA ĐẠT")) actionClass = "action-pill-stop";
    else if (action.includes("BÁN") || action.includes("CHỐT LỜI")) actionClass = "action-pill-sell";

    const tSafe = r.t_plus_2_5_safe;
    const rfc = r.price_forecast || null;
    const holdDays = Number(r.expected_holding_days) || (isShortBounce ? 7 : 20);
    const validSess = Number(r.order_valid_sessions) || (isShortBounce ? 2 : 5);
    const levels = [
      r.current_price ? `Giá <b>${fmtVnd(r.current_price)}</b>` : "",
      ...(ords.length ? ords.map(o => `🎯 L${Number(o.n)} (${Number(o.pct)}%): <b style="color:var(--color-up)">${fmtVnd(o.buy)}</b> → <b style="color:var(--color-ceiling)">${fmtVnd(o.sell)}</b>`) : [
        Number(r.buy_zone_min) > 0 ? `🎯 Mua <b style="color:var(--color-up)">${fmtRange(r.buy_zone_min, r.buy_zone_max)}</b>` : "",
        Number(r.sell_target_min) > 0 ? `🚀 Bán <b style="color:var(--color-ceiling)">${fmtRange(r.sell_target_min, r.sell_target_max)}</b>` : ""]),
      Number(r.stop_loss_price) > 0 ? `🛡️ Cắt lỗ đóng cửa <b style="color:var(--color-down)">${fmtVnd(r.stop_loss_price)}</b> (-5%)` : "",
      `⏳ Giữ ≤<b>${holdDays}p</b> (lệnh ${validSess}p)`,
      Number(r.sell_signal_exit_pct) > 0 ? `📉 Bán sớm nếu Bán Ngay ≥<b>${Number(r.sell_signal_exit_pct)}%</b>` : "",
      rfc && rfc.expected_floor_5d ? `📉 Đáy 5p: <b style="color:var(--color-floor)">${fmtVnd(rfc.expected_floor_5d)}</b>` : "",
      rfc && rfc.expected_ceil_20d ? `📈 Đỉnh 20p: <b style="color:var(--color-ceiling)">${fmtVnd(rfc.expected_ceil_20d)}</b>` : "",
      rfc && rfc.next_day_low && rfc.next_day_high ? `⏱️ 1p: <b>${fmtRange(rfc.next_day_low, rfc.next_day_high)}</b>` : "",
      tSafe === true ? `✓ T+2.5` : (tSafe === false ? `⚠️ Rủi ro T+2.5` : "")
    ].filter(Boolean).map(x => `<span class="rank-level">${x}</span>`).join("");

    const pf = r.pro_flags || null;
    const rtf = r.toxic_filter || null;
    const flagChips = [];
    if (r.sell_now_pct != null && Number.isFinite(Number(r.sell_now_pct)) && (activeRankingTab === "buy_signal" || Number(r.sell_now_pct) >= 50)) {
      const sp = Number(r.sell_now_pct);
      flagChips.push(`<span class="pro-nb ${sp >= 52 ? "pro-nb-down" : ""}">📉 Bán Ngay ${sp.toFixed(1)}%</span>`);
    }
    if (isShortBounce) {
      flagChips.push(`<span class="pro-nb rank-sb-chip">${r.promoted_by_buy_signal ? "✨ Ưu tiên kết hợp • Nhịp hồi ngắn" : "⚡ Nhịp hồi ngắn ≤7p"}</span>`);
    }
    if (r.v16_rank != null && activeRankingTab !== "current") {
      flagChips.push(`<span class="pro-nb">🎯 Hạng nền #${Number(r.v16_rank)}${r.v16_of ? `/${Number(r.v16_of)}` : ""}</span>`);
    }
    if (r.quality_gates && typeof r.quality_gates === "object") {
      if (r.quality_gates.passed) {
        flagChips.push(`<span class="pro-nb pro-nb-up">✅ Đạt 3 tiêu chí an toàn</span>`);
      } else if (Array.isArray(r.quality_gates.failed_reasons_vi) && r.quality_gates.failed_reasons_vi.length) {
        flagChips.push(`<span class="pro-nb pro-nb-down" title="${escapeHtml(r.quality_gates.failed_reasons_vi.join("; "))}">⚠️ Chưa đạt tiêu chí an toàn</span>`);
      }
    }
    if (rtf && rtf.tier && rtf.tier !== "clean") {
      flagChips.push(`<span class="pro-nb ${rtf.tier === "exclude" ? "pro-nb-down" : "pro-nb-warn"}" title="${escapeHtml(rtf.summary_vi || "")}">${rtf.tier === "exclude" ? "🚫" : "⚠️"} ${escapeHtml(rtf.badge_vi || "")}</span>`);
    }
    if (pf) {
      if (pf.admin_badge_vi) flagChips.push(`<span class="pro-nb pro-nb-down">🏛️ ${escapeHtml(pf.admin_badge_vi)}</span>`);
      if (pf.is_value_trap) flagChips.push(`<span class="pro-nb pro-nb-down">📉 Tài chính yếu (${Number(pf.fund_score)}/100)</span>`);
      else if (pf.fund_score != null) flagChips.push(`<span class="pro-nb ${Number(pf.fund_score) >= 70 ? "pro-nb-up" : ""}">🏛️ Tài chính ${Number(pf.fund_score)}/100</span>`);
      if (pf.news_caution) flagChips.push(`<span class="pro-nb pro-nb-down">📰 Có tin xấu</span>`);
      if (pf.sector && Number(pf.sector_held_count) >= 2) flagChips.push(`<span class="pro-nb pro-nb-down">⚖️ Đang giữ ${Number(pf.sector_held_count)} mã ${escapeHtml(pf.sector)}</span>`);
      else if (pf.sector) flagChips.push(`<span class="pro-nb">${escapeHtml(pf.sector)}</span>`);
    }

    const rawModelScore = r.model_score != null && Number.isFinite(Number(r.model_score))
      ? Math.max(0, Math.min(100, Math.round(Number(r.model_score))))
      : (activeRankingTab !== "buy_signal" ? score : null);
    const rawBuyNow = r.buy_now_pct != null && Number.isFinite(Number(r.buy_now_pct))
      ? Math.max(0, Math.min(100, Number(r.buy_now_pct)))
      : (activeRankingTab === "buy_signal" ? score : null);
    const bsnTone = rawBuyNow == null
      ? "bsn-na"
      : (rawBuyNow >= 57 ? "bsn-strong" : (rawBuyNow >= 50 ? "bsn-good" : (rawBuyNow >= 35 ? "bsn-mid" : "bsn-low")));
    const modelPrimary = activeRankingTab !== "buy_signal";
    const buyPrimary = activeRankingTab === "buy_signal" || activeRankingTab === "sweet_spot";
    const modelBoxHtml = `
      <div class="rank-metric-box${modelPrimary ? " is-primary" : ""}">
        <div class="rank-metric-lbl">Điểm mô hình</div>
        <div class="rank-score-num">${rawModelScore != null ? rawModelScore : "--"}<span class="rank-score-label">/100</span></div>
        <div class="rank-score-track"><div class="rank-score-fill" style="width:${rawModelScore != null ? rawModelScore : 0}%"></div></div>
      </div>`;
    const buyBoxHtml = `
      <div class="rank-metric-box ${bsnTone}${buyPrimary ? " is-primary" : ""}">
        <div class="rank-metric-lbl">⚡ Mua Ngay</div>
        <div class="rank-score-num">${rawBuyNow != null ? rawBuyNow.toFixed(1) : "--"}<span class="rank-score-label">%</span></div>
        <div class="rank-score-track"><div class="rank-score-fill" style="width:${rawBuyNow != null ? rawBuyNow : 0}%"></div></div>
      </div>`;
    const dualMetricsHtml = activeRankingTab === "buy_signal" ? (buyBoxHtml + modelBoxHtml) : (modelBoxHtml + buyBoxHtml);

    const zeroAllocLabel = (action === "CHỜ TÍN HIỆU" || action === "CHƯA ĐẠT TIÊU CHÍ" || action === "ĐANG NẮM GIỮ" || action === "QUAN SÁT")
      ? `${escapeHtml(r.action)} (0%)`
      : "Dự phòng (0%)";
    const card = document.createElement("div");
    card.className = `rank-item ${alloc > 0 ? "is-buy" : ""}${isShortBounce && alloc > 0 ? " is-short-bounce" : ""}`;
    card.innerHTML = `
      <div class="rank-no">#${escapeHtml(r.rank ?? "")}</div>
      <div class="rank-head">
        <span class="rank-ticker">${escapeHtml(r.ticker)}</span>
        <span class="stock-pill-action ${actionClass}">${escapeHtml(action || "--")}</span>
      </div>
      <div class="rank-score rank-score-dual">${dualMetricsHtml}</div>
      <div class="rank-alloc ${alloc > 0 ? "" : "zero"}">${alloc > 0 ? `Tỷ trọng: <span class="pct">${alloc}%</span>${moneyText}` : zeroAllocLabel}</div>
      ${flagChips.length ? `<div class="rank-levels" style="margin-top:4px;">${flagChips.join("")}</div>` : ""}
      <div class="rank-levels">${levels}</div>
      <div class="rank-reason">${escapeHtml(r.reason_vi || "")}</div>
    `;
    const detailBtn = document.createElement("button");
    detailBtn.className = "rank-detail-btn";
    detailBtn.textContent = `Xem chi tiết ${r.ticker} →`;
    detailBtn.addEventListener("click", () => openStockFromRanking(r.ticker));
    card.appendChild(detailBtn);
    list.appendChild(card);
  });
}

function renderFilterResults(scan) {
  const box = document.getElementById("ranking-filter");
  if (!scan || !Array.isArray(scan.items)) {
    box.style.display = "none";
    return;
  }
  const groups = [
    ["candidate", "🏆 Các mã được chọn vào danh sách"],
    ["not_sent", "⏸ Đạt bộ lọc nhưng xếp hạng thấp hơn"],
    ["rejected", "❌ Bị loại và lý do"],
    ["skipped", "⏭ Bỏ qua"]
  ];
  const count = (st) => scan.items.filter(it => it.status === st).length;
  const gate = scan.gate;
  const gateHtml = gate && gate.reason_vi
    ? `<div class="rank-filter-gate ${gate.open ? "open" : "closed"}">${gate.open ? "📉 Thị trường chung: vừa giảm (thường là lúc tốt để mua)" : "📊 Thị trường chung: chưa giảm sâu (nên chọn kỹ)"}<br>${escapeHtml(gate.reason_vi)}</div>`
    : "";
  if (gate && !gate.open && scan.items.length === 0) {
    box.innerHTML = `<div class="rank-filter-gate closed">✋ Bước 1 · Thị trường: CHƯA ĐẠT<br>Máy dừng ở bước này (lý do ở trên), nên không quét từng mã. Bấm quét lại vào phiên sau để kiểm tra.</div>`;
    box.style.display = "block";
    return;
  }
  let html = `${gateHtml}<details><summary>🧹 Chi tiết lọc: ${scan.items.length} mã • chọn ${count("candidate")} • loại ${count("rejected")}</summary>`;
  groups.forEach(([status, title]) => {
    const rows = scan.items.filter(it => it.status === status);
    if (rows.length === 0) return;
    html += `<div class="rank-filter-group"><h4>${title} (${rows.length})</h4>`;
    rows.forEach(it => {
      const lines = status === "rejected" || status === "skipped"
        ? (it.reasons_vi || [])
        : [`${it.price ? `Giá ${fmtVnd(it.price)}` : ""}`].concat((it.notes_vi || []).length ? [(it.notes_vi || []).join(", ")] : []).filter(Boolean);
      html += `<div class="rank-filter-row"><span class="t">${escapeHtml(it.ticker)}</span><span class="r">${lines.map(escapeHtml).join("<br>")}</span></div>`;
    });
    html += `</div>`;
  });
  html += `</details>`;
  box.innerHTML = html;
  box.style.display = "block";
}

function openStockFromRanking(ticker, date = rankingDate, explicitTab = null) {
  const fromTab = explicitTab || activeRankingTab || "current";
  showView("view-stock");
  if (date && currentDate !== date) {
    currentDate = date;
    const sel = document.getElementById("date-selector");
    if (sel) sel.value = currentDate;
    loadWatchlist();
  }
  selectTicker(ticker, { planTab: fromTab !== "current" ? fromTab : null });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showRankingProgress(message, progress) {
  safeSetDisplay("ranking-progress", "flex");
  safeSetText("ranking-progress-text", `⏳ ${message}`);
  const fill = document.getElementById("ranking-progress-fill");
  if (fill && progress && progress.total > 0) {
    fill.style.width = `${Math.round(100 * progress.done / progress.total)}%`;
  }
  const btn = document.getElementById("btn-run-ranking");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Đang quét & xếp hạng...";
  }
}

function hideRankingProgress() {
  safeSetDisplay("ranking-progress", "none");
  const btn = document.getElementById("btn-run-ranking");
  if (btn) {
    btn.disabled = false;
    btn.textContent = "🔍 Quét & Xếp Hạng Hôm Nay";
  }
}

async function runRanking() {
  const saved = getSavedQuickList();
  showRankingProgress("Đang bắt đầu quét cổ phiếu...", { done: 0, total: 1 });
  try {
    const url = `/api/ranking/run${saved.length ? `?symbols=${encodeURIComponent(saved.join(","))}` : ""}`;
    const res = await fetch(url, { method: "POST" });
    const data = await res.json();
    if (!data.success) throw new Error(data.detail || "Không bắt đầu được");
    if (rankingDate !== data.date) {
      rankingDate = data.date;
      document.getElementById("ranking-date-selector").value = rankingDate;
    }
    showToast(data.already_running ? "Đang có một lượt quét chạy, đang theo dõi tiếp..." : "🔍 Đã bắt đầu quét và lọc cổ phiếu...");
    subscribeRankingJob(data.job_id);
  } catch (err) {
    console.error("Ranking start error:", err);
    showToast(`Lỗi bắt đầu quét: ${err.message}`);
    hideRankingProgress();
  }
}

function closeRankingStream() {
  if (rankingEventSource) {
    rankingEventSource.close();
    rankingEventSource = null;
  }
}

function subscribeRankingJob(jobId) {
  closeRankingStream();
  const source = window.openApiEventSource
    ? window.openApiEventSource(`/api/events/${encodeURIComponent(jobId)}`)
    : new EventSource(`${APP_PREFIX}/api/events/${encodeURIComponent(jobId)}`);
  rankingEventSource = source;
  const readEvent = (e) => {
    try { return JSON.parse(e.data); } catch (err) { return {}; }
  };

  source.addEventListener("progress", (e) => {
    const data = readEvent(e);
    if (data.message) showRankingProgress(data.message, data.progress);
  });

  source.addEventListener("complete", () => {
    closeRankingStream();
    showToast("🏆 Đã có bảng xếp hạng mã nên mua!");
    loadRanking();
    loadWatchlist();
  });

  source.addEventListener("failed", (e) => {
    const data = readEvent(e);
    closeRankingStream();
    hideRankingProgress();
    showToast(`⚠️ ${data.message || "Lỗi xếp hạng"}`);
    safeSetDisplay("ranking-progress", "flex");
    safeSetText("ranking-progress-text", `⚠️ ${data.message || "Lỗi xếp hạng"}`);
  });

  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED && rankingEventSource === source) {
      rankingEventSource = null;
      hideRankingProgress();
      safeSetDisplay("ranking-progress", "flex");
      safeSetText("ranking-progress-text", "⚠️ Mất kết nối với máy chủ. Tải lại trang để xem tiếp.");
    }
  };
}


// ================= Price alerts =================
// The server checks live prices of every open buy advice (one price-board call every few minutes
// during trading hours). The page only reads the saved result, so it costs no data quota.
const ALERT_SEEN_KEY = "vnsa_alerts_seen";
let alertSeen = new Set();
let alertFirstLoad = true;

function alertEsc(t) {
  return String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function alertMoney(v) {
  return v ? `${Number(v).toLocaleString('vi-VN')}đ` : "--";
}

function initAlerts() {
  try { alertSeen = new Set(JSON.parse(localStorage.getItem(ALERT_SEEN_KEY) || "[]")); } catch (e) { alertSeen = new Set(); }
  const panel = document.getElementById("alert-panel");
  document.getElementById("alert-bell").addEventListener("click", () => {
    panel.style.display = panel.style.display === "none" ? "block" : "none";
    if (panel.style.display === "block") markAlertsRead();
  });
  document.getElementById("alert-close").addEventListener("click", () => { panel.style.display = "none"; });
  document.getElementById("alert-notify-toggle").addEventListener("change", async (e) => {
    const want = e.target.checked;
    try { localStorage.setItem(NOTIFY_PREF_KEY, want ? "on" : "off"); } catch (err) {}  // kept, so it turns on after a reload
    if (want && ("Notification" in window) && Notification.permission === "default") {
      try { await Notification.requestPermission(); } catch (err) {}   // the browser's Allow / Block question
    }
    if (want && windowsNotifyOn()) showToast("✅ Đã bật thông báo ra Windows");
    else if (want) showNotifyGuide(Notification.permission === "denied" ? "blocked" : "dismissed");
    else hideNotifyGuide();
    updateNotifyButton();
  });
  document.getElementById("notify-guide-close").addEventListener("click", hideNotifyGuide);
  document.getElementById("notify-guide-reload").addEventListener("click", () => location.reload());
  document.getElementById("alert-notify").addEventListener("click", (e) => {
    if (e.target.closest("[data-notify-help]")) showNotifyGuide("blocked");
  });
  updateNotifyButton();
  loadAlerts();
  setInterval(loadAlerts, 60000);
}

// Windows notifications are the user's choice (toggle, remembered in this browser). Off: alerts only show inside the page.
const NOTIFY_PREF_KEY = "vnsa_notify_windows";

function notifyPref() {
  try { return localStorage.getItem(NOTIFY_PREF_KEY) || "off"; } catch (e) { return "off"; }
}

function windowsNotifyOn() {
  return notifyPref() === "on" && ("Notification" in window) && Notification.permission === "granted";
}

// On-screen steps for unblocking, with an arrow to the address bar: once a browser has stored "Block",
// a website is not allowed to show the Allow / Block question again; only the user can change it there.
function showNotifyGuide(kind) {
  const host = location.host;
  const steps = `<ol>
      <li>Bấm vào biểu tượng <b>ⓘ</b> hoặc <b>🔒</b> nằm ngay bên trái chữ <b>${alertEsc(host)}</b> trên thanh địa chỉ (góc trên bên trái, mũi tên chỉ lên).</li>
      <li>Bấm <b>Đặt lại quyền</b> (Reset permissions) ở cuối khung vừa mở. Hoặc ở dòng <b>Thông báo</b> (Notifications) chọn <b>Cho phép</b> (Allow).</li>
      <li>Bấm nút <b>Tải lại trang</b> bên dưới, rồi bật lại công tắc <b>Thông báo ra Windows</b>. Trình duyệt sẽ hiện khung hỏi, bấm <b>Cho phép</b> (Allow) là xong.</li>
    </ol>
    <p style="color: var(--text-muted); font-size: 13px;">Vẫn không thấy khung hỏi? Mở cài đặt trình duyệt, tìm "Thông báo" (Notifications): bật <b>Hỏi trước khi gửi</b> (Ask before sending) và tắt <b>Yêu cầu thông báo yên lặng</b> (Quiet notification requests).</p>`;
  document.getElementById("notify-guide-body").innerHTML = kind === "dismissed"
    ? `<p>Trình duyệt chưa hiện câu hỏi, hoặc câu hỏi đã bị đóng. Nhìn lên thanh địa chỉ: nếu bên phải có biểu tượng <b>🔔</b> (có thể bị gạch chéo), bấm vào đó và chọn <b>Cho phép</b>.</p><p>Nếu không thấy, làm theo 3 bước:</p>${steps}`
    : `<p>Trình duyệt này đã ghi nhớ lựa chọn <b>Chặn</b> thông báo cho trang này, nên trang không thể tự hỏi lại. Bạn chỉ cần làm 3 bước:</p>${steps}`;
  document.getElementById("notify-guide").style.display = "block";
}

function hideNotifyGuide() {
  document.getElementById("notify-guide").style.display = "none";
}

function updateNotifyButton() {
  const toggle = document.getElementById("alert-notify-toggle");
  const el = document.getElementById("alert-notify");
  if (!toggle || !el) return;
  const perm = ("Notification" in window) ? Notification.permission : "none";
  const on = windowsNotifyOn();
  toggle.checked = on;
  toggle.disabled = perm === "none";
  el.innerHTML = on
    ? "Bật: khi có cảnh báo, Windows hiện thông báo ở góc màn hình, kể cả khi bạn đang mở trang khác (trình duyệt vẫn phải mở trang này ở một tab)."
    : perm === "none"
      ? "Trình duyệt này không hỗ trợ thông báo ra Windows. Cảnh báo vẫn hiện trong trang."
      : perm === "denied" && notifyPref() === "on"
        ? `⚠️ Bạn đã bật công tắc nhưng trình duyệt đang chặn thông báo của trang này. <button class="alert-btn" data-notify-help>Chỉ cho tôi cách bật</button>`
        : "Tắt: cảnh báo chỉ hiện trong trang này: khung nhỏ phía dưới, và số đỏ (1), (2)... trước tên tab cho tới khi bạn bấm 🔔. Bật công tắc nếu muốn Windows báo cả khi bạn đang làm việc khác.";
  el.className = `alert-notify-note ${on ? "granted" : perm === "denied" && notifyPref() === "on" ? "denied" : ""}`;
}

function alertKey(ev) {
  return `${ev.ticker}|${ev.side || "buy"}|${ev.kind}|${ev.side === "sell" ? ev.sell : ev.buy}|${ev.time}`;
}

// Unread alerts: a count on the bell, "(N)" before the tab name and a red dot on the tab icon, like social sites.
// They stay until the bell is opened. (A web page cannot make the taskbar button glow; only the browser can.)
let baseTitle = document.title;
let alertUnread = 0;
let baseIconLinks = null;

async function syncAppVersion() {
  try {
    const res = await fetch("api/health", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    const ver = data && typeof data.version === "string" ? data.version.trim() : "";
    if (!/^V\d+$/i.test(ver)) return;
    const badge = document.getElementById("app-version-badge") || document.querySelector(".brand-badge");
    if (badge) {
      badge.textContent = ver;
      badge.title = `Phiên bản hệ thống hiện tại: ${ver}`;
    }
    baseTitle = /•\s*V\d+/i.test(baseTitle)
      ? baseTitle.replace(/•\s*V\d+/i, `• ${ver}`)
      : `${baseTitle} • ${ver}`;
    document.title = alertUnread ? `(${alertUnread}) ${baseTitle}` : baseTitle;
  } catch (_) {}
}

function setAlertBadge(n) {
  alertUnread = n;
  const count = document.getElementById("alert-count");
  count.textContent = String(n);
  count.style.display = n ? "inline" : "none";
  document.getElementById("alert-bell").classList.toggle("has-alert", n > 0);
  document.title = n ? `(${n}) ${baseTitle}` : baseTitle;
  setIconBadge(n);
}

function setIconBadge(n) {
  const head = document.head;
  if (!baseIconLinks) baseIconLinks = [...head.querySelectorAll('link[rel~="icon"]')];
  head.querySelectorAll("link[data-badge]").forEach(l => l.remove());
  if (!n) {
    baseIconLinks.forEach(l => { if (!l.isConnected) head.appendChild(l); });
    return;
  }
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0, 64, 64);
    g.fillStyle = "#ef4444";
    g.beginPath();
    g.arc(44, 20, 20, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#ffffff";
    g.font = "bold 28px sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(n > 9 ? "9+" : String(n), 44, 21);
    baseIconLinks.forEach(l => l.remove());
    const link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/png";
    link.dataset.badge = "1";
    try { link.href = c.toDataURL("image/png"); } catch (e) { return; }
    head.appendChild(link);
  };
  img.src = "static/favicon.png?v=2";
}

function markAlertsRead() {
  setAlertBadge(0);
}

async function loadAlerts() {
  try {
    const res = await fetch("/api/alerts");
    if (!res.ok) return;
    const st = await res.json();
    renderAlerts(st);
    const fresh = (st.events || []).filter(ev => !alertSeen.has(alertKey(ev)));
    if (fresh.length) {
      fresh.forEach(ev => alertSeen.add(alertKey(ev)));
      try { localStorage.setItem(ALERT_SEEN_KEY, JSON.stringify([...alertSeen].slice(-300))); } catch (e) {}
      setAlertBadge(alertUnread + fresh.length);
      notifyAlerts(fresh, alertFirstLoad);
    }
    alertFirstLoad = false;
  } catch (e) {
    console.error("Error loading alerts:", e);
  }
}

// Alerts that came while the page was closed pop up when it opens (each alert pops up once per browser).
function notifyAlerts(events, missed) {
  const last = events[events.length - 1];
  showToast(missed && events.length > 1
    ? `🔔 Có ${events.length} cảnh báo giá trong lúc bạn vắng, mới nhất lúc ${last.time}: ${last.message_vi}`
    : `🔔 ${missed ? `Lúc ${last.time}: ` : ""}${last.message_vi}`);
  if (windowsNotifyOn()) {
    events.forEach(ev => {
      const what = ev.side === "sell" ? (ev.kind === "hit" ? "đã chạm giá bán" : "sắp tới giá bán")
                                      : (ev.kind === "hit" ? "đã chạm giá mua" : "sắp tới giá mua");
      try { new Notification(`🔔 ${ev.ticker}: ${what}`, { body: ev.message_vi, tag: alertKey(ev) }); } catch (e) {}
    });
  }
}

function renderAlerts(st) {
  const sub = document.getElementById("alert-sub");
  const watch = st.watch || [];
  const buys = watch.filter(w => (w.side || "buy") === "buy");
  const sells = watch.filter(w => w.side === "sell");
  const when = st.checked_at ? `Kiểm tra lần cuối ${alertEsc(st.checked_at.slice(11))}` : "Chưa kiểm tra hôm nay";
  const hours = st.market_open ? `đang trong giờ giao dịch, tự kiểm tra mỗi ${st.poll_minutes} phút` : "ngoài giờ giao dịch, tạm dừng kiểm tra";
  const cutCount = sells.filter(w => w.kind === "cut_loss" || w.kind === "trim_sell").length;
  const sellSummary = cutCount > 0
    ? `${sells.length} mốc bán mã đang giữ (gồm ${cutCount} mốc cắt lỗ / hạ tỷ trọng)`
    : `${sells.length} mã đang giữ chờ bán`;
  sub.innerHTML = `Theo dõi ${buys.length} mã có lệnh mua chờ và ${sellSummary}. ${when}, ${hours}.`
    + (st.error ? ` <br>⚠️ Lần kiểm tra gần nhất chưa lấy được giá.` : "");

  const events = (st.events || []).slice().reverse();
  document.getElementById("alert-events").innerHTML = events.length
    ? events.map(ev => `<div class="alert-event ${ev.kind === "hit" ? "hit" : ""}"><span class="t">${alertEsc(ev.time)}</span>${alertEsc(ev.message_vi)}</div>`).join("")
    : `<div class="alert-help">Hôm nay chưa có mã nào tới gần giá mua hoặc giá bán.</div>`;

  const gap = w => w.gap_pct == null ? "--" : (w.gap_pct > 0 ? "+" : "") + Number(w.gap_pct).toFixed(1) + "%";
  let html = "";
  if (buys.length) {
    const label = { hit: "Đã chạm giá mua", near: `Còn dưới ${st.near_pct}%`, far: "Còn xa" };
    const rows = buys.map(w => `<tr>
        <td><b>${alertEsc(w.ticker)}</b>${w.order_no ? ` <span class="alert-order">lệnh ${alertEsc(w.order_no)}</span>` : ""}</td>
        <td class="num">${alertMoney(w.price)}</td>
        <td class="num">${alertMoney(w.buy)}</td>
        <td class="num">${gap(w)}</td>
        <td class="alert-status ${alertEsc(w.status || "far")}">${alertEsc(label[w.status] || "--")}</td>
        <td class="num">${alertEsc(w.sessions_left)}</td>
      </tr>`).join("");
    html += `<div class="alert-section">Lệnh mua chờ</div><table class="alert-table">
        <thead><tr><th>Mã</th><th style="text-align:right">Giá</th><th style="text-align:right">Giá mua</th><th style="text-align:right">Còn cách</th><th>Trạng thái</th><th style="text-align:right">Phiên còn</th></tr></thead>
        <tbody>${rows}</tbody></table>`;
  }
  if (sells.length) {
    const label = { hit: "Đã chạm giá bán", near: `Còn dưới ${st.near_pct}%`, far: "Còn xa" };
    const rows = sells.map(w => {
      const kind = String(w.kind || "").toLowerCase();
      const targetPx = w.target != null ? w.target : w.sell;
      let stCls = `alert-status ${alertEsc(w.status || "far")}`;
      let stTxt = w.label_vi || label[w.status] || "--";
      if (kind === "cut_loss" || kind === "trim_sell") {
        stCls = w.status === "far" ? "alert-status kind-cut cut-far" : "alert-status kind-cut";
        stTxt = w.label_vi || (kind === "trim_sell" ? "Bán hạ tỷ trọng" : "Cắt lỗ / Hạ tỷ trọng");
      } else if (kind === "recovery") {
        stCls = `alert-status kind-recovery ${alertEsc(w.status || "far")}`;
        stTxt = w.label_vi || (w.status === "hit" ? "Bán hồi (đã chạm mốc)" : w.status === "near" ? "Bán hồi (sắp chạm mốc)" : "Bán hồi");
      }
      const trancheHtml = w.tranche_label_vi ? ` <span class="alert-tranche">${alertEsc(w.tranche_label_vi)}</span>` : "";
      return `<tr>
        <td><b>${alertEsc(w.ticker)}</b>${trancheHtml}</td>
        <td class="num">${alertMoney(w.price)}</td>
        <td class="num">${alertMoney(w.avg)}</td>
        <td class="num">${alertMoney(targetPx)}</td>
        <td class="num">${gap(w)}</td>
        <td class="${stCls}">${alertEsc(stTxt)}</td>
      </tr>`;
    }).join("");
    const sellHeading = cutCount > 0 ? "Mã đang giữ (cắt lỗ / bán hồi / chốt lời)" : "Mã đang giữ, chờ bán";
    html += `<div class="alert-section">${sellHeading}</div><table class="alert-table">
        <thead><tr><th>Mã</th><th style="text-align:right">Giá</th><th style="text-align:right">Giá vốn</th><th style="text-align:right">Giá mục tiêu</th><th style="text-align:right">Còn cách</th><th>Trạng thái</th></tr></thead>
        <tbody>${rows}</tbody></table>`;
  }
  document.getElementById("alert-watch").innerHTML = html ||
    `<div class="alert-help">Chưa có mã nào để theo dõi. Khi bạn phân tích một mã hoặc chạy "Gợi Ý Mã Nên Mua", các mã được khuyên đặt lệnh mua sẽ tự vào đây. Mã bạn đang giữ (bấm 💼 trong Bấm Nhanh) sẽ vào đây sau khi được phân tích lại.</div>`;
}

// ================= BETA News Scanner View ("Quét Tin Tức (BETA)") =================
let newsBucket = "all";
let newsCategory = "all";
let newsDate = "all";
let newsSort = "score";
let newsQuery = "";
let newsPollTimer = null;
let newsSearchDebounce = null;

function initNewsView() {
  const btn = document.getElementById("btn-run-news-scan");
  if (!btn) return;
  btn.addEventListener("click", triggerNewsScan);

  const dateSel = document.getElementById("news-date-selector");
  if (dateSel) {
    dateSel.addEventListener("change", (e) => {
      newsDate = e.target.value || "all";
      loadNews();
    });
  }

  const sortSel = document.getElementById("news-sort-select");
  if (sortSel) {
    sortSel.addEventListener("change", (e) => {
      newsSort = e.target.value || "score";
      loadNews();
    });
  }

  const catPills = document.getElementById("news-cat-pills");
  if (catPills) {
    catPills.addEventListener("click", (e) => {
      const p = e.target.closest(".news-cat-pill");
      if (!p) return;
      newsCategory = p.getAttribute("data-category") || "all";
      catPills.querySelectorAll(".news-cat-pill").forEach(el => el.classList.toggle("active", el === p));
      // Reset to default bucket when switching focus category so user immediately sees matches
      newsBucket = "all";
      const bp = document.getElementById("news-bucket-pills");
      if (bp) bp.querySelectorAll(".news-pill").forEach(el => el.classList.toggle("active", el.getAttribute("data-bucket") === "all"));
      loadNews();
    });
  }

  const pills = document.getElementById("news-bucket-pills");
  if (pills) {
    pills.addEventListener("click", (e) => {
      const p = e.target.closest(".news-pill");
      if (!p) return;
      newsBucket = p.getAttribute("data-bucket") || "all";
      pills.querySelectorAll(".news-pill").forEach(el => el.classList.toggle("active", el === p));
      loadNews();
    });
  }

  const searchEl = document.getElementById("news-search-input");
  if (searchEl) {
    searchEl.addEventListener("input", () => {
      clearTimeout(newsSearchDebounce);
      newsSearchDebounce = setTimeout(() => {
        newsQuery = searchEl.value.trim();
        loadNews();
      }, 220);
    });
  }
}

async function loadNews() {
  try {
    const qs = new URLSearchParams({
      date: newsDate,
      bucket: newsBucket,
      category: newsCategory,
      q: newsQuery,
      sort: newsSort,
      limit: "200",
    });
    const res = await fetch(`/api/news?${qs.toString()}`);
    if (!res.ok) {
      safeSetText("news-status-line", `⚠️ Không tải được API tin tức (HTTP ${res.status}). Hãy tải lại trang hoặc khởi động lại máy chủ.`);
      return;
    }
    const data = await res.json();
    renderNews(data);
    if (data.scanning) {
      startNewsScanPolling();
    } else {
      stopNewsScanPolling();
    }
  } catch (err) {
    console.error("Error loading news:", err);
  }
}

async function triggerNewsScan() {
  const btn = document.getElementById("btn-run-news-scan");
  if (btn) btn.disabled = true;
  safeSetDisplay("news-progress-card", "block");
  safeSetText("news-progress-text", "⏳ Đang quét RSS và chỉ xử lý các tin mới chưa có trong chỉ mục...");
  try {
    const res = await fetch("/api/news/scan", { method: "POST" });
    if (!res.ok) {
      showToast(`⚠️ Không thể bắt đầu quét tin (HTTP ${res.status})`);
      if (btn) btn.disabled = false;
      safeSetDisplay("news-progress-card", "none");
      return;
    }
    const data = await res.json();
    showToast(data.already_running ? "⏳ Đang có lượt quét tin chạy sẵn..." : "🔍 Bắt đầu quét tin mới (chỉ xử lý tin chưa quét)...");
    startNewsScanPolling();
  } catch (err) {
    showToast("⚠️ Lỗi kết nối khi quét tin");
    if (btn) btn.disabled = false;
    safeSetDisplay("news-progress-card", "none");
  }
}

function startNewsScanPolling() {
  if (newsPollTimer) return;
  const btn = document.getElementById("btn-run-news-scan");
  if (btn) btn.disabled = true;
  safeSetDisplay("news-progress-card", "block");
  newsPollTimer = setInterval(async () => {
    try {
      const res = await fetch("/api/news/status");
      if (!res.ok) return;
      const st = await res.json();
      if (st.message) safeSetText("news-progress-text", st.scanning ? `⏳ ${st.message}` : `✅ ${st.message}`);
      if (!st.scanning) {
        stopNewsScanPolling();
        await loadNews();
        if (st.message) showToast(`✅ ${st.message}`);
      }
    } catch (err) { /* retry next tick */ }
  }, 1500);
}

function stopNewsScanPolling() {
  if (newsPollTimer) {
    clearInterval(newsPollTimer);
    newsPollTimer = null;
  }
  const btn = document.getElementById("btn-run-news-scan");
  if (btn) btn.disabled = false;
  safeSetDisplay("news-progress-card", "none");
}

function renderNews(data) {
  const st = data.stats || {};
  const cc = st.category_counts || {};
  const activeCat = st.category || newsCategory || "all";
  safeSetText("news-cat-all", String(cc.all_actionable ?? cc.all ?? st.filtered_total ?? 0));
  safeSetText("news-cat-bull", String(cc.bullish || 0));
  safeSetText("news-cat-bear", String(cc.bearish || 0));
  safeSetText("news-cat-high", String(cc.high_impact || 0));
  safeSetText("news-all-label", activeCat === "all" ? "Tất cả" : "Tất cả khớp nhóm");
  safeSetText("news-cnt-all", String(st.filtered_total || 0));
  safeSetText("news-cnt-imm", String(st.immediate || 0));
  safeSetText("news-cnt-std", String(st.standard || 0));
  safeSetText("news-cnt-safe", String(st.safety_net || 0));

  // Sync date selector options without resetting user's choice
  const dateSel = document.getElementById("news-date-selector");
  if (dateSel) {
    const dates = st.dates || [];
    const wanted = ["all", ...dates];
    const current = Array.from(dateSel.options).map(o => o.value);
    if (wanted.join(",") !== current.join(",")) {
      dateSel.innerHTML = `<option value="all">Tất cả ngày đã lưu</option>` +
        dates.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join("");
      dateSel.value = wanted.includes(newsDate) ? newsDate : "all";
    }
  }

  // Last-run & index status line
  const lr = st.last_run;
  if (lr) {
    const when = (lr.finished_at || "").replace("T", " ").slice(0, 19);
    safeSetText(
      "news-status-line",
      `Chỉ mục hiện có ${st.total_kept_index} tin (đã ghi nhớ ${st.total_seen_index} bản ghi gốc). ` +
      `Lần quét cuối (${when}): lấy ${lr.fetched_count} tin, bỏ qua ${lr.already_indexed} tin đã quét, ` +
      `thêm ${lr.added_kept} tin mới trong ${Number(lr.elapsed_s || 0).toFixed(1)}s.`
    );
  } else {
    safeSetText("news-status-line", "Chỉ mục đang trống — bấm \"Quét Tin Mới Ngay\" để quét lần đầu.");
  }

  const tbody = document.getElementById("news-table-body");
  if (!tbody) return;
  const items = data.items || [];
  if (!items.length) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color: var(--text-secondary); padding: 28px;">${
      st.total_kept_index ? "Không có tin nào khớp bộ lọc hiện tại." : "Chưa có dữ liệu. Bấm \"Quét Tin Mới Ngay\" để bắt đầu xây dựng chỉ mục."
    }</td></tr>`;
    return;
  }

  const bucketMeta = {
    immediate: ["news-score-hi", "🔥 Ưu tiên cao"],
    standard: ["news-score-std", "📌 Theo dõi"],
    safety_net: ["news-score-safe", "🛡️ Lưới an toàn"],
  };
  const dirMeta = {
    bullish: ["news-dir-bull", "📈 Tăng giá"],
    bearish: ["news-dir-bear", "📉 Giảm giá"],
    mixed: ["news-dir-mix", "⚖️ Hai chiều"],
  };
  const topicMeta = {
    earnings: "💰 KQKD & Cổ tức",
    deals: "🤝 M&A & Hợp đồng",
    macro: "🌐 Vĩ mô & Chính sách",
    flow: "🐋 Dòng tiền lớn",
    risk: "⚠️ Pháp lý & Rủi ro",
  };

  tbody.innerHTML = items.map(it => {
    const showBucket = it.active_bucket || it.bucket;
    const showScore = it.active_score !== undefined ? Number(it.active_score) : Number(it.stage2_score || 0);
    const [cls, label] = bucketMeta[showBucket] || bucketMeta.standard;
    const scorePct = `${Math.round(showScore * 100)}%`;
    const tipParts = [
      `Tổng hợp: ${Math.round(Number(it.stage2_score || 0) * 100)}%`,
      `Tăng giá: ${Math.round(Number(it.score_bullish || 0) * 100)}%`,
      `Giảm giá: ${Math.round(Number(it.score_bearish || 0) * 100)}%`,
      `Tin mạnh: ${Math.round(Number(it.score_high_impact || 0) * 100)}%`,
    ];
    const dirInfo = dirMeta[it.direction];
    const dirBadge = dirInfo ? `<span class="news-dir-badge ${dirInfo[0]}">${dirInfo[1]}</span>` : "";
    const topLabel = topicMeta[it.topic];
    const topBadge = topLabel ? `<span class="news-topic-badge">${topLabel}</span>` : "";
    const dupBadge = (Number(it.cluster_size) || 1) > 1
      ? `<span class="news-dup-badge" title="Gộp từ ${Number(it.cluster_size)} tin trùng nội dung">x${Number(it.cluster_size)}</span>`
      : "";
    const safeUrl = /^https?:\/\//i.test(it.url || "") ? it.url : "#";
    const titleHtml = safeUrl !== "#"
      ? `<a class="news-title-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(it.title)}</a>`
      : `<span class="news-title-link">${escapeHtml(it.title)}</span>`;
    const sumText = (it.summary || "").slice(0, 200);
    const when = (it.scanned_at || "").replace("T", " ").slice(5, 16);
    const badgesRow = (dirBadge || topBadge) ? `<div class="news-meta-badges">${dirBadge}${topBadge}</div>` : "";
    return `<tr>
      <td><span class="news-score-pill ${cls}" title="${escapeHtml(tipParts.join(' • '))}">${scorePct}</span></td>
      <td><span class="news-bucket-tag ${cls}">${label}</span></td>
      <td>
        ${titleHtml}${dupBadge}
        ${badgesRow}
        ${sumText ? `<div class="news-summary-line">${escapeHtml(sumText)}</div>` : ""}
      </td>
      <td class="news-time-cell">${escapeHtml(when)}</td>
    </tr>`;
  }).join("");
}

/* ================= Interactive Click / 5s-Hover Help Popover ================= */
(function initHelpPopovers() {
  const HOVER_DELAY_MS = 5000;
  let pop = null;
  let activeEl = null;
  let hoverTimer = null;
  let openMode = null;

  const fmtVnd = v => (Number(v) > 0 ? `${Number(v).toLocaleString("vi-VN")}đ` : "--");

  function buildHelpContent(key) {
    const ctx = window._lastHelpCtx || {};
    const adv = ctx.adv || {};
    const fc = ctx.fc || {};
    const dr = fc.direction || {};
    const sz = fc.stopping_zones || {};
    const rx = fc.recovery_exit || null;
    const ords = Array.isArray(adv.orders) ? adv.orders : [];
    const sells = Array.isArray(adv.sells) ? adv.sells : [];
    const holdDays = Number(adv.expected_holding_days) || 20;
    const stopLoss = Number(adv.stop_loss_price) || 0;

    switch (key) {
      case "card-score": {
        const scoreLbl = adv.score_label_vi ? `<b>${escapeHtml(adv.score_label_vi)}</b>` : `<b>${adv.action_conviction_score ?? 85}%</b>`;
        return {
          title: "🎯 Điểm Mô Hình (Xếp hạng Mua Gom Giảm Sâu)",
          body: `<p>Hiện tại: ${scoreLbl}.</p>
            <p>Đây là điểm xếp hạng từ tab <b>🏆 Gợi Ý Mã Nên Mua</b>, đo <b>cơ hội bật hồi khi bạn đặt lệnh mua LO chờ ở vùng giá sâu</b> (thấp hơn giá hiện tại) và giúp so sánh mức ưu tiên giữa các mã.</p>
            <p><b>Vì sao mã vừa tăng mạnh có thể xếp hạng thấp?</b> Danh sách này ưu tiên các mã đã điều chỉnh đủ sâu để kê lệnh chờ mua giá tốt; cổ phiếu vừa tăng bật mạnh thường xếp hạng thấp hơn ở bảng mua gom để tránh mua đuổi hoặc bắt phải nhịp gãy.</p>
            <div class="help-tip"><b>Lưu ý:</b> Điểm mô hình cao <b>không phải là gợi ý mua đuổi giá hiện tại hay khẳng định cổ phiếu an toàn tuyệt đối</b> — bạn luôn cần xem kèm hành động khuyến nghị, tình trạng sổ lệnh (kẹt sàn hay bình thường), sức khỏe tài chính và các xác suất rủi ro bên dưới.</div>`
        };
      }
      case "kpi-buy": {
        const bMin = Number(adv.buy_zone_min) || 0;
        const bMax = Number(adv.buy_zone_max) || 0;
        if (adv.has_position && !ords.length && bMin <= 0) {
          const actU = String(adv.action || "").toUpperCase();
          const isCut = actU.includes("CẮT LỖ") || actU.includes("BÁN HẠ TỶ TRỌNG") || (rx && rx.active && rx.mode === "CUT_NOW");
          return {
            title: "🎯 Vùng Mua (Không mua thêm)",
            body: isCut
              ? `<p>Mã này đang ở diện <b>Cắt lỗ / hạ tỷ trọng</b> và xác suất hồi ngắn hạn yếu — không nên mua bình quân giá xuống.</p>
                 <div class="help-tip"><b>Nguyên tắc:</b> Chỉ cân nhắc mua thêm hạ giá vốn với các mã còn khả năng hồi và nằm trong <b>Top 10 tab Gợi Ý Mã Nên Mua</b>.</div>`
              : `<p>Hệ thống hiện không gợi ý mua thêm vì mã này <b>không nằm trong Top 10 tab Gợi Ý Mã Nên Mua</b> hoặc giá hiện tại chưa thấp hơn giá vốn của bạn.</p>
                 <div class="help-tip"><b>Nguyên tắc:</b> Ưu tiên tập trung vốn vào các mã mạnh nhất trong Top 10 thay vì mua thêm dàn trải.</div>`
          };
        }
        const list = ords.length > 1
          ? `<ul>${ords.map(o => `<li><b>Lệnh ${Number(o.n)}: ${fmtVnd(o.buy)}</b> — chờ giá điều chỉnh về vùng này để mua từng phần.</li>`).join("")}</ul>`
          : `<p>Giá gợi ý hiện tại: <b>${fmtVnd(bMin || bMax)}</b>.</p>`;
        if (adv.has_position && adv.buy_more_eligible) {
          const stopTxt = Number(adv.stop_loss_price) > 0
            ? `<p>Chỉ đặt lệnh mua thêm ở trên mốc cắt lỗ <b>${fmtVnd(adv.stop_loss_price)}</b>; nếu giá đóng cửa thủng mốc này thì hủy lệnh mua và tuân thủ cắt lỗ.</p>`
            : "";
          return {
            title: "🎯 Vùng Mua Thêm (Hạ giá vốn — Top Gợi Ý)",
            body: `<p>Mã này nằm trong <b>Top ${Number(adv.list_rank || 10)} tab Gợi Ý Mã Nên Mua</b> và còn khả năng hồi phục, trong khi giá hiện tại đang thấp hơn giá vốn của bạn.</p>
              ${list}${stopTxt}
              <div class="help-tip"><b>Cách làm:</b> Nếu muốn hạ giá vốn, chỉ đặt lệnh <b>LO chờ ở mức giá sâu gợi ý</b> (không mua đuổi giá xanh) và giữ tổng tỷ trọng mã này trong giới hạn an toàn.</div>`
          };
        }
        const supP = dr && dr.p_sup_hold_5d != null ? Number(dr.p_sup_hold_5d) : null;
        const supSh = fc && fc.sup_hold_shift_near != null ? Number(fc.sup_hold_shift_near) : 0;
        let supNote = "";
        if (supP != null && Math.abs(supSh) >= 0.02) {
          supNote = supSh < 0
            ? `<p>Xác suất <b>giữ vùng hỗ trợ 5 phiên đang cao (${Math.round(supP)}%)</b>, nên hệ thống tự động nâng nhẹ <b>Lệnh 1</b> lên gần hơn để bạn dễ khớp khi giá chỉnh nông, còn <b>Lệnh 2</b> vẫn giữ sâu làm lưới an toàn.</p>`
            : `<p>Xác suất <b>giữ vùng hỗ trợ 5 phiên đang yếu (${Math.round(supP)}%)</b>, nên hệ thống tự động hạ <b>Lệnh 1</b> xuống sâu hơn để bạn tránh mua sớm khi giá còn rơi.</p>`;
        }
        return {
          title: "🎯 Vùng Mua (Giá chờ mua)",
          body: `<p>Đây là mức giá <b>rẻ hơn giá hiện tại</b> để bạn đặt lệnh chờ mua theo nhịp thị trường chung, tránh mua đuổi khi giá đang tăng nóng.</p>
            ${list}${supNote}
            <div class="help-tip"><b>Cách làm:</b> Chia tiền thành 2 lệnh chờ mua (Lệnh 1 gần hơn, Lệnh 2 sâu hơn). Nếu giá chỉ chạm Lệnh 1 thì khớp Lệnh 1; nếu giảm thêm mới khớp tiếp Lệnh 2 để có giá vốn tốt hơn.</div>`
        };
      }
      case "kpi-sell": {
        if (rx && rx.active && rx.mode === "CUT_NOW") {
          return {
            title: "🚀 Mục Tiêu Bán (Đang ở chế độ cắt lỗ)",
            body: `<p>Mã này đang lỗ sâu và xác suất hồi ngắn hạn yếu, nên hệ thống ưu tiên bán hạ tỷ trọng quanh <b>${fmtVnd(rx.current_price)}</b> để bảo toàn vốn.</p>
              ${rx.expected_peak_20d_price > rx.current_price ? `<p>Nếu có nhịp nảy trong 20 phiên tới, vùng tham khảo là <b>${fmtVnd(rx.expected_peak_20d_price)}</b>.</p>` : ""}
              <div class="help-tip"><b>Cách làm:</b> Bán dần vào các phiên xanh có lực mua, tránh để một khoản lỗ vừa biến thành lỗ nặng.</div>`
          };
        }
        if (rx && rx.active && (rx.mode === "SCALE_OUT_2T" || rx.mode === "WAIT_BOUNCE_2T") && rx.target2_price > rx.target1_price) {
          return {
            title: "🚀 Mục Tiêu Bán (Chia 2 mốc bán hồi)",
            body: `<p>Thay vì chờ giá về tận giá vốn cũ rất xa, bạn chia đôi số cổ phiếu đang giữ để bán khi giá hồi lên:</p>
              <ul>
                <li><b>Mốc 1 (bán 50%): ${fmtVnd(rx.target1_price)}</b> — dễ khớp hơn (~${rx.fill_prob_1_pct}% cơ hội trong 20 phiên).</li>
                <li><b>Mốc 2 (bán 50%): ${fmtVnd(rx.target2_price)}</b> — kỳ vọng cao hơn (~${rx.fill_prob_2_pct}% cơ hội).</li>
              </ul>
              <div class="help-tip"><b>Cách làm:</b> Đặt sẵn 2 lệnh bán giới hạn ở Mốc 1 và Mốc 2 để không bỏ lỡ nhịp hồi ngắn.</div>`
          };
        }
        if (sells.length > 1) {
          const isRec = sells.some(x => x.recovery_mode);
          const listHtml = isRec
            ? sells.map((x, i) => `<li><b>Mốc ${Number(x.n || i + 1)} (50%):</b> đặt bán LO tại <b>${fmtVnd(x.sell)}</b>.</li>`).join("")
            : sells.map((x, i) => `<li><b>Phần ${Number(x.n || i + 1)}</b>${Number(x.buy) > 0 ? ` (mua ${fmtVnd(x.buy)})` : ""}: bán LO tại <b>${fmtVnd(x.sell)}</b>${Number(x.shares) > 0 ? ` (${Number(x.shares).toLocaleString("vi-VN")} cp)` : ""}.</li>`).join("");
          return {
            title: isRec ? "🚀 Mục Tiêu Bán (Chia 2 mốc bán hồi)" : "🚀 Mục Tiêu Bán (Theo từng phần đang giữ)",
            body: `<p>${isRec ? "Cổ phiếu đang giữ được chia thành 2 mốc bán LO để tận dụng nhịp hồi:" : "Mỗi phần cổ phiếu bạn đã mua đi kèm một mức bán LO tương ứng với giá mua của phần đó:"}</p>
              <ul>${listHtml}</ul>
              <div class="help-tip"><b>Cách làm:</b> Khi hàng đã về tài khoản (đủ T+2.5), bạn đặt sẵn lệnh bán giới hạn LO theo từng mốc tương ứng.</div>`
          };
        }
        if (ords.length > 1) {
          const ordSells = ords.map(o => Number(o.sell) || 0).filter(v => v > 0);
          const allSame = ordSells.length === ords.length && ordSells.every(v => v === ordSells[0]);
          const fmtGain = o => {
            const b = Number(o.buy) || 0, s = Number(o.sell) || 0;
            return (b > 0 && s > b) ? ` (+${(((s / b) - 1) * 100).toFixed(1).replace(".", ",")}%)` : "";
          };
          const listHtml = ords.map(o => `<li><b>Lệnh ${Number(o.n)}</b> (mua ${fmtVnd(o.buy)}) → bán ở <b>${fmtVnd(o.sell)}</b>${fmtGain(o)}.</li>`).join("");
          return {
            title: "🚀 Mục Tiêu Bán (Tương ứng từng lệnh mua)",
            body: allSame
              ? `<p>Cả <b>${ords.length} lệnh mua chờ</b> đều có chung một mức mục tiêu chốt lời tại <b>${fmtVnd(ordSells[0])}</b>:</p>
                 <ul>${listHtml}</ul>
                 <div class="help-tip"><b>Cách làm:</b> Khớp lệnh nào thì sau khi hàng về tài khoản (đủ T+2.5), bạn đặt lệnh bán giới hạn LO cho phần đó ở <b>${fmtVnd(ordSells[0])}</b>. Nếu khớp cả 2 lệnh, bạn đặt bán chung ở cùng mức giá này.</div>`
              : `<p>Mỗi giá bán tương ứng trực tiếp với từng lệnh mua chờ cùng số thứ tự:</p>
                 <ul>${listHtml}</ul>
                 <div class="help-tip"><b>Cách làm:</b> Khớp lệnh mua nào thì sau khi hàng về tài khoản (đủ T+2.5), bạn đặt lệnh bán giới hạn LO cho đúng phần cổ phiếu của lệnh đó tại mức giá bán đi kèm.</div>`
          };
        }
        return {
          title: "🚀 Mục Tiêu Bán (Cách chốt lời)",
          body: `<p>Mục tiêu bán gợi ý: <b>${fmtVnd(adv.sell_target_min || adv.sell_target_max)}</b>.</p>
            <div class="help-tip"><b>Cách làm:</b> Khi hàng đã về tài khoản (đủ T+2.5), bạn có thể đặt sẵn lệnh bán giới hạn LO ở vùng giá này.</div>`
        };
      }
      case "kpi-stop":
        return {
          title: "🛡️ Cắt Lỗ / Giới Hạn Thời Gian",
          body: stopLoss > 0
            ? `<p>Nếu giá giảm xuyên xuống dưới <b>${fmtVnd(stopLoss)}</b>, bạn nên bán ra để hạn chế lỗ thêm.</p>
               <div class="help-tip"><b>Vì sao quan trọng:</b> Cắt lỗ sớm khi mới âm nhẹ giúp bạn giữ được vốn để tìm mã khỏe hơn, tránh kẹp hàng lâu.</div>`
            : `<p><b>Bán sau ${holdDays} phiên</b> nghĩa là: nếu đã giữ đủ khoảng <b>${holdDays} ngày giao dịch</b> (~1 tháng, không tính thứ 7 và Chủ nhật) mà giá vẫn không đạt mục tiêu bán, bạn nên chủ động bán ra để không bị chôn vốn.</p>
               <div class="help-tip"><b>Lưu ý:</b> Bạn không cần đợi đúng ngày thứ ${holdDays} nếu giá đã chạm mục tiêu bán sớm hơn.</div>`
        };
      case "kpi-hold":
        return {
          title: "⏱️ Thời Gian Nắm Giữ Dự Kiến",
          body: `<p><b>~${holdDays} phiên</b> là số ngày mở cửa sàn dự kiến để cổ phiếu đi từ vùng mua lên vùng bán (khoảng ${Math.max(1, Math.round(holdDays / 5))} tuần).</p>
            <div class="help-tip"><b>Lưu ý T+2.5:</b> Ở chứng khoán Việt Nam, cổ phiếu mua xong phải chờ đến chiều ngày thứ 3 mới được phép bán.</div>`
        };
      case "fc-floor":
        return {
          title: "📉 Vùng Dừng Giảm 5 Phiên",
          body: `<p>Đây là vùng giá mà <b>60% khả năng</b> đà giảm sẽ chững lại trong 5 phiên tới (${sz.floor_5d_min ? `<b>${fmtVnd(sz.floor_5d_min)} – ${fmtVnd(sz.floor_5d_max)}</b>` : "tính từ dữ liệu lịch sử"}).</p>
            <div class="help-tip"><b>Cách dùng:</b> Dùng để ước lượng điểm hỗ trợ gần. Nếu muốn chờ mua, bạn nên kiên nhẫn gần vùng này thay vì mua vội giá cao.</div>`
        };
      case "fc-ceil":
        return {
          title: "📈 Vùng Gặp Cản 20 Phiên",
          body: `<p>Đây là vùng giá mà <b>60% khả năng</b> đà tăng sẽ gặp lực bán mạnh trong 20 phiên tới (${sz.ceil_20d_min ? `<b>${fmtVnd(sz.ceil_20d_min)} – ${fmtVnd(sz.ceil_20d_max)}</b>` : "tính từ lịch sử"}).</p>
            <div class="help-tip"><b>Cách dùng:</b> Gần vùng này thường khó tăng tiếp — rất hợp để cân nhắc chốt lời dần.</div>`
        };
      case "fc-reach-close-split": {
        const nr = fc && (fc._activeReach || fc.next_day_reach);
        const is30m = nr && nr.session_mode === "intraday_30m";
        const isIntra = nr && nr.session_mode === "intraday";
        const dn = nr && nr.close_down_pct != null ? Number(nr.close_down_pct).toFixed(1) : "--";
        const fl = nr && nr.close_flat_pct != null ? Number(nr.close_flat_pct).toFixed(1) : "--";
        const up = nr && nr.close_up_pct != null ? Number(nr.close_up_pct).toFixed(1) : "--";
        const refTxt = nr ? fmtVnd(nr.ref_price) : "giá tham chiếu";
        if (is30m) {
          const hMin = nr.horizon_minutes || 30;
          const curTxt = nr.current_price ? fmtVnd(nr.current_price) : "giá hiện tại";
          return {
            title: `⚡ Dự Báo Hướng Giá Sau ${hMin} Phút (So Với ${curTxt})`,
            body: `<p>Tỷ lệ này so sánh <b>giá khớp sau ${hMin} phút giao dịch nữa</b> với <b>giá đang khớp ngay lúc này (${curTxt})</b>, chia làm 3 kịch bản cộng đủ 100%:</p>
              <ul>
                <li><b style="color:#f87171">Thấp hơn giá hiện tại: ~${dn}%</b></li>
                <li><b style="color:#facc15">Đi ngang đúng mức hiện tại: ~${fl}%</b></li>
                <li><b style="color:#4ade80">Cao hơn giá hiện tại: ~${up}%</b></li>
              </ul>
              <div class="help-tip"><b>Lưu ý thực tế:</b> Trong khung ngắn 30 phút, cổ phiếu Việt Nam có khoảng <b>25%–35% thời gian đứng yên tại đúng bước giá hiện tại</b>. Khi bạn thấy bên Tăng hoặc bên Giảm vượt trội hẳn kèm xác suất khớp LO cao, đó là tín hiệu hành động ngay trong phiên rõ ràng hơn.</div>`
          };
        }
        return {
          title: isIntra ? "🎯 Tỷ Lệ Đóng Cửa Hôm Nay: Đỏ • Vàng • Xanh" : "🎯 Tỷ Lệ Đóng Cửa 3 Cửa: Đỏ • Vàng • Xanh",
          body: `<p>Giá đóng cửa ${isIntra ? `<b>cuối phiên hôm nay</b> (so với giá tham chiếu hôm nay ${refTxt})` : "phiên tới"} luôn chia làm <b>3 kịch bản cộng đủ 100%</b> (không phải chỉ có 2 cửa tăng/giảm):</p>
            <ul>
              <li><b style="color:#f87171">Đóng cửa Đỏ (thấp hơn tham chiếu): ~${dn}%</b></li>
              <li><b style="color:#facc15">Đứng giá Vàng (bằng đúng tham chiếu): ~${fl}%</b></li>
              <li><b style="color:#4ade80">Đóng cửa Xanh (cao hơn tham chiếu): ~${up}%</b></li>
            </ul>
            <div class="help-tip">${isIntra
              ? "<b>Cập nhật trực tiếp trong phiên:</b> Tỷ lệ này tính từ giá khớp hiện tại, biên độ đã đi qua, khối lượng giao dịch và thời gian còn lại đến lúc đóng cửa hôm nay."
              : "<b>Vì sao tỷ lệ Tăng 1p dưới 50% không có nghĩa là bên Đỏ áp đảo?</b> Vì cổ phiếu Việt Nam có khoảng <b>10%–15% số phiên đóng cửa đứng giá (màu vàng)</b>, nên khi cổ phiếu cân bằng 50/50 giữa tăng và giảm, cửa Xanh và cửa Đỏ thường mỗi bên chỉ quanh <b>42%–45%</b>."}</div>`
        };
      }
      case "fc-reach-ref": {
        const nr = fc && (fc._activeReach || fc.next_day_reach);
        const is30m = nr && nr.session_mode === "intraday_30m";
        const isIntra = nr && nr.session_mode === "intraday";
        const refPx = nr ? fmtVnd(nr.ref_price) : "giá tham chiếu";
        const curPx = nr && nr.current_price ? fmtVnd(nr.current_price) : "";
        const refTouch = nr && nr.ref_touch_pct != null ? Number(nr.ref_touch_pct).toFixed(1) : "--";
        const gapUp = nr && nr.gap_up_away_pct != null ? Number(nr.gap_up_away_pct).toFixed(1) : "--";
        const gapDn = nr && nr.gap_dn_away_pct != null ? Number(nr.gap_dn_away_pct).toFixed(1) : "--";
        if (is30m) {
          const hMin = nr.horizon_minutes || 30;
          return {
            title: `🟡 Mốc Tham Chiếu Hôm Nay (${refPx}) Trong ${hMin} Phút Tới`,
            body: `<p><b>${refPx}</b> là giá tham chiếu của phiên hôm nay, còn giá khớp hiện tại là <b>${curPx}</b>.</p>
              <p>Con số <b>${refTouch}%</b> là khả năng cổ phiếu chạm lại mức <b>${refPx}</b> ngay trong <b>${hMin} phút giao dịch sắp tới</b>.</p>
              <div class="help-tip">Bạn có thể chuyển sang tab <b>Phiên hôm nay</b> để xem xác suất chạm tính đến hết giờ đóng cửa.</div>`
          };
        }
        if (isIntra) {
          return {
            title: `🟡 Mốc Tham Chiếu Hôm Nay (${refPx})`,
            body: `<p><b>${refPx}</b> là <b>giá tham chiếu của phiên hôm nay</b> (giá đóng cửa phiên trước), còn giá đang khớp hiện tại là <b>${curPx}</b>.</p>
              <p>Con số <b>${refTouch}%</b> trên cột vàng là <b>khả năng từ bây giờ đến lúc kết phiên hôm nay, giá cổ phiếu quay lại chạm đúng mức ${refPx}</b>.</p>
              <div class="help-tip">Nếu giá hiện tại đã đi xa tham chiếu hoặc chỉ còn ít thời gian giao dịch, khả năng quay lại mức vàng sẽ giảm dần theo thời gian thực.</div>`
          };
        }
        return {
          title: `🟡 Vì Sao Cột Vàng (${refPx}) Nhỏ Hơn 100%?`,
          body: `<p><b>${refPx}</b> là <b>giá đóng cửa của phiên hôm nay</b> (giá tham chiếu cho phiên tới), không phải mức giá chắc chắn sẽ khớp lại ngày mai.</p>
            <p>Con số <b>${refTouch}%</b> trên cột vàng là <b>khả năng giá cổ phiếu chạm lại đúng mức ${refPx} trong phiên tới</b>. Phần còn lại xảy ra khi sáng mai mở cửa (phiên ATO), cổ phiếu nhảy hẳn lên trên hoặc rơi hẳn xuống dưới và đi luôn cả ngày không quay lại:</p>
            <ul>
              <li><b style="color:#facc15">Chạm lại tham chiếu (${refPx}): ~${refTouch}%</b> — trong phiên có lúc giao dịch qua đúng mức đóng cửa hôm nay.</li>
              <li><b style="color:#4ade80">Mở gáp vượt hẳn lên trên: ~${gapUp}%</b> — sáng mai mở cửa giá xanh cao hơn ${refPx} và giữ trên mức này suốt phiên.</li>
              <li><b style="color:#f87171">Mở gáp rơi hẳn xuống dưới: ~${gapDn}%</b> — sáng mai mở cửa giá đỏ thấp hơn ${refPx} và nằm dưới mức này suốt phiên.</li>
            </ul>
            <div class="help-tip"><b>Cộng đủ 3 kịch bản:</b> ${refTouch}% + ${gapUp}% + ${gapDn}% = <b>100%</b>. Mã dao động càng mạnh thì sáng hôm sau càng dễ nhảy gáp nên cột vàng thấp hơn (~60%–80%); mã đi êm, ít nhảy gáp thì cột vàng cao hơn (~85%–95%).</div>`
        };
      }
      case "fc-reach": {
        const nr = fc && (fc._activeReach || fc.next_day_reach);
        const is30m = nr && nr.session_mode === "intraday_30m";
        const isIntra = nr && nr.session_mode === "intraday";
        const flrTxt = nr ? `<b>${fmtVnd(nr.floor_price)}</b> (${nr.floor_touch_pct}%)` : "giá sàn";
        const clTxt = nr ? `<b>${fmtVnd(nr.ceiling_price)}</b> (${nr.ceil_touch_pct}%)` : "giá trần";
        const c50Txt = nr ? `<b>${fmtVnd(nr.core50_low)} – ${fmtVnd(nr.core50_high)}</b>` : "vùng trung tâm";
        if (is30m) {
          const hMin = nr.horizon_minutes || 30;
          const curTxt = nr && nr.current_price ? `<b>${fmtVnd(nr.current_price)}</b>` : "giá hiện tại";
          const obTxt = nr && nr.ob3_fused
            ? "đọc trực tiếp chuỗi nến 5 phút gần nhất, nhịp khối lượng, VN-Index và <b>sổ lệnh 3 mức trực tiếp</b>"
            : "đọc trực tiếp chuỗi nến 5 phút gần nhất, nhịp khối lượng, biến động thực tế và VN-Index";
          return {
            title: `⚡ Biểu Đồ Chạm Giá ${hMin} Phút Tới (Hành Động Ngay)`,
            body: `<p>Biểu đồ này được thiết kế riêng cho <b>${hMin} phút giao dịch sắp tới</b> (${escapeHtml(nr.window_label_vi || "")}) và <b>tự động phóng to từng bước giá thật xung quanh giá hiện tại (${curTxt})</b> để bạn dễ đặt lệnh LO khớp ngay, không bị co nhỏ vào biên độ cả ngày.</p>
              <ul>
                <li><b>Đường xanh dương sáng:</b> vị trí <b>giá đang khớp ngay lúc này (${curTxt})</b>.</li>
                <li><b>Mỗi cột là một bước giá hợp lệ trên sàn:</b> chiều cao cột cho biết khả năng (%) cổ phiếu chạm tới mức giá đó ngay trong <b>${hMin} phút tới</b> (vùng dễ chạm ≥50%: ${c50Txt}).</li>
                <li><b>Hàng gợi ý nhanh ±1 / ±2 bước giá:</b> giúp bạn thấy ngay nên kê Mua LO thấp hơn 1–2 bước hay Bán LO cao hơn 1–2 bước để tối ưu giá mà vẫn dễ khớp.</li>
                <li><b>Dữ liệu tính toán:</b> ${obTxt}; luôn đồng bộ không vượt quá xác suất của cả phần còn lại trong tab <b>Phiên hôm nay</b>.</li>
              </ul>
              <div class="help-tip"><b>Mẹo đặt lệnh nhanh:</b> Muốn khớp nhanh trong 30 phút mà đỡ mua đuổi/bán tháo, bạn hãy chọn mức giá có xác suất khớp LO khoảng <b>55%–75%</b> (thường là -1 bước khi mua hoặc +1 bước khi bán). Nếu cần chờ nhịp rung sâu hơn, xem tab <b>Phiên hôm nay</b>.</div>`
          };
        }
        if (isIntra) {
          const curTxt = nr && nr.current_price ? `<b>${fmtVnd(nr.current_price)}</b>` : "giá hiện tại";
          const seenTxt = (nr && nr.day_low && nr.day_high) ? `<b>${fmtVnd(nr.day_low)} – ${fmtVnd(nr.day_high)}</b>` : "chưa có khớp lệnh";
          return {
            title: "📊 Biểu Đồ Xác Suất Chạm Giá Phiên Hôm Nay (Trực Tiếp)",
            body: `<p>Vì <b>phiên giao dịch hôm nay đang diễn ra</b>, biểu đồ dự báo <b>phần còn lại của phiên hôm nay</b> (từ giá hiện tại ${curTxt} cho đến hết giờ đóng cửa, giữa giá sàn hôm nay ${flrTxt} và giá trần hôm nay ${clTxt}). Sau khi hết phiên, biểu đồ sẽ tự chuyển sang dự báo phiên tới.</p>
              <ul>
                <li><b>Đường đứt nét màu xanh dương sáng:</b> vị trí <b>giá khớp hiện tại (${curTxt})</b>.</li>
                <li><b>Vạch mờ dưới trục giá:</b> khoảng giá <b>đã đi qua trong phiên hôm nay (${seenTxt})</b>.</li>
                <li><b>Chiều cao mỗi cột:</b> khả năng (%) giá cổ phiếu <b>chạm tới mức đó trong phần thời gian còn lại hôm nay</b> (vùng dễ chạm ≥50%: ${c50Txt}).</li>
                <li><b>Rê chuột hoặc chạm vào từng cột:</b> xem ngay xác suất <b>khớp lệnh Mua LO / Bán LO từ giờ đến cuối phiên hôm nay</b> và xác suất giá đóng cửa hôm nay quanh mức đó.</li>
              </ul>
              <div class="help-tip"><b>Cách dùng đặt lệnh LO ngay trong phiên:</b> Muốn dễ khớp ngay trong hôm nay, chọn mức giá có xác suất khớp LO còn lại từ <b>50%–75%</b>; nếu muốn đợi giá sâu/cao hơn trong phần còn lại của phiên, chọn vùng <b>25%–45%</b>.</div>`
          };
        }
        const srcTxt = nr && nr.stgcn_fused
          ? "tổng hợp dữ liệu lịch sử khớp lệnh, vùng kẹp hàng, dòng tiền, thanh khoản và sổ lệnh 3 mức nhiều phút gần nhất"
          : "tổng hợp dữ liệu lịch sử khớp lệnh, vùng kẹp hàng, dòng tiền, thanh khoản và biến động toàn thị trường";
        const refTxt = nr ? `<b>${fmtVnd(nr.ref_price)}</b> (${nr.ref_touch_pct}%)` : "giá tham chiếu";
        const gapUpTxt = (nr && nr.gap_up_away_pct !== undefined) ? `${nr.gap_up_away_pct}%` : "một phần";
        const gapDnTxt = (nr && nr.gap_dn_away_pct !== undefined) ? `${nr.gap_dn_away_pct}%` : "một phần";
        return {
          title: "📊 Biểu Đồ Xác Suất Chạm Giá Phiên Tới",
          body: `<p>Biểu đồ cho biết <b>khả năng (%) giá cổ phiếu có thể chạm tới từng mức giá</b> trong phiên giao dịch tiếp theo (từ giá sàn ${flrTxt} bên trái đến giá trần ${clTxt} bên phải), được tính bằng cách ${srcTxt}.</p>
            <ul>
              <li><b>Vì sao mốc tham chiếu màu vàng (${refTxt}) nhỏ hơn 100%?</b> Đó là giá đóng cửa hôm nay, nhưng <b>sáng mai mở cửa phiên ATO</b> cổ phiếu có thể nhảy gáp mở thẳng lên trên (<b>~${gapUpTxt}</b> không quay lại) hoặc rơi thẳng xuống dưới (<b>~${gapDnTxt}</b> không quay lại) nên không phải phiên nào cũng giao dịch lại đúng mức tham chiếu.</li>
              <li><b>Cột càng cao (≥50%):</b> vùng giá rất dễ chạm trong phiên (hiện tại là ${c50Txt}).</li>
              <li><b>Rê chuột hoặc chạm vào từng cột:</b> xem ngay xác suất <b>chạm trong phiên</b>, xác suất <b>khớp lệnh Mua LO</b> (giá dưới tham chiếu), xác suất <b>khớp lệnh Bán LO</b> (giá trên tham chiếu) và khả năng giá đóng cửa quanh mức đó.</li>
              <li><b>Màu sắc chuẩn bảng điện SSI:</b> <span style="color:var(--color-floor)">Xanh lơ = Sàn</span>, <span style="color:var(--color-down)">Đỏ = Giảm</span>, <span style="color:var(--color-ref)">Vàng = Tham chiếu</span>, <span style="color:var(--color-up)">Xanh lá = Tăng</span>, <span style="color:var(--color-ceiling)">Tím = Trần</span>.</li>
            </ul>
            <div class="help-tip"><b>Cách dùng đặt lệnh LO:</b> Nếu muốn dễ khớp trong phiên tới, bạn chọn mức giá có xác suất khớp LO từ <b>50%–75%</b>; nếu muốn bắt giá rẻ hơn hoặc bán giá cao hơn (chấp nhận có thể chưa khớp ngay), chọn vùng <b>25%–45%</b>.</div>`
        };
      }
      case "fc-day1": {
        if (fc.session_mode === "intraday" && fc.intraday_range_low && fc.intraday_range_high) {
          return {
            title: "⏱️ Biên Độ Dự Kiến Phiên Hôm Nay",
            body: `<p>Ước lượng khoảng giá thấp nhất – cao nhất cho <b>trọn phiên giao dịch hôm nay</b>: <b>${fmtVnd(fc.intraday_range_low)} – ${fmtVnd(fc.intraday_range_high)}</b> (kết hợp khoảng giá đã khớp thực tế từ sáng đến giờ với phần biến động còn lại đến cuối phiên).</p>
              <div class="help-tip"><b>Cách dùng:</b> Giúp bạn biết mức giá đặt mua hoặc bán ngay hôm nay có nằm trong biên độ thực tế của phiên hay không. Sau khi kết phiên, mục này sẽ tự chuyển sang dự báo phiên tới.</div>`
          };
        }
        const covPct = fc.next_day_cov_pct || 70;
        const clCovPct = fc.next_day_close_cov_pct || 85;
        const typHtml = (fc.next_day_typical_low && fc.next_day_typical_high)
          ? `<p><b>Vùng dao động thường gặp nhất (trung vị):</b> <b>${fmtVnd(fc.next_day_typical_low)} – ${fmtVnd(fc.next_day_typical_high)}</b>.</p>`
          : "";
        return {
          title: "⏱️ Biên Độ Dự Kiến Phiên Tới",
          body: `<p>Ước lượng khoảng giá thấp nhất – cao nhất ở <b>1 phiên giao dịch tiếp theo</b>: <b>${fmtVnd(fc.next_day_low)} – ${fmtVnd(fc.next_day_high)}</b> (có khoảng <b>~${covPct}% khả năng</b> bao trọn cả biên độ cao–thấp trong phiên và khoảng <b>~${clCovPct}% khả năng</b> bao trọn giá đóng cửa; đã tự điều chỉnh theo biến động toàn thị trường, trạng thái chạm sàn/trần${fc.next_day_stgcn_fused ? " và sổ lệnh nhiều phút gần nhất" : ""}).</p>
            ${typHtml}
            <div class="help-tip"><b>Cách dùng:</b> Giúp bạn biết mức giá đặt mua hoặc bán trong ngày có sát thực tế hay quá xa biên độ phiên tới.</div>`
        };
      }
      case "fc-dyn":
        return {
          title: "🔄 Giá Bán Động (T+0 / T+2)",
          body: `<p>Đây là giá bán được hệ thống tự tính lại dựa trên biến động thực tế kể từ lúc mua để linh hoạt chốt lời sớm khi thị trường thay đổi.</p>`
        };
      case "fc-tilt":
        return {
          title: `Xu Hướng Ngắn Hạn: ${escapeHtml(dr.tilt_label_vi || "")}`,
          body: `<p>Nhãn này tóm tắt nhanh nghiêng hướng chung của cổ phiếu trong ngắn hạn dựa trên các xác suất bên cạnh.</p>
            <ul>
              <li><b>Màu xanh:</b> nghiêng tăng, lực mua tốt hơn.</li>
              <li><b>Màu vàng:</b> đi ngang, chưa rõ xu hướng.</li>
              <li><b>Màu đỏ:</b> nghiêng giảm hoặc rủi ro cao — nên thận trọng.</li>
            </ul>`
        };
      case "fc-up1":
        return {
          title: "Tăng 1p (Xác suất đóng cửa xanh phiên tới)",
          body: `<p>Hiện là <b>${dr.p_up_1d}%</b> — nghĩa là có khoảng <b>${dr.p_up_1d}% cơ hội</b> giá đóng cửa phiên tới <b>tăng xanh (&gt;0%)</b> so với hôm nay (chưa tính khoảng <b>~12–14%</b> phiên đóng cửa tham chiếu đi ngang).</p>
            <p>Khi có đủ chuỗi dữ liệu sổ lệnh nhiều phút trong phiên, xác suất này được điều chỉnh mượt từ <b>diễn biến sổ lệnh cả phiên</b> thay vì nhảy theo một nhịp kê lệnh tức thời.</p>
            <div class="help-tip"><b>Mẹo đọc nhanh:</b> Đừng chỉ nhìn mốc cố định 50% — hãy so với ô <b>TB Đóng Xanh (20p)</b> ở tab <b>🌐 Thị Trường</b>. Khi thị trường đang yếu (trung bình chỉ khoảng 35–42% mã đóng xanh mỗi phiên), mức 48–50% đã cao hơn mặt bằng chung (~55% cơ hội đóng cửa xanh hoặc tham chiếu).</div>`
        };
      case "fc-up5":
        return {
          title: "Tăng 5p (Xác suất tăng sau 1 tuần)",
          body: `<p>Hiện là <b>${dr.p_up_5d}%</b> — cơ hội giá đóng cửa sau <b>5 phiên giao dịch</b> (~1 tuần) cao hơn hôm nay.</p>
            <div class="help-tip"><b>Mẹo đọc nhanh:</b> Con số này được hiệu chỉnh thực tế (thường nằm quanh 38%–62%) để không tự tin ảo.</div>`
        };
      case "fc-up20":
        return {
          title: "Tăng 20p (Xác suất tăng sau 1 tháng)",
          body: `<p>Hiện là <b>${dr.p_up_20d}%</b> — cơ hội giá đóng cửa sau <b>20 phiên giao dịch</b> (~1 tháng) cao hơn hôm nay.</p>
            <div class="help-tip"><b>Mẹo đọc nhanh:</b> Thời gian càng dài càng khó đoán; dùng kết hợp với vùng gặp cản 20p và xu hướng thị trường.</div>`
        };
      case "fc-reb5":
        return {
          title: "Hồi ≥5% (5p) — Cơ hội bật tăng",
          body: `<p>Hiện là <b>${dr.p_reb5_5d}%</b> — trong <b>5 phiên tới</b>, có khoảng ${dr.p_reb5_5d}% cơ hội cổ phiếu <b>có lúc chạm mức tăng từ +5% trở lên</b> so với giá hôm nay.</p>
            <div class="help-tip"><b>Lưu ý:</b> Chỉ cần chạm trong phiên là tính, không bắt buộc đóng cửa vẫn giữ được +5%.</div>`
        };
      case "fc-drop5":
        return {
          title: "Giảm ≥5% (5p) — Rủi ro rớt giá",
          body: `<p>Hiện là <b>${dr.p_drop5_5d}%</b> — trong <b>5 phiên tới</b>, có khoảng ${dr.p_drop5_5d}% cơ hội cổ phiếu <b>có lúc rơi từ -5% trở xuống</b> so với giá hôm nay.</p>
            <div class="help-tip"><b>Cách dùng:</b> Con số này càng cao thì càng dễ bị rung lắc mạnh; không nên vội mua sớm ở giá cao.</div>`
        };
      case "fc-sup1": {
        const supRef = dr && dr.sup_ref_price ? fmtVnd(dr.sup_ref_price) : null;
        const supBuf = dr && dr.sup_buffer_price && dr.sup_buffer_price !== dr.sup_ref_price ? fmtVnd(dr.sup_buffer_price) : null;
        const bufNote = supBuf ? ` (cho phép rung lắc nhẹ tới <b>${supBuf}</b>)` : "";
        const obNote = dr && dr.sup_hold_ob3_fused ? " Số liệu đã được cập nhật trực tiếp theo <b>sổ lệnh 3 mức</b>." : "";
        const detail1 = dr && dr.sup_below_day1_floor
          ? `Vùng hỗ trợ gần nhất${supRef ? ` (quanh mốc <b>${supRef}</b>${bufNote})` : ""} đang nằm <b>dưới giá sàn phiên tới</b>, nên gần như chắc chắn không thể bị thủng ngay trong 1 phiên.`
          : (dr && dr.sup_broken_warning
            ? `Mã này đã <b>thủng các vùng đáy hỗ trợ gần đây</b>, nên con số này đo xác suất <b>không rơi quá vùng đáy hiện tại</b>${supRef ? ` (mốc <b>${supRef}</b>${bufNote})` : ""} ngay trong <b>phiên tới</b>.${obNote}`
            : `Xác suất cổ phiếu <b>giữ được vùng hỗ trợ gần nhất</b>${supRef ? ` (quanh mốc <b>${supRef}</b>${bufNote})` : ""} ngay trong <b>phiên tới</b> — khớp trực tiếp với biểu đồ xác suất chạm bên dưới.${obNote}`);
        return {
          title: "Giữ Hỗ Trợ 1p — Độ bền vùng đáy phiên tới",
          body: `<p>Hiện là <b>${dr.p_sup_hold_1d}%</b> — ${detail1}</p>
            <div class="help-tip"><b>Cách dùng:</b> Phản ánh rủi ro thủng đáy ngắn hạn trong 1 phiên tới (luôn lớn hơn hoặc bằng <b>Giữ hỗ trợ 5p</b>). Nếu tỷ lệ này dưới 50%, giá rất dễ bị đạp xuyên hỗ trợ ngay phiên tới — bạn nên kiên nhẫn chờ đặt lệnh thấp hơn thay vì bắt đáy sớm.</div>`
        };
      }
      case "fc-sup": {
        const supRef = dr && dr.sup_ref_price ? fmtVnd(dr.sup_ref_price) : null;
        const supBuf = dr && dr.sup_buffer_price && dr.sup_buffer_price !== dr.sup_ref_price ? fmtVnd(dr.sup_buffer_price) : null;
        const bufNote = supBuf ? ` (cho phép rung lắc nhẹ tới <b>${supBuf}</b>)` : "";
        const supDetail = dr && dr.sup_broken_warning
          ? `Mã này đã <b>thủng các vùng đáy hỗ trợ gần đây</b>, nên con số này đo xác suất <b>không bị giảm sâu thêm quá vùng đáy hiện tại</b>${supRef ? ` (mốc <b>${supRef}</b>${bufNote})` : ""} xuyên suốt <b>5 phiên tới</b>.`
          : `Xác suất cổ phiếu <b>giữ được vùng hỗ trợ gần nhất</b>${supRef ? ` (quanh mốc <b>${supRef}</b>${bufNote})` : ""} xuyên suốt <b>5 phiên tới</b>.`;
        return {
          title: "Giữ Hỗ Trợ 5p — Độ bền vùng đáy 5 phiên",
          body: `<p>Hiện là <b>${dr.p_sup_hold_5d}%</b> — ${supDetail}</p>
            <div class="help-tip"><b>Cách dùng:</b> Tỷ lệ cao (70%+) cho thấy vùng đỡ giá khá bền trong 1 tuần giao dịch; tỷ lệ thấp (dưới 50%) nghĩa là rất dễ bị thủng tiếp xuống sâu hơn — nên kiên nhẫn chờ ổn định, tránh bắt đáy vội.</div>`
        };
      }
      case "fc-now-signal":
        return {
          title: "🧭 Tổng Hợp Hành Động Ngay — Mua Ngay % / Bán Ngay %",
          body: `<p>Hệ thống đối chiếu đồng thời <b>toàn bộ các bảng phân tích</b> (xu hướng 1p/5p/20p, vùng dừng giảm/gặp cản, biểu đồ khả năng chạm giá, độ bền hỗ trợ, tường cầu thực, dòng tiền lớn – nhỏ lẻ, sổ lệnh 3 mức, dự báo 30 phút trong phiên và cảnh báo tin tức/tài chính) để đưa ra <b>2 xác suất độc lập</b> đã kiểm chứng lịch sử 6 năm:</p>
            <ul>
              <li><b>Mua ngay %:</b> Xác suất mua ở giá hiện tại <b>có lãi ròng sau phí thuế (0,40%) sau 5 phiên (T+2.5) mà không bị giảm sâu ≥7%</b>. Mức ≥57% là điểm mua thuận lợi; 52–56% là thăm dò nhỏ; 35–51% nên kiên nhẫn chờ lệnh LO giá thấp hơn; dưới 35% là vùng rủi ro cao, tránh mua đuổi.</li>
              <li><b>Bán ngay / Áp lực bán %:</b> Xác suất bán ra ở giá hiện tại <b>tốt hơn việc giữ tiếp 5 phiên</b> (tránh nhịp rơi hoặc bảo vệ lãi). Mức ≥58% ưu tiên canh bán chủ động bằng lệnh LO; 51–57% canh hạ bớt tỷ trọng vào nhịp xanh; dưới 51% có thể tiếp tục nắm giữ.</li>
            </ul>
            <div class="help-tip"><b>Lưu ý:</b> Hai con số này <b>không cộng lại bằng 100%</b>. Khi cổ phiếu đi ngang giằng co, cả Mua ngay và Bán ngay đều ở mức trung tính (40–50%), nghĩa là bạn nên kiên nhẫn chờ đợi thay vì giao dịch vội.</div>`
        };
      case "fc-barrier":
        return {
          title: "🧱 Vùng Cầu Thực — Tường Đỡ Giá (V29)",
          body: `<p>Hệ thống quét <b>1 năm lịch sử khớp lệnh</b> bên dưới giá hiện tại để phân biệt <b>tường cầu thực sự có người mua đỡ</b> (nền thanh khoản dày 60–180 phiên, nến rút chân khối lượng lớn, đỉnh cũ đổi vai hỗ trợ, đáy cấu trúc lớn) với <b>đáy mỏng / vùng rỗng đang rơi mạnh</b>.</p>
            <ul>
              <li><b>Điểm 72–100 (Tường cầu mạnh):</b> Nền cầu dày, lực đỡ trong phiên chạm cao (60%+), nguy cơ thủng sâu ≥7% thấp (quanh 20%).</li>
              <li><b>Điểm 58–71 (Hỗ trợ khá):</b> Có nền đỡ vừa phải, nên thăm dò nhỏ hoặc chờ nến rút chân xác nhận.</li>
              <li><b>Dưới 58 (Hỗ trợ yếu / Vùng rỗng):</b> Rất dễ bị đạp thủng tiếp khi lực bán chưa dứt — nên tránh bắt đáy sớm.</li>
            </ul>
            <div class="help-tip"><b>Lưu ý quản trị vốn:</b> Kiểm chứng 7 năm trên sàn Việt Nam cho thấy ngay cả ở tường cầu mạnh nhất vẫn có ~20% xác suất bị thủng khi thị trường chung bán tháo. Tuyệt đối <b>không tất tay 100%</b> vào một mốc giá — hãy chia 2 nhịp lệnh LO và giữ tối đa 20–30% vốn cho mỗi mã.</div>`
        };
      case "fc-flr-hit":
        return {
          title: "Nguy Cơ Sàn 5p",
          body: `<p>Hiện là <b>${dr.p_floor_hit_5d}%</b> — xác suất cổ phiếu có ít nhất một lần chạm <b>giá sàn</b> trong 5 phiên tới. Đây là mức cảnh báo rủi ro cao.</p>`
        };
      case "fc-ob-imb": {
        const ob = fc && fc.orderbook_flow && fc.orderbook_flow.ob3;
        if (!ob) return null;
        const v = Number(ob.obi_w_pct || 0);
        const s = v > 0 ? "+" : "";
        const fmtV = n => Number(n || 0).toLocaleString("vi-VN");
        const stateText = v >= 30
          ? "bên mua đang kê dày áp đảo bên bán (lực cầu đỡ giá mạnh)"
          : (v <= -30
            ? "bên bán đang chặn dày áp đảo bên mua (áp lực đè giá lớn)"
            : "lực kê mua và kê bán 3 mức đang giằng co khá cân bằng");
        return {
          title: "⚖️ Lệch Sổ Lệnh 3 Mức",
          body: `<p>Hiện là <b>${s}${ob.obi_w_pct}%</b> (dư mua 3 mức <b>${fmtV(ob.total_bid_3)}</b> cp so với dư bán 3 mức <b>${fmtV(ob.total_ask_3)}</b> cp) — cho thấy ${stateText}.</p>
            <p>Chỉ số này đo độ chênh lệch giữa bên mua và bên bán trong 3 mức giá chờ khớp, có ưu tiên cao hơn cho mức sát giá nhất (<b>M1 / B1</b>) so với mức xa hơn (<b>M2–M3 / B2–B3</b>).</p>
            <ul>
              <li><b>+30% đến +100%:</b> Cầu kê mua áp đảo, dễ mở cửa xanh hoặc kéo giá cuối phiên.</li>
              <li><b>-29% đến +29%:</b> Cung cầu 3 mức cân bằng.</li>
              <li><b>-30% đến -100%:</b> Cung kê bán đè nặng, nên kiên nhẫn chờ áp lực bán dịu xuống.</li>
            </ul>
            <div class="help-tip"><b>Mẹo đọc nhanh:</b> Luôn xem kèm dòng <b>Hành vi sổ lệnh</b> và <b>tiền lớn 5 phiên</b> bên dưới để tránh trường hợp kê mua ảo hoặc nhỏ lẻ mua trong khi tiền lớn đang xả.</div>`
        };
      }
      case "fc-ll":
        return {
          title: "⚠️ Thanh Khoản Thấp",
          body: `<p>Mã này mỗi ngày có rất ít người mua/bán, nên giá dễ nhảy mạnh và khó khớp lệnh lớn.</p>
            <div class="help-tip"><b>Cách xử lý:</b> Nếu cần bán, hãy chia nhỏ lệnh bán dần vào phiên xanh có lực mua, tuyệt đối không đặt bán tháo lệnh sàn.</div>`
        };
      case "fc-rec": {
        if (!rx) return null;
        if (rx.mode === "CUT_NOW") {
          return {
            title: "🛡️ Giải thích kế hoạch xử lý lỗ (Cắt lỗ)",
            body: `<p>Bạn đang lỗ <b>${rx.drawdown_pct}%</b>. Theo dữ liệu hồi phục thực tế của thị trường, tiếp tục ôm toàn bộ mã này đang bất lợi hơn so với hạ tỷ trọng sớm.</p>
              <ul>
                <li><b>Giá ưu tiên xử lý:</b> quanh <b>${fmtVnd(rx.current_price)}</b>.</li>
                ${rx.expected_peak_20d_price > rx.current_price ? `<li><b>Nhịp nảy tham khảo 20p (${fmtVnd(rx.expected_peak_20d_price)}):</b> mức hồi ngắn hạn có thể canh nếu chưa muốn bán ngay.</li>` : ""}
                ${rx.h40_target1_price ? `<li><b>Tham khảo 40p (${fmtVnd(rx.h40_target1_price)}):</b> dù chờ tới 2 tháng, mức kỳ vọng vẫn ở đây.</li>` : ""}
              </ul>
              <div class="help-tip"><b>Mục tiêu chính:</b> Bảo vệ phần vốn còn lại để chuyển sang mã khỏe hơn thay vì chờ về tận ${fmtVnd(rx.old_naive_target || 0)}.</div>`
          };
        }
        return {
          title: "🛡️ Giải thích kế hoạch chia 2 lệnh bán hồi",
          body: `<p>Bạn đang lỗ <b>${rx.drawdown_pct}%</b>. Mốc cũ tính theo giá vốn (<b>${fmtVnd(rx.old_naive_target || 0)}</b>) quá xa nên gần như không khớp được.</p>
            <ul>
              <li><b>Mốc 1 (50%): ${fmtVnd(rx.target1_price)}</b> — tăng +${rx.target1_gain_pct}% từ giá hiện tại, khoảng <b>${rx.fill_prob_1_pct}%</b> cơ hội khớp trong 20 phiên, lỗ thu hẹp còn <b>${rx.loss_at_t1_pct}%</b>.</li>
              ${rx.target2_price > rx.target1_price ? `<li><b>Mốc 2 (50%): ${fmtVnd(rx.target2_price)}</b> — tăng +${rx.target2_gain_pct}%, khoảng <b>${rx.fill_prob_2_pct}%</b> cơ hội khớp, lỗ thu hẹp còn <b>${rx.loss_at_t2_pct}%</b>.</li>` : ""}
              ${rx.h40_target1_price ? `<li><b>Tham khảo 40p (${fmtVnd(rx.h40_target1_price)}):</b> mức hồi dự kiến nếu kéo dài tới ~2 tháng.</li>` : ""}
            </ul>
            <div class="help-tip"><b>Cách làm:</b> Đặt sẵn 2 lệnh bán giới hạn ở Mốc 1 và Mốc 2 để tận dụng nhịp hồi ngắn${rx.low_liquidity_warning ? ", nhớ chia nhỏ lệnh vì mã ít thanh khoản" : ""}.</div>`
        };
      }
      case "pro-fund":
        return {
          title: "🏛️ Sức Khỏe Tài Chính (Giải thích từng chỉ số)",
          body: `<p>Chấm điểm từ <b>0 đến 100</b> dựa trên báo cáo tài chính công bố gần nhất (dưới 40 là yếu / dễ dính bẫy giá rẻ; 40–69 là trung bình; từ 70 trở lên là tài chính khỏe).</p>
            <ul>
              <li><b>Sinh lời vốn (ROE 4 quý):</b> Doanh nghiệp kiếm được bao nhiêu đồng lãi trong 4 quý gần nhất trên 100đ vốn chủ sở hữu (công ty mẹ). Trên <b>15%</b> là hiệu quả tốt; dưới 5% là yếu.</li>
              <li><b>LN quý gần nhất &amp; 4 quý gần nhất:</b> Tăng/giảm lợi nhuận sau thuế của quý mới nhất so với cùng kỳ năm ngoái, kèm dãy lợi nhuận 4 quý gần nhất (đơn vị tỷ đồng) để bạn thấy rõ xu hướng thật, tránh bị nhiễu bởi một quý đột biến cũ.</li>
              <li><b>P/E (Giá / Lợi nhuận):</b> Mất khoảng bao nhiêu năm lợi nhuận hiện tại để hoàn vốn. Quanh <b>8–18</b> là hợp lý; quá cao (&gt;30–100) thường do lợi nhuận gần đây tụt mạnh nên giá đang đắt so với lợi nhuận; số âm là đang lỗ.</li>
              <li><b>P/B (Giá / Giá trị sổ sách):</b> Giá cổ phiếu so với tài sản ròng trên sổ sách. Dưới <b>1.0</b> là rẻ hơn sổ sách; <b>1.0–2.5</b> là hợp lý; trên 4 là đắt.</li>
            </ul>
            <div class="help-tip"><b>Lưu ý:</b> Nhóm ngân hàng, bảo hiểm và chứng khoán không bị trừ điểm nợ vì đặc thù ngành. Dùng ô này để tránh doanh nghiệp thua lỗ kéo dài (rất khó hồi nếu kẹt vốn).</div>`
        };
      case "pro-cyq":
        return {
          title: "📦 Vùng Kẹp Hàng & Giá Vốn Thị Trường",
          body: `<p>Ước tính vùng giá mà đa số nhà đầu tư trên thị trường đã mua vào dựa theo khối lượng khớp lệnh thực tế các tháng gần đây.</p>
            <ul>
              <li><b>Giá vốn chung:</b> Mức giá mua bình quân của tất cả người đang cầm cổ phiếu này. Nếu giá hiện tại thấp hơn nhiều so với giá vốn chung, phần lớn thị trường đang bị lỗ.</li>
              <li><b>Đang lãi (%):</b> Tỷ lệ lượng cổ phiếu đang có lời ở mức giá hôm nay. Gần <b>0%–15%</b> nghĩa là đa số đang lỗ sâu (nhịp hồi đầu tiên dễ bị bán ra); trên <b>75%</b> là đa số đang có lãi, ít áp lực bán tháo.</li>
              <li><b>Hàng kẹp phía trên (% — vùng +0% đến +15%):</b> Lượng hàng từng mua ngay sát phía trên giá hiện tại. Trên <b>35%</b> là vùng cản dày (giá hồi lên dễ gặp lực bán hòa vốn); dưới <b>15%</b> là đường lên thông thoáng hơn.</li>
            </ul>`
        };
      case "pro-trail":
        return {
          title: "🎯 Đầu Ngành, Quản Trị Vốn & Khóa Lãi (V21)",
          body: `<ul>
              <li><b>Đầu ngành (Leader):</b> Diễn biến 1–5 phiên của nhóm cổ phiếu dẫn dắt cùng ngành và tỷ lệ mã tăng trong ngành. Nếu cả ngành đang giảm mạnh, mã theo sau rất khó đi ngược dòng.</li>
              <li><b>Quản trị vốn (Tỷ trọng %/mã &amp; trần ngành):</b> Bình thường tối đa <b>20% vốn/mã</b> (chia 2 lệnh LO 10%+10%, tối đa 5 mã). Khi rủi ro sập thị trường ≥80%, tự hạ xuống <b>12% vốn/mã</b>; giữ tối đa 2 mã / 30% vốn trong cùng 1 ngành để tránh lỗ đồng loạt.</li>
              <li><b>Khóa lãi cuối phiên (V21):</b> Khi thị trường ổn định, hệ thống giữ nguyên mục tiêu bán LO để không cắt non lãi. Chỉ khi phái sinh <b>VN30F1M chiết khấu phòng thủ</b> (lệch chuẩn 20p ≤ -0.50) hoặc <b>sổ lệnh 3 mức chuyển xả mạnh</b> và lãi sau T+2.5 đã vượt <b>+8%</b>, hệ thống mới tự bật mốc khóa lãi cuối phiên (tối thiểu +2% hoặc đỉnh trừ 2.0 ATR).</li>
              <li><b>Phái sinh VN30 &amp; Hợp đồng mở:</b> Giá hợp đồng tương lai VN30 tháng gần nhất và tổng vị thế đang mở — phản ánh dòng tiền tổ chức đang kỳ vọng tăng hay phòng thủ giảm.</li>
            </ul>`
        };
      case "mkt-vnindex": {
        const d = (marketOverviewData && marketOverviewData.indices && marketOverviewData.indices.VNINDEX) || {};
        return {
          title: "VN-Index (Chỉ số chung toàn sàn HOSE)",
          body: `<p>Phản ánh sức khỏe chung của toàn bộ cổ phiếu trên sàn HOSE. Hiện tại <b>${d.close ?? "--"}</b> điểm (${_fmtSignedPct(d.change_pct)} trong 1 phiên; ${_fmtSignedPct(d.ret_20d_pct)} trong 20 phiên).</p>
            <ul>
              <li><b>So với MA20 / MA50:</b> Dưới cả 2 đường là xu hướng yếu; trên cả 2 đường là xu hướng tăng khỏe.</li>
              <li><b>RSI (14):</b> Dưới 30 là vùng quá bán (dễ có nhịp hồi kỹ thuật); trên 70 là vùng nóng.</li>
              <li><b>Vị trí 60p:</b> 0% là sát đáy 3 tháng, 100% là sát đỉnh 3 tháng.</li>
            </ul>
            <div class="help-tip"><b>Mẹo:</b> Bấm vào thẻ VN-Index để đổi biểu đồ bên dưới sang VN-Index.</div>`
        };
      }
      case "mkt-vn30": {
        const d = (marketOverviewData && marketOverviewData.indices && marketOverviewData.indices.VN30) || {};
        return {
          title: "VN30 (Nhóm 30 cổ phiếu vốn hóa & thanh khoản lớn nhất)",
          body: `<p>Đại diện cho dòng tiền lớn (ngân hàng, trụ lớn, quỹ đầu tư). Hiện tại <b>${d.close ?? "--"}</b> điểm (${_fmtSignedPct(d.change_pct)} trong 1 phiên; ${_fmtSignedPct(d.ret_20d_pct)} trong 20 phiên).</p>
            <div class="help-tip"><b>Cách đọc:</b> Khi VN30 giữ giá tốt hơn VN-Index, dòng tiền đang ưu tiên cổ phiếu trụ; khi cả hai cùng yếu dưới MA20/MA50 thì nên mua chậm và chia nhỏ lệnh LO.</div>`
        };
      }
      case "mkt-vn30f1m": {
        const dr = (marketOverviewData && marketOverviewData.derivatives) || {};
        const ma = (marketOverviewData && marketOverviewData.market_avg) || {};
        return {
          title: "Phái sinh VN30F1M & Cơ chế Khóa lãi tự động V21",
          body: `<p>Hợp đồng tương lai VN30 tháng gần nhất phản ánh kỳ vọng phòng thủ của dòng tiền tổ chức.</p>
            <ul>
              <li><b>Chênh lệch (Basis):</b> Giá F1M trừ VN30 cơ sở. Khi F1M chiết khấu sâu (thấp hơn VN30 nhiều), tổ chức đang phòng thủ rủi ro giảm.</li>
              <li><b>Lệch chuẩn 20p (${dr.basis_z20 != null ? dr.basis_z20 : "--"}):</b> Nếu giảm xuống <b>≤ -0.50</b>, hệ thống V21 tự động bật chế độ <b>khóa lãi cuối phiên</b> cho các mã đang lãi trên +8%. Hiện tại: <b>${dr.profit_lock_armed ? "ĐANG BẬT" : "Ổn định (để lãi chạy)"}</b>.</li>
              <li><b>USD/VND 20p (${_fmtSignedPct(ma.usdvnd_ret20_pct)}):</b> Đồng USD tăng mạnh thường tạo áp lực bán ròng khối ngoại.</li>
              <li><b>Căng thẳng sập (${ma.crash_stress != null ? Math.round(ma.crash_stress * 100) + "%" : "--"}):</b> Từ <b>80%</b> trở lên, hệ thống tự hạ tỷ trọng mua mới từ 20% xuống 12%/mã để giữ tiền mặt an toàn.</li>
            </ul>
            <div class="help-tip"><b>Mẹo:</b> Bấm vào thẻ VN30F1M để xem biểu đồ nến 6 tháng của phái sinh bên dưới.</div>`
        };
      }
      case "mkt-breadth": {
        const ma = (marketOverviewData && marketOverviewData.market_avg) || {};
        return {
          title: "Độ rộng thị trường (Trên MA20 / MA50)",
          body: `<p>Hiện có <b>${ma.breadth_ma20_pct ?? "--"}%</b> cổ phiếu nằm trên đường trung bình 20 phiên và <b>${ma.breadth_ma50_pct ?? "--"}%</b> trên 50 phiên.</p>
            <div class="help-tip"><b>Cách đọc:</b> Dưới 25% là thị trường đang yếu/quá bán (dễ có rung lắc mạnh, nên kê lệnh mua LO sâu hơn); trên 60% là thị trường lan tỏa tăng khỏe.</div>`
        };
      }
      case "mkt-ret-avg":
        return {
          title: "Biến động trung bình toàn sàn (1p / 5p / 20p)",
          body: `<p>Mức tăng/giảm bình quân của toàn bộ các mã cổ phiếu thanh khoản trên thị trường trong 1 phiên, 1 tuần (5p) và 1 tháng (20p).</p>
            <div class="help-tip"><b>Cách dùng:</b> So mức tăng/giảm 20 phiên của mã bạn đang xem với con số này để biết mã đó đang khỏe hơn hay yếu hơn mặt bằng chung.</div>`
        };
      case "mkt-green-avg": {
        const ma = (marketOverviewData && marketOverviewData.market_avg) || {};
        return {
          title: "Tỷ lệ đóng xanh / tham chiếu trung bình 20 phiên",
          body: `<p>Thống kê thực tế 20 phiên gần nhất trên <b>${ma.n_stocks || 0}</b> cổ phiếu thanh khoản: trung bình mỗi ngày chỉ có <b>${ma.avg20_pct_up ?? "--"}%</b> mã đóng cửa xanh (&gt;0%), <b>${ma.avg20_pct_flat ?? "--"}%</b> mã đứng tham chiếu (0%), và <b>${ma.avg20_pct_down ?? "--"}%</b> mã đóng đỏ (&lt;0%).</p>
            <div class="help-tip"><b>Đây là mốc chuẩn để đọc ô "Tăng 1p":</b> Nếu 1 cổ phiếu có <b>Tăng 1p = 48–50%</b> trong khi trung bình toàn sàn chỉ <b>${ma.avg20_pct_up ?? "--"}%</b>, nghĩa là mã đó đang có xác suất đóng xanh cao hơn hẳn mặt bằng chung!</div>`
        };
      }
      case "mkt-atr-slot":
        return {
          title: "Biến động trung bình (ATR) & Tỷ trọng vốn chuẩn",
          body: `<p><b>ATR%/phiên</b> cho biết biên độ dao động giá bình quân mỗi ngày của cổ phiếu trên thị trường. Biên độ càng lớn thì giá càng rung lắc mạnh.</p>
            <div class="help-tip"><b>Tỷ trọng chuẩn:</b> Bình thường tối đa <b>20% vốn/mã</b> (5 mã). Khi chỉ số căng thẳng sập lên ≥80%, hệ thống tự giảm còn <b>12% vốn/mã</b> để bảo vệ tài khoản.</div>`
        };
      default:
        return null;
    }
  }

  function ensurePopover() {
    if (pop) return pop;
    pop = document.createElement("div");
    pop.className = "help-popover";
    pop.hidden = true;
    pop.setAttribute("role", "dialog");
    pop.innerHTML = `<div class="help-popover-head"><span class="help-popover-title"></span><button type="button" class="help-popover-close" aria-label="Đóng">×</button></div><div class="help-popover-body"></div><div class="help-hint">Mẹo: Bấm vào ô bất kỳ hoặc rê chuột giữ 5 giây để xem giải thích • Nhấn Esc để đóng</div>`;
    document.body.appendChild(pop);
    pop.querySelector(".help-popover-close").addEventListener("click", hide);
    pop.addEventListener("mouseenter", () => { if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; } });
    return pop;
  }

  function positionPopover(el) {
    if (!pop || !el) return;
    const rect = el.getBoundingClientRect();
    const pad = 12;
    const pw = pop.offsetWidth || 320;
    const ph = pop.offsetHeight || 180;
    let left = rect.right + 10;
    if (left + pw > window.innerWidth - pad) left = rect.left - pw - 10;
    if (left < pad) left = Math.max(pad, Math.min(window.innerWidth - pw - pad, rect.left));
    let top = rect.top;
    if (top + ph > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - ph - pad);
    if (top < pad) top = pad;
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function showFor(el, mode) {
    const key = el && el.getAttribute("data-help");
    if (!key) return;
    const info = buildHelpContent(key);
    if (!info) return;
    const p = ensurePopover();
    p.querySelector(".help-popover-title").innerHTML = info.title;
    p.querySelector(".help-popover-body").innerHTML = info.body;
    p.hidden = false;
    activeEl = el;
    openMode = mode || "click";
    positionPopover(el);
  }

  function hide() {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
    if (pop) pop.hidden = true;
    activeEl = null;
    openMode = null;
  }

  let readerModal = null;
  function closeReaderModal() {
    if (readerModal) readerModal.hidden = true;
  }
  function openReaderModal(targetEl) {
    hide();
    const key = targetEl.getAttribute("data-help");
    const info = buildHelpContent(key);
    if (!readerModal) {
      readerModal = document.createElement("div");
      readerModal.className = "pro-reader-backdrop";
      readerModal.hidden = true;
      readerModal.innerHTML = `
        <div class="pro-reader-shell" role="dialog" aria-modal="true">
          <div class="pro-reader-pane pro-reader-main">
            <div class="pro-reader-head">
              <span class="pro-reader-title"></span>
              <button type="button" class="help-popover-close pro-reader-close" aria-label="Đóng">×</button>
            </div>
            <div class="pro-reader-content"></div>
          </div>
          <div class="pro-reader-pane pro-reader-help">
            <div class="pro-reader-head">
              <span class="pro-reader-help-title">📖 Giải thích ý nghĩa</span>
              <button type="button" class="help-popover-close pro-reader-close" aria-label="Đóng">×</button>
            </div>
            <div class="pro-reader-help-body"></div>
          </div>
        </div>`;
      document.body.appendChild(readerModal);
      readerModal.addEventListener("click", ev => {
        if (!ev.target.closest(".pro-reader-pane") || ev.target.closest(".pro-reader-close")) closeReaderModal();
      });
    }
    const clone = targetEl.cloneNode(true);
    clone.querySelectorAll(".help-dot").forEach(el => el.remove());
    const headEl = clone.querySelector(".pro-tile-head");
    const titleHtml = headEl ? headEl.innerHTML : (info ? info.title : "Chi tiết");
    if (headEl) headEl.remove();
    readerModal.querySelector(".pro-reader-title").innerHTML = titleHtml;
    readerModal.querySelector(".pro-reader-content").innerHTML = clone.innerHTML;
    readerModal.querySelector(".pro-reader-help-title").textContent = info ? info.title : "📖 Giải thích ý nghĩa";
    readerModal.querySelector(".pro-reader-help-body").innerHTML = info ? info.body : "";
    readerModal.hidden = false;
  }

  document.addEventListener("click", e => {
    const target = e.target.closest("[data-help]");
    if (pop && !pop.hidden && pop.contains(e.target)) return;
    if (readerModal && !readerModal.hidden && readerModal.contains(e.target)) return;
    if (target) {
      e.stopPropagation();
      if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
      if (target.getAttribute("data-expand-box") === "1") {
        openReaderModal(target);
        return;
      }
      if (activeEl === target && pop && !pop.hidden) {
        if (openMode === "hover") openMode = "click";
        else hide();
      } else {
        showFor(target, "click");
      }
      return;
    }
    hide();
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") { hide(); closeReaderModal(); return; }
    if ((e.key === "Enter" || e.key === " ") && document.activeElement && document.activeElement.matches("[data-help]")) {
      e.preventDefault();
      if (document.activeElement.getAttribute("data-expand-box") === "1") openReaderModal(document.activeElement);
      else showFor(document.activeElement, "click");
    }
  });

  document.addEventListener("pointerenter", e => {
    const target = e.target.matches && e.target.matches("[data-help]") ? e.target : null;
    if (!target) return;
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      hoverTimer = null;
      if (readerModal && !readerModal.hidden) return;
      showFor(target, "hover");
    }, HOVER_DELAY_MS);
  }, true);

  document.addEventListener("pointerleave", e => {
    const target = e.target.matches && e.target.matches("[data-help]") ? e.target : null;
    if (!target) return;
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
    if (openMode === "hover" && activeEl === target) hide();
  }, true);

  window.addEventListener("resize", () => { if (activeEl && pop && !pop.hidden) positionPopover(activeEl); });
  window.addEventListener("scroll", () => { if (activeEl && pop && !pop.hidden) positionPopover(activeEl); }, true);
})();

// ================= Market Overview (VN-Index / VN30 / Avg Market) =================
let marketOverviewData = null;
let selectedMarketIndex = "VNINDEX";

function initMarketView() {
  document.querySelectorAll(".mkt-sw-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const idx = btn.getAttribute("data-index");
      if (idx) {
        selectedMarketIndex = idx;
        document.querySelectorAll(".mkt-sw-btn").forEach(b => b.classList.toggle("active", b.getAttribute("data-index") === idx));
        renderMarketChart(idx);
      }
    });
  });
  const btnRef = document.getElementById("btn-refresh-market");
  if (btnRef) {
    btnRef.addEventListener("click", () => loadMarketOverview(true));
  }
}

function openMarketIndex(sym) {
  selectedMarketIndex = (sym === "VN30" || sym === "VN30F1M") ? sym : "VNINDEX";
  document.querySelectorAll(".mkt-sw-btn").forEach(b => b.classList.toggle("active", b.getAttribute("data-index") === selectedMarketIndex));
  showView("view-market");
  if (marketOverviewData) renderMarketChart(selectedMarketIndex);
}

async function loadMarketOverview(forceRefresh = false) {
  const btn = document.getElementById("btn-refresh-market");
  if (btn && forceRefresh) { btn.disabled = true; btn.textContent = "⏳ Đang tải..."; }
  try {
    const res = await fetch(`/api/market/overview?refresh=${forceRefresh ? "true" : "false"}`);
    if (res.status === 401) {
      if (window.IS_STATIC_HOST && window.clearAuthToken) window.clearAuthToken();
      window.location.href = window.getLoginUrl ? window.getLoginUrl() : "/login";
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    marketOverviewData = await res.json();
    renderMarketOverview(marketOverviewData);
  } catch (err) {
    console.error("Market overview load error:", err);
    const box = document.getElementById("mkt-index-cards");
    if (box) box.innerHTML = `<div class="rank-card mkt-loading-box">⚠️ Không tải được dữ liệu thị trường (${escapeHtml(String(err.message || err))}). Bấm Cập nhật để thử lại.</div>`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "🔄 Cập nhật"; }
  }
}

function _fmtSignedPct(v) {
  if (v == null || !isFinite(Number(v))) return "--";
  const n = Number(v);
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
}

function _toneCls(v) {
  if (v == null || !isFinite(Number(v))) return "color-ref";
  const n = Number(v);
  return n > 0 ? "color-up" : (n < 0 ? "color-down" : "color-ref");
}

function renderMarketOverview(data) {
  if (!data) return;
  const sub = document.getElementById("mkt-subtitle");
  const ma = data.market_avg || {};
  if (sub) {
    sub.textContent = `Cập nhật: ${data.updated_at || "--"} • Phiên dữ liệu: ${ma.asof || "--"} • Thống kê trên ${ma.n_stocks || 0} mã thanh khoản`;
  }

  const cards = document.getElementById("mkt-index-cards");
  const idxMap = data.indices || {};
  const deriv = data.derivatives || {};
  const f1m = deriv.vn30f1m || null;
  let html = "";

  ["VNINDEX", "VN30"].forEach(sym => {
    const d = idxMap[sym];
    if (!d) return;
    const activeCls = selectedMarketIndex === sym ? " mkt-card-active" : "";
    const chgCls = _toneCls(d.change_pct);
    const signPts = d.change_pts > 0 ? `+${d.change_pts.toFixed(2)}` : d.change_pts.toFixed(2);
    const badgeCls = d.trend_tone === "up" ? "mkt-badge-up" : (d.trend_tone === "down" ? "mkt-badge-down" : "mkt-badge-neu");
    const helpKey = sym === "VNINDEX" ? "mkt-vnindex" : "mkt-vn30";
    html += `
      <div class="rank-card mkt-idx-card${activeCls}" data-pick-idx="${sym}" data-help="${helpKey}" tabindex="0">
        <div class="mkt-idx-head">
          <div>
            <div class="mkt-idx-sym">${escapeHtml(sym === "VNINDEX" ? "VN-Index" : "VN30")} <span class="help-dot" aria-hidden="true">?</span></div>
            <div class="mkt-idx-name">${escapeHtml(d.name_vi || "")}</div>
          </div>
          <span class="mkt-badge ${badgeCls}">${escapeHtml(d.trend_vi || "")}</span>
        </div>
        <div class="mkt-idx-price-row">
          <span class="mkt-idx-val ${chgCls}">${Number(d.close).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          <span class="mkt-idx-chg ${chgCls}">${signPts} (${_fmtSignedPct(d.change_pct)})</span>
        </div>
        <div class="mkt-stat-grid">
          <div class="mkt-stat"><span>5 phiên</span><b class="${_toneCls(d.ret_5d_pct)}">${_fmtSignedPct(d.ret_5d_pct)}</b></div>
          <div class="mkt-stat"><span>20 phiên</span><b class="${_toneCls(d.ret_20d_pct)}">${_fmtSignedPct(d.ret_20d_pct)}</b></div>
          <div class="mkt-stat"><span>So với MA20</span><b class="${_toneCls(d.dist_ma20_pct)}">${_fmtSignedPct(d.dist_ma20_pct)}</b></div>
          <div class="mkt-stat"><span>So với MA50</span><b class="${_toneCls(d.dist_ma50_pct)}">${_fmtSignedPct(d.dist_ma50_pct)}</b></div>
          <div class="mkt-stat"><span>RSI (14)</span><b>${d.rsi14 != null ? d.rsi14 : "--"}</b></div>
          <div class="mkt-stat"><span>Vị trí 60p</span><b>${d.pos_60d_pct != null ? `${d.pos_60d_pct}%` : "--"}</b></div>
        </div>
      </div>`;
  });

  const fPxRaw = f1m ? (f1m.matched_price || f1m.price) : ((idxMap.VN30F1M || {}).close);
  const fPx = fPxRaw ? Number(fPxRaw).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "--";
  const fBasis = f1m && f1m.basis_pts != null ? `${f1m.basis_pts > 0 ? "+" : ""}${Number(f1m.basis_pts).toFixed(1)}đ (${_fmtSignedPct(f1m.basis_pct)})` : "--";
  const lockCls = deriv.profit_lock_armed ? "mkt-badge-down" : "mkt-badge-up";
  const lockTxt = deriv.profit_lock_armed ? "🛡️ Khóa lãi V21: ĐANG BẬT" : "✅ Khóa lãi V21: Để lãi chạy";
  const cal = deriv.calendar || {};
  const expTxt = cal.days_to_expiry != null ? `Còn ${cal.days_to_expiry} ngày tới đáo hạn (${cal.next_expiry_date || "--"})` : "";
  const f1mActiveCls = selectedMarketIndex === "VN30F1M" ? " mkt-card-active" : "";
  html += `
    <div class="rank-card mkt-idx-card${f1mActiveCls}" data-pick-idx="VN30F1M" data-help="mkt-vn30f1m" tabindex="0">
      <div class="mkt-idx-head">
        <div>
          <div class="mkt-idx-sym">VN30F1M <span class="help-dot" aria-hidden="true">?</span></div>
          <div class="mkt-idx-name">Hợp đồng tương lai &amp; Khóa lãi V21</div>
        </div>
        <span class="mkt-badge ${lockCls}">${lockTxt}</span>
      </div>
      <div class="mkt-idx-price-row">
        <span class="mkt-idx-val">${fPx}</span>
        <span class="mkt-idx-chg ${_toneCls(f1m ? f1m.basis_pts : null)}">Chênh lệch: ${fBasis}</span>
      </div>
      <div class="mkt-stat-grid">
        <div class="mkt-stat"><span>Lệch chuẩn 20p</span><b class="${deriv.profit_lock_armed ? "color-down" : "color-up"}">${deriv.basis_z20 != null ? `${deriv.basis_z20 > 0 ? "+" : ""}${deriv.basis_z20}` : "--"}</b></div>
        <div class="mkt-stat"><span>Basis TB 5p</span><b>${deriv.basis_ma5_pct != null ? _fmtSignedPct(deriv.basis_ma5_pct) : "--"}</b></div>
        <div class="mkt-stat"><span>USD/VND 20p</span><b class="${ma.usdvnd_ret20_pct > 0.5 ? "color-down" : ""}">${_fmtSignedPct(ma.usdvnd_ret20_pct)}</b></div>
        <div class="mkt-stat"><span>Căng thẳng sập</span><b class="${ma.crash_stress >= 0.8 ? "color-down" : "color-up"}">${ma.crash_stress != null ? `${Math.round(ma.crash_stress * 100)}%` : "--"}</b></div>
      </div>
      <div class="mkt-note-sm">${escapeHtml(deriv.profit_lock_note_vi || "")}${expTxt ? ` • ${escapeHtml(expTxt)}` : ""}</div>
    </div>`;

  if (cards) {
    cards.innerHTML = html;
    cards.querySelectorAll("[data-pick-idx]").forEach(el => {
      el.addEventListener("click", () => {
        const idx = el.getAttribute("data-pick-idx");
        selectedMarketIndex = idx;
        document.querySelectorAll(".mkt-sw-btn").forEach(b => b.classList.toggle("active", b.getAttribute("data-index") === idx));
        cards.querySelectorAll("[data-pick-idx]").forEach(c => c.classList.toggle("mkt-card-active", c.getAttribute("data-pick-idx") === idx));
        renderMarketChart(idx);
      });
    });
  }

  const avgBox = document.getElementById("mkt-avg-card");
  if (avgBox) {
    const regCls = ma.regime_tone === "up" ? "mkt-badge-up" : (ma.regime_tone === "down" ? "mkt-badge-down" : "mkt-badge-neu");
    const slotTxt = ma.recommended_slot_pct === 12
      ? "12% vốn/mã (phòng thủ cao)"
      : "20% vốn/mã (tối đa 5 mã)";
    avgBox.style.display = "block";
    avgBox.innerHTML = `
      <div class="mkt-avg-head">
        <div class="mkt-avg-title">📊 Mặt Bằng Trung Bình Toàn Thị Trường (${ma.n_stocks || 0} mã thanh khoản)</div>
        <span class="mkt-badge ${regCls}">${escapeHtml(ma.regime_label_vi || "")}</span>
      </div>
      <div class="mkt-breadth-bar" title="Tỷ lệ mã tăng / tham chiếu / giảm phiên gần nhất">
        <div class="mkt-b-up" style="width:${ma.pct_up || 0}%"></div>
        <div class="mkt-b-flat" style="width:${ma.pct_flat || 0}%"></div>
        <div class="mkt-b-dn" style="width:${ma.pct_down || 0}%"></div>
      </div>
      <div class="mkt-breadth-legend">
        <span class="color-up">▲ Phiên gần nhất Tăng: <b>${ma.cnt_up || 0}</b> (${ma.pct_up || 0}%${ma.cnt_ceil ? ` • Trần: ${ma.cnt_ceil}` : ""})</span>
        <span class="color-ref">■ Tham chiếu: <b>${ma.cnt_flat || 0}</b> (${ma.pct_flat || 0}%)</span>
        <span class="color-down">▼ Giảm: <b>${ma.cnt_down || 0}</b> (${ma.pct_down || 0}%${ma.cnt_floor ? ` • Sàn: ${ma.cnt_floor}` : ""})</span>
      </div>
      <div class="mkt-avg-kpis">
        <div class="mkt-avg-kpi" data-help="mkt-breadth" tabindex="0">
          <div class="mkt-k-lbl">Trên MA20 / MA50 <span class="help-dot" aria-hidden="true">?</span></div>
          <div class="mkt-k-val">${ma.breadth_ma20_pct != null ? `${ma.breadth_ma20_pct}%` : "--"} / ${ma.breadth_ma50_pct != null ? `${ma.breadth_ma50_pct}%` : "--"}</div>
        </div>
        <div class="mkt-avg-kpi" data-help="mkt-ret-avg" tabindex="0">
          <div class="mkt-k-lbl">TB Toàn Sàn (1p / 5p / 20p) <span class="help-dot" aria-hidden="true">?</span></div>
          <div class="mkt-k-val">
            <span class="${_toneCls(ma.avg_ret1_pct)}">${_fmtSignedPct(ma.avg_ret1_pct)}</span> /
            <span class="${_toneCls(ma.avg_ret5_pct)}">${_fmtSignedPct(ma.avg_ret5_pct)}</span> /
            <span class="${_toneCls(ma.avg_ret20_pct)}">${_fmtSignedPct(ma.avg_ret20_pct)}</span>
          </div>
        </div>
        <div class="mkt-avg-kpi" data-help="mkt-green-avg" tabindex="0">
          <div class="mkt-k-lbl">TB Đóng Xanh / Tham chiếu / Đỏ (20p) <span class="help-dot" aria-hidden="true">?</span></div>
          <div class="mkt-k-val"><span class="color-up">${ma.avg20_pct_up != null ? `${ma.avg20_pct_up}%` : "--"}</span> xanh • <span class="color-ref">${ma.avg20_pct_flat != null ? `${ma.avg20_pct_flat}%` : "--"}</span> TC • <span class="color-down">${ma.avg20_pct_down != null ? `${ma.avg20_pct_down}%` : "--"}</span> đỏ</div>
          <div class="mkt-k-sub">${ma.avg_p_up_1d != null
            ? `Dự báo TB Tăng 1p: <b>${ma.avg_p_up_1d}%</b>${ma.avg_p_up_5d != null ? ` • 5p: <b>${ma.avg_p_up_5d}%</b>` : ""} (${ma.n_scored || 0} mã)`
            : `TB dự báo mô hình: đang chờ đủ ≥50 mã (mới quét ${ma.n_scored || 0} mã) — dùng tỷ lệ xanh thực tế 20p ở trên`}</div>
        </div>
        <div class="mkt-avg-kpi" data-help="mkt-atr-slot" tabindex="0">
          <div class="mkt-k-lbl">Biến động TB (ATR) • Tỷ trọng chuẩn <span class="help-dot" aria-hidden="true">?</span></div>
          <div class="mkt-k-val">${ma.avg_atr_pct != null ? `${ma.avg_atr_pct}%/p` : "--"} • ${slotTxt}</div>
        </div>
      </div>
      ${ma.market_note_vi ? `<div class="mkt-ai-note">🌍 ${escapeHtml(ma.market_note_vi)}</div>` : ""}
    `;
  }

  renderMarketChart(selectedMarketIndex);
}

function renderMarketChart(sym) {
  if (!marketOverviewData || !marketOverviewData.indices) return;
  const d = marketOverviewData.indices[sym] || marketOverviewData.indices.VNINDEX || marketOverviewData.indices.VN30 || marketOverviewData.indices.VN30F1M;
  if (!d || !d.candles || !d.candles.length) return;
  const titleEl = document.getElementById("mkt-chart-title");
  const metaEl = document.getElementById("mkt-chart-meta");
  const dispName = d.symbol === "VNINDEX" ? "VN-Index" : d.symbol;
  if (titleEl) titleEl.textContent = `📈 Biểu đồ ${dispName} (6 tháng gần nhất • kèm MA20 & MA50)`;
  if (metaEl) metaEl.textContent = `MA20: ${d.ma20 != null ? d.ma20.toLocaleString("vi-VN") : "--"} • MA50: ${d.ma50 != null ? d.ma50.toLocaleString("vi-VN") : "--"} • Đỉnh/Đáy 60p: ${d.high_60d} / ${d.low_60d}`;

  const cs = d.candles;
  const dates = cs.map(x => x.time);
  const volColors = cs.map(x => x.close >= x.open ? "rgba(34,197,94,0.45)" : "rgba(239,68,68,0.45)");
  const traces = [
    {
      x: dates, open: cs.map(x => x.open), high: cs.map(x => x.high),
      low: cs.map(x => x.low), close: cs.map(x => x.close),
      type: "candlestick", name: d.symbol,
      increasing: { line: { color: "#22c55e" } },
      decreasing: { line: { color: "#ef4444" } },
      xaxis: "x", yaxis: "y"
    },
    {
      x: dates, y: cs.map(x => x.ma20), type: "scatter", mode: "lines",
      name: "MA20", line: { color: "#38bdf8", width: 1.7 }, xaxis: "x", yaxis: "y"
    },
    {
      x: dates, y: cs.map(x => x.ma50), type: "scatter", mode: "lines",
      name: "MA50", line: { color: "#f59e0b", width: 1.7 }, xaxis: "x", yaxis: "y"
    },
    {
      x: dates, y: cs.map(x => x.volume), type: "bar", name: "Khối lượng",
      marker: { color: volColors }, xaxis: "x", yaxis: "y2", showlegend: false
    }
  ];
  const layout = {
    dragmode: "zoom",
    margin: { l: 52, r: 28, t: 28, b: 30 },
    showlegend: true,
    legend: { orientation: "h", y: 1.07, x: 1, xanchor: "right", font: { color: "#cbd5e1" } },
    paper_bgcolor: "#182030",
    plot_bgcolor: "#121824",
    grid: { rows: 2, columns: 1, pattern: "independent", roworder: "top to bottom" },
    xaxis: { rangeslider: { visible: false }, type: "category", color: "#94a3b8", gridcolor: "#1e293b", nticks: 10 },
    yaxis: { domain: [0.25, 1], color: "#94a3b8", gridcolor: "#1e293b", title: "Điểm" },
    yaxis2: { domain: [0, 0.20], color: "#94a3b8", gridcolor: "#1e293b", title: "KL" }
  };
  if (typeof Plotly !== "undefined") {
    _ensurePlotlyViLocale();
    Plotly.react("plotly-market-chart", traces, layout, { responsive: true, displayModeBar: false, locale: "vi" });
  }
}

// =========================================================================
// V25 Interactive Horizontal Price-Reachability Horizon Graph
// =========================================================================
const _REACH_ZONE_COLORS = {
  floor: "#06b6d4",
  down: "#ef4444",
  ref: "#eab308",
  up: "#22c55e",
  ceil: "#d946ef",
};

function _fmtReachInspHtml(bar, nr, plain) {
  const is30m = nr && nr.session_mode === "intraday_30m" && nr.has_today_trades;
  const isIntra = nr && nr.session_mode === "intraday" && nr.has_today_trades;
  const refPrice = Number(nr.ref_price || 0);
  const curPrice = Number(nr.current_price || refPrice);
  const zCls = `z-${bar.zone || "ref"}`;
  const sign = bar.pct_vs_ref > 0 ? "+" : "";
  const pctStr = `${sign}${Number(bar.pct_vs_ref || 0).toFixed(1)}%`;

  if (is30m) {
    const hMin = Number(nr.horizon_minutes || 30);
    const curSign = (bar.pct_vs_cur || 0) > 0 ? "+" : "";
    const curPctStr = bar.pct_vs_cur != null ? `${curSign}${Number(bar.pct_vs_cur).toFixed(2)}% so với hiện tại` : "";
    const statusTag = bar.is_current
      ? `<span class="fc-reach-insp-tag">● Giá hiện tại</span>`
      : (bar.already_touched ? `<span class="fc-reach-insp-tag tag-seen">✓ Đã chạm hôm nay</span>` : "");
    const loLbl = bar.price < curPrice - 0.5
      ? `<span>Khớp <b>Mua LO</b> trong ${hMin}p tới: <b style="color:#4ade80">${bar.buy_fill_pct}%</b></span>`
      : (bar.price > curPrice + 0.5
        ? `<span>Khớp <b>Bán LO</b> trong ${hMin}p tới: <b style="color:#f0abfc">${bar.sell_fill_pct}%</b></span>`
        : `<span>Đặt <b>Mua/Bán LO</b> mức này khớp ngay quanh giá hiện tại</span>`);
    return `
      <span class="fc-reach-insp-px ${zCls}">${plain(bar.price)}đ <small>(${pctStr} TC${curPctStr ? ` · ${curPctStr}` : ""})</small></span>
      ${statusTag}
      <span class="fc-reach-insp-main">Trong ${hMin} phút tới chạm mức này: ${bar.touch_pct}%</span>
      ${loLbl}
      <span>Giá sau ${hMin}p quanh mức này: <b>${bar.close_prob_pct}%</b></span>
    `;
  }

  if (isIntra) {
    const statusTag = bar.is_current
      ? `<span class="fc-reach-insp-tag">● Giá hiện tại</span>`
      : (bar.already_touched ? `<span class="fc-reach-insp-tag tag-seen">✓ Đã chạm trong phiên</span>` : "");
    const loLbl = bar.price < curPrice - 0.5
      ? `<span>Khớp <b>Mua LO</b> còn lại hôm nay: <b style="color:#4ade80">${bar.buy_fill_pct}%</b></span>`
      : (bar.price > curPrice + 0.5
        ? `<span>Khớp <b>Bán LO</b> còn lại hôm nay: <b style="color:#f0abfc">${bar.sell_fill_pct}%</b></span>`
        : `<span>Đặt <b>Mua/Bán LO</b> mức này khớp ngay quanh giá hiện tại</span>`);
    const touchLbl = bar.zone === "ref"
      ? "Còn lại hôm nay chạm lại TC"
      : "Từ giờ đến kết phiên chạm mức này";
    return `
      <span class="fc-reach-insp-px ${zCls}">${plain(bar.price)}đ <small>(${pctStr})</small></span>
      ${statusTag}
      <span class="fc-reach-insp-main">${touchLbl}: ${bar.touch_pct}%</span>
      ${loLbl}
      <span>Đóng cửa hôm nay quanh mức này: <b>${bar.close_prob_pct}%</b></span>
    `;
  }

  const loLbl = bar.price < refPrice
    ? `<span>Khớp lệnh <b>Mua LO</b>: <b style="color:#4ade80">${bar.buy_fill_pct}%</b></span>`
    : (bar.price > refPrice
      ? `<span>Khớp lệnh <b>Bán LO</b>: <b style="color:#f0abfc">${bar.sell_fill_pct}%</b></span>`
      : `<span>Mở gáp vượt lên luôn: <b style="color:#4ade80">${Math.max(0, 100 - Number(bar.buy_fill_pct || 0)).toFixed(1)}%</b> • Mở gáp rơi dưới luôn: <b style="color:#f87171">${Math.max(0, 100 - Number(bar.sell_fill_pct || 0)).toFixed(1)}%</b></span>`);
  const touchLbl = bar.zone === "ref" ? "Phiên mai chạm lại tham chiếu" : "Chạm trong phiên";
  return `
    <span class="fc-reach-insp-px ${zCls}">${plain(bar.price)}đ <small>(${pctStr})</small></span>
    <span class="fc-reach-insp-main">${touchLbl}: ${bar.touch_pct}%</span>
    ${loLbl}
    <span>Đóng cửa quanh mức này: <b>${bar.close_prob_pct}%</b></span>
  `;
}

function renderNextDayReachCard(nr, plain, opts) {
  const o = opts || {};
  const has30m = Boolean(o.has30m != null ? o.has30m : (nr && nr.session_mode === "intraday" && nr.reach_30m && Array.isArray(nr.reach_30m.bars) && nr.reach_30m.bars.length >= 3));
  const hasNextPreview = Boolean(o.hasNextPreview != null ? o.hasNextPreview : (nr && nr.session_mode === "intraday" && nr.next_session_preview && Array.isArray(nr.next_session_preview.bars) && nr.next_session_preview.bars.length >= 3));
  const sessionTab = o.sessionTab || (nr && nr.session_mode === "intraday_30m" ? "30m" : "today");
  const viewMode = o.viewMode || "chart";
  const bars = (nr && nr.bars) || [];
  if (!bars.length) return "";
  const is30m = nr.session_mode === "intraday_30m";
  const isIntra = nr.session_mode === "intraday" || is30m;
  const isPreview = Boolean(!isIntra && nr.is_intraday_preview);
  const hasTrades = Boolean(isIntra && nr.has_today_trades);
  const tone = nr.skew_tone === "up" ? "tone-up" : (nr.skew_tone === "down" ? "tone-down" : "tone-neutral");

  // SVG coordinate geometry (responsive viewBox)
  const W = 760, H = 212;
  const padL = 38, padR = 16, padT = 34, padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const n = bars.length;
  const stepX = plotW / n;
  const barW = Math.max(8, Math.min(28, stepX * 0.68));
  const yOf = (pct) => padT + plotH * (1 - Math.max(0, Math.min(100, Number(pct || 0))) / 100);
  const cxOf = (i) => padL + (i + 0.5) * stepX;

  // Find ref bar index (only if ref lies inside the visible window!), current price bar index, and mode bar index
  let refIdx = -1, refBest = Infinity, modeIdx = 0, modeBest = -1, curIdx = -1, curBest = Infinity;
  const minBarPx = Number(bars[0].price);
  const maxBarPx = Number(bars[n - 1].price);
  const refInWindow = (nr.ref_price >= minBarPx - 1e-3 && nr.ref_price <= maxBarPx + 1e-3);
  bars.forEach((b, i) => {
    if (refInWindow) {
      const d = Math.abs(b.price - nr.ref_price);
      if (d < refBest) { refBest = d; refIdx = i; }
    }
    if (b.touch_pct > modeBest) { modeBest = b.touch_pct; modeIdx = i; }
    if (hasTrades && nr.current_price != null) {
      const dc = Math.abs(b.price - nr.current_price);
      if (dc < curBest) { curBest = dc; curIdx = i; }
    }
  });
  const refX = refIdx >= 0 ? cxOf(refIdx) : -1;
  const curX = curIdx >= 0 ? cxOf(curIdx) : (refX >= 0 ? refX : cxOf(modeIdx));
  const defaultIdx = (hasTrades && curIdx >= 0) ? curIdx : modeIdx;

  // Horizontal probability gridlines & subtle horizon tier bands (25%, 50%, 75%)
  const gridSvg = [25, 50, 75, 100].map(g => {
    const y = yOf(g).toFixed(1);
    const dash = g === 50 ? 'stroke-dasharray="4,3" stroke="rgba(148,163,184,0.34)"' : 'stroke-dasharray="2,4" stroke="rgba(148,163,184,0.16)"';
    return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" ${dash} stroke-width="1"/>
      <text x="${padL - 6}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end" fill="#64748b" font-size="10.5" font-weight="600">${g}%</text>`;
  }).join("");

  // Already-traded intraday range highlight bar along the bottom of the plot
  let seenBandSvg = "";
  if (hasTrades && nr.day_low != null && nr.day_high != null) {
    let sLo = -1, sHi = -1;
    bars.forEach((b, i) => {
      if (b.already_touched) {
        if (sLo < 0) sLo = i;
        sHi = i;
      }
    });
    if (sLo >= 0 && sHi >= sLo) {
      const x1 = (cxOf(sLo) - barW * 0.55).toFixed(1);
      const wSeen = Math.max(barW, cxOf(sHi) - cxOf(sLo) + barW * 1.1).toFixed(1);
      const ySeen = (yOf(0) + 2).toFixed(1);
      seenBandSvg = `<rect x="${x1}" y="${ySeen}" width="${wSeen}" height="5" rx="2.5" fill="rgba(56, 189, 248, 0.55)"/>`;
    }
  }

  // Smooth horizon area polygon + top curve polyline (split at curIdx for 30m zoomed view or refIdx for full-day!)
  const ptsAll = bars.map((b, i) => `${cxOf(i).toFixed(1)},${yOf(b.touch_pct).toFixed(1)}`);
  const baseY = yOf(0).toFixed(1);
  const splitIdx = is30m ? (curIdx >= 0 ? curIdx : Math.floor(n / 2)) : (refIdx >= 0 ? refIdx : Math.floor(n / 2));
  const splitX = cxOf(splitIdx);
  const dnPts = bars.slice(0, splitIdx + 1).map((b, i) => `${cxOf(i).toFixed(1)},${yOf(b.touch_pct).toFixed(1)}`);
  const upPts = bars.slice(splitIdx).map((b, k) => `${cxOf(splitIdx + k).toFixed(1)},${yOf(b.touch_pct).toFixed(1)}`);
  const dnArea = dnPts.length >= 2
    ? `<polygon points="${cxOf(0).toFixed(1)},${baseY} ${dnPts.join(" ")} ${splitX.toFixed(1)},${baseY}" fill="url(#reachGradDn)" opacity="0.55"/>`
    : "";
  const upArea = upPts.length >= 2
    ? `<polygon points="${splitX.toFixed(1)},${baseY} ${upPts.join(" ")} ${cxOf(n - 1).toFixed(1)},${baseY}" fill="url(#reachGradUp)" opacity="0.55"/>`
    : "";
  const curveLine = `<polyline points="${ptsAll.join(" ")}" fill="none" stroke="rgba(226,232,240,0.68)" stroke-width="1.6" stroke-linejoin="round"/>`;

  // Discrete interactive horizon columns (bar rects + x-axis ticks; top % labels painted last on top)
  const labelStride = Math.max(1, Math.ceil(n / 7));
  const topLabelParts = [];
  const barsSvg = bars.map((b, i) => {
    const cx = cxOf(i);
    const x = cx - barW / 2;
    const y = yOf(b.touch_pct);
    const h = Math.max(2, yOf(0) - y);
    const col = _REACH_ZONE_COLORS[b.zone] || "#60a5fa";
    const op = b.touch_pct >= 75 ? 0.96 : (b.touch_pct >= 50 ? 0.84 : (b.touch_pct >= 25 ? 0.64 : 0.42));
    const isPeakLbl = (i === modeIdx) || (hasTrades && i === curIdx);
    const showTopPct = (
      i === 0 || i === n - 1 || i === modeIdx || (refIdx >= 0 && i === refIdx) || (hasTrades && i === curIdx)
      || (is30m && curIdx >= 0 && Math.abs(i - curIdx) <= 2)
      || (i % Math.max(2, Math.floor(n / 6)) === 0 && Math.abs(i - modeIdx) > 1 && (refIdx < 0 || Math.abs(i - refIdx) > 1) && (!hasTrades || Math.abs(i - curIdx) > 1))
    );
    if (showTopPct) {
      topLabelParts.push(`<text x="${cx.toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" fill="${(hasTrades && i === curIdx) ? "#7dd3fc" : (i === modeIdx ? "#facc15" : "#cbd5e1")}" stroke="#0c1220" stroke-width="4" stroke-linejoin="round" paint-order="stroke" font-size="${isPeakLbl ? "11" : "10"}" font-weight="${isPeakLbl ? "800" : "700"}">${Math.round(b.touch_pct)}%</text>`);
    }
    const showTick = (i === 0 || i === n - 1 || (refIdx >= 0 && i === refIdx) || (hasTrades && i === curIdx) || (i % labelStride === 0 && (refIdx < 0 || Math.abs(i - refIdx) > 1) && (!hasTrades || Math.abs(i - curIdx) > 1) && i < n - 1));
    const tickCol = (hasTrades && i === curIdx)
      ? "#7dd3fc"
      : (b.zone === "floor" ? "#06b6d4" : (b.zone === "ceil" ? "#d946ef" : (b.zone === "ref" ? "#facc15" : "#94a3b8")));
    const xLbl = showTick
      ? `<text x="${cx.toFixed(1)}" y="${(H - 10).toFixed(1)}" text-anchor="middle" fill="${tickCol}" font-size="10.5" font-weight="${(i === 0 || i === n - 1 || i === refIdx || (hasTrades && i === curIdx)) ? "800" : "600"}">${plain(b.price)}</text>`
      : "";
    const activeCls = i === defaultIdx ? " is-active" : "";
    const isRefBar = (refIdx >= 0 && i === refIdx) || b.zone === "ref";
    const refHelpAttr = isRefBar ? ' data-help="fc-reach-ref" tabindex="0" style="cursor:pointer;"' : "";
    return `<g class="fc-reach-bar-hit${activeCls}" data-reach-idx="${i}"${refHelpAttr}>
      <rect x="${(cx - stepX / 2).toFixed(1)}" y="${padT}" width="${stepX.toFixed(1)}" height="${plotH}" fill="transparent"/>
      <rect class="fc-reach-bar-rect" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${col}" fill-opacity="${op}"/>
      ${xLbl}
    </g>`;
  }).join("");
  const barTopLabelsSvg = `<g pointer-events="none">${topLabelParts.join("")}</g>`;

  // Reference vertical marker (when inside window) + Live Current Price marker + Order LO vertical pins
  const refLineSvg = refX >= 0
    ? `<line x1="${refX.toFixed(1)}" y1="${padT}" x2="${refX.toFixed(1)}" y2="${baseY}" stroke="#eab308" stroke-width="1.3" stroke-dasharray="3,3" opacity="0.85" pointer-events="none"/>`
    : "";
  let curLineSvg = "";
  if (hasTrades && curIdx >= 0) {
    const curBarTop = yOf(bars[curIdx].touch_pct);
    const curLblTop = (curBarTop - 6) - 11;
    const curUpperLine = (curLblTop - 4 > 14)
      ? `<line x1="${curX.toFixed(1)}" y1="12" x2="${curX.toFixed(1)}" y2="${(curLblTop - 4).toFixed(1)}" stroke="#38bdf8" stroke-width="1.5" stroke-dasharray="3,2" opacity="0.9"/>`
      : "";
    curLineSvg = `<g pointer-events="none">
        ${curUpperLine}
        <line x1="${curX.toFixed(1)}" y1="${curBarTop.toFixed(1)}" x2="${curX.toFixed(1)}" y2="${baseY}" stroke="#38bdf8" stroke-width="1.6" stroke-dasharray="4,2" opacity="0.95"/>
        <circle cx="${curX.toFixed(1)}" cy="8" r="3.5" fill="#38bdf8" stroke="#0f172a" stroke-width="1.2"/>
      </g>`;
  }

  const markers = nr.order_markers || [];
  const mkPinsSvg = markers.map(m => {
    if (m.price < minBarPx - 1e-3 || m.price > maxBarPx + 1e-3) return "";
    let mx = curX;
    for (let i = 0; i < n - 1; i++) {
      if (m.price >= bars[i].price && m.price <= bars[i + 1].price) {
        const frac = (m.price - bars[i].price) / Math.max(bars[i + 1].price - bars[i].price, 1e-6);
        mx = cxOf(i) + frac * stepX;
        break;
      }
    }
    const mc = m.kind === "buy" ? "#4ade80" : "#f0abfc";
    return `<g pointer-events="none">
      <line x1="${mx.toFixed(1)}" y1="12" x2="${mx.toFixed(1)}" y2="${baseY}" stroke="${mc}" stroke-width="1.4" stroke-dasharray="2,2" opacity="0.88"/>
      <circle cx="${mx.toFixed(1)}" cy="8" r="3.2" fill="${mc}" stroke="#0f172a" stroke-width="1"/>
    </g>`;
  }).join("");

  // Immediate-Action Quick LO Fill Strip for 30m view (-1/-2 tick Buy LO & +1/+2 tick Sell LO!)
  let quick30mHtml = "";
  if (is30m) {
    const hMin = Number(nr.horizon_minutes || 30);
    const qItems = [];
    if (nr.buy_1tick_px != null) qItems.push(`<span class="fc-reach-mk mk-buy">Mua LO -1 bước: <b>${plain(nr.buy_1tick_px)}đ</b> (~${nr.buy_1tick_fill_pct}% khớp ${hMin}p)</span>`);
    if (nr.buy_2tick_px != null) qItems.push(`<span class="fc-reach-mk mk-buy mk-soft">Mua LO -2 bước: <b>${plain(nr.buy_2tick_px)}đ</b> (~${nr.buy_2tick_fill_pct}% khớp ${hMin}p)</span>`);
    if (nr.sell_1tick_px != null) qItems.push(`<span class="fc-reach-mk mk-sell">Bán LO +1 bước: <b>${plain(nr.sell_1tick_px)}đ</b> (~${nr.sell_1tick_fill_pct}% khớp ${hMin}p)</span>`);
    if (nr.sell_2tick_px != null) qItems.push(`<span class="fc-reach-mk mk-sell mk-soft">Bán LO +2 bước: <b>${plain(nr.sell_2tick_px)}đ</b> (~${nr.sell_2tick_fill_pct}% khớp ${hMin}p)</span>`);
    if (qItems.length) {
      quick30mHtml = `<div class="fc-reach-markers fc-reach-quick30">${qItems.join("")}</div>`;
    }
  }

  const markerWhen = is30m ? `trong ${nr.horizon_minutes || 30}p tới` : (isIntra ? "còn lại hôm nay" : "phiên tới");
  const markerChipsHtml = markers.length
    ? `<div class="fc-reach-markers">${markers.map(m => {
        const cls = m.kind === "buy" ? "mk-buy" : "mk-sell";
        const verb = m.kind === "buy" ? "khớp Mua LO" : "khớp Bán LO";
        return `<span class="fc-reach-mk ${cls}">${escapeHtml(m.label)}: <b>${plain(m.price)}đ</b> (~${m.fill_pct}% ${verb} ${markerWhen})</span>`;
      }).join("")}</div>`
    : "";

  // Horizontal bar table view (alternative clean ladder view)
  const tableRowsHtml = bars.slice().reverse().map(b => {
    const col = _REACH_ZONE_COLORS[b.zone] || "#60a5fa";
    const sign = b.pct_vs_ref > 0 ? "+" : "";
    const rowCls = (hasTrades && b.is_current) ? " is-cur" : (b.zone === "ref" ? " is-ref" : "");
    const refRowHelp = b.zone === "ref" ? ' data-help="fc-reach-ref" tabindex="0" style="cursor:pointer;"' : "";
    const seenMark = (hasTrades && b.already_touched && !b.is_current) ? " ✓" : ((hasTrades && b.is_current) ? " ●" : "");
    return `<div class="fc-reach-row${rowCls}"${refRowHelp}>
      <span class="fc-reach-row-px" style="color:${col}">${plain(b.price)}${seenMark}</span>
      <span class="fc-reach-row-pct">${sign}${Number(b.pct_vs_ref || 0).toFixed(1)}%</span>
      <div class="fc-reach-row-track"><div class="fc-reach-row-fill" style="width:${Math.min(100, b.touch_pct)}%;background:${col}"></div></div>
      <span class="fc-reach-row-val">${b.touch_pct}%</span>
    </div>`;
  }).join("");

  const c50Txt = nr.core50_low === nr.core50_high
    ? `${plain(nr.core50_low)}đ`
    : `${plain(nr.core50_low)} – ${plain(nr.core50_high)}đ`;
  const hMin = Number(nr.horizon_minutes || 30);
  const phaseCls = is30m
    ? " phase-30m"
    : (nr.session_phase === "LUNCH" ? " phase-lunch" : (nr.session_phase === "ATC" ? " phase-atc" : ""));
  const livePillHtml = is30m
    ? `<span class="fc-reach-live-pill${phaseCls}"><span class="fc-reach-live-dot"></span>${escapeHtml(nr.window_label_vi || `${hMin} phút tới`)}</span>${nr.is_zoomed ? `<span class="fc-reach-zoom-pill">Phóng to từng bước giá (${plain(nr.zoom_low)}–${plain(nr.zoom_high)}đ)</span>` : ""}`
    : (isIntra
      ? `<span class="fc-reach-live-pill${phaseCls}"><span class="fc-reach-live-dot"></span>${escapeHtml(nr.session_phase_vi || "Đang trong phiên")}</span>`
      : (isPreview
        ? `<span class="fc-reach-preview-pill">Tạm tính theo giá hiện tại</span>`
        : ""));
  const titleTxt = is30m
    ? `⚡ XÁC SUẤT CHẠM GIÁ ${hMin} PHÚT TỚI`
    : (isIntra ? "📊 XÁC SUẤT CHẠM GIÁ PHIÊN HÔM NAY" : "📊 XÁC SUẤT CHẠM GIÁ PHIÊN TỚI");
  const srcNote = is30m
    ? (nr.ob3_fused
      ? "Chuyên biệt 30 phút: chuỗi nến 5p gần nhất, nhịp khối lượng, VN-Index & sổ lệnh 3 mức trực tiếp"
      : "Chuyên biệt 30 phút: chuỗi nến 5p gần nhất, nhịp khối lượng, biên độ thực tế & VN-Index")
    : (isIntra
      ? "Cập nhật trực tiếp theo giá khớp, biên độ đã đi qua, khối lượng, VN-Index & thời gian còn lại hôm nay"
      : (isPreview
        ? "Ước tính cho phiên tới dựa trên giá khớp hiện tại; sẽ chốt lại chính xác khi hết phiên hôm nay"
        : (nr.stgcn_fused
          ? "Kết hợp lịch sử khớp lệnh, dòng tiền, thanh khoản & sổ lệnh 3 mức nhiều phút gần nhất"
          : "Kết hợp lịch sử khớp lệnh, vùng kẹp hàng, dòng tiền & thanh khoản thị trường")));

  const intraChipsHtml = hasTrades
    ? `<span class="fc-reach-chip chip-cur">Giá hiện tại: <b>${plain(nr.current_price)}đ</b></span>
       ${(!is30m && nr.day_low != null && nr.day_high != null) ? `<span class="fc-reach-chip chip-seen">Đã đi qua: <b>${plain(nr.day_low)} – ${plain(nr.day_high)}đ</b></span>` : ""}`
    : "";
  const flrExtra = (hasTrades && nr.floor_already_touched && !is30m) ? " · đã chạm" : "";
  const clExtra = (hasTrades && nr.ceil_already_touched && !is30m) ? " · đã chạm" : "";
  const refChipLbl = is30m
    ? `Chạm TC (${plain(nr.ref_price)})`
    : (isIntra ? `Chạm lại TC (${plain(nr.ref_price)})` : (nr.mode_price === nr.ref_price ? "Chạm lại tham chiếu" : "Đỉnh xác suất"));
  const refChipVal = isIntra ? `${nr.ref_touch_pct}%` : `${plain(nr.mode_price)}đ (${nr.mode_touch_pct}%)`;
  const closeLbl = is30m ? `Sau ${hMin}p so với hiện tại` : (isIntra ? "Đóng cửa hôm nay" : "Đóng cửa");
  const closeMedLbl = is30m ? `Giá dự kiến sau ${hMin}p` : (isIntra ? "Đóng cửa hôm nay dự kiến" : "Đóng cửa dự kiến");
  const splitValsHtml = is30m
    ? `<b style="color:#f87171">Giảm ${nr.p_down_30m ?? nr.close_down_pct}%</b> • <b style="color:#facc15">Đứng ${nr.p_flat_30m ?? nr.close_flat_pct ?? 0}%</b> • <b style="color:#4ade80">Tăng ${nr.p_up_30m ?? nr.close_up_pct}%</b>`
    : `<b style="color:#f87171">Đỏ ${nr.close_down_pct}%</b> • <b style="color:#facc15">Vàng ${nr.close_flat_pct ?? 0}%</b> • <b style="color:#4ade80">Xanh ${nr.close_up_pct}%</b>`;
  const footHint = is30m
    ? `💡 Tự động phóng to từng bước giá quanh <b>giá hiện tại</b> (đường xanh sáng) • Rê chuột vào từng cột để xem xác suất khớp Mua/Bán LO ngay trong <b>${hMin} phút tới</b>.`
    : (isIntra
      ? "💡 Vạch xanh dương dưới trục là vùng <b>đã đi qua hôm nay</b> • Đường xanh sáng là <b>giá hiện tại</b> • Rê chuột vào cột xem xác suất khớp LO phần còn lại."
      : "💡 Rê chuột hoặc chạm vào từng cột để xem xác suất khớp lệnh LO • Bấm hoặc rê giữ 5 giây vào <b>cột vàng</b> để xem giải thích mốc tham chiếu.");

  const showSessionTabs = has30m || hasNextPreview;
  const sessionTabsHtml = showSessionTabs
    ? `<div class="fc-reach-tabs fc-reach-session-tabs" role="tablist" aria-label="Chọn khung dự báo">
        ${has30m ? `<button type="button" class="fc-reach-tab fc-reach-tab-30m${sessionTab === "30m" ? " active" : ""}" data-reach-session="30m">⚡ 30 phút tới</button>` : ""}
        <button type="button" class="fc-reach-tab${sessionTab === "today" ? " active" : ""}" data-reach-session="today">Phiên hôm nay</button>
        ${hasNextPreview ? `<button type="button" class="fc-reach-tab${sessionTab === "next" ? " active" : ""}" data-reach-session="next">Phiên tới</button>` : ""}
      </div>`
    : "";

  return `<div class="fc-reach-box ${tone}${is30m ? " is-30m" : ""}" data-reach-root="1">
    <div class="fc-reach-head">
      <div class="fc-reach-title-wrap">
        <span data-help="fc-reach" tabindex="0" style="cursor:pointer;">${titleTxt} <span class="help-dot" aria-hidden="true">?</span></span>
        ${livePillHtml}
        <span class="fc-reach-skew ${tone}">${escapeHtml(nr.skew_vi || "")}</span>
      </div>
      <div class="fc-reach-controls">
        ${sessionTabsHtml}
        <div class="fc-reach-tabs">
          <button type="button" class="fc-reach-tab${viewMode === "chart" ? " active" : ""}" data-reach-mode="chart">Biểu đồ ngang</button>
          <button type="button" class="fc-reach-tab${viewMode === "table" ? " active" : ""}" data-reach-mode="table">Bảng mức giá</button>
        </div>
      </div>
    </div>
    <div class="fc-reach-stats">
      ${intraChipsHtml}
      <span class="fc-reach-chip chip-core">${is30m ? `Dễ chạm ≥50% (${hMin}p)` : (isIntra ? "Dễ chạm ≥50% (còn lại)" : "Dễ chạm ≥50%")}: <b>${c50Txt}</b></span>
      ${(nr.close_down_pct != null && nr.close_up_pct != null) ? `<span class="fc-reach-chip" data-help="fc-reach-close-split" tabindex="0" style="cursor:pointer;">${closeLbl}: ${splitValsHtml} <span class="help-dot" aria-hidden="true">?</span></span>` : ""}
      <span class="fc-reach-chip">${closeMedLbl}: <b>${plain(nr.close_median_price)}đ</b></span>
      <span class="fc-reach-chip chip-mode" data-help="fc-reach-ref" tabindex="0" style="cursor:pointer;">${refChipLbl}: <b>${refChipVal}</b> <span class="help-dot" aria-hidden="true">?</span></span>
      <span class="fc-reach-chip chip-flr">Sàn (${plain(nr.floor_price)}): <b>${nr.floor_touch_pct}%${flrExtra}</b></span>
      <span class="fc-reach-chip chip-cl">Trần (${plain(nr.ceiling_price)}): <b>${nr.ceil_touch_pct}%${clExtra}</b></span>
    </div>
    <div class="fc-reach-view-chart"${viewMode === "table" ? ' style="display:none;"' : ""}>
      <div class="fc-reach-svg-wrap">
        <svg class="fc-reach-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${is30m ? `Biểu đồ xác suất chạm giá ${hMin} phút tới` : (isIntra ? "Biểu đồ xác suất chạm giá phiên hôm nay" : "Biểu đồ xác suất chạm giá phiên tới")}">
          <defs>
            <linearGradient id="reachGradDn" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#ef4444" stop-opacity="0.42"/>
              <stop offset="65%" stop-color="#06b6d4" stop-opacity="0.16"/>
              <stop offset="100%" stop-color="#06b6d4" stop-opacity="0.02"/>
            </linearGradient>
            <linearGradient id="reachGradUp" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#22c55e" stop-opacity="0.42"/>
              <stop offset="65%" stop-color="#d946ef" stop-opacity="0.16"/>
              <stop offset="100%" stop-color="#d946ef" stop-opacity="0.02"/>
            </linearGradient>
          </defs>
          ${gridSvg}
          ${dnArea}${upArea}${curveLine}
          ${seenBandSvg}
          ${refLineSvg}
          ${barsSvg}
          ${curLineSvg}
          ${mkPinsSvg}
          ${barTopLabelsSvg}
        </svg>
      </div>
      <div class="fc-reach-inspector" data-reach-insp="1">${_fmtReachInspHtml(bars[defaultIdx], nr, plain)}</div>
    </div>
    <div class="fc-reach-view-table"${viewMode === "table" ? "" : ' style="display:none;"'}>
      <div class="fc-reach-table">${tableRowsHtml}</div>
    </div>
    ${quick30mHtml}
    ${markerChipsHtml}
    <div class="fc-reach-foot">
      <span>${footHint}</span>
      <span>${escapeHtml(srcNote)}</span>
    </div>
  </div>`;
}

function wireNextDayReachCard(rootEl, rootNr, plain, fcRef, state) {
  const has30m = Boolean(rootNr && rootNr.session_mode === "intraday" && rootNr.reach_30m && Array.isArray(rootNr.reach_30m.bars) && rootNr.reach_30m.bars.length >= 3);
  const hasNextPreview = Boolean(rootNr && rootNr.session_mode === "intraday" && rootNr.next_session_preview && Array.isArray(rootNr.next_session_preview.bars) && rootNr.next_session_preview.bars.length >= 3);
  const st = state || { sessionTab: has30m ? "30m" : "today", viewMode: "chart" };
  const activeNr = (has30m && st.sessionTab === "30m")
    ? rootNr.reach_30m
    : ((hasNextPreview && st.sessionTab === "next") ? rootNr.next_session_preview : rootNr);
  if (fcRef) fcRef._activeReach = activeNr;
  const box = rootEl.querySelector('[data-reach-root="1"]');
  if (!box || !activeNr || !Array.isArray(activeNr.bars)) return;
  const insp = box.querySelector('[data-reach-insp="1"]');
  const hits = Array.from(box.querySelectorAll(".fc-reach-bar-hit"));
  const setActive = (idx) => {
    const bar = activeNr.bars[idx];
    if (!bar) return;
    hits.forEach(el => el.classList.toggle("is-active", Number(el.dataset.reachIdx) === idx));
    if (insp) insp.innerHTML = _fmtReachInspHtml(bar, activeNr, plain);
  };
  hits.forEach(el => {
    const idx = Number(el.dataset.reachIdx);
    el.addEventListener("mouseenter", () => setActive(idx));
    el.addEventListener("click", () => setActive(idx));
  });
  const chartView = box.querySelector(".fc-reach-view-chart");
  const tableView = box.querySelector(".fc-reach-view-table");
  box.querySelectorAll(".fc-reach-tab[data-reach-mode]").forEach(btn => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.reachMode;
      st.viewMode = mode;
      box.querySelectorAll(".fc-reach-tab[data-reach-mode]").forEach(b => b.classList.toggle("active", b === btn));
      if (chartView) chartView.style.display = mode === "chart" ? "" : "none";
      if (tableView) tableView.style.display = mode === "table" ? "" : "none";
    });
  });
  if (has30m || hasNextPreview) {
    box.querySelectorAll(".fc-reach-tab[data-reach-session]").forEach(btn => {
      btn.addEventListener("click", () => {
        const nextTab = btn.dataset.reachSession;
        if (!nextTab || nextTab === st.sessionTab) return;
        st.sessionTab = nextTab;
        const targetNr = (has30m && nextTab === "30m")
          ? rootNr.reach_30m
          : ((hasNextPreview && nextTab === "next") ? rootNr.next_session_preview : rootNr);
        box.outerHTML = renderNextDayReachCard(targetNr, plain, {
          has30m,
          hasNextPreview,
          sessionTab: nextTab,
          viewMode: st.viewMode,
        });
        wireNextDayReachCard(rootEl, rootNr, plain, fcRef, st);
      });
    });
  }
}

