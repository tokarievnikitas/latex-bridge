import { describe, expect, it } from "vitest";
import { convertLatexForObsidian, shouldAutoConvert } from "../src/converter";

describe("Markdown math cleanup", () => {
  it("recovers display math with a missing closing backslash", () => {
    const input = String.raw`\[
A=x^2+y^2
]`;
    const expected = "$$\nA=x^2+y^2\n$$";
    expect(convertLatexForObsidian(input)).toBe(expected);
    expect(convertLatexForObsidian(expected)).toBe(expected);
  });

  it("converts inline delimiters and leaves surrounding prose in place", () => {
    expect(convertLatexForObsidian(String.raw`Length: \(r+1\).`)).toBe("Length: $r+1$.");
  });

  it("recovers a fraction in ordinary text", () => {
    const input = String.raw`The ratio is \frac{a}{b} today.`;
    expect(convertLatexForObsidian(input)).toBe(String.raw`The ratio is $\frac{a}{b}$ today.`);
  });

  it("leaves fenced examples intact", () => {
    const input = ["~~~tex", String.raw`\[x+1\]`, "~~~"].join("\n");
    expect(convertLatexForObsidian(input)).toBe(input);
  });

  it("keeps existing inline math intact", () => {
    const input = "Area is $r^2$ here.";
    expect(convertLatexForObsidian(input)).toBe(input);
  });

  it("recognizes math pasted beside Cyrillic prose", () => {
    expect(shouldAutoConvert(String.raw`Пример \frac{a}{b} для урока.`)).toBe(true);
  });

  it("leaves normal text alone", () => {
    expect(shouldAutoConvert("The diagram (figure A) shows a triangle.")).toBe(false);
  });
});
