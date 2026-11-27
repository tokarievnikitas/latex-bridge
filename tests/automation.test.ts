import { describe, expect, it, vi } from "vitest";
import type { App, PluginManifest } from "obsidian";
import { MarkdownView } from "obsidian";
import LatexBridgePlugin from "../src/main";

vi.mock("obsidian", () => ({
  Plugin: class {},
  Modal: class {},
  PluginSettingTab: class {},
  MarkdownView: class {},
  TFile: class {}
}));

function makePlugin(saved: object | null) {
  const write = vi.fn();
  const view = Object.assign(Object.create(MarkdownView.prototype), {
    file: { path: "sample.md" },
    editor: { getValue: () => String.raw`\(a+b\)`, setValue: write }
  });
  const plugin = new LatexBridgePlugin({} as App, {} as PluginManifest);
  Object.assign(plugin, {
    app: { workspace: { getLeavesOfType: () => [{ view }] } },
    loadData: async () => saved,
    saveData: async () => {}
  });
  return { plugin, write };
}

describe("automatic note changes", () => {
  it("leaves existing notes untouched on a fresh install", async () => {
    const { plugin, write } = makePlugin(null);
    await plugin.loadSettings();
    expect(plugin.settings.autoConvertPaste).toBe(true);
    expect(plugin.settings.autoConvertVaultOnLoad).toBe(false);
    expect(plugin.settings.autoConvertChangedFiles).toBe(false);
    expect(plugin.convertOpenMarkdownEditors()).toBe(0);
    expect(write).not.toHaveBeenCalled();
  });

  it("honors a saved opt-in when converting an open note", async () => {
    const { plugin, write } = makePlugin({
      settingsVersion: 7, autoConvertVaultOnLoad: true, autoConvertChangedFiles: true
    });
    await plugin.loadSettings();
    expect(plugin.settings.autoConvertVaultOnLoad).toBe(true);
    expect(plugin.convertOpenMarkdownEditors()).toBe(1);
    expect(write).toHaveBeenCalledWith("$a+b$");
  });
});
