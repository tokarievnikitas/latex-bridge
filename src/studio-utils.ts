export interface StudioTarget {
  start: number;
  end: number;
  content: string;
  isExisting: boolean;
}

export interface FormulaStudioTarget extends StudioTarget {
  display: boolean;
}

export interface FormulaInputNormalization {
  content: string;
  display: boolean;
  hadDelimiters: boolean;
}

export type PseudocodeTokenKind =
  | "plain"
  | "keyword"
  | "number"
  | "string"
  | "operator"
  | "comment";

export interface PseudocodeToken {
  kind: PseudocodeTokenKind;
  text: string;
}

const PSEUDOCODE_LANGUAGES = "pseudocode|pseudo|algorithm";
const PSEUDOCODE_KEYWORDS = [
  "END FUNCTION",
  "END PROCEDURE",
  "END WHILE",
  "END FOR",
  "END IF",
  "FOR EACH",
  "FUNCTION",
  "PROCEDURE",
  "REPEAT",
  "RETURN",
  "OUTPUT",
  "INPUT",
  "WHILE",
  "UNTIL",
  "ELSE",
  "THEN",
  "BEGIN",
  "CALL",
  "SET",
  "LET",
  "DO",
  "FOR",
  "IF",
  "END",
  "ИНАЧЕ",
  "ФУНКЦИЯ",
  "ПРОЦЕДУРА",
  "ВЕРНУТЬ",
  "ВЫВОД",
  "ВВОД",
  "ПОКА",
  "ДЛЯ",
  "ЕСЛИ",
  "ТОГДА",
  "НАЧАЛО",
  "КОНЕЦ"
];
const KEYWORD_SET = new Set(PSEUDOCODE_KEYWORDS.map((keyword) => keyword.toUpperCase()));
const KEYWORD_PATTERN = PSEUDOCODE_KEYWORDS
  .slice()
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join("|");
const PSEUDOCODE_TOKEN_PATTERN = new RegExp(
  `("(?:\\\\.|[^"])*"|'(?:\\\\.|[^'])*'|\\b\\d+(?:\\.\\d+)?\\b|\\b(?:${KEYWORD_PATTERN})\\b|:=|<-|->|<=|>=|==|!=|[=+\\-*/<>])`,
  "giu"
);

export function findFormulaTarget(
  text: string,
  cursor: number,
  selectionStart = cursor,
  selectionEnd = cursor
): FormulaStudioTarget {
  const start = Math.min(selectionStart, selectionEnd);
  const end = Math.max(selectionStart, selectionEnd);

  if (start !== end) {
    const selected = text.slice(start, end);
    const unwrapped = unwrapFormula(selected);
    return {
      start,
      end,
      content: unwrapped.content,
      display: unwrapped.display,
      isExisting: true
    };
  }

  const displayTarget =
    findContainingFormula(text, cursor, /\$\$([\s\S]*?)\$\$/g, true) ??
    findContainingFormula(text, cursor, /\\\[([\s\S]*?)\\\]/g, true);

  if (displayTarget) {
    return displayTarget;
  }

  const inlinePattern = /\$([^$\n]+?)\$/g;
  let inlineMatch = inlinePattern.exec(text);

  while (inlineMatch) {
    const matchStart = inlineMatch.index;
    const matchEnd = matchStart + inlineMatch[0].length;
    const touchesDisplayDelimiter =
      text[matchStart - 1] === "$" || text[matchEnd] === "$";

    if (!touchesDisplayDelimiter && cursor >= matchStart && cursor <= matchEnd) {
      return {
        start: matchStart,
        end: matchEnd,
        content: inlineMatch[1].trim(),
        display: false,
        isExisting: true
      };
    }

    inlineMatch = inlinePattern.exec(text);
  }

  return {
    start: cursor,
    end: cursor,
    content: "",
    display: true,
    isExisting: false
  };
}

export function formatFormula(content: string, display: boolean): string {
  const clean = normalizeFormulaInput(content, display).content;
  return display ? `$$\n${clean}\n$$` : `$${clean}$`;
}

export function normalizeFormulaInput(
  input: string,
  fallbackDisplay: boolean
): FormulaInputNormalization {
  const trimmed = input.trim();
  const displayMatch =
    trimmed.match(/^\$\$([\s\S]*?)\$\$$/) ??
    trimmed.match(/^\\\[([\s\S]*?)\\\]$/);

  if (displayMatch) {
    return {
      content: displayMatch[1].trim(),
      display: true,
      hadDelimiters: true
    };
  }

  const inlineMatch =
    trimmed.match(/^\$([^$\n]+)\$$/) ??
    trimmed.match(/^\\\(([\s\S]*?)\\\)$/);

  if (inlineMatch) {
    return {
      content: inlineMatch[1].trim(),
      display: false,
      hadDelimiters: true
    };
  }

  return {
    content: trimmed,
    display: fallbackDisplay,
    hadDelimiters: false
  };
}

