// FuturEvoCut's project edits: canvas size, media, text, clips, Chinese captions.
//
// Every edit goes through HyperFrames' own file API (read with a version, write back
// with If-Match), so an edit never overwrites a change the person made in the editor
// in the meantime, and the editor sees the new file and refreshes. The quick bar and
// the MCP server both use these functions.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve, relative, sep } from "node:path";
import { promisify } from "node:util";
import { parseSourceDocument, serializeSourceDocument } from "@hyperframes/studio-server";
import { Converter } from "opencc-js/t2cn";

import { detectSpeech, transcribe } from "./asr.mjs";

const execFileAsync = promisify(execFile);

// ── Presets ──────────────────────────────────────────────────────────────────
export const CANVAS_PRESETS = {
  vertical: { label: "竖屏 9:16（抖音 / 视频号 / 快手 / Shorts / Reels）", width: 1080, height: 1920, resolution: "portrait" },
  xiaohongshu: { label: "小红书 3:4", width: 1080, height: 1440, resolution: "portrait" },
  square: { label: "方形 1:1", width: 1080, height: 1080, resolution: "square" },
  horizontal: { label: "横屏 16:9（B 站 / YouTube / 西瓜）", width: 1920, height: 1080, resolution: "landscape" },
};

/** Chinese faces already on the computer: no download, same look in preview and render. */
const FONT_FACE_ID = "fec-fonts";
const FONT_FAMILY = "FEC Sans SC";
// One face per weight: local() picks a single font file, so bold needs its own names.
const FONT_FACES = [
  ["400 500", ["PingFangSC-Regular", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "WenQuanYi Micro Hei"]],
  ["600 900", ["PingFangSC-Semibold", "Microsoft YaHei Bold", "Noto Sans CJK SC Bold", "Noto Sans SC Bold", "Source Han Sans SC Bold", "WenQuanYi Micro Hei"]],
];
const FONT_FACE_CSS = `
      /* FuturEvoCut: Chinese text uses a font already on this computer (no download). */
${FONT_FACES.map(
  ([weight, names]) => `      @font-face {
        font-family: "${FONT_FAMILY}";
        font-weight: ${weight};
        src: ${names.map((n) => `local("${n}")`).join(", ")};
      }`,
).join("\n")}
`;

// ── HyperFrames file API ─────────────────────────────────────────────────────
export function createProjectApi({ upstreamPort, projectId, projectDir }) {
  const base = `http://127.0.0.1:${upstreamPort}/api/projects/${encodeURIComponent(projectId)}`;
  const headers = { host: `127.0.0.1:${upstreamPort}`, origin: `http://127.0.0.1:${upstreamPort}` };

  async function readText(path) {
    const res = await fetch(`${base}/files/${path}`, { headers });
    if (!res.ok) throw new Error(`读取 ${path} 失败（${res.status}）`);
    const body = await res.json();
    return { content: body.content, version: body.version };
  }

  async function writeText(path, content, version) {
    const res = await fetch(`${base}/files/${path}`, {
      method: "PUT",
      headers: {
        ...headers,
        "Content-Type": "text/plain; charset=utf-8",
        ...(version ? { "If-Match": version } : { "If-None-Match": "*" }),
      },
      body: content,
    });
    if (res.status === 409 || res.status === 412) throw new Error("文件刚被别处改过，请再试一次");
    if (!res.ok) throw new Error(`写入 ${path} 失败（${res.status}）：${await res.text()}`);
  }

  /** Read index.html, let `change` edit its document, write it back. Retries once on a conflict. */
  async function editIndex(change) {
    for (let attempt = 0; ; attempt++) {
      const { content, version } = await readText("index.html");
      const parsed = parseSourceDocument(content);
      const result = await change(parsed.document);
      syncDerived(parsed.document);
      try {
        await writeText("index.html", serializeSourceDocument(parsed), version);
        return result;
      } catch (err) {
        if (attempt === 0 && /刚被别处改过/.test(String(err.message))) continue;
        throw err;
      }
    }
  }

  /** A path inside the project, or an error. */
  function inside(path) {
    const abs = resolve(projectDir, path);
    if (abs !== projectDir && !abs.startsWith(projectDir + sep)) throw new Error("路径不在工程文件夹里");
    return abs;
  }

  /**
   * Run `work` as one entry in the editor's history, credited to `who`
   * ({ kind: "agent", name } for an AI agent, null for the person), so it can be undone there.
   */
  async function asHistoryEntry(who, label, work) {
    let windowId = null;
    try {
      const res = await fetch(`${base}/history/window`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ ...(who ? { who } : {}), label }),
      });
      if (res.ok) windowId = (await res.json()).windowId ?? null;
    } catch {}
    try {
      return await work();
    } finally {
      if (windowId) {
        await fetch(`${base}/history/window/${windowId}/close`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: "{}",
        }).catch(() => {});
      }
    }
  }

  async function getJson(path, init = {}) {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { ...headers, ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `请求失败（${res.status}）`);
    return body;
  }

  /** One frame of the video as JPEG bytes. */
  async function frame(t, { width, height }) {
    const url = `${base}/thumbnail/index.html?t=${encodeURIComponent(t)}&format=jpeg&w=${width}&h=${height}&output=source`;
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`截取画面失败（${res.status}）`);
    return Buffer.from(await res.arrayBuffer());
  }

  /** Start an export; resolves when it finishes. */
  async function render({ quality = "standard", format = "mp4" } = {}, onProgress = () => {}) {
    const { jobId } = await getJson("/render", { method: "POST", body: JSON.stringify({ quality, format }) });
    const progressUrl = `http://127.0.0.1:${upstreamPort}/api/render/${encodeURIComponent(jobId)}/progress`;
    for (;;) {
      const res = await fetch(progressUrl, { headers, signal: AbortSignal.timeout(60_000) }).catch(() => null);
      const text = res ? await res.text().catch(() => "") : "";
      const last = text.trim().split("\n").filter((l) => l.startsWith("data:")).pop();
      const state = last ? JSON.parse(last.slice(5)) : null;
      if (state) onProgress(state);
      if (state && state.status !== "rendering") {
        if (state.status !== "complete") throw new Error(state.error ?? `导出${state.status === "cancelled" ? "已取消" : "失败"}`);
        const { renders } = await getJson("/renders");
        const done = renders.find((r) => r.id === jobId);
        return { jobId, file: done ? join(projectDir, "renders", done.filename) : null, size: done?.size ?? null };
      }
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  return {
    readText,
    writeText,
    editIndex,
    inside,
    projectDir,
    projectId,
    asHistoryEntry,
    frame,
    render,
    selection: () => getJson("/selection"),
    history: () => getJson("/history"),
    undo: (entryId, who) => getJson("/history/undo", { method: "POST", body: JSON.stringify({ entryId, ...(who ? { who } : {}) }) }),
  };
}

// ── Document helpers ─────────────────────────────────────────────────────────
function rootOf(doc) {
  const root = doc.querySelector("[data-composition-id]");
  if (!root) throw new Error("找不到主合成（index.html 里没有 data-composition-id）");
  return root;
}

function num(v, fallback = 0) {
  const n = Number.parseFloat(v ?? "");
  return Number.isFinite(n) ? n : fallback;
}

function timedClips(root) {
  return [...root.children].filter((el) => el.hasAttribute("data-start"));
}

/** First Studio lane whose clips leave [start, end) free. */
function freeTrack(root, start, end) {
  const busy = new Map();
  for (const el of timedClips(root)) {
    const t = Number.parseInt(el.getAttribute("data-track-index") ?? "0", 10) || 0;
    const s = num(el.getAttribute("data-start"));
    const d = num(el.getAttribute("data-duration"), Number.POSITIVE_INFINITY);
    if (s < end && start < s + d) busy.set(t, true);
  }
  let track = 0;
  while (busy.has(track)) track++;
  return track;
}

function uniqueId(doc, prefix) {
  for (let i = 1; ; i++) {
    const id = `${prefix}-${i}`;
    if (!doc.getElementById(id)) return id;
  }
}

/** Like CapCut, the video is as long as what is on the timeline. */
function ensureRootCovers(root, end) {
  let last = end;
  for (const el of timedClips(root)) {
    const d = num(el.getAttribute("data-duration"), 0);
    if (d > 0) last = Math.max(last, num(el.getAttribute("data-start")) + d);
  }
  if (last > 0) root.setAttribute("data-duration", String(Math.ceil(last * 100) / 100));
}

/**
 * A new FuturEvoCut project starts empty, like CapCut: take out the starter
 * template's placeholder title. Runs on index.html text before the editor opens.
 */
export function emptyStarterProject(html) {
  const parsed = parseSourceDocument(html);
  const doc = parsed.document;
  const title = doc.getElementById("title");
  if (!title || title.textContent.trim() !== "Title") return null;
  title.remove();
  const root = rootOf(doc);
  root.setAttribute("data-duration", "1");
  return serializeSourceDocument(parsed);
}

function ensureChineseFont(doc) {
  let style = doc.getElementById(FONT_FACE_ID);
  if (!style) {
    style = doc.createElement("style");
    style.setAttribute("id", FONT_FACE_ID);
    (doc.head ?? doc.documentElement).appendChild(style);
  }
  // Rewritten every time, so projects pick up newer font lists.
  style.textContent = FONT_FACE_CSS;
}

function canvasSize(root) {
  return { width: num(root.getAttribute("data-width"), 1080), height: num(root.getAttribute("data-height"), 1920) };
}

/** Canvas size and length of the project, for the readout in the top bar. */
export async function projectSummary(api) {
  const { content } = await api.readText("index.html");
  const root = rootOf(parseSourceDocument(content).document);
  return {
    ...canvasSize(root),
    duration: num(root.getAttribute("data-duration")),
    clipCount: timedClips(root).filter((el) => el.getAttribute("id")).length,
  };
}

// ── Media facts ──────────────────────────────────────────────────────────────
export async function probeMedia(absPath) {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", absPath],
      { timeout: 30_000 },
    );
    const info = JSON.parse(stdout);
    const types = new Set((info.streams ?? []).map((s) => s.codec_type));
    return { duration: num(info.format?.duration, 0) || null, hasVideo: types.has("video"), hasAudio: types.has("audio") };
  } catch {
    return { duration: null, hasVideo: false, hasAudio: false };
  }
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;

// ── Edits ────────────────────────────────────────────────────────────────────
export async function setCanvas(api, presetKey) {
  const preset = CANVAS_PRESETS[presetKey];
  if (!preset) throw new Error(`没有这个画布预设：${presetKey}`);
  const result = await api.editIndex((doc) => {
    const root = rootOf(doc);
    const before = canvasSize(root);
    const { width, height } = preset;
    root.setAttribute("data-width", String(width));
    root.setAttribute("data-height", String(height));
    doc.documentElement.setAttribute("data-resolution", preset.resolution);
    const viewport = doc.querySelector('meta[name="viewport"]');
    if (viewport) viewport.setAttribute("content", `width=${width}, height=${height}`);
    // Page size in the template's CSS, and full-frame media that matched the old canvas.
    for (const style of doc.querySelectorAll("style")) {
      style.textContent = style.textContent
        .replace(new RegExp(`width:\\s*${before.width}px`, "g"), `width: ${width}px`)
        .replace(new RegExp(`height:\\s*${before.height}px`, "g"), `height: ${height}px`);
    }
    for (const el of timedClips(root)) {
      const s = el.getAttribute("style");
      if (!s) continue;
      el.setAttribute(
        "style",
        s
          .replace(new RegExp(`width:\\s*${before.width}px`), `width: ${width}px`)
          .replace(new RegExp(`height:\\s*${before.height}px`), `height: ${height}px`),
      );
    }
    const captions = doc.getElementById("captions");
    if (captions) {
      captions.setAttribute("data-width", String(width));
      captions.setAttribute("data-height", String(height));
    }
    return { width, height, label: preset.label };
  });
  // Captions are laid out for the canvas: draw them again at the new size.
  const hasCaptions = await api.readText(CAPTIONS_FILE).then((f) => Boolean(f.content), () => false);
  if (hasCaptions) await setCaptionLook(api, {});
  return result;
}

/** Put a file already in the project (e.g. assets/clip.mp4) on the timeline at `start`. */
export async function addMedia(api, { path, start = 0, pip = false }) {
  const abs = api.inside(path);
  const rel = relative(api.projectDir, abs).split(sep).join("/");
  const facts = await probeMedia(abs);
  const kind = IMAGE_EXT.test(path) ? "image" : AUDIO_EXT.test(path) || (facts.hasAudio && !facts.hasVideo) ? "audio" : "video";
  const duration = kind === "image" ? 3 : facts.duration ?? 5;
  start = Math.max(0, Math.round(start * 100) / 100);

  return api.editIndex((doc) => {
    const root = rootOf(doc);
    const { width, height } = canvasSize(root);
    const track = freeTrack(root, start, start + duration);
    const z = timedClips(root).length + 1;
    let el;
    if (kind === "audio") {
      el = doc.createElement("audio");
      el.setAttribute("id", uniqueId(doc, "audio"));
      el.setAttribute("data-volume", "1");
    } else {
      el = doc.createElement(kind === "image" ? "img" : "video");
      el.setAttribute("id", uniqueId(doc, kind === "image" ? "image" : "video"));
      if (kind === "video") {
        el.setAttribute("playsinline", "");
        if (facts.hasAudio) el.setAttribute("data-has-audio", "true");
        else el.setAttribute("muted", "");
      } else {
        el.setAttribute("alt", "");
      }
      el.setAttribute(
        "style",
        `position: absolute; left: 0; top: 0; width: ${width}px; height: ${height}px; object-fit: contain; z-index: ${z}`,
      );
    }
    el.setAttribute("class", "clip");
    el.setAttribute("src", rel);
    el.setAttribute("data-start", String(start));
    el.setAttribute("data-duration", String(Math.round(duration * 100) / 100));
    el.setAttribute("data-track-index", String(track));
    root.appendChild(el);
    ensureRootCovers(root, start + duration);
    if (pip && kind !== "audio") {
      // Picture in picture: small, top right, above the main track.
      el.setAttribute("data-fec-pip", "");
      writeTf(el, { ...TF_DEFAULT, scale: 0.42, x: round2(width * 0.24), y: round2(-height * 0.26) }, []);
    }
    return { id: el.getAttribute("id"), kind, start, duration, track, pip: Boolean(pip && kind !== "audio") };
  });
}

/** A line of text on the video at `start`, for `duration` seconds. */
/** Text looks for titles and labels. Each is plain CSS, so it can be changed afterwards. */
export const TEXT_STYLES = {
  title: { label: "大标题", css: ["top: 40%", "color: #ffffff", "font-size: 96px", "font-weight: 900", "text-shadow: 0 4px 18px rgba(0, 0, 0, 0.55)"] },
  variety: {
    label: "综艺描边",
    css: ["top: 30%", "color: #ffe14d", "font-size: 108px", "font-weight: 900", "-webkit-text-stroke: 16px #1a1200", "paint-order: stroke fill", "text-shadow: 0 8px 0 rgba(0, 0, 0, 0.35)"],
  },
  banner: {
    label: "标题条",
    css: ["top: 12%", "left: 50%", "right: auto", "transform: translateX(-50%)", "width: max-content", "max-width: 86%", "padding: 18px 40px", "border-radius: 18px",
      "background: #ff3d5a", "color: #ffffff", "font-size: 64px", "font-weight: 900", "box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35)"],
  },
  label: {
    label: "角标",
    css: ["top: 6%", "left: 6%", "right: auto", "width: max-content", "padding: 10px 26px", "border-radius: 999px", "background: rgba(0, 0, 0, 0.55)",
      "color: #ffffff", "font-size: 40px", "font-weight: 700", "text-align: left", "border: 2px solid rgba(255, 255, 255, 0.35)"],
  },
  subtitle: { label: "副标题", css: ["top: 52%", "color: rgba(255, 255, 255, 0.88)", "font-size: 54px", "font-weight: 500", "letter-spacing: 4px", "text-shadow: 0 2px 12px rgba(0, 0, 0, 0.6)"] },
};

export async function addText(api, { text = "双击编辑文字", start = 0, duration = 3, look = "title" }) {
  if (!TEXT_STYLES[look]) throw new Error(`文字样式只能是：${Object.keys(TEXT_STYLES).join(" / ")}`);
  start = Math.max(0, Math.round(start * 100) / 100);
  return api.editIndex((doc) => {
    ensureChineseFont(doc);
    const root = rootOf(doc);
    const track = freeTrack(root, start, start + duration);
    const z = timedClips(root).length + 1;
    const el = doc.createElement("div");
    el.setAttribute("id", uniqueId(doc, "text"));
    el.setAttribute("class", "clip");
    el.setAttribute("data-start", String(start));
    el.setAttribute("data-duration", String(duration));
    el.setAttribute("data-track-index", String(track));
    el.setAttribute(
      "style",
      [
        ...mergeCss(
          [
            "position: absolute",
            "left: 0",
            "right: 0",
            "text-align: center",
            `font-family: "${FONT_FAMILY}", sans-serif`,
            "line-height: 1.2",
            "padding: 0 6%",
          ],
          TEXT_STYLES[look].css,
        ),
        `z-index: ${z}`,
      ].join("; "),
    );
    el.textContent = text;
    root.appendChild(el);
    ensureRootCovers(root, start + duration);
    return { id: el.getAttribute("id"), start, duration, track, look };
  });
}

/** Base declarations overridden by a look's declarations of the same property. */
function mergeCss(base, over) {
  const map = new Map();
  for (const d of [...base, ...over]) map.set(d.slice(0, d.indexOf(":")).trim(), d);
  return [...map.values()];
}

// ── Clips ────────────────────────────────────────────────────────────────────
function round2(n) {
  return Math.round(n * 100) / 100;
}

function kindOf(el) {
  if (el.hasAttribute("data-fec-fx")) return "effect";
  if (el.hasAttribute("data-fec-bg-of")) return "background";
  const tag = el.tagName.toLowerCase();
  if (tag === "video" || tag === "audio") return tag;
  if (tag === "img") return "image";
  if (el.getAttribute("data-track-kind") === "captions") return "captions";
  if (el.hasAttribute("data-composition-src")) return "composition";
  return el.textContent.trim() ? "text" : "element";
}

