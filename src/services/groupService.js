import { simplifyDebts } from './splitEngine.js';

export function getAuthorizedGroup(db, groupId, userId) {
  const group = db
    .prepare(
      `SELECT DISTINCT g.*
       FROM groups g
       LEFT JOIN group_members gm ON gm.group_id = g.id
       WHERE g.id = ? AND (g.created_by = ? OR gm.user_id = ?)`
    )
    .get(groupId, userId, userId);

  return group || null;
}

export function computeGroupLedger(db, groupId) {
  const members = db
    .prepare(
      `SELECT id, group_id, user_id, member_name, member_email, created_at
       FROM group_members
       WHERE group_id = ?
       ORDER BY id ASC`
    )
    .all(groupId);

  const expenses = db
    .prepare(
      `SELECT e.*, gm.member_name AS paid_by_name
       FROM expenses e
       JOIN group_members gm ON gm.id = e.paid_by_member_id
       WHERE e.group_id = ?
       ORDER BY e.expense_date DESC, e.id DESC`
    )
    .all(groupId);

  const splits = db
    .prepare(
      `SELECT es.expense_id, es.member_id, es.share_cents, es.percentage, gm.member_name
       FROM expense_splits es
       JOIN expenses e ON e.id = es.expense_id
       JOIN group_members gm ON gm.id = es.member_id
       WHERE e.group_id = ?`
    )
    .all(groupId);

  const settlements = db
    .prepare(
      `SELECT s.*,
              f.member_name AS from_name,
              t.member_name AS to_name
       FROM settlements s
       JOIN group_members f ON f.id = s.from_member_id
       JOIN group_members t ON t.id = s.to_member_id
       WHERE s.group_id = ?
       ORDER BY s.settled_at DESC, s.id DESC`
    )
    .all(groupId);

  const splitsByExpense = new Map();
  for (const s of splits) {
    if (!splitsByExpense.has(s.expense_id)) splitsByExpense.set(s.expense_id, []);
    splitsByExpense.get(s.expense_id).push(s);
  }

  const enrichedExpenses = expenses.map((e) => ({
    ...e,
    splits: splitsByExpense.get(e.id) || [],
  }));

  // Compute paid, owed, and settlement adjustments per member in integer cents
  const balanceMap = new Map();
  for (const m of members) {
    balanceMap.set(m.id, {
      memberId: m.id,
      userId: m.user_id,
      memberName: m.member_name,
      memberEmail: m.member_email,
      totalPaidCents: 0,
      totalShareCents: 0,
      settledOutCents: 0,
      settledInCents: 0,
      netCents: 0,
    });
  }

  let totalSpentCents = 0;
  const categoryTotals = {};

  for (const e of expenses) {
    totalSpentCents += e.amount_cents;
    categoryTotals[e.category] = (categoryTotals[e.category] || 0) + e.amount_cents;
    const payer = balanceMap.get(e.paid_by_member_id);
    if (payer) payer.totalPaidCents += e.amount_cents;
  }

  for (const s of splits) {
    const member = balanceMap.get(s.member_id);
    if (member) member.totalShareCents += s.share_cents;
  }

  for (const st of settlements) {
    const from = balanceMap.get(st.from_member_id);
    const to = balanceMap.get(st.to_member_id);
    if (from) from.settledOutCents += st.amount_cents;
    if (to) to.settledInCents += st.amount_cents;
  }

  const balances = Array.from(balanceMap.values()).map((b) => {
    // Net positive means others owe this member; negative means this member owes others.
    const netCents = b.totalPaidCents - b.totalShareCents + b.settledOutCents - b.settledInCents;
    return { ...b, netCents };
  });

  const simplifiedDebts = simplifyDebts(balances);

  const categories = Object.entries(categoryTotals)
    .map(([category, amountCents]) => ({ category, amountCents }))
    .sort((a, b) => b.amountCents - a.amountCents);

  return {
    members,
    balances,
    simplifiedDebts,
    expenses: enrichedExpenses,
    settlements,
    analytics: {
      totalSpentCents,
      expenseCount: expenses.length,
      settlementCount: settlements.length,
      categories,
    },
  };
}
