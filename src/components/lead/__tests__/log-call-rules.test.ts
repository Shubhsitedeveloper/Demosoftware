import { describe, expect, it } from "vitest";
import { saveBlocker } from "../log-call-rules";

describe("saveBlocker", () => {
  it("blocks 'Save & next' until a call result is chosen", () => {
    expect(saveBlocker({ outcome: null, requireOutcome: true, hasFollowUp: false })).toMatch(/Choose a call result/);
    expect(saveBlocker({ outcome: "CONNECTED", requireOutcome: true, hasFollowUp: false })).toBeNull();
  });
  it("lets the lead page save a note without a call result", () => {
    expect(saveBlocker({ outcome: null, requireOutcome: false, hasFollowUp: false })).toBeNull();
  });
  it("needs a follow-up time for a call back", () => {
    expect(saveBlocker({ outcome: "CALLBACK", requireOutcome: true, hasFollowUp: false })).toMatch(/follow-up time/);
    expect(saveBlocker({ outcome: "CALLBACK", requireOutcome: false, hasFollowUp: true })).toBeNull();
  });
});