function describeClip(el) {
  const kind = kindOf(el);
  const start = num(el.getAttribute("data-start"));
  const duration = num(el.getAttribute("data-duration"), 0) || null;
  const clip = {
    id: el.getAttribute("id"),
    kind,
    track: Number.parseInt(el.getAttribute("data-track-index") ?? "0", 10) || 0,
    start,
    duration,
    end: duration === null ? null : round2(start + duration),
  };
  if (el.getAttribute("src")) clip.src = el.getAttribute("src");
  if (kind === "video" || kind === "audio") {
    clip.mediaStart = num(el.getAttribute("data-media-start"));
    clip.volume = num(el.getAttribute("data-volume"), 1);
    clip.muted = el.hasAttribute("muted") || (kind === "video" && el.getAttribute("data-has-audio") !== "true");
    const rate = num(el.getAttribute("data-playback-rate"), 1);
    if (rate !== 1) clip.speed = rate;
  }
  if (kind === "text") clip.text = el.textContent.trim().slice(0, 300);
  if (el.hasAttribute("data-fec-bgm")) clip.music = true;
  if (kind === "effect") {
    clip.effect = el.getAttribute("data-fec-fx");
    clip.amount = num(el.getAttribute("data-fec-amount"), 1);
  }
  if (el.getAttribute("data-fec-look")) clip.filter = readLook(el);
  if (el.getAttribute("data-fec-anim")) clip.animation = el.getAttribute("data-fec-anim");
  if (el.getAttribute("data-fec-tf")) clip.transform = readTf(el);
  if (el.getAttribute("data-fec-kf")) clip.keyframes = readKf(el);
  for (const [a, k] of [["data-fec-cin", "animationIn"], ["data-fec-cout", "animationOut"], ["data-fec-ccombo", "animationCombo"], ["data-fec-bg", "background"]]) {
    if (el.getAttribute(a)) clip[k] = el.getAttribute(a);
  }
  if (el.hasAttribute("data-fec-rev")) clip.reversed = true;
  if (el.hasAttribute("data-fec-pip")) clip.pip = true;
  if (el.getAttribute("data-fec-x")) clip.transition = `${el.getAttribute("data-fec-x")} from ${el.getAttribute("data-fec-from")}`;
  for (const side of ["in", "out"]) {
    const t = el.getAttribute(`data-fec-${side}`);
    if (t) clip[side === "in" ? "transitionIn" : "transitionOut"] = t;
  }
  if (kind === "composition" || kind === "captions") clip.source = el.getAttribute("data-composition-src");
  const style = el.getAttribute("style");
  if (style && (kind === "text" || kind === "image" || kind === "video")) clip.style = style;
  return clip;
}

/** Everything an editor needs to know: canvas, length and every clip, in time order. */
export async function getProject(api) {
  const { content } = await api.readText("index.html");
  const root = rootOf(parseSourceDocument(content).document);
  const clips = timedClips(root)
    .filter((el) => el.getAttribute("id") && !el.hasAttribute("data-fec-bg-of"))
    .map(describeClip)
    .sort((a, b) => a.start - b.start || a.track - b.track);
  return { ...canvasSize(root), duration: num(root.getAttribute("data-duration")), clips };
}

function clipById(doc, id) {
  const root = rootOf(doc);
  const el = doc.getElementById(String(id ?? ""));
  if (!el || el.parentElement !== root || !el.hasAttribute("data-start")) {
    throw new Error(`时间轴上没有 id 为「${id}」的片段，先用 get_project 查看片段 id`);
  }
  return { root, el };
}

/** Merge CSS declarations into an inline style; a null or empty value removes one. */
function patchStyle(styleText, patch) {
  const decls = new Map();
  for (const part of String(styleText ?? "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) decls.set(part.slice(0, i).trim().toLowerCase(), part.slice(i + 1).trim());
  }
  for (const [key, value] of Object.entries(patch)) {
    const name = key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).trim().toLowerCase();
    if (!/^-?[a-z][a-z0-9-]*$/.test(name)) throw new Error(`样式名不对：${key}`);
    const v = value === null || value === undefined ? "" : String(value).trim();
    if (/[;{}<>]/.test(v)) throw new Error(`样式值不能包含 ; { } < >：${key}`);
    if (v) decls.set(name, v);
    else decls.delete(name);
  }
  return [...decls].map(([k, v]) => `${k}: ${v}`).join("; ");
}

/**
 * Change a clip: move it (start, track), trim it (duration, mediaStart), its text,
 * volume, mute, speed, or CSS style.
 */
export async function updateClip(api, id, changes = {}) {
  return api.editIndex((doc) => {
    const { root, el } = clipById(doc, id);
    const kind = kindOf(el);
    const set = (name, value) => el.setAttribute(name, String(value));
    // Retiming a shot takes the overlap transitions at its cuts off first: they were
    // fitted to the old times. Put them back with add_transitions / set_cut_transition.
    if (["start", "duration", "mediaStart", "speed", "track"].some((k) => changes[k] !== undefined)) {
      for (const [a, b] of cutsOf(root)) if (a === el || b === el) clearCut(a, b);
    }
    if (changes.start !== undefined) set("data-start", round2(Math.max(0, Number(changes.start))));
    if (changes.duration !== undefined) {
      const d = Number(changes.duration);
      if (!(d > 0)) throw new Error("时长必须大于 0");
      set("data-duration", round2(d));
    }
    if (changes.track !== undefined) set("data-track-index", Math.max(0, Math.round(Number(changes.track))));
    if (changes.mediaStart !== undefined) {
      if (kind !== "video" && kind !== "audio") throw new Error("只有视频和音频能设置素材起点");
      set("data-media-start", round2(Math.max(0, Number(changes.mediaStart))));
    }
    if (changes.volume !== undefined) {
      if (kind !== "video" && kind !== "audio") throw new Error("只有视频和音频有音量");
      set("data-volume", Math.min(2, Math.max(0, Number(changes.volume))));
    }
    if (changes.muted !== undefined) {
      if (kind !== "video" && kind !== "audio") throw new Error("只有视频和音频能静音");
      if (changes.muted) el.setAttribute("muted", "");
      else el.removeAttribute("muted");
    }
    if (changes.speed !== undefined) {
      if (kind !== "video" && kind !== "audio") throw new Error("只有视频和音频能变速");
      const rate = Number(changes.speed);
      if (!(rate >= 0.25 && rate <= 4)) throw new Error("速度要在 0.25 到 4 之间");
      if (rate === 1) el.removeAttribute("data-playback-rate");
      else set("data-playback-rate", rate);
    }
    if (changes.text !== undefined) {
      if (kind !== "text") throw new Error("只有文字片段能改文字");
      el.textContent = String(changes.text);
    }
    if (changes.style !== undefined) {
      if (typeof changes.style !== "object" || changes.style === null) throw new Error("style 要是一个 CSS 属性对象");
      el.setAttribute("style", patchStyle(el.getAttribute("style"), changes.style));
    }
    ensureRootCovers(root, 0);
    return describeClip(el);
  });
}

export async function removeClip(api, id) {
  return api.editIndex((doc) => {
    const { root, el } = clipById(doc, id);
    const removed = describeClip(el);
    el.remove();
    ensureRootCovers(root, 0);
    return { removed };
  });
}

/** Cut a clip in two at timeline time `at`; the second half gets a new id. */
export async function splitClip(api, id, at) {
  return api.editIndex((doc) => {
    const { root, el } = clipById(doc, id);
    const kind = kindOf(el);
    if (kind === "captions" || kind === "composition") throw new Error("字幕和子合成不能分割");
    const start = num(el.getAttribute("data-start"));
    const duration = num(el.getAttribute("data-duration"), 0);
    const cut = round2(Number(at));
    if (!(cut > start + 0.04 && cut < start + duration - 0.04)) {
      throw new Error(`分割点要在片段内部（${start} 到 ${round2(start + duration)} 秒之间）`);
    }
    const second = el.cloneNode(true);
    const prefix = String(el.getAttribute("id")).replace(/-\d+$/, "") || kind;
    second.setAttribute("id", uniqueId(doc, prefix));
    el.setAttribute("data-duration", String(round2(cut - start)));
    second.setAttribute("data-start", String(cut));
    second.setAttribute("data-duration", String(round2(start + duration - cut)));
    if (kind === "video" || kind === "audio") {
      const rate = num(el.getAttribute("data-playback-rate"), 1);
      const mediaStart = num(el.getAttribute("data-media-start"));
      second.setAttribute("data-media-start", String(round2(mediaStart + (cut - start) * rate)));
    }
    // The way in stays with the first half, the way out goes with the second.
    const outAttrs = ["data-fec-out", "data-fade-out", "data-fec-ext", "data-fec-ext-fade"];
    const inAttrs = ["data-fec-in", "data-fade-in", "data-fec-pre", "data-fec-pre-fade", "data-fec-x", "data-fec-from", "data-fec-track"];
    for (const a of outAttrs) el.removeAttribute(a);
    for (const a of inAttrs) second.removeAttribute(a);
    el.removeAttribute("data-fec-cout");
    second.removeAttribute("data-fec-cin");
    if (el.hasAttribute("data-fec-kf")) shiftKeyframes(second, cut - start);
    for (const next of root.querySelectorAll(`[data-fec-from="${el.getAttribute("id")}"]`)) next.setAttribute("data-fec-from", second.getAttribute("id"));
    el.after(second);
    ensureRootCovers(root, 0);
    return { first: describeClip(el), second: describeClip(second) };
  });
}

/**
 * A file for the timeline: a path inside the project is used as it is; a file
 * elsewhere on this computer is copied into the project's assets folder first.
 */
export async function bringIntoProject(api, path) {
  const abs = isAbsolute(path) ? resolve(path) : resolve(api.projectDir, path);
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile()) throw new Error(`找不到文件：${path}`);
  if (abs.startsWith(api.projectDir + sep)) return relative(api.projectDir, abs).split(sep).join("/");
  await mkdir(join(api.projectDir, "assets"), { recursive: true });
  const ext = extname(abs);
  const stem = basename(abs, ext).replace(/[^\p{L}\p{N}._-]+/gu, "-") || "media";
  for (let i = 0; ; i++) {
    const name = `${stem}${i ? `-${i}` : ""}${ext}`;
    const target = join(api.projectDir, "assets", name);
    if (await stat(target).catch(() => null)) continue;
    await copyFile(abs, target);
    return `assets/${name}`;
  }
}

/** Clips that carry sound: the candidates for captions. */
export async function listSoundClips(api) {
  const { content } = await api.readText("index.html");
  const { document: doc } = parseSourceDocument(content);
  const root = rootOf(doc);
  return [...root.querySelectorAll("video[src], audio[src]")]
    .filter((el) => !el.hasAttribute("data-fec-bgm"))
    .filter((el) => el.tagName.toLowerCase() === "audio" || el.getAttribute("data-has-audio") === "true")
    .map((el) => ({
      id: el.getAttribute("id"),
      src: el.getAttribute("src"),
      kind: el.tagName.toLowerCase(),
      // Where the clip sits before a transition stretched it.
      start: round2(logical(el).start),
      mediaStart: round2(logical(el).mediaStart),
      duration: el.hasAttribute("data-duration") ? round2(logical(el).duration) || null : null,
      speed: num(el.getAttribute("data-playback-rate"), 1),
    }));
}

// ── Chinese captions ─────────────────────────────────────────────────────────
const toSimplified = Converter({ from: "tw", to: "cn" });
const PHRASE_BREAK = /([，。！？；、,.!?;：:…\s]+)/;
const MAX_CHARS = 12;

/**
 * Whisper returns Chinese as whole sentences, sometimes in Traditional characters.
 * Turn each segment into short simplified phrases and share its time out by length.
 */
export function phrasesFromTranscript(words) {
  const phrases = [];
  for (const w of words) {
    const text = toSimplified(String(w.text ?? "")).trim();
    const start = num(w.start);
    const end = Math.max(start + 0.2, num(w.end, start + 0.2));
    if (!text || /^[♪�\s[\]()（）]*$/.test(text)) continue;
    // Split at punctuation, then cut long runs to MAX_CHARS.
    const pieces = [];
    for (const part of text.split(PHRASE_BREAK)) {
      const clean = part.replace(/[，。！？；、,.!?;：:…]/g, "").trim();
      if (!clean) continue;
      for (let i = 0; i < clean.length; i += MAX_CHARS) pieces.push(clean.slice(i, i + MAX_CHARS));
    }
    const total = pieces.reduce((n, p) => n + p.length, 0) || 1;
    let t = start;
    for (const p of pieces) {
      const d = ((end - start) * p.length) / total;
      phrases.push({ text: p, start: Math.round(t * 100) / 100, end: Math.round((t + d) * 100) / 100 });
      t += d;
    }
  }
  return phrases;
}

// ── Caption looks ────────────────────────────────────────────────────────────
/** Caption looks, like CapCut's text presets. All use the Chinese font on this computer. */
export const CAPTION_STYLES = {
  classic: { label: "经典白字黑边", color: "#ffffff", stroke: "#000000", strokeRatio: 0.15 },
  yellow: { label: "综艺黄字", color: "#ffe14d", stroke: "#1a1200", strokeRatio: 0.17 },
  box: { label: "黑底白字条", color: "#ffffff", box: "rgba(0, 0, 0, 0.62)" },
  pop: { label: "跳动花字", color: "#ffffff", stroke: "#ff3d7f", strokeRatio: 0.16, glow: "#ff3d7f", pop: true },
  soft: { label: "清新小字", color: "#ffffff", shadow: true, weight: 600, sizeScale: 0.82 },
};
export const CAPTION_POSITIONS = { bottom: "底部", middle: "中间", top: "顶部" };
export const CAPTION_SIZES = { small: "小", medium: "中", large: "大" };
const DEFAULT_CAPTION_LOOK = { preset: "classic", position: "bottom", size: "medium" };

function captionLook(look = {}) {
  return {
    preset: CAPTION_STYLES[look.preset] ? look.preset : DEFAULT_CAPTION_LOOK.preset,
    position: CAPTION_POSITIONS[look.position] ? look.position : DEFAULT_CAPTION_LOOK.position,
    size: CAPTION_SIZES[look.size] ? look.size : DEFAULT_CAPTION_LOOK.size,
  };
}

function captionCss(look, width, height) {
  const style = CAPTION_STYLES[look.preset];
  const portrait = height > width;
  const base = (portrait ? 66 : 54) * { small: 0.8, medium: 1, large: 1.25 }[look.size] * (style.sizeScale ?? 1);
  const size = Math.round(base);
  const place = {
    bottom: `bottom: ${Math.round(height * (portrait ? 0.22 : 0.09))}px;`,
    middle: `top: 50%; transform: translateY(-50%);`,
    top: `top: ${Math.round(height * (portrait ? 0.14 : 0.08))}px;`,
  }[look.position];
  const text = [
    `color: ${style.color};`,
    `font-weight: ${style.weight ?? 800};`,
    `font-size: ${size}px;`,
    style.stroke ? `-webkit-text-stroke: ${Math.max(4, Math.round(size * style.strokeRatio))}px ${style.stroke}; paint-order: stroke fill;` : "",
    style.glow
      ? `text-shadow: 0 0 18px ${style.glow}aa, 0 4px 10px rgba(0, 0, 0, 0.5);`
      : style.shadow
        ? "text-shadow: 0 2px 12px rgba(0, 0, 0, 0.75), 0 1px 2px rgba(0, 0, 0, 0.6);"
        : "text-shadow: 0 3px 10px rgba(0, 0, 0, 0.45);",
  ].join(" ");
  const inner = style.box
    ? `.fec-cap span { display: inline-block; padding: ${Math.round(size * 0.18)}px ${Math.round(size * 0.4)}px; border-radius: ${Math.round(size * 0.18)}px; background: ${style.box}; }`
    : "";
  return { place, text, inner };
}

export function captionsHtml({ phrases, width, height, duration, look }) {
  const l = captionLook(look);
  const css = captionCss(l, width, height);
  const data = JSON.stringify(phrases);
  const pop = Boolean(CAPTION_STYLES[l.preset].pop);
  return `<template>
  <style>
    ${FONT_FACE_CSS.trim()}
    #captions-root { position: absolute; inset: 0; pointer-events: none; }
    .fec-cap {
      position: absolute; left: 0; right: 0; ${css.place}
      padding: 0 8%; text-align: center; opacity: 0; visibility: hidden;
      font-family: "${FONT_FAMILY}", sans-serif; line-height: 1.25;
      ${css.text}
    }
    .fec-cap span { display: inline-block; }
    ${css.inner}
  </style>
  <div id="captions-root" data-composition-id="captions" data-start="0" data-duration="${duration}"
       data-width="${width}" data-height="${height}"></div>
  <script>
    (function () {
      // FuturEvoCut Chinese captions: one phrase on screen at a time.
      var PHRASES = ${data};
      var LOOK = ${JSON.stringify(l)};
      var root = document.getElementById("captions-root");
      var tl = gsap.timeline({ paused: true });
      PHRASES.forEach(function (p, i) {
        var el = document.createElement("div");
        el.className = "fec-cap";
        el.id = "fec-cap-" + i;
        var span = document.createElement("span");
        span.textContent = p.text;
        el.appendChild(span);
        root.appendChild(el);
        var next = PHRASES[i + 1];
        var end = next ? Math.min(next.start, p.end + 0.25) : p.end + 0.25;
        tl.set(el, { opacity: 1, visibility: "visible" }, p.start);${
          pop ? `\n        tl.fromTo(span, { scale: 0.72 }, { scale: 1, duration: 0.16, ease: "back.out(2.6)" }, p.start);` : ""
        }
        tl.set(el, { opacity: 0, visibility: "hidden" }, Math.max(p.start + 0.05, end));
      });
      tl.to({}, { duration: ${duration} }, 0);
      window.__timelines = window.__timelines || {};
      window.__timelines["captions"] = tl;
    })();
  </script>
</template>
`;
}

/** The look stored in a captions file, so regenerating or editing captions keeps it. */
function lookOf(content) {
  const m = /var LOOK = (\{[^\n]*\});\n/.exec(content ?? "");
  try {
    return m ? captionLook(JSON.parse(m[1])) : captionLook();
  } catch {
    return captionLook();
  }
}

/**
 * Recognise Chinese speech on this computer and put the captions on their own
 * captions track. Without `clipId`, every clip with sound is captioned (a file cut
 * into several clips is recognised once). `onProgress` receives short status lines.
 */
export async function makeChineseCaptions(api, { clipId, engine = "whisper" }, onProgress = () => {}, commit = (writes) => writes()) {
  const all = await listSoundClips(api);
  const targets = clipId ? all.filter((c) => c.id === clipId) : all;
  if (clipId && targets.length === 0) throw new Error(`没有 id 为「${clipId}」的带声音片段`);
  if (targets.length === 0) throw new Error("时间轴上还没有带声音的视频或音频，先导入素材");

  const sources = [...new Set(targets.map((c) => c.src))];
  const phrases = [];
  for (const [i, src] of sources.entries()) {
    const note = sources.length > 1 ? `（${i + 1}/${sources.length}）` : "";
    const words = await transcribe(api.inside(src), { engine, language: "zh" }, (m) => onProgress(m + note));
    const inFile = phrasesFromTranscript(words);
    // Transcript times are in the media file's clock; move each clip's part onto the timeline.
    for (const clip of targets.filter((c) => c.src === src)) {
      const rate = clip.speed || 1;
      const from = clip.mediaStart;
      const to = clip.duration === null ? Infinity : from + clip.duration * rate;
      for (const p of inFile) {
        const mid = (p.start + p.end) / 2;
        if (mid < from || mid >= to) continue;
        const start = clip.start + (Math.max(p.start, from) - from) / rate;
        const end = clip.start + (Math.min(p.end, to) - from) / rate;
        phrases.push({ text: p.text, start: round2(start), end: round2(end) });
      }
    }
  }
  phrases.sort((a, b) => a.start - b.start);
  if (phrases.length === 0) throw new Error("没有识别出中文语音");

  onProgress(`生成 ${phrases.length} 条字幕…`);
  const { content: indexHtml } = await api.readText("index.html");
  const root = rootOf(parseSourceDocument(indexHtml).document);
  const { width, height } = canvasSize(root);
  // Captions end with the video, so they never stretch it.
  const lastEnd = Math.max(...phrases.map((p) => p.end)) + 0.25;
  const videoEnd = num(root.getAttribute("data-duration"), lastEnd) || lastEnd;
  const duration = round2(Math.min(lastEnd, videoEnd));

  // Recognition can take minutes; only the writes below count as the edit (`commit`
  // makes them one history entry), so the person's own edits meanwhile stay theirs.
  const clipIds = targets.map((c) => c.id);
  return commit(() => writeCaptions(api, { phrases, width, height, duration, clipIds }));
}

