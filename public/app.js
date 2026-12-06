const state = {
  token: localStorage.getItem('splitease_token') || '',
  user: null,
  groups: [],
  activeGroupId: null,
  activeLedger: null,
  splitType: 'equal',
};

const CURRENCY_SYMBOLS = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(cents, currency = 'INR') {
  const sym = CURRENCY_SYMBOLS[currency] || '₹';
  const sign = cents < 0 ? '-' : '';
  return `${sign}${sym}${(Math.abs(cents) / 100).toFixed(2)}`;
}

function showToast(message, isError = false) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  const res = await fetch(path, { ...options, headers });
  if (res.status === 401 && state.token) {
    logout();
    throw new Error('Session expired. Please sign in again.');
  }
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) {
    throw new Error(data?.error || 'Request failed');
  }
  return data;
}

function setAuth(user, token) {
  state.user = user;
  state.token = token;
  localStorage.setItem('splitease_token', token);
}

function logout() {
  state.user = null;
  state.token = '';
  state.groups = [];
  state.activeGroupId = null;
  state.activeLedger = null;
  localStorage.removeItem('splitease_token');
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('auth-view').classList.remove('hidden');
}

function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

async function enterApp() {
  document.getElementById('auth-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  document.getElementById('user-name').textContent = state.user.name;
  document.getElementById('user-email').textContent = state.user.email;
  document.getElementById('user-avatar').textContent = (state.user.name[0] || 'U').toUpperCase();
  await loadGroups();
}

async function loadGroups() {
  const { groups } = await api('/api/groups');
  state.groups = groups;
  renderGroupsSidebar();

  if (groups.length === 0) {
    state.activeGroupId = null;
    state.activeLedger = null;
    document.getElementById('empty-state').classList.remove('hidden');
    document.getElementById('group-workspace').classList.add('hidden');
    return;
  }

  document.getElementById('empty-state').classList.add('hidden');
  document.getElementById('group-workspace').classList.remove('hidden');

  const targetId = groups.some((g) => g.id === state.activeGroupId) ? state.activeGroupId : groups[0].id;
  await selectGroup(targetId);
}

function renderGroupsSidebar() {
  const nav = document.getElementById('groups-list');
  nav.innerHTML = state.groups
    .map((g) => {
      const active = g.id === state.activeGroupId ? 'active' : '';
      const netClass = g.yourNetCents > 0 ? 'positive' : g.yourNetCents < 0 ? 'negative' : '';
      return `
        <button type="button" class="group-nav-item ${active}" data-group-id="${g.id}">
          <span class="group-nav-title">${esc(g.name)}</span>
          <span class="group-nav-meta">
            <span>${g.memberCount} members</span>
            <span class="${netClass}">${formatMoney(g.yourNetCents, g.currency)}</span>
          </span>
        </button>
      `;
    })
    .join('');

  nav.querySelectorAll('[data-group-id]').forEach((btn) => {
    btn.addEventListener('click', () => selectGroup(Number(btn.dataset.groupId)));
  });
}

async function selectGroup(groupId) {
  state.activeGroupId = groupId;
  renderGroupsSidebar();
  const ledger = await api(`/api/groups/${groupId}`);
  state.activeLedger = ledger;
  renderWorkspace();
}

function renderWorkspace() {
  const data = state.activeLedger;
  if (!data) return;
  const { group, members, balances, simplifiedDebts, expenses, settlements, analytics } = data;
  const cur = group.currency;

  document.getElementById('group-currency-badge').textContent = cur;
  document.getElementById('group-title').textContent = group.name;
  document.getElementById('group-desc').textContent = group.description || 'Shared expense workspace';

  const myBalance = balances.find((b) => b.userId === state.user.id);
  const myNet = myBalance ? myBalance.netCents : 0;

  document.getElementById('kpi-total-spent').textContent = formatMoney(analytics.totalSpentCents, cur);
  document.getElementById('kpi-expense-count').textContent = `${analytics.expenseCount} expense(s)`;

  const balEl = document.getElementById('kpi-your-balance');
  balEl.textContent = formatMoney(myNet, cur);
  balEl.className = `kpi-value ${myNet > 0 ? 'positive' : myNet < 0 ? 'negative' : ''}`;
  document.getElementById('kpi-your-status').textContent =
    myNet > 0 ? 'You are owed money' : myNet < 0 ? 'You owe to the group' : 'All settled up';

  document.getElementById('kpi-transfer-count').textContent = String(simplifiedDebts.length);
  document.getElementById('kpi-member-count').textContent = String(members.length);

  // Simplified Debts
  const debtsEl = document.getElementById('simplified-debts-list');
  if (simplifiedDebts.length === 0) {
    debtsEl.innerHTML = '<div class="list-row"><span>Everyone is completely settled up!</span><span class="tag">0 due</span></div>';
  } else {
    debtsEl.innerHTML = simplifiedDebts
      .map(
        (t) => `
      <div class="list-row">
        <div>
          <strong>${esc(t.fromName)}</strong> pays <strong>${esc(t.toName)}</strong>
        </div>
        <div style="display:flex;align-items:center;gap:10px;">
          <strong>${formatMoney(t.amountCents, cur)}</strong>
          <button type="button" class="btn btn-secondary btn-sm settle-suggestion-btn"
            data-from="${t.fromMemberId}" data-to="${t.toMemberId}" data-cents="${t.amountCents}">
            Pay
          </button>
        </div>
      </div>`
      )
      .join('');
    debtsEl.querySelectorAll('.settle-suggestion-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        prepareSettlementModal(
          Number(btn.dataset.from),
          Number(btn.dataset.to),
          (Number(btn.dataset.cents) / 100).toFixed(2)
        );
      });
    });
  }

  // Member Balances
  const balList = document.getElementById('member-balances-list');
  balList.innerHTML = balances
    .map((b) => {
      const cls = b.netCents > 0 ? 'positive' : b.netCents < 0 ? 'negative' : '';
      const label = b.netCents > 0 ? 'gets back' : b.netCents < 0 ? 'owes' : 'settled';
      return `
      <div class="list-row">
        <div>
          <strong>${esc(b.memberName)}</strong>
          <div class="muted" style="font-size:0.78rem;">Paid ${formatMoney(b.totalPaidCents, cur)} · Share ${formatMoney(b.totalShareCents, cur)}</div>
        </div>
        <div style="text-align:right;">
          <strong class="${cls}">${formatMoney(b.netCents, cur)}</strong>
          <div class="muted" style="font-size:0.74rem;">${label}</div>
        </div>
      </div>`;
    })
    .join('');

  // Category Chart
  const chartEl = document.getElementById('category-chart');
  if (analytics.categories.length === 0) {
    chartEl.innerHTML = '<div class="muted">Add expenses to view category analytics.</div>';
  } else {
    const maxVal = analytics.categories[0].amountCents || 1;
    chartEl.innerHTML = analytics.categories
      .map((c) => {
        const pct = Math.max(4, Math.round((c.amountCents / maxVal) * 100));
        return `
        <div class="bar-row">
          <span>${esc(c.category)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          <strong style="text-align:right;">${formatMoney(c.amountCents, cur)}</strong>
        </div>`;
      })
      .join('');
  }

  // Recent Settlements
  const setList = document.getElementById('settlements-list');
  if (settlements.length === 0) {
    setList.innerHTML = '<div class="muted">No settlements recorded yet.</div>';
  } else {
    setList.innerHTML = settlements
      .map(
        (s) => `
      <div class="list-row">
        <div>
          <strong>${esc(s.from_name)}</strong> → <strong>${esc(s.to_name)}</strong>
          <div class="muted" style="font-size:0.78rem;">${esc(s.method)}${s.note ? ` · ${esc(s.note)}` : ''}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <strong class="positive">${formatMoney(s.amount_cents, cur)}</strong>
          <button type="button" class="btn btn-ghost btn-sm del-settlement-btn" data-id="${s.id}">&times;</button>
        </div>
      </div>`
      )
      .join('');
    setList.querySelectorAll('.del-settlement-btn').forEach((btn) => {
      btn.addEventListener('click', () => deleteSettlement(Number(btn.dataset.id)));
    });
  }

  renderExpensesList();
}

