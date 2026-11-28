import { z } from "zod";
import { SALE_STATUSES } from "@/lib/constants";

/** One report row after the admin matched the columns (all cells as text). */
export const rowSchema = z.object({
  reference: z.string().trim().max(120).optional().default(""),
  phone: z.string().trim().max(40).optional().default(""),
  status: z.string().trim().max(80).optional().default(""),
  payout: z.string().trim().max(40).optional().default(""),
  product: z.string().trim().max(160).optional().default(""),
  date: z.string().trim().max(60).optional().default(""),
});
export const rowsSchema = z.array(rowSchema).min(1, "The file has no rows").max(5000, "Upload up to 5,000 rows at a time");
export const optionsSchema = z.object({
  /** The admin's choice for status texts we do not recognise. Key = statusKey(raw text). */
  statusMap: z.record(z.string().max(80), z.enum([...SALE_STATUSES, "SKIP"])).default({}),
  /** Allow the report to move a sale that is already Approved / Rejected to a different status. */
  allowCorrections: z.boolean().default(false),
});
export type ReportRow = z.input<typeof rowSchema>;
export type ReportOptions = z.input<typeof optionsSchema>;
