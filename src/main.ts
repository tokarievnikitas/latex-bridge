import { readMathClipboard } from "./math-clipboard";
import {
  App,
  Editor,
  MarkdownView,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TAbstractFile,
  TFile
} from "obsidian";
import { EditorState, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";
import {
  ConverterOptions,
  DEFAULT_CONVERTER_OPTIONS,
  convertLatexForObsidian,
  shouldAutoConvert
} from "./converter";
import {
  findFormulaTarget,
  findPseudocodeTarget,
  formatFormula,
  formatPseudocode,
  StudioTarget
} from "./studio-utils";
import {
  FormulaStudioModal,
  PseudocodeStudioModal,
  renderPseudocode
} from "./studios";

interface LatexBridgeSettings extends ConverterOptions {
  settingsVersion: number;
  autoConvertPaste: boolean;
  autoConvertVaultOnLoad: boolean;
  autoConvertChangedFiles: boolean;
  showVaultScanSummary: boolean;
  hideMathLiveWidgetChrome: boolean;
  hideRawMathSource: boolean;
  highlightImportantMath: boolean;
  notifyOnAutoConvert: boolean;
}

const CURRENT_SETTINGS_VERSION = 7;
const MATHLIVE_CHROME_CLASS = "latex-bridge-hide-mathlive-chrome";
const RAW_MATH_SOURCE_CLASS = "latex-bridge-hide-raw-math-source";
const IMPORTANT_MATH_CLASS = "latex-bridge-highlight-important-math";
const PARAMETER_TOKEN_REGEX =
  /\((?:[A-Z][A-Za-z0-9]*(?:_[A-Za-z0-9]+|\^[A-Za-z0-9]+)*|[a-z](?:_[A-Za-z0-9]+|\^[A-Za-z0-9]+)+|[Α-Ωα-ωϵε](?:_[A-Za-z0-9]+|\^[A-Za-z0-9]+)*)\)(?=[ \t]*(?::|—|–|-))/g;
const refreshEditorDecorationsEffect = StateEffect.define<void>();

const DEFAULT_SETTINGS: LatexBridgeSettings = {
  ...DEFAULT_CONVERTER_OPTIONS,
  settingsVersion: CURRENT_SETTINGS_VERSION,
  autoConvertPaste: true,
  autoConvertVaultOnLoad: false,
  autoConvertChangedFiles: false,
  showVaultScanSummary: true,
  hideMathLiveWidgetChrome: true,
  hideRawMathSource: true,
  highlightImportantMath: true,
  notifyOnAutoConvert: false
};

const QUEUE_DELAY_MS = 1200;
const SCAN_YIELD_EVERY = 25;

function isActiveMarkdownPath(path: string): boolean {
  return (
    path.toLowerCase().endsWith(".md") &&
    !path.split("/").some((segment) => segment.startsWith("."))
  );
}

export default class LatexBridgePlugin extends Plugin {
  settings: LatexBridgeSettings = DEFAULT_SETTINGS;
  private queuedFiles = new Map<string, TFile>();
  private vaultQueueTimer: number | null = null;
  private openEditorTimer: number | null = null;
  private vaultScanRunning = false;
  private convertingPaths = new Set<string>();

  async onload(): Promise<void> {
    await this.loadSettings();
    this.applyBodyClasses();
    this.registerEditorExtension(
      createRawMathSourceHiderExtension(() => this.settings)
    );
    this.registerEditorExtension(
      createImportantMathHighlighterExtension(() => this.settings)
    );
    this.registerMarkdownPostProcessor((element) => {
      if (this.settings.highlightImportantMath) {
        highlightRenderedParameterTokens(element);
      }
    });
    for (const language of ["pseudocode", "pseudo", "algorithm"]) {
      this.registerMarkdownCodeBlockProcessor(language, (source, element) => {
        renderPseudocode(source, element);
      });
    }

    this.registerEditorExtension(
      EditorView.domEventHandlers({
        paste: (event, view) => {
          if (!this.settings.autoConvertPaste) {
            return false;
          }

          const data = event.clipboardData;
          if (!data || data.files.length) return false;
          const plain = data.getData("text/plain");
          const richMath = readMathClipboard(data);
          const text = richMath ?? plain;

          if (!text || (richMath === null && !shouldAutoConvert(text, true))) {
            return false;
          }

          const converted = convertLatexForObsidian(text, this.settings, true);

          if (converted === plain) {
            return false;
          }

          event.preventDefault();
          view.dispatch(view.state.replaceSelection(converted));
          this.maybeNotify("Converted pasted LaTeX for Obsidian.");
          return true;
        }
      })
    );

    this.addCommand({
      id: "open-formula-studio",
      name: "Open Formula Studio",
      editorCallback: (editor) => this.openFormulaStudio(editor)
    });

    this.addCommand({
      id: "open-pseudocode-studio",
      name: "Open Pseudocode Studio",
      editorCallback: (editor) => this.openPseudocodeStudio(editor)
    });

    this.addCommand({
      id: "paste-clipboard-latex-cleanup",
      name: "Paste clipboard with LaTeX cleanup",
      editorCallback: async (editor) => {
        const text = await this.readClipboardText();

        if (text === null) {
          new Notice("Could not read clipboard text.");
          return;
        }

        editor.replaceSelection(convertLatexForObsidian(text, this.settings, true));
      }
    });

    this.addCommand({
      id: "convert-selected-latex",
      name: "Convert selected LaTeX to Obsidian math",
      editorCallback: (editor) => {
        const selection = editor.getSelection();

        if (!selection) {
          new Notice("Select text to convert first.");
          return;
        }

        editor.replaceSelection(convertLatexForObsidian(selection, this.settings, true));
      }
    });

    this.addCommand({
      id: "convert-current-note-latex",
      name: "Convert current note LaTeX to Obsidian math",
      callback: () => this.convertActiveNote("Manual conversion complete.")
    });

    this.addCommand({
      id: "convert-entire-vault-latex",
      name: "Convert entire vault LaTeX to Obsidian math",
      callback: () => {
        void this.convertVaultMarkdownFiles();
      }
    });

    this.addRibbonIcon("calculator", "Formula Studio", () => {
      this.withActiveEditor((editor) => this.openFormulaStudio(editor));
    });

    this.addRibbonIcon("workflow", "Pseudocode Studio", () => {
      this.withActiveEditor((editor) => this.openPseudocodeStudio(editor));
    });

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor) => {
        menu.addItem((item) =>
          item
            .setTitle("Formula Studio")
            .setIcon("calculator")
            .onClick(() => this.openFormulaStudio(editor))
        );
        menu.addItem((item) =>
          item
            .setTitle("Pseudocode Studio")
            .setIcon("workflow")
            .onClick(() => this.openPseudocodeStudio(editor))
        );
      })
    );

    this.app.workspace.onLayoutReady(() => {
      this.registerVaultAutomation();
      this.registerOpenEditorAutomation();
      this.convertOpenMarkdownEditors();

      if (this.settings.autoConvertVaultOnLoad) {
        void this.convertVaultMarkdownFiles();
      }
    });

    this.addSettingTab(new LatexBridgeSettingTab(this.app, this));
  }

  onunload(): void {
    document.body.classList.remove(MATHLIVE_CHROME_CLASS);
    document.body.classList.remove(RAW_MATH_SOURCE_CLASS);
    document.body.classList.remove(IMPORTANT_MATH_CLASS);

    if (this.vaultQueueTimer !== null) {
      window.clearTimeout(this.vaultQueueTimer);
      this.vaultQueueTimer = null;
    }

    if (this.openEditorTimer !== null) {
      window.clearTimeout(this.openEditorTimer);
      this.openEditorTimer = null;
    }

    this.queuedFiles.clear();
    this.convertingPaths.clear();
  }

  async loadSettings(): Promise<void> {
    const savedSettings = await this.loadData();
    this.settings = { ...DEFAULT_SETTINGS, ...savedSettings };

    if (!savedSettings || savedSettings.settingsVersion !== CURRENT_SETTINGS_VERSION) {
      this.settings.settingsVersion = CURRENT_SETTINGS_VERSION;
      this.settings.convertParenthesizedInlineMath = false;
      this.settings.cleanParenthesizedMathText = true;
      this.settings.cleanGlossaryInlineMath = true;
      this.settings.styleGlossarySymbols = false;
      this.settings.hideMathLiveWidgetChrome = true;
      this.settings.hideRawMathSource = true;
      this.settings.highlightImportantMath = true;
      await this.saveSettings();
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  openFormulaStudio(editor: Editor): void {
    const text = editor.getValue();
    const selectionStart = editor.posToOffset(editor.getCursor("from"));
    const selectionEnd = editor.posToOffset(editor.getCursor("to"));
    const cursor = editor.posToOffset(editor.getCursor("head"));
    const target = findFormulaTarget(text, cursor, selectionStart, selectionEnd);

    new FormulaStudioModal(
      this.app,
      target.content,
      target.display,
      target.isExisting,
      ({ content, display }) => {
        const formula = formatFormula(content, display);
        this.replaceStudioTarget(
          editor,
          text,
          target,
          formula,
          display
        );
      }
    ).open();
  }

  openPseudocodeStudio(editor: Editor): void {
    const text = editor.getValue();
    const selectionStart = editor.posToOffset(editor.getCursor("from"));
    const selectionEnd = editor.posToOffset(editor.getCursor("to"));
    const cursor = editor.posToOffset(editor.getCursor("head"));
    const target = findPseudocodeTarget(text, cursor, selectionStart, selectionEnd);

    new PseudocodeStudioModal(
      this.app,
      target.content,
      target.isExisting,
      (content) => {
        this.replaceStudioTarget(
          editor,
          text,
          target,
          formatPseudocode(content),
          true
        );
      }
    ).open();
  }

  convertActiveNote(successMessage: string): void {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);

    if (!view) {
      new Notice("Open a Markdown note first.");
      return;
    }

    const editor = view.editor;
    const original = editor.getValue();
    const converted = convertLatexForObsidian(original, this.settings, true);

    if (converted === original) {
      new Notice("No LaTeX cleanup needed.");
      return;
    }

    editor.setValue(converted);
    new Notice(successMessage);
  }

  convertOpenMarkdownEditors(): number {
    if (!this.settings.autoConvertChangedFiles) return 0;

    let convertedCount = 0;

    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (!(leaf.view instanceof MarkdownView)) {
        continue;
      }

      if (!leaf.view.file || !isActiveMarkdownPath(leaf.view.file.path)) {
        continue;
      }

      const editor = leaf.view.editor;
      const original = editor.getValue();

      if (!shouldAutoConvert(original)) {
        continue;
      }

      const converted = convertLatexForObsidian(original, this.settings);

      if (converted !== original) {
        editor.setValue(converted);
        convertedCount += 1;
      }
    }

    if (convertedCount > 0) {
      this.maybeNotify(`LaTeX Bridge: cleaned ${convertedCount} open note${convertedCount === 1 ? "" : "s"}.`);
    }

    return convertedCount;
  }

  async convertVaultMarkdownFiles(): Promise<void> {
    if (this.vaultScanRunning) {
      return;
    }

    this.vaultScanRunning = true;
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((file) => isActiveMarkdownPath(file.path));
    let checked = 0;
    let converted = 0;
    let failed = 0;

    if (this.settings.showVaultScanSummary) {
      new Notice(`LaTeX Bridge: scanning ${files.length} Markdown notes...`);
    }

    try {
      for (const file of files) {
        checked += 1;

        try {
          if (await this.convertMarkdownFile(file)) {
            converted += 1;
          }
        } catch {
          failed += 1;
        }

        if (checked % SCAN_YIELD_EVERY === 0) {
          await waitForNextTick();
        }
      }
    } finally {
      this.vaultScanRunning = false;
    }

    if (this.settings.showVaultScanSummary) {
      const failedText = failed > 0 ? `, ${failed} failed` : "";
      new Notice(`LaTeX Bridge: converted ${converted} of ${checked} Markdown notes${failedText}.`);
    }
  }

  private registerVaultAutomation(): void {
    this.registerEvent(
      this.app.vault.on("create", (file) => this.queueMarkdownFile(file))
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => this.queueMarkdownFile(file))
    );

    this.registerEvent(
      this.app.vault.on("rename", (file) => this.queueMarkdownFile(file))
    );
  }

  private registerOpenEditorAutomation(): void {
    this.registerEvent(
      this.app.workspace.on("file-open", () => this.queueOpenEditorConversion())
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => this.queueOpenEditorConversion())
    );

    this.registerEvent(
      this.app.workspace.on("layout-change", () => this.queueOpenEditorConversion())
    );
  }

  private queueOpenEditorConversion(): void {
    if (!this.settings.autoConvertChangedFiles) return;

    if (this.openEditorTimer !== null) {
      window.clearTimeout(this.openEditorTimer);
    }

    this.openEditorTimer = window.setTimeout(() => {
      this.openEditorTimer = null;
      this.convertOpenMarkdownEditors();
    }, 300);
  }

  private queueMarkdownFile(file: TAbstractFile): void {
    if (!this.settings.autoConvertChangedFiles) {
      return;
    }

    if (!(file instanceof TFile) || !isActiveMarkdownPath(file.path)) {
      return;
    }

    if (this.convertingPaths.has(file.path)) {
      return;
    }

    this.queuedFiles.set(file.path, file);

    if (this.vaultQueueTimer !== null) {
      window.clearTimeout(this.vaultQueueTimer);
    }

    this.vaultQueueTimer = window.setTimeout(() => {
      this.vaultQueueTimer = null;
      void this.convertQueuedMarkdownFiles();
    }, QUEUE_DELAY_MS);
  }

  private async convertQueuedMarkdownFiles(): Promise<void> {
    const files = Array.from(this.queuedFiles.values());
    this.queuedFiles.clear();

    let converted = 0;

    for (const file of files) {
      if (!this.settings.autoConvertChangedFiles) break;
      try {
        if (await this.convertMarkdownFile(file)) {
          converted += 1;
        }
      } catch {
        // Keep the background queue moving even when one file is unavailable.
      }
    }

    if (converted > 0) {
      this.maybeNotify(`LaTeX Bridge: auto-converted ${converted} Markdown note${converted === 1 ? "" : "s"}.`);
    }
  }

  private async convertMarkdownFile(file: TFile): Promise<boolean> {
    if (!isActiveMarkdownPath(file.path)) {
      return false;
    }

    const snapshot = await this.app.vault.cachedRead(file);

    if (!shouldAutoConvert(snapshot)) {
      return false;
    }

    if (convertLatexForObsidian(snapshot, this.settings) === snapshot) {
      return false;
    }

    this.convertingPaths.add(file.path);

    try {
      let didConvert = false;

      await this.app.vault.process(file, (data) => {
        const converted = convertLatexForObsidian(data, this.settings);
        didConvert = converted !== data;
        return converted;
      });

      return didConvert;
    } finally {
      window.setTimeout(() => {
        this.convertingPaths.delete(file.path);
      }, QUEUE_DELAY_MS);
    }
  }

  private async readClipboardText(): Promise<string | null> {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return null;
    }
  }

  private maybeNotify(message: string): void {
    if (this.settings.notifyOnAutoConvert) {
      new Notice(message);
    }
  }

  applyBodyClasses(): void {
    document.body.classList.toggle(
      MATHLIVE_CHROME_CLASS,
      this.settings.hideMathLiveWidgetChrome
    );
    document.body.classList.toggle(
      RAW_MATH_SOURCE_CLASS,
      this.settings.hideRawMathSource
    );
    document.body.classList.toggle(
      IMPORTANT_MATH_CLASS,
      this.settings.highlightImportantMath
    );
  }

  refreshOpenEditorDecorations(): void {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (!(leaf.view instanceof MarkdownView)) {
        continue;
      }

      const editorView = (leaf.view.editor as { cm?: EditorView }).cm;
      editorView?.dispatch({
        effects: refreshEditorDecorationsEffect.of(undefined)
      });
    }
  }

  private withActiveEditor(action: (editor: Editor) => void): void {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);

    if (!view) {
      new Notice("Open a Markdown note first.");
      return;
    }

    action(view.editor);
  }

  private replaceStudioTarget(
    editor: Editor,
    originalText: string,
    target: StudioTarget,
    content: string,
    block: boolean
  ): void {
    const replacement =
      block && !target.isExisting
        ? addBlockSpacing(originalText, target.start, target.end, content)
        : content;
    const from = editor.offsetToPos(target.start);
    const to = editor.offsetToPos(target.end);
    editor.replaceRange(replacement, from, to);
    editor.setCursor(editor.offsetToPos(target.start + replacement.length));
    editor.focus();
  }
}