function renderExpensesList() {
  if (!state.activeLedger) return;
  const { expenses, group } = state.activeLedger;
  const cur = group.currency;
  const q = document.getElementById('expense-search').value.trim().toLowerCase();
  const filtered = q
    ? expenses.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q) ||
          e.paid_by_name.toLowerCase().includes(q)
      )
    : expenses;

  const list = document.getElementById('expenses-list');
  if (filtered.length === 0) {
    list.innerHTML = '<div class="muted">No matching expenses found.</div>';
    return;
  }

  list.innerHTML = filtered
    .map(
      (e) => `
    <div class="expense-item">
      <div>
        <div class="expense-title-row">
          <strong>${esc(e.title)}</strong>
          <span class="tag">${esc(e.category)}</span>
          <span class="tag" style="background:#eef2ff;color:#3730a3;">${esc(e.split_type)}</span>
        </div>
        <div class="expense-meta">
          Paid by <strong>${esc(e.paid_by_name)}</strong> on ${esc(e.expense_date)}
          ${e.notes ? ` · ${esc(e.notes)}` : ''}
        </div>
        <div class="expense-splits">
          ${e.splits
            .map((s) => `<span class="split-pill">${esc(s.member_name)}: ${formatMoney(s.share_cents, cur)}</span>`)
            .join('')}
        </div>
      </div>
      <div class="expense-right">
        <span class="expense-amount">${formatMoney(e.amount_cents, cur)}</span>
        <button type="button" class="btn btn-ghost btn-sm del-expense-btn" data-id="${e.id}">Delete</button>
      </div>
    </div>`
    )
    .join('');

  list.querySelectorAll('.del-expense-btn').forEach((btn) => {
    btn.addEventListener('click', () => deleteExpense(Number(btn.dataset.id)));
  });
}

