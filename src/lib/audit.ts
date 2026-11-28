import "server-only";
import { db } from "./db";
import { clientInfo } from "./request";
import { alertSource } from "./security-alerts";

export async function audit(
  userId: string | null,
  action: string,
  entity?: string,
  entityId?: string,
  meta?: Record<string, unknown>,
) {
  try {
    const { ip } = await clientInfo().catch(() => ({ ip: "system" }));
    // A security alert remembers which session and device made it (src/lib/security-alerts.ts).
    if (meta?.alert === true) meta = { ...meta, ...(await alertSource().catch(() => ({}))) };
    await db.auditLog.create({
      data: { userId, action, entity, entityId, meta: meta ? JSON.stringify(meta).slice(0, 4000) : null, ip },
    });
  } catch (e) {
    console.error("audit failed", e);
  }
}
