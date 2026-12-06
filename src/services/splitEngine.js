/**
 * Calculates exact integer-cent splits for equal, exact, or percentage split modes.
 * Ensures the sum of computed shares strictly equals amountCents.
 */
export function calculateSplits({ amountCents, splitType, participants }) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new Error('Amount must be a positive integer in cents');
  }
  if (!Array.isArray(participants) || participants.length === 0) {
    throw new Error('At least one participant is required');
  }

  const seen = new Set();
  for (const p of participants) {
    if (!Number.isInteger(p.memberId) || p.memberId <= 0) {
      throw new Error('Invalid participant memberId');
    }
    if (seen.has(p.memberId)) {
      throw new Error('Duplicate participant in split');
    }
    seen.add(p.memberId);
  }

  if (splitType === 'equal') {
    const count = participants.length;
    const base = Math.floor(amountCents / count);
    const remainder = amountCents % count;
    return participants.map((p, idx) => ({
      memberId: p.memberId,
      shareCents: base + (idx < remainder ? 1 : 0),
      percentage: Number((100 / count).toFixed(2)),
    }));
  }

  if (splitType === 'exact') {
    let sum = 0;
    const result = participants.map((p) => {
      const share = Number(p.shareCents);
      if (!Number.isInteger(share) || share < 0) {
        throw new Error('Exact split shares must be non-negative integer cents');
      }
      sum += share;
      return { memberId: p.memberId, shareCents: share, percentage: null };
    });
    if (sum !== amountCents) {
      throw new Error(`Exact split sum (${sum}) must equal total expense (${amountCents})`);
    }
    return result;
  }

  if (splitType === 'percentage') {
    let pctSum = 0;
    for (const p of participants) {
      const pct = Number(p.percentage);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        throw new Error('Percentages must be between 0 and 100');
      }
      pctSum += pct;
    }
    if (Math.abs(pctSum - 100) > 0.05) {
      throw new Error(`Percentages must total 100% (got ${pctSum.toFixed(2)}%)`);
    }

    let allocated = 0;
    const raw = participants.map((p) => {
      const pct = Number(p.percentage);
      const exact = (amountCents * pct) / 100;
      const floorVal = Math.floor(exact);
      allocated += floorVal;
      return {
        memberId: p.memberId,
        shareCents: floorVal,
        fraction: exact - floorVal,
        percentage: pct,
      };
    });

    let remainder = amountCents - allocated;
    const byFraction = raw
      .map((item, idx) => ({ idx, fraction: item.fraction }))
      .sort((a, b) => b.fraction - a.fraction);

    for (let i = 0; i < remainder; i++) {
      raw[byFraction[i % byFraction.length].idx].shareCents += 1;
    }

    return raw.map(({ memberId, shareCents, percentage }) => ({
      memberId,
      shareCents,
      percentage,
    }));
  }

  throw new Error(`Unsupported split type: ${splitType}`);
}

/**
 * Greedy Cash-Flow Minimization algorithm.
 * Takes net balances per member (+ = owed money, - = owes money) and returns
 * the minimal list of direct transfers to settle all debts.
 */
export function simplifyDebts(memberBalances) {
  const creditors = [];
  const debtors = [];

  for (const m of memberBalances) {
    if (m.netCents > 0) {
      creditors.push({ memberId: m.memberId, memberName: m.memberName, amount: m.netCents });
    } else if (m.netCents < 0) {
      debtors.push({ memberId: m.memberId, memberName: m.memberName, amount: Math.abs(m.netCents) });
    }
  }

  const transfers = [];

  while (creditors.length > 0 && debtors.length > 0) {
    creditors.sort((a, b) => b.amount - a.amount);
    debtors.sort((a, b) => b.amount - a.amount);

    const creditor = creditors[0];
    const debtor = debtors[0];
    const transferAmount = Math.min(creditor.amount, debtor.amount);

    if (transferAmount > 0) {
      transfers.push({
        fromMemberId: debtor.memberId,
        fromName: debtor.memberName,
        toMemberId: creditor.memberId,
        toName: creditor.memberName,
        amountCents: transferAmount,
      });
    }

    creditor.amount -= transferAmount;
    debtor.amount -= transferAmount;

    if (creditor.amount === 0) creditors.shift();
    if (debtor.amount === 0) debtors.shift();
  }

  return transfers;
}