async function writeCaptions(api, { phrases, width, height, duration, clipIds }) {
  let existing = null;
  try {
    existing = await api.readText("compositions/captions.html");
  } catch {}
  await api.writeText(
    "compositions/captions.html",
    captionsHtml({ phrases, width, height, duration, look: lookOf(existing?.content) }),
    existing?.content ? existing.version : undefined,
  );

  await api.editIndex((doc) => {
    ensureChineseFont(doc);
    const root = rootOf(doc);
    let host = doc.getElementById("captions");
    if (!host) {
      host = doc.createElement("div");
      host.setAttribute("id", "captions");
      root.appendChild(host);
    }
    host.setAttribute("data-composition-id", "captions");
    host.setAttribute("data-composition-src", "compositions/captions.html");
    host.setAttribute("data-track-kind", "captions");
    host.setAttribute("data-start", "0");
    host.setAttribute("data-duration", String(duration));
    host.setAttribute("data-width", String(width));
    host.setAttribute("data-height", String(height));
    if (!host.hasAttribute("data-track-index")) host.setAttribute("data-track-index", String(freeTrack(root, 0, duration)));
    host.setAttribute("style", `position: absolute; inset: 0; z-index: ${timedClips(root).length + 10}`);
    ensureRootCovers(root, duration);
  });
  return { count: phrases.length, clips: clipIds };
}

// ── Editing captions ─────────────────────────────────────────────────────────
const CAPTIONS_FILE = "compositions/captions.html";

/** The caption phrases on the timeline: [{ index, text, start, end }]. */
export async function getCaptions(api) {
  let file;
  try {
    file = await api.readText(CAPTIONS_FILE);
  } catch {
    return { phrases: [] };
  }
  const m = /var PHRASES = (\[[\s\S]*?\]);\n/.exec(file.content ?? "");
  if (!m) return { phrases: [] };
  const phrases = JSON.parse(m[1]).map((p, index) => ({ index, ...p }));
  return { phrases, look: lookOf(file.content) };
}

/**
 * Replace the caption phrases, e.g. to fix a misheard word or retime a line.
 * Each phrase is { text, start, end } in seconds on the timeline.
 */
export async function setCaptions(api, phrases) {
  if (!Array.isArray(phrases)) throw new Error("phrases 要是数组");
  const clean = phrases
    .map((p) => ({ text: String(p.text ?? "").trim(), start: round2(Number(p.start)), end: round2(Number(p.end)) }))
    .filter((p) => p.text);
  for (const p of clean) {
    if (!(p.start >= 0 && p.end > p.start)) throw new Error(`字幕「${p.text}」的时间不对：start 要 ≥ 0，end 要大于 start`);
  }
  clean.sort((a, b) => a.start - b.start);
  const existing = await api.readText(CAPTIONS_FILE).catch(() => null);
  if (!existing?.content) throw new Error("还没有字幕，先用 make_captions 生成");
  const { content } = await api.readText("index.html");
  const root = rootOf(parseSourceDocument(content).document);
  const { width, height } = canvasSize(root);
  const last = clean.length ? Math.max(...clean.map((p) => p.end)) + 0.25 : 0.5;
  const duration = round2(Math.min(last, num(root.getAttribute("data-duration"), last)) || last);
  await api.writeText(
    CAPTIONS_FILE,
    captionsHtml({ phrases: clean, width, height, duration, look: lookOf(existing.content) }),
    existing.version,
  );
  await api.editIndex((doc) => {
    const host = doc.getElementById("captions");
    if (host) host.setAttribute("data-duration", String(duration));
  });
  return { count: clean.length };
}

/** Change how the captions look: preset, position and size (each optional). */
export async function setCaptionLook(api, change = {}) {
  for (const [key, table] of [["preset", CAPTION_STYLES], ["position", CAPTION_POSITIONS], ["size", CAPTION_SIZES]]) {
    if (change[key] !== undefined && !table[change[key]]) throw new Error(`${key} 只能是：${Object.keys(table).join(" / ")}`);
  }
  const existing = await api.readText(CAPTIONS_FILE).catch(() => null);
  if (!existing?.content) throw new Error("还没有字幕，先生成字幕");
  const look = captionLook({ ...lookOf(existing.content), ...change });
  const { phrases } = await getCaptions(api);
  const { content } = await api.readText("index.html");
  const root = rootOf(parseSourceDocument(content).document);
  const host = parseSourceDocument(content).document.getElementById("captions");
  const { width, height } = canvasSize(root);
  const duration = num(host?.getAttribute("data-duration"), num(root.getAttribute("data-duration"), 1));
  await api.writeText(
    CAPTIONS_FILE,
    captionsHtml({ phrases: phrases.map(({ text, start, end }) => ({ text, start, end })), width, height, duration, look }),
    existing.version,
  );
  return { look, label: `${CAPTION_STYLES[look.preset].label} · ${CAPTION_POSITIONS[look.position]} · ${CAPTION_SIZES[look.size]}` };
}

// ── Cutting out pauses (CapCut's 智能剪口播) ───────────────────────────────────
/**
 * Which parts of [from, to) (seconds in the file) to keep: the speech, with `pad`
 * seconds around it, joined across pauses shorter than `minPause`.
 */
export function keepIntervals(speech, from, to, { minPause = 0.4, pad = 0.12 } = {}) {
  const parts = speech
    .map((s) => ({ start: Math.max(from, s.start - pad), end: Math.min(to, s.end + pad) }))
    .filter((s) => s.end - s.start > 0.05)
    .sort((a, b) => a.start - b.start);
  const out = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (last && p.start - last.end < minPause) last.end = Math.max(last.end, p.end);
    else out.push({ ...p });
  }
  return out.map((p) => ({ start: round2(p.start), end: round2(p.end) }));
}

/**
 * Cut the pauses out of one clip with speech and close the gaps. Clips after it
 * move up, text over it follows its words, and captions are retimed rather than
 * recognised again.
 */
export async function removePauses(
  api,
  { clipId, minPause = 0.4, pad = 0.12, detect = detectSpeech } = {},
  onProgress = () => {},
  commit = (w) => w(),
) {
  const sound = await listSoundClips(api);
  const clip = clipId ? sound.find((c) => c.id === clipId) : sound.sort((a, b) => a.start - b.start)[0];
  if (!clip) throw new Error(clipId ? `没有 id 为「${clipId}」的带声音片段` : "时间轴上还没有带声音的视频或音频");
  const rate = clip.speed || 1;
  const facts = clip.duration === null ? await probeMedia(api.inside(clip.src)) : null;
  const duration = clip.duration ?? (facts.duration ?? 0) - clip.mediaStart;
  const from = clip.mediaStart;
  const to = from + duration * rate;

  const speech = await detect(api.inside(clip.src), onProgress);
  const keep = keepIntervals(speech, from, to, { minPause, pad });
  if (keep.length === 0) throw new Error("这个片段里没有检测到说话");
  const kept = keep.reduce((n, k) => n + (k.end - k.start), 0) / rate;
  const removed = round2(duration - kept);
  if (removed < 0.1) return { removedSeconds: 0, pieces: 1, message: "没有需要去掉的停顿" };

  const clipEnd = clip.start + duration;
  /** Where a moment on the old timeline lands on the new one. */
  const map = (t) => {
    if (t <= clip.start) return t;
    if (t >= clipEnd) return round2(t - removed);
    const f = from + (t - clip.start) * rate;
    let at = clip.start;
    for (const k of keep) {
      if (f < k.start) return round2(at);
      if (f <= k.end) return round2(at + (f - k.start) / rate);
      at += (k.end - k.start) / rate;
    }
    return round2(at);
  };
  onProgress(`去掉 ${removed} 秒停顿…`);
  const lengths = await fileLengths(api, await readRoot(api));

  return commit(async () => {
    const pieces = await api.editIndex((doc) => {
      const { root, el } = clipById(doc, clip.id);
      // Transitions into and out of this clip are taken off now and put back on its first and last pieces.
      const joins = cutsOf(root)
        .filter(([a, b]) => a === el || b === el)
        .map(([a, b]) => ({ a, b, ...cutType(a, b) }));
      for (const j of joins) clearCut(j.a, j.b);
      // Everything else on the timeline follows the new times.
      for (const other of timedClips(root)) {
        if (other === el || other.getAttribute("id") === "captions" || other.hasAttribute("data-fec-bgm")) continue;
        const s = num(other.getAttribute("data-start"));
        const d = num(other.getAttribute("data-duration"), 0);
        if (s + (d || 0) <= clip.start) continue;
        const ns = map(s);
        other.setAttribute("data-start", String(ns));
        if (d > 0) other.setAttribute("data-duration", String(Math.max(0.1, round2(map(s + d) - ns))));
      }
      const made = [];
      let at = clip.start;
      // The clip's end transition belongs to its last piece; copy it before the first piece loses it.
      const endAttrs = ["data-fec-out", "data-fade-out"].map((a) => [a, el.getAttribute(a)]);
      const cloneFrom = el.cloneNode(true);
      keep.forEach((k, i) => {
        const piece = i === 0 ? el : cloneFrom.cloneNode(true);
        if (i > 0) {
          piece.setAttribute("id", uniqueId(doc, String(el.getAttribute("id")).replace(/-\d+$/, "") || "clip"));
          made.at(-1).after(piece);
        }
        piece.setAttribute("data-start", String(round2(at)));
        piece.setAttribute("data-media-start", String(k.start));
        piece.setAttribute("data-duration", String(round2((k.end - k.start) / rate)));
        if (i > 0) for (const a of ["data-fec-in", "data-fade-in"]) piece.removeAttribute(a);
        if (i < keep.length - 1) for (const a of ["data-fec-out", "data-fade-out"]) piece.removeAttribute(a);
        else for (const [a, v] of endAttrs) if (v !== null) piece.setAttribute(a, v);
        made.push(piece);
        at += (k.end - k.start) / rate;
      });
      for (const j of joins) {
        if (j.type !== "none") applyCut(root, j.a === el ? made.at(-1) : j.a, j.b === el ? made[0] : j.b, j.type, j.duration, lengths);
      }
      const captions = doc.getElementById("captions");
      if (captions) captions.setAttribute("data-duration", String(Math.max(0.1, map(num(captions.getAttribute("data-duration"))))));
      ensureRootCovers(root, 0);
      return made.map((p) => p.getAttribute("id"));
    });
    // Captions keep their words; only their times move.
    const { phrases } = await getCaptions(api);
    if (phrases.length) {
      const moved = phrases
        .map((p) => ({ text: p.text, start: map(p.start), end: map(p.end) }))
        .filter((p) => p.end - p.start >= 0.08);
      await setCaptions(api, moved);
    }
    // Music is laid again for the shorter video, ducking under the moved speech.
    const hasMusic = await api.readText("index.html").then((f) => f.content.includes("data-fec-bgm"));
    if (hasMusic) await setBackgroundMusic(api, { detect });
    return { removedSeconds: removed, pieces: pieces.length, clips: pieces, length: (await projectSummary(api)).duration };
  });
}

// ── Background music ─────────────────────────────────────────────────────────
/** How far the music drops while someone speaks (times its own volume). */
const DUCK_LEVEL = 0.3;

/** Where people speak on the timeline, in timeline seconds, merged. */
export async function speechOnTimeline(api, detect = detectSpeech, onProgress = () => {}) {
  const clips = (await listSoundClips(api)).filter((c) => c.duration !== null);
  const bySrc = new Map();
  for (const c of clips) {
    if (!bySrc.has(c.src)) bySrc.set(c.src, await detect(api.inside(c.src), onProgress));
  }
  const spans = [];
  for (const c of clips) {
    const rate = c.speed || 1;
    const from = c.mediaStart;
    const to = from + c.duration * rate;
    for (const s of bySrc.get(c.src)) {
      const a = Math.max(from, s.start);
      const b = Math.min(to, s.end);
      if (b - a > 0.05) spans.push({ start: c.start + (a - from) / rate, end: c.start + (b - from) / rate });
    }
  }
  spans.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const s of spans) {
    const last = merged.at(-1);
    if (last && s.start - last.end < 0.8) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return merged.map((s) => ({ start: round2(s.start), end: round2(s.end) }));
}

/** The duck envelope as timeline breakpoints: full volume, dipping under each stretch of speech. */
function duckPoints(speech) {
  const pts = [];
  for (const s of speech) {
    pts.push({ t: s.start - 0.3, v: 1 }, { t: s.start, v: DUCK_LEVEL }, { t: s.end, v: DUCK_LEVEL }, { t: s.end + 0.5, v: 1 });
  }
  // Overlapping ramps (speech close together) stay down instead of bouncing.
  const out = [];
  for (const p of pts) {
    while (out.length && out.at(-1).t >= p.t) {
      const prev = out.pop();
      p.v = Math.min(p.v, prev.v);
    }
    out.push(p);
  }
  return out;
}

function gainAt(points, t) {
  if (!points.length || t <= points[0].t) return points[0]?.v ?? 1;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (t <= b.t) return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
  }
  return points.at(-1).v;
}

/** One music clip's volume lane, in its own time, or null when it never dips. */
function laneFor(points, from, to) {
  const inside = points.filter((p) => p.t > from && p.t < to);
  if (!inside.length && gainAt(points, from) === 1) return null;
  const local = [{ t: 0, v: gainAt(points, from) }, ...inside.map((p) => ({ t: p.t - from, v: p.v })), { t: to - from, v: gainAt(points, to) }]
    .slice(0, 512)
    .map((p) => ({ t: round2(p.t), v: round2(p.v) }));
  return JSON.stringify({ version: 1, lanes: [{ target: "volume", points: local }] });
}

function musicClips(root) {
  return timedClips(root).filter((el) => el.hasAttribute("data-fec-bgm"));
}

/**
 * Lay music under the whole video, repeated if it is shorter, quieter wherever
 * someone speaks. Without `path`, lays the current music again (after edits).
 */
export async function setBackgroundMusic(
  api,
  { path, volume, duck, detect = detectSpeech } = {},
  onProgress = () => {},
  commit = (w) => w(),
) {
  const { content } = await api.readText("index.html");
  const doc0 = parseSourceDocument(content).document;
  const current = musicClips(rootOf(doc0))[0];
  const src = path ?? current?.getAttribute("src");
  if (!src) throw new Error("还没有背景音乐，先选一首");
  volume = Math.min(2, Math.max(0, Number(volume ?? (current ? num(current.getAttribute("data-volume"), 0.3) : 0.3))));
  duck = duck ?? (current ? current.getAttribute("data-fec-bgm") === "duck" : true);
  const facts = await probeMedia(api.inside(src));
  if (!facts.hasAudio || !facts.duration) throw new Error(`这个文件里没有声音：${src}`);
  const length = timedClips(rootOf(doc0))
    .filter((el) => !el.hasAttribute("data-fec-bgm") && el.getAttribute("id") !== "captions")
    .reduce((n, el) => Math.max(n, num(el.getAttribute("data-start")) + num(el.getAttribute("data-duration"), 0)), 0);
  if (length <= 0) throw new Error("时间轴上还没有内容，先放视频或图片");
  const speech = duck ? await speechOnTimeline(api, detect, onProgress) : [];
  const points = duckPoints(speech);

  return commit(() =>
    api.editIndex((doc) => {
      const root = rootOf(doc);
      for (const el of musicClips(root)) el.remove();
      const track = freeTrack(root, 0, length);
      const ids = [];
      for (let t = 0; t < length - 0.05; t += facts.duration) {
        const d = round2(Math.min(facts.duration, length - t));
        const el = doc.createElement("audio");
        el.setAttribute("id", uniqueId(doc, "music"));
        el.setAttribute("class", "clip");
        el.setAttribute("src", src);
        el.setAttribute("data-start", String(round2(t)));
        el.setAttribute("data-duration", String(d));
        el.setAttribute("data-track-index", String(track));
        el.setAttribute("data-volume", String(round2(volume)));
        el.setAttribute("data-fec-bgm", duck ? "duck" : "flat");
        if (t === 0) el.setAttribute("data-fade-in", String(Math.min(0.8, d / 2)));
        if (t + d >= length - 0.05) el.setAttribute("data-fade-out", String(round2(Math.min(2, d / 2))));
        const lane = laneFor(points, t, t + d);
        if (lane) el.setAttribute("data-automation", lane);
        root.appendChild(el);
        ids.push(el.getAttribute("id"));
      }
      ensureRootCovers(root, 0);
      return { src, volume: round2(volume), duck, clips: ids, speech: speech.length, length: round2(length) };
    }),
  );
}

export async function removeBackgroundMusic(api) {
  return api.editIndex((doc) => {
    const root = rootOf(doc);
    const found = musicClips(root);
    if (!found.length) throw new Error("没有背景音乐");
    for (const el of found) el.remove();
    ensureRootCovers(root, 0);
    return { removed: found.length };
  });
}

// ── Transitions ──────────────────────────────────────────────────────────────
/**
 * Two kinds, like CapCut:
 * - overlap transitions: the two shots are on screen together for the length of
 *   the transition (dissolve, push, wipe…). The outgoing shot plays on past the
 *   cut (or the incoming one starts early) using the extra footage in the file,
 *   on another track, so the picture after the cut stays in sync with its sound.
 * - edge transitions: one clip fades/flashes/zooms in or out on its own.
 */
export const TRANSITIONS = {
  dissolve: "叠化",
  push: "推移",
  wipe: "擦除",
  zoom: "拉近",
  circle: "圆形展开",
  spin: "旋转",
  blur: "模糊叠化",
  glitch: "故障",
  flash: "闪白",
  fade: "黑场过渡",
};
/** These do not need the two shots to overlap: the cut fades/flashes through. */
const EDGE_ONLY = new Set(["flash", "fade"]);
export const EDGE_TYPES = { fade: "渐隐渐显", flash: "闪白", zoom: "放大切入", blur: "模糊过渡", slide: "左滑推入" };

