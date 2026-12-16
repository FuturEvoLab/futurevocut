// FuturEvoCut's own endpoints under /fec-api/, used by the simple-mode buttons.

import { randomUUID } from "node:crypto";
import { ENGINES } from "./asr.mjs";
import {
  CANVAS_PRESETS,
  addMedia,
  addText,
  createProjectApi,
  listSoundClips,
  makeChineseCaptions,
  projectSummary,
  setCanvas,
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

export function createOwnApi({ upstreamPort, projectId, projectDir }) {
  const api = createProjectApi({ upstreamPort, projectId, projectDir });
  const jobs = new Map();

  return async function handle(req, res, url) {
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
          engines: Object.entries(ENGINES).map(([key, e]) => ({ key, label: e.label, approxMB: e.approxMB })),
        });
      case "POST /fec-api/canvas": {
        const { preset } = await readJson(req);
        return send(res, 200, await setCanvas(api, preset));
      }
      case "POST /fec-api/media": {
        const { path, start } = await readJson(req);
        return send(res, 200, await addMedia(api, { path, start: Number(start) || 0 }));
      }
      case "POST /fec-api/text": {
        const { text, start, duration } = await readJson(req);
        return send(res, 200, await addText(api, { text, start: Number(start) || 0, duration: Number(duration) || 3 }));
      }
      case "GET /fec-api/sound-clips":
        return send(res, 200, { clips: await listSoundClips(api) });
      case "POST /fec-api/captions": {
        const { clipId, engine } = await readJson(req);
        const id = randomUUID();
        const job = { id, status: "running", message: "准备中…", result: null, error: null };
        jobs.set(id, job);
        makeChineseCaptions(api, { clipId, engine: engine === "sensevoice" ? "sensevoice" : "whisper" }, (m) => (job.message = m))
          .then((result) => Object.assign(job, { status: "done", message: `已生成 ${result.count} 条字幕`, result }))
          .catch((err) => Object.assign(job, { status: "failed", error: String(err?.message ?? err) }));
        return send(res, 202, job);
      }
      default: {
        const m = url.pathname.match(/^\/fec-api\/jobs\/([\w-]+)$/);
        if (req.method === "GET" && m && jobs.has(m[1])) return send(res, 200, jobs.get(m[1]));
        return send(res, 404, { error: "not found" });
      }
    }
  };
}
