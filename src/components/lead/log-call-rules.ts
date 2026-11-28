/** Why the call form cannot be saved yet, as a short hint shown next to the save button. Pure, for tests. */
export function saveBlocker({ outcome, requireOutcome, hasFollowUp }: { outcome: string | null; requireOutcome: boolean; hasFollowUp: boolean }): string | null {
  if (requireOutcome && !outcome) return "Choose a call result to save and move to the next lead.";
  if (outcome === "CALLBACK" && !hasFollowUp) return "Pick a follow-up time for the call back.";
  return null;
}
