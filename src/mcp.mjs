// FuturEvoCut's MCP server: AI agents (Claude Code, Codex, Cursor…) edit the project
// that is open in the editor, while the person watches and can take over.
//
// Served over Streamable HTTP at /mcp on the editor's own port (local only), and over
// stdio by `futurevocut mcp`, which forwards to it. Every edit an agent makes is one
// entry in the editor's history, credited to that agent, so the person can undo it.

import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { ENGINES } from "./asr.mjs";
import {
  CANVAS_PRESETS,
  addMedia,
  addText,
  bringIntoProject,
  getCaptions,
  getProject,
  makeChineseCaptions,
  removeClip,
  setCanvas,
  setCaptions,
  setCaptionLook,
  removePauses,
  TEXT_STYLES,
  TRANSITIONS,
  addTransitions,
  getBackgroundMusic,
  removeBackgroundMusic,
  setBackgroundMusic,
  setClipTransition,
  setFilter,
  addEffect,
  setTextAnimation,
  FILTERS,
  EFFECTS,
  EFFECT_GROUPS,
  TEXT_ANIMATIONS,
  setCutTransition,
  listCuts,
  EDGE_TYPES,
  CAPTION_POSITIONS,
  CAPTION_SIZES,
  CAPTION_STYLES,
  splitClip,
  updateClip,
  setClipTransform,
  removeKeyframe,
  getClipMotion,
  setClipAnimation,
  CLIP_ANIMATIONS,
  setBackground,
  reverseClip,
  freezeFrame,
} from "./project.mjs";

const INSTRUCTIONS = `FuturEvoCut is a video editor (an open-source CapCut alternative) running on this computer. The person has the project open in the editor and sees every change you make live; they can undo any of your edits from the editor's history.

How to work:
- Call get_project first: it lists every clip with its id, kind, track, start and duration. Times are seconds on the timeline.
- To act on "this one" or "what I selected", call get_selection.
- After visual changes, call view_frame at a moment that shows them, and check the picture before saying you are done.
- Captions: make_captions recognises Chinese speech on this computer. Then read them with get_captions and fix misheard words or timing with set_captions.
- Media: add_media takes a path to a video, image or audio file on this computer; files outside the project are copied into its assets folder.
- Text and captions are usually Chinese. Reply to the person in their language.
- export_video renders an MP4 into the project's renders folder; it takes a while, so only export when asked.`;

const AGENT_NAMES = [
  [/claude/i, "Claude"],
  [/codex/i, "Codex"],
  [/cursor/i, "Cursor"],
  [/gemini/i, "Gemini"],
  [/copilot|vscode|visual studio code/i, "Copilot"],
  [/windsurf|codeium/i, "Windsurf"],
  [/cline/i, "Cline"],
];

function agentName(clientInfo) {
  const raw = String(clientInfo?.title || clientInfo?.name || "").trim();
  if (/claude/i.test(raw) && /code/i.test(raw)) return "Claude Code";
  for (const [re, name] of AGENT_NAMES) if (re.test(raw)) return name;
  return raw ? raw.slice(0, 40) : "AI 助手";
}

const json = (value) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
const fail = (err) => ({ content: [{ type: "text", text: `出错了：${err?.message ?? err}` }], isError: true });

const clipId = z.string().describe("Clip id from get_project, e.g. video-1, text-2");
const seconds = z.number().min(0);

