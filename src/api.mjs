// FuturEvoCut's own endpoints under /fec-api/, used by the simple-mode buttons.

import { randomUUID } from "node:crypto";
import { createActivity } from "./activity.mjs";
import { ENGINES } from "./asr.mjs";
import { createMcpHandler } from "./mcp.mjs";
import {
  CANVAS_PRESETS,
  addMedia,
  addText,
  createProjectApi,
  listSoundClips,
  makeChineseCaptions,
  projectSummary,
  setCanvas,
  CAPTION_POSITIONS,
  CAPTION_SIZES,
  CAPTION_STYLES,
  getCaptions,
  setCaptionLook,
  removePauses,
  TEXT_STYLES,
  TRANSITIONS,
  addTransitions,
  addEffect,
  setFilter,
  setTextAnimation,
  filterPreviews,
  previewFrames,
  EFFECTS,
  EFFECT_GROUPS,
  TEXT_ANIMATIONS,
  listCuts,
  setCutTransition,
  getBackgroundMusic,
  removeBackgroundMusic,
  setBackgroundMusic,
} from "./project.mjs";

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

/** FuturEvoCut's own endpoints: /fec-api/ for the deck, /mcp for AI agents. */
export function createOwnServices({ upstreamPort, projectId, projectDir, port }) {
  const api = createProjectApi({ upstreamPort, projectId, projectDir });
  const activity = createActivity();
  const jobs = new Map();

  /** The person's edits from the deck: one history entry each, and a line in the deck. */
  async function personEdit(label, work) {
    activity.emit({ who: "person", label, state: "start" });
    try {
      const result = await api.asHistoryEntry(null, label, work);
      activity.emit({ who: "person", label, state: "done" });
      return result;
    } catch (err) {
      activity.emit({ who: "person", label, state: "error", message: String(err?.message ?? err) });
      throw err;
    }
  }

  const handleMcp = createMcpHandler({ api, activity, port });

  async function handleOwnApi(req, res, url) {
    // Only FuturEvoCut's own page may call these: it sends this header, which a page
    // on another site cannot send to us without a CORS answer we never give.
    if (req.headers["x-fec"] !== "1") return send(res, 403, { error: "forbidden" });
    const host = req.headers.host ?? "";
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== host) return send(res, 403, { error: "forbidden" });

    const route = `${req.method} ${url.pathname}`;
    switch (route) {
      case "GET /fec-api/project":
        return send(res, 200, {
          projectId,
          ...(await projectSummary(api)),
          presets: Object.entries(CANVAS_PRESETS).map(([key, p]) => ({ key, ...p })),
          textStyles: Object.entries(TEXT_STYLES).map(([key, s]) => ({ key, label: s.label })),
          transitions: Object.entries(TRANSITIONS).map(([key, label]) => ({ key, label })),
          engines: Object.entries(ENGINES).map(([key, e]) => ({ key, label: e.label, approxMB: e.approxMB })),
        });
      case "POST /fec-api/canvas": {
        const { preset } = await readJson(req);
        return send(res, 200, await personEdit("修改画布", () => setCanvas(api, preset)));
      }
      case "POST /fec-api/media": {
        const { path, start } = await readJson(req);
        return send(res, 200, await personEdit("导入素材", () => addMedia(api, { path, start: Number(start) || 0 })));
      }
      case "POST /fec-api/text": {
        const { text, start, duration, look } = await readJson(req);
        return send(
          res,
          200,
          await personEdit("加文字", () =>
            addText(api, { text, start: Number(start) || 0, duration: Number(duration) || 3, look: look || "title" }),
          ),
        );
      }
      case "GET /fec-api/music":
        return send(res, 200, { music: await getBackgroundMusic(api) });
      case "POST /fec-api/music": {
        const { path, volume, duck } = await readJson(req);
        return send(
          res,
          200,
          await setBackgroundMusic(
            api,
            { path: path || undefined, volume: volume === undefined ? undefined : Number(volume), duck },
            () => {},
            (writes) => personEdit("背景音乐", writes),
          ),
        );
      }
      case "POST /fec-api/music/remove":
        return send(res, 200, await personEdit("去掉背景音乐", () => removeBackgroundMusic(api)));
      case "GET /fec-api/preview-frames":
        return send(res, 200, await previewFrames(api, Number(url.searchParams.get("at")) || 0));
      case "GET /fec-api/effects":
        return send(res, 200, {
          filters: filterPreviews(),
          effects: Object.entries(EFFECTS).map(([key, e]) => ({ key, label: e.label, group: e.group })),
          effectGroups: Object.entries(EFFECT_GROUPS).map(([key, label]) => ({ key, label })),
          textAnimations: Object.entries(TEXT_ANIMATIONS).map(([key, label]) => ({ key, label })),
        });
      case "POST /fec-api/filter": {
        const body = await readJson(req);
        return send(res, 200, await personEdit("滤镜和调节", () => setFilter(api, { ...body, id: body.id || undefined })));
      }
      case "POST /fec-api/effect": {
        const body = await readJson(req);
        return send(res, 200, await personEdit("添加特效", () => addEffect(api, body)));
      }
      case "POST /fec-api/text-animation": {
        const body = await readJson(req);
        return send(res, 200, await personEdit("文字动画", () => setTextAnimation(api, { ...body, id: body.id || undefined })));
      }
      case "GET /fec-api/cuts":
        return send(res, 200, { cuts: await listCuts(api) });
      case "POST /fec-api/cut-transition": {
        const { from, to, type, duration } = await readJson(req);
        return send(res, 200, await personEdit("修改转场", () => setCutTransition(api, { from, to, type, duration: Number(duration) || 0.6 })));
      }
      case "POST /fec-api/transitions": {
        const { type, duration } = await readJson(req);
        return send(res, 200, await personEdit("加转场", () => addTransitions(api, { type, duration: Number(duration) || 0.6 })));
      }
      case "POST /fec-api/remove-pauses": {
        const { clipId, minPause } = await readJson(req);
        return send(
          res,
          200,
          await removePauses(api, { clipId: clipId || undefined, minPause: Number(minPause) || 0.4 }, () => {}, (writes) =>
            personEdit("去掉停顿", writes),
          ),
        );
      }
      case "GET /fec-api/caption-look": {
        const { phrases, look } = await getCaptions(api);
        return send(res, 200, {
          count: phrases.length,
          look: look ?? null,
          styles: Object.entries(CAPTION_STYLES).map(([key, s]) => ({ key, label: s.label })),
          positions: Object.entries(CAPTION_POSITIONS).map(([key, label]) => ({ key, label })),
          sizes: Object.entries(CAPTION_SIZES).map(([key, label]) => ({ key, label })),
        });
      }
      case "POST /fec-api/caption-look": {
        const change = await readJson(req);
        return send(res, 200, await personEdit("修改字幕样式", () => setCaptionLook(api, change)));
      }
      case "GET /fec-api/sound-clips":
        return send(res, 200, { clips: await listSoundClips(api) });
      case "POST /fec-api/captions": {
        const { clipId, engine } = await readJson(req);
        const id = randomUUID();
        const job = { id, status: "running", message: "准备中…", result: null, error: null };
        jobs.set(id, job);
        makeChineseCaptions(
          api,
          { clipId, engine: engine === "sensevoice" ? "sensevoice" : "whisper" },
          (m) => (job.message = m),
          (writes) => personEdit("生成字幕", writes),
        )
          .then((result) => Object.assign(job, { status: "done", message: `已生成 ${result.count} 条字幕`, result }))
          .catch((err) => Object.assign(job, { status: "failed", error: String(err?.message ?? err) }));
        return send(res, 202, job);
      }
      case "GET /fec-api/events": {
        // What agents and the person are doing, as a stream of JSON lines.
        res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" });
        res.write(JSON.stringify({ state: "hello" }) + "\n");
        const unsubscribe = activity.subscribe((e) => res.write(JSON.stringify(e) + "\n"));
        const keepAlive = setInterval(() => res.write("\n"), 25_000);
        req.on("close", () => {
          unsubscribe();
          clearInterval(keepAlive);
        });
        return;
      }
      default: {
        const m = url.pathname.match(/^\/fec-api\/jobs\/([\w-]+)$/);
        if (req.method === "GET" && m && jobs.has(m[1])) return send(res, 200, jobs.get(m[1]));
        return send(res, 404, { error: "not found" });
      }
    }
  }

  return { handleOwnApi, handleMcp, api, activity };
}
