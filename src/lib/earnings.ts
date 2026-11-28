import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "./db";
import { monthRange } from "./format";
import { ledgerBalance, type LedgerBalance } from "./sales-core";

export type Funnel = {
  calls: number;
  connected: number;
  linksSent: number;
  applied: number;
  approved: number;
  rejected: number;
  earning: number;
  agentPayout: number;
};

const userFilter = (ids: string[] | null) => (ids === null ? {} : { userId: { in: ids } });

/**
 * Funnel numbers for a set of users (null = everyone) in [from, to).
 * DATE RULE used everywhere in the app: calls by call time, links by the date
 * the link was sent, approvals / rejections / earnings by the decision date.
 */
export async function funnelStats(userIds: string[] | null, from: Date, to: Date): Promise<Funnel> {
  const uf = userFilter(userIds);
  const [calls, connected, linksSent, applied, approvedAgg, rejected] = await Promise.all([
    db.activity.count({ where: { ...uf, type: "CALL", createdAt: { gte: from, lt: to } } }),
    db.activity.count({ where: { ...uf, type: "CALL", outcome: "CONNECTED", createdAt: { gte: from, lt: to } } }),
    db.sale.count({ where: { ...uf, sentAt: { gte: from, lt: to } } }),
    db.sale.count({
      where: { ...uf, OR: [{ appliedAt: { gte: from, lt: to } }, { appliedAt: null, status: "APPLIED", sentAt: { gte: from, lt: to } }] },
    }),
    db.sale.aggregate({
      where: { ...uf, status: "APPROVED", decidedAt: { gte: from, lt: to } },
      _count: true,
      _sum: { earning: true, agentPayout: true },
    }),
    db.sale.count({ where: { ...uf, status: "REJECTED", decidedAt: { gte: from, lt: to } } }),
  ]);
  return {
    calls,
    connected,
    linksSent,
    applied,
    approved: approvedAgg._count,
    rejected,
    earning: approvedAgg._sum.earning ?? 0,
    agentPayout: approvedAgg._sum.agentPayout ?? 0,
  };
}

export type LeaderRow = {
  userId: string;
  name: string;
  role: string;
  active: boolean;
  calls: number;
  linksSent: number;
  approved: number;
  earning: number;
  agentPayout: number;
  target: { sales: number; earning: number; callsPerDay: number } | null;
};

/**
 * Per-user monthly performance, sorted by earning desc. Deactivated users stay
 * in the list for any month in which they have calls, links or approvals, so
 * totals always match the dashboard and the payout sheet.
 */
export async function getLeaderboard(monthKey: string, userIds: string[] | null): Promise<LeaderRow[]> {
  const { start, end } = monthRange(monthKey);
  const users = await db.user.findMany({
    where: { role: { in: ["AGENT", "TEAM_LEADER"] }, ...(userIds === null ? {} : { id: { in: userIds } }) },
    select: { id: true, name: true, role: true, active: true },
  });
  const ids = users.map((u) => u.id);
  const [calls, links, approved, targets] = await Promise.all([
    db.activity.groupBy({ by: ["userId"], where: { userId: { in: ids }, type: "CALL", createdAt: { gte: start, lt: end } }, _count: true }),
    db.sale.groupBy({ by: ["userId"], where: { userId: { in: ids }, sentAt: { gte: start, lt: end } }, _count: true }),
    db.sale.groupBy({
      by: ["userId"],
      where: { userId: { in: ids }, status: "APPROVED", decidedAt: { gte: start, lt: end } },
      _count: true,
      _sum: { earning: true, agentPayout: true },
    }),
    targetsFor(ids, monthKey),
  ]);
  const cm = new Map(calls.map((c) => [c.userId, c._count]));
  const lm = new Map(links.map((c) => [c.userId, c._count]));
  const am = new Map(approved.map((c) => [c.userId, c]));
  const tm = new Map(targets.map((t) => [t.userId, t]));
  return users
    .map((u) => {
      const a = am.get(u.id);
      const t = tm.get(u.id);
      return {
        userId: u.id,
        name: u.name,
        role: u.role,
        active: u.active,
        calls: cm.get(u.id) ?? 0,
        linksSent: lm.get(u.id) ?? 0,
        approved: a?._count ?? 0,
        earning: a?._sum.earning ?? 0,
        agentPayout: a?._sum.agentPayout ?? 0,
        target: t ? { sales: t.sales, earning: t.earning, callsPerDay: t.callsPerDay } : null,
      };
    })
    .filter((r) => r.active || r.calls > 0 || r.linksSent > 0 || r.approved > 0)
    .sort((x, y) => y.earning - x.earning || y.approved - x.approved || y.calls - x.calls || x.name.localeCompare(y.name));
}

