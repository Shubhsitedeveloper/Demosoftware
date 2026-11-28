export const ROLES = ["ADMIN", "TEAM_LEADER", "AGENT"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: "Admin",
  TEAM_LEADER: "Team Leader",
  AGENT: "Agent",
};

export const LEAD_STATUSES = [
  "NEW",
  "CALLED",
  "INTERESTED",
  "LINK_SENT",
  "APPLIED",
  "APPROVED",
  "REJECTED",
  "NOT_INTERESTED",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  NEW: "New",
  CALLED: "Called",
  INTERESTED: "Interested",
  LINK_SENT: "Link Sent",
  APPLIED: "Applied",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  NOT_INTERESTED: "Not Interested",
};
export const LEAD_STATUS_TONE: Record<LeadStatus, Tone> = {
  NEW: "neutral",
  CALLED: "info",
  INTERESTED: "accent",
  LINK_SENT: "warning",
  APPLIED: "info",
  APPROVED: "success",
  REJECTED: "danger",
  NOT_INTERESTED: "muted",
};

export const SALE_STATUSES = ["LINK_SENT", "APPLIED", "APPROVED", "REJECTED"] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];
export const SALE_STATUS_LABEL: Record<SaleStatus, string> = {
  LINK_SENT: "Link Sent",
  APPLIED: "Applied",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};
export const SALE_STATUS_TONE: Record<SaleStatus, Tone> = {
  LINK_SENT: "warning",
  APPLIED: "info",
  APPROVED: "success",
  REJECTED: "danger",
};

export const EMPLOYMENT = ["SALARIED", "SELF_EMPLOYED", "BUSINESS", "STUDENT", "OTHER"] as const;
export type Employment = (typeof EMPLOYMENT)[number];
export const EMPLOYMENT_LABEL: Record<Employment, string> = {
  SALARIED: "Salaried",
  SELF_EMPLOYED: "Self-employed",
  BUSINESS: "Business owner",
  STUDENT: "Student",
  OTHER: "Other",
};

export const CALL_OUTCOMES = [
  "CONNECTED",
  "NO_ANSWER",
  "BUSY",
  "SWITCHED_OFF",
  "CALLBACK",
  "WRONG_NUMBER",
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const CALL_OUTCOME_LABEL: Record<CallOutcome, string> = {
  CONNECTED: "Connected",
  NO_ANSWER: "No answer",
  BUSY: "Busy",
  SWITCHED_OFF: "Switched off",
  CALLBACK: "Call back later",
  WRONG_NUMBER: "Wrong number",
};

export const LEAD_SOURCES = ["CSV", "Facebook", "Website", "Referral", "Walk-in", "Manual"] as const;

export type Tone = "neutral" | "info" | "accent" | "warning" | "success" | "danger" | "muted";

export const SCORE_LABELS = ["HOT", "WARM", "COLD"] as const;
export type ScoreLabel = (typeof SCORE_LABELS)[number];

/** Lead is finished: never shown in the calling queue or follow-ups. */
export const CLOSED_LEAD_STATUSES: LeadStatus[] = ["APPROVED", "REJECTED", "NOT_INTERESTED"];
/** Statuses a person may set by hand. The rest are derived from the lead's sales. */
export const MANUAL_LEAD_STATUSES: LeadStatus[] = ["NEW", "CALLED", "INTERESTED", "NOT_INTERESTED"];
export const isManualLeadStatus = (s: string): s is LeadStatus => (MANUAL_LEAD_STATUSES as string[]).includes(s);
