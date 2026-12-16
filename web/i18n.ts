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

  // Panels, menus and the inspector
  "+ drag/click to edit range": "+ 拖动或点击可编辑范围",
  "0 effects": "0 个效果",
  "A render is already in progress": "已有一个导出任务在进行",
  "About video formats": "关于视频格式",
  "Add beat at playhead": "在播放头处加节拍点",
  "Add keyframe at playhead": "在播放头处加关键帧",
  "All": "全部",
  "Ask agent about this element": "就这个元素问 AI",
  "Audio FX": "音频效果",
  "Audio Gain…": "音量增益…",
  "Auto-record manual edits as keyframes": "自动把手动修改记录为关键帧",
  "Backdrop": "背景",
  "Blend": "混合",
  "Blur opened": "模糊面板已打开",
  "Capture current frame": "截取当前帧",
  "Clear selection": "取消选择",
  "Clip actions": "片段操作",
  "Clipboard": "剪贴板",
  "Close group": "关闭分组",
  "Collapse": "收起",
  "Color": "颜色",
  "Composition canvas": "合成画布",
  "Composition preview": "合成预览",
  "Copy": "复制",
  "Copy element info for any AI agent": "复制元素信息给 AI",
  "Copy element info to clipboard": "复制元素信息到剪贴板",
  "Crop": "裁剪",
  "Crop bottom": "裁剪底部",
  "Crop left": "裁剪左侧",
  "Crop right": "裁剪右侧",
  "Crop top": "裁剪顶部",
  "Detach audio": "分离音频",
  "Duplicate": "复制一份",
  "Effects": "效果",
  "Enable loop playback": "循环播放",
  "Enter fullscreen": "全屏",
  "Extracting video frames": "正在提取视频帧",
  "Fill": "填充",
  "Fit timeline to width": "时间轴适应宽度",
  "Freeze frame (move playhead inside clip)": "定格（先把播放头移到片段内）",
  "Grade": "调色",
  "Gradient": "渐变",
  "Hide element": "隐藏元素",
  "Hide thumbnails: labels only": "隐藏缩略图，只显示名称",
  "Image": "图片",
  "Layer blur": "图层模糊",
  "Layout": "布局",
  "Linked Selection": "联动选择",
  "Look": "风格",
  "Mask": "蒙版",
  "Mask inset": "蒙版内缩",
  "Maximize panel": "最大化面板",
  "Media": "媒体",
  "Motion": "动效",
  "Mute audio": "静音",
  "Next frame": "下一帧",
  "No effects": "没有效果",
  "Opacity": "不透明度",
  "Overflow": "溢出",
  "Overlays": "叠加",
  "Panel menu": "面板菜单",
  "Paste": "粘贴",
  "Picture": "画面",
  "Playback speed": "播放速度",
  "Preview volume": "预览音量",
  "Previous frame": "上一帧",
  "Record gesture (R)": "录制手势（R）",
  "Remove and fall back to default": "移除并恢复默认",
  "Resize columns": "调整列宽",
  "Resize rows": "调整行高",
  "Rotate": "旋转",
  "Rotate selection": "旋转所选",
  "Scroll or use Arrow keys to adjust": "滚动或用方向键调整",
  "Seek preview": "拖动预览进度",
  "Select a clip to zoom the timeline": "选中片段后可缩放时间轴",
  "Shadow": "阴影",
  "Shortcuts and tools": "快捷键和工具",
  "Solid": "纯色",
  "Sound": "声音",
  "Split (move playhead inside clip)": "分割（先把播放头移到片段内）",
  "Split at playhead": "在播放头处分割",
  "Stroke color": "描边颜色",
  "Stroke style": "描边样式",
  "Stroke width": "描边宽度",
  "Style": "样式",
  "Text color": "文字颜色",
  "Time": "时间",
  "Timeline tool: Select": "时间轴工具：选择",
  "Timeline track view": "时间轴轨道视图",
  "Timeline tracks": "时间轴轨道",
  "Timeline zoom": "时间轴缩放",
  "Timeline zoom level": "时间轴缩放级别",
  "Toggle grid": "显示 / 隐藏网格",
  "Toggle ripple edit": "开关波纹编辑",
  "Toggle ruler": "显示 / 隐藏标尺",
  "Toggle safe margins": "显示 / 隐藏安全边距",
  "Toggle snap": "开关吸附",
  "Toggle timeline snapping": "开关时间轴吸附",
  "Unlink corners": "四角分别设置",
  "Voice": "人声",
  "Zoom in": "放大",
  "Zoom out": "缩小",
  "Zoom to selected clips": "缩放到所选片段",
  "add layer": "添加图层",
};

/** Patterns for strings that carry a number or a name. */
const ZH_PATTERNS: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^Renders \((\d+)\)$/, (m) => `导出记录（${m[1]}）`],
  [/^Preview volume: (\d+%)$/, (m) => `预览音量：${m[1]}`],
  [/^Add (.+) to timeline at playhead$/, (m) => `在播放头位置把 ${m[1]} 加到时间轴`],
  // Only panel names we know, so a clip someone named "Close up" stays as it is.
  [/^Close (Assets|Blur|Catalog|Code|Compositions|Design|Layers|Preview|Renders|Timeline|Variables)( \(\d+\))?$/, (m) => `关闭${ZH[m[1]]}${m[2] ?? ""}`],
  [/^Render progress: (\d+%)$/, (m) => `导出进度：${m[1]}`],
  [/^Hide track (\d+)$/, (m) => `隐藏第 ${m[1]} 轨`],
  [/^Show track (\d+)$/, (m) => `显示第 ${m[1]} 轨`],
  [/^Fade in, (.+)$/, (m) => `淡入：${m[1]}`],
  [/^Fade out, (.+)$/, (m) => `淡出：${m[1]}`],
  [/^Open composition (.+)$/, (m) => `打开合成 ${m[1]}`],
  [/^Render ([\w.-]+)$/, (m) => `导出 ${m[1]}`],
  [/^(\d+) effects?$/, (m) => `${m[1]} 个效果`],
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
