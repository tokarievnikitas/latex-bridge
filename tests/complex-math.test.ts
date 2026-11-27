import { describe, expect, it } from "vitest";
import { convertLatexForObsidian, shouldAutoConvert } from "../src/converter";
const cases = [
  {
    "name": "alignment",
    "input": "\\begin{align*}\na & b \\\\\nc & d\n\\end{align*}",
    "expected": "$$\n\\begin{aligned}\na & b \\\\\nc & d\n\\end{aligned}\n$$"
  },
  {
    "name": "gather",
    "input": "\\begin{gather*}\na=b \\\\\nc=d\n\\end{gather*}",
    "expected": "$$\n\\begin{gathered}\na=b \\\\\nc=d\n\\end{gathered}\n$$"
  },
  {
    "name": "alignat",
    "input": "\\begin{alignat*}{1}\na & b \\\\\nc & d\n\\end{alignat*}",
    "expected": "$$\n\\begin{alignedat}{1}\na & b \\\\\nc & d\n\\end{alignedat}\n$$"
  },
  {
    "name": "piecewise",
    "input": "\\begin{cases}\na & b \\\\\nc & d\n\\end{cases}",
    "expected": "$$\n\\begin{cases}\na & b \\\\\nc & d\n\\end{cases}\n$$"
  },
  {
    "name": "brackets",
    "input": "\\begin{bmatrix}\na & b \\\\\nc & d\n\\end{bmatrix}",
    "expected": "$$\n\\begin{bmatrix}\na & b \\\\\nc & d\n\\end{bmatrix}\n$$"
  },
  {
    "name": "round matrix",
    "input": "\\begin{pmatrix}\na & b \\\\\nc & d\n\\end{pmatrix}",
    "expected": "$$\n\\begin{pmatrix}\na & b \\\\\nc & d\n\\end{pmatrix}\n$$"
  },
  {
    "name": "determinant",
    "input": "\\begin{vmatrix}\na & b \\\\\nc & d\n\\end{vmatrix}",
    "expected": "$$\n\\begin{vmatrix}\na & b \\\\\nc & d\n\\end{vmatrix}\n$$"
  },
  {
    "name": "array",
    "input": "\\begin{array}{cc}\na & b \\\\\nc & d\n\\end{array}",
    "expected": "$$\n\\begin{array}{cc}\na & b \\\\\nc & d\n\\end{array}\n$$"
  },
  {
    "name": "labeled transition",
    "input": "A \\xrightarrow{f} B",
    "expected": "$$\nA \\xrightarrow{f} B\n$$"
  },
  {
    "name": "equivalence",
    "input": "x^2=1 \\iff x=\\pm1",
    "expected": "$$\nx^2=1 \\iff x=\\pm1\n$$"
  },
  {
    "name": "mapping",
    "input": "f\\colon X \\to Y",
    "expected": "$$\nf\\colon X \\to Y\n$$"
  },
  {
    "name": "subset",
    "input": "A \\subseteq B",
    "expected": "$$\nA \\subseteq B\n$$"
  },
  {
    "name": "limit",
    "input": "\\lim_{x\\to0}\\frac{\\sin x}{x}=1",
    "expected": "$$\n\\lim_{x\\to0}\\frac{\\sin x}{x}=1\n$$"
  },
  {
    "name": "integral",
    "input": "\\int_0^1 \\frac{x}{2}\\,dx",
    "expected": "$$\n\\int_0^1 \\frac{x}{2}\\,dx\n$$"
  },
  {
    "name": "sum",
    "input": "S_n=\\sum_{k=1}^{n}k",
    "expected": "$$\nS_n=\\sum_{k=1}^{n}k\n$$"
  },
  {
    "name": "product",
    "input": "P_n=\\prod_{k=1}^{n}k",
    "expected": "$$\nP_n=\\prod_{k=1}^{n}k\n$$"
  },
  {
    "name": "gradient",
    "input": "\\nabla f(x)=2x",
    "expected": "$$\n\\nabla f(x)=2x\n$$"
  },
  {
    "name": "conditional probability",
    "input": "P(A\\mid B)=\\frac{P(A\\cap B)}{P(B)}",
    "expected": "$$\nP(A\\mid B)=\\frac{P(A\\cap B)}{P(B)}\n$$"
  },
  {
    "name": "tensor",
    "input": "T^{ij}=\\sum_k a^{ik}b_k^j",
    "expected": "$$\nT^{ij}=\\sum_k a^{ik}b_k^j\n$$"
  },
  {
    "name": "overset",
    "input": "a \\overset{n\\to\\infty}{\\longrightarrow} b",
    "expected": "$$\na \\overset{n\\to\\infty}{\\longrightarrow} b\n$$"
  },
  {
    "name": "chain",
    "input": "a=b+c\n=b+2\n=5",
    "expected": "$$\n\\begin{aligned}\na&=b+c \\\\\n&=b+2 \\\\\n&=5\n\\end{aligned}\n$$"
  },
  {
    "name": "unicode mapping",
    "input": "x ↦ x^2",
    "expected": "$$\nx \\mapsto  x^2\n$$"
  },
  {
    "name": "nested inline",
    "input": "Use \\(f(g(x))=\\frac{x}{2}\\) here.",
    "expected": "Use $f(g(x))=\\frac{x}{2}$ here."
  },
  {
    "name": "indexed root",
    "input": "\\[\\sqrt[3]{x}=y\\]",
    "expected": "$$\\sqrt[3]{x}=y$$"
  },
  {
    "name": "math fence",
    "input": "```math\nx^2+y^2=z^2\n```",
    "expected": "$$\nx^2+y^2=z^2\n$$"
  },
  {
    "name": "equation with cases",
    "input": "\\begin{equation*}\nf=\\begin{cases}1 & x>0\\\\0 & x\\le0\\end{cases}\n\\end{equation*}",
    "expected": "$$\nf=\\begin{cases}1 & x>0\\\\0 & x\\le0\\end{cases}\n$$"
  },
  {
    "name": "LaTeX fence from chat",
    "input": "```latex\n\\frac{x+1}{y}\n```",
    "expected": "$$\n\\frac{x+1}{y}\n$$"
  },
  {
    "name": "TeX fenced environment",
    "input": "~~~tex\n\\begin{align*}\nx &= y\n\\end{align*}\n~~~",
    "expected": "$$\n\\begin{aligned}\nx &= y\n\\end{aligned}\n$$"
  },
  {
    "name": "row spacing",
    "input": "\\begin{pmatrix}a&b\\\\[2pt]c&d\\end{pmatrix}",
    "expected": "$$\n\\begin{pmatrix}a&b\\\\[2pt]c&d\\end{pmatrix}\n$$"
  }
];
describe("complex math pasted into Markdown", () => {
  it.each(cases)("$name", ({input, expected}) => {
    expect(shouldAutoConvert(input, true)).toBe(true);
    expect(convertLatexForObsidian(input, {}, true)).toBe(expected);
    expect(convertLatexForObsidian(expected, {}, true)).toBe(expected);
  });
  it.each(["```mermaid\ngraph LR\nA --> B\n```","````md\n```math\nA \\to B\n```\n````","`x \\to y`","---\ntitle: a → b\n---\nBody","![plot](figure.png)","Current status → ready","```python\nx = a + b\n```"])("preserves %s", input => expect(convertLatexForObsidian(input, {}, true)).toBe(input));
});

it("keeps an indexed root intact when only the final bracket loses its backslash", () => {
  expect(convertLatexForObsidian(String.raw`\[y=\sqrt[3]{x}]`, {}, true)).toBe(String.raw`$$y=\sqrt[3]{x}$$`);
});
it("recovers explicit display delimiters that share lines with a derivation", () => {
  expect(convertLatexForObsidian(String.raw`\[a=b
+c\]`, {}, true)).toBe("$$a=b\n+c$$");
});
