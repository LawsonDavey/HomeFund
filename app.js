/* ============================================================
   STATE
   ============================================================ */
const STATE_KEY = 'homefund_v3';

const defaultState = {
  // Pay logs: { id, amount, date, sharesiesAdded, kiwisaverAdded, termDepositAdded, ksPayrollAdded }
  // Each log stores what it added so deletions can exactly reverse it
  payLogs: [],

  // Manual balance corrections: { id, date, sharesies, kiwisaver, termDeposit, note }
  // Used when you want to set an exact balance (e.g. after market movement)
  corrections: [],

  goal: {
    homePrice: 0,
    depositPct: 20,
    targetYear: new Date().getFullYear() + 3
  },

  allocation: {
    sharesiesPct: 30,
    kiwisaverPct: 10,
    termDepositPct: 20
  },

  kiwisaver: {
    employeePct: 3,
    employerPct: 3
  }
};

let state = loadState();

function loadState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return JSON.parse(JSON.stringify(defaultState));
    const loaded = JSON.parse(raw);
    loaded.goal       = Object.assign({}, defaultState.goal,       loaded.goal       || {});
    loaded.allocation = Object.assign({}, defaultState.allocation, loaded.allocation || {});
    loaded.kiwisaver  = Object.assign({}, defaultState.kiwisaver,  loaded.kiwisaver  || {});
    if (!loaded.payLogs)     loaded.payLogs     = [];
    if (!loaded.corrections) loaded.corrections = [];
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
  if (amount == null || isNaN(amount)) return '$0.00';
  return '$' + Number(amount).toLocaleString('en-NZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function nzdRound(amount) {
  if (amount == null || isNaN(amount)) return '$0';
  return '$' + Math.round(Number(amount)).toLocaleString('en-NZ');
}

function nzdShort(amount) {
  if (amount == null || isNaN(amount)) return '$0';
  const n = Math.round(Number(amount));
  if (n >= 1000) return '$' + (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1) + 'k';
  return '$' + n;
}

function fmtDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' });
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function monthsUntil(targetYear) {
  const now = new Date();
  const target = new Date(targetYear, 0, 1);
  return Math.max(0, (target - now) / (1000 * 60 * 60 * 24 * 30.44));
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
   ACCOUNT BALANCE COMPUTATION
   Running balances are computed from pay logs + corrections.
   This way deleting a pay log always reverses its contribution exactly.
   ============================================================ */
function computeBalances() {
  let sharesies   = 0;
  let kiwisaver   = 0;
  let termDeposit = 0;

  // Sort by full ISO timestamp (id encodes creation time via uid()),
  // falling back to date string. Corrections sort before pay logs on
  // the same date so that a pay logged after a correction adds on top of it.
  const events = [
    ...state.payLogs.map(p => ({ ...p, _type: 'pay' })),
    ...state.corrections.map(c => ({ ...c, _type: 'correction' }))
  ].sort((a, b) => {
    // Primary sort: date string (YYYY-MM-DD)
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    // Same date: corrections come first so pay additions land on top
    if (a._type !== b._type) return a._type === 'correction' ? -1 : 1;
    // Same type, same date: use id (which encodes creation order via Date.now())
    return a.id.localeCompare(b.id);
  });

  for (const ev of events) {
    if (ev._type === 'pay') {
      sharesies   += ev.sharesiesAdded   || 0;
      kiwisaver   += ev.kiwisaverAdded   || 0;
      termDeposit += ev.termDepositAdded || 0;
      kiwisaver   += ev.ksPayrollAdded   || 0;
    } else {
      // A correction sets an exact balance — overrides running total
      if (ev.sharesies   != null) sharesies   = ev.sharesies;
      if (ev.kiwisaver   != null) kiwisaver   = ev.kiwisaver;
      if (ev.termDeposit != null) termDeposit = ev.termDeposit;
    }
  }

  return { sharesies, kiwisaver, termDeposit };
}

function calcSplit(grossPay) {
  const { sharesiesPct, kiwisaverPct, termDepositPct } = state.allocation;
  const { employeePct, employerPct } = state.kiwisaver;

  const toSharesies   = grossPay * sharesiesPct   / 100;
  const toKsVoluntary = grossPay * kiwisaverPct   / 100;
  const toTermDeposit = grossPay * termDepositPct / 100;
  const toKsPayroll   = grossPay * (employeePct + employerPct) / 100;
  const spendingPct   = Math.max(0, 100 - sharesiesPct - kiwisaverPct - termDepositPct);
  const toSpending    = grossPay * spendingPct / 100;

  return { toSharesies, toKsVoluntary, toTermDeposit, toKsPayroll, toSpending, spendingPct };
}

function depositRequired() {
  return (state.goal.homePrice * state.goal.depositPct) / 100;
}

function totalSaved() {
  const { sharesies, kiwisaver, termDeposit } = computeBalances();
  return sharesies + kiwisaver + termDeposit;
}

/* ============================================================
   NAVIGATION
   ============================================================ */
const VIEW_TITLES = {
  fortnight: 'This Fortnight',
  goal:      'Home Goal',
  history:   'History',
  settings:  'Settings'
};

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

function switchView(view) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
  document.getElementById('view-' + view).classList.add('active');
  document.querySelector(`.nav-item[data-view="${view}"]`).classList.add('active');
  document.getElementById('header-title').textContent = VIEW_TITLES[view];
}

