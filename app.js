/* ============================================================
   STATE
   ============================================================ */
const STATE_KEY = 'homefund_v1';

const defaultState = {
  shares: [],
  fxRate: null,
  audNzdRate: null,
  fxUpdated: null,
  employment: [],
  sideIncome: [],
  kiwisaver: {
    balance: 0,
    employeePct: 3,
    employerPct: 3,
    withdrawal: 0,
    contributions: []
  },
  bank: {
    name: '',
    balance: 0,         // manually entered starting balance
    ratePct: 5.0,
    accumulated: 0,     // auto-accumulated from pay logs
    allocations: []     // { id, payId, amount, date } — mirrors KS contributions
  },
  settings: {
    homePrice: 0,
    depositPct: 20,
    targetYear: new Date().getFullYear() + 2,
    // allocation sliders
    sharesRatePct: 20,   // % of weekly pay → shares portfolio
    homeRatePct: 20      // % of weekly pay → home savings (split 50/50: KS top-up + bank)
  }
};

let state = loadState();

function loadState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return JSON.parse(JSON.stringify(defaultState));
    const loaded = JSON.parse(raw);
    loaded.settings = Object.assign({}, defaultState.settings, loaded.settings);
    loaded.bank = Object.assign({}, defaultState.bank, loaded.bank || {});
    if (!loaded.bank.allocations) loaded.bank.allocations = [];
    if (!loaded.audNzdRate) loaded.audNzdRate = null;
    return loaded;
  } catch {
    return JSON.parse(JSON.stringify(defaultState));
  }
}

function saveState() {
  localStorage.setItem(STATE_KEY, JSON.stringify(state));
}

/* ============================================================
   UTILS
   ============================================================ */
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function nzd(amount) {
  if (amount == null || isNaN(amount)) return 'NZD 0.00';
  return 'NZD ' + Number(amount).toLocaleString('en-NZ', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function nzdRound(amount) {
  if (amount == null || isNaN(amount)) return 'NZD 0';
  return 'NZD ' + Math.round(Number(amount)).toLocaleString('en-NZ');
}

function fmtDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' });
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function weeksRemainingInYear() {
  const now = new Date();
  const yearEnd = new Date(now.getFullYear(), 11, 31);
  return Math.max(0, (yearEnd - now) / (1000 * 60 * 60 * 24 * 7));
}

function monthsUntil(targetYear) {
  const now = new Date();
  const target = new Date(targetYear, 0, 1);
  const ms = target - now;
  return Math.max(0, ms / (1000 * 60 * 60 * 24 * 30.44));
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('show'), 2500);
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

/* ============================================================
   NAVIGATION
   ============================================================ */
const VIEW_TITLES = {
  dashboard: 'Overview',
  shares: 'Shares',
  income: 'Income',
  kiwisaver: 'KiwiSaver',
  settings: 'Settings'
};

let currentView = 'dashboard';

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

function switchView(view) {
  currentView = view;
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
  document.getElementById('view-' + view).classList.add('active');
  document.querySelector(`.nav-item[data-view="${view}"]`).classList.add('active');
  document.getElementById('header-title').textContent = VIEW_TITLES[view];
  document.getElementById('refresh-btn').style.display = view === 'shares' ? 'flex' : 'none';
  document.getElementById('main-content').scrollTop = 0;
  if (view === 'dashboard') renderChart();
}

/* ============================================================
   TAB BAR (INCOME)
   ============================================================ */
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.tab;
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('tab-' + target).classList.add('active');
  });
});

/* ============================================================
   YAHOO FINANCE API
   ============================================================ */
function buildYahooTicker(ticker, exchange) {
  if (exchange === 'ASX') return ticker.toUpperCase() + '.AX';
  if (exchange === 'NZX') return ticker.toUpperCase() + '.NZ';
  return ticker.toUpperCase();
}