/** Last n month keys (YYYY-MM) ending with current IST month. */
export function recentMonths(n = 6, from = new Date()): string[] {
  const ist = new Date(from.getTime() + 330 * 60000);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export function validMonth(m: string | undefined, fallback: string): string {
  return m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : fallback;
}

export type PayoutRow = {
  userId: string;
  name: string;
  role: string;
  active: boolean;
  /** Admin-owned ("direct agency") sales: the agency keeps 100%, nothing is payable. */
  direct: boolean;
  payoutShare: number;
  approvals: number;
  gross: number;
  share: number;
  margin: number;
  paid: number;
  due: number;
  /** `due` and `overpaid` are net of `carried`. Overpaid = paid more than earned (usually a sale reversed after payment). */
  overpaid: number;
  /** Balance left from all earlier months: positive = still unpaid, negative = overpaid then. */
  carried: number;
  /** Paid for later months, already counted against this month's due. */
  paidLater: number;
  /** Agent share taken back from this month's approvals after they were recorded (reversed or lowered). Already left out of `share`. */
  reversed: number;
};

/**
 * Agent share taken back from sales approved in `monthKey`, per user: corrections
 * (reversed or lowered after they were recorded) net of re-approvals back into that
 * month. Read from SaleMoneyMove, written in the same transaction as each change.
 */
export async function reversedInMonth(monthKey: string, userIds: string[]): Promise<Map<string, number>> {
  if (!userIds.length) return new Map();
  const rows = await db.saleMoneyMove.groupBy({ by: ["userId"], where: { month: monthKey, userId: { in: userIds } }, _sum: { delta: true } });
  return new Map(rows.flatMap((r) => ((r._sum.delta ?? 0) < 0 ? [[r.userId, -(r._sum.delta ?? 0)] as const] : [])));
}

type Tx = Prisma.TransactionClient | typeof db;

/**
 * THE money ledger: one net balance per agent, as of now. Used by the payout sheet,
 * the earnings tile, the Pay dialog, the markPaid guard and every clawback check, so
 * they can never disagree (see `ledgerBalance` for the formula).
 *
 * With a month: what is still due for work up to the end of that month, after EVERY
 * payment recorded so far (for earlier, this or later months). So opening a past month
 * after a later payment never shows money that payment already covered.
 * With null: everything up to now (any month), `carried` = 0. Pass the transaction
 * when the result guards a write.
 */
export async function ledgerBalances(userIds: string[], month: string | null, tx: Tx = db): Promise<Map<string, LedgerBalance>> {
  const out = new Map<string, LedgerBalance>();
  if (!userIds.length) return out;
  const users = { userId: { in: userIds } };
  const earnedSum = (decidedAt: Prisma.DateTimeFilter | undefined) =>
    tx.sale.groupBy({ by: ["userId"], where: { ...users, status: "APPROVED", ...(decidedAt ? { decidedAt } : {}) }, _sum: { agentPayout: true } });
  const paidSum = (m: Prisma.StringFilter | undefined) =>
    tx.payout.groupBy({ by: ["userId"], where: { ...users, voidedAt: null, ...(m ? { month: m } : {}) }, _sum: { amount: true } });
  const toMap = (rows: { userId: string; _sum: Record<string, number | null> }[]) => {
    const m = new Map(rows.map((r) => [r.userId, Object.values(r._sum)[0] ?? 0]));
    return (id: string) => m.get(id) ?? 0;
  };

  if (month) {
    const { start, end } = monthRange(month);
    const [eBefore, eIn, eAfter, pBefore, pIn, pAfter] = (
      await Promise.all([
        earnedSum({ lt: start }), earnedSum({ gte: start, lt: end }), earnedSum({ gte: end }),
        paidSum({ lt: month }), paidSum({ equals: month }), paidSum({ gt: month }),
      ])
    ).map(toMap);
    for (const id of userIds) {
      out.set(id, ledgerBalance({ carried: eBefore(id) - pBefore(id), share: eIn(id), paid: pIn(id), paidLater: pAfter(id), laterShare: eAfter(id) }));
    }
  } else {
    const [e, p] = (await Promise.all([earnedSum(undefined), paidSum(undefined)])).map(toMap);
    for (const id of userIds) out.set(id, ledgerBalance({ carried: 0, share: e(id), paid: p(id) }));
  }
  return out;
}

export async function ledgerBalanceOf(userId: string, month: string | null, tx: Tx = db): Promise<LedgerBalance> {
  return (await ledgerBalances([userId], month, tx)).get(userId)!;
}

/** Per-agent payout sheet for a month. Voided payouts are ignored. */
export async function payoutSheet(monthKey: string, userIds: string[] | null): Promise<PayoutRow[]> {
  const { start, end } = monthRange(monthKey);
  const users = await db.user.findMany({
    where: userIds === null ? {} : { id: { in: userIds } },
    select: { id: true, name: true, role: true, payoutShare: true, active: true },
    orderBy: { name: "asc" },
  });
  const ids = users.map((u) => u.id);
  const [ledger, agg, reversed] = await Promise.all([
    ledgerBalances(ids, monthKey),
    db.sale.groupBy({
      by: ["userId"],
      where: { userId: { in: ids }, status: "APPROVED", decidedAt: { gte: start, lt: end } },
      _count: true,
      _sum: { earning: true, agentPayout: true },
    }),
    reversedInMonth(monthKey, ids),
  ]);
  const am = new Map(agg.map((a) => [a.userId, a]));
  return users
    .map((u) => {
      const a = am.get(u.id);
      const direct = u.role === "ADMIN";
      const gross = a?._sum.earning ?? 0;
      const l = ledger.get(u.id)!;
      const share = direct ? 0 : l.share;
      const carried = direct ? 0 : l.carried;
      return {
        userId: u.id,
        name: direct ? `${u.name} (agency direct)` : u.name,
        role: u.role,
        active: u.active,
        direct,
        payoutShare: direct ? 0 : u.payoutShare,
        approvals: a?._count ?? 0,
        gross,
        share,
        margin: gross - share,
        paid: l.paid,
        // One net balance per agent: this month plus whatever was left unpaid (or overpaid) before it.
        due: direct ? 0 : l.due,
        overpaid: direct ? 0 : l.overpaid,
        carried,
        paidLater: direct ? 0 : l.paidLater,
        reversed: direct ? 0 : (reversed.get(u.id) ?? 0),
      };
    })
    // admins appear only when they made sales themselves; deactivated users only when the month has data for them
    .filter((r) => (r.direct ? r.approvals > 0 : r.active || r.approvals > 0 || r.paid > 0 || r.carried !== 0 || r.paidLater > 0 || r.reversed > 0));
}

export type DayPoint = { key: string; label: string; calls: number; links: number; approvals: number };

/** Per-day counts for the last `n` IST days, grouped in the database (no row loading). */
export async function dailyTrend(userIds: string[] | null, firstDay: Date, n: number): Promise<DayPoint[]> {
  const uf = (col: string) => (userIds === null ? Prisma.empty : Prisma.sql`AND ${Prisma.raw(col)} IN (${Prisma.join(userIds.length ? userIds : [""])})`);
  type Row = { d: string; n: bigint | number };
  const day = (col: string) => Prisma.raw(`to_char(${col} + interval '330 minutes', 'YYYY-MM-DD')`);
  const [calls, links, approvals] = await Promise.all([
    db.$queryRaw<Row[]>`SELECT ${day(`"createdAt"`)} AS d, COUNT(*) AS n FROM "Activity" WHERE "type" = 'CALL' AND "createdAt" >= ${firstDay} ${uf(`"userId"`)} GROUP BY 1`,
    db.$queryRaw<Row[]>`SELECT ${day(`"sentAt"`)} AS d, COUNT(*) AS n FROM "Sale" WHERE "sentAt" >= ${firstDay} ${uf(`"userId"`)} GROUP BY 1`,
    db.$queryRaw<Row[]>`SELECT ${day(`"decidedAt"`)} AS d, COUNT(*) AS n FROM "Sale" WHERE "status" = 'APPROVED' AND "decidedAt" >= ${firstDay} ${uf(`"userId"`)} GROUP BY 1`,
  ]);
  const m = (rows: Row[]) => new Map(rows.map((r) => [r.d, Number(r.n)]));
  const [cm, lm, am] = [m(calls), m(links), m(approvals)];
  const fmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(firstDay.getTime() + i * 86400000 + 6 * 3600000);
    const key = new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
    return { key, label: fmt.format(d), calls: cm.get(key) ?? 0, links: lm.get(key) ?? 0, approvals: am.get(key) ?? 0 };
  });
}

