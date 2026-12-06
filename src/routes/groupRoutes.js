import { Router } from 'express';
import { withTransaction } from '../db/database.js';
import { requireAuth } from '../utils/auth.js';
import { calculateSplits } from '../services/splitEngine.js';
import { computeGroupLedger, getAuthorizedGroup } from '../services/groupService.js';

const VALID_CATEGORIES = new Set(['Food', 'Rent', 'Utilities', 'Travel', 'Supplies', 'Entertainment', 'Other']);
const VALID_METHODS = new Set(['UPI', 'Cash', 'Bank Transfer', 'Card']);

export function createGroupRouter(db) {
  const router = Router();
  router.use(requireAuth(db));

  router.get('/', (req, res) => {
    const groups = db
      .prepare(
        `SELECT DISTINCT g.*
         FROM groups g
         LEFT JOIN group_members gm ON gm.group_id = g.id
         WHERE g.created_by = ? OR gm.user_id = ?
         ORDER BY g.created_at DESC, g.id DESC`
      )
      .all(req.user.id, req.user.id);

    const summaries = groups.map((g) => {
      const ledger = computeGroupLedger(db, g.id);
      const myMember = ledger.balances.find((b) => b.userId === req.user.id);
      return {
        ...g,
        memberCount: ledger.members.length,
        totalSpentCents: ledger.analytics.totalSpentCents,
        yourNetCents: myMember ? myMember.netCents : 0,
        pendingTransfers: ledger.simplifiedDebts.length,
      };
    });

    res.json({ groups: summaries });
  });

  router.post('/', (req, res) => {
    const { name, description = '', currency = 'INR', members = [] } = req.body || {};
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2) {
      return res.status(400).json({ error: 'Group name must be at least 2 characters' });
    }

    const cleanCurrency = ['INR', 'USD', 'EUR', 'GBP'].includes(String(currency).toUpperCase())
      ? String(currency).toUpperCase()
      : 'INR';

    const createdGroup = withTransaction(db, () => {
      const groupRes = db
        .prepare('INSERT INTO groups (name, description, currency, created_by) VALUES (?, ?, ?, ?)')
        .run(cleanName, String(description || '').trim(), cleanCurrency, req.user.id);
      const groupId = Number(groupRes.lastInsertRowid);

      const insertMember = db.prepare(
        'INSERT INTO group_members (group_id, user_id, member_name, member_email) VALUES (?, ?, ?, ?)'
      );
      const creatorFirstName = req.user.name.split(' ')[0] || req.user.name;
      insertMember.run(groupId, req.user.id, creatorFirstName, req.user.email);

      const seenNames = new Set([creatorFirstName.toLowerCase()]);
      if (Array.isArray(members)) {
        for (const m of members) {
          const mName = typeof m === 'string' ? m.trim() : String(m?.name || '').trim();
          const mEmail = typeof m === 'object' && m?.email ? String(m.email).trim().toLowerCase() : '';
          if (!mName || seenNames.has(mName.toLowerCase())) continue;
          seenNames.add(mName.toLowerCase());
          const linkedUser = mEmail
            ? db.prepare('SELECT id FROM users WHERE email = ?').get(mEmail)
            : null;
          insertMember.run(groupId, linkedUser ? linkedUser.id : null, mName, mEmail);
        }
      }

      return db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
    });

    res.status(201).json({ group: createdGroup });
  });

  router.get('/:id', (req, res) => {
    const groupId = Number(req.params.id);
    const group = getAuthorizedGroup(db, groupId, req.user.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const ledger = computeGroupLedger(db, groupId);
    res.json({ group, ...ledger });
  });

  router.delete('/:id', (req, res) => {
    const groupId = Number(req.params.id);
    const group = getAuthorizedGroup(db, groupId, req.user.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (group.created_by !== req.user.id) {
      return res.status(403).json({ error: 'Only the group creator can delete this group' });
    }
    db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
    res.json({ deleted: true });
  });

  router.post('/:id/members', (req, res) => {
    const groupId = Number(req.params.id);
    const group = getAuthorizedGroup(db, groupId, req.user.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const memberName = String(req.body?.name || '').trim();
    const memberEmail = String(req.body?.email || '').trim().toLowerCase();
    if (memberName.length < 1) {
      return res.status(400).json({ error: 'Member name is required' });
    }

    const dup = db
      .prepare('SELECT id FROM group_members WHERE group_id = ? AND lower(member_name) = lower(?)')
      .get(groupId, memberName);
    if (dup) {
      return res.status(409).json({ error: 'A member with that name already exists in this group' });
    }

    const linkedUser = memberEmail
      ? db.prepare('SELECT id FROM users WHERE email = ?').get(memberEmail)
      : null;

    const info = db
      .prepare('INSERT INTO group_members (group_id, user_id, member_name, member_email) VALUES (?, ?, ?, ?)')
      .run(groupId, linkedUser ? linkedUser.id : null, memberName, memberEmail);

    const member = db.prepare('SELECT * FROM group_members WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ member });
  });

  router.post('/:id/expenses', (req, res) => {
    const groupId = Number(req.params.id);
    const group = getAuthorizedGroup(db, groupId, req.user.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const {
      title,
      amountCents,
      category = 'Other',
      splitType = 'equal',
      paidByMemberId,
      expenseDate,
      notes = '',
      participants = [],
    } = req.body || {};

    const cleanTitle = String(title || '').trim();
    if (cleanTitle.length < 2) {
      return res.status(400).json({ error: 'Expense title must be at least 2 characters' });
    }

    const parsedAmount = Number(amountCents);
    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ error: 'Expense amount must be greater than zero' });
    }

    const payerId = Number(paidByMemberId);
    const payer = db
      .prepare('SELECT id FROM group_members WHERE id = ? AND group_id = ?')
      .get(payerId, groupId);
    if (!payer) {
      return res.status(400).json({ error: 'Invalid payer selected for this group' });
    }

    const groupMemberRows = db.prepare('SELECT id FROM group_members WHERE group_id = ?').all(groupId);
    const validIds = new Set(groupMemberRows.map((m) => m.id));
    for (const p of participants) {
      if (!validIds.has(Number(p.memberId))) {
        return res.status(400).json({ error: 'All split participants must belong to this group' });
      }
    }

    let computedSplits;
    try {
      computedSplits = calculateSplits({
        amountCents: parsedAmount,
        splitType,
        participants: participants.map((p) => ({
          memberId: Number(p.memberId),
          shareCents: p.shareCents !== undefined ? Number(p.shareCents) : undefined,
          percentage: p.percentage !== undefined ? Number(p.percentage) : undefined,
        })),
      });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const cleanCategory = VALID_CATEGORIES.has(category) ? category : 'Other';
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(expenseDate || ''))
      ? String(expenseDate)
      : new Date().toISOString().slice(0, 10);

    const expenseId = withTransaction(db, () => {
      const expRes = db
        .prepare(
          `INSERT INTO expenses (group_id, title, amount_cents, category, split_type, paid_by_member_id, expense_date, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          groupId,
          cleanTitle,
          parsedAmount,
          cleanCategory,
          splitType,
          payerId,
          cleanDate,
          String(notes || '').trim(),
          req.user.id
        );

      const newId = Number(expRes.lastInsertRowid);
      const insertSplit = db.prepare(
        'INSERT INTO expense_splits (expense_id, member_id, share_cents, percentage) VALUES (?, ?, ?, ?)'
      );
      for (const s of computedSplits) {
        insertSplit.run(newId, s.memberId, s.shareCents, s.percentage);
      }
      return newId;
    });

    res.status(201).json({ expenseId, ledger: computeGroupLedger(db, groupId) });
  });

  router.delete('/:id/expenses/:expenseId', (req, res) => {
    const groupId = Number(req.params.id);
    const expenseId = Number(req.params.expenseId);
    const group = getAuthorizedGroup(db, groupId, req.user.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const info = db.prepare('DELETE FROM expenses WHERE id = ? AND group_id = ?').run(expenseId, groupId);
    if (info.changes === 0) return res.status(404).json({ error: 'Expense not found' });
    res.json({ deleted: true, ledger: computeGroupLedger(db, groupId) });
  });

  router.post('/:id/settlements', (req, res) => {
    const groupId = Number(req.params.id);
    const group = getAuthorizedGroup(db, groupId, req.user.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const fromId = Number(req.body?.fromMemberId);
    const toId = Number(req.body?.toMemberId);
    const amountCents = Number(req.body?.amountCents);
    const method = VALID_METHODS.has(req.body?.method) ? req.body.method : 'UPI';
    const note = String(req.body?.note || '').trim();

    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      return res.status(400).json({ error: 'Settlement amount must be greater than zero' });
    }
    if (fromId === toId) {
      return res.status(400).json({ error: 'Payer and recipient must be different members' });
    }

    const fromMember = db.prepare('SELECT id FROM group_members WHERE id = ? AND group_id = ?').get(fromId, groupId);
    const toMember = db.prepare('SELECT id FROM group_members WHERE id = ? AND group_id = ?').get(toId, groupId);
    if (!fromMember || !toMember) {
      return res.status(400).json({ error: 'Both members must belong to this group' });
    }

    const info = db
      .prepare(
        `INSERT INTO settlements (group_id, from_member_id, to_member_id, amount_cents, method, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(groupId, fromId, toId, amountCents, method, note, req.user.id);

    res.status(201).json({
      settlementId: Number(info.lastInsertRowid),
      ledger: computeGroupLedger(db, groupId),
    });
  });

  router.delete('/:id/settlements/:settlementId', (req, res) => {
    const groupId = Number(req.params.id);
    const settlementId = Number(req.params.settlementId);
    const group = getAuthorizedGroup(db, groupId, req.user.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const info = db
      .prepare('DELETE FROM settlements WHERE id = ? AND group_id = ?')
      .run(settlementId, groupId);
    if (info.changes === 0) return res.status(404).json({ error: 'Settlement not found' });
    res.json({ deleted: true, ledger: computeGroupLedger(db, groupId) });
  });

  router.get('/:id/export', (req, res) => {
    const groupId = Number(req.params.id);
    const group = getAuthorizedGroup(db, groupId, req.user.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const ledger = computeGroupLedger(db, groupId);
    const escapeCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Date', 'Title', 'Category', 'Amount', 'Currency', 'Paid By', 'Split Type', 'Split Details', 'Notes'].join(',');
    const rows = ledger.expenses.map((e) => {
      const splitDetails = e.splits
        .map((s) => `${s.member_name}: ${(s.share_cents / 100).toFixed(2)}`)
        .join(' | ');
      return [
        escapeCsv(e.expense_date),
        escapeCsv(e.title),
        escapeCsv(e.category),
        (e.amount_cents / 100).toFixed(2),
        escapeCsv(group.currency),
        escapeCsv(e.paid_by_name),
        escapeCsv(e.split_type),
        escapeCsv(splitDetails),
        escapeCsv(e.notes),
      ].join(',');
    });

    const csv = [header, ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${group.name.replace(/[^a-z0-9-_]/gi, '_')}_expenses.csv"`);
    res.send(csv);
  });

  return router;
}