async function fetchPrice(yahooTicker) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?interval=1d&range=1d`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const result = data?.chart?.result?.[0];
  if (!result) throw new Error('No data');
  const price = result.meta?.regularMarketPrice;
  const currency = result.meta?.currency;
  if (price == null) throw new Error('No price');
  return { price, currency: currency || 'USD' };
}

async function fetchFxRate() {
  // USD→NZD
  let usdNzd = null;
  try {
    const { price } = await fetchPrice('NZDUSD=X');
    if (price > 0) usdNzd = 1 / price;
  } catch {}
  if (!usdNzd) {
    try {
      const { price } = await fetchPrice('USDNZD=X');
      if (price > 0) usdNzd = price;
    } catch {}
  }

  // AUD→NZD
  let audNzd = null;
  try {
    const { price } = await fetchPrice('AUDNZD=X');
    if (price > 0) audNzd = price;
  } catch {}

  return { usdNzd, audNzd };
}

function toNZD(price, currency) {
  if (currency === 'NZD') return price;
  if (currency === 'AUD') return price * (state.audNzdRate || 1.08);
  // USD and others
  return price * (state.fxRate || 1.65);
}

async function refreshPrices() {
  const btn = document.getElementById('refresh-btn');
  btn.style.opacity = '0.4';
  btn.style.pointerEvents = 'none';

  try {
    const { usdNzd, audNzd } = await fetchFxRate();
    if (usdNzd) { state.fxRate = usdNzd; state.fxUpdated = new Date().toISOString(); }
    if (audNzd) { state.audNzdRate = audNzd; }

    const liveHoldings = state.shares.map((h, i) => ({ h, i })).filter(({ h }) => !h.manual);

    const results = await Promise.allSettled(
      liveHoldings.map(({ h }) => fetchPrice(h.yahooTicker || h.ticker))
    );

    results.forEach((res, ri) => {
      const i = liveHoldings[ri].i;
      if (res.status === 'fulfilled') {
        const { price, currency } = res.value;
        state.shares[i].price = price;
        state.shares[i].priceCurrency = currency;
        state.shares[i].priceNZD = toNZD(price, currency);
        state.shares[i].lastUpdated = new Date().toISOString();
      }
    });

    saveState();
    renderShares();
    renderDashboard();
    showToast('Prices updated');
  } catch {
    showToast('Update failed — check connection');
  } finally {
    btn.style.opacity = '';
    btn.style.pointerEvents = '';
  }
}

document.getElementById('refresh-btn').addEventListener('click', refreshPrices);

/* ============================================================
   SHARES — MODE TOGGLE
   ============================================================ */
document.querySelectorAll('[data-share-mode]').forEach(btn => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.shareMode;
    document.querySelectorAll('[data-share-mode]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('share-mode-live').style.display = mode === 'live' ? 'block' : 'none';
    document.getElementById('share-mode-manual').style.display = mode === 'manual' ? 'block' : 'none';
  });
});

document.getElementById('add-manual-btn').addEventListener('click', () => {
  const labelEl = document.getElementById('manual-label');
  const valueEl = document.getElementById('manual-value');

  const label = labelEl.value.trim();
  const valueNZD = parseFloat(valueEl.value);

  if (!label) { showToast('Enter a label'); return; }
  if (!valueNZD || valueNZD <= 0) { showToast('Enter a valid value'); return; }

  state.shares.push({
    id: uid(),
    ticker: label,
    yahooTicker: null,
    exchange: 'MANUAL',
    qty: 1,
    price: valueNZD,
    priceCurrency: 'NZD',
    priceNZD: valueNZD,
    manual: true,
    lastUpdated: new Date().toISOString()
  });

  saveState();
  renderShares();
  renderDashboard();
  renderChart();
  labelEl.value = '';
  valueEl.value = '';
  showToast(`${label} added`);
});

/* ============================================================
   SHARES
   ============================================================ */
document.getElementById('add-share-btn').addEventListener('click', async () => {
  const tickerEl = document.getElementById('share-ticker');
  const qtyEl = document.getElementById('share-qty');
  const exchangeEl = document.getElementById('share-exchange');

  const rawTicker = tickerEl.value.trim().toUpperCase();
  const qty = parseFloat(qtyEl.value);
  const exchange = exchangeEl.value;

  if (!rawTicker) { showToast('Enter a ticker symbol'); return; }
  if (!qty || qty <= 0) { showToast('Enter a valid quantity'); return; }

  const yahooTicker = buildYahooTicker(rawTicker, exchange);

  const btn = document.getElementById('add-share-btn');
  btn.textContent = 'Fetching price...';
  btn.disabled = true;

  try {
    if (!state.fxRate || !state.audNzdRate) {
      const { usdNzd, audNzd } = await fetchFxRate();
      if (usdNzd) { state.fxRate = usdNzd; state.fxUpdated = new Date().toISOString(); }
      if (audNzd) state.audNzdRate = audNzd;
    }

    const { price, currency } = await fetchPrice(yahooTicker);
    const priceNZD = toNZD(price, currency);

    state.shares.push({
      id: uid(),
      ticker: rawTicker,
      yahooTicker,
      exchange,
      qty,
      price,
      priceCurrency: currency,
      priceNZD,
      lastUpdated: new Date().toISOString()
    });

    saveState();
    renderShares();
    renderDashboard();
    renderChart();
    tickerEl.value = '';
    qtyEl.value = '';
    showToast(`${rawTicker} added`);
  } catch {
    showToast(`Could not fetch price for ${rawTicker}`);
  } finally {
    btn.textContent = 'Add Holding';
    btn.disabled = false;
  }
});

function sharesPortfolioValueNZD() {
  return state.shares.reduce((sum, h) => sum + (h.priceNZD || 0) * h.qty, 0);
}

function renderShares() {
  const list = document.getElementById('shares-list');
  const empty = document.getElementById('shares-empty');
  const totalEl = document.getElementById('shares-total');
  const lastUpdatedEl = document.getElementById('shares-last-updated');
  const fxCard = document.getElementById('fx-rate-card');
  const fxDisplay = document.getElementById('fx-rate-display');

  const total = sharesPortfolioValueNZD();
  totalEl.textContent = nzd(total);

  if (state.shares.length === 0) {
    empty.style.display = 'block';
    list.innerHTML = '';
    lastUpdatedEl.textContent = 'No holdings';
    fxCard.style.display = 'none';
    return;
  }

  empty.style.display = 'none';

  const latestUpdate = state.shares.reduce((latest, h) =>
    !h.lastUpdated ? latest : (!latest || h.lastUpdated > latest ? h.lastUpdated : latest), null);

  if (latestUpdate) {
    const d = new Date(latestUpdate);
    lastUpdatedEl.textContent = 'Updated ' + d.toLocaleTimeString('en-NZ', { hour: '2-digit', minute: '2-digit' });
  }

  const rateLines = [];
  if (state.fxRate) rateLines.push(`1 USD = ${state.fxRate.toFixed(4)} NZD`);
  if (state.audNzdRate) rateLines.push(`1 AUD = ${state.audNzdRate.toFixed(4)} NZD`);
  if (rateLines.length) {
    fxCard.style.display = 'block';
    fxDisplay.textContent = rateLines.join('   ·   ');
  }

  const EXCHANGE_LABEL = { US: 'NYSE/NASDAQ', ASX: 'ASX', NZX: 'NZX' };

  list.innerHTML = state.shares.map(h => {
    const valueNZD = (h.priceNZD || 0) * h.qty;

    let badge, subLine;
    if (h.manual) {
      badge = `<span class="exchange-badge">MANUAL</span>`;
      subLine = `Manual — update to refresh`;
    } else {
      const cur = h.priceCurrency || 'USD';
      const exchLabel = EXCHANGE_LABEL[h.exchange] || h.exchange || '';
      badge = exchLabel ? `<span class="exchange-badge">${exchLabel}</span>` : '';
      subLine = cur !== 'NZD'
        ? `${cur} ${(h.price || 0).toFixed(2)} → NZD ${(h.priceNZD || 0).toFixed(2)}`
        : `NZD ${(h.price || 0).toFixed(2)}`;
    }

    return `
      <div class="holding-card">
        <div class="holding-ticker">${h.ticker}${badge}</div>
        <div class="holding-details">
          <span class="holding-shares">${h.manual ? 'Manual entry' : h.qty + ' shares'}</span>
          <span class="holding-price">${subLine}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          ${h.manual ? `<button class="holding-edit" data-id="${h.id}" aria-label="Edit ${h.ticker}" style="background:none;border:none;color:var(--text-muted);cursor:pointer;padding:6px;display:flex;align-items:center;border-radius:6px;transition:color 150ms ease">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
            </svg>
          </button>` : ''}
          <div class="holding-value">${nzd(valueNZD)}</div>
          <button class="holding-delete" data-id="${h.id}" aria-label="Remove ${h.ticker}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </div>`;
  }).join('');

  list.querySelectorAll('.holding-delete').forEach(btn => {
    btn.addEventListener('click', () => {
      state.shares = state.shares.filter(h => h.id !== btn.dataset.id);
      saveState();
      renderShares();
      renderDashboard();
      renderChart();
    });
  });

  list.querySelectorAll('.holding-edit').forEach(btn => {
    btn.addEventListener('click', () => {
      const holding = state.shares.find(h => h.id === btn.dataset.id);
      if (!holding) return;
      const newVal = prompt(`Update value for ${holding.ticker} (NZD):`, holding.priceNZD.toFixed(2));
      if (newVal === null) return;
      const parsed = parseFloat(newVal);
      if (!parsed || parsed <= 0) { showToast('Invalid value'); return; }
      holding.price = parsed;
      holding.priceNZD = parsed;
      holding.lastUpdated = new Date().toISOString();
      saveState();
      renderShares();
      renderDashboard();
      renderChart();
      showToast(`${holding.ticker} updated`);
    });
  });
}