/** A user's target for a month; when none is set it carries forward from the latest earlier month. */
export async function targetFor(userId: string, month: string) {
  return db.target.findFirst({ where: { userId, month: { lte: month } }, orderBy: { month: "desc" } });
}

/** Same as targetFor, for many users at once (null ids = everyone). */
export async function targetsFor(ids: string[] | null, month: string) {
  const rows = await db.target.findMany({ where: { month: { lte: month }, ...(ids ? { userId: { in: ids } } : {}) }, orderBy: { month: "desc" } });
  const seen = new Set<string>();
  return rows.filter((t) => (seen.has(t.userId) ? false : (seen.add(t.userId), true)));
}

// ---- one rule for every write that reads or changes the ledger ----------------------------------------
//
// markPaid, the manual sale Update and the GroMo report import all decide money from the ledger above, so
// they all run through ledgerTransaction:
//  1. SERIALIZABLE isolation (PostgreSQL only detects conflicts between serializable transactions, so every
//     one of them must be serializable, never just some), retried when PostgreSQL aborts it (40001/40P01);
//  2. the agents whose money is involved are locked first (their User rows, FOR UPDATE, in id order, so two
//     writers never deadlock, plus a no-op write to them): the second writer waits for the first to commit
//     instead of racing it, is then failed once by PostgreSQL and retried, and reads the ledger as the first
//     one left it;
//  3. the ledger is read inside the transaction, through `tx`.

