import { createDatabase, withTransaction } from './database.js';
import { hashPassword } from '../utils/auth.js';
import { calculateSplits } from '../services/splitEngine.js';

export function seedDemoData(db) {
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@splitease.app');
  if (existing) {
    return existing.id;
  }

  return withTransaction(db, () => {
    const insertUser = db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)');
    const userRes = insertUser.run('Aarav Sharma', 'demo@splitease.app', hashPassword('Demo@1234'));
    const userId = Number(userRes.lastInsertRowid);

    const insertGroup = db.prepare(
      'INSERT INTO groups (name, description, currency, created_by) VALUES (?, ?, ?, ?)'
    );
    const insertMember = db.prepare(
      'INSERT INTO group_members (group_id, user_id, member_name, member_email) VALUES (?, ?, ?, ?)'
    );
    const insertExpense = db.prepare(`
      INSERT INTO expenses (group_id, title, amount_cents, category, split_type, paid_by_member_id, expense_date, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertSplit = db.prepare(
      'INSERT INTO expense_splits (expense_id, member_id, share_cents, percentage) VALUES (?, ?, ?, ?)'
    );
    const insertSettlement = db.prepare(`
      INSERT INTO settlements (group_id, from_member_id, to_member_id, amount_cents, method, note, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    // Group 1: Hostel Room 304
    const g1Id = Number(
      insertGroup.run('Hostel Room 304', 'Monthly hostel bills, Wi-Fi, and late-night food runs', 'INR', userId)
        .lastInsertRowid
    );
    const aarav1 = Number(insertMember.run(g1Id, userId, 'Aarav', 'demo@splitease.app').lastInsertRowid);
    const rohan1 = Number(insertMember.run(g1Id, null, 'Rohan', 'rohan@campus.edu').lastInsertRowid);
    const kabir1 = Number(insertMember.run(g1Id, null, 'Kabir', 'kabir@campus.edu').lastInsertRowid);
    const meera1 = Number(insertMember.run(g1Id, null, 'Meera', 'meera@campus.edu').lastInsertRowid);

    const addExp = (groupId, title, amountCents, category, splitType, paidBy, date, notes, participants) => {
      const expId = Number(
        insertExpense.run(groupId, title, amountCents, category, splitType, paidBy, date, notes, userId)
          .lastInsertRowid
      );
      const splits = calculateSplits({ amountCents, splitType, participants });
      for (const s of splits) {
        insertSplit.run(expId, s.memberId, s.shareCents, s.percentage);
      }
    };

    const g1All = [{ memberId: aarav1 }, { memberId: rohan1 }, { memberId: kabir1 }, { memberId: meera1 }];
    addExp(g1Id, 'ACT Fibernet Wi-Fi Bill', 119900, 'Utilities', 'equal', aarav1, '2026-12-01', 'December fiber plan', g1All);
    addExp(g1Id, 'Dominos Late Night Pizza', 164000, 'Food', 'equal', rohan1, '2026-12-02', 'Exam prep dinner', g1All);
    addExp(
      g1Id,
      'Room Water Dispenser & Groceries',
      240000,
      'Supplies',
      'percentage',
      kabir1,
      '2026-12-03',
      'Extra snacks for Aarav & Rohan',
      [
        { memberId: aarav1, percentage: 30 },
        { memberId: rohan1, percentage: 30 },
        { memberId: kabir1, percentage: 20 },
        { memberId: meera1, percentage: 20 },
      ]
    );
    addExp(
      g1Id,
      'Electricity Bill Split',
      185000,
      'Rent',
      'exact',
      aarav1,
      '2026-12-04',
      'AC usage weighted',
      [
        { memberId: aarav1, shareCents: 45000 },
        { memberId: rohan1, shareCents: 55000 },
        { memberId: kabir1, shareCents: 45000 },
        { memberId: meera1, shareCents: 40000 },
      ]
    );

    insertSettlement.run(g1Id, meera1, aarav1, 50000, 'UPI', 'Partial Wi-Fi + Electricity share', userId);

    // Group 2: Goa Semester Break Trip
    const g2Id = Number(
      insertGroup.run('Goa Semester Trip', 'Post-finals beach trip bookings, scooters & cafes', 'INR', userId)
        .lastInsertRowid
    );
    const aarav2 = Number(insertMember.run(g2Id, userId, 'Aarav', 'demo@splitease.app').lastInsertRowid);
    const diya2 = Number(insertMember.run(g2Id, null, 'Diya', 'diya@campus.edu').lastInsertRowid);
    const vikram2 = Number(insertMember.run(g2Id, null, 'Vikram', 'vikram@campus.edu').lastInsertRowid);

    const g2All = [{ memberId: aarav2 }, { memberId: diya2 }, { memberId: vikram2 }];
    addExp(g2Id, 'Airbnb Beach Villa (2 Nights)', 960000, 'Rent', 'equal', aarav2, '2026-11-28', 'Anjuna stay', g2All);
    addExp(g2Id, 'Scooter Rentals + Fuel', 270000, 'Travel', 'equal', diya2, '2026-11-29', '3 Activas for 2 days', g2All);
    addExp(g2Id, 'Shack Seafood Dinner', 330000, 'Food', 'equal', vikram2, '2026-11-30', 'Sunset dinner', g2All);

    return userId;
  });
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));
if (isDirectRun) {
  const db = createDatabase();
  const id = seedDemoData(db);
  console.log(`Seeded SplitEase demo data (userId=${id}).`);
  db.close();
}