export function findPseudocodeTarget(
  text: string,
  cursor: number,
  selectionStart = cursor,
  selectionEnd = cursor
): StudioTarget {
  const start = Math.min(selectionStart, selectionEnd);
  const end = Math.max(selectionStart, selectionEnd);

  if (start !== end) {
    return {
      start,
      end,
      content: unwrapPseudocode(text.slice(start, end)),
      isExisting: true
    };
  }

  const pattern = new RegExp(
    `\\\`\\\`\\\`(?:${PSEUDOCODE_LANGUAGES})[^\\n]*\\n([\\s\\S]*?)\\n\\\`\\\`\\\``,
    "gi"
  );
  let match = pattern.exec(text);

  while (match) {
    const matchStart = match.index;
    const matchEnd = matchStart + match[0].length;

    if (cursor >= matchStart && cursor <= matchEnd) {
      return {
        start: matchStart,
        end: matchEnd,
        content: trimBlankLines(match[1]),
        isExisting: true
      };
    }

    match = pattern.exec(text);
  }

  return {
    start: cursor,
    end: cursor,
    content: "",
    isExisting: false
  };
}

export function formatPseudocode(content: string): string {
  return `\`\`\`pseudocode\n${trimBlankLines(content.replace(/\r\n/g, "\n"))}\n\`\`\``;
}

export function tokenizePseudocodeLine(line: string): PseudocodeToken[] {
  const commentIndex = findCommentStart(line);
  const code = commentIndex === -1 ? line : line.slice(0, commentIndex);
  const comment = commentIndex === -1 ? "" : line.slice(commentIndex);
  const tokens: PseudocodeToken[] = [];
  let cursor = 0;
  PSEUDOCODE_TOKEN_PATTERN.lastIndex = 0;
  let match = PSEUDOCODE_TOKEN_PATTERN.exec(code);

  while (match) {
    if (match.index > cursor) {
      tokens.push({ kind: "plain", text: code.slice(cursor, match.index) });
    }

    tokens.push({
      kind: classifyPseudocodeToken(match[0]),
      text: match[0]
    });
    cursor = match.index + match[0].length;
    match = PSEUDOCODE_TOKEN_PATTERN.exec(code);
  }

  if (cursor < code.length) {
    tokens.push({ kind: "plain", text: code.slice(cursor) });
  }

  if (comment) {
    tokens.push({ kind: "comment", text: comment });
  }

  if (tokens.length === 0) {
    tokens.push({ kind: "plain", text: "" });
  }

  return tokens;
}

function unwrapFormula(input: string): { content: string; display: boolean } {
  const trimmed = input.trim();
  const normalized = normalizeFormulaInput(
    trimmed,
    !trimmed || trimmed.includes("\n")
  );
  return {
    content: normalized.content,
    display: normalized.display
  };
}

function findContainingFormula(
  text: string,
  cursor: number,
  pattern: RegExp,
  display: boolean
): FormulaStudioTarget | null {
  let match = pattern.exec(text);

  while (match) {
    const start = match.index;
    const end = start + match[0].length;

    if (cursor >= start && cursor <= end) {
      return {
        start,
        end,
        content: match[1].trim(),
        display,
        isExisting: true
      };
    }

    match = pattern.exec(text);
  }

  return null;
}

function unwrapPseudocode(input: string): string {
  const trimmed = input.trim();
  const pattern = new RegExp(
    `^\\\`\\\`\\\`(?:${PSEUDOCODE_LANGUAGES})[^\\n]*\\n([\\s\\S]*?)\\n\\\`\\\`\\\`$`,
    "i"
  );
  const match = trimmed.match(pattern);
  return trimBlankLines(match ? match[1] : trimmed);
}

function trimBlankLines(input: string): string {
  return input.replace(/^\s*\n/, "").replace(/\n\s*$/, "");
}

function findCommentStart(line: string): number {
  const slashIndex = line.indexOf("//");
  const hashIndex = line.search(/(^|\s)#/);

  if (slashIndex === -1) {
    return hashIndex;
  }

  if (hashIndex === -1) {
    return slashIndex;
  }

  return Math.min(slashIndex, hashIndex);
}

function classifyPseudocodeToken(token: string): PseudocodeTokenKind {
  if (/^["']/.test(token)) {
    return "string";
  }

  if (/^\d/.test(token)) {
    return "number";
  }

  if (KEYWORD_SET.has(token.toUpperCase())) {
    return "keyword";
  }

  return "operator";
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
