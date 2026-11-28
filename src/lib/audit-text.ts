/**
 * Turns raw audit rows into plain sentences an agency owner can read.
 * Pure (no database): the page passes in the names it has looked up.
 */

export type AuditRow = { action: string; entity?: string | null; entityId?: string | null; meta?: string | null };
export type AuditNames = { actor?: string | null; lead?: string | null; user?: string | null; product?: string | null };
export type AuditText = { label: string; sentence: string; href: string | null; details: string[]; tone: "success" | "danger" | "warning" | "info" | "neutral" };

const STATUS: Record<string, string> = {
  NEW: "New", CALLED: "Called", INTERESTED: "Interested", NOT_INTERESTED: "Not Interested",
  LINK_SENT: "Link Sent", APPLIED: "Applied", APPROVED: "Approved", REJECTED: "Rejected",
};
const ROLE: Record<string, string> = { ADMIN: "Admin", TEAM_LEADER: "Team Leader", AGENT: "Agent" };
const OUTCOME: Record<string, string> = {
  CONNECTED: "connected", NO_ANSWER: "no answer", BUSY: "busy", SWITCHED_OFF: "switched off", WRONG_NUMBER: "wrong number", CALLBACK: "call back later",
};

export const ACTION_GROUPS: { value: string; label: string }[] = [
  { value: "login", label: "Sign-ins" },
  { value: "logout", label: "Sign-outs" },
  { value: "user", label: "Team and passwords" },
  { value: "lead", label: "Leads and calls" },
  { value: "sale", label: "Sales" },
  { value: "payout", label: "Payouts" },
  { value: "export", label: "Exports" },
  { value: "target", label: "Targets" },
  { value: "product", label: "Cards and links" },
  { value: "template", label: "Templates" },
  { value: "settings", label: "Settings" },
  { value: "ai", label: "AI" },
];