/** Read by the page: tweens from data-fec-in / data-fec-out (edges) and data-fec-x (overlaps). */
const TRANSITION_SCRIPT = `
(function () {
  // FuturEvoCut transitions.
  var root = document.querySelector("[data-composition-id]");
  var tl = root && window.__timelines && window.__timelines[root.getAttribute("data-composition-id")];
  if (!tl || !window.gsap) return;
  var num = function (el, a) { return parseFloat(el.getAttribute(a)) || 0; };
  // A clip's own filter (data-fec-filter) stays on under the transition's.
  var F = function (el, o) {
    var b = el.getAttribute("data-fec-filter");
    if (!b || !o.filter) return o;
    var c = Object.assign({}, o);
    c.filter = o.filter === "none" ? b : b + " " + o.filter;
    return c;
  };
  var EDGE = {
    fade: [{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }],
    flash: [{ filter: "brightness(6)" }, { filter: "brightness(1)" }, { filter: "brightness(6)" }],
    zoom: [{ opacity: 0, scale: 1.18 }, { opacity: 1, scale: 1 }, { opacity: 0, scale: 0.92 }],
    blur: [{ opacity: 0, filter: "blur(28px)" }, { opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: "blur(28px)" }],
    slide: [{ xPercent: 100 }, { xPercent: 0 }, { xPercent: -100 }]
  };
  root.querySelectorAll("[data-fec-in], [data-fec-out]").forEach(function (el) {
    var start = num(el, "data-start"), dur = num(el, "data-duration");
    ["in", "out"].forEach(function (side) {
      var v = (el.getAttribute("data-fec-" + side) || "").split(" ");
      var fx = EDGE[v[0]];
      var d = Math.min(parseFloat(v[1]) || 0.4, dur / 2);
      if (!fx || !(d > 0)) return;
      if (side === "in") tl.fromTo(el, F(el, fx[0]), Object.assign({ duration: d, ease: "power2.out", immediateRender: false }, F(el, fx[1])), start);
      else tl.fromTo(el, F(el, fx[1]), Object.assign({ duration: d, ease: "power2.in", immediateRender: false }, F(el, fx[2])), start + dur - d);
    });
  });
  // Overlaps: "top" is whichever shot is drawn above; it carries the effect.
  var go = function (el, from, to, s, d, ease) {
    tl.fromTo(el, F(el, from), Object.assign({ duration: d, ease: ease || "power2.inOut", immediateRender: false }, F(el, to)), s);
  };
  var X = {
    dissolve: function (a, b, s, d, bTop) { bTop ? go(b, { opacity: 0 }, { opacity: 1 }, s, d, "none") : go(a, { opacity: 1 }, { opacity: 0 }, s, d, "none"); },
    blur: function (a, b, s, d, bTop) {
      go(a, { filter: "blur(0px)" }, { filter: "blur(30px)" }, s, d);
      bTop ? go(b, { opacity: 0, filter: "blur(30px)" }, { opacity: 1, filter: "blur(0px)" }, s, d) : go(a, { opacity: 1 }, { opacity: 0 }, s, d);
    },
    push: function (a, b, s, d) { go(a, { xPercent: 0 }, { xPercent: -100 }, s, d); go(b, { xPercent: 100 }, { xPercent: 0 }, s, d); },
    wipe: function (a, b, s, d, bTop) {
      bTop ? go(b, { clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)" }, s, d)
           : go(a, { clipPath: "inset(0% 0% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 100%)" }, s, d);
    },
    circle: function (a, b, s, d, bTop) {
      bTop ? go(b, { clipPath: "circle(0% at 50% 50%)" }, { clipPath: "circle(75% at 50% 50%)" }, s, d, "power2.in")
           : go(a, { clipPath: "circle(75% at 50% 50%)" }, { clipPath: "circle(0% at 50% 50%)" }, s, d, "power2.out");
    },
    zoom: function (a, b, s, d, bTop) {
      go(a, { scale: 1 }, { scale: 1.6 }, s, d, "power2.in");
      bTop ? go(b, { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1 }, s, d, "power2.out") : go(a, { opacity: 1 }, { opacity: 0 }, s, d, "power2.in");
    },
    spin: function (a, b, s, d, bTop) {
      bTop ? go(b, { opacity: 0, rotation: -180, scale: 0.3 }, { opacity: 1, rotation: 0, scale: 1 }, s, d)
           : go(a, { opacity: 1, rotation: 0, scale: 1 }, { opacity: 0, rotation: 180, scale: 0.3 }, s, d);
    },
    glitch: function (a, b, s, d, bTop) {
      var top = bTop ? b : a, n = 8, x = [-60, 45, -25, 80, -90, 30, -15, 0];
      for (var i = 0; i < n; i++) {
        var shown = bTop ? i % 2 === 1 || i === n - 1 : i % 2 === 0 && i !== n - 1;
        tl.set(top, F(top, { x: x[i], opacity: shown ? 1 : 0, filter: i === n - 1 ? "none" : "hue-rotate(" + i * 45 + "deg) saturate(3)" }), s + (i * d) / n);
      }
      tl.set(top, F(top, { x: 0, filter: "none", opacity: bTop ? 1 : 0 }), s + d);
    }
  };
  root.querySelectorAll("[data-fec-x]").forEach(function (b) {
    var a = document.getElementById(b.getAttribute("data-fec-from"));
    var fx = X[(b.getAttribute("data-fec-x") || "").split(" ")[0]];
    if (!a || !fx) return;
    var s = Math.max(num(a, "data-start"), num(b, "data-start"));
    var e = Math.min(num(a, "data-start") + num(a, "data-duration"), num(b, "data-start") + num(b, "data-duration"));
    if (!(e - s > 0.04)) return;
    var z = function (el) { return parseInt(getComputedStyle(el).zIndex, 10) || 0; };
    fx(a, b, s, e - s, z(b) >= z(a));
  });
})();
`;

function ensureTransitionScript(doc) {
  const old = doc.getElementById("fec-transitions");
  if (old) {
    // Projects from earlier versions get the newer script.
    if (old.textContent !== TRANSITION_SCRIPT) old.textContent = TRANSITION_SCRIPT;
    return;
  }
  const script = doc.createElement("script");
  script.setAttribute("id", "fec-transitions");
  script.textContent = TRANSITION_SCRIPT;
  doc.body.appendChild(script);
}

const hasSound = (el) => kindOf(el) === "video" && el.getAttribute("data-has-audio") === "true";

function setEdge(el, side, type, duration) {
  const attr = `data-fec-${side}`;
  const fade = side === "in" ? "data-fade-in" : "data-fade-out";
  if (!type || type === "none") {
    el.removeAttribute(attr);
    if (hasSound(el)) el.removeAttribute(fade);
    return;
  }
  if (!EDGE_TYPES[type]) throw new Error(`单个片段的进出场只能是：${Object.keys(EDGE_TYPES).join(" / ")} / none`);
  const d = round2(Math.min(2, Math.max(0.1, Number(duration) || 0.4)));
  el.setAttribute(attr, `${type} ${d}`);
  // The sound eases with the picture, so cuts do not click.
  if (hasSound(el)) el.setAttribute(fade, String(Math.min(d, 0.3)));
}

const VISUAL = new Set(["video", "image", "text"]);

/** A transition on one edge of one clip: side "in", "out" or "both"; type "none" removes it. */
export async function setClipTransition(api, { id, side = "both", type = "fade", duration = 0.4 }) {
  return api.editIndex((doc) => {
    const { el } = clipById(doc, id);
    if (!VISUAL.has(kindOf(el))) throw new Error("只有视频、图片和文字可以加转场");
    ensureTransitionScript(doc);
    for (const s of side === "both" ? ["in", "out"] : [side]) setEdge(el, s, type, duration);
    return describeClip(el);
  });
}

/** Where a shot sits on the timeline before any overlap stretched it. */
function logical(el) {
  const rate = num(el.getAttribute("data-playback-rate"), 1);
  const pre = num(el.getAttribute("data-fec-pre"), 0);
  const ext = num(el.getAttribute("data-fec-ext"), 0);
  const start = num(el.getAttribute("data-start")) + pre;
  const duration = num(el.getAttribute("data-duration"), 0) - pre - ext;
  return { start, duration, end: start + duration, mediaStart: num(el.getAttribute("data-media-start")) + pre * rate, rate };
}

function shotsOf(root) {
  return timedClips(root)
    .filter((el) => ["video", "image"].includes(kindOf(el)) && el.getAttribute("id") && !el.hasAttribute("data-fec-pip"))
    .sort((a, b) => logical(a).start - logical(b).start);
}

/** Shots that follow each other: [outgoing, incoming] pairs. */
function cutsOf(root) {
  const shots = shotsOf(root);
  const cuts = [];
  for (let i = 1; i < shots.length; i++) {
    if (Math.abs(logical(shots[i - 1]).end - logical(shots[i]).start) <= 0.05) cuts.push([shots[i - 1], shots[i]]);
  }
  return cuts;
}

/** Take back whatever transition joins a and b: stretches, track move, fades, tweens. */
function clearCut(a, b) {
  const ext = num(a.getAttribute("data-fec-ext"), 0);
  if (ext) a.setAttribute("data-duration", String(round2(num(a.getAttribute("data-duration"), 0) - ext)));
  if (a.hasAttribute("data-fec-ext-fade")) a.removeAttribute("data-fade-out");
  for (const attr of ["data-fec-ext", "data-fec-ext-fade", "data-fec-out"]) a.removeAttribute(attr);
  const pre = num(b.getAttribute("data-fec-pre"), 0);
  if (pre) {
    const rate = num(b.getAttribute("data-playback-rate"), 1);
    b.setAttribute("data-start", String(round2(num(b.getAttribute("data-start")) + pre)));
    b.setAttribute("data-media-start", String(round2(num(b.getAttribute("data-media-start")) + pre * rate)));
    b.setAttribute("data-duration", String(round2(num(b.getAttribute("data-duration"), 0) - pre)));
  }
  if (b.hasAttribute("data-fec-pre-fade")) b.removeAttribute("data-fade-in");
  if (b.hasAttribute("data-fec-track")) b.setAttribute("data-track-index", b.getAttribute("data-fec-track"));
  for (const attr of ["data-fec-pre", "data-fec-pre-fade", "data-fec-track", "data-fec-x", "data-fec-from", "data-fec-in"]) b.removeAttribute(attr);
  if (hasSound(a) && !a.hasAttribute("data-fec-ext-fade")) a.removeAttribute("data-fade-out");
  if (hasSound(b)) b.removeAttribute("data-fade-in");
}

/** Extra footage in the file after the shot's end and before its start, in timeline seconds. */
function handles(el, lengths) {
  if (kindOf(el) === "image") return { after: Infinity, before: Infinity };
  const l = logical(el);
  const fileLength = lengths.get(el.getAttribute("src"));
  return {
    after: fileLength ? Math.max(0, (fileLength - (l.mediaStart + l.duration * l.rate)) / l.rate) : 0,
    before: l.mediaStart / l.rate,
  };
}

/**
 * Join a and b with `type` for `duration` seconds. Returns how it was done:
 * "overlap", "edge" (no spare footage, so the cut fades through), or "none".
 */
function applyCut(root, a, b, type, duration, lengths) {
  clearCut(a, b);
  if (!type || type === "none") return "none";
  if (!TRANSITIONS[type]) throw new Error(`转场只能是：${Object.keys(TRANSITIONS).join(" / ")} / none`);
  const la = logical(a);
  const lb = logical(b);
  const d = round2(Math.min(Number(duration) || 0.6, la.duration / 2, lb.duration / 2, 3));
  if (d < 0.1) return "none";
  const edge = () => {
    const kind = type === "flash" ? "flash" : "fade";
    setEdge(a, "out", kind, d / 2);
    setEdge(b, "in", kind, d / 2);
    return "edge";
  };
  if (EDGE_ONLY.has(type)) return edge();
  const ha = handles(a, lengths);
  const hb = handles(b, lengths);
  if (ha.after + hb.before < d - 0.01) return edge();
  // Prefer letting the outgoing shot run on: the incoming one keeps its timing.
  const ext = round2(Math.min(d, ha.after));
  const pre = round2(d - ext);
  if (ext > 0) {
    a.setAttribute("data-duration", String(round2(num(a.getAttribute("data-duration"), 0) + ext)));
    a.setAttribute("data-fec-ext", String(ext));
  }
  if (pre > 0) {
    b.setAttribute("data-start", String(round2(lb.start - pre)));
    b.setAttribute("data-media-start", String(round2(lb.mediaStart - pre * lb.rate)));
    b.setAttribute("data-duration", String(round2(num(b.getAttribute("data-duration"), 0) + pre)));
    b.setAttribute("data-fec-pre", String(pre));
  }
  // The two shots now overlap, so they cannot share a track.
  const ta = a.getAttribute("data-track-index") ?? "0";
  if ((b.getAttribute("data-track-index") ?? "0") === ta) {
    const others = timedClips(root).filter((el) => el !== b);
    const s = lb.start - pre;
    const e = lb.end;
    let track = 0;
    const busy = new Set(
      others
        .filter((el) => num(el.getAttribute("data-start")) < e && s < num(el.getAttribute("data-start")) + num(el.getAttribute("data-duration"), Infinity))
        .map((el) => el.getAttribute("data-track-index") ?? "0"),
    );
    while (busy.has(String(track))) track++;
    b.setAttribute("data-fec-track", ta);
    b.setAttribute("data-track-index", String(track));
  }
  // Sound crossfades with the picture.
  if (hasSound(a) && !a.hasAttribute("data-fade-out")) {
    a.setAttribute("data-fade-out", String(d));
    a.setAttribute("data-fec-ext-fade", "");
  }
  if (hasSound(b) && !b.hasAttribute("data-fade-in")) {
    b.setAttribute("data-fade-in", String(d));
    b.setAttribute("data-fec-pre-fade", "");
  }
  b.setAttribute("data-fec-x", `${type} ${d}`);
  b.setAttribute("data-fec-from", a.getAttribute("id"));
  return "overlap";
}

async function fileLengths(api, root) {
  const lengths = new Map();
  for (const el of shotsOf(root)) {
    const src = el.getAttribute("src");
    if (kindOf(el) === "video" && src && !lengths.has(src)) lengths.set(src, (await probeMedia(api.inside(src))).duration);
  }
  return lengths;
}

async function readRoot(api) {
  const { content } = await api.readText("index.html");
  return rootOf(parseSourceDocument(content).document);
}

/** How a and b are joined now: { type, duration }, type "none" for a plain cut. */
function cutType(a, b) {
  const x = (b.getAttribute("data-fec-x") ?? "").split(" ");
  if (x[0] && b.getAttribute("data-fec-from") === a.getAttribute("id")) return { type: x[0], duration: Number(x[1]) || 0.6 };
  const out = (a.getAttribute("data-fec-out") ?? "").split(" ");
  const inn = (b.getAttribute("data-fec-in") ?? "").split(" ");
  if (out[0] && out[0] === inn[0] && EDGE_ONLY.has(out[0])) {
    return { type: out[0], duration: round2((Number(out[1]) || 0.3) + (Number(inn[1]) || 0.3)) };
  }
  return { type: "none", duration: null };
}

/** Every cut between shots, with its transition. */
export async function listCuts(api) {
  const root = await readRoot(api);
  return cutsOf(root).map(([a, b]) => {
    const { type, duration } = cutType(a, b);
    return { from: a.getAttribute("id"), to: b.getAttribute("id"), at: round2(logical(b).start), type, label: TRANSITIONS[type] ?? "无", duration };
  });
}

/** One cut's transition. `type` "none" makes it a plain cut again. */
export async function setCutTransition(api, { from, to, type = "dissolve", duration = 0.6 }) {
  const lengths = await fileLengths(api, await readRoot(api));
  return api.editIndex((doc) => {
    const root = rootOf(doc);
    const cut = cutsOf(root).find(([a, b]) => a.getAttribute("id") === from && b.getAttribute("id") === to);
    if (!cut) throw new Error(`「${from}」和「${to}」不是前后相接的两个片段，用 get_project 看剪切点`);
    ensureTransitionScript(doc);
    const how = applyCut(root, cut[0], cut[1], type, duration, lengths);
    return { from, to, type, label: TRANSITIONS[type] ?? "无", how };
  });
}

/**
 * The same transition at every cut between video and image clips that follow
 * each other, plus a fade in at the start and out at the end when `ends`.
 * "mix" picks a different overlap transition at each cut.
 */
export async function addTransitions(api, { type = "dissolve", duration = 0.6, ends = true } = {}) {
  if (type !== "mix" && type !== "none" && !TRANSITIONS[type]) {
    throw new Error(`转场只能是：${Object.keys(TRANSITIONS).join(" / ")} / mix / none`);
  }
  const lengths = await fileLengths(api, await readRoot(api));
  return api.editIndex((doc) => {
    const root = rootOf(doc);
    const shots = shotsOf(root);
    if (!shots.length) throw new Error("时间轴上还没有视频或图片");
    ensureTransitionScript(doc);
    const mix = ["dissolve", "push", "wipe", "zoom", "circle", "blur"];
    const tally = { overlap: 0, edge: 0, none: 0 };
    cutsOf(root).forEach(([a, b], i) => {
      tally[applyCut(root, a, b, type === "mix" ? mix[i % mix.length] : type, duration, lengths)]++;
    });
    if (ends && type !== "none") {
      setEdge(shots[0], "in", "fade", 0.5);
      setEdge(shots.at(-1), "out", "fade", 0.8);
    } else if (type === "none") {
      setEdge(shots[0], "in", "none");
      setEdge(shots.at(-1), "out", "none");
    }
    return {
      type,
      label: type === "mix" ? "混搭" : (TRANSITIONS[type] ?? "无"),
      cuts: tally.overlap + tally.edge,
      overlapped: tally.overlap,
      fadedThrough: tally.edge,
      ends,
    };
  });
}

// ── Filters and adjustments (CapCut's 滤镜 / 调节) ─────────────────────────────
/**
 * A filter is a colour matrix (an SVG filter in the page) and/or CSS filter
 * functions, scaled by intensity 0–1. Adjustments add on top. The clip's
 * filter is also kept in data-fec-filter so transitions can animate on top of it.
 */
const I_MATRIX = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
export const FILTERS = {
  vivid: { label: "鲜艳", css: [["saturate", 1.45], ["contrast", 1.08]] },
  film: {
    label: "胶片",
    matrix: [0.9, 0.1, 0.05, 0, 0.03, 0.05, 0.85, 0.1, 0, 0.02, 0.05, 0.1, 0.75, 0, 0.04, 0, 0, 0, 1, 0],
    css: [["contrast", 0.95], ["saturate", 0.85]],
  },
  bw: { label: "黑白", css: [["grayscale", 1], ["contrast", 1.15]] },
  retro: { label: "复古", css: [["sepia", 0.55], ["contrast", 1.05], ["saturate", 1.1], ["brightness", 0.97]] },
  warm: { label: "暖阳", matrix: [1.12, 0, 0, 0, 0.02, 0, 1.02, 0, 0, 0, 0, 0, 0.84, 0, 0, 0, 0, 0, 1, 0], css: [["saturate", 1.1]] },
  cool: { label: "冷调", matrix: [0.88, 0, 0, 0, 0, 0, 0.98, 0, 0, 0, 0, 0, 1.14, 0, 0.02, 0, 0, 0, 1, 0] },
  japan: {
    label: "日系",
    matrix: [0.92, 0, 0, 0, 0.06, 0, 0.96, 0, 0, 0.06, 0, 0, 0.96, 0, 0.08, 0, 0, 0, 1, 0],
    css: [["brightness", 1.08], ["saturate", 0.82], ["contrast", 0.9]],
  },
  cyber: {
    label: "赛博",
    matrix: [1.1, 0, 0.15, 0, 0, 0, 0.82, 0.1, 0, 0, 0.12, 0, 1.25, 0, 0.05, 0, 0, 0, 1, 0],
    css: [["contrast", 1.15], ["saturate", 1.3]],
  },
  tealorange: {
    label: "青橙",
    matrix: [1.12, 0.05, -0.1, 0, 0, 0, 1, 0, 0, 0, -0.08, 0.05, 1.05, 0, 0.03, 0, 0, 0, 1, 0],
    css: [["saturate", 1.15], ["contrast", 1.05]],
  },
  faded: { label: "褪色", css: [["contrast", 0.82], ["brightness", 1.08], ["saturate", 0.7]] },
};
const CSS_IDENTITY = { saturate: 1, contrast: 1, brightness: 1, grayscale: 0, sepia: 0 };

function filterMarkup(id, matrix) {
  return `<filter id="${id}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${matrix.join(" ")}"/></filter>`;
}

/** The page's hidden <svg> that holds colour matrices; one per filter, intensity and warmth used. */
function ensureFilterDef(doc, id, matrix) {
  let defs = doc.getElementById("fec-filter-defs");
  if (!defs) {
    const holder = doc.createElement("div");
    holder.innerHTML =
      '<svg id="fec-filter-defs" width="0" height="0" aria-hidden="true" style="position: absolute; width: 0; height: 0; overflow: hidden"></svg>';
    defs = holder.firstChild;
    doc.body.insertBefore(defs, doc.body.firstChild);
  }
  if (!doc.getElementById(id)) defs.innerHTML += filterMarkup(id, matrix);
}