/* ============================================================
   INCOME
   ============================================================ */
document.getElementById('emp-date').value = today();
document.getElementById('side-date').value = today();

document.getElementById('log-pay-btn').addEventListener('click', () => {
  const amountEl = document.getElementById('emp-pay');
  const dateEl = document.getElementById('emp-date');
  const amount = parseFloat(amountEl.value);
  const date = dateEl.value;

  if (!amount || amount <= 0) { showToast('Enter a valid pay amount'); return; }
  if (!date) { showToast('Select a date'); return; }

  const entry = { id: uid(), amount, date };
  state.employment.push(entry);
  state.employment.sort((a, b) => b.date.localeCompare(a.date));

  // KiwiSaver employer+employee contribution
  const ksPct = (state.kiwisaver.employeePct + state.kiwisaver.employerPct) / 100;
  if (ksPct > 0) {
    state.kiwisaver.contributions.push({ id: uid(), payId: entry.id, amount: amount * ksPct, date, type: 'payroll' });
    state.kiwisaver.contributions.sort((a, b) => b.date.localeCompare(a.date));
  }

  // KiwiSaver voluntary top-up (half of home savings allocation)
  const homePct = (state.settings.homeRatePct ?? 0) / 100;
  const ksTopup = amount * homePct / 2;
  if (ksTopup > 0) {
    state.kiwisaver.contributions.push({ id: uid(), payId: entry.id, amount: ksTopup, date, type: 'topup' });
    state.kiwisaver.contributions.sort((a, b) => b.date.localeCompare(a.date));
  }

  // Bank savings allocation (other half of home savings)
  const bankAlloc = amount * homePct / 2;
  if (bankAlloc > 0) {
    state.bank.allocations.push({ id: uid(), payId: entry.id, amount: bankAlloc, date });
    state.bank.allocations.sort((a, b) => b.date.localeCompare(a.date));
    state.bank.accumulated = (state.bank.accumulated || 0) + bankAlloc;
  }

  saveState();
  renderIncome();
  renderKiwiSaver();
  renderDashboard();
  renderChart();

  amountEl.value = '';
  dateEl.value = today();
  showToast('Pay logged');
});

document.getElementById('log-side-btn').addEventListener('click', () => {
  const descEl = document.getElementById('side-desc');
  const amountEl = document.getElementById('side-amount');
  const dateEl = document.getElementById('side-date');
  const desc = descEl.value.trim();
  const amount = parseFloat(amountEl.value);
  const date = dateEl.value;

  if (!desc) { showToast('Enter a description'); return; }
  if (!amount || amount <= 0) { showToast('Enter a valid amount'); return; }
  if (!date) { showToast('Select a date'); return; }

  state.sideIncome.push({ id: uid(), desc, amount, date });
  state.sideIncome.sort((a, b) => b.date.localeCompare(a.date));
  saveState();
  renderIncome();
  renderDashboard();
  renderChart();

  descEl.value = '';
  amountEl.value = '';
  dateEl.value = today();
  showToast('Income logged');
});