async function deleteExpense(expenseId) {
  await api(`/api/groups/${state.activeGroupId}/expenses/${expenseId}`, { method: 'DELETE' });
  showToast('Expense removed');
  await loadGroups();
}

async function deleteSettlement(settlementId) {
  await api(`/api/groups/${state.activeGroupId}/settlements/${settlementId}`, { method: 'DELETE' });
  showToast('Settlement deleted');
  await loadGroups();
}

function prepareExpenseModal() {
  const { members } = state.activeLedger;
  const paidSelect = document.getElementById('exp-paid-by');
  paidSelect.innerHTML = members
    .map((m) => `<option value="${m.id}">${esc(m.member_name)}</option>`)
    .join('');
  document.getElementById('exp-date').value = new Date().toISOString().slice(0, 10);
  document.getElementById('exp-title').value = '';
  document.getElementById('exp-amount').value = '';
  document.getElementById('exp-notes').value = '';
  setSplitMode('equal');
  openModal('expense-modal');
}

function setSplitMode(mode) {
  state.splitType = mode;
  document.querySelectorAll('.split-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.split === mode);
  });
  renderSplitParticipants();
}

function renderSplitParticipants() {
  if (!state.activeLedger) return;
  const { members } = state.activeLedger;
  const box = document.getElementById('split-participants-box');
  const hint = document.getElementById('split-validation-hint');
  const totalAmount = Number(document.getElementById('exp-amount').value || 0);

  if (state.splitType === 'equal') {
    box.innerHTML = members
      .map(
        (m) => `
      <div class="split-participant-row">
        <label>
          <input type="checkbox" class="split-check" value="${m.id}" checked />
          ${esc(m.member_name)}
        </label>
        <span class="muted">Equal share</span>
      </div>`
      )
      .join('');
    hint.textContent = 'Select members included in this split.';
  } else if (state.splitType === 'exact') {
    const defaultEach = members.length ? (totalAmount / members.length).toFixed(2) : '0.00';
    box.innerHTML = members
      .map(
        (m) => `
      <div class="split-participant-row">
        <label>
          <input type="checkbox" class="split-check" value="${m.id}" checked />
          ${esc(m.member_name)}
        </label>
        <input type="number" step="0.01" min="0" class="split-input" data-member="${m.id}" value="${defaultEach}" />
      </div>`
      )
      .join('');
    hint.textContent = 'Exact amounts must sum up to the total expense.';
  } else {
    const defaultPct = members.length ? (100 / members.length).toFixed(2) : '0';
    box.innerHTML = members
      .map(
        (m) => `
      <div class="split-participant-row">
        <label>
          <input type="checkbox" class="split-check" value="${m.id}" checked />
          ${esc(m.member_name)}
        </label>
        <input type="number" step="0.01" min="0" max="100" class="split-input" data-member="${m.id}" value="${defaultPct}" />
      </div>`
      )
      .join('');
    hint.textContent = 'Percentages across checked members must total 100%.';
  }
}

function prepareSettlementModal(fromId = null, toId = null, amount = '') {
  const { members } = state.activeLedger;
  const opts = members.map((m) => `<option value="${m.id}">${esc(m.member_name)}</option>`).join('');
  const fromSel = document.getElementById('set-from');
  const toSel = document.getElementById('set-to');
  fromSel.innerHTML = opts;
  toSel.innerHTML = opts;
  if (fromId) fromSel.value = String(fromId);
  if (toId) toSel.value = String(toId);
  else if (members.length > 1) toSel.value = String(members[1].id);
  document.getElementById('set-amount').value = amount;
  document.getElementById('set-note').value = '';
  openModal('settle-modal');
}

// Event Listeners
document.getElementById('tab-login').addEventListener('click', () => {
  document.getElementById('tab-login').classList.add('active');
  document.getElementById('tab-register').classList.remove('active');
  document.getElementById('login-form').classList.remove('hidden');
  document.getElementById('register-form').classList.add('hidden');
});