/* ============================================================
   LOG PAY — adds allocation amounts directly to balances
   ============================================================ */
document.getElementById('fn-pay-date').value = today();

document.getElementById('log-pay-btn').addEventListener('click', () => {
  const amount = parseFloat(document.getElementById('fn-pay-amount').value);
  const date   = document.getElementById('fn-pay-date').value;

  if (!amount || amount <= 0) { showToast('Enter a valid pay amount'); return; }
  if (!date)                   { showToast('Select a date'); return; }

  const { toSharesies, toKsVoluntary, toTermDeposit, toKsPayroll } = calcSplit(amount);

  state.payLogs.push({
    id:               uid(),
    amount,
    date,
    sharesiesAdded:   toSharesies,
    kiwisaverAdded:   toKsVoluntary,
    termDepositAdded: toTermDeposit,
    ksPayrollAdded:   toKsPayroll
  });
  state.payLogs.sort((a, b) => b.date.localeCompare(a.date));

  saveState();
  renderAll();
  showToast('Pay logged — accounts updated');

  document.getElementById('fn-pay-amount').value = '';
  document.getElementById('fn-pay-date').value   = today();
});

/* ============================================================
   MANUAL BALANCE CORRECTION
   ============================================================ */
document.getElementById('fn-balance-date').value = today();

document.getElementById('log-balance-btn').addEventListener('click', () => {
  const date        = document.getElementById('fn-balance-date').value;
  const sharesiesV  = document.getElementById('fn-sharesies').value;
  const kiwisaverV  = document.getElementById('fn-kiwisaver').value;
  const termV       = document.getElementById('fn-term-deposit').value;

  if (!date) { showToast('Select a date'); return; }
  if (sharesiesV === '' && kiwisaverV === '' && termV === '') {
    showToast('Enter at least one balance to correct'); return;
  }

  const correction = { id: uid(), date };
  if (sharesiesV  !== '') correction.sharesies   = parseFloat(sharesiesV);
  if (kiwisaverV  !== '') correction.kiwisaver   = parseFloat(kiwisaverV);
  if (termV       !== '') correction.termDeposit = parseFloat(termV);

  state.corrections.push(correction);
  state.corrections.sort((a, b) => b.date.localeCompare(a.date));

  saveState();
  renderAll();
  showToast('Balances corrected');

  document.getElementById('fn-sharesies').value     = '';
  document.getElementById('fn-kiwisaver').value     = '';
  document.getElementById('fn-term-deposit').value  = '';
  document.getElementById('fn-balance-date').value  = today();
});

/* ============================================================
   RENDER — FORTNIGHT PAGE
   ============================================================ */