/** One MCP server instance per agent connection. */
function buildServer({ api, activity, editorUrl }) {
  const server = new McpServer(
    { name: "futurevocut", title: "FuturEvoCut", version: "0.0.1" },
    { instructions: INSTRUCTIONS },
  );
  const who = () => agentName(server.server.getClientVersion());

  /** Run an edit as one history entry credited to the agent, and show it in the deck. */
  async function edit(label, work) {
    const name = who();
    activity.emit({ who: name, label, state: "start" });
    try {
      const result = await api.asHistoryEntry({ kind: "agent", name }, label, work);
      activity.emit({ who: name, label, state: "done" });
      return json(result);
    } catch (err) {
      activity.emit({ who: name, label, state: "error", message: String(err?.message ?? err) });
      return fail(err);
    }
  }

  async function read(work) {
    try {
      return json(await work());
    } catch (err) {
      return fail(err);
    }
  }

  const readOnly = { readOnlyHint: true, openWorldHint: false };
  const editing = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  server.registerTool(
    "get_project",
    {
      title: "Read the project",
      description:
        "Canvas size, total length and every clip on the timeline (id, kind, track, start, duration, end, source file, text, volume, style, transitionIn/Out; music clips are marked music), the background music, plus the canvas presets and the editor's address.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      read(async () => ({
        ...(await getProject(api)),
        music: await getBackgroundMusic(api),
        cuts: await listCuts(api),
        editor: editorUrl,
        canvasPresets: Object.fromEntries(Object.entries(CANVAS_PRESETS).map(([k, p]) => [k, `${p.width}×${p.height} ${p.label}`])),
      })),
  );

  server.registerTool(
    "get_selection",
    {
      title: "What the person selected",
      description:
        "The element the person has selected in the editor right now (its id, text, styles) and the playhead time, or null when nothing is selected.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      read(async () => {
        const { selection, updatedAt } = await api.selection();
        if (!selection) return { selection: null };
        const t = selection.target ?? {};
        return {
          selection: {
            id: t.id ?? t.hfId ?? null,
            label: selection.label,
            tag: selection.tagName,
            file: selection.sourceFile,
            text: selection.textContent,
            time: selection.currentTime,
            dataAttributes: selection.dataAttributes,
            inlineStyles: selection.inlineStyles,
          },
          updatedAt,
        };
      }),
  );

  server.registerTool(
    "view_frame",
    {
      title: "Look at a frame",
      description: "A picture of the video at a moment on the timeline, as the export will draw it.",
      inputSchema: { time: seconds.describe("Seconds on the timeline") },
      annotations: readOnly,
    },
    async ({ time }) => {
      try {
        const { width, height } = await getProject(api);
        const bytes = await api.frame(time, { width, height });
        return {
          content: [
            { type: "image", data: bytes.toString("base64"), mimeType: "image/jpeg" },
            { type: "text", text: `${time} 秒处的画面（${width}×${height}）` },
          ],
        };
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "add_media",
    {
      title: "Add video, image or audio",
      description:
        "Put a media file on the timeline. `path` is a file on this computer (absolute, or relative to the project); files outside the project are copied into its assets folder. Without `start`, video and images go after the last clip (like CapCut's main track) and audio starts at 0. Images last 3 seconds.",
      inputSchema: {
        path: z.string().describe("Path to the file"),
        start: seconds.optional().describe("Seconds on the timeline"),
        pip: z.boolean().default(false).describe("Picture in picture: small, top right, over the main video (CapCut's 画中画). Move it with set_clip_transform."),
      },
      annotations: editing,
    },
    ({ path, start, pip }) =>
      edit(`添加素材 ${path.split(/[\\/]/).pop()}`, async () => {
        const rel = await bringIntoProject(api, path);
        let at = start;
        if (at === undefined) {
          const isAudio = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i.test(rel);
          const project = await getProject(api);
          const visual = project.clips.filter((c) => ["video", "image"].includes(c.kind) && c.end !== null && !c.pip);
          at = isAudio || pip ? 0 : Math.max(0, ...visual.map((c) => c.end));
        }
        return addMedia(api, { path: rel, start: at, pip });
      }),
  );

  server.registerTool(
    "add_text",
    {
      title: "Add text",
      description:
        `Put a line of text on the video, in a Chinese font installed on this computer. look: ${Object.entries(TEXT_STYLES)
          .map(([k, s]) => `${k} = ${s.label}`)
          .join("; ")}. \`style\` takes CSS properties on top of the look (e.g. {"top":"70%","color":"#ffde59","font-size":"96px"}).`,
      inputSchema: {
        text: z.string().min(1),
        start: seconds.default(0),
        duration: z.number().positive().default(3),
        look: z.enum(Object.keys(TEXT_STYLES)).default("title"),
        style: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).optional(),
      },
      annotations: editing,
    },
    ({ text, start, duration, look, style }) =>
      edit(`添加文字「${text.slice(0, 20)}」`, async () => {
        const added = await addText(api, { text, start, duration, look });
        return style ? updateClip(api, added.id, { style }) : added;
      }),
  );

  server.registerTool(
    "update_clip",
    {
      title: "Move, trim or restyle a clip",
      description:
        "Change one clip. Moving or trimming a shot takes off the transitions at its cuts (put them back afterwards). Move: start, track. Trim: duration, and mediaStart (where in the source file the clip begins). Text clips: text. Video/audio: volume (0–2), muted, speed (0.25–4). Any visual clip: style, CSS properties to merge (null removes one).",
      inputSchema: {
        id: clipId,
        start: seconds.optional(),
        duration: z.number().positive().optional(),
        track: z.number().int().min(0).optional(),
        mediaStart: seconds.optional(),
        text: z.string().optional(),
        volume: z.number().min(0).max(2).optional(),
        muted: z.boolean().optional(),
        speed: z.number().min(0.25).max(4).optional(),
        style: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).optional(),
      },
      annotations: editing,
    },
    ({ id, ...changes }) => edit(`修改片段 ${id}`, () => updateClip(api, id, changes)),
  );

  server.registerTool(
    "split_clip",
    {
      title: "Split a clip",
      description: "Cut a clip in two at a time on the timeline. The second half gets a new id.",
      inputSchema: { id: clipId, time: seconds.describe("Seconds on the timeline, inside the clip") },
      annotations: editing,
    },
    ({ id, time }) => edit(`在 ${time} 秒分割 ${id}`, () => splitClip(api, id, time)),
  );

  server.registerTool(
    "delete_clip",
    {
      title: "Delete a clip",
      description: "Take a clip off the timeline. The source file stays in the project. The person can undo it in the editor.",
      inputSchema: { id: clipId },
      annotations: { ...editing, destructiveHint: true },
    },
    ({ id }) => edit(`删除片段 ${id}`, () => removeClip(api, id)),
  );

  server.registerTool(
    "set_background_music",
    {
      title: "Background music",
      description:
        "Lay a song under the whole video (repeated if shorter, fading in and out). With duck (default) it gets quieter wherever someone speaks, found on this computer. `path` is a music file anywhere on this computer; leave it out to change volume/duck of the current music, or to lay it again after big edits. volume 0–2 (default 0.3). Replaces earlier music.",
      inputSchema: {
        path: z.string().optional(),
        volume: z.number().min(0).max(2).optional(),
        duck: z.boolean().optional(),
      },
      annotations: editing,
    },
    async ({ path, volume, duck }) => {
      const name = who();
      const label = "背景音乐";
      activity.emit({ who: name, label, state: "start" });
      try {
        const rel = path ? await bringIntoProject(api, path) : undefined;
        const result = await setBackgroundMusic(
          api,
          { path: rel, volume, duck },
          (message) => activity.emit({ who: name, label, state: "start", message }),
          (writes) => api.asHistoryEntry({ kind: "agent", name }, label, writes),
        );
        activity.emit({ who: name, label, state: "done" });
        return json(result);
      } catch (err) {
        activity.emit({ who: name, label, state: "error", message: String(err?.message ?? err) });
        return fail(err);
      }
    },
  );

  server.registerTool(
    "remove_background_music",
    { title: "Remove the background music", description: "Take the background music out.", inputSchema: {}, annotations: editing },
    () => edit("去掉背景音乐", () => removeBackgroundMusic(api)),
  );

  server.registerTool(
    "add_transitions",
    {
      title: "Transitions at every cut",
      description: `Put the same transition on every cut between video/image clips that follow each other, and fade in at the start and out at the end (ends). Types: ${Object.entries(
        TRANSITIONS,
      )
        .map(([k, l]) => `${k} = ${l}`)
        .join("; ")}; mix = a different one at each cut; none = plain cuts. Except flash and fade, the two shots are on screen together for \`duration\` seconds: the outgoing shot plays on past the cut using spare footage (or the incoming one starts early), so the picture after the cut keeps its timing and sound. Cuts without spare footage fade through instead (reported as fadedThrough). Replaces earlier transitions at those cuts.`,
      inputSchema: {
        type: z.enum([...Object.keys(TRANSITIONS), "mix", "none"]).default("dissolve"),
        duration: z.number().min(0.2).max(3).default(0.6),
        ends: z.boolean().default(true),
      },
      annotations: editing,
    },
    (args) => edit(`加转场（${TRANSITIONS[args.type]}）`, () => addTransitions(api, args)),
  );

  server.registerTool(
    "set_transition",
    {
      title: "How one clip comes in or goes out",
      description: `How one video, image or text clip comes in and/or goes out on its own, e.g. a title flying in. Types: ${Object.entries(EDGE_TYPES)
        .map(([k, l]) => `${k} = ${l}`)
        .join("; ")}; none removes it. For a transition between two shots use set_cut_transition.`,
      inputSchema: {
        id: z.string(),
        side: z.enum(["in", "out", "both"]).default("both"),
        type: z.enum([...Object.keys(EDGE_TYPES), "none"]),
        duration: z.number().min(0.1).max(2).default(0.4),
      },
      annotations: editing,
    },
    (args) => edit("修改进出场", () => setClipTransition(api, args)),
  );

  server.registerTool(
    "set_cut_transition",
    {
      title: "Transition at one cut",
      description:
        "The transition between two shots that follow each other (from = the outgoing clip id, to = the incoming one; get_project lists the cuts). Same types as add_transitions; none makes it a plain cut.",
      inputSchema: {
        from: z.string(),
        to: z.string(),
        type: z.enum([...Object.keys(TRANSITIONS), "none"]),
        duration: z.number().min(0.2).max(3).default(0.6),
      },
      annotations: editing,
    },
    (args) => edit(`转场：${TRANSITIONS[args.type] ?? "无"}`, () => setCutTransition(api, args)),
  );

  server.registerTool(
    "set_filter",
    {
      title: "Filter and colour adjustments",
      description: `Colour filter and adjustments for one video/image clip (id) or every one (no id). filter: ${Object.entries(FILTERS)
        .map(([k, f]) => `${k} = ${f.label}`)
        .join("; ")}; none removes it. intensity 0–1. brightness, contrast, saturation, warmth: -100…100, 0 = unchanged. Fields left out keep their value. Check with view_frame.`,
      inputSchema: {
        id: z.string().optional(),
        filter: z.enum([...Object.keys(FILTERS), "none"]).optional(),
        intensity: z.number().min(0).max(1).optional(),
        brightness: z.number().min(-100).max(100).optional(),
        contrast: z.number().min(-100).max(100).optional(),
        saturation: z.number().min(-100).max(100).optional(),
        warmth: z.number().min(-100).max(100).optional(),
      },
      annotations: editing,
    },
    (args) => edit(`滤镜和调节${args.filter && args.filter !== "none" ? `（${FILTERS[args.filter].label}）` : ""}`, () => setFilter(api, args)),
  );

  server.registerTool(
    "add_effect",
    {
      title: "Add a picture effect",
      description: `An effect over a stretch of time, on its own effects track (move, trim or delete it like any clip). ${Object.entries(EFFECT_GROUPS)
        .map(([g, name]) => `${name}: ${Object.entries(EFFECTS).filter(([, e]) => e.group === g).map(([k, e]) => `${k} = ${e.label}`).join(", ")}`)
        .join(". ")}. impact is one hit at the start (good on a beat); the others last the whole stretch. amount 0.1–2 (1 = normal). whole = the whole video. Check with view_frame.`,
      inputSchema: {
        type: z.enum(Object.keys(EFFECTS)),
        start: seconds.default(0),
        duration: z.number().positive().default(2),
        amount: z.number().min(0.1).max(2).default(1),
        whole: z.boolean().default(false),
      },
      annotations: editing,
    },
    (args) => edit(`特效：${EFFECTS[args.type].label}`, () => addEffect(api, args)),
  );

  server.registerTool(
    "set_text_animation",
    {
      title: "Animate text",
      description: `How a text clip (id) or every text clip (no id) comes in: ${Object.entries(TEXT_ANIMATIONS)
        .map(([k, l]) => `${k} = ${l}`)
        .join("; ")}; none removes it. duration = how long the entrance takes.`,
      inputSchema: {
        id: z.string().optional(),
        type: z.enum([...Object.keys(TEXT_ANIMATIONS), "none"]),
        duration: z.number().min(0.2).max(3).default(0.8),
      },
      annotations: editing,
    },
    (args) => edit(`文字动画：${TEXT_ANIMATIONS[args.type] ?? "无"}`, () => setTextAnimation(api, args)),
  );

  const clipAnimList = (side) => Object.entries(CLIP_ANIMATIONS[side]).map(([k, l]) => `${k} = ${l}`).join(", ");

  server.registerTool(
    "set_clip_transform",
    {
      title: "Place, size, rotate, flip, crop a clip; keyframes",
      description:
        "Where a video, image or text clip sits and how: x / y = pixels from the canvas centre (right / down positive), scale (1 = fit the canvas), rotation in degrees, opacity 0–1, flipH / flipV (mirror), crop = [top, right, bottom, left] in % of the picture, fit = contain (whole picture) | cover (fill the canvas). Keyframes (CapCut's 关键帧): pass keyframe: true and `at` (timeline seconds) to key x / y / scale / rotation / opacity there; once a clip has keyframes, every change to those five is keyed at `at`, and the picture moves in straight lines between them. Read the current values with get_clip_motion.",
      inputSchema: {
        id: z.string(),
        at: seconds.optional().describe("Timeline time for a keyframe"),
        keyframe: z.boolean().default(false),
        x: z.number().optional(),
        y: z.number().optional(),
        scale: z.number().min(0.05).max(5).optional(),
        rotation: z.number().optional(),
        opacity: z.number().min(0).max(1).optional(),
        flipH: z.boolean().optional(),
        flipV: z.boolean().optional(),
        crop: z.array(z.number().min(0).max(45)).length(4).optional(),
        fit: z.enum(["contain", "cover"]).optional(),
      },
      annotations: editing,
    },
    (args) => edit(args.keyframe ? "添加关键帧" : "调整画面", () => setClipTransform(api, args)),
  );

  server.registerTool(
    "get_clip_motion",
    {
      title: "Read a clip's placement and keyframes",
      description: "Placement (x, y, scale, rotation, opacity, flips, crop, fit), keyframes (t = seconds from the clip's start), the values at timeline time `at`, clip animations and background.",
      inputSchema: { id: z.string(), at: seconds.optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => json(await getClipMotion(api, args)),
  );

  server.registerTool(
    "remove_keyframe",
    {
      title: "Remove keyframes",
      description: "Take off the keyframe at timeline time `at` (within 0.1 s), or all keyframes of the clip with all: true.",
      inputSchema: { id: z.string(), at: seconds.optional(), all: z.boolean().default(false) },
      annotations: editing,
    },
    (args) => edit("删除关键帧", () => removeKeyframe(api, args)),
  );

  server.registerTool(
    "set_clip_animation",
    {
      title: "Animate a clip in / out (CapCut's 动画)",
      description: `How a video, image or text clip comes in (side in: ${clipAnimList("in")}), goes out (side out: ${clipAnimList("out")}), or moves the whole time (side combo: ${clipAnimList("combo")}). A combo replaces in/out and the other way round. none removes it. Without id: every main clip.`,
      inputSchema: {
        id: z.string().optional(),
        side: z.enum(["in", "out", "combo"]),
        type: z.string().describe("An animation name from the list, or none"),
        duration: z.number().min(0.1).max(5).default(0.5),
      },
      annotations: editing,
    },
    (args) => edit("片段动画", () => setClipAnimation(api, args)),
  );

  server.registerTool(
    "set_background",
    {
      title: "Fill the canvas behind the picture",
      description:
        "CapCut's 画布背景, for footage that doesn't fill the canvas (a landscape clip in a vertical video): blur = the clip's own picture, blurred, behind it (amount 5–120); color = one colour behind everything (#rrggbb); none removes the blur. Without id: every main clip.",
      inputSchema: {
        id: z.string().optional(),
        type: z.enum(["blur", "color", "none"]),
        amount: z.number().min(5).max(120).default(40),
        color: z.string().default("#000000"),
      },
      annotations: editing,
    },
    (args) => edit("画布背景", () => setBackground(api, args)),
  );

  server.registerTool(
    "reverse_clip",
    {
      title: "Play a clip backwards",
      description: "Reverse a video clip (倒放), sound included; call again to play it forwards. Makes a reversed copy of the part it uses in assets/reversed (takes a moment for long clips).",
      inputSchema: { id: z.string() },
      annotations: editing,
    },
    (args) => edit("倒放", () => reverseClip(api, args)),
  );

  server.registerTool(
    "freeze_frame",
    {
      title: "Freeze a frame",
      description: "定格: hold the picture of a video clip at timeline time `at` for `duration` seconds. The clip is cut there and everything after it moves later by `duration` (music stays; captions move).",
      inputSchema: { id: z.string(), at: seconds, duration: z.number().min(0.2).max(30).default(3) },
      annotations: editing,
    },
    (args) => edit("定格", () => freezeFrame(api, args)),
  );

  server.registerTool(
    "set_canvas",
    {
      title: "Change the canvas size",
      description: `Switch the video to a platform size: ${Object.entries(CANVAS_PRESETS)
        .map(([k, p]) => `${k} = ${p.width}×${p.height} ${p.label}`)
        .join("; ")}.`,
      inputSchema: { preset: z.enum(Object.keys(CANVAS_PRESETS)) },
      annotations: editing,
    },
    ({ preset }) => edit(`画布改为 ${CANVAS_PRESETS[preset].label}`, () => setCanvas(api, preset)),
  );

  server.registerTool(
    "make_captions",
    {
      title: "Chinese speech to captions",
      description: `Recognise the Chinese speech in the video's sound on this computer and put the captions on their own track (replacing earlier captions). By default every clip with sound is captioned, following cuts and speed changes. Engines: ${Object.entries(
        ENGINES,
      )
        .map(([k, e]) => `${k} = ${e.label}`)
        .join("; ")}. The first run downloads the speech model (a few hundred MB). Takes from seconds to a few minutes.`,
      inputSchema: {
        clipId: z.string().optional().describe("Caption only this clip; default every clip with sound"),
        engine: z.enum(Object.keys(ENGINES)).default("whisper"),
      },
      annotations: editing,
    },
    async ({ clipId: id, engine }, extra) => {
      const name = who();
      let step = 0;
      const progress = (message) => {
        activity.emit({ who: name, label: "生成字幕", state: "start", message });
        const token = extra?._meta?.progressToken;
        if (token !== undefined) {
          extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: ++step, message } }).catch(() => {});
        }
      };
      const label = "生成中文字幕";
      activity.emit({ who: name, label, state: "start" });
      try {
        const result = await makeChineseCaptions(api, { clipId: id, engine }, progress, (writes) =>
          api.asHistoryEntry({ kind: "agent", name }, label, writes),
        );
        activity.emit({ who: name, label, state: "done" });
        return json({ ...result, ...(await getCaptions(api)) });
      } catch (err) {
        activity.emit({ who: name, label, state: "error", message: String(err?.message ?? err) });
        return fail(err);
      }
    },
  );

  server.registerTool(
    "remove_pauses",
    {
      title: "Cut out the pauses",
      description:
        "Find where people speak in a clip with sound (on this computer) and cut out the pauses between, closing the gaps — like CapCut's 智能剪口播. Clips after it move up, text over it follows its words, and captions are retimed. Default: the first clip with sound. Run make_captions after it, or before it — both work. Check with get_project.",
      inputSchema: {
        clipId: z.string().optional(),
        minPause: z.number().min(0.15).max(3).default(0.4).describe("Pauses shorter than this (seconds) are kept"),
      },
      annotations: editing,
    },
    async ({ clipId: id, minPause }, extra) => {
      const name = who();
      const label = "去掉停顿";
      let step = 0;
      const progress = (message) => {
        activity.emit({ who: name, label, state: "start", message });
        const token = extra?._meta?.progressToken;
        if (token !== undefined) {
          extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: ++step, message } }).catch(() => {});
        }
      };
      activity.emit({ who: name, label, state: "start" });
      try {
        const result = await removePauses(api, { clipId: id, minPause }, progress, (writes) =>
          api.asHistoryEntry({ kind: "agent", name }, label, writes),
        );
        activity.emit({ who: name, label, state: "done" });
        return json(result);
      } catch (err) {
        activity.emit({ who: name, label, state: "error", message: String(err?.message ?? err) });
        return fail(err);
      }
    },
  );

  server.registerTool(
    "get_captions",
    {
      title: "Read the captions",
      description: "The caption lines on the timeline: [{index, text, start, end}], and their look (preset, position, size).",
      inputSchema: {},
      annotations: readOnly,
    },
    () => read(() => getCaptions(api)),
  );

  server.registerTool(
    "set_captions",
    {
      title: "Rewrite the captions",
      description:
        "Replace all caption lines, e.g. to fix misheard words, merge or split lines, or retime them. Pass the full list from get_captions with your changes; lines left out are removed.",
      inputSchema: {
        phrases: z.array(z.object({ text: z.string(), start: seconds, end: seconds })),
      },
      annotations: editing,
    },
    ({ phrases }) => edit("修改字幕", () => setCaptions(api, phrases)),
  );

  server.registerTool(
    "set_caption_style",
    {
      title: "Change how captions look",
      description: `Restyle all captions. preset: ${Object.entries(CAPTION_STYLES)
        .map(([k, s]) => `${k} = ${s.label}`)
        .join("; ")}. position: ${Object.keys(CAPTION_POSITIONS).join(" / ")}. size: ${Object.keys(CAPTION_SIZES).join(" / ")}. Give only what should change. Check the result with view_frame.`,
      inputSchema: {
        preset: z.enum(Object.keys(CAPTION_STYLES)).optional(),
        position: z.enum(Object.keys(CAPTION_POSITIONS)).optional(),
        size: z.enum(Object.keys(CAPTION_SIZES)).optional(),
      },
      annotations: editing,
    },
    (change) => edit("修改字幕样式", () => setCaptionLook(api, change)),
  );

  server.registerTool(
    "undo",
    {
      title: "Undo your last edit",
      description: "Undo the most recent edit you (this agent) made, as listed in the editor's history.",
      inputSchema: {},
      annotations: editing,
    },
    async () => {
      const name = who();
      try {
        const { entries } = await api.history();
        const mine = [...entries].reverse().find((e) => e.who?.kind === "agent" && e.who?.name === name && !e.undone);
        if (!mine) return fail(new Error("历史里没有你做过、还没撤销的修改"));
        await api.undo(mine.id, { kind: "agent", name });
        activity.emit({ who: name, label: `撤销「${mine.label}」`, state: "done" });
        return json({ undone: mine.label });
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "export_video",
    {
      title: "Export the video",
      description: "Render the project to a video file in its renders folder and return the file path. Takes a while.",
      inputSchema: {
        quality: z.enum(["draft", "standard", "high"]).default("standard"),
        format: z.enum(["mp4", "mov", "webm"]).default("mp4"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ quality, format }) => {
      const name = who();
      activity.emit({ who: name, label: "导出视频", state: "start" });
      try {
        const result = await api.render({ quality, format }, (s) =>
          activity.emit({ who: name, label: "导出视频", state: "start", message: `导出中 ${Math.round(s.progress ?? 0)}%` }),
        );
        activity.emit({ who: name, label: "导出视频", state: "done" });
        return json(result);
      } catch (err) {
        activity.emit({ who: name, label: "导出视频", state: "error", message: String(err?.message ?? err) });
        return fail(err);
      }
    },
  );

  return server;
}

/**
 * The /mcp endpoint. Only local agents: the Host must be this machine and browsers
 * (which send an Origin) are turned away, so no web page can drive the editor.
 */
export function createMcpHandler({ api, activity, port }) {
  const sessions = new Map();
  const editorUrl = `http://localhost:${port}/`;

  return async function handleMcp(req, res) {
    const host = String(req.headers.host ?? "").toLowerCase();
    const okHost = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host);
    if (!okHost || req.headers.origin) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Forbidden" }, id: null }));
      return;
    }

    const sessionId = req.headers["mcp-session-id"];
    let transport = typeof sessionId === "string" ? sessions.get(sessionId) : undefined;
    if (!transport) {
      if (req.method !== "POST" || sessionId) {
        res.writeHead(sessionId ? 404 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "No such session" }, id: null }));
        return;
      }
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => sessions.set(id, transport),
      });
      transport.onclose = () => transport.sessionId && sessions.delete(transport.sessionId);
      await buildServer({ api, activity, editorUrl }).connect(transport);
    }
    await transport.handleRequest(req, res);
  };
}
