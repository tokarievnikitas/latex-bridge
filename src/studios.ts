import {
  App,
  ButtonComponent,
  DropdownComponent,
  finishRenderMath,
  Modal,
  renderMath,
  TextAreaComponent
} from "obsidian";
import {
  normalizeFormulaInput,
  PseudocodeToken,
  tokenizePseudocodeLine
} from "./studio-utils";

interface FormulaSubmit {
  content: string;
  display: boolean;
}

interface StudioSnippet {
  label: string;
  title: string;
  template: string;
}

const FORMULA_SNIPPETS: StudioSnippet[] = [
  { label: "x²", title: "Superscript", template: "^{{{selection}}{{cursor}}}" },
  { label: "xᵢ", title: "Subscript", template: "_{{{selection}}{{cursor}}}" },
  { label: "a/b", title: "Fraction", template: "\\frac{{{selection}}{{cursor}}}{b}" },
  { label: "√", title: "Square root", template: "\\sqrt{{{selection}}{{cursor}}}" },
  { label: "Σ", title: "Sum", template: "\\sum_{i=1}^{n} {{selection}}{{cursor}}" },
  { label: "∫", title: "Integral", template: "\\int_{a}^{b} {{selection}}{{cursor}}\\,dx" },
  { label: "lim", title: "Limit", template: "\\lim_{x \\to a} {{selection}}{{cursor}}" },
  { label: "→", title: "Right arrow", template: "\\rightarrow {{cursor}}" },
  { label: "≤", title: "Less than or equal", template: "\\leq {{cursor}}" },
  { label: "≥", title: "Greater than or equal", template: "\\geq {{cursor}}" },
  { label: "∈", title: "Element of", template: "\\in {{cursor}}" },
  { label: "ℝ", title: "Real numbers", template: "\\mathbb{R}{{cursor}}" },
  { label: "()", title: "Scalable parentheses", template: "\\left({{selection}}{{cursor}}\\right)" },
  {
    label: "[]",
    title: "Scalable brackets",
    template: "\\left[{{selection}}{{cursor}}\\right]"
  },
  {
    label: "matrix",
    title: "Two by two matrix",
    template: "\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}{{cursor}}"
  }
];

const PSEUDOCODE_SNIPPETS: StudioSnippet[] = [
  {
    label: "IF",
    title: "Conditional",
    template: "IF condition THEN\n    {{selection}}{{cursor}}\nEND IF"
  },
  {
    label: "FOR",
    title: "For each loop",
    template: "FOR EACH item IN collection DO\n    {{selection}}{{cursor}}\nEND FOR"
  },
  {
    label: "WHILE",
    title: "While loop",
    template: "WHILE condition DO\n    {{selection}}{{cursor}}\nEND WHILE"
  },
  {
    label: "FUNC",
    title: "Function",
    template: "FUNCTION name(input)\n    {{selection}}{{cursor}}\n    RETURN result\nEND FUNCTION"
  },
  { label: "SET", title: "Assignment", template: "SET value <- {{selection}}{{cursor}}" },
  { label: "RETURN", title: "Return value", template: "RETURN {{selection}}{{cursor}}" },
  { label: "INPUT", title: "Read input", template: "INPUT {{selection}}{{cursor}}" },
  { label: "OUTPUT", title: "Show output", template: "OUTPUT {{selection}}{{cursor}}" }
];

export class FormulaStudioModal extends Modal {
  private content: string;
  private displayMode: boolean;

  constructor(
    app: App,
    content: string,
    displayMode: boolean,
    private readonly isExisting: boolean,
    private readonly onSubmit: (result: FormulaSubmit) => void
  ) {
    super(app);
    this.content = content;
    this.displayMode = displayMode;
  }

