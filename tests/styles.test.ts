/// <reference types="node" />

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("math visibility styles", () => {
  it("does not hide complete editor lines merely because they contain inline math", () => {
    const styles = readFileSync(
      new URL("../styles.css", import.meta.url),
      "utf8"
    );

    expect(styles).not.toContain(".cm-line:has(.cm-formatting-math-begin)");
    expect(styles).not.toContain(".cm-line:has(.cm-formatting-math-end)");
  });
});