function incomeYTD() {
  const year = new Date().getFullYear();
  const emp = state.employment.filter(e => e.date.startsWith(String(year))).reduce((s, e) => s + e.amount, 0);
  const side = state.sideIncome.filter(e => e.date.startsWith(String(year))).reduce((s, e) => s + e.amount, 0);
  return emp + side;
}

function incomeProjected() {
  const year = new Date().getFullYear();
  const empEntries = state.employment.filter(e => e.date.startsWith(String(year)));
  const side = state.sideIncome.filter(e => e.date.startsWith(String(year))).reduce((s, e) => s + e.amount, 0);
  if (empEntries.length === 0) return side;
  const avg = empEntries.reduce((s, e) => s + e.amount, 0) / empEntries.length;
  const empTotal = empEntries.reduce((s, e) => s + e.amount, 0) + avg * weeksRemainingInYear();
  return empTotal + side;
}

function avgWeeklyPay() {
  const year = new Date().getFullYear();
  const entries = state.employment.filter(e => e.date.startsWith(String(year)));
  if (!entries.length) return 0;
  return entries.reduce((s, e) => s + e.amount, 0) / entries.length;
}

function renderIncome() {
  setText('income-total', nzd(incomeYTD()));
  setText('income-projected', nzd(incomeProjected()));

  const empList = document.getElementById('emp-list');
  const empEmpty = document.getElementById('emp-empty');
  const year = new Date().getFullYear();
  const empEntries = state.employment.filter(e => e.date.startsWith(String(year)));

  if (empEntries.length === 0) {
    empEmpty.style.display = 'block';
    empList.innerHTML = '';
  } else {
    empEmpty.style.display = 'none';
    empList.innerHTML = empEntries.map(e => `
      <div class="history-item">
        <div class="history-left">
          <span class="history-label">Weekly Pay</span>
          <span class="history-date">${fmtDate(e.date)}</span>
        </div>
        <div class="history-amount">
          ${nzd(e.amount)}
          <button class="history-delete" data-type="emp" data-id="${e.id}" aria-label="Delete entry">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </div>`).join('');
  }

  const sideList = document.getElementById('side-list');
  const sideEmpty = document.getElementById('side-empty');
  const sideTotalRow = document.getElementById('side-total-row');
  const sideEntries = state.sideIncome.filter(e => e.date.startsWith(String(year)));
  const sideSum = sideEntries.reduce((s, e) => s + e.amount, 0);

  if (sideEntries.length === 0) {
    sideEmpty.style.display = 'block';
    sideList.innerHTML = '';
    sideTotalRow.style.display = 'none';
  } else {
    sideEmpty.style.display = 'none';
    sideTotalRow.style.display = 'flex';
    setText('side-total', nzd(sideSum));
    sideList.innerHTML = sideEntries.map(e => `
      <div class="history-item">
        <div class="history-left">
          <span class="history-label">${e.desc}</span>
          <span class="history-date">${fmtDate(e.date)}</span>
        </div>
        <div class="history-amount">
          ${nzd(e.amount)}
          <button class="history-delete" data-type="side" data-id="${e.id}" aria-label="Delete entry">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </div>`).join('');
  }

  document.querySelectorAll('.history-delete').forEach(btn => {
    btn.addEventListener('click', () => {
      const { type, id } = btn.dataset;
      if (type === 'emp') {
        state.kiwisaver.contributions = state.kiwisaver.contributions.filter(c => c.payId !== id);
        // remove bank allocation and subtract from accumulated
        const removed = state.bank.allocations.filter(a => a.payId === id);
        const removedSum = removed.reduce((s, a) => s + a.amount, 0);
        state.bank.allocations = state.bank.allocations.filter(a => a.payId !== id);
        state.bank.accumulated = Math.max(0, (state.bank.accumulated || 0) - removedSum);
        state.employment = state.employment.filter(e => e.id !== id);
      } else {
        state.sideIncome = state.sideIncome.filter(e => e.id !== id);
      }
      saveState();
      renderIncome();
      renderKiwiSaver();
      renderDashboard();
      renderChart();
    });
  });
}

/* ============================================================
   KIWISAVER
   ============================================================ */
document.getElementById('ks-save-btn').addEventListener('click', () => {
  state.kiwisaver.balance = parseFloat(document.getElementById('ks-balance-input').value) || 0;
  state.kiwisaver.employeePct = parseFloat(document.getElementById('ks-employee-pct').value) || 0;
  state.kiwisaver.employerPct = parseFloat(document.getElementById('ks-employer-pct').value) || 0;
  state.kiwisaver.withdrawal = parseFloat(document.getElementById('ks-withdrawal').value) || 0;
  saveState();
  renderKiwiSaver();
  renderDashboard();
  renderChart();
  showToast('KiwiSaver settings saved');
});

function ksContribYTD() {
  const year = new Date().getFullYear();
  return state.kiwisaver.contributions
    .filter(c => c.date.startsWith(String(year)))
    .reduce((s, c) => s + c.amount, 0);
}

function ksProjected() {
  const ytd = ksContribYTD();
  const year = new Date().getFullYear();
  const empEntries = state.employment.filter(e => e.date.startsWith(String(year)));
  if (!empEntries.length) return state.kiwisaver.balance + ytd;
  const avg = empEntries.reduce((s, e) => s + e.amount, 0) / empEntries.length;
  const totalPct = (state.kiwisaver.employeePct + state.kiwisaver.employerPct) / 100;
  return state.kiwisaver.balance + ytd + avg * totalPct * weeksRemainingInYear();
}

