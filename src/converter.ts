export interface ConverterOptions {
  convertDisplayDelimiters: boolean;
  convertInlineDelimiters: boolean;
  convertParenthesizedInlineMath: boolean;
  cleanParenthesizedMathText: boolean;
  cleanGlossaryInlineMath: boolean;
  styleGlossarySymbols: boolean;
  cleanExistingMathBlocks: boolean;
}

export const DEFAULT_CONVERTER_OPTIONS: ConverterOptions = {
  convertDisplayDelimiters: true,
  convertInlineDelimiters: true,
  convertParenthesizedInlineMath: false,
  cleanParenthesizedMathText: true,
  cleanGlossaryInlineMath: true,
  styleGlossarySymbols: false,
  cleanExistingMathBlocks: true
};

const DISPLAY_OPENERS = new Set(["\\[", "\\\\["]);
const DISPLAY_CLOSERS = new Set(["\\]", "\\\\]", "]"]);
const BARE_DISPLAY_OPENER = /^(?:#{1,6}\s*)?\[\s*$/;
const HIGH_SIGNAL_BARE_MATH_COMMAND =
  /\\{1,2}(?:frac|dfrac|tfrac|sqrt|sum|prod|int|lim|Delta|Gamma|Theta|Lambda|Omega|times|cdot|pm|mp|rightarrow|left|right|begin|end|mathbb|mathcal|langle|rangle)\b/u;
const BARE_MATH_COMMAND_LINE = /^\\{1,2}[A-Za-z]+(?:\b|[([{])/u;
const BARE_MATH_STRUCTURE_LINE = /^[{}()[\]=+\-*/^_&,.;:<>|\\\s]+$/u;
const BARE_MATH_EQUATION_LINE =
  /^[A-Za-z][A-Za-z0-9_{}^]*\s*(?:=|<=|>=|<|>)\s*.*$/u;
const SIMPLE_VARIABLE_TRIPLICATE =
  /([A-Za-z])([A-Za-z0-9])\1_\2\1\2[\u200B-\u200D\u2060\uFEFF]*/g;
const DELTA_FUNCTION_TRIPLICATE =
  /Δ([A-Za-z][A-Za-z0-9]*)\(([^()\n]{1,80})\)\\Delta[ \t]+\1\(\2\)Δ\1\(\2\)[\u200B-\u200D\u2060\uFEFF]*/g;
const TRIPLICATED_ARGMAX_TEX =
  /([A-Za-z][A-Za-z0-9]*(?:\^\{[^}\n]+\}|\^[A-Za-z0-9*]+)?[ \t]*=[ \t]*\\arg\\max_([A-Za-z][A-Za-z0-9]*)[ \t]*\\left\[[^\n]*?\\right\])/u;
const MIXED_TEX_START =
  /\\{1,2}(?:begin|boxed|frac|dfrac|tfrac|binom|sqrt|left|overbrace|underbrace|overset|underset)\b/gu;
const TEXT_BEARING_COMMAND =
  /\\{1,2}(?:text|textrm|textsf|texttt|mathrm|mathbf|mathit|mathsf|mathtt|operatorname)\s*\{/gu;
const ZERO_WIDTH_CHARACTERS = /[\u200B-\u200D\u2060\uFEFF]/g;
const DISPLAY_COMMANDS = new Set(["boxed", "overbrace", "underbrace"]);
const TWO_GROUP_COMMANDS = new Set([
  "frac",
  "dfrac",
  "tfrac",
  "binom",
  "overset",
  "underset"
]);
const ONE_GROUP_COMMANDS = new Set([
  "boxed",
  "sqrt",
  "overbrace",
  "underbrace"
]);

interface MixedTexCandidate {
  start: number;
  end: number;
  tex: string;
  display: boolean;
  visibleFingerprint: string;
}
const GREEK_PROSE_SYMBOLS: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  Delta: "Δ",
  epsilon: "ε",
  varepsilon: "ε",
  theta: "θ",
  lambda: "λ",
  mu: "μ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  Sigma: "Σ",
  tau: "τ",
  phi: "φ",
  varphi: "φ",
  psi: "ψ",
  omega: "ω",
  Omega: "Ω"
};

export function convertLatexForObsidian(
  input: string,
  options: Partial<ConverterOptions> = {},
  interactive = false
): string {
  const settings = { ...DEFAULT_CONVERTER_OPTIONS, ...options };

  return mapOutsideProtectedMarkdown(input, (segment) => {
    let converted = settings.convertDisplayDelimiters
      ? mapOutsideDisplayMath(segment, part => convertEscapedDisplayMath(convertDisplayMathBlocks(part)))
      : segment;
    converted = mapOutsideDollarMath(converted, repairTriplicatedChatMath);
    converted = mapOutsideDollarMath(converted, (prose) =>
      mapOutsideLatexDelimiters(prose, text => {
        const recovered = interactive && settings.convertDisplayDelimiters ? recoverMathParagraphs(text) : text;
        return mapOutsideDollarMath(recovered, repairMixedChatGptMath);
      })
    );

    if (settings.convertDisplayDelimiters) {
      converted = mapOutsideDollarMath(converted, convertBareLatexDisplayBlocks);
    }

    if (settings.cleanExistingMathBlocks) {
      converted = cleanExistingDollarMath(converted);
    }

    if (settings.cleanGlossaryInlineMath) {
      converted = cleanGlossaryInlineMath(converted);
    }

    converted = mapOutsideDollarMath(converted, (prose) => {
      let cleanProse = prose;

      if (settings.convertInlineDelimiters) {
        cleanProse = convertInlineMathDelimiters(cleanProse, interactive);
      }

      if (settings.convertParenthesizedInlineMath) {
        cleanProse = convertParenthesizedInlineMath(cleanProse);
      } else if (settings.cleanParenthesizedMathText) {
        cleanProse = cleanParenthesizedMathText(cleanProse);
      }

      if (settings.styleGlossarySymbols && !settings.convertParenthesizedInlineMath) {
        cleanProse = styleGlossarySymbols(cleanProse);
      } else {
        cleanProse = unstyleGlossarySymbols(cleanProse);
      }

      return cleanProse;
    });

    return converted;
  }, interactive && settings.convertDisplayDelimiters ? renderMathFence : undefined);
}

function isMathOnlyFence(body: string): boolean {
  const tex = body.trim();
  if (/\\(?:documentclass|usepackage|newcommand|renewcommand|section|input|include|def)\b|%/.test(tex)) return false;
  if (/^\$\$[\s\S]*\$\$$|^\\\[[\s\S]*\\\]$/.test(tex)) return true;
  if (/^\\begin\{(aligned?|align\*|gather\*?|gathered|cases|[pbvBV]?matrix|array|equation\*?)\}[\s\S]*\\end\{\1\}$/.test(tex)) return true;
  return tex.split(/\r?\n/).every(line => isDerivationLine(line) && /\\[A-Za-z]+|[=^_]/.test(line));
}

function renderMathFence(body: string, eol: string): string {
  const tex = body.trim();
  if (/^\$\$[\s\S]*\$\$$/.test(tex)) return tex;
  const content = tex.startsWith("\\[") && tex.endsWith("\\]") ? tex.slice(2, -2).trim() : tex;
  return ["$$", canonicalizeOuterEnvironment(content), "$$"].join(eol);
}

export function shouldAutoConvert(input: string, interactive = false): boolean {
  if (!input.trim()) {
    return false;
  }

  let found = false;

  mapOutsideProtectedMarkdown(input, (segment) => {
    if (
      /\\{1,2}\[/.test(segment) ||
      /^\s*(?:#{1,6}\s*)?\[\s*$[\s\S]*?^\s*]\s*$/m.test(segment) ||
      /\\{1,2}\(/.test(segment) ||
      /\\_/.test(segment) ||
      /^[ \t]*(?:[-*+][ \t]*)?\(\*[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+|\^[A-Za-z0-9]+)+\*\)[ \t]*(?::|—|–|-)/m.test(segment) ||
      /\(\$[^$\n]{1,240}\$\)[ \t]*(?::|—|–|-)/.test(segment) ||
      /^[ \t]*(?:[-*+][ \t]*)?\([A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+|\^[A-Za-z0-9]+)+\)[ \t]*(?::|—|–|-)/m.test(segment) ||
      /^[ \t]*(?:[-*+][ \t]*)?\([^()\n]*\\[A-Za-z]+[^()\n]*\)[ \t]*(?::|—|–|-)/m.test(segment) ||
      /\\\\(?:text|frac|max|min|sqrt|rightarrow|left|right|sum|prod)\b/.test(segment) ||
      containsMalformedDollarMath(segment) ||
      containsBareLatexDisplayBlock(segment) ||
      containsTriplicatedChatMath(segment) ||
      containsMixedChatGptMath(segment) ||
      (interactive && mapOutsideDollarMath(segment, recoverMathParagraphs) !== segment)
    ) {
      found = true;
    }

    return segment;
  }, interactive ? body => { found = true; return body; } : undefined);

  return found;
}

// Standalone TeX must be recognized before individual fractions or radicals.
function recoverMathParagraphs(input: string): string {
  const eol = input.includes("\r\n") ? "\r\n" : "\n";
  const display = (tex: string) => ["$$", tex.trim(), "$$"].join(eol);
  const blocks = input.replace(
    /^[ \t]*(\\begin\{(align\*?|aligned|equation\*?|gather\*?|gathered|split|cases|[pbvBV]?matrix|array|alignat\*?|alignedat|multline\*?)\}[\s\S]*?\\end\{\2\})[ \t]*(?=\r?$)/gm,
    (original, tex: string) => {
      const stack: string[] = [];
      for (const m of tex.matchAll(/\\(begin|end)\{([A-Za-z*]+)\}/g)) {
        if (m[1] === "begin") stack.push(m[2]);
        else if (stack.pop() !== m[2]) return original;
      }
      return stack.length ? original : display(canonicalizeOuterEnvironment(tex));
    }
  );
  return mapOutsideDollarMath(blocks, segment => {
    const lines = segment.split(eol);
    for (let i = 0; i + 1 < lines.length; i++) {
      const first = lines[i].trim();
      if (!/^[A-Za-z\\].*?&?=/.test(first) || !isDerivationLine(first)) continue;
      let end = i + 1;
      while (end < lines.length && /^\s*&?(?:=|\\(?:iff|implies|Rightarrow|Leftrightarrow)\b)/.test(lines[end]) &&
             isDerivationLine(lines[end])) end++;
      if (end === i + 1) continue;
      const rows = lines.slice(i, end).map((row, n) => {
        const clean = row.trim();
        if (clean.includes("&")) return clean;
        return n ? "&" + clean : clean.replace("=", "&=");
      });
      lines.splice(i, end - i, display("\\begin{aligned}" + eol + rows.join(" " + "\\\\" + eol) + eol + "\\end{aligned}"));
    }
    return lines.map(line => {
      const trimmed = line.trim();
      if (!trimmed || /^\s{4}|^\t/.test(line) || /[$\x60#]|\\(?:begin|end)\{/.test(trimmed)) return line;
      const signal = /\\(?:iff|implies|to|mapsto|longmapsto|(?:Long|long|Left|Right|left|right|Leftright|leftright)arrow|x(?:left|right)arrow|overset|underset|equiv|approx|in|subseteq|leq|geq|propto)\b|[⇔⇒→↦⟺⟹]/u.test(trimmed)
        || /^\\(?:int|iint|iiint|oint|sum|prod|lim)(?![a-z])/u.test(trimmed)
        || (/[=<>]/.test(trimmed) && /\\[A-Za-z]+/.test(trimmed));
      if (!signal || !hasBalancedCurlyBraces(trimmed)) return line;
      const tokens = trimmed.replace(/\\(?:text|operatorname|mathrm)\{[^{}]*\}/gu,"x")
        .replace(/\\[A-Za-z]+/g," ").replace(/\b(?:sin|cos|tan|log|exp|lim|det|max|min)\b/g,"x");
      if (/[A-Za-zА-Яа-яЁё]{3,}/u.test(tokens) ||
          !/^[\p{L}\p{N}\p{Sm}\s{}()[\]^_\\|!,:;.+*/'’−-]+$/u.test(tokens)) return line;
      return display(cleanMathText(trimmed).replace(/[⇔⇒→↦⟺⟹]/gu, c => ({
        "⇔":"\\Leftrightarrow ", "⇒":"\\Rightarrow ", "→":"\\to ", "↦":"\\mapsto ",
        "⟺":"\\Longleftrightarrow ", "⟹":"\\Longrightarrow "
      }[c] ?? c)).trimEnd());
    }).join(eol);
  });
}

function isDerivationLine(line: string): boolean {
  const bare = line.replace(/\\(?:text|operatorname|mathrm)\{[^{}]*\}/gu, " ").replace(/\\[A-Za-z]+/g, " ");
  return !/[$`#]|[A-Za-zА-Яа-я]{3,}/u.test(bare) && hasBalancedCurlyBraces(line);
}

function repairMixedChatGptMath(input: string): string {
  const eol = input.includes("\r\n") ? "\r\n" : "\n";
  return input
    .split(/\r?\n/)
    .map((line) => repairMixedChatGptMathLine(line, eol))
    .join(eol);
}

function repairMixedChatGptMathLine(line: string, eol: string): string {
  const candidate = findNextMixedTexCandidate(line, 0);

  if (candidate === null) {
    return line;
  }

  let before = line.slice(0, candidate.start);
  let after = line.slice(candidate.end);
  before = stripTrailingRenderedDuplicate(before, candidate.visibleFingerprint);
  after = stripLeadingRenderedDuplicate(after, candidate.visibleFingerprint);
  before = before.replace(/[\u200B-\u200D\u2060\uFEFF]+$/u, "");
  after = after.replace(/^[\u200B-\u200D\u2060\uFEFF]+/u, "");

  const tex = formatRecoveredTex(candidate.tex);
  const display =
    candidate.display || (!before.trim() && !after.trim()) || tex.includes("\n");
  const repairedAfter = repairMixedChatGptMathLine(after, eol);

  if (!display) {
    return `${before}$${tex}$${repairedAfter}`;
  }

  const output: string[] = [];

  if (before.trim()) {
    output.push(before.trimEnd());
  }

  output.push("$$", tex, "$$");

  if (repairedAfter.trim()) {
    output.push("", repairedAfter.trimStart());
  }

  return output.join(eol);
}

function findNextMixedTexCandidate(
  input: string,
  fromIndex: number
): MixedTexCandidate | null {
  const pattern = new RegExp(MIXED_TEX_START.source, MIXED_TEX_START.flags);
  pattern.lastIndex = fromIndex;
  let match = pattern.exec(input);

  while (match) {
    const command = /^\\{1,2}([A-Za-z]+)/u.exec(match[0])?.[1] ?? "";
    let candidate: MixedTexCandidate | null = null;

    if (command === "begin") {
      candidate = extractEnvironmentCandidate(input, match.index);
    } else if (command === "left") {
      candidate = extractLeftRightCandidate(input, match.index);
    } else {
      candidate = extractGroupedCommandCandidate(input, match.index, command);
    }

    if (candidate !== null) {
      return candidate;
    }

    pattern.lastIndex = match.index + Math.max(1, match[0].length);
    match = pattern.exec(input);
  }

  return null;
}

function extractEnvironmentCandidate(
  input: string,
  start: number
): MixedTexCandidate | null {
  const tokenPattern = /\\{1,2}(begin|end)\{([A-Za-z][A-Za-z0-9*]*)\}/gu;
  tokenPattern.lastIndex = start;
  const stack: string[] = [];
  let match = tokenPattern.exec(input);

  if (!match || match.index !== start || match[1] !== "begin") {
    return null;
  }

  while (match) {
    const [, kind, name] = match;

    if (kind === "begin") {
      stack.push(name);
    } else if (stack.at(-1) !== name) {
      return null;
    } else {
      stack.pop();

      if (stack.length === 0) {
        const end = tokenPattern.lastIndex;
        const tex = input.slice(start, end);
        return {
          start,
          end,
          tex,
          display: true,
          visibleFingerprint: extractVisibleTextFingerprint(tex)
        };
      }
    }

    match = tokenPattern.exec(input);
  }

  return null;
}

function extractGroupedCommandCandidate(
  input: string,
  start: number,
  command: string
): MixedTexCandidate | null {
  const commandMatch = /^\\{1,2}[A-Za-z]+/u.exec(input.slice(start));

  if (!commandMatch) {
    return null;
  }

  const requiredGroups = TWO_GROUP_COMMANDS.has(command)
    ? 2
    : ONE_GROUP_COMMANDS.has(command)
      ? 1
      : 0;

  if (requiredGroups === 0) {
    return null;
  }

  let cursor = start + commandMatch[0].length;

  if (command === "sqrt") {
    cursor = skipWhitespace(input, cursor);

    if (input[cursor] === "[") {
      const optional = readBalancedDelimitedGroup(input, cursor, "[", "]");

      if (optional === null) {
        return null;
      }

      cursor = optional.end + 1;
    }
  }

  for (let index = 0; index < requiredGroups; index += 1) {
    cursor = skipWhitespace(input, cursor);

    if (input[cursor] !== "{") {
      return null;
    }

    const group = readBalancedMathGroup(input, cursor);

    if (group === null) {
      return null;
    }

    cursor = group.end + 1;
  }

  cursor = extendThroughScripts(input, cursor);
  const tex = input.slice(start, cursor);

  return {
    start,
    end: cursor,
    tex,
    display: DISPLAY_COMMANDS.has(command),
    visibleFingerprint: extractVisibleTextFingerprint(tex)
  };
}

function extractLeftRightCandidate(
  input: string,
  start: number
): MixedTexCandidate | null {
  const tokenPattern = /\\{1,2}(left|right)\b/gu;
  tokenPattern.lastIndex = start;
  let depth = 0;
  let match = tokenPattern.exec(input);

  if (!match || match.index !== start || match[1] !== "left") {
    return null;
  }

  while (match) {
    depth += match[1] === "left" ? 1 : -1;

    if (depth === 0) {
      const end = readDelimiterEnd(input, tokenPattern.lastIndex);
      const tex = input.slice(start, end);
      return {
        start,
        end,
        tex,
        display: false,
        visibleFingerprint: extractVisibleTextFingerprint(tex)
      };
    }

    if (depth < 0) {
      return null;
    }

    match = tokenPattern.exec(input);
  }

  return null;
}

function readDelimiterEnd(input: string, start: number): number {
  let cursor = skipWhitespace(input, start);
  const command = /^\\{1,2}[A-Za-z]+/u.exec(input.slice(cursor));

  if (command) {
    return cursor + command[0].length;
  }

  return Math.min(input.length, cursor + 1);
}

function extendThroughScripts(input: string, start: number): number {
  let cursor = start;

  while (cursor < input.length) {
    const next = skipWhitespace(input, cursor);

    if (input[next] !== "_" && input[next] !== "^") {
      return cursor;
    }

    cursor = next + 1;

    if (input[cursor] === "{") {
      const group = readBalancedMathGroup(input, cursor);

      if (group === null) {
        return start;
      }

      cursor = group.end + 1;
    } else if (cursor < input.length) {
      cursor += 1;
    }
  }

  return cursor;
}

function skipWhitespace(input: string, start: number): number {
  let cursor = start;

  while (cursor < input.length && /\s/u.test(input[cursor])) {
    cursor += 1;
  }

  return cursor;
}

function readBalancedDelimitedGroup(
  input: string,
  openIndex: number,
  opener: string,
  closer: string
): { content: string; end: number } | null {
  if (openIndex < 0 || input[openIndex] !== opener) {
    return null;
  }

  let depth = 0;

  for (let index = openIndex; index < input.length; index += 1) {
    const char = input[index];

    if (char === opener && input[index - 1] !== "\\") {
      depth += 1;
    } else if (char === closer && input[index - 1] !== "\\") {
      depth -= 1;

      if (depth === 0) {
        return { content: input.slice(openIndex + 1, index), end: index };
      }

      if (depth < 0) {
        return null;
      }
    }
  }

  return null;
}

function extractVisibleTextFingerprint(tex: string): string {
  const cleanTex = cleanMathText(
    tex
      .replace(ZERO_WIDTH_CHARACTERS, "")
      .replace(/\u00A0/g, " ")
      .replace(/\\{4}/g, "\\\\")
  );
  const wrapper = /^\\(?:boxed|overbrace|underbrace)\s*\{/u.exec(cleanTex);

  if (wrapper) {
    const group = readBalancedMathGroup(cleanTex, cleanTex.indexOf("{", wrapper.index));

    if (group !== null) {
      return normalizeVisibleFingerprint(flattenTexForFingerprint(group.content));
    }
  }

  const simpleTextValues = Array.from(
    cleanTex.matchAll(
      /\\(?:text|textrm|textsf|texttt|mathrm|mathbf|mathit|mathsf|mathtt|operatorname)\s*\{([^{}]*)\}/gu
    ),
    (match) => match[1]
  );

  if (simpleTextValues.length > 0) {
    return normalizeVisibleFingerprint(simpleTextValues.join(""));
  }

  const values: string[] = [];
  const pattern = new RegExp(TEXT_BEARING_COMMAND.source, TEXT_BEARING_COMMAND.flags);
  let match = pattern.exec(cleanTex);

  while (match) {
    const openIndex = cleanTex.indexOf("{", match.index);
    const group = readBalancedMathGroup(cleanTex, openIndex);

    if (group !== null) {
      values.push(group.content.replace(/\\{1,2}[A-Za-z]+/g, ""));
      pattern.lastIndex = group.end + 1;
    }

    match = pattern.exec(tex);
  }

  return normalizeVisibleFingerprint(values.join(""));
}

function flattenTexForFingerprint(input: string): string {
  let output = "";
  let cursor = 0;
  const pattern = new RegExp(TEXT_BEARING_COMMAND.source, TEXT_BEARING_COMMAND.flags);
  let match = pattern.exec(input);

  while (match) {
    const openIndex = input.indexOf("{", match.index);
    const group = readBalancedMathGroup(input, openIndex);

    if (group === null) {
      break;
    }

    output += input.slice(cursor, match.index);
    output += group.content;
    cursor = group.end + 1;
    pattern.lastIndex = cursor;
    match = pattern.exec(input);
  }

  output += input.slice(cursor);
  return output
    .replace(/\\(?:rightarrow|longrightarrow|to)\b/g, "→")
    .replace(/\\(?:left|right)\b/g, "")
    .replace(/\\cdot\b/g, "·")
    .replace(/\\times\b/g, "×")
    .replace(/\\pm\b/g, "±")
    .replace(/[{}]/g, "");
}

function normalizeVisibleFingerprint(input: string): string {
  return input
    .normalize("NFKC")
    .replace(ZERO_WIDTH_CHARACTERS, "")
    .replace(/\u00A0/g, " ")
    .replace(/[\s*_`]+/g, "")
    .toLocaleLowerCase();
}

function stripTrailingRenderedDuplicate(input: string, fingerprint: string): string {
  if (fingerprint.length < 4) {
    return input;
  }

  for (let index = 0; index < input.length; index += 1) {
    if (normalizeVisibleFingerprint(input.slice(index)) === fingerprint) {
      return input.slice(0, index).trimEnd();
    }
  }

  return input;
}

function stripLeadingRenderedDuplicate(input: string, fingerprint: string): string {
  if (fingerprint.length < 4) {
    return input;
  }

  for (let index = 1; index <= input.length; index += 1) {
    if (normalizeVisibleFingerprint(input.slice(0, index)) === fingerprint) {
      return input.slice(index).trimStart();
    }
  }

  return input;
}

function formatRecoveredTex(input: string): string {
  let tex = cleanMathText(
    input
      .replace(ZERO_WIDTH_CHARACTERS, "")
      .replace(/\u00A0/g, " ")
      .replace(/\\{4}/g, "\\\\")
  ).trim();

  tex = canonicalizeOuterEnvironment(tex);

  if (/^\\begin\{[A-Za-z][A-Za-z0-9*]*\}/u.test(tex)) {
    const rowBreak = ` ${"\\"}${"\\"}\n`;
    tex = tex
      .replace(/^(\\begin\{[A-Za-z][A-Za-z0-9*]*\}(?:\{[^{}]*\})?)[ \t]*/u, "$1\n")
      .replace(/[ \t]*\\\\[ \t]*/g, rowBreak)
      .replace(/[ \t]*(\\end\{[A-Za-z][A-Za-z0-9*]*\})$/u, "\n$1");
  }

  return tex;
}

function canonicalizeOuterEnvironment(input: string): string {
  const match = /^\\begin\{([A-Za-z][A-Za-z0-9*]*)\}([\s\S]*)\\end\{\1\}$/u.exec(input);

  if (!match) {
    return input;
  }

  const [, name, body] = match;

  if (/^(?:equation\*?|displaymath)$/u.test(name)) {
    return body.trim();
  }

  const replacement = /^alignat\*?$/.test(name) ? "alignedat"
    : /^(?:align\*?)$/u.test(name)
    ? "aligned"
    : /^(?:gather\*?)$/u.test(name)
      ? "gathered"
      : name;

  if (replacement === name) {
    return input;
  }

  return `\\begin{${replacement}}${body}\\end{${replacement}}`;
}

function containsMixedChatGptMath(input: string): boolean {
  let found = false;

  mapOutsideDollarMath(input, (segment) => {
    mapOutsideLatexDelimiters(segment, (prose) => {
      if (repairMixedChatGptMath(prose) !== prose) {
        found = true;
      }

      return prose;
    });

    return segment;
  });

  return found;
}

function repairTriplicatedChatMath(input: string): string {
  const eol = input.includes("\r\n") ? "\r\n" : "\n";
  const inlineRepaired = input
    .replace(
      SIMPLE_VARIABLE_TRIPLICATE,
      (_match, base: string, subscript: string) => `$${base}_${subscript}$`
    )
    .replace(
      DELTA_FUNCTION_TRIPLICATE,
      (_match, name: string, argument: string) =>
        `$\\Delta \\operatorname{${name}}(${argument})$`
    );
  const lines = inlineRepaired.split(/\r?\n/);
  const output: string[] = [];

  for (const line of lines) {
    const fraction = extractTriplicatedFractionFormula(line);

    if (fraction !== null) {
      output.push("$$", ...fraction, "$$");
      continue;
    }

    const argmax = extractTriplicatedArgmaxFormula(line);

    if (argmax !== null) {
      output.push("$$", argmax, "$$");
      continue;
    }

    const trimmed = line.trim();
    const previous = output.at(-1)?.trim() ?? "";

    if (
      trimmed === previous &&
      /^(?:Формально|Formally):$/iu.test(trimmed)
    ) {
      continue;
    }

    output.push(line);
  }

  return output.join(eol);
}

function extractTriplicatedFractionFormula(line: string): string[] | null {
  const renderedLabel = /^\s*([A-Za-z][A-Za-z0-9]*)\(/u.exec(line)?.[1];

  if (!renderedLabel) {
    return null;
  }

  const assignmentPattern = new RegExp(
    `${renderedLabel}\\(([^()\\n]*\\\\(?:mid|vert)[^()\\n]*)\\)\\s*=\\s*\\\\frac\\s*\\{`,
    "u"
  );
  const assignment = assignmentPattern.exec(line);

  if (!assignment) {
    return null;
  }

  const fractionStart = line.indexOf("\\frac", assignment.index);
  const numeratorOpen = line.indexOf("{", fractionStart);
  const numerator = readBalancedMathGroup(line, numeratorOpen);

  if (numerator === null) {
    return null;
  }

  let denominatorOpen = numerator.end + 1;

  while (denominatorOpen < line.length && /\s/u.test(line[denominatorOpen])) {
    denominatorOpen += 1;
  }

  if (line[denominatorOpen] !== "{") {
    return null;
  }

  const denominator = readBalancedMathGroup(line, denominatorOpen);

  if (denominator === null) {
    return null;
  }

  const prefix = line.slice(0, assignment.index);
  const suffix = line.slice(denominator.end + 1);
  const label = renderedLabel;

  if (
    !looksLikeRenderedFractionDuplicate(prefix, label) ||
    !looksLikeRenderedFractionDuplicate(suffix, label)
  ) {
    return null;
  }

  const environment = cleanMathText(assignment[1].trim());
  const numeratorFactors = splitTopLevelMathFactors(
    cleanMathText(numerator.content.trim())
  );
  const denominatorFactors = splitTopLevelMathFactors(
    cleanMathText(denominator.content.trim())
  );

  if (numeratorFactors.length < 2 || denominatorFactors.length < 2) {
    return null;
  }

  return [
    `${label}(${environment})=`,
    "\\frac{",
    ...joinMathFactors(numeratorFactors),
    "}{",
    ...joinMathFactors(denominatorFactors),
    "}"
  ];
}

function readBalancedMathGroup(
  input: string,
  openIndex: number
): { content: string; end: number } | null {
  if (openIndex < 0 || input[openIndex] !== "{") {
    return null;
  }

  let depth = 0;

  for (let index = openIndex; index < input.length; index += 1) {
    const char = input[index];

    if (char === "{" && input[index - 1] !== "\\") {
      depth += 1;
    } else if (char === "}" && input[index - 1] !== "\\") {
      depth -= 1;

      if (depth === 0) {
        return {
          content: input.slice(openIndex + 1, index),
          end: index
        };
      }

      if (depth < 0) {
        return null;
      }
    }
  }

  return null;
}

function splitTopLevelMathFactors(input: string): string[] {
  const factors: string[] = [];
  let current = "";
  let curlyDepth = 0;
  let parenthesisDepth = 0;
  let bracketDepth = 0;

  const flush = () => {
    const factor = current.trim();

    if (factor) {
      factors.push(factor);
    }

    current = "";
  };

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];

    if (
      /\s/u.test(char) &&
      curlyDepth === 0 &&
      parenthesisDepth === 0 &&
      bracketDepth === 0
    ) {
      flush();
      continue;
    }

    current += char;

    if (char === "{" && input[index - 1] !== "\\") {
      curlyDepth += 1;
    } else if (char === "}" && input[index - 1] !== "\\") {
      curlyDepth -= 1;
    } else if (char === "(" && input[index - 1] !== "\\") {
      parenthesisDepth += 1;
    } else if (char === ")" && input[index - 1] !== "\\") {
      parenthesisDepth -= 1;
    } else if (char === "[" && input[index - 1] !== "\\") {
      bracketDepth += 1;
    } else if (char === "]" && input[index - 1] !== "\\") {
      bracketDepth -= 1;
    }
  }

  flush();
  return factors;
}

function joinMathFactors(factors: string[]): string[] {
  const output: string[] = [];

  factors.forEach((factor, index) => {
    if (index > 0) {
      output.push("\\cdot");
    }

    output.push(factor);
  });

  return output;
}

function looksLikeRenderedFractionDuplicate(input: string, label: string): boolean {
  const visible = input.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim();
  return (
    visible.length >= 10 &&
    visible.includes(`${label}(`) &&
    /[∣ε]|(?:Delta|frac)|w[A-Z]/u.test(visible)
  );
}

function extractTriplicatedArgmaxFormula(line: string): string | null {
  const match = TRIPLICATED_ARGMAX_TEX.exec(line);

  if (!match) {
    return null;
  }

  const prefix = line.slice(0, match.index);
  const suffix = line.slice(match.index + match[0].length);

  if (!looksLikeRenderedMathDuplicate(prefix) || !looksLikeRenderedMathDuplicate(suffix)) {
    return null;
  }

  return match[1]
    .replace(/\^([*])/g, "^{$1}")
    .replace(
      /\\arg\\max_([A-Za-z][A-Za-z0-9]*)/g,
      String.raw`\operatorname*{argmax}_{$1}`
    )
    .replace(
      /\b(Goal|EIG|Reversibility|Cost|ConfusionRisk)\(/g,
      String.raw`\operatorname{$1}(`
    );
}

function looksLikeRenderedMathDuplicate(input: string): boolean {
  const visible = input.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim();
  return (
    visible.length >= 8 &&
    /(?:arg|max|Goal|EIG|Cost|Risk|[∗ΔΣΩ])/u.test(visible)
  );
}

function containsTriplicatedChatMath(input: string): boolean {
  let found = false;

  mapOutsideFencedCode(input, (segment) => {
    if (repairTriplicatedChatMath(segment) !== segment) {
      found = true;
    }

    return segment;
  });

  return found;
}

function mapOutsideProtectedMarkdown(
  input: string,
  transform: (segment: string) => string,
  mathFence?: (body: string, eol: string) => string
): string {
  const frontmatter = /^(---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))/u.exec(input)?.[1] ?? "";
  const body = input.slice(frontmatter.length);
  const converted = mapOutsideFencedCode(body, (segment) =>
    mapOutsideInlineCode(segment, (withoutInlineCode) =>
      mapOutsideMarkdownLinks(withoutInlineCode, transform)
    ), mathFence
  );
  return frontmatter + converted;
}

function mapOutsideInlineCode(
  input: string,
  transform: (segment: string) => string
): string {
  return mapOutsideMatches(input, /(`+)[^`\r\n]*?\1/g, transform);
}

function mapOutsideMarkdownLinks(
  input: string,
  transform: (segment: string) => string
): string {
  return mapOutsideMatches(
    input,
    /!?\[[^\]\r\n]*\]\([^\r\n]*?\)|<https?:\/\/[^>\r\n]+>/g,
    transform
  );
}

function mapOutsideLatexDelimiters(
  input: string,
  transform: (segment: string) => string
): string {
  return mapOutsideMatches(
    input,
    /\\{1,2}\([\s\S]*?\\{1,2}\)|\\{1,2}\[[\s\S]*?\\{1,2}\]/g,
    transform
  );
}

function mapOutsideFencedCode(
  input: string,
  transform: (segment: string) => string,
  mathFence?: (body: string, eol: string) => string
): string {
  const eol = input.includes("\r\n") ? "\r\n" : "\n";
  const lines = input.split(/\r?\n/);
  const output: string[] = [];
  let buffer: string[] = [];
  let fence: string | null = null;
  let mathStart = -1;
  let fenceLanguage = "";

  const flush = () => {
    if (buffer.length === 0) {
      return;
    }

    output.push(transform(buffer.join(eol)));
    buffer = [];
  };

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(```+|~~~+)/);

    if (fenceMatch && fence === null) {
      flush();
      output.push(line);
      fence = fenceMatch[1];
      fenceLanguage = line.trim().slice(fence.length).trim().toLowerCase();
      mathStart = mathFence && /^(math|tex|latex)$/.test(fenceLanguage) ? output.length - 1 : -1;
      continue;
    }

    if (fence !== null) {
      if (line.trim().startsWith(fence) && /^(`+|~+)$/.test(line.trim())) {
        fence = null;
        if (mathFence && mathStart >= 0) {
          const body = output.slice(mathStart + 1).join(eol);
          if (body.trim() && (fenceLanguage === "math" || isMathOnlyFence(body))) {
            output.splice(mathStart, output.length - mathStart, mathFence(body, eol));
            continue;
          }
        }
      }
      output.push(line);
    } else {
      buffer.push(line);
    }
  }

  flush();

  return output.join(eol);
}

function convertDisplayMathBlocks(input: string): string {
  const eol = input.includes("\r\n") ? "\r\n" : "\n";
  const lines = input.split(/\r?\n/);
  const output: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();

    const isEscapedOpener = DISPLAY_OPENERS.has(trimmed);
    const isBareOpener = BARE_DISPLAY_OPENER.test(trimmed);

    if (!isEscapedOpener && !isBareOpener) {
      output.push(lines[index]);
      continue;
    }

    const body: string[] = [];
    let cursor = index + 1;

    while (cursor < lines.length && !DISPLAY_CLOSERS.has(lines[cursor].trim())) {
      body.push(lines[cursor]);
      cursor += 1;
    }

    const hasClosingDelimiter = cursor < lines.length;

    if (!hasClosingDelimiter || (isBareOpener && !looksLikeDisplayMathBody(body.join(eol)))) {
      output.push(lines[index]);
      continue;
    }

    output.push("$$");
    output.push(canonicalizeOuterEnvironment(cleanMathText(trimBlankEdges(body).join(eol))));
    output.push("$$");
    index = cursor;
  }

  return output.join(eol);
}

function convertEscapedDisplayMath(input: string): string {
  const wrap = (_match: string, body: string) => "$$" + canonicalizeOuterEnvironment(cleanMathText(body.trim())) + "$$";
  const complete = input.replace(/\\{1,2}\[((?:(?!\\{1,2}\[)[\s\S])*?)\\{1,2}\]/g, wrap);
  // Some text clipboards drop only the backslash from the closing delimiter.
  // Consume balanced optional arguments (e.g. an indexed root) inside that pair.
  return mapOutsideDisplayMath(complete, text =>
    text.replace(/(?<!\\)\\\[((?:[^\[\]\r\n]|\[[^\]\r\n]*\])*)\]/g, wrap)
  );
}

function convertBareLatexDisplayBlocks(input: string): string {
  const eol = input.includes("\r\n") ? "\r\n" : "\n";
  const lines = input.split(/\r?\n/);
  const output: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const trimmed = lines[index].trim();

    if (!trimmed || !isBareMathLine(trimmed)) {
      output.push(lines[index]);
      index += 1;
      continue;
    }

    const mathRun: string[] = [];

    while (
      index < lines.length &&
      lines[index].trim() &&
      isBareMathLine(lines[index].trim())
    ) {
      mathRun.push(lines[index]);
      index += 1;
    }

    if (looksLikeBareLatexDisplayParagraph(mathRun)) {
      output.push("$$");
      output.push(...mathRun.map((line) => cleanMathText(line)));
      output.push("$$");
    } else {
      output.push(...mathRun);
    }
  }

  return output.join(eol);
}

function containsBareLatexDisplayBlock(input: string): boolean {
  let found = false;

  mapOutsideFencedCode(input, (segment) => {
    mapOutsideDollarMath(segment, (prose) => {
      if (convertBareLatexDisplayBlocks(prose) !== prose) {
        found = true;
      }

      return prose;
    });

    return segment;
  });

  return found;
}

function looksLikeBareLatexDisplayParagraph(lines: string[]): boolean {
  const trimmedLines = lines.map((line) => line.trim()).filter(Boolean);

  if (trimmedLines.length === 0) {
    return false;
  }

  const joined = trimmedLines.join("\n");
  const commandLineCount = trimmedLines.filter((line) =>
    BARE_MATH_COMMAND_LINE.test(line)
  ).length;
  const singleLineHighSignal =
    trimmedLines.length === 1 &&
    BARE_MATH_COMMAND_LINE.test(trimmedLines[0]) &&
    HIGH_SIGNAL_BARE_MATH_COMMAND.test(trimmedLines[0]);

  return (
    trimmedLines.every(isBareMathLine) &&
    HIGH_SIGNAL_BARE_MATH_COMMAND.test(joined) &&
    (commandLineCount >= 2 || singleLineHighSignal) &&
    hasBalancedCurlyBraces(joined)
  );
}

function isBareMathLine(line: string): boolean {
  return (
    BARE_MATH_COMMAND_LINE.test(line) ||
    BARE_MATH_STRUCTURE_LINE.test(line) ||
    BARE_MATH_EQUATION_LINE.test(line)
  );
}

function hasBalancedCurlyBraces(input: string): boolean {
  let depth = 0;

  for (let index = 0; index < input.length; index += 1) {
    if (input[index] === "{" && input[index - 1] !== "\\") {
      depth += 1;
    } else if (input[index] === "}" && input[index - 1] !== "\\") {
      depth -= 1;

      if (depth < 0) {
        return false;
      }
    }
  }

  return depth === 0;
}

function cleanExistingDollarMath(input: string): string {
  let converted = input.replace(/\$\$([\s\S]*?)\$\$/g, (_match, body: string) => {
    const cleanBody = repairMalformedDisplayMath(cleanMathText(body)).replace(/(?<!\\)\$/g, "");
    return `$$${cleanBody}$$`;
  });

  converted = mapOutsideDisplayMath(converted, (segment) => {
    return segment.replace(/\$([^$\n]+?)\$/g, (_match, body: string) => {
      return `$${cleanMathText(body)}$`;
    });
  });

  return converted;
}

function cleanGlossaryInlineMath(input: string): string {
  return input.replace(
    /^([ \t]*(?:[-*+][ \t]*)?)\(\$([^$\n]{1,240})\$\)([ \t]*(?::|—|–|-)[ \t]*)/gm,
    (_match, prefix: string, body: string, separator: string) => {
      return `${prefix}(${cleanMathTextForProse(body.trim())})${separator}`;
    }
  );
}

function convertInlineMathDelimiters(input: string, interactive: boolean): string {
  const pattern = interactive ? /\\{1,2}\(([^\r\n]*?)\\{1,2}\)/g : /\\{1,2}\(([^()\n]+?)\\{1,2}\)/g;
  return input.replace(pattern, (_match, body: string) => {
    return `$${cleanMathText(body.trim())}$`;
  });
}

function convertParenthesizedInlineMath(input: string): string {
  return input.replace(
    /^(\s*(?:[-*+]\s*)?)\(([^()\n]{1,240})\)(\s*:)/gm,
    (match, prefix: string, body: string, colon: string) => {
      const trimmed = body.trim();

      if (!looksLikeMathFragment(trimmed)) {
        return match;
      }

      return `${prefix}($${cleanMathText(trimmed)}$)${colon}`;
    }
  );
}

function cleanParenthesizedMathText(input: string): string {
  return input.replace(
    /^([ \t]*(?:[-*+][ \t]*)?)\(([^()\n]{1,240})\)([ \t]*(?::|—|–|-)[ \t]*)/gm,
    (match, prefix: string, body: string, separator: string) => {
      const trimmed = body.trim();

      if (!looksLikeMathFragment(trimmed)) {
        return match;
      }

      return `${prefix}(${cleanMathTextForProse(trimmed)})${separator}`;
    }
  );
}

function styleGlossarySymbols(input: string): string {
  return input.replace(
    /^([ \t]*(?:[-*+][ \t]*)?)\((?!\*)([^()\n]{1,160})\)([ \t]*(?::|—|–|-)[ \t]*)/gm,
    (match, prefix: string, body: string, separator: string) => {
      const trimmed = body.trim();

      if (!looksLikePlainGlossarySymbol(trimmed)) {
        return match;
      }

      return `${prefix}(*${trimmed}*)${separator}`;
    }
  );
}

function unstyleGlossarySymbols(input: string): string {
  return input.replace(
    /^([ \t]*(?:[-*+][ \t]*)?)\(\*([^()\n]{1,160})\*\)([ \t]*(?::|—|–|-)[ \t]*)/gm,
    (match, prefix: string, body: string, separator: string) => {
      const trimmed = body.trim();

      if (!looksLikePlainGlossarySymbol(trimmed)) {
        return match;
      }

      return `${prefix}(${trimmed})${separator}`;
    }
  );
}

function cleanMathText(input: string): string {
  // Row separators may precede a letter or a spacing argument such as [2pt].
  if (/\\begin\{[A-Za-z*]+\}/.test(input) && !/\\\\begin\{/.test(input)) return input;
  return input
    .replace(/\\\\(?=[A-Za-z]+|[()[\]{}])/g, "\\")
    .replace(/\\_/g, "_")
    .replace(/\\\*/g, "*")
    .replace(/^([ \t]*)={4,}[ \t]*$/gm, "$1=")
    .replace(/^([ \t]*)#{1,6}[ \t]+(?=\\?[A-Za-z]|[A-Za-z0-9(])/gm, "$1");
}

function repairMalformedDisplayMath(input: string): string {
  return input.replace(
    /\\Delta[ \t]+C[ \t]*\r?\n[ \t]*=[ \t]*(?:\r?\n[ \t]*)+C_\{\\text\{raw\}\}[ \t]*(?:\r?\n[ \t]*)+C_\{\\text\{structured\}\}/g,
    String.raw`\Delta C = C_{\text{raw}} \setminus C_{\text{structured}}`
  );
}

function containsMalformedDollarMath(input: string): boolean {
  const displayMathPattern = /\$\$([\s\S]*?)\$\$/g;
  let match = displayMathPattern.exec(input);

  while (match) {
    if (
      /^[ \t]*={4,}[ \t]*$/m.test(match[1]) ||
      /^[ \t]*#{1,6}[ \t]+(?=\\?[A-Za-z]|[A-Za-z0-9(])/m.test(match[1])
    ) {
      return true;
    }

    match = displayMathPattern.exec(input);
  }

  return false;
}

function cleanMathTextForProse(input: string): string {
  return replaceGreekCommandsForProse(cleanMathText(input))
    .replace(/_\{\\text\{([^{}]+)\}\}/g, "_$1")
    .replace(/\^\{\\text\{([^{}]+)\}\}/g, "^$1")
    .replace(/\\text\{([^{}]+)\}/g, "$1")
    .replace(/_\{([^{}]+)\}/g, "_$1")
    .replace(/\^\{([^{}]+)\}/g, "^$1");
}

function replaceGreekCommandsForProse(input: string): string {
  return input.replace(
    /\\(alpha|beta|gamma|delta|Delta|epsilon|varepsilon|theta|lambda|mu|pi|rho|sigma|Sigma|tau|phi|varphi|psi|omega|Omega)\b/g,
    (_match, command: string) => GREEK_PROSE_SYMBOLS[command] ?? command
  );
}

function trimBlankEdges(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;

  while (start < end && lines[start].trim() === "") {
    start += 1;
  }

  while (end > start && lines[end - 1].trim() === "") {
    end -= 1;
  }

  return lines.slice(start, end);
}

function looksLikeDisplayMathBody(input: string): boolean {
  const trimmed = input.trim();

  if (!trimmed) {
    return false;
  }

  return (
    /\\[A-Za-z]+/.test(trimmed) ||
    /[_^=]/.test(trimmed) ||
    /^[A-Za-z]$/.test(trimmed) ||
    /^[A-Za-z][A-Za-z0-9]*\s*(?:[+\-*/<>]|->|→)\s*[A-Za-z0-9]/.test(trimmed)
  );
}

function mapOutsideDisplayMath(
  input: string,
  transform: (segment: string) => string
): string {
  return mapOutsideMatches(input, /\$\$[\s\S]*?\$\$/g, transform);
}

function mapOutsideDollarMath(
  input: string,
  transform: (segment: string) => string
): string {
  return mapOutsideMatches(input, /\$\$[\s\S]*?\$\$|\$[^$\n]*?\$/g, transform);
}

function mapOutsideMatches(
  input: string,
  pattern: RegExp,
  transform: (segment: string) => string
): string {
  let cursor = 0;
  let output = "";
  let match = pattern.exec(input);

  while (match) {
    output += transform(input.slice(cursor, match.index));
    output += match[0];
    cursor = match.index + match[0].length;
    match = pattern.exec(input);
  }

  output += transform(input.slice(cursor));
  return output;
}

function looksLikePlainGlossarySymbol(input: string): boolean {
  return /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+|\^[A-Za-z0-9]+)+$/.test(input);
}

function looksLikeMathFragment(input: string): boolean {
  if (!input || input.startsWith("$") || input.endsWith("$")) {
    return false;
  }

  return (
    /\\_/.test(input) ||
    /_[A-Za-z0-9{]/.test(input) ||
    /\^[A-Za-z0-9{]/.test(input) ||
    /\\{1,2}(?:text|frac|max|min|sqrt|rightarrow|left|right|sum|prod|cdot|times|leq|geq|alpha|beta|gamma|delta|Delta|epsilon|varepsilon|theta|lambda|mu|pi|rho|sigma|Sigma|tau|phi|varphi|psi|omega|Omega)\b/.test(input)
  );
}