const mix = (a, b, k) => round2(a + (b - a) * k);

/** CSS filter text for a look; registers the colour matrices it needs. */
function lookFilter(doc, look) {
  const parts = [];
  const f = FILTERS[look.filter];
  const k = Math.min(1, Math.max(0, look.intensity ?? 1));
  if (f && k > 0) {
    if (f.matrix) {
      const id = `fec-${look.filter}-${Math.round(k * 100)}`;
      ensureFilterDef(doc, id, f.matrix.map((v, i) => mix(I_MATRIX[i], v, k)));
      parts.push(`url(#${id})`);
    }
    for (const [fn, v] of f.css ?? []) parts.push(`${fn}(${mix(CSS_IDENTITY[fn], v, k)})`);
  }
  const w = Math.round(look.warmth ?? 0);
  if (w) {
    const t = w / 100;
    const id = `fec-temp-${w < 0 ? "c" : "w"}${Math.abs(w)}`;
    ensureFilterDef(doc, id, [1 + 0.12 * t, 0, 0, 0, 0, 0, 1 + 0.02 * t, 0, 0, 0, 0, 0, 1 - 0.14 * t, 0, 0, 0, 0, 0, 1, 0]);
    parts.push(`url(#${id})`);
  }
  if (look.brightness) parts.push(`brightness(${round2(1 + look.brightness / 200)})`);
  if (look.contrast) parts.push(`contrast(${round2(1 + look.contrast / 200)})`);
  if (look.saturation) parts.push(`saturate(${round2(Math.max(0, 1 + look.saturation / 100))})`);
  return parts.join(" ");
}

function readLook(el) {
  try {
    return JSON.parse(el.getAttribute("data-fec-look") ?? "{}");
  } catch {
    return {};
  }
}

/**
 * Filter and adjustments for one clip (id) or every video and image. Each
 * field is optional and kept from before when left out; filter "none" removes
 * the filter, adjustments run -100…100 (0 = unchanged).
 */
export async function setFilter(api, { id, filter, intensity, brightness, contrast, saturation, warmth } = {}) {
  if (filter !== undefined && filter !== "none" && !FILTERS[filter]) {
    throw new Error(`滤镜只能是：${Object.keys(FILTERS).join(" / ")} / none`);
  }
  const clamp = (v) => (v === undefined ? undefined : Math.max(-100, Math.min(100, Math.round(Number(v) || 0))));
  return api.editIndex((doc) => {
    const root = rootOf(doc);
    let targets;
    if (id) {
      const { el } = clipById(doc, id);
      if (!["video", "image"].includes(kindOf(el))) throw new Error("滤镜只能加在视频和图片上");
      targets = [el];
    } else {
      targets = timedClips(root).filter((el) => ["video", "image"].includes(kindOf(el)));
      if (!targets.length) throw new Error("时间轴上还没有视频或图片");
    }
    ensureTransitionScript(doc);
    for (const el of targets) {
      const look = { ...readLook(el) };
      if (filter !== undefined) look.filter = filter === "none" ? undefined : filter;
      if (intensity !== undefined) look.intensity = Math.min(1, Math.max(0, Number(intensity)));
      for (const [key, v] of Object.entries({ brightness, contrast, saturation, warmth })) {
        if (v !== undefined) look[key] = clamp(v) || undefined;
      }
      const clean = Object.fromEntries(Object.entries(look).filter(([, v]) => v !== undefined));
      if (!clean.filter) delete clean.intensity;
      const css = lookFilter(doc, clean);
      el.setAttribute("style", patchStyle(el.getAttribute("style"), { filter: css || null }));
      if (css) {
        el.setAttribute("data-fec-filter", css);
        el.setAttribute("data-fec-look", JSON.stringify(clean));
      } else {
        el.removeAttribute("data-fec-filter");
        el.removeAttribute("data-fec-look");
      }
    }
    const first = readLook(targets[0]);
    return {
      clips: targets.map((el) => el.getAttribute("id")),
      look: first,
      label: first.filter ? FILTERS[first.filter].label : "无滤镜",
    };
  });
}

// ── Effects (CapCut's 画面特效) ───────────────────────────────────────────────
/**
 * An effect is a clip of its own on an effects track, over a stretch of time.
 * Overlays draw on top of the picture; camera effects move the whole frame.
 */
// Picture effects. Each is a full-frame layer on an effects track. Some also move
// or filter the whole picture (#root): those share one SVG filter chain
// (directional blur → row displacement → RGB split) whose settings they animate,
// so several can overlap without overwriting each other's filter.
const hash = (i) => {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};
const noiseSvg = (id, freq = 0.85) =>
  `<svg class="fec-noise" style="position: absolute; left: -10%; top: -10%; width: 120%; height: 120%" xmlns="http://www.w3.org/2000/svg">` +
  `<filter id="${id}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="2" stitchTiles="stitch"></feTurbulence>` +
  `<feColorMatrix type="matrix" values="2 0 0 0 -0.5 2 0 0 0 -0.5 2 0 0 0 -0.5 0 0 0 0 1"></feColorMatrix></filter>` +
  `<rect width="100%" height="100%" filter="url(#${id})"></rect></svg>`;
// Grain that needs no blend mode: light and dark specks on a transparent ground, so
// it works inside an effect layer (which can't blend its children with the picture).
const speckSvg = (id, freq = 0.9) =>
  `<svg class="fec-noise" style="position: absolute; left: -10%; top: -10%; width: 120%; height: 120%" xmlns="http://www.w3.org/2000/svg">` +
  `<filter id="${id}-w" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="2" stitchTiles="stitch"></feTurbulence>` +
  `<feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 2.6 0 0 0 -1.3"></feColorMatrix></filter>` +
  `<filter id="${id}-b" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="2" seed="7" stitchTiles="stitch"></feTurbulence>` +
  `<feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2.6 0 0 0 -1.3"></feColorMatrix></filter>` +
  `<rect width="100%" height="100%" filter="url(#${id}-w)"></rect><rect width="100%" height="100%" filter="url(#${id}-b)"></rect></svg>`;
const FULL = "position: absolute; inset: 0";

const FX_CHAIN =
  '<filter id="fec-fxc" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">' +
  '<feGaussianBlur id="fec-fxc-m" in="SourceGraphic" stdDeviation="0 0" result="m"></feGaussianBlur>' +
  '<feTurbulence id="fec-fxc-t" type="fractalNoise" baseFrequency="0 0.035" numOctaves="1" seed="1" result="t"></feTurbulence>' +
  '<feComponentTransfer in="t" result="tq"><feFuncR type="discrete" tableValues="0.5 0.5 0.15 0.5 0.5 0.9 0.5 0.5 0.3 0.5 0.75 0.5"></feFuncR>' +
  '<feFuncG type="discrete" tableValues="0.5"></feFuncG></feComponentTransfer>' +
  '<feDisplacementMap id="fec-fxc-d" in="m" in2="tq" scale="0" xChannelSelector="R" yChannelSelector="G" result="d"></feDisplacementMap>' +
  '<feColorMatrix in="d" type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="r"></feColorMatrix>' +
  '<feOffset id="fec-fxc-r" in="r" dx="0" dy="0" result="ro"></feOffset>' +
  '<feColorMatrix in="d" type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0" result="g"></feColorMatrix>' +
  '<feColorMatrix in="d" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0" result="b"></feColorMatrix>' +
  '<feOffset id="fec-fxc-b" in="b" dx="0" dy="0" result="bo"></feOffset>' +
  '<feBlend in="ro" in2="g" mode="screen" result="rg"></feBlend><feBlend in="rg" in2="bo" mode="screen"></feBlend></filter>';

function ensureFxChain(doc) {
  const old = doc.getElementById("fec-fxc");
  if (old && old.querySelector("#fec-fxc-b") && !old.querySelector("#fec-fxc-m #fec-fxc-t")) return;
  old?.remove();
  let defs = doc.getElementById("fec-filter-defs");
  if (!defs) {
    const holder = doc.createElement("div");
    holder.innerHTML =
      '<svg id="fec-filter-defs" width="0" height="0" aria-hidden="true" style="position: absolute; width: 0; height: 0; overflow: hidden"></svg>';
    defs = holder.firstChild;
    doc.body.insertBefore(defs, doc.body.firstChild);
  }
  defs.innerHTML += FX_CHAIN;
}

export const EFFECT_GROUPS = { camera: "镜头", glitch: "故障", light: "光影", retro: "复古", air: "氛围" };

export const EFFECTS = {
  shake: { label: "震屏", group: "camera", camera: true, chain: true },
  pulse: { label: "心跳", group: "camera", camera: true },
  zoomin: { label: "镜头推近", group: "camera", camera: true },
  impact: {
    label: "冲击",
    group: "camera",
    camera: true,
    chain: true,
    style: "opacity: 0; backdrop-filter: brightness(2) saturate(0.7); background: radial-gradient(circle at 50% 45%, rgba(255, 255, 255, 0.5), rgba(255, 255, 255, 0.12) 70%)",
  },
  glitch: {
    label: "故障",
    group: "glitch",
    camera: true,
    chain: true,
    build: () => {
      let html = "";
      for (let i = 0; i < 6; i++) {
        const c = ["#ff1e6e", "#1ee8ff", "#ffffff", "#7a2bff", "#18ff9a", "#ff1e6e"][i];
        html += `<i class="fec-gb" style="position: absolute; left: 0; width: 100%; top: 0; height: 2%; background: ${c}; mix-blend-mode: difference; opacity: 0"></i>`;
      }
      return html;
    },
  },
  rgbsplit: { label: "色差", group: "glitch", camera: true, chain: true },
  vhs: {
    label: "录像带",
    group: "glitch",
    chain: true,
    style: "backdrop-filter: saturate(1.35) contrast(1.08) blur(0.8px) sepia(0.12); color: #fff; font: 700 52px/1 'Courier New', monospace; text-shadow: 3px 0 #ff2a6d, -3px 0 #05d9e8",
    build: (w, h, d) => {
      let tc = "";
      for (let i = 0; i <= Math.min(120, Math.ceil(d)); i++) {
        const m = String(Math.floor(i / 60)).padStart(2, "0");
        const s = String(i % 60).padStart(2, "0");
        tc += `<b class="fec-tc" style="position: absolute; right: 0; bottom: 0; font-weight: 700; opacity: ${i ? 0 : 1}">0:${m}:${s}</b>`;
      }
      return (
        `<i style="${FULL}; background: repeating-linear-gradient(0deg, rgba(0, 0, 0, 0.22) 0 2px, transparent 2px 4px)"></i>` +
        `<i style="${FULL}; background: radial-gradient(ellipse at center, transparent 55%, rgba(0, 0, 0, 0.55) 100%)"></i>` +
        `<span class="fec-vhs-band" style="position: absolute; left: 0; right: 0; top: -12%; height: 6%; overflow: hidden; opacity: 0.9; background: rgba(255, 255, 255, 0.08)">${speckSvg("fec-noise-v", 0.45)}</span>` +
        `<span style="position: absolute; left: 6%; top: 5%">PLAY ▶</span>` +
        `<span style="position: absolute; left: 6%; bottom: 6%; font-size: 40px">SP</span>` +
        `<span style="position: absolute; right: 6%; bottom: 6%; width: 7.5em; height: 1em; font-size: 40px">${tc}</span>`
      );
    },
  },
  flash: {
    label: "闪光",
    group: "light",
    style: "opacity: 0; backdrop-filter: brightness(2.1) saturate(0.6); background: radial-gradient(circle at 50% 45%, rgba(255, 255, 255, 0.6), rgba(255, 255, 255, 0.15) 70%)",
  },
  lightleak: {
    label: "漏光",
    group: "light",
    style: "mix-blend-mode: screen; opacity: 0",
    build: (w) => {
      const blob = (c, size, x, y) =>
        `<i class="fec-leak" style="position: absolute; left: ${x}%; top: ${y}%; width: ${size}px; height: ${size}px; margin: ${-size / 2}px 0 0 ${-size / 2}px; border-radius: 50%; background: radial-gradient(circle, ${c} 0, transparent 68%); filter: blur(${Math.round(w * 0.04)}px)"></i>`;
      return (
        blob("rgba(255, 110, 30, 1)", w * 1.2, 6, 22) +
        blob("rgba(255, 40, 100, 0.85)", w * 1.0, 96, 66) +
        blob("rgba(255, 210, 120, 0.85)", w * 0.7, 20, 85) +
        `<i style="${FULL}; background: linear-gradient(120deg, rgba(255, 170, 80, 0.22), transparent 60%)"></i>`
      );
    },
  },
  bloom: {
    label: "梦幻光晕",
    group: "light",
    style: "opacity: 0; mix-blend-mode: screen; backdrop-filter: blur(26px) brightness(1.05) contrast(1.55) saturate(1.3)",
  },
  lensflare: {
    label: "镜头光晕",
    group: "light",
    style: "mix-blend-mode: screen; opacity: 0",
    build: (w) => {
      const at = (cls, css) => `<i class="${cls}" style="position: absolute; left: 0; top: 0; ${css}"></i>`;
      const disc = (size, inner) => `width: ${size}px; height: ${size}px; border-radius: 50%; background: ${inner}`;
      return (
        at("fec-lf fec-lf-streak", `width: ${w * 1.8}px; height: ${Math.round(w * 0.02)}px; background: linear-gradient(90deg, transparent, rgba(90, 150, 255, 0.35) 25%, rgba(200, 225, 255, 0.95) 50%, rgba(90, 150, 255, 0.35) 75%, transparent); filter: blur(3px)`) +
        at("fec-lf fec-lf-core", disc(w * 0.5, "radial-gradient(circle, #fff 0 4%, rgba(255, 240, 200, 0.85) 9%, rgba(255, 170, 70, 0.35) 24%, transparent 60%)")) +
        at("fec-lf fec-lf-ring", disc(w * 0.62, "radial-gradient(circle, transparent 0 58%, rgba(120, 200, 255, 0.18) 63%, rgba(255, 150, 80, 0.12) 68%, transparent 72%)")) +
        at("fec-lf fec-lf-ghost", disc(w * 0.09, "radial-gradient(circle, rgba(120, 255, 200, 0.35), rgba(120, 255, 200, 0.12) 60%, transparent 72%)")) +
        at("fec-lf fec-lf-ghost", disc(w * 0.16, "radial-gradient(circle, rgba(255, 120, 200, 0.22), rgba(255, 120, 200, 0.08) 62%, transparent 72%)")) +
        at("fec-lf fec-lf-ghost", disc(w * 0.05, "radial-gradient(circle, rgba(255, 220, 120, 0.5), transparent 70%)")) +
        at("fec-lf fec-lf-ghost", disc(w * 0.24, "radial-gradient(circle, rgba(90, 160, 255, 0.14), rgba(90, 160, 255, 0.05) 64%, transparent 72%)"))
      );
    },
  },
  vignette: {
    label: "暗角",
    group: "light",
    style:
      "backdrop-filter: brightness(0.4) blur(4px); -webkit-mask-image: radial-gradient(ellipse 75% 65% at center, transparent 35%, #000 100%); mask-image: radial-gradient(ellipse 75% 65% at center, transparent 35%, #000 100%)",
  },
  oldfilm: {
    label: "老电影",
    group: "retro",
    camera: true,
    style: "backdrop-filter: sepia(0.85) contrast(1.45) brightness(0.9) saturate(0.9)",
    build: () => {
      let html =
        `<i style="${FULL}; opacity: 0.55; overflow: hidden">${speckSvg("fec-noise-o", 0.9)}</i>` +
        `<i style="${FULL}; background: radial-gradient(ellipse at center, transparent 45%, rgba(30, 15, 0, 0.75) 100%)"></i>` +
        `<i class="fec-flicker" style="${FULL}; background: #000; opacity: 0"></i>`;
      for (let i = 0; i < 3; i++)
        html += `<i class="fec-scratch" style="position: absolute; top: 0; bottom: 0; left: 50%; width: ${i ? 2 : 3}px; background: linear-gradient(180deg, transparent, rgba(255, 250, 235, 0.55) 15%, rgba(255, 250, 235, 0.35) 80%, transparent); opacity: 0"></i>`;
      for (let i = 0; i < 10; i++) {
        const s = 6 + Math.round(hash(i + 3) * 18);
        html += `<i class="fec-dust" style="position: absolute; left: 0; top: 0; width: ${s}px; height: ${Math.round(s * (0.5 + hash(i) * 0.8))}px; border-radius: 45% 55% 40% 60%; background: rgba(20, 12, 4, 0.8); opacity: 0"></i>`;
      }
      return html;
    },
  },
  grain: { label: "胶片颗粒", group: "retro", style: "mix-blend-mode: overlay; opacity: 0.4", build: () => noiseSvg("fec-noise-f") },
  letterbox: {
    label: "电影宽银幕",
    group: "retro",
    build: () =>
      '<i class="fec-bar" style="position: absolute; left: 0; right: 0; top: 0; height: 0; background: #000"></i><i class="fec-bar" style="position: absolute; left: 0; right: 0; bottom: 0; height: 0; background: #000"></i>',
  },
  bokeh: {
    label: "散景光斑",
    group: "air",
    style: "mix-blend-mode: screen; opacity: 0",
    build: (w) => {
      const colors = ["255, 196, 110", "255, 150, 160", "255, 226, 160", "255, 170, 80", "255, 205, 140"];
      let html = "";
      for (let i = 0; i < 18; i++) {
        const size = Math.round(w * (0.06 + hash(i * 3) * 0.16));
        const c = colors[i % colors.length];
        html += `<i class="fec-bk" style="position: absolute; left: ${Math.round(hash(i * 7 + 1) * 100)}%; top: ${Math.round(hash(i * 5 + 2) * 100)}%; width: ${size}px; height: ${size}px; margin: ${-size / 2}px 0 0 ${-size / 2}px; border-radius: 50%; background: radial-gradient(circle, rgba(${c}, 0.42) 0 40%, rgba(${c}, 0.5) 60%, rgba(${c}, 0) 70%); filter: blur(${Math.round(4 + hash(i * 11) * 14)}px)"></i>`;
      }
      return html;
    },
  },
  snow: {
    label: "飘雪",
    group: "air",
    build: (w) => {
      let html = "";
      for (let i = 0; i < 80; i++) {
        const near = hash(i * 13) ;
        const size = Math.round((w / 1080) * (5 + near * near * 26));
        html += `<i class="fec-flake" data-z="${near.toFixed(2)}" style="position: absolute; left: ${(hash(i * 17 + 4) * 100).toFixed(1)}%; top: 0; width: ${size}px; height: ${size}px; border-radius: 50%; background: radial-gradient(circle, #fff 0 35%, rgba(255, 255, 255, 0.6) 55%, transparent 72%); filter: blur(${near > 0.75 ? Math.round(near * 4) : 0}px); opacity: ${(0.55 + near * 0.45).toFixed(2)}"></i>`;
      }
      return html;
    },
  },
  sparkle: {
    label: "星光闪烁",
    group: "air",
    build: (w) => {
      let html = "";
      for (let i = 0; i < 12; i++) {
        const size = Math.round((w / 1080) * (150 + hash(i * 29) * 230));
        const ray = (rot, len, thick) =>
          `<b style="position: absolute; left: ${50 - len / 2}%; top: 50%; width: ${len}%; height: ${thick}px; margin-top: ${-thick / 2}px; transform: rotate(${rot}deg); background: linear-gradient(90deg, transparent, rgba(255, 245, 220, 0.95), transparent)"></b>`;
        html +=
          `<i class="fec-star" style="position: absolute; left: ${Math.round(hash(i * 37 + 11) * 100)}%; top: ${Math.round(hash(i * 61 + 7) * 100)}%; width: ${size}px; height: ${size}px; margin: ${-size / 2}px 0 0 ${-size / 2}px; opacity: 0; filter: drop-shadow(0 0 6px rgba(255, 230, 170, 0.9))">` +
          ray(0, 100, 4) + ray(90, 100, 4) + ray(45, 44, 2) + ray(-45, 44, 2) +
          `<b style="position: absolute; inset: 30%; border-radius: 50%; background: radial-gradient(circle, #fff 0 14%, rgba(255, 236, 190, 0.7) 30%, transparent 70%)"></b></i>`;
      }
      return html;
    },
  },
};

