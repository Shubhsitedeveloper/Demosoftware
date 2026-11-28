/**
 * Removing two-step sign-in from an account. No Next.js or "server-only" imports,
 * so the app (src/lib/two-step.ts) and scripts/disable-two-step.ts share it.
 */
import type { Prisma, PrismaClient } from "@prisma/client";

export const TWO_STEP_OFF: Prisma.UserUpdateInput = {
  totpSecretEnc: null,
  totpPendingEnc: null,
  totpEnabledAt: null,
  totpLastStep: null,
  recoveryCodes: [],
};

/**
 * Turns two-step sign-in off and drops any sign-in waiting for a code, in one transaction.
 * `signOut` also ends every session of the user (used when someone else turns it off).
 * `also` adds more writes (such as an audit row) to the same transaction.
 */
export async function clearTwoStepWith(
  db: PrismaClient,
  userId: string,
  opts: { signOut?: boolean; also?: Prisma.PrismaPromise<unknown>[] } = {},
): Promise<void> {
  await db.$transaction([
    db.user.update({ where: { id: userId }, data: TWO_STEP_OFF }),
    db.loginChallenge.deleteMany({ where: { userId } }),
    ...(opts.signOut ? [db.session.deleteMany({ where: { userId } })] : []),
    ...(opts.also ?? []),
  ]);
}