function renderKiwiSaver() {
  const balance = state.kiwisaver.balance || 0;
  const contribYTD = ksContribYTD();
  setText('ks-balance-display', nzd(balance + contribYTD));
  setText('ks-projected', nzd(ksProjected()));

  const balInput = document.getElementById('ks-balance-input');
  if (!balInput.value && balance) balInput.value = balance;
  const empPct = document.getElementById('ks-employee-pct');
  if (!empPct.value) empPct.value = state.kiwisaver.employeePct || '';
  const emplPct = document.getElementById('ks-employer-pct');
  if (!emplPct.value) emplPct.value = state.kiwisaver.employerPct || '';
  const wInput = document.getElementById('ks-withdrawal');
  if (!wInput.value && state.kiwisaver.withdrawal) wInput.value = state.kiwisaver.withdrawal;

  const ksList = document.getElementById('ks-list');
  const ksEmpty = document.getElementById('ks-empty');
  const ksContribRow = document.getElementById('ks-contrib-row');
  const year = new Date().getFullYear();
  const contribs = state.kiwisaver.contributions.filter(c => c.date.startsWith(String(year)));

  if (contribs.length === 0) {
    ksEmpty.style.display = 'block';
    ksList.innerHTML = '';
    ksContribRow.style.display = 'none';
  } else {
    ksEmpty.style.display = 'none';
    ksContribRow.style.display = 'flex';
    setText('ks-contrib-total', nzd(contribYTD));
    ksList.innerHTML = contribs.map(c => `
      <div class="history-item">
        <div class="history-left">
          <span class="history-label">Contribution</span>
          <span class="history-date">${fmtDate(c.date)}</span>
        </div>
        <div class="history-amount accent">${nzd(c.amount)}</div>
      </div>`).join('');
  }

  const wCard = document.getElementById('ks-withdrawal-card');
  if (state.kiwisaver.withdrawal > 0) {
    wCard.style.display = 'block';
    setText('ks-withdrawal-display', nzd(state.kiwisaver.withdrawal));
  } else {
    wCard.style.display = 'none';
  }
}

/* ============================================================
   SETTINGS — SLIDERS
   ============================================================ */
function initSliders() {
  const shaSlider = document.getElementById('slider-shares');
  const homeSlider = document.getElementById('slider-home');

  shaSlider.value = state.settings.sharesRatePct ?? 20;
  homeSlider.value = state.settings.homeRatePct ?? 20;

  shaSlider.addEventListener('input', updateSliderDisplay);
  homeSlider.addEventListener('input', updateSliderDisplay);
  updateSliderDisplay();
}

function updateSliderDisplay() {
  const sha = parseInt(document.getElementById('slider-shares').value);
  const home = parseInt(document.getElementById('slider-home').value);
  const spending = Math.max(0, 100 - sha - home);

  const weekly = avgWeeklyPay();
  const toShares = weekly * sha / 100;
  const toHome = weekly * home / 100;
  const toKsTopup = toHome / 2;
  const toBank = toHome / 2;
  const toSpend = weekly * spending / 100;

  setText('slider-shares-val', sha + '%');
  setText('slider-home-val', home + '%');
  setText('slider-spending-val', spending + '%');
  document.getElementById('spending-bar').style.width = spending + '%';

  setText('alloc-shares-nzd', nzd(toShares) + ' / week');
  setText('alloc-home-nzd', nzd(toHome) + ' / week');
  setText('alloc-ks-topup', nzd(toKsTopup) + ' / wk');
  setText('alloc-bank-save', nzd(toBank) + ' / wk');
  setText('alloc-spending-nzd', nzd(toSpend) + ' / week');
}

document.getElementById('sliders-save-btn').addEventListener('click', () => {
  state.settings.sharesRatePct = parseInt(document.getElementById('slider-shares').value);
  state.settings.homeRatePct = parseInt(document.getElementById('slider-home').value);
  saveState();
  renderSettings();
  renderChart();
  showToast('Allocation saved');
});

/* ============================================================
   SETTINGS — BANK SAVINGS ACCOUNT
   ============================================================ */
document.getElementById('bank-save-btn').addEventListener('click', () => {
  state.bank.name = document.getElementById('bank-acct-name').value.trim();
  state.bank.balance = parseFloat(document.getElementById('bank-balance').value) || 0;
  state.bank.ratePct = parseFloat(document.getElementById('bank-rate').value) || 5.0;
  saveState();
  renderSettings();
  renderDashboard();
  renderChart();
  showToast('Savings account saved');
});

/* ============================================================
   SETTINGS — GOAL
   ============================================================ */
document.getElementById('settings-save-btn').addEventListener('click', () => {
  state.settings.homePrice = parseFloat(document.getElementById('set-home-price').value) || 0;
  state.settings.depositPct = parseFloat(document.getElementById('set-deposit-pct').value) || 20;
  state.settings.targetYear = parseInt(document.getElementById('set-target-year').value) || new Date().getFullYear() + 2;
  saveState();
  renderSettings();
  renderDashboard();
  renderChart();
  showToast('Goal saved');
});

function depositRequired() {
  return (state.settings.homePrice * state.settings.depositPct) / 100;
}