class LatexBridgeSettingTab extends PluginSettingTab {
  plugin: LatexBridgePlugin;

  constructor(app: App, plugin: LatexBridgePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName("Math conversion and display").setHeading();

    new Setting(containerEl)
      .setName("Auto-convert pasted text")
      .setDesc("Intercept pasted ChatGPT/Codex text when it contains malformed LaTeX.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoConvertPaste).onChange(async (value) => {
          this.plugin.settings.autoConvertPaste = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Auto-convert entire vault on startup")
      .setDesc("Scan Markdown notes immediately when enabled and again on startup. Matching notes are rewritten in place.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoConvertVaultOnLoad).onChange(async (value) => {
          this.plugin.settings.autoConvertVaultOnLoad = value;
          await this.plugin.saveSettings();

          if (value) {
            void this.plugin.convertVaultMarkdownFiles();
          }
        })
      );

    new Setting(containerEl)
      .setName("Auto-convert opened and changed notes")
      .setDesc("Clean matching Markdown notes when opened, created, renamed, or edited. Changes are saved in place.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoConvertChangedFiles).onChange(async (value) => {
          this.plugin.settings.autoConvertChangedFiles = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Show vault scan summary")
      .setDesc("Show one notice when the startup scan begins and one notice with the conversion count.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showVaultScanSummary).onChange(async (value) => {
          this.plugin.settings.showVaultScanSummary = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Hide MathLive widget chrome")
      .setDesc("Hide the Sign in, keyboard, and menu controls added by the MathLive plugin around rendered formulas.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.hideMathLiveWidgetChrome).onChange(async (value) => {
          this.plugin.settings.hideMathLiveWidgetChrome = value;
          await this.plugin.saveSettings();
          this.plugin.applyBodyClasses();
        })
      );

