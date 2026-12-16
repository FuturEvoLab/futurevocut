// A first, page-level Chinese translation of the HyperFrames editor.
//
// HyperFrames Studio has no translation system yet, so this swaps known English
// UI strings for Chinese as they appear on the page. It only touches exact,
// whole strings from the list below, and never anything inside the code editor,
// text fields or the video preview, so the user's own content is left alone.
// The proper fix is translation support upstream in HyperFrames; this is the
// stopgap until then.

export type Lang = "zh" | "en";

const ZH: Record<string, string> = {
  // Header and panels
  Capture: "截取",
  Inspector: "检查器",
  Window: "窗口",
  Export: "导出",
  Compositions: "合成",
  Assets: "素材",
  Code: "代码",
  Catalog: "模板库",
  Preview: "预览",
  Design: "设计",
  Layers: "图层",
  Renders: "导出记录",
  Variables: "变量",
  Blur: "模糊",
  Timeline: "时间轴",
  Root: "主合成",
  Lint: "检查",
  Fit: "适应",
  Share: "分享",

  // Empty states and hints
  "Only one composition so far: starter scenes are the fastest way to add more":
    "目前只有一个合成：用入门场景是添加更多内容最快的方式",
  "Browse starter scenes": "浏览入门场景",
  "lint findings, including errors": "条检查结果（含错误）",
  "Nothing selected": "未选中任何内容",
  "Click any element on the canvas to edit it, or drag to select several.":
    "点击画布上的任意元素即可编辑，拖动可多选。",
  "Describe a change to the agent": "用一句话告诉 AI 要改什么",
  "Draw on any frame": "在任意帧上画标注",
  "Comment on any frame": "在任意帧上加评论",
  "Browse the motion library": "浏览动效库",
  "Remix a reference video": "仿照参考视频重做",
  "Drop media here or describe your video to start": "把素材拖到这里，或描述你想做的视频",
  "Drop media here": "把素材拖到这里",

  // Export dialog
  "Rendering…": "正在导出…",
  Format: "格式",
  Resolution: "分辨率",
  Auto: "自动",
  "Frame rate": "帧率",
  Quality: "画质",
  Standard: "标准",
  High: "高",
  Draft: "草稿",
  "Use GPU encoding": "使用 GPU 编码",
  "Compiling composition": "正在编译合成",
  Cancel: "取消",
  Done: "完成",
  "Open folder": "打开文件夹",
  Download: "下载",
  Retry: "重试",
  Delete: "删除",
  Close: "关闭",
  Save: "保存",
  Undo: "撤销",
  Redo: "重做",
  Play: "播放",
  Pause: "暂停",

  // Tooltips
  "Root composition: opens automatically on load": "主合成：打开工程时自动载入",
  "Ruler off": "标尺：关",
  "Ruler on": "标尺：开",
  "Safe margins off": "安全边距：关",
  "Safe margins on": "安全边距：开",
  "Snap enabled (S)": "吸附：开（S）",
  "Snap disabled (S)": "吸附：关（S）",
  "Grid hidden (G). Right-click for spacing options": "网格：隐藏（G），右键设置间距",
  "Grid shown (G). Right-click for spacing options": "网格：显示（G），右键设置间距",
  "Grid options": "网格选项",
};

/** Patterns for strings that carry a number or a name. */
const ZH_PATTERNS: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^Renders \((\d+)\)$/, (m) => `导出记录（${m[1]}）`],
  [/^Preview volume: (\d+%)$/, (m) => `预览音量：${m[1]}`],
  [/^Add (.+) to timeline at playhead$/, (m) => `在播放头位置把 ${m[1]} 加到时间轴`],
];

/** Text the translator must never touch: code, text the user types, the video itself. */
const SKIP_SELECTOR =
  ".cm-editor, [contenteditable], input, textarea, select, iframe, hyperframes-player, .fec-bar, [data-fec-no-translate]";

function translate(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const direct = ZH[trimmed];
  let out: string | null = direct ?? null;
  if (out === null) {
    for (const [re, fn] of ZH_PATTERNS) {
      const m = trimmed.match(re);
      if (m) {
        out = fn(m);
        break;
      }
    }
  }
  if (out === null) return null;
  // Keep the original spacing around the string.
  return text.replace(trimmed, out);
}

const ATTRS = ["title", "placeholder", "aria-label"] as const;
// Remember originals so switching back to English restores them exactly.
const originalText = new WeakMap<Text, string>();
const originalAttr = new WeakMap<Element, Map<string, string>>();

function skip(el: Element | null): boolean {
  return !el || !!el.closest(SKIP_SELECTOR);
}

function translateTextNode(node: Text) {
  if (skip(node.parentElement)) return;
  const current = node.nodeValue ?? "";
  const next = translate(current);
  if (next !== null && next !== current) {
    originalText.set(node, current);
    node.nodeValue = next;
  }
}

function translateAttrs(el: Element) {
  if (skip(el)) return;
  for (const attr of ATTRS) {
    const current = el.getAttribute(attr);
    if (current === null) continue;
    const next = translate(current);
    if (next !== null && next !== current) {
      let saved = originalAttr.get(el);
      if (!saved) originalAttr.set(el, (saved = new Map()));
      saved.set(attr, current);
      el.setAttribute(attr, next);
    }
  }
}

function translateTree(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return translateTextNode(root as Text);
  if (!(root instanceof Element)) return;
  translateAttrs(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n: Node | null;
  while ((n = walker.nextNode())) {
    if (n.nodeType === Node.TEXT_NODE) translateTextNode(n as Text);
    else translateAttrs(n as Element);
  }
}

let observer: MutationObserver | null = null;

export function startTranslation(root: HTMLElement) {
  stopTranslation(root);
  translateTree(root);
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") translateTextNode(r.target as Text);
      else if (r.type === "attributes") translateAttrs(r.target as Element);
      else r.addedNodes.forEach(translateTree);
    }
  });
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRS],
  });
}

export function stopTranslation(root: HTMLElement) {
  observer?.disconnect();
  observer = null;
  // Put the English back.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n: Node | null;
  while ((n = walker.nextNode())) {
    if (n.nodeType === Node.TEXT_NODE) {
      const orig = originalText.get(n as Text);
      if (orig !== undefined && (n as Text).nodeValue === translate(orig)) (n as Text).nodeValue = orig;
    } else {
      const saved = originalAttr.get(n as Element);
      saved?.forEach((value, attr) => (n as Element).setAttribute(attr, value));
    }
  }
}

const LANG_KEY = "fec-lang";

export function savedLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === "en" ? "en" : "zh";
  } catch {
    return "zh";
  }
}

export function saveLang(lang: Lang) {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {}
}
