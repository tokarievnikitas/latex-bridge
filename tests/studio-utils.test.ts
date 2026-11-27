import { describe, expect, it } from "vitest";
import {
  findFormulaTarget,
  findPseudocodeTarget,
  formatFormula,
  formatPseudocode,
  normalizeFormulaInput,
  tokenizePseudocodeLine
} from "../src/studio-utils";

describe("formula studio utilities", () => {
  it("finds and unwraps the display formula under the cursor", () => {
    const text = String.raw`Before

$$
P=C_{\text{sample}}+R
$$

After`;
    const cursor = text.indexOf("sample");
    const target = findFormulaTarget(text, cursor);

    expect(target).toEqual({
      start: text.indexOf("$$"),
      end: text.lastIndexOf("$$") + 2,
      content: String.raw`P=C_{\text{sample}}+R`,
      display: true,
      isExisting: true
    });
  });

  it("finds inline math without mistaking display delimiters for inline math", () => {
    const text = "Use $A_i+B_i$ here.";
    const target = findFormulaTarget(text, text.indexOf("B_i"));
    expect(target.content).toBe("A_i+B_i");
    expect(target.display).toBe(false);
    expect(formatFormula(target.content, target.display)).toBe("$A_i+B_i$");
  });

  it("uses selected plain text as a new editable formula", () => {
    const text = "A_i+B_i";
    const target = findFormulaTarget(text, 4, 0, text.length);
    expect(target.content).toBe(text);
    expect(target.display).toBe(false);
    expect(target.start).toBe(0);
    expect(target.end).toBe(text.length);
  });

  it("formats display formulas with Obsidian delimiters", () => {
    expect(formatFormula("  E=mc^2  ", true)).toBe("$$\nE=mc^2\n$$");
  });

  it("keeps the reported quadratic formula visible without nested delimiters", () => {
    const formula = String.raw`$x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}$`;
    const normalized = normalizeFormulaInput(formula, true);

    expect(normalized).toEqual({
      content: String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`,
      display: false,
      hadDelimiters: true
    });
    expect(formatFormula(formula, false)).toBe(formula);
  });

  it("accepts MathJax inline and display delimiters", () => {
    expect(normalizeFormulaInput(String.raw`\(a+b\)`, true)).toEqual({
      content: "a+b",
      display: false,
      hadDelimiters: true
    });
    expect(normalizeFormulaInput(String.raw`\[a+b\]`, false)).toEqual({
      content: "a+b",
      display: true,
      hadDelimiters: true
    });
  });
});

describe("pseudocode studio utilities", () => {
  it("finds an existing supported fenced block", () => {
    const text = `Before

\`\`\`algorithm
IF ready THEN
    RETURN result
END IF
\`\`\`

After`;
    const target = findPseudocodeTarget(text, text.indexOf("RETURN"));
    expect(target.content).toContain("IF ready THEN");
    expect(target.content).toContain("RETURN result");
    expect(target.isExisting).toBe(true);
  });

  it("normalizes new pseudocode to the canonical fence", () => {
    expect(formatPseudocode("\nIF ready THEN\nEND IF\n")).toBe(
      "```pseudocode\nIF ready THEN\nEND IF\n```"
    );
  });

  it("tokenizes keywords, values, operators, strings, and comments", () => {
    const tokens = tokenizePseudocodeLine('IF score >= 10 THEN OUTPUT "ok" // done');
    expect(tokens.map((token) => token.kind)).toContain("keyword");
    expect(tokens.map((token) => token.kind)).toContain("number");
    expect(tokens.map((token) => token.kind)).toContain("operator");
    expect(tokens.map((token) => token.kind)).toContain("string");
    expect(tokens[tokens.length - 1]).toEqual({ kind: "comment", text: "// done" });
  });
});