function bankBalanceProjected() {
  const { balance, ratePct } = state.bank;
  const months = monthsUntil(state.settings.targetYear);
  const weekly = avgWeeklyPay();
  const homeRatePct = (state.settings.homeRatePct ?? 20) / 100;
  const weeklyToBank = (weekly * homeRatePct) / 2;
  const annualToBank = weeklyToBank * 52;
  const r = (ratePct || 5) / 100;
  // compound monthly for months period + regular contributions
  const months_ = Math.max(0, months);
  const yearsLeft = months_ / 12;
  return balance * Math.pow(1 + r, yearsLeft) + annualToBank * ((Math.pow(1 + r, yearsLeft) - 1) / r || yearsLeft);
}

function bankTotal() {
  return (state.bank.balance || 0) + (state.bank.accumulated || 0);
}

function totalSaved() {
  return sharesPortfolioValueNZD()
    + (state.kiwisaver.balance || 0)
    + ksContribYTD()
    + bankTotal();
}

function renderSettings() {
  const { homePrice, depositPct, targetYear, sharesRatePct, homeRatePct } = state.settings;
  const deposit = depositRequired();
  const sharesVal = sharesPortfolioValueNZD();
  const ksVal = (state.kiwisaver.balance || 0) + ksContribYTD();
  const bankVal = bankTotal();
  const saved = sharesVal + ksVal + bankVal;
  const needed = Math.max(0, deposit - saved);
  const months = monthsUntil(targetYear);
  const requiredPerMonth = months > 0 ? needed / months : 0;
  const requiredPerWeek = requiredPerMonth * 12 / 52;

  // Weekly allocation amounts based on current avg pay
  const weekly = avgWeeklyPay();
  const weeklyToShares = weekly * (sharesRatePct ?? 20) / 100;
  const weeklyToHome = weekly * (homeRatePct ?? 20) / 100;
  const weeklySpend = Math.max(0, weekly - weeklyToShares - weeklyToHome);

  // Populate inputs if empty
  if (!document.getElementById('set-home-price').value && homePrice) document.getElementById('set-home-price').value = homePrice;
  if (!document.getElementById('set-deposit-pct').value) document.getElementById('set-deposit-pct').value = depositPct || '';
  if (!document.getElementById('set-target-year').value) document.getElementById('set-target-year').value = targetYear || '';
  if (!document.getElementById('bank-acct-name').value && state.bank.name) document.getElementById('bank-acct-name').value = state.bank.name;
  if (!document.getElementById('bank-balance').value && state.bank.balance) document.getElementById('bank-balance').value = state.bank.balance;
  if (!document.getElementById('bank-rate').value) document.getElementById('bank-rate').value = state.bank.ratePct || '';

  // Allocation breakdown card
  const breakdownCard = document.getElementById('alloc-breakdown-card');
  if (weekly > 0) {
    breakdownCard.style.display = 'block';
    setText('alloc-weekly-pay', nzd(weekly));
    setText('alloc-to-shares', nzd(weeklyToShares));
    setText('alloc-to-home', nzd(weeklyToHome));
    setText('alloc-to-ks', nzd(weeklyToHome / 2));
    setText('alloc-to-bank', nzd(weeklyToHome / 2));
    setText('alloc-to-spend', nzd(weeklySpend));
  } else {
    breakdownCard.style.display = 'none';
  }

  // Deposit summary card
  const summaryCard = document.getElementById('settings-summary-card');
  if (homePrice > 0) {
    summaryCard.style.display = 'block';
    setText('sum-price', nzdRound(homePrice));
    setText('sum-deposit', nzdRound(deposit));
    setText('sum-shares', nzdRound(sharesVal));
    setText('sum-ks', nzdRound(ksVal));
    setText('sum-bank', nzdRound(bankVal));
    setText('sum-saved', nzdRound(saved));
    setText('sum-needed', nzdRound(needed));
    setText('sum-per-week', nzdRound(requiredPerWeek) + ' / week');
    setText('sum-per-month', nzdRound(requiredPerMonth) + ' / month');

    // On-track check: weekly home savings vs required
    const currentWeeklySaving = weeklyToHome + (weekly * (state.kiwisaver.employeePct + state.kiwisaver.employerPct) / 100);
    const onTrack = currentWeeklySaving >= requiredPerWeek;
    const trackEl = document.getElementById('sum-on-track');
    if (weekly > 0 && requiredPerWeek > 0) {
      trackEl.textContent = onTrack
        ? 'On track — saving ' + nzdRound(currentWeeklySaving) + ' / week'
        : 'Behind — need ' + nzdRound(requiredPerWeek - currentWeeklySaving) + ' / week more';
      trackEl.style.color = onTrack ? 'var(--accent)' : '#e05555';
    } else {
      trackEl.textContent = '—';
      trackEl.style.color = '';
    }
  } else {
    summaryCard.style.display = 'none';
  }
}

/* ============================================================
   DASHBOARD
   ============================================================ */