export async function addEffect(api, { type, start = 0, duration = 2, amount = 1, whole = false } = {}) {
  const fx = EFFECTS[type];
  if (!fx) throw new Error(`特效只能是：${Object.keys(EFFECTS).join(" / ")}`);
  return api.editIndex((doc) => {
    const root = rootOf(doc);
    const length = timedClips(root)
      .filter((el) => !el.hasAttribute("data-fec-bgm") && !el.hasAttribute("data-fec-fx") && el.getAttribute("id") !== "captions")
      .reduce((n, el) => Math.max(n, num(el.getAttribute("data-start")) + num(el.getAttribute("data-duration"), 0)), 0);
    if (length <= 0) throw new Error("时间轴上还没有内容");
    let s = whole ? 0 : round2(Math.max(0, Math.min(Number(start) || 0, length - 0.2)));
    const d = whole ? round2(length) : round2(Math.max(0.2, Math.min(Number(duration) || 2, length - s)));
    const { width, height } = canvasSize(root);
    const el = doc.createElement("div");
    el.setAttribute("id", uniqueId(doc, "effect"));
    el.setAttribute("class", "clip");
    el.setAttribute("data-fec-fx", type);
    el.setAttribute("data-fec-amount", String(round2(Math.min(2, Math.max(0.1, Number(amount) || 1)))));
    el.setAttribute("data-start", String(s));
    el.setAttribute("data-duration", String(d));
    el.setAttribute("data-track-index", String(freeTrack(root, s, s + d)));
    el.setAttribute(
      "style",
      [`position: absolute`, `left: 0`, `top: 0`, `width: ${width}px`, `height: ${height}px`, `pointer-events: none`, `overflow: hidden`, `z-index: 900`, fx.style ?? ""]
        .filter(Boolean)
        .join("; "),
    );
    if (fx.build) el.innerHTML = fx.build(width, height, d);
    if (fx.chain) ensureFxChain(doc);
    root.appendChild(el);
    ensureEffectsScript(doc);
    return { ...describeClip(el), label: fx.label };
  });
}

// ── Text animations (CapCut's 文字动画) ─────────────────────────────────────────
export const TEXT_ANIMATIONS = {
  typewriter: "打字机",
  pop: "弹出",
  rise: "上浮",
  bounce: "弹跳落下",
  blurin: "模糊渐显",
  charpop: "逐字弹出",
  wave: "波浪",
};

/** How a text clip comes in; type "none" removes it. `duration` is the entrance (ignored for wave). */
export async function setTextAnimation(api, { id, type, duration = 0.8 } = {}) {
  if (type !== "none" && !TEXT_ANIMATIONS[type]) throw new Error(`文字动画只能是：${Object.keys(TEXT_ANIMATIONS).join(" / ")} / none`);
  return api.editIndex((doc) => {
    const root = rootOf(doc);
    const targets = id ? [clipById(doc, id).el] : timedClips(root).filter((el) => kindOf(el) === "text");
    if (!targets.length) throw new Error("时间轴上还没有文字");
    for (const el of targets) {
      if (kindOf(el) !== "text") throw new Error(`「${el.getAttribute("id")}」不是文字片段`);
      if (type === "none") el.removeAttribute("data-fec-anim");
      else el.setAttribute("data-fec-anim", `${type} ${round2(Math.min(3, Math.max(0.2, Number(duration) || 0.8)))}`);
    }
    ensureEffectsScript(doc);
    return { clips: targets.map((el) => el.getAttribute("id")), type, label: TEXT_ANIMATIONS[type] ?? "无" };
  });
}

const EFFECTS_SCRIPT = `
(function () {
  // FuturEvoCut effects and text animations.
  var root = document.querySelector("[data-composition-id]");
  var tl = root && window.__timelines && window.__timelines[root.getAttribute("data-composition-id")];
  if (!tl || !window.gsap) return;
  var num = function (el, a) { return parseFloat(el.getAttribute(a)) || 0; };
  // The same "random" numbers on every load, so preview and export agree.
  var rnd = function (i) { var x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x) - 0.5; };
  var steps = function (s, d, every, fn) { var n = Math.min(2000, Math.floor(d / every)); for (var i = 0; i < n; i++) fn(i, s + i * every); };
  var W = root.offsetWidth || 1080, H = root.offsetHeight || 1920;
  var byId = function (id) { return document.getElementById(id); };
  var cM = byId("fec-fxc-m"), cT = byId("fec-fxc-t"), cD = byId("fec-fxc-d"), cR = byId("fec-fxc-r"), cB = byId("fec-fxc-b");
  var split = function (px, t) { if (cR) { tl.set(cR, { attr: { dx: px } }, t); tl.set(cB, { attr: { dx: -px } }, t); } };
  var blur = function (x, y, t) { if (cM) tl.set(cM, { attr: { stdDeviation: x + " " + y } }, t); };
  var resetChain = function (t) { split(0, t); blur(0, 0, t); if (cD) tl.set(cD, { attr: { scale: 0 } }, t); };
  var FX = {
    shake: function (el, s, d, k) {
      var a = 34 * k;
      tl.set(root, { scale: 1 + 0.07 * k }, s);
      var px = 0, py = 0, pr = 0;
      steps(s, d, 1 / 20, function (i, t) {
        var x = rnd(i) * a, y = rnd(i + 99) * a, r = rnd(i + 7) * 1.6 * k;
        tl.fromTo(root, { x: px, y: py, rotation: pr }, { x: x, y: y, rotation: r, duration: 1 / 20, ease: "sine.inOut", immediateRender: false }, t);
        px = x; py = y; pr = r;
        blur(Math.abs(x) * 0.12, Math.abs(y) * 0.12, t);
      });
      tl.set(root, { x: 0, y: 0, rotation: 0, scale: 1 }, s + d);
      resetChain(s + d);
    },
    pulse: function (el, s, d, k) {
      steps(s, d, 0.85, function (i, t) {
        var A = 1 + 0.075 * k, B = 1 + 0.015 * k, C = 1 + 0.05 * k, no = { immediateRender: false };
        tl.fromTo(root, { scale: 1 }, Object.assign({ scale: A, duration: 0.07, ease: "power2.out" }, no), t);
        tl.fromTo(root, { scale: A }, Object.assign({ scale: B, duration: 0.1, ease: "power1.in" }, no), t + 0.07);
        tl.fromTo(root, { scale: B }, Object.assign({ scale: C, duration: 0.06, ease: "power2.out" }, no), t + 0.17);
        tl.fromTo(root, { scale: C }, Object.assign({ scale: 1, duration: 0.3, ease: "power2.inOut" }, no), t + 0.23);
      });
      tl.set(root, { scale: 1 }, s + d);
    },
    zoomin: function (el, s, d, k) {
      var back = d > 1.2 ? 0.35 : 0;
      tl.fromTo(root, { scale: 1 }, { scale: 1 + 0.22 * k, duration: d - back, ease: "sine.inOut", immediateRender: false }, s);
      if (back) tl.fromTo(root, { scale: 1 + 0.22 * k }, { scale: 1, duration: back, ease: "power2.inOut", immediateRender: false }, s + d - back);
      tl.set(root, { scale: 1 }, s + d);
    },
    impact: function (el, s, d, k) {
      var e = Math.min(d, 0.45);
      tl.fromTo(root, { scale: 1 + 0.22 * k }, { scale: 1, duration: e, ease: "expo.out", immediateRender: false }, s);
      tl.fromTo(el, { opacity: Math.min(1, 0.85 * k) }, { opacity: 0, duration: e * 0.8, ease: "power2.out", immediateRender: false }, s);
      for (var i = 0; i < 8; i++) { var p = 1 - i / 8; split(Math.round(22 * k * p * p), s + (e * i) / 8); blur(10 * k * p * p, 10 * k * p * p, s + (e * i) / 8); }
      resetChain(s + e);
      tl.set(root, { scale: 1 }, s + d);
    },
    glitch: function (el, s, d, k) {
      var bars = el.querySelectorAll(".fec-gb");
      split(Math.round(3 * k), s);
      tl.set(root, { scale: 1.035 }, s);
      steps(s, d, 0.55, function (i, t) {
        var n = 3 + Math.floor((rnd(i * 3) + 0.5) * 4);
        for (var j = 0; j < n; j++) {
          var tt = t + j * 0.045;
          if (cT) tl.set(cT, { attr: { seed: 1 + i * 10 + j } }, tt);
          if (cD) tl.set(cD, { attr: { scale: Math.round((90 + Math.abs(rnd(i + j * 5)) * 260) * k) } }, tt);
          split(Math.round((8 + Math.abs(rnd(i * 7 + j)) * 30) * k), tt);
          tl.set(root, { x: rnd(i * 5 + j) * 30 * k, scale: 1.12 + 0.08 * k }, tt);
          bars.forEach(function (b, m) {
            var on = rnd(i * 11 + j * 3 + m) > 0.1;
            tl.set(b, { opacity: on ? 0.9 : 0, top: (rnd(i + j * 13 + m * 7) + 0.5) * 100 + "%", height: (0.4 + Math.abs(rnd(m + j + i * 2)) * 5) + "%" }, tt);
          });
        }
        var end = t + n * 0.045;
        tl.set(bars, { opacity: 0 }, end);
        if (cD) tl.set(cD, { attr: { scale: 0 } }, end);
        split(Math.round(3 * k), end);
        tl.set(root, { x: 0, scale: 1.035 }, end);
      });
      tl.set(bars, { opacity: 0 }, s + d);
      tl.set(root, { x: 0, scale: 1 }, s + d);
      resetChain(s + d);
    },
    rgbsplit: function (el, s, d, k) {
      tl.set(root, { scale: 1.035 }, s);
      steps(s, d, 1 / 15, function (i, t) { split(Math.round((7 + 7 * Math.sin(i * 0.7)) * k + 3), t); });
      tl.set(root, { scale: 1 }, s + d);
      resetChain(s + d);
    },
    vhs: function (el, s, d, k) {
      var band = el.querySelector(".fec-vhs-band");
      if (band) tl.fromTo(band, { top: "-12%" }, { top: "108%", duration: Math.max(0.8, Math.min(d, 2.5)), ease: "none", repeat: Math.max(0, Math.floor(d / 2.5) - 1), immediateRender: false }, s);
      tl.set(root, { scale: 1.025 }, s);
      steps(s, d, 1 / 12, function (i, t) { split(Math.round((4 + Math.abs(rnd(i)) * 3) * k), t); tl.set(root, { x: rnd(i) * 4 * k }, t); });
      tl.set(root, { scale: 1 }, s + d);
      el.querySelectorAll(".fec-tc").forEach(function (tc, i) { if (i) { tl.set(tc, { opacity: 1 }, s + i); tl.set(tc.previousSibling, { opacity: 0 }, s + i); } });
      tl.set(root, { x: 0 }, s + d);
      resetChain(s + d);
    },
    flash: function (el, s, d, k) {
      var every = d < 1 ? d : 0.75;
      steps(s, d, every, function (i, t) {
        tl.fromTo(el, { opacity: 0 }, { opacity: Math.min(1, 0.95 * k), duration: 0.05, ease: "none", immediateRender: false }, t);
        tl.to(el, { opacity: 0, duration: Math.min(0.45, every - 0.06), ease: "power2.out" }, t + 0.05);
      });
    },
    lightleak: function (el, s, d, k) {
      var e = Math.min(0.8, d / 3);
      tl.fromTo(el, { opacity: 0 }, { opacity: Math.min(1, k), duration: e, ease: "sine.out", immediateRender: false }, s);
      tl.to(el, { opacity: 0, duration: e, ease: "sine.in" }, s + d - e);
      el.querySelectorAll(".fec-leak").forEach(function (b, i) {
        tl.fromTo(b, { x: -W * 0.15 * (i % 2 ? -1 : 1), y: H * 0.05 * i, scale: 0.85 }, { x: W * 0.25 * (i % 2 ? -1 : 1), y: -H * 0.08, scale: 1.2, duration: d, ease: "sine.inOut", immediateRender: false }, s);
      });
    },
    bloom: function (el, s, d, k) {
      var e = Math.min(0.6, d / 3);
      tl.fromTo(el, { opacity: 0 }, { opacity: Math.min(1, 0.6 * k), duration: e, ease: "sine.out", immediateRender: false }, s);
      tl.to(el, { opacity: 0, duration: e, ease: "sine.in" }, s + d - e);
    },
    lensflare: function (el, s, d, k) {
      var e = Math.min(0.6, d / 3), cx = W / 2, cy = H / 2;
      tl.fromTo(el, { opacity: 0 }, { opacity: Math.min(1, 0.95 * k), duration: e, ease: "sine.out", immediateRender: false }, s);
      tl.to(el, { opacity: 0, duration: e, ease: "sine.in" }, s + d - e);
      var sx0 = W * 0.12, sy0 = H * 0.2, sx1 = W * 0.88, sy1 = H * 0.27;
      var f = [0.45, -0.25, -0.6, -1.0];
      el.querySelectorAll(".fec-lf").forEach(function (n) {
        var w = n.offsetWidth || 0, h = n.offsetHeight || 0;
        var pos = function (sx, sy) {
          if (n.classList.contains("fec-lf-ghost")) { var g = f[Array.prototype.indexOf.call(el.querySelectorAll(".fec-lf-ghost"), n)]; return { x: cx + (sx - cx) * g - w / 2, y: cy + (sy - cy) * g - h / 2 }; }
          return { x: sx - w / 2, y: sy - h / 2 };
        };
        var a = pos(sx0, sy0), b = pos(sx1, sy1);
        tl.fromTo(n, { x: a.x, y: a.y }, { x: b.x, y: b.y, duration: d, ease: "sine.inOut", immediateRender: false }, s);
      });
    },
    vignette: function (el, s, d, k) {
      var e = Math.min(0.4, d / 4);
      tl.fromTo(el, { opacity: 0 }, { opacity: Math.min(1, 0.85 * k), duration: e, immediateRender: false }, s);
      tl.to(el, { opacity: 0, duration: e }, s + d - e);
    },
    oldfilm: function (el, s, d, k) {
      var noise = el.querySelector(".fec-noise"), flick = el.querySelector(".fec-flicker");
      var scratches = el.querySelectorAll(".fec-scratch"), dust = el.querySelectorAll(".fec-dust");
      steps(s, d, 1 / 12, function (i, t) {
        if (noise) tl.set(noise, { x: Math.round(rnd(i) * 80), y: Math.round(rnd(i + 50) * 80) }, t);
        if (flick) tl.set(flick, { opacity: Math.max(0, (0.06 + rnd(i + 3) * 0.1) * k) }, t);
        tl.set(root, { y: Math.round(rnd(i + 17) * 3 * k) }, t);
        scratches.forEach(function (sc, m) { var on = rnd(i * 3 + m * 31) > 0.15 - m * 0.1; tl.set(sc, { opacity: on ? 0.8 : 0, left: (rnd(i * 2 + m * 13) + 0.5) * 100 + "%" }, t); });
        dust.forEach(function (ds, m) { var on = rnd(i * 5 + m * 17) > 0.25; tl.set(ds, { opacity: on ? 0.85 : 0, x: (rnd(i + m * 7) + 0.5) * W, y: (rnd(i * 3 + m) + 0.5) * H, rotation: rnd(i + m) * 180 }, t); });
      });
      tl.set(root, { y: 0 }, s + d);
    },
    grain: function (el, s, d, k) {
      tl.set(el, { opacity: Math.min(0.9, 0.4 * k) }, s);
      var noise = el.querySelector(".fec-noise");
      if (noise) steps(s, d, 1 / 24, function (i, t) { tl.set(noise, { x: Math.round(rnd(i) * 80), y: Math.round(rnd(i + 50) * 80) }, t); });
    },
    letterbox: function (el, s, d, k) {
      var bars = el.querySelectorAll(".fec-bar"), h = (12 * Math.min(1.5, k)) + "%";
      var e = Math.min(0.6, d / 3);
      tl.fromTo(bars, { height: "0%" }, { height: h, duration: e, ease: "power2.out", immediateRender: false }, s);
      tl.to(bars, { height: "0%", duration: e, ease: "power2.in" }, s + d - e);
    },
    bokeh: function (el, s, d, k) {
      var e = Math.min(0.8, d / 3);
      tl.fromTo(el, { opacity: 0 }, { opacity: Math.min(1, 0.9 * k), duration: e, ease: "sine.out", immediateRender: false }, s);
      tl.to(el, { opacity: 0, duration: e, ease: "sine.in" }, s + d - e);
      el.querySelectorAll(".fec-bk").forEach(function (b, i) {
        tl.fromTo(b, { y: 0, x: 0, scale: 0.9 }, { y: -H * (0.04 + Math.abs(rnd(i)) * 0.1) * d / 3, x: rnd(i + 4) * W * 0.05, scale: 1.1, duration: d, ease: "sine.inOut", immediateRender: false }, s);
        tl.fromTo(b, { opacity: 0.35 }, { opacity: 1, duration: 0.9 + Math.abs(rnd(i * 3)) * 1.2, yoyo: true, repeat: Math.max(1, Math.ceil(d / 1.2)), ease: "sine.inOut", immediateRender: false }, s);
      });
    },
    snow: function (el, s, d, k) {
      var e = Math.min(0.6, d / 3);
      tl.fromTo(el, { opacity: 0 }, { opacity: Math.min(1, k), duration: e, immediateRender: false }, s);
      tl.to(el, { opacity: 0, duration: e }, s + d - e);
      var top = -H * 0.04, bottom = H * 1.04;
      el.querySelectorAll(".fec-flake").forEach(function (f, i) {
        var z = parseFloat(f.getAttribute("data-z")) || 0.5;
        var speed = H * (0.08 + z * 0.22) * Math.max(0.6, k), y = top + (rnd(i * 3) + 0.5) * (bottom - top), t = s;
        tl.set(f, { y: y }, s);
        for (var guard = 0; t < s + d && guard < 200; guard++) {
          var dur = (bottom - y) / speed;
          tl.fromTo(f, { y: y }, { y: bottom, duration: dur, ease: "none", immediateRender: false }, t);
          t += dur; y = top;
        }
        var sway = 1.5 + Math.abs(rnd(i)) * 2;
        var amp = W * 0.015 * (1 + z) * (rnd(i + 9) > 0 ? 1 : -1);
        tl.fromTo(f, { x: -amp }, { x: amp, duration: sway, yoyo: true, repeat: Math.max(1, Math.ceil(d / sway)), ease: "sine.inOut", immediateRender: false }, s);
      });
    },
    sparkle: function (el, s, d, k) {
      el.querySelectorAll(".fec-star").forEach(function (star, i) {
        var off = Math.abs(rnd(i * 7)) * 1.2;
        steps(s + off, d - off, 1.1 + Math.abs(rnd(i)) * 0.6, function (j, t) {
          tl.fromTo(star, { opacity: 0, scale: 0.2, rotation: -15 }, { opacity: Math.min(1, k), scale: 1, rotation: 10, duration: 0.35, ease: "sine.out", immediateRender: false }, t);
          tl.to(star, { opacity: 0, scale: 0.4, rotation: 30, duration: 0.4, ease: "sine.in" }, t + 0.35);
        });
      });
    }
  };
  var CHAIN = { shake: 1, impact: 1, glitch: 1, rgbsplit: 1, vhs: 1 };
  var spans = [];
  root.querySelectorAll("[data-fec-fx]").forEach(function (el) {
    if (CHAIN[el.getAttribute("data-fec-fx")]) spans.push([num(el, "data-start"), num(el, "data-start") + num(el, "data-duration")]);
  });
  if (spans.length && byId("fec-fxc")) {
    // The chain filter is on only while one of its effects runs.
    tl.set(root, { filter: "none" }, 0);
    spans.sort(function (a, b) { return a[0] - b[0]; });
    var cur = spans[0].slice();
    spans.slice(1).concat([[Infinity, Infinity]]).forEach(function (sp) {
      if (sp[0] <= cur[1]) { cur[1] = Math.max(cur[1], sp[1]); return; }
      tl.set(root, { filter: "url(#fec-fxc)" }, cur[0]);
      tl.set(root, { filter: "none" }, cur[1]);
      cur = sp.slice();
    });
  }
  root.querySelectorAll("[data-fec-fx]").forEach(function (el) {
    var f = FX[el.getAttribute("data-fec-fx")];
    var d = num(el, "data-duration");
    // Never at a negative time: GSAP would shift the whole timeline to make room.
    if (f && d > 0) f(el, Math.max(0, num(el, "data-start")), d, parseFloat(el.getAttribute("data-fec-amount")) || 1);
  });
  // Text: split into letters where the animation needs them.
  var letters = function (el) {
    if (el.getAttribute("data-fec-split") !== "1") {
      var text = el.textContent;
      el.textContent = "";
      Array.from(text).forEach(function (ch) {
        var sp = document.createElement("span");
        sp.className = "fec-ch";
        sp.style.display = "inline-block";
        sp.style.whiteSpace = "pre";
        sp.textContent = ch;
        el.appendChild(sp);
      });
      el.setAttribute("data-fec-split", "1");
    }
    return el.querySelectorAll(".fec-ch");
  };
  var ANIM = {
    typewriter: function (el, s, d) { var ch = letters(el); tl.set(ch, { opacity: 0 }, 0); ch.forEach(function (c, i) { tl.set(c, { opacity: 1 }, s + (i * d) / ch.length); }); },
    pop: function (el, s, d) { tl.fromTo(el, { scale: 0, opacity: 0 }, { scale: 1, opacity: 1, duration: d, ease: "back.out(2.4)", immediateRender: false }, s); },
    rise: function (el, s, d) { tl.fromTo(el, { y: 90, opacity: 0 }, { y: 0, opacity: 1, duration: d, ease: "power3.out", immediateRender: false }, s); },
    bounce: function (el, s, d) { tl.fromTo(el, { y: -400, opacity: 0 }, { y: 0, opacity: 1, duration: d * 1.4, ease: "bounce.out", immediateRender: false }, s); },
    blurin: function (el, s, d) { tl.fromTo(el, { opacity: 0, filter: "blur(24px)" }, { opacity: 1, filter: "blur(0px)", duration: d, ease: "power2.out", immediateRender: false }, s); },
    charpop: function (el, s, d) {
      var ch = letters(el);
      tl.set(ch, { scale: 0, opacity: 0 }, s);
      tl.fromTo(ch, { scale: 0, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.3, ease: "back.out(3)", stagger: Math.max(0.02, (d - 0.3) / ch.length), immediateRender: false }, s);
    },
    wave: function (el, s, d, dur) {
      var ch = letters(el);
      var n = Math.max(1, Math.floor(dur / 0.4) - 1);
      tl.fromTo(ch, { y: 0 }, { y: -24, duration: 0.35, ease: "sine.inOut", yoyo: true, repeat: n, stagger: 0.06, immediateRender: false }, s);
    }
  };
  root.querySelectorAll("[data-fec-anim]").forEach(function (el) {
    var v = (el.getAttribute("data-fec-anim") || "").split(" ");
    var f = ANIM[v[0]];
    var dur = num(el, "data-duration");
    if (f && dur > 0) f(el, num(el, "data-start"), Math.min(parseFloat(v[1]) || 0.8, dur), dur);
  });
})();
`;

