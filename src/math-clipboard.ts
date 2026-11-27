import { htmlToMarkdown, sanitizeHTMLToDom } from "obsidian";

// Prefer the embedded TeX source over the visual glyphs copied by math renderers.
export function readMathClipboard(data: DataTransfer): string | null {
  const html = data.getData("text/html");
  if (!html || !/application\/x-tex|data-math|math\/tex/i.test(html)) return null;
  // Keep resource-bearing elements inert while reading the original TeX annotations.
  // A clipboard template could close the wrapper, so defer such pastes to Obsidian.
  if (/<\/?template[\s/>]/i.test(html)) return null;
  const parsed = new DOMParser().parseFromString("<template>" + html + "</template>", "text/html");
  const template = parsed.querySelector("template");
  if (!template) return null;
  const root = template.content;
  const formulas: string[] = [];
  const prefix = "LATEXBRIDGEPLACEHOLDER";
  if (html.includes(prefix)) return null;
  const sources = root.querySelectorAll('annotation[encoding="application/x-tex"], [data-math], script[type^="math/tex"]');
  for (const source of Array.from(sources)) {
    if (!root.contains(source) || source.closest("pre, code, a")) continue;
    const tex = (source.getAttribute("data-math") ?? source.textContent ?? "").trim();
    if (!tex || tex.includes("$$")) return null;
    const node = source.closest(".katex-display, mjx-container[display=true]") ??
      source.closest(".katex") ?? source.closest("math, [data-math]") ?? source;
    const display = node.matches('.katex-display, [display="block"], mjx-container[display=true], .math-display, .math-block') ||
      source.closest('math[display="block"]') !== null || /mode\s*=\s*display/i.test(source.getAttribute("type") ?? "") ||
      /[\r\n]/.test(tex);
    const key = prefix + formulas.length + "END";
    formulas.push(display ? "\n\n$$\n" + tex + "\n$$\n\n" : "$" + tex + "$");
    node.replaceWith(document.createTextNode(key));
  }
  if (!formulas.length || root.querySelector("img,svg,canvas,video,audio,iframe,object,script,style,math,mjx-container,.katex")) return null;
  const markdown = htmlToMarkdown(sanitizeHTMLToDom(template.innerHTML));
  if (formulas.some((_, index) => markdown.split(prefix + index + "END").length !== 2)) return null;
  return markdown.replace(/LATEXBRIDGEPLACEHOLDER(\d+)END/g, (_, index) => formulas[Number(index)]).trim();
}