function renderActionCard() {
  const card = document.getElementById('this-week-card');
  const year = new Date().getFullYear();
  const empEntries = state.employment.filter(e => e.date.startsWith(String(year)));
  if (empEntries.length === 0) { card.style.display = 'none'; return; }

  // Use the most recent pay entry
  const lastPay = empEntries[0];
  const pay = lastPay.amount;

  const shaPct = (state.settings.sharesRatePct ?? 0) / 100;
  const homePct = (state.settings.homeRatePct ?? 0) / 100;
  const ksPct = (state.kiwisaver.employeePct + state.kiwisaver.employerPct) / 100;

  const toShares = pay * shaPct;
  const toHome = pay * homePct;
  const toKsTopup = toHome / 2;
  const toBank = toHome / 2;
  const toKsPayroll = pay * ksPct;

  card.style.display = 'block';
  setText('this-week-pay-label', nzd(pay));
  setText('action-amount-shares', nzd(toShares));
  setText('action-amount-ks-payroll', nzd(toKsPayroll));
  setText('action-amount-ks-topup', nzd(toKsTopup));
  setText('action-amount-bank', nzd(toBank));

  const bankName = state.bank.name || 'Bank Savings';
  setText('action-bank-label', bankName);

  // Hide rows with zero amounts
  document.getElementById('action-sharesies').style.display = toShares > 0 ? 'flex' : 'none';
  document.getElementById('action-kiwisaver-payroll').style.display = toKsPayroll > 0 ? 'flex' : 'none';
  document.getElementById('action-kiwisaver-topup').style.display = toKsTopup > 0 ? 'flex' : 'none';
  document.getElementById('action-bank').style.display = toBank > 0 ? 'flex' : 'none';

  // On-track status
  const trackRow = document.getElementById('action-track-row');
  const trackText = document.getElementById('action-track-text');
  const deposit = depositRequired();
  const months = monthsUntil(state.settings.targetYear);

  if (deposit > 0 && months > 0) {
    const saved = totalSaved();
    const needed = Math.max(0, deposit - saved);
    const requiredPerWeek = (needed / months) * 12 / 52;
    const currentWeeklySaving = toHome + toKsPayroll;
    const gap = requiredPerWeek - currentWeeklySaving;
    const onTrack = gap <= 0;

    trackRow.style.display = 'block';
    if (onTrack) {
      trackText.style.color = 'var(--accent)';
      trackText.textContent = `On track for ${state.settings.targetYear}. Saving ${nzd(currentWeeklySaving)} / week toward deposit.`;
    } else {
      trackText.style.color = '#e05555';
      trackText.textContent = `${nzd(gap)} / week short of your ${state.settings.targetYear} goal. Need ${nzd(requiredPerWeek)} / week total.`;
    }
  } else {
    trackRow.style.display = 'none';
  }
}

function renderDashboard() {
  const sharesVal = sharesPortfolioValueNZD();
  const ksVal = (state.kiwisaver.balance || 0) + ksContribYTD();
  const bankVal = bankTotal();
  const netWorth = sharesVal + ksVal + bankVal;

  setText('dash-net-worth', nzd(netWorth));
  setText('dash-income-ytd', nzd(incomeYTD()));
  setText('dash-income-proj', nzd(incomeProjected()));
  setText('dash-shares', nzd(sharesVal));
  setText('dash-kiwisaver', nzd(ksVal));
  setText('dash-savings', nzd(bankVal));

  const deposit = depositRequired();
  const saved = totalSaved();
  const pct = deposit > 0 ? Math.min(100, (saved / deposit) * 100) : 0;

  setText('dash-deposit-pct', pct.toFixed(1) + '%');
  document.getElementById('dash-deposit-bar').style.width = pct + '%';
  setText('dash-deposit-saved', nzdRound(saved) + ' saved');
  setText('dash-deposit-goal', 'of ' + nzdRound(deposit));

  // Estimated completion date based on current weekly savings pace
  const etaEl = document.getElementById('dash-deposit-eta');
  const etaDateEl = document.getElementById('dash-deposit-eta-date');
  const needed = Math.max(0, deposit - saved);
  const weekly = avgWeeklyPay();
  const homePct = (state.settings.homeRatePct ?? 0) / 100;
  const ksPct = (state.kiwisaver.employeePct + state.kiwisaver.employerPct) / 100;
  const weeklyTowardDeposit = weekly * homePct + weekly * ksPct;

  if (needed > 0 && weeklyTowardDeposit > 0) {
    const weeksNeeded = needed / weeklyTowardDeposit;
    const eta = new Date();
    eta.setDate(eta.getDate() + Math.round(weeksNeeded * 7));
    const etaStr = eta.toLocaleDateString('en-NZ', { month: 'long', year: 'numeric' });
    const targetYear = state.settings.targetYear;
    const onTime = !targetYear || eta.getFullYear() <= targetYear;
    etaEl.style.display = 'flex';
    etaDateEl.textContent = etaStr;
    etaDateEl.style.color = onTime ? 'var(--accent)' : '#e05555';
  } else if (needed <= 0 && deposit > 0) {
    etaEl.style.display = 'flex';
    etaDateEl.textContent = 'Goal reached';
    etaDateEl.style.color = 'var(--accent)';
  } else {
    etaEl.style.display = 'none';
  }

  renderActionCard();
}

/* ============================================================
   PROJECTION CHART
   ============================================================ */
let chartInstance = null;

