// Placeholder names from imports must not turn ordinary words into [NAME].
const NOT_NAMES = new Set(["customer", "lead", "unknown", "test", "sir", "madam", "mr", "mrs", "ms", "na", "new"]);

/**
 * Remove things that look like phone numbers, PAN, Aadhaar, emails. Digits
 * separated by spaces/dashes/dots are caught too ("987 654 3210", "9876-543-210").
 */
export function redact(text: string, names: (string | null | undefined)[] = []): string {
  let out = text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[EMAIL]")
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, "[PAN]")
    // any run of 10+ digits allowing separators → ID or phone
    .replace(/(?:\+?\d[\s().-]{0,2}){12,}/g, "[ID] ")
    // Indian mobile (starts 6-9), with or without +91 / 0 and separators
    .replace(/(?:\+?91[\s-]?|\b0)?(?<!\d)[6-9](?:[\s().-]{0,2}\d){9}(?!\d)/g, "[PHONE] ")
    // any other long unbroken number (account, card, application id)
    .replace(/\d{9,}/g, "[ID]");
  for (const n of names) {
    for (const part of String(n ?? "").split(/\s+/)) {
      // Unicode-aware boundaries so Devanagari and other scripts are scrubbed too; 2-letter names count.
      if ([...part].length >= 2 && !NOT_NAMES.has(part.toLowerCase())) out = out.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{M}\\p{N}])`, "giu"), "[NAME]");
    }
  }
  // honorific + capitalised word(s): "Mr Rakesh Gupta" → "Mr [NAME]"
  out = out.replace(/\b(Mr|Mrs|Ms|Miss|Shri|Smt|Dr)\.?\s+(?:[A-Za-z][a-z]+\s?){1,2}/gi, "$1 [NAME] ");
  return out.slice(0, 4000);
}