/** Shown when another write held the agent's money for longer than LOCK_WAIT. */
export const LEDGER_BUSY = "Another change to this agent's money is being saved right now (for example a GroMo report import). Try again in a minute.";
export class LedgerBusy extends Error {
  constructor() {
    super(LEDGER_BUSY);
  }
}

const LOCK_WAIT = "20s";

/** PostgreSQL error code carried by a Prisma error (raw queries report it in meta.code or in the message). */
function pgCode(e: unknown): string | null {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2034") return "40001";
    const c = (e.meta as { code?: unknown } | undefined)?.code;
    if (typeof c === "string") return c;
  }
  const m = e instanceof Error ? e.message.match(/\b(40001|40P01|55P03)\b/) : null;
  return m ? m[1] : null;
}

/** A serializable transaction PostgreSQL aborted because a concurrent one won: running it again is safe. */
export function isRetryableConflict(e: unknown): boolean {
  const c = pgCode(e);
  return c === "40001" || c === "40P01";
}

/** Locks the agents' User rows for the rest of the transaction (see the rule above). */
export async function lockAgents(tx: Prisma.TransactionClient, userIds: string[]): Promise<void> {
  const ids = [...new Set(userIds)].sort();
  if (!ids.length) return;
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${LOCK_WAIT}'`);
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ANY(${ids}::text[]) ORDER BY "id" FOR UPDATE`;
  // A no-op write to the locked rows. A serializable transaction's snapshot is taken when its first statement
  // starts, i.e. BEFORE it waited for the lock above, so it would read the ledger as it was before the writer it
  // waited for. Because that writer also wrote these rows, PostgreSQL instead fails the waiter's lock with a
  // serialization error (40001), and ledgerTransaction runs it again with a fresh snapshot that sees the change.
  await tx.$executeRaw`UPDATE "User" SET "updatedAt" = "updatedAt" WHERE "id" = ANY(${ids}::text[])`;
}

/**
 * Runs `fn` as one ledger write: serializable, the agents locked first, retried on a serialization
 * failure. Errors thrown by `fn` itself pass through unchanged (and end the retries).
 */
export async function ledgerTransaction<T>(
  agentIds: string[],
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  opts: { timeout?: number; tries?: number } = {},
): Promise<T> {
  const tries = opts.tries ?? 4;
  for (let i = 1; ; i++) {
    try {
      return await db.$transaction(
        async (tx) => {
          await lockAgents(tx, agentIds);
          return fn(tx);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: opts.timeout ?? 45_000, maxWait: 10_000 },
      );
    } catch (e) {
      if (pgCode(e) === "55P03") throw new LedgerBusy();
      if (i >= tries || !isRetryableConflict(e)) throw e;
    }
  }
}