function buildProjectionData() {
  const now = new Date();
  const currentYear = now.getFullYear();
  const targetYear = state.settings.targetYear || currentYear + 5;
  const years = Math.max(3, targetYear - currentYear + 1);

  const weekly = avgWeeklyPay();
  const shaPct = (state.settings.sharesRatePct ?? 20) / 100;
  const homePct = (state.settings.homeRatePct ?? 20) / 100;
  const ksPct = (state.kiwisaver.employeePct + state.kiwisaver.employerPct) / 100;
  const bankRate = (state.bank.ratePct || 5) / 100;

  // Annual contributions per bucket
  const annualShares = weekly * shaPct * 52;
  const annualHome = weekly * homePct * 52;
  const annualKsTopup = annualHome / 2;
  const annualBankSave = annualHome / 2;
  const annualKS = (weekly * ksPct * 52) + annualKsTopup;
  const annualTotal = annualShares + annualBankSave + annualKS;

  // Starting balances
  const startShares = sharesPortfolioValueNZD();
  const startKS = (state.kiwisaver.balance || 0) + ksContribYTD();
  const startBank = bankTotal();
  const startTotal = startShares + startKS + startBank;

  // Growth rates — user's actual experience
  const SHARES_RATE = 0.11;   // ~11% p.a. (user's Sharesies return)
  const KS_RATE = 0.083;      // ~8.3% p.a. (27% over 3 years annualised)
  const SAVINGS_RATE = 0.05;  // 5% p.a. high-interest savings (comparison scenario)

  const labels = [];
  const strategyData = [];
  const savingsOnlyData = [];
  const cashData = [];

  // Year-by-year compounding: each year's balance = prev balance × (1 + rate) + annual contribution
  let shares = startShares;
  let ks = startKS;
  let bank = startBank;
  let savOnly = startTotal;
  let cash = startTotal;

  for (let i = 0; i <= years; i++) {
    labels.push(String(currentYear + i));
    strategyData.push(shares + ks + bank);
    savingsOnlyData.push(savOnly);
    cashData.push(cash);

    if (i < years) {
      // Compound each bucket on its balance, then add that year's contribution
      shares = shares * (1 + SHARES_RATE) + annualShares;
      ks     = ks     * (1 + KS_RATE)     + annualKS;
      bank   = bank   * (1 + bankRate)    + annualBankSave;

      // Comparison: everything in savings
      savOnly = savOnly * (1 + SAVINGS_RATE) + annualTotal;

      // Comparison: cash, no return
      cash = cash + annualTotal;
    }
  }

  return { labels, strategyData, savingsOnlyData, cashData };
}

function renderChart() {
  const canvas = document.getElementById('projection-chart');
  if (!canvas) return;

  const { labels, strategyData, savingsOnlyData, cashData } = buildProjectionData();
  const savingsData = savingsOnlyData;

  // Draw with native Canvas API — no library needed
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = rect.width || 340;
  const H = 180;

  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const PAD = { top: 12, right: 8, bottom: 28, left: 52 };
  const chartW = W - PAD.left - PAD.right;
  const chartH = H - PAD.top - PAD.bottom;

  const allVals = [...strategyData, ...savingsData, ...cashData];
  const minVal = Math.min(...allVals);
  const maxVal = Math.max(...allVals);
  const range = maxVal - minVal || 1;

  function xPos(i) { return PAD.left + (i / (labels.length - 1)) * chartW; }
  function yPos(v) { return PAD.top + chartH - ((v - minVal) / range) * chartH; }

  // Grid lines
  ctx.strokeStyle = '#1e2030';
  ctx.lineWidth = 1;
  for (let t = 0; t <= 4; t++) {
    const y = PAD.top + (t / 4) * chartH;
    ctx.beginPath();
    ctx.moveTo(PAD.left, y);
    ctx.lineTo(PAD.left + chartW, y);
    ctx.stroke();
  }

  // Y axis labels
  ctx.fillStyle = '#52576b';
  ctx.font = `500 9px 'SF Mono', 'Courier New', monospace`;
  ctx.textAlign = 'right';
  for (let t = 0; t <= 4; t++) {
    const v = minVal + (range * (4 - t) / 4);
    const y = PAD.top + (t / 4) * chartH;
    const label = v >= 1000000
      ? '$' + (v / 1000000).toFixed(1) + 'M'
      : '$' + Math.round(v / 1000) + 'k';
    ctx.fillText(label, PAD.left - 6, y + 3);
  }

  // X axis labels
  ctx.textAlign = 'center';
  ctx.font = `500 9px 'SF Mono', 'Courier New', monospace`;
  labels.forEach((l, i) => {
    if (i % Math.ceil(labels.length / 5) === 0 || i === labels.length - 1) {
      ctx.fillStyle = '#52576b';
      ctx.fillText(l, xPos(i), H - 8);
    }
  });

  function drawLine(data, color) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    data.forEach((v, i) => {
      i === 0 ? ctx.moveTo(xPos(i), yPos(v)) : ctx.lineTo(xPos(i), yPos(v));
    });
    ctx.stroke();
  }

  // Deposit goal line
  const deposit = depositRequired();
  if (deposit > 0 && deposit >= minVal && deposit <= maxVal) {
    const y = yPos(deposit);
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#2a3040';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD.left, y);
    ctx.lineTo(PAD.left + chartW, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#2a3040';
    ctx.textAlign = 'left';
    ctx.font = `500 9px 'SF Mono', 'Courier New', monospace`;
    ctx.fillText('Goal', PAD.left + 4, y - 3);
  }

  ctx.setLineDash([]);
  drawLine(cashData, '#52576b');
  drawLine(savingsData, '#3b82f6');
  drawLine(strategyData, '#4ade80');

  // Dots at last point
  [[strategyData, '#4ade80'], [savingsData, '#3b82f6'], [cashData, '#52576b']].forEach(([data, color]) => {
    const last = data.length - 1;
    ctx.beginPath();
    ctx.arc(xPos(last), yPos(data[last]), 3, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  });
}

/* ============================================================
   INIT
   ============================================================ */
function init() {
  renderDashboard();
  renderShares();
  renderIncome();
  renderKiwiSaver();
  renderSettings();
  initSliders();
  renderChart();

  if (state.shares.length > 0) {
    const lastUpdate = state.shares.reduce((latest, h) =>
      !h.lastUpdated ? latest : (!latest || h.lastUpdated > latest ? h.lastUpdated : latest), null);
    const staleMs = 4 * 60 * 60 * 1000; // 4 hours
    const isStale = !lastUpdate || (Date.now() - new Date(lastUpdate).getTime()) > staleMs;
    if (isStale && navigator.onLine) refreshPrices();
  }
}

init();