function renderFortnight() {
  const { sharesies, kiwisaver, termDeposit } = computeBalances();
  const total   = sharesies + kiwisaver + termDeposit;
  const hasData = state.payLogs.length > 0 || state.corrections.length > 0;

  // Balance tiles
  document.getElementById('fn-current-balances').style.display = hasData ? 'block' : 'none';
  document.getElementById('fn-no-balances').style.display      = hasData ? 'none'  : 'block';

  if (hasData) {
    setText('fn-bal-sharesies', nzdShort(sharesies));
    setText('fn-bal-kiwisaver', nzdShort(kiwisaver));
    setText('fn-bal-term',      nzdShort(termDeposit));
    setText('fn-bal-total',     nzdShort(total));

    // Show date of most recent event
    const allDates = [...state.payLogs, ...state.corrections].map(e => e.date);
    const latestDate = allDates.sort().at(-1);
    setText('fn-bal-date', 'As of ' + fmtDate(latestDate));
  }

  // Action card — what to send this fortnight
  const latestPay = state.payLogs[0]; // already sorted newest-first
  document.getElementById('fn-action-card').style.display = latestPay ? 'block' : 'none';
  document.getElementById('fn-no-pay').style.display      = latestPay ? 'none'  : 'block';

  if (latestPay) {
    const { toSharesies, toKsVoluntary, toTermDeposit, toKsPayroll, toSpending, spendingPct } = calcSplit(latestPay.amount);

    setText('fn-action-pay', 'Based on ' + nzd(latestPay.amount) + ' gross · ' + fmtDate(latestPay.date));
    setText('fn-send-sharesies',   nzd(toSharesies));
    setText('fn-send-ks-voluntary',nzd(toKsVoluntary));
    setText('fn-send-term',        nzd(toTermDeposit));
    setText('fn-send-ks-payroll',  nzd(toKsPayroll));
    setText('fn-send-spending',    nzd(toSpending));
    setText('fn-spending-pct',     spendingPct + '% of pay · keep for living costs');

    document.getElementById('fn-row-sharesies').style.display    = toSharesies   > 0 ? 'flex' : 'none';
    document.getElementById('fn-row-ks-voluntary').style.display = toKsVoluntary > 0 ? 'flex' : 'none';
    document.getElementById('fn-row-term').style.display         = toTermDeposit > 0 ? 'flex' : 'none';
    document.getElementById('fn-row-ks-payroll').style.display   = toKsPayroll   > 0 ? 'flex' : 'none';

    // On-track status
    const deposit = depositRequired();
    const months  = monthsUntil(state.goal.targetYear);
    const trackEl = document.getElementById('fn-track-row');
    const trackTx = document.getElementById('fn-track-text');

    if (deposit > 0 && months > 0) {
      const needed               = Math.max(0, deposit - total);
      const requiredPerFortnight = (needed / months) * 12 / 26;
      const savingThisFortnight  = toSharesies + toKsVoluntary + toTermDeposit + toKsPayroll;
      const gap = requiredPerFortnight - savingThisFortnight;

      trackEl.style.display = 'block';
      if (gap <= 0) {
        trackTx.style.color   = 'var(--accent)';
        trackTx.textContent   = `On track for ${state.goal.targetYear} — saving ${nzd(savingThisFortnight)} this fortnight.`;
      } else {
        trackTx.style.color   = 'var(--danger)';
        trackTx.textContent   = `${nzd(gap)} short per fortnight to reach your ${state.goal.targetYear} goal.`;
      }
    } else {
      trackEl.style.display = 'none';
    }
  }
}

/* ============================================================
   RENDER — GOAL PAGE
   ============================================================ */