function ensureEffectsScript(doc) {
  const old = doc.getElementById("fec-effects");
  if (old) {
    if (old.textContent !== EFFECTS_SCRIPT) old.textContent = EFFECTS_SCRIPT;
    return;
  }
  const script = doc.createElement("script");
  script.setAttribute("id", "fec-effects");
  script.textContent = EFFECTS_SCRIPT;
  doc.body.appendChild(script);
}

/** The music under the video, or null. */
export async function getBackgroundMusic(api) {
  const { content } = await api.readText("index.html");
  const found = musicClips(rootOf(parseSourceDocument(content).document));
  if (!found.length) return null;
  const el = found[0];
  return {
    src: el.getAttribute("src"),
    volume: num(el.getAttribute("data-volume"), 0.3),
    duck: el.getAttribute("data-fec-bgm") === "duck",
    clips: found.map((e) => e.getAttribute("id")),
  };
}

/** For the deck's swatches: each filter at full strength, with the colour matrices they use. */
export function filterPreviews() {
  let defs = "";
  const items = Object.entries(FILTERS).map(([key, f]) => {
    const parts = [];
    if (f.matrix) {
      defs += filterMarkup(`fecp-${key}`, f.matrix);
      parts.push(`url(#fecp-${key})`);
    }
    for (const [fn, v] of f.css ?? []) parts.push(`${fn}(${v})`);
    return { key, label: f.label, css: parts.join(" ") };
  });
  return { defs, items };
}

// ── Preview frames for the deck's swatches ───────────────────────────────────
const frameCache = new Map();

/** One still from a media file, small, as a JPEG data URL (no filters or effects). */
async function stillOf(absPath, seconds) {
  const key = `${absPath}|${seconds ?? "img"}`;
  if (frameCache.has(key)) return frameCache.get(key);
  const args = ["-v", "error"];
  if (seconds !== null) args.push("-ss", String(Math.max(0, seconds)));
  args.push("-i", absPath, "-frames:v", "1", "-vf", "scale=-2:400", "-q:v", "4", "-f", "image2", "-c:v", "mjpeg", "pipe:1");
  const { stdout } = await execFileAsync("ffmpeg", args, { encoding: "buffer", maxBuffer: 8 * 1024 * 1024, timeout: 20_000 });
  const url = stdout.length ? `data:image/jpeg;base64,${stdout.toString("base64")}` : null;
  if (frameCache.size > 40) frameCache.clear();
  frameCache.set(key, url);
  return url;
}

/**
 * Two stills for previews: the shot at the playhead (a) and another shot (b, for
 * transitions). Taken from the source files, so they show the footage untouched.
 */
export async function previewFrames(api, at = 0) {
  const shots = shotsOf(await readRoot(api));
  if (!shots.length) return { a: null, b: null };
  const pick = shots.find((el) => logical(el).start <= at && at < logical(el).end) ?? shots[0];
  const other =
    shots.find((el) => el !== pick && el.getAttribute("src") !== pick.getAttribute("src")) ?? shots.find((el) => el !== pick) ?? pick;
  const grab = (el, t) => {
    const l = logical(el);
    const seconds = kindOf(el) === "image" ? null : l.mediaStart + Math.min(Math.max(0, t - l.start), Math.max(0, l.duration - 0.05)) * l.rate;
    return stillOf(api.inside(el.getAttribute("src")), seconds).catch(() => null);
  };
  const a = await grab(pick, pick === shots.find((el) => logical(el).start <= at && at < logical(el).end) ? at : logical(pick).start + logical(pick).duration * 0.4);
  const b = await grab(other, other === pick ? logical(pick).start + logical(pick).duration * 0.85 : logical(other).start + logical(other).duration * 0.4);
  return { a, b };
}

// ── Picture: position, scale, rotation, flip, crop, opacity, keyframes ─────────
// Placement uses CSS's own translate / rotate / scale properties driven by CSS
// variables, so it never fights the `transform` that transitions, effects and clip
// animations tween; keyframes tween the variables. Crop is object-view-box, which
// leaves clip-path to the wipe transitions.
const TF_DEFAULT = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false, crop: [0, 0, 0, 0], fit: "contain" };
const KF_KEYS = ["x", "y", "scale", "rotation", "opacity"];
const PLACED = new Set(["video", "image", "text"]);

function readTf(el) {
  let tf = {};
  try {
    tf = JSON.parse(el.getAttribute("data-fec-tf") || "{}");
  } catch {}
  return { ...TF_DEFAULT, ...tf, crop: Array.isArray(tf.crop) && tf.crop.length === 4 ? tf.crop.map(Number) : [0, 0, 0, 0] };
}

function readKf(el) {
  try {
    const kf = JSON.parse(el.getAttribute("data-fec-kf") || "[]");
    return Array.isArray(kf) ? kf.filter((k) => Number.isFinite(k.t)).sort((a, b) => a.t - b.t) : [];
  } catch {
    return [];
  }
}

/** Values at clip-local time t: straight lines between keyframes, held at the ends. */
function valueAt(tf, kf, t) {
  const base = Object.fromEntries(KF_KEYS.map((k) => [k, tf[k]]));
  if (!kf.length) return base;
  const pick = (k) => ({ ...base, ...Object.fromEntries(KF_KEYS.filter((n) => k[n] !== undefined).map((n) => [n, k[n]])) });
  if (t <= kf[0].t) return pick(kf[0]);
  if (t >= kf[kf.length - 1].t) return pick(kf[kf.length - 1]);
  const i = kf.findIndex((k) => k.t > t);
  const a = pick(kf[i - 1]);
  const b = pick(kf[i]);
  const u = (t - kf[i - 1].t) / (kf[i].t - kf[i - 1].t);
  return Object.fromEntries(KF_KEYS.map((n) => [n, round2(a[n] + (b[n] - a[n]) * u)]));
}