export function parseMeta(meta?: string | null): Record<string, unknown> {
  if (!meta) return {};
  try {
    const v = JSON.parse(meta);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const has = (v: unknown) => v !== null && v !== undefined && v !== "";
const str = (v: unknown) => (has(v) ? String(v) : "");
const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);
const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-IN")} ${count === 1 ? one : many}`;
const rupees = (v: unknown) => `₹${num(v).toLocaleString("en-IN")}`;
const status = (v: unknown) => STATUS[str(v)] ?? str(v);

function humanize(action: string) {
  const s = action.replace(/[._]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "Activity";
}

function toneOf(action: string): AuditText["tone"] {
  if (/failed|deactivate|delete|purge|erase|void/.test(action)) return "danger";
  if (/export|dial|password|role_change|share_change|sessions/.test(action)) return "warning";
  if (/create|success|payout|reactivate/.test(action)) return "success";
  if (/update|assign|status|import|save/.test(action)) return "info";
  return "neutral";
}

/** Keys already told in the sentence, or not useful to an owner. */
const HIDE = new Set(["name", "email", "self", "leadId", "saleId", "productId", "userId", "id", "from", "to", "q", "throttled", "alert", "reason"]);
const KEY_LABEL: Record<string, string> = {
  count: "Count", olderThanDays: "Older than (days)", dncKept: "Do-Not-Call numbers kept blocked", leadsMoved: "Leads moved", movedTo: "Moved to",
  callsPerDay: "Calls per day", sales: "Sales target", earning: "Earning", month: "Month", role: "Role", payoutShare: "Payout share %",
  leaderId: "Team leader changed", gromoId: "GroMo ID", phone: "Phone", agencyName: "Agency name", defaultShare: "Default share %",
  aiLanguage: "AI language", outcome: "Outcome", status: "Status", reference: "GroMo reference", amount: "Amount", note: "Note",
  created: "Added", duplicates: "Duplicates skipped", invalid: "Invalid rows", updated: "Updated", unmatched: "Unmatched",
  salesDeleted: "Sales deleted", blockedFromRecontact: "Blocked from contact", found: "Found", channel: "Channel", rows: "Rows",
};

function details(meta: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(meta)) {
    if (HIDE.has(k) || !has(v)) continue;
    let val: string;
    if (typeof v === "boolean") val = v ? "Yes" : "No";
    else if (typeof v === "object") continue;
    else if (k === "role") val = ROLE[String(v)] ?? String(v);
    else if (k === "status") val = status(v);
    else if (k === "outcome") val = OUTCOME[String(v)] ?? String(v);
    else if (k === "earning" || k === "amount") val = rupees(v);
    else val = String(v);
    const label = KEY_LABEL[k] ?? k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
    out.push(`${label}: ${val.length > 80 ? val.slice(0, 77) + "…" : val}`);
  }
  return out.slice(0, 6);
}

export function describeAudit(row: AuditRow, names: AuditNames = {}): AuditText {
  const m = parseMeta(row.meta);
  const who = names.actor || "Someone";
  const lead = names.lead ? `lead ${names.lead}` : "a lead";
  const member = names.user || str(m.name) || str(m.email) || "a team member";
  const card = names.product || str(m.name) || "a card";
  const a = row.action;
  let label = humanize(a);
  let sentence = "";
  let href: string | null = null;
  if (row.entity === "lead" && row.entityId && names.lead) href = `/leads/${row.entityId}`;

  switch (a) {
    case "login.success": label = "Signed in"; sentence = `${who} signed in${m.recoveryCode ? " with a recovery code" : m.twoStep ? " with a two-step code" : ""}.`; break;
    case "login.failed": label = "Failed sign-in"; sentence = m.throttled ? `Sign-in as ${str(m.email) || "an unknown email"} was blocked after too many wrong attempts.` : `Someone tried to sign in as ${str(m.email) || "an unknown email"} with a wrong password.`; break;
    case "logout": label = "Signed out"; sentence = `${who} signed out.`; break;
    case "user.create": label = "User added"; sentence = `${who} added ${member}${has(m.role) ? ` as ${ROLE[str(m.role)] ?? str(m.role)}` : ""}.`; break;
    case "user.update": label = "User edited"; sentence = m.self ? `${who} updated their own profile.` : `${who} edited ${member}'s details.`; break;
    case "user.role_change": label = "Role changed"; sentence = `${who} changed ${member}'s role from ${ROLE[str(m.from)] ?? str(m.from)} to ${ROLE[str(m.to)] ?? str(m.to)}.`; break;
    case "user.share_change": label = "Payout share changed"; sentence = `${who} changed ${member}'s payout share from ${str(m.from)}% to ${str(m.to)}%.`; break;
    case "user.deactivate": label = "User deactivated"; sentence = `${who} deactivated ${member}${num(m.leadsMoved) ? ` and moved ${n(num(m.leadsMoved), "open lead")} to ${str(m.movedTo) || "another member"}` : ""}.`; break;
    case "user.reactivate": label = "User reactivated"; sentence = `${who} reactivated ${member}.`; break;
    case "user.password_reset": label = "Password reset"; sentence = `${who} reset the password for ${member}.`; break;
    case "user.password_change": label = "Password changed"; sentence = `${who} changed their own password.`; break;
    case "user.password_change_failed": label = "Password change failed"; sentence = `${who} entered a wrong current password while changing it.`; break;
    case "login.code_failed": label = "Wrong sign-in code"; sentence = m.throttled ? `${who}'s two-step sign-in was paused after too many wrong codes.` : `${who}'s password was accepted but a wrong two-step code was entered.`; break;
    case "user.two_step_on": label = "Two-step sign-in on"; sentence = `${who} turned on two-step sign-in.`; break;
    case "user.two_step_off": label = "Two-step sign-in off"; sentence = m.self ? `${who} turned off their two-step sign-in.` : `${who} turned off two-step sign-in for ${member}.`; break;
    case "user.two_step_postpone": label = "Two-step postponed"; sentence = `${who} postponed turning on two-step sign-in by one day${typeof m.left === "number" ? ` (${n(m.left, "postponement")} left)` : ""}.`; break;
    case "user.two_step_postpone_failed": label = "Two-step postpone failed"; sentence = m.throttled ? `${who}'s "Remind me tomorrow" was paused after too many wrong passwords.` : `${who} entered a wrong password at "Remind me tomorrow".`; break;
    case "user.session_revoke": label = "Signed out a device"; sentence = `${who} signed out ${str(m.device) || "a device"}.`; break;
    case "user.two_step_setup_failed": label = "Two-step setup failed"; sentence = m.throttled ? `${who}'s two-step setup was paused after too many wrong attempts.` : `${who} entered a wrong ${m.reason === "password" ? "password" : "code"} while turning on two-step sign-in.`; break;
    case "user.two_step_manage_failed": label = "Two-step change failed"; sentence = m.throttled ? `${who}'s two-step changes were paused after too many wrong attempts.` : `${who} entered a wrong ${m.reason === "password" ? "password" : "code"} while changing two-step sign-in.`; break;
    case "user.reauth_failed": label = "Confirm it's you failed"; sentence = m.throttled ? `${who}'s "Confirm it's you" was paused after too many wrong attempts.` : `${who} entered a wrong ${m.reason === "password" ? "password" : "code"} at "Confirm it's you".`; break;
    case "user.recovery_codes_new": label = "New recovery codes"; sentence = `${who} made new two-step recovery codes.`; break;
    case "user.sessions_revoke": label = "Signed out other devices"; sentence = `${who} signed out of ${n(num(m.count), "other device")}.`; break;
    case "target.update": label = "Target set"; sentence = `${who} set the target for ${member}.`; break;
    case "lead.create": label = "Lead added"; sentence = `${who} added ${lead}.`; break;
    case "lead.updated": label = "Lead edited"; sentence = `${who} edited ${lead}.`; break;
    case "lead.status": label = "Lead status changed"; sentence = `${who} marked ${lead} as ${status(m.to ?? m.status) || "updated"}.`; break;
    case "lead.call_logged": label = "Call logged"; sentence = `${who} logged a call with ${lead}${has(m.outcome) ? ` (${OUTCOME[str(m.outcome)] ?? str(m.outcome)})` : ""}.`; break;
    case "lead.dial": label = "Number used"; sentence = `${who} opened the phone number of ${lead} to ${str(m.channel).toLowerCase() === "whatsapp" ? "message on WhatsApp" : "call"}.`; break;
    case "lead.link_sent": label = "GroMo link sent"; sentence = `${who} sent a GroMo link to ${lead}.`; break;
    case "lead.reassigned": label = "Lead reassigned"; sentence = `${who} reassigned ${lead}.`; break;
    case "lead.bulk_assign": label = "Leads reassigned"; sentence = `${who} reassigned ${n(num(m.count), "lead")}.`; break;
    case "lead.bulk_status": label = "Leads updated"; sentence = `${who} changed the status of ${n(num(m.count), "lead")}${has(m.status) ? ` to ${status(m.status)}` : ""}.`; break;
    case "lead.import": label = "Leads imported"; sentence = `${who} imported leads from a file.`; break;
    case "lead.export": label = "Leads exported"; sentence = `${who} downloaded ${has(m.count) ? n(num(m.count), "lead") : "the lead list"} with full phone numbers.`; break;
    case "lead.duplicate_blocked": label = "Duplicate blocked"; sentence = `${who} tried to add a number that already exists (${lead}).`; break;
    case "lead.purge": label = "Old leads deleted"; sentence = `${who} permanently deleted ${n(num(m.count), "old lead")}.`; break;
    case "lead.erase": label = "Customer erased"; sentence = `${who} erased one customer's data on request.`; href = null; break;
    case "lead.erase_lookup": label = "Customer looked up"; sentence = `${who} looked up a customer by phone number for erasure.`; break;
    case "lead.ai_pitch": label = "AI card suggestion"; sentence = `${who} asked AI for a card suggestion for ${lead}.`; break;
    case "lead.ai_score": label = "AI lead score"; sentence = `${who} asked AI to score ${lead}.`; break;
    case "sale.status": label = "Sale status changed"; sentence = `${who} marked a sale ${status(m.to ?? m.status) || "updated"}${names.lead ? ` for lead ${names.lead}` : ""}.`; break;
    case "sale.report_import": label = "GroMo report imported"; sentence = `${who} uploaded a GroMo report.`; break;
    case "payout.create": label = "Payout recorded"; sentence = `${who} recorded a payout of ${rupees(m.amount)} to ${member}${has(m.month) ? ` for ${str(m.month)}` : ""}.`; break;
    case "payout.void": label = "Payout cancelled"; sentence = `${who} cancelled a payout of ${rupees(m.amount)} to ${member}.`; break;
    case "export.payouts": label = "Payouts exported"; sentence = `${who} downloaded the payout sheet${has(m.month) ? ` for ${str(m.month)}` : ""}.`; break;
    case "product.create": label = "Card added"; sentence = `${who} added the card ${card}.`; break;
    case "product.update": label = "Card edited"; sentence = `${who} edited the card ${card}.`; break;
    case "product_link.save": label = "GroMo link saved"; sentence = `${who} saved their GroMo link for ${card}.`; break;
    case "template.create": label = "Template added"; sentence = `${who} added the WhatsApp template "${str(m.name)}".`; break;
    case "template.update": label = "Template edited"; sentence = `${who} edited the WhatsApp template "${str(m.name)}".`; break;
    case "template.delete": label = "Template deleted"; sentence = `${who} deleted the WhatsApp template "${str(m.name)}".`; break;
    case "settings.update": label = "Settings changed"; sentence = `${who} changed the agency settings.`; break;
    case "ai.ask_data": label = "AI data question"; sentence = `${who} asked AI a question about performance.`; break;
    default: {
      const thing = row.entity === "lead" ? ` (${lead})` : row.entity === "user" && names.user ? ` (${names.user})` : "";
      sentence = `${who}: ${label.toLowerCase()}${thing}.`;
    }
  }
  if (row.entity === "sale" && row.entityId) href = href ?? null;
  return { label, sentence: sentence.replace(/\.{2,}$/, "."), href, details: details(m), tone: toneOf(a) };
}