function renderGoal() {
  const { sharesies, kiwisaver, termDeposit } = computeBalances();
  const saved   = sharesies + kiwisaver + termDeposit;
  const deposit = depositRequired();
  const pct     = deposit > 0 ? Math.min(100, (saved / deposit) * 100) : 0;

  setText('goal-deposit-pct',  pct.toFixed(1) + '%');
  document.getElementById('goal-deposit-bar').style.width = pct + '%';
  setText('goal-saved',        nzdRound(saved));
  setText('goal-needed-total', nzdRound(Math.max(0, deposit - saved)));
  setText('goal-target',       nzdRound(deposit));
  setText('goal-sharesies',    nzd(sharesies));
  setText('goal-kiwisaver',    nzd(kiwisaver));
  setText('goal-term',         nzd(termDeposit));

  // ETA
  const etaEl   = document.getElementById('goal-eta');
  const etaDate = document.getElementById('goal-eta-date');
  const needed  = Math.max(0, deposit - saved);
  const months  = monthsUntil(state.goal.targetYear);

  if (needed <= 0 && deposit > 0) {
    etaEl.style.display = 'flex';
    etaDate.textContent = 'Goal reached!';
    etaDate.style.color = 'var(--accent)';
  } else if (state.payLogs.length > 0) {
    const latestPay = state.payLogs[0];
    const { toSharesies, toKsVoluntary, toTermDeposit, toKsPayroll } = calcSplit(latestPay.amount);
    const savingPerFortnight = toSharesies + toKsVoluntary + toTermDeposit + toKsPayroll;
    if (savingPerFortnight > 0) {
      const fortnightsNeeded = needed / savingPerFortnight;
      const eta = new Date();
      eta.setDate(eta.getDate() + Math.round(fortnightsNeeded * 14));
      const etaStr = eta.toLocaleDateString('en-NZ', { month: 'long', year: 'numeric' });
      const onTime = eta.getFullYear() <= state.goal.targetYear;
      etaEl.style.display = 'flex';
      etaDate.textContent = etaStr;
      etaDate.style.color = onTime ? 'var(--accent)' : 'var(--danger)';
    } else {
      etaEl.style.display = 'none';
    }
  } else {
    etaEl.style.display = 'none';
  }

  // Goal details
  setText('goal-price-display',    state.goal.homePrice ? nzdRound(state.goal.homePrice) : '—');
  setText('goal-depositpct-display', deposit > 0 ? nzdRound(deposit) + ' (' + state.goal.depositPct + '%)' : '—');
  setText('goal-year-display',     state.goal.targetYear || '—');

  if (deposit > 0 && months > 0) {
    const reqPerFortnight = (Math.max(0, deposit - saved) / months) * 12 / 26;
    setText('goal-per-fortnight', nzd(reqPerFortnight) + ' / fortnight');
  } else {
    setText('goal-per-fortnight', '—');
  }
}

/* ============================================================
   RENDER — HISTORY PAGE
   ============================================================ */
function renderHistory() {
  // Pay logs
  const payList  = document.getElementById('hist-pay-list');
  const payEmpty = document.getElementById('hist-pay-empty');

  if (state.payLogs.length === 0) {
    payEmpty.style.display = 'block';
    payList.innerHTML = '';
  } else {
    payEmpty.style.display = 'none';
    payList.innerHTML = state.payLogs.map(p => {
      const { toSharesies, toKsVoluntary, toTermDeposit, toKsPayroll } = calcSplit(p.amount);
      return `
        <div class="history-item">
          <div class="history-left">
            <span class="history-label">${nzd(p.amount)} gross pay</span>
            <span class="history-date">${fmtDate(p.date)}</span>
            <span class="history-breakdown">
              +${nzd(toSharesies)} Sharesies &nbsp;·&nbsp;
              +${nzd(toKsVoluntary + toKsPayroll)} KiwiSaver &nbsp;·&nbsp;
              +${nzd(toTermDeposit)} Term Deposit
            </span>
          </div>
          <button class="history-delete" data-type="pay" data-id="${p.id}" aria-label="Delete">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>`;
    }).join('');
  }

  // Corrections
  const corrList  = document.getElementById('hist-corr-list');
  const corrEmpty = document.getElementById('hist-corr-empty');

  if (state.corrections.length === 0) {
    corrEmpty.style.display = 'block';
    corrList.innerHTML = '';
  } else {
    corrEmpty.style.display = 'none';
    corrList.innerHTML = state.corrections.map(c => {
      const parts = [];
      if (c.sharesies   != null) parts.push(`Sharesies → ${nzd(c.sharesies)}`);
      if (c.kiwisaver   != null) parts.push(`KiwiSaver → ${nzd(c.kiwisaver)}`);
      if (c.termDeposit != null) parts.push(`Term Deposit → ${nzd(c.termDeposit)}`);
      return `
        <div class="history-item">
          <div class="history-left">
            <span class="history-label">Manual correction</span>
            <span class="history-date">${fmtDate(c.date)}</span>
            <span class="history-breakdown">${parts.join(' &nbsp;·&nbsp; ')}</span>
          </div>
          <button class="history-delete" data-type="corr" data-id="${c.id}" aria-label="Delete">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>`;
    }).join('');
  }

  document.querySelectorAll('.history-delete').forEach(btn => {
    btn.addEventListener('click', () => {
      const { type, id } = btn.dataset;
      if (type === 'pay')  state.payLogs     = state.payLogs.filter(p => p.id !== id);
      if (type === 'corr') state.corrections = state.corrections.filter(c => c.id !== id);
      saveState();
      renderAll();
      showToast('Entry deleted — accounts updated');
    });
  });
}