    new Setting(containerEl)
      .setName("Hide raw LaTeX source")
      .setDesc("Hide the orange/raw display-math source in Live Preview while keeping the rendered formula visible.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.hideRawMathSource).onChange(async (value) => {
          this.plugin.settings.hideRawMathSource = value;
          await this.plugin.saveSettings();
          this.plugin.applyBodyClasses();
          this.plugin.refreshOpenEditorDecorations();
        })
      );

    new Setting(containerEl)
      .setName("Highlight formulas and parameters")
      .setDesc("Color rendered formulas and glossary parameter tokens so important math is easier to scan.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.highlightImportantMath).onChange(async (value) => {
          this.plugin.settings.highlightImportantMath = value;
          await this.plugin.saveSettings();
          this.plugin.applyBodyClasses();
          this.plugin.refreshOpenEditorDecorations();
        })
      );

    new Setting(containerEl)
      .setName("Clean parenthesized math as text")
      .setDesc("Convert text such as (C\\_i) into readable text like (C_i), avoiding one widget per glossary item.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.cleanParenthesizedMathText)
          .onChange(async (value) => {
            this.plugin.settings.cleanParenthesizedMathText = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Clean noisy glossary math")
      .setDesc("Convert existing bullets such as * ($T_i$): time saved into * (T_i): time saved.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.cleanGlossaryInlineMath)
          .onChange(async (value) => {
            this.plugin.settings.cleanGlossaryInlineMath = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Style glossary symbols")
      .setDesc("Render glossary labels as quiet emphasized text, such as (*T_i*): time saved.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.styleGlossarySymbols)
          .onChange(async (value) => {
            this.plugin.settings.styleGlossarySymbols = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Render parenthesized symbols as math")
      .setDesc("Convert text such as (C\\_i) into ($C_i$). This is off by default because it can create noisy widgets.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.convertParenthesizedInlineMath)
          .onChange(async (value) => {
            this.plugin.settings.convertParenthesizedInlineMath = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Clean existing $ and $$ math")
      .setDesc("Normalize escaped underscores and double-escaped LaTeX commands inside existing math.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.cleanExistingMathBlocks).onChange(async (value) => {
          this.plugin.settings.cleanExistingMathBlocks = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Show auto-convert notices")
      .setDesc("Show a small notice after automatic paste or changed-note conversion.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.notifyOnAutoConvert).onChange(async (value) => {
          this.plugin.settings.notifyOnAutoConvert = value;
          await this.plugin.saveSettings();
        })
      );
  }
}

function waitForNextTick(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function addBlockSpacing(
  text: string,
  start: number,
  end: number,
  block: string
): string {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const prefix = !before || before.endsWith("\n\n")
    ? ""
    : before.endsWith("\n")
      ? "\n"
      : "\n\n";
  const suffix = !after || after.startsWith("\n\n")
    ? ""
    : after.startsWith("\n")
      ? "\n"
      : "\n\n";
  return `${prefix}${block}${suffix}`;
}

function createRawMathSourceHiderExtension(
  getSettings: () => LatexBridgeSettings
): StateField<DecorationSet> {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildRawMathSourceDecorations(state, getSettings());
    },
    update(decorations, transaction) {
      if (
        transaction.docChanged ||
        transaction.effects.some((effect) => effect.is(refreshEditorDecorationsEffect))
      ) {
        return buildRawMathSourceDecorations(transaction.state, getSettings());
      }

      return decorations;
    },
    provide(field) {
      return EditorView.decorations.from(field);
    }
  });
}

function buildRawMathSourceDecorations(
  state: EditorState,
  settings: LatexBridgeSettings
): DecorationSet {
  if (!settings.hideRawMathSource) {
    return Decoration.none;
  }

  const builder = new RangeSetBuilder<Decoration>();
  const hiddenSource = Decoration.replace({ block: true });
  let openLineStart: number | null = null;
  let openMarker: "$$" | "\\[" | null = null;

  for (let lineNumber = 1; lineNumber <= state.doc.lines; lineNumber += 1) {
    const line = state.doc.line(lineNumber);
    const trimmed = line.text.trim();

    if (openLineStart !== null && openMarker !== null) {
      if (isClosingDisplayMathLine(trimmed, openMarker)) {
        builder.add(openLineStart, line.to, hiddenSource);
        openLineStart = null;
        openMarker = null;
      }

      continue;
    }

    if (isSingleLineDisplayMath(trimmed)) {
      builder.add(line.from, line.to, hiddenSource);
      continue;
    }

    if (trimmed === "$$" || trimmed === "\\[") {
      openLineStart = line.from;
      openMarker = trimmed;
    }
  }

  return builder.finish();
}

function isClosingDisplayMathLine(
  trimmedLine: string,
  openMarker: "$$" | "\\["
): boolean {
  return (
    (openMarker === "$$" && trimmedLine === "$$") ||
    (openMarker === "\\[" && trimmedLine === "\\]")
  );
}

function isSingleLineDisplayMath(trimmedLine: string): boolean {
  return (
    (trimmedLine.length > 4 && trimmedLine.startsWith("$$") && trimmedLine.endsWith("$$")) ||
    (trimmedLine.length > 4 && trimmedLine.startsWith("\\[") && trimmedLine.endsWith("\\]"))
  );
}

function createImportantMathHighlighterExtension(
  getSettings: () => LatexBridgeSettings
): StateField<DecorationSet> {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildImportantMathDecorations(state, getSettings());
    },
    update(decorations, transaction) {
      if (
        transaction.docChanged ||
        transaction.effects.some((effect) => effect.is(refreshEditorDecorationsEffect))
      ) {
        return buildImportantMathDecorations(transaction.state, getSettings());
      }

      return decorations;
    },
    provide(field) {
      return EditorView.decorations.from(field);
    }
  });
}

function buildImportantMathDecorations(
  state: EditorState,
  settings: LatexBridgeSettings
): DecorationSet {
  if (!settings.highlightImportantMath) {
    return Decoration.none;
  }

  const builder = new RangeSetBuilder<Decoration>();
  const parameterMark = Decoration.mark({ class: "latex-bridge-param-token" });

  for (let lineNumber = 1; lineNumber <= state.doc.lines; lineNumber += 1) {
    const line = state.doc.line(lineNumber);
    PARAMETER_TOKEN_REGEX.lastIndex = 0;
    let match = PARAMETER_TOKEN_REGEX.exec(line.text);

    while (match) {
      builder.add(
        line.from + match.index,
        line.from + match.index + match[0].length,
        parameterMark
      );
      match = PARAMETER_TOKEN_REGEX.exec(line.text);
    }
  }

  return builder.finish();
}

function highlightRenderedParameterTokens(root: HTMLElement): void {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        const parent = node.parentElement;

        if (
          !parent ||
          parent.closest("code, pre, math-field, mjx-container, .latex-bridge-param-token, script, style")
        ) {
          return NodeFilter.FILTER_REJECT;
        }

        PARAMETER_TOKEN_REGEX.lastIndex = 0;
        return PARAMETER_TOKEN_REGEX.test(node.nodeValue ?? "")
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      }
    }
  );

  let node = walker.nextNode();

  while (node) {
    nodes.push(node as Text);
    node = walker.nextNode();
  }

  for (const textNode of nodes) {
    replaceParameterTokensInTextNode(textNode);
  }
}

function replaceParameterTokensInTextNode(textNode: Text): void {
  const text = textNode.nodeValue ?? "";
  const fragment = document.createDocumentFragment();
  let cursor = 0;
  PARAMETER_TOKEN_REGEX.lastIndex = 0;
  let match = PARAMETER_TOKEN_REGEX.exec(text);

  while (match) {
    if (match.index > cursor) {
      fragment.append(document.createTextNode(text.slice(cursor, match.index)));
    }

    const token = document.createElement("span");
    token.className = "latex-bridge-param-token";
    token.textContent = match[0];
    fragment.append(token);
    cursor = match.index + match[0].length;
    match = PARAMETER_TOKEN_REGEX.exec(text);
  }

  if (cursor < text.length) {
    fragment.append(document.createTextNode(text.slice(cursor)));
  }

  textNode.replaceWith(fragment);
}
