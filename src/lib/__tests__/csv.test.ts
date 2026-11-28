import { describe, expect, it } from "vitest";
import { csvCell, csvLine } from "../csv";

describe("csv cells", () => {
  it("quotes commas, quotes and new lines", () => {
    expect(csvCell('Sharma, "Raj"')).toBe('"Sharma, ""Raj"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });
  it("neutralises spreadsheet formulas", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("+91 98765")).toBe("'+91 98765");
    expect(csvCell("-5")).toBe("'-5");
  });
  it("writes empty for null and keeps numbers", () => {
    expect(csvLine([null, undefined, 0, 45000, "ok"])).toBe(",,0,45000,ok");
  });
});