/* ============================================================
   RENDER — SETTINGS PAGE
   ============================================================ */
function initSettings() {
  document.getElementById('set-home-price').value    = state.goal.homePrice    || '';
  document.getElementById('set-deposit-pct').value   = state.goal.depositPct   || '';
  document.getElementById('set-target-year').value   = state.goal.targetYear   || '';
  document.getElementById('set-sharesies-pct').value = state.allocation.sharesiesPct;
  document.getElementById('set-ks-pct').value        = state.allocation.kiwisaverPct;
  document.getElementById('set-term-pct').value      = state.allocation.termDepositPct;
  document.getElementById('set-ks-employee').value   = state.kiwisaver.employeePct;
  document.getElementById('set-ks-employer').value   = state.kiwisaver.employerPct;
  updateAllocSummary();
}

function updateAllocSummary() {
  const sha = parseFloat(document.getElementById('set-sharesies-pct').value) || 0;
  const ks  = parseFloat(document.getElementById('set-ks-pct').value)        || 0;
  const td  = parseFloat(document.getElementById('set-term-pct').value)      || 0;
  const spending = Math.max(0, 100 - sha - ks - td);
  setText('set-spending-remainder', spending + '%');
  document.getElementById('set-alloc-warn').style.display = (sha + ks + td > 100) ? 'block' : 'none';
}

['set-sharesies-pct', 'set-ks-pct', 'set-term-pct'].forEach(id => {
  document.getElementById(id).addEventListener('input', updateAllocSummary);
});

document.getElementById('save-goal-btn').addEventListener('click', () => {
  state.goal.homePrice  = parseFloat(document.getElementById('set-home-price').value)  || 0;
  state.goal.depositPct = parseFloat(document.getElementById('set-deposit-pct').value) || 20;
  state.goal.targetYear = parseInt(document.getElementById('set-target-year').value)   || new Date().getFullYear() + 3;
  saveState();
  renderGoal();
  showToast('Goal saved');
});

document.getElementById('save-alloc-btn').addEventListener('click', () => {
  const sha = parseFloat(document.getElementById('set-sharesies-pct').value) || 0;
  const ks  = parseFloat(document.getElementById('set-ks-pct').value)        || 0;
  const td  = parseFloat(document.getElementById('set-term-pct').value)      || 0;
  if (sha + ks + td > 100) { showToast('Allocations exceed 100%'); return; }
  state.allocation.sharesiesPct   = sha;
  state.allocation.kiwisaverPct   = ks;
  state.allocation.termDepositPct = td;
  saveState();
  renderFortnight();
  showToast('Allocation saved');
});

document.getElementById('save-ks-btn').addEventListener('click', () => {
  state.kiwisaver.employeePct = parseFloat(document.getElementById('set-ks-employee').value) || 0;
  state.kiwisaver.employerPct = parseFloat(document.getElementById('set-ks-employer').value) || 0;
  saveState();
  renderFortnight();
  showToast('KiwiSaver settings saved');
});

/* ============================================================
   RENDER ALL
   ============================================================ */
function renderAll() {
  renderFortnight();
  renderGoal();
  renderHistory();
}

/* ============================================================
   INIT
   ============================================================ */
function init() {
  renderAll();
  initSettings();
}

init();