/** Set declarations on an inline style (internal names only, no checks). */
function setDecls(styleText, decls) {
  const map = new Map();
  for (const part of String(styleText ?? "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) map.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  for (const [k, v] of Object.entries(decls)) {
    if (v === null || v === undefined || v === "") map.delete(k);
    else map.set(k, String(v));
  }
  return [...map].map(([k, v]) => `${k}: ${v}`).join("; ");
}

function writeTf(el, tf, kf) {
  const isDefault = (k) => JSON.stringify(tf[k]) === JSON.stringify(TF_DEFAULT[k]);
  const stored = Object.fromEntries(Object.keys(TF_DEFAULT).filter((k) => !isDefault(k)).map((k) => [k, tf[k]]));
  if (Object.keys(stored).length) el.setAttribute("data-fec-tf", JSON.stringify(stored));
  else el.removeAttribute("data-fec-tf");
  if (kf.length) el.setAttribute("data-fec-kf", JSON.stringify(kf));
  else el.removeAttribute("data-fec-kf");
  const start = kf.length ? valueAt(tf, kf, 0) : tf;
  const moved = kf.length || Object.keys(stored).some((k) => k !== "fit" && k !== "crop");
  const media = kindOf(el) === "video" || kindOf(el) === "image";
  const [ct, cr, cb, cl] = tf.crop;
  el.setAttribute(
    "style",
    setDecls(el.getAttribute("style"), {
      "--fec-x": moved ? round2(start.x) : null,
      "--fec-y": moved ? round2(start.y) : null,
      "--fec-s": moved ? round2(start.scale) : null,
      "--fec-r": moved ? round2(start.rotation) : null,
      "--fec-o": moved ? round2(start.opacity) : null,
      translate: moved ? "calc(var(--fec-x) * 1px) calc(var(--fec-y) * 1px)" : null,
      rotate: moved ? "calc(var(--fec-r) * 1deg)" : null,
      scale: moved ? `calc(var(--fec-s) * ${tf.flipH ? -1 : 1}) calc(var(--fec-s) * ${tf.flipV ? -1 : 1})` : null,
      opacity: moved ? "var(--fec-o)" : null,
      "object-fit": media ? (tf.fit === "cover" ? "cover" : "contain") : undefined,
      "object-view-box": media && (ct || cr || cb || cl) ? `inset(${ct}% ${cr}% ${cb}% ${cl}%)` : null,
    }),
  );
  ensureMotionScript(el.ownerDocument);
}

/** Keyframes of a clip that now starts `by` seconds later in its media: the picture at its new start is kept. */
function shiftKeyframes(el, by) {
  const tf = readTf(el);
  const kf = readKf(el);
  const dur = num(el.getAttribute("data-duration"), 0);
  const first = { t: 0, ...valueAt(tf, kf, by) };
  const rest = kf.map((k) => ({ ...k, t: round2(k.t - by) })).filter((k) => k.t > 0.04 && k.t <= dur + 0.001);
  const next = rest.length ? [first, ...rest] : [];
  if (!next.length) Object.assign(tf, valueAt(tf, kf, by));
  writeTf(el, tf, next);
}

function placedClip(doc, id) {
  const { root, el } = clipById(doc, id);
  const kind = kindOf(el);
  if (!PLACED.has(kind)) throw new Error("只有视频、图片和文字片段能调整画面");
  return { root, el, kind };
}

function motionOf(el, at) {
  const tf = readTf(el);
  const kf = readKf(el);
  const local = at === undefined ? 0 : Math.max(0, at - num(el.getAttribute("data-start")));
  return { ...tf, keyframes: kf, now: valueAt(tf, kf, local) };
}

/**
 * Change where a clip sits and how it looks: x / y (pixels from centre), scale
 * (1 = fit), rotation (degrees), opacity (0–1), flipH, flipV, crop [top, right,
 * bottom, left] in %, fit ("contain" | "cover"). Once a clip has keyframes, or with
 * keyframe: true, x / y / scale / rotation / opacity are keyed at timeline time `at`.
 */
export async function setClipTransform(api, { id, at, keyframe = false, ...changes } = {}) {
  return api.editIndex((doc) => {
    const { el, kind } = placedClip(doc, id);
    const tf = readTf(el);
    let kf = readKf(el);
    for (const k of ["flipH", "flipV"]) if (changes[k] !== undefined) tf[k] = Boolean(changes[k]);
    if (changes.crop !== undefined) {
      if (kind === "text") throw new Error("文字不能裁剪");
      const c = (Array.isArray(changes.crop) ? changes.crop : []).map((v) => Math.min(45, Math.max(0, Number(v) || 0)));
      if (c.length !== 4) throw new Error("crop 要是 [上, 右, 下, 左] 四个百分比");
      tf.crop = c.map(round2);
    }
    if (changes.fit !== undefined) tf.fit = changes.fit === "cover" ? "cover" : "contain";
    const values = {};
    for (const k of KF_KEYS) {
      if (changes[k] === undefined) continue;
      let v = Number(changes[k]);
      if (!Number.isFinite(v)) throw new Error(`${k} 要是数字`);
      if (k === "scale") v = Math.min(5, Math.max(0.05, v));
      if (k === "opacity") v = Math.min(1, Math.max(0, v));
      values[k] = round2(v);
    }
    if (Object.keys(values).length || keyframe) {
      if (kf.length || keyframe) {
        const start = num(el.getAttribute("data-start"));
        const dur = num(el.getAttribute("data-duration"), 0);
        const t = round2(Math.min(dur, Math.max(0, Number(at ?? start) - start)));
        const merged = { ...valueAt(tf, kf, t), ...values };
        kf = kf.filter((k) => Math.abs(k.t - t) > 0.04);
        kf.push({ t, ...merged });
        kf.sort((a, b) => a.t - b.t);
      } else Object.assign(tf, values);
    }
    writeTf(el, tf, kf);
    return { id, ...motionOf(el, at) };
  });
}

/** Take a keyframe off (the one nearest `at`, within 0.1 s), or all of them with all: true. */
export async function removeKeyframe(api, { id, at, all = false } = {}) {
  return api.editIndex((doc) => {
    const { el } = placedClip(doc, id);
    const tf = readTf(el);
    let kf = readKf(el);
    if (all) {
      // Keep the picture where the first keyframe had it.
      if (kf.length) Object.assign(tf, valueAt(tf, kf, 0));
      kf = [];
    } else {
      const t = Number(at) - num(el.getAttribute("data-start"));
      const near = kf.reduce((best, k) => (Math.abs(k.t - t) < Math.abs((best?.t ?? Infinity) - t) ? k : best), null);
      if (!near || Math.abs(near.t - t) > 0.1) throw new Error("播放头这里没有关键帧");
      kf = kf.filter((k) => k !== near);
      if (kf.length === 1) {
        Object.assign(tf, valueAt(tf, kf, 0));
        kf = [];
      }
    }
    writeTf(el, tf, kf);
    return { id, ...motionOf(el, at) };
  });
}

/** Where a clip is placed, its keyframes and its values at timeline time `at`. */
export async function getClipMotion(api, { id, at } = {}) {
  const { content } = await api.readText("index.html");
  const doc = parseSourceDocument(content).document;
  const { el, kind } = placedClip(doc, id);
  return {
    id,
    kind,
    start: num(el.getAttribute("data-start")),
    duration: num(el.getAttribute("data-duration"), 0),
    ...motionOf(el, at),
    animation: {
      in: el.getAttribute("data-fec-cin") || null,
      out: el.getAttribute("data-fec-cout") || null,
      combo: el.getAttribute("data-fec-ccombo") || null,
    },
    background: el.getAttribute("data-fec-bg") || null,
    reversed: el.hasAttribute("data-fec-rev"),
    pip: el.hasAttribute("data-fec-pip"),
  };
}

// ── Clip animations (CapCut's 动画: 入场 / 出场 / 组合) ────────────────────────
export const CLIP_ANIMATIONS = {
  in: {
    fade: "渐显", zoomin: "放大", zoomout: "缩小", slideleft: "向左滑入", slideright: "向右滑入",
    slideup: "向上滑入", slidedown: "向下滑入", spin: "旋转进入", bounce: "弹入", blur: "模糊渐显", swing: "摇摆进入",
  },
  out: {
    fade: "渐隐", zoomin: "放大消失", zoomout: "缩小消失", slideleft: "向左滑出", slideright: "向右滑出",
    slideup: "向上滑出", slidedown: "向下滑出", spin: "旋转消失", blur: "模糊消失",
  },
  combo: { breathe: "呼吸", swing: "摇摆", wobble: "晃动", spinloop: "旋转", float: "漂浮" },
};

export async function setClipAnimation(api, { id, side = "in", type, duration } = {}) {
  if (!CLIP_ANIMATIONS[side]) throw new Error("side 只能是 in / out / combo");
  return api.editIndex((doc) => {
    const ids = id ? [id] : null;
    const { root } = rootOfDoc(doc);
    const els = ids ? [placedClip(doc, id).el] : timedClips(root).filter((el) => PLACED.has(kindOf(el)) && !el.hasAttribute("data-fec-pip"));
    const attr = { in: "data-fec-cin", out: "data-fec-cout", combo: "data-fec-ccombo" }[side];
    for (const el of els) {
      if (!type || type === "none") {
        el.removeAttribute(attr);
        continue;
      }
      if (!CLIP_ANIMATIONS[side][type]) throw new Error(`${side} 动画只能是：${Object.keys(CLIP_ANIMATIONS[side]).join(" / ")}`);
      const len = num(el.getAttribute("data-duration"), 0);
      const d = side === "combo" ? 0 : round2(Math.min(Number(duration) || 0.5, Math.max(0.1, len / 2)));
      el.setAttribute(attr, side === "combo" ? type : `${type} ${d}`);
      // Like CapCut: a combo replaces in/out, and in/out replace a combo.
      if (side === "combo") ["data-fec-cin", "data-fec-cout"].forEach((a) => el.removeAttribute(a));
      else el.removeAttribute("data-fec-ccombo");
    }
    ensureMotionScript(doc);
    return { clips: els.map((el) => el.getAttribute("id")), side, type: type || "none" };
  });
}

function rootOfDoc(doc) {
  return { root: rootOf(doc) };
}

const MOTION_SCRIPT = `
(function () {
  // FuturEvoCut keyframes and clip animations.
  var root = document.querySelector("[data-composition-id]");
  var tl = root && window.__timelines && window.__timelines[root.getAttribute("data-composition-id")];
  if (!tl || !window.gsap) return;
  var num = function (el, a) { return parseFloat(el.getAttribute(a)) || 0; };
  var V = function (k) { return { "--fec-x": k.x, "--fec-y": k.y, "--fec-s": k.scale, "--fec-r": k.rotation, "--fec-o": k.opacity }; };
  var BASE = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };
  root.querySelectorAll("[data-fec-kf]").forEach(function (el) {
    var kf, tf = {};
    try { kf = JSON.parse(el.getAttribute("data-fec-kf")); tf = JSON.parse(el.getAttribute("data-fec-tf") || "{}"); } catch (e) { return; }
    if (!kf || kf.length < 2) return;
    var s = Math.max(0, num(el, "data-start"));
    var full = kf.map(function (k) { var o = {}; for (var n in BASE) o[n] = k[n] !== undefined ? k[n] : (tf[n] !== undefined ? tf[n] : BASE[n]); o.t = k.t; return o; });
    tl.set(el, V(full[0]), s);
    for (var i = 1; i < full.length; i++) {
      var to = V(full[i]); to.duration = Math.max(0.01, full[i].t - full[i - 1].t); to.ease = "none"; to.immediateRender = false;
      tl.fromTo(el, V(full[i - 1]), to, s + full[i - 1].t);
    }
  });
  var blurOf = function (el, px) { return ((el.getAttribute("data-fec-filter") || "") + " blur(" + px + "px)").trim(); };
  var IN = {
    fade: [{ opacity: 0 }], zoomin: [{ scale: 0.3, opacity: 0 }], zoomout: [{ scale: 1.7, opacity: 0 }],
    slideleft: [{ xPercent: 100 }], slideright: [{ xPercent: -100 }], slideup: [{ yPercent: 100 }], slidedown: [{ yPercent: -100 }],
    spin: [{ rotation: -200, scale: 0.2, opacity: 0 }], bounce: [{ scale: 0.2, opacity: 0 }, "back.out(2.4)"],
    swing: [{ rotation: -30, opacity: 0, transformOrigin: "50% 0%" }, "elastic.out(1, 0.45)"], blur: [{ opacity: 0 }, null, 30]
  };
  var OUT = {
    fade: [{ opacity: 0 }], zoomin: [{ scale: 1.7, opacity: 0 }], zoomout: [{ scale: 0.3, opacity: 0 }],
    slideleft: [{ xPercent: -100 }], slideright: [{ xPercent: 100 }], slideup: [{ yPercent: -100 }], slidedown: [{ yPercent: 100 }],
    spin: [{ rotation: 200, scale: 0.2, opacity: 0 }], blur: [{ opacity: 0 }, null, 30]
  };
  var still = function (v) { var o = {}; for (var k in v) { if (k === "transformOrigin") continue; o[k] = k === "opacity" || k === "scale" ? 1 : 0; } return o; };
  var parse = function (el, a) { var v = (el.getAttribute(a) || "").split(" "); return { type: v[0], d: parseFloat(v[1]) || 0.5 }; };
  root.querySelectorAll("[data-fec-cin], [data-fec-cout], [data-fec-ccombo]").forEach(function (el) {
    var s = Math.max(0, num(el, "data-start")), len = num(el, "data-duration"), e = s + len;
    if (!(len > 0)) return;
    var a = parse(el, "data-fec-cin"), A = IN[a.type];
    if (A) {
      var from = Object.assign({}, A[0]), to = still(A[0]);
      if (A[2]) { from.filter = blurOf(el, A[2]); to.filter = blurOf(el, 0); }
      to.duration = Math.min(a.d, len); to.ease = A[1] || "power3.out"; to.immediateRender = false;
      if (from.transformOrigin) { tl.set(el, { transformOrigin: from.transformOrigin }, s); delete from.transformOrigin; }
      tl.fromTo(el, from, to, s);
    }
    var b = parse(el, "data-fec-cout"), B = OUT[b.type];
    if (B) {
      var d = Math.min(b.d, len), end = Object.assign({}, B[0]), start = still(B[0]);
      if (B[2]) { start.filter = blurOf(el, 0); end.filter = blurOf(el, B[2]); }
      end.duration = d; end.ease = "power2.in"; end.immediateRender = false;
      tl.fromTo(el, start, end, e - d);
    }
    var c = el.getAttribute("data-fec-ccombo");
    var n = function (p) { return Math.max(1, Math.floor(len / p)); };
    if (c === "breathe") tl.fromTo(el, { scale: 1 }, { scale: 1.07, duration: 1.2, ease: "sine.inOut", yoyo: true, repeat: n(1.2) - 1, immediateRender: false }, s);
    if (c === "swing") tl.fromTo(el, { rotation: -4 }, { rotation: 4, duration: 0.9, ease: "sine.inOut", yoyo: true, repeat: n(0.9) - 1, immediateRender: false }, s);
    if (c === "wobble") tl.fromTo(el, { rotation: -2, x: -8 }, { rotation: 2, x: 8, duration: 0.18, ease: "sine.inOut", yoyo: true, repeat: n(0.18) - 1, immediateRender: false }, s);
    if (c === "spinloop") tl.fromTo(el, { rotation: 0 }, { rotation: 360 * Math.max(1, Math.round(len / 3)), duration: len, ease: "none", immediateRender: false }, s);
    if (c === "float") tl.fromTo(el, { y: -18 }, { y: 18, duration: 1.6, ease: "sine.inOut", yoyo: true, repeat: n(1.6) - 1, immediateRender: false }, s);
  });
})();
`;

function ensureMotionScript(doc) {
  const old = doc.getElementById("fec-motion");
  if (old) {
    if (old.textContent !== MOTION_SCRIPT) old.textContent = MOTION_SCRIPT;
    return;
  }
  const script = doc.createElement("script");
  script.setAttribute("id", "fec-motion");
  script.textContent = MOTION_SCRIPT;
  doc.body.appendChild(script);
}

// ── Background fill (CapCut's 画布: 模糊 / 颜色) ────────────────────────────────
/**
 * Blur: the clip's own picture, blown up and blurred, fills the canvas behind it.
 * Kept as a hidden copy clip (data-fec-bg-of) rebuilt from its owner after every
 * edit, so trimming, moving or splitting the owner carries it along.
 * Color: one colour behind everything (the canvas).
 */
export async function setBackground(api, { id, type = "blur", amount = 40, color = "#000000" } = {}) {
  if (!["blur", "color", "none"].includes(type)) throw new Error("背景只能是 blur / color / none");
  return api.editIndex((doc) => {
    const root = rootOf(doc);
    if (type === "color") {
      if (!/^#[0-9a-f]{3,8}$/i.test(String(color))) throw new Error("颜色要像 #1a1a1a");
      root.setAttribute("style", setDecls(root.getAttribute("style"), { background: color }));
    }
    const els = id ? [placedClip(doc, id).el] : timedClips(root).filter((el) => ["video", "image"].includes(kindOf(el)) && !el.hasAttribute("data-fec-pip"));
    for (const el of els) {
      if (!["video", "image"].includes(kindOf(el))) throw new Error("只有视频和图片能加模糊背景");
      if (type === "blur") el.setAttribute("data-fec-bg", `blur:${Math.round(Math.min(120, Math.max(5, Number(amount) || 40)))}`);
      else el.removeAttribute("data-fec-bg");
    }
    return { clips: els.map((el) => el.getAttribute("id")), type };
  });
}

const BG_COPY = ["src", "data-start", "data-duration", "data-media-start", "data-playback-rate"];

/** What the background copies should be, as text: to see whether they need rebuilding. */
function backgroundPlan(root) {
  return timedClips(root)
    .filter((el) => el.getAttribute("data-fec-bg") && ["video", "image"].includes(kindOf(el)) && el.getAttribute("id"))
    .map((el) => [el.getAttribute("id"), el.getAttribute("data-fec-bg"), ...BG_COPY.map((a) => el.getAttribute(a))].join("|"));
}

function existingBackgrounds(root) {
  return [...root.querySelectorAll("[data-fec-bg-of]")].map((el) =>
    [el.getAttribute("data-fec-bg-of"), el.getAttribute("data-fec-bg-amount"), ...BG_COPY.map((a) => el.getAttribute(a))].join("|"),
  );
}

export function backgroundsInSync(root) {
  const want = backgroundPlan(root).map((s) => s.replace(/\|blur:/, "|"));
  return JSON.stringify(want) === JSON.stringify(existingBackgrounds(root));
}

function syncBackgrounds(root) {
  if (backgroundsInSync(root)) return false;
  const doc = root.ownerDocument;
  for (const el of [...root.querySelectorAll("[data-fec-bg-of]")]) el.remove();
  const { width, height } = canvasSize(root);
  for (const owner of timedClips(root).filter((el) => el.getAttribute("data-fec-bg") && ["video", "image"].includes(kindOf(el)) && el.getAttribute("id"))) {
    const amount = Number(owner.getAttribute("data-fec-bg").split(":")[1]) || 40;
    const bg = doc.createElement(owner.tagName.toLowerCase());
    for (const a of BG_COPY) if (owner.hasAttribute(a)) bg.setAttribute(a, owner.getAttribute(a));
    bg.setAttribute("id", `bg-${owner.getAttribute("id")}`);
    bg.setAttribute("class", "clip");
    bg.setAttribute("data-fec-bg-of", owner.getAttribute("id"));
    bg.setAttribute("data-fec-bg-amount", String(amount));
    if (bg.tagName.toLowerCase() === "video") {
      bg.setAttribute("muted", "");
      bg.setAttribute("playsinline", "");
    } else bg.setAttribute("alt", "");
    bg.setAttribute(
      "style",
      `position: absolute; left: 0; top: 0; width: ${width}px; height: ${height}px; object-fit: cover; filter: blur(${amount}px) brightness(0.82) saturate(1.15); scale: 1.15; z-index: 0; pointer-events: none`,
    );
    const s = num(owner.getAttribute("data-start"));
    bg.setAttribute("data-track-index", String(freeTrack(root, s, s + num(owner.getAttribute("data-duration"), 0))));
    root.insertBefore(bg, owner);
  }
  return true;
}

/** After any edit: keep derived clips in step with their owners. */
export function syncDerived(doc) {
  let root;
  try {
    root = rootOf(doc);
  } catch {
    return false;
  }
  if (!root.querySelector("[data-fec-bg], [data-fec-bg-of]")) return false;
  return syncBackgrounds(root);
}

/** Rebuild derived clips if an edit made elsewhere (the editor's own timeline) left them stale. */
export async function syncIfNeeded(api) {
  const { content } = await api.readText("index.html");
  const doc = parseSourceDocument(content).document;
  let root;
  try {
    root = rootOf(doc);
  } catch {
    return false;
  }
  if (!root.querySelector("[data-fec-bg], [data-fec-bg-of]") || backgroundsInSync(root)) return false;
  await api.editIndex(() => {});
  return true;
}

// ── Reverse and freeze frame ──────────────────────────────────────────────────
async function mediaLength(abs) {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", abs]);
  return Number.parseFloat(stdout) || 0;
}

/**
 * Play a video clip backwards (or forwards again). The part of the file the clip
 * uses is reversed into assets/reversed/, in short pieces so long clips don't need
 * the whole thing in memory.
 */
export async function reverseClip(api, { id } = {}, onProgress = () => {}) {
  const { content } = await api.readText("index.html");
  const doc = parseSourceDocument(content).document;
  const { el } = clipById(doc, id);
  if (kindOf(el) !== "video") throw new Error("只有视频片段能倒放");
  const back = el.getAttribute("data-fec-rev");
  if (back) {
    const orig = JSON.parse(back);
    return api.editIndex((d) => {
      const { el: e } = clipById(d, id);
      e.setAttribute("src", orig.src);
      e.setAttribute("data-media-start", String(orig.mediaStart));
      e.removeAttribute("data-fec-rev");
      return { id, reversed: false };
    });
  }
  const src = el.getAttribute("src");
  const abs = api.inside(src);
  const rate = num(el.getAttribute("data-playback-rate"), 1);
  const ms = num(el.getAttribute("data-media-start"));
  const len = Math.min(num(el.getAttribute("data-duration"), 0) * rate, Math.max(0, (await mediaLength(abs)) - ms));
  if (!(len > 0.05)) throw new Error("这个片段太短，不能倒放");
  const hasAudio = el.getAttribute("data-has-audio") === "true";
  const name = `${basename(src).replace(/\.[^.]+$/, "")}-${Math.round(ms * 100)}-${Math.round(len * 100)}-rev.mp4`;
  const rel = `assets/reversed/${name}`;
  const out = api.inside(rel);
  if (!existsSync(out)) {
    await mkdir(dirname(out), { recursive: true });
    const tmp = await mkdtemp(join(tmpdir(), "fec-rev-"));
    try {
      const PIECE = 6;
      const pieces = [];
      for (let i = 0, t = 0; t < len - 0.01; i++, t += PIECE) {
        onProgress(`倒放处理中 ${Math.min(99, Math.round((t / len) * 100))}%`);
        const file = join(tmp, `p${i}.mp4`);
        const args = ["-v", "error", "-y", "-ss", String(ms + t), "-t", String(Math.min(PIECE, len - t)), "-i", abs, "-vf", "reverse"];
        if (hasAudio) args.push("-af", "areverse", "-c:a", "aac", "-b:a", "192k");
        else args.push("-an");
        args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", file);
        await execFileAsync("ffmpeg", args, { maxBuffer: 16 * 1024 * 1024 });
        pieces.push(file);
      }
      const list = join(tmp, "list.txt");
      await writeFile(list, pieces.reverse().map((p) => `file '${p}'`).join("\n"));
      await execFileAsync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out]);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  return api.editIndex((d) => {
    const { el: e } = clipById(d, id);
    e.setAttribute("data-fec-rev", JSON.stringify({ src, mediaStart: ms }));
    e.setAttribute("src", rel);
    e.setAttribute("data-media-start", "0");
    return { id, reversed: true, file: rel };
  });
}

/**
 * Freeze the picture at timeline time `at` for `duration` seconds: the clip is cut
 * there, a still of that frame goes in between, and everything after moves later.
 */
export async function freezeFrame(api, { id, at, duration = 3 } = {}) {
  const d = round2(Math.min(30, Math.max(0.2, Number(duration) || 3)));
  const { content } = await api.readText("index.html");
  const doc0 = parseSourceDocument(content).document;
  const { el: el0 } = clipById(doc0, id);
  if (kindOf(el0) !== "video") throw new Error("只有视频片段能定格");
  const s0 = num(el0.getAttribute("data-start"));
  const len0 = num(el0.getAttribute("data-duration"), 0);
  const t = round2(Math.min(s0 + len0 - 0.04, Math.max(s0, Number(at ?? s0))));
  const rate = num(el0.getAttribute("data-playback-rate"), 1);
  const mediaT = num(el0.getAttribute("data-media-start")) + (t - s0) * rate;
  const src = el0.getAttribute("src");
  const rel = `assets/frames/${basename(src).replace(/\.[^.]+$/, "")}-${Math.round(mediaT * 1000)}.png`;
  const out = api.inside(rel);
  if (!existsSync(out)) {
    await mkdir(dirname(out), { recursive: true });
    await execFileAsync("ffmpeg", ["-v", "error", "-y", "-ss", String(mediaT), "-i", api.inside(src), "-frames:v", "1", out]);
  }
  const result = await api.editIndex((doc) => {
    const { root, el } = clipById(doc, id);
    for (const [a, b] of cutsOf(root)) if (a === el || b === el) clearCut(a, b);
    const start = num(el.getAttribute("data-start"));
    const len = num(el.getAttribute("data-duration"), 0);
    // Everything from the freeze on moves later (music and captions stay put).
    for (const c of timedClips(root)) {
      if (c === el || c.hasAttribute("data-fec-bgm") || c.getAttribute("id") === "captions" || c.hasAttribute("data-fec-bg-of")) continue;
      const cs = num(c.getAttribute("data-start"));
      if (cs >= t - 0.001) c.setAttribute("data-start", String(round2(cs + d)));
    }
    let tail = null;
    if (t - start > 0.04) {
      tail = el.cloneNode(true);
      tail.setAttribute("id", uniqueId(doc, "video"));
      tail.setAttribute("data-start", String(round2(t + d)));
      tail.setAttribute("data-duration", String(round2(len - (t - start))));
      tail.setAttribute("data-media-start", String(round2(num(el.getAttribute("data-media-start")) + (t - start) * rate)));
      for (const a of ["data-fec-cin", "data-fec-in", "data-hf-id"]) tail.removeAttribute(a);
      if (tail.hasAttribute("data-fec-kf")) shiftKeyframes(tail, t - start);
      el.setAttribute("data-duration", String(round2(t - start)));
      for (const a of ["data-fec-cout", "data-fec-out"]) el.removeAttribute(a);
      el.after(tail);
    } else {
      el.setAttribute("data-start", String(round2(start + d)));
      tail = el;
    }
    const still = doc.createElement("img");
    still.setAttribute("id", uniqueId(doc, "freeze"));
    still.setAttribute("class", "clip");
    still.setAttribute("alt", "");
    still.setAttribute("src", rel);
    still.setAttribute("data-start", String(t));
    still.setAttribute("data-duration", String(d));
    still.setAttribute("data-track-index", el.getAttribute("data-track-index") ?? "0");
    for (const a of ["style", "data-fec-tf", "data-fec-look", "data-fec-filter", "data-fec-bg", "data-fec-pip"]) {
      if (el.hasAttribute(a)) still.setAttribute(a, el.getAttribute(a));
    }
    if (el.hasAttribute("data-fec-kf")) {
      // Hold the picture where it was at the freeze.
      const v = valueAt(readTf(el), readKf(el), t - start);
      writeTf(still, { ...readTf(el), ...v }, []);
    }
    (tail === el ? el : tail).before(still);
    ensureRootCovers(root, 0);
    return { id: still.getAttribute("id"), at: t, duration: d, file: rel, after: tail.getAttribute("id") };
  });
  // Captions after the freeze move with the picture.
  const caps = await getCaptions(api).catch(() => null);
  if (caps?.phrases?.length) {
    await setCaptions(
      api,
      caps.phrases.map((p) => (p.start >= t - 0.001 ? { ...p, start: p.start + d, end: p.end + d } : p.end > t ? { ...p, end: p.end + d } : p)),
    );
  }
  return result;
}