document.getElementById('tab-register').addEventListener('click', () => {
  document.getElementById('tab-register').classList.add('active');
  document.getElementById('tab-login').classList.remove('active');
  document.getElementById('register-form').classList.remove('hidden');
  document.getElementById('login-form').classList.add('hidden');
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: document.getElementById('login-email').value,
        password: document.getElementById('login-password').value,
      }),
    });
    setAuth(data.user, data.token);
    await enterApp();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('reg-name').value,
        email: document.getElementById('reg-email').value,
        password: document.getElementById('reg-password').value,
      }),
    });
    setAuth(data.user, data.token);
    await enterApp();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('demo-login-btn').addEventListener('click', async () => {
  try {
    const data = await api('/api/auth/demo', { method: 'POST' });
    setAuth(data.user, data.token);
    await enterApp();
    showToast('Welcome to the SplitEase demo workspace!');
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('logout-btn').addEventListener('click', logout);
document.getElementById('open-group-modal').addEventListener('click', () => openModal('group-modal'));
document.getElementById('empty-new-group-btn').addEventListener('click', () => openModal('group-modal'));
document.getElementById('open-member-modal').addEventListener('click', () => openModal('member-modal'));
document.getElementById('open-expense-modal').addEventListener('click', prepareExpenseModal);
document.getElementById('open-settle-modal').addEventListener('click', () => prepareSettlementModal());
document.getElementById('expense-search').addEventListener('input', renderExpensesList);

document.getElementById('export-csv-btn').addEventListener('click', async () => {
  try {
    const res = await fetch(`/api/groups/${state.activeGroupId}/export`, {
      headers: { Authorization: `Bearer ${state.token}` },
    });
    if (!res.ok) throw new Error('Export failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.activeLedger.group.name.replace(/[^a-z0-9-_]/gi, '_')}_expenses.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported CSV ledger');
  } catch (err) {
    showToast(err.message, true);
  }
});

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});

document.querySelectorAll('.split-tab').forEach((btn) => {
  btn.addEventListener('click', () => setSplitMode(btn.dataset.split));
});

document.getElementById('group-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const membersRaw = document.getElementById('grp-members').value;
    const members = membersRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const { group } = await api('/api/groups', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('grp-name').value,
        description: document.getElementById('grp-desc').value,
        currency: document.getElementById('grp-currency').value,
        members,
      }),
    });
    closeModal('group-modal');
    e.target.reset();
    state.activeGroupId = group.id;
    showToast(`Created group "${group.name}"`);
    await loadGroups();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('member-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api(`/api/groups/${state.activeGroupId}/members`, {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('mem-name').value,
        email: document.getElementById('mem-email').value,
      }),
    });
    closeModal('member-modal');
    e.target.reset();
    showToast('Member added to group');
    await loadGroups();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('expense-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const amountCents = Math.round(Number(document.getElementById('exp-amount').value) * 100);
    const checked = Array.from(document.querySelectorAll('.split-check:checked')).map((el) => Number(el.value));
    const participants = checked.map((memberId) => {
      if (state.splitType === 'equal') return { memberId };
      const input = document.querySelector(`.split-input[data-member="${memberId}"]`);
      const val = Number(input?.value || 0);
      if (state.splitType === 'exact') return { memberId, shareCents: Math.round(val * 100) };
      return { memberId, percentage: val };
    });

    await api(`/api/groups/${state.activeGroupId}/expenses`, {
      method: 'POST',
      body: JSON.stringify({
        title: document.getElementById('exp-title').value,
        amountCents,
        category: document.getElementById('exp-category').value,
        splitType: state.splitType,
        paidByMemberId: Number(document.getElementById('exp-paid-by').value),
        expenseDate: document.getElementById('exp-date').value,
        notes: document.getElementById('exp-notes').value,
        participants,
      }),
    });
    closeModal('expense-modal');
    showToast('Expense added and balances recalculated');
    await loadGroups();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('settle-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const amountCents = Math.round(Number(document.getElementById('set-amount').value) * 100);
    await api(`/api/groups/${state.activeGroupId}/settlements`, {
      method: 'POST',
      body: JSON.stringify({
        fromMemberId: Number(document.getElementById('set-from').value),
        toMemberId: Number(document.getElementById('set-to').value),
        amountCents,
        method: document.getElementById('set-method').value,
        note: document.getElementById('set-note').value,
      }),
    });
    closeModal('settle-modal');
    showToast('Settlement recorded');
    await loadGroups();
  } catch (err) {
    showToast(err.message, true);
  }
});

// Boot
(async function init() {
  if (!state.token) return;
  try {
    const { user } = await api('/api/auth/me');
    state.user = user;
    await enterApp();
  } catch {
    logout();
  }
})();
