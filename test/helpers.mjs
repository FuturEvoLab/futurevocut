// Test helpers: a stand-in for the HyperFrames preview server (files API with
// versions, history windows, selection), so project edits and the MCP server can be
// tested in milliseconds without starting HyperFrames or a browser.

import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
export const STARTER_HTML = await readFile(join(here, "fixtures", "starter.html"), "utf8");

const version = (text) => `"sha256:${createHash("sha256").update(text).digest("hex")}"`;

/** A temporary project folder with the starter index.html, and a fake upstream for it. */
export async function fakeHyperFrames({ projectId = "demo", html = STARTER_HTML } = {}) {
  const projectDir = await mkdtemp(join(tmpdir(), "fec-test-"));
  await writeFile(join(projectDir, "index.html"), html);
  const history = [];
  const windows = new Map();

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString("utf8");
    const prefix = `/api/projects/${projectId}`;
    if (!url.pathname.startsWith(prefix)) return send(404, { error: "not found" });
    const rest = url.pathname.slice(prefix.length);

    if (rest.startsWith("/files/")) {
      const path = join(projectDir, decodeURIComponent(rest.slice("/files/".length)));
      const current = await readFile(path, "utf8").catch(() => null);
      if (req.method === "GET") {
        if (current === null) return send(404, { error: "not found" });
        return send(200, { filename: rest.slice(7), content: current, version: version(current), missing: false });
      }
      if (req.method === "PUT") {
        const ifMatch = req.headers["if-match"];
        const ifNone = req.headers["if-none-match"];
        if (!ifMatch && !ifNone) return send(428, { error: "precondition required" });
        if (ifNone === "*" && current !== null) return send(412, { error: "exists" });
        if (ifMatch && (current === null || ifMatch !== version(current))) return send(409, { error: "conflict" });
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, body);
        return send(200, { ok: true, version: version(body) });
      }
    }
    if (rest === "/history/window" && req.method === "POST") {
      const { who, label } = JSON.parse(body || "{}");
      const id = `w${windows.size + 1}`;
      windows.set(id, { id, who: who ?? { kind: "person", name: "You" }, label, undone: false });
      return send(200, { windowId: id });
    }
    const close = rest.match(/^\/history\/window\/(\w+)\/close$/);
    if (close && req.method === "POST") {
      const entry = windows.get(close[1]);
      history.push(entry);
      return send(200, { entry });
    }
    if (rest === "/history" && req.method === "GET") return send(200, { entries: history });
    if (rest === "/history/undo" && req.method === "POST") {
      const { entryId } = JSON.parse(body || "{}");
      const entry = history.find((e) => e.id === entryId);
      if (!entry) return send(409, { error: "no such entry" });
      entry.undone = true;
      return send(200, { ok: true });
    }
    if (rest === "/selection") return send(200, { selection: null, updatedAt: null });
    send(404, { error: "not found" });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));

  return {
    projectId,
    projectDir,
    upstreamPort: server.address().port,
    history,
    readIndex: () => readFile(join(projectDir, "index.html"), "utf8"),
    async close() {
      await new Promise((r) => server.close(r));
      await rm(projectDir, { recursive: true, force: true });
    },
  };
}

/** A short music file (a chord), made with FFmpeg. */
export async function makeTestMusic(dir, seconds = 4) {
  const out = join(dir, "song.m4a");
  await promisify(execFile)("ffmpeg", [
    "-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=330:duration=${seconds}`, "-c:a", "aac", out,
  ]);
  return out;
}

/** A short test video with sound (testsrc + sine), made with FFmpeg. */
export async function makeTestVideo(dir, seconds = 2) {
  const out = join(dir, "clip.mp4");
  await promisify(execFile)("ffmpeg", [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", `testsrc=size=320x568:rate=25:duration=${seconds}`,
    "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`,
    "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", out,
  ]);
  return out;
}
