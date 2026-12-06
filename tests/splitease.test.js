import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDatabase } from '../src/db/database.js';
import { createApp } from '../src/app.js';
import { calculateSplits, simplifyDebts } from '../src/services/splitEngine.js';

function startTestServer() {
  const db = createDatabase(':memory:');
  const app = createApp({ db });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        db,
        server,
        baseUrl: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((res) => {
            server.close(() => {
              db.close();
              res();
            });
          }),
      });
    });
  });
}

test('calculateSplits handles equal splits with exact cent remainder distribution', () => {
  const splits = calculateSplits({
    amountCents: 10000,
    splitType: 'equal',
    participants: [{ memberId: 1 }, { memberId: 2 }, { memberId: 3 }],
  });
  assert.deepEqual(
    splits.map((s) => s.shareCents),
    [3334, 3333, 3333]
  );
  assert.equal(
    splits.reduce((acc, s) => acc + s.shareCents, 0),
    10000
  );
});

test('calculateSplits validates percentage splits and totals to 100%', () => {
  const splits = calculateSplits({
    amountCents: 1001,
    splitType: 'percentage',
    participants: [
      { memberId: 1, percentage: 50 },
      { memberId: 2, percentage: 30 },
      { memberId: 3, percentage: 20 },
    ],
  });
  assert.equal(
    splits.reduce((acc, s) => acc + s.shareCents, 0),
    1001
  );

  assert.throws(() =>
    calculateSplits({
      amountCents: 1000,
      splitType: 'percentage',
      participants: [
        { memberId: 1, percentage: 60 },
        { memberId: 2, percentage: 30 },
      ],
    })
  );
});

test('simplifyDebts minimizes cash-flow transfers across roommates', () => {
  const transfers = simplifyDebts([
    { memberId: 1, memberName: 'Aarav', netCents: 15000 },
    { memberId: 2, memberName: 'Rohan', netCents: -10000 },
    { memberId: 3, memberName: 'Kabir', netCents: -5000 },
  ]);
  assert.equal(transfers.length, 2);
  assert.deepEqual(transfers, [
    { fromMemberId: 2, fromName: 'Rohan', toMemberId: 1, toName: 'Aarav', amountCents: 10000 },
    { fromMemberId: 3, fromName: 'Kabir', toMemberId: 1, toName: 'Aarav', amountCents: 5000 },
  ]);
});

test('Full-stack API lifecycle: auth, group, expenses, simplified debts, settlement, CSV export', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Register user
    const regRes = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Jagrit Shaw', email: 'jagrit@test.edu', password: 'Password123' }),
    });
    assert.equal(regRes.status, 201);
    const { token, user } = await regRes.json();
    assert.ok(token);
    assert.equal(user.email, 'jagrit@test.edu');

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // 2. Create group with roommates
    const grpRes = await fetch(`${ctx.baseUrl}/api/groups`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Flat 402',
        description: 'Semester apartment',
        currency: 'INR',
        members: ['Rohan', 'Kabir'],
      }),
    });
    assert.equal(grpRes.status, 201);
    const { group } = await grpRes.json();

    // 3. Fetch group details & members
    const detailRes = await fetch(`${ctx.baseUrl}/api/groups/${group.id}`, { headers: authHeaders });
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.members.length, 3);
    const [jagrit, rohan, kabir] = detail.members;

    // 4. Add equal expense paid by Jagrit (₹3000)
    const expRes = await fetch(`${ctx.baseUrl}/api/groups/${group.id}/expenses`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Broadband Recharge',
        amountCents: 300000,
        category: 'Utilities',
        splitType: 'equal',
        paidByMemberId: jagrit.id,
        participants: [{ memberId: jagrit.id }, { memberId: rohan.id }, { memberId: kabir.id }],
      }),
    });
    assert.equal(expRes.status, 201);
    const expBody = await expRes.json();
    assert.equal(expBody.ledger.simplifiedDebts.length, 2);

    // 5. Record settlement from Rohan -> Jagrit (₹1000)
    const setRes = await fetch(`${ctx.baseUrl}/api/groups/${group.id}/settlements`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        fromMemberId: rohan.id,
        toMemberId: jagrit.id,
        amountCents: 100000,
        method: 'UPI',
        note: 'Settled broadband',
      }),
    });
    assert.equal(setRes.status, 201);
    const setBody = await setRes.json();
    assert.equal(setBody.ledger.simplifiedDebts.length, 1);
    assert.equal(setBody.ledger.simplifiedDebts[0].fromMemberId, kabir.id);
    assert.equal(setBody.ledger.simplifiedDebts[0].amountCents, 100000);

    // 6. Export CSV
    const csvRes = await fetch(`${ctx.baseUrl}/api/groups/${group.id}/export`, { headers: authHeaders });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.match(csvText, /Broadband Recharge/);
  } finally {
    await ctx.close();
  }
});