  onOpen(): void {
    this.modalEl.addClass("latex-bridge-studio-modal");
    this.setTitle(this.isExisting ? "Edit formula" : "Create formula");
    this.contentEl.empty();

    const modeRow = this.contentEl.createDiv({ cls: "latex-bridge-studio-mode" });
    modeRow.createSpan({ text: "Mode", cls: "latex-bridge-studio-label" });
    const mode = new DropdownComponent(modeRow)
      .addOption("display", "Display")
      .addOption("inline", "Inline")
      .setValue(this.displayMode ? "display" : "inline")
      .onChange((value) => {
        this.displayMode = value === "display";
        void refreshPreview(false);
      });

    const toolbar = this.contentEl.createDiv({ cls: "latex-bridge-snippet-toolbar" });
    const input = new TextAreaComponent(this.contentEl)
      .setPlaceholder("a^2 + b^2 = c^2")
      .setValue(this.content);
    input.inputEl.addClass("latex-bridge-studio-input");
    input.inputEl.setAttr("aria-label", "LaTeX formula");

    for (const snippet of FORMULA_SNIPPETS) {
      createSnippetButton(toolbar, input.inputEl, snippet, () => {
        this.content = input.getValue();
        void refreshPreview(false);
      });
    }

    const preview = this.contentEl.createDiv({
      cls: "latex-bridge-formula-studio-preview"
    });

    const refreshPreview = async (detectWrappedMode: boolean): Promise<void> => {
      preview.empty();
      this.content = input.getValue();
      const normalized = normalizeFormulaInput(this.content, this.displayMode);

      if (
        detectWrappedMode &&
        normalized.hadDelimiters &&
        normalized.display !== this.displayMode
      ) {
        this.displayMode = normalized.display;
        mode.setValue(this.displayMode ? "display" : "inline");
      }

      if (!normalized.content) {
        preview.createSpan({ text: "Preview", cls: "latex-bridge-preview-empty" });
        return;
      }

      try {
        preview.appendChild(renderMath(normalized.content, this.displayMode));
        await finishRenderMath();
      } catch {
        preview.createSpan({
          text: "Invalid LaTeX",
          cls: "latex-bridge-preview-error"
        });
      }
    };

    input.onChange(() => {
      void refreshPreview(true);
    });
    input.inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        submit();
      }
    });

    const actions = this.contentEl.createDiv({ cls: "latex-bridge-studio-actions" });
    new ButtonComponent(actions)
      .setButtonText("Cancel")
      .onClick(() => this.close());
    new ButtonComponent(actions)
      .setCta()
      .setButtonText(this.isExisting ? "Update" : "Insert")
      .onClick(() => submit());

    const submit = (): void => {
      const content = normalizeFormulaInput(
        input.getValue(),
        this.displayMode
      ).content;

      if (!content) {
        return;
      }

      this.close();
      this.onSubmit({ content, display: this.displayMode });
    };

    void refreshPreview(true);
    window.setTimeout(() => input.inputEl.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class PseudocodeStudioModal extends Modal {
  constructor(
    app: App,
    private readonly content: string,
    private readonly isExisting: boolean,
    private readonly onSubmit: (content: string) => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("latex-bridge-studio-modal");
    this.setTitle(this.isExisting ? "Edit pseudocode" : "Create pseudocode");
    this.contentEl.empty();

    const toolbar = this.contentEl.createDiv({ cls: "latex-bridge-snippet-toolbar" });
    const input = new TextAreaComponent(this.contentEl)
      .setPlaceholder("FUNCTION calculate(input)\n    RETURN result\nEND FUNCTION")
      .setValue(this.content);
    input.inputEl.addClass("latex-bridge-studio-input");
    input.inputEl.setAttr("aria-label", "Pseudocode");

    const preview = this.contentEl.createDiv({ cls: "latex-bridge-pseudocode-preview" });
    const refreshPreview = (): void => {
      preview.empty();
      renderPseudocode(input.getValue(), preview);
    };

    for (const snippet of PSEUDOCODE_SNIPPETS) {
      createSnippetButton(toolbar, input.inputEl, snippet, refreshPreview);
    }

    input.onChange(refreshPreview);
    input.inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Tab") {
        event.preventDefault();
        insertTextAtSelection(input.inputEl, "    {{cursor}}");
        refreshPreview();
      }

      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        submit();
      }
    });

    const actions = this.contentEl.createDiv({ cls: "latex-bridge-studio-actions" });
    new ButtonComponent(actions)
      .setButtonText("Cancel")
      .onClick(() => this.close());
    new ButtonComponent(actions)
      .setCta()
      .setButtonText(this.isExisting ? "Update" : "Insert")
      .onClick(() => submit());

    const submit = (): void => {
      const content = input.getValue().trim();

      if (!content) {
        return;
      }

      this.close();
      this.onSubmit(content);
    };

    refreshPreview();
    window.setTimeout(() => input.inputEl.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export function renderPseudocode(source: string, root: HTMLElement): void {
  root.empty();
  root.addClass("latex-bridge-pseudocode");
  const list = root.createEl("ol", { cls: "latex-bridge-pseudocode-lines" });
  const lines = source.replace(/\r\n/g, "\n").split("\n");

  for (const line of lines) {
    const item = list.createEl("li");
    const code = item.createSpan({
      cls: "latex-bridge-pseudocode-code",
      attr: { role: "code" }
    });

    for (const token of tokenizePseudocodeLine(line)) {
      appendPseudocodeToken(code, token);
    }
  }
}

function createSnippetButton(
  container: HTMLElement,
  input: HTMLTextAreaElement,
  snippet: StudioSnippet,
  onInsert: () => void
): void {
  const button = container.createEl("button", {
    text: snippet.label,
    cls: "clickable-icon latex-bridge-snippet-button",
    attr: {
      type: "button",
      "aria-label": snippet.title,
      "data-tooltip-position": "top"
    }
  });
  button.setAttr("title", snippet.title);
  button.addEventListener("click", () => {
    insertTextAtSelection(input, snippet.template);
    onInsert();
  });
}

function insertTextAtSelection(input: HTMLTextAreaElement, template: string): void {
  const start = input.selectionStart;
  const end = input.selectionEnd;
  const selection = input.value.slice(start, end);
  const withSelection = template.replace("{{selection}}", selection);
  const marker = "{{cursor}}";
  const markerIndex = withSelection.indexOf(marker);
  const text = withSelection.replace(marker, "");
  input.setRangeText(text, start, end, "end");
  const cursor = start + (markerIndex === -1 ? text.length : markerIndex);
  input.setSelectionRange(cursor, cursor);
  input.dispatchEvent(new Event("input"));
  input.focus();
}

function appendPseudocodeToken(root: HTMLElement, token: PseudocodeToken): void {
  if (token.kind === "plain") {
    root.appendText(token.text || "\u00a0");
    return;
  }

  root.createSpan({
    text: token.text,
    cls: `latex-bridge-pseudo-${token.kind}`
  });
}
