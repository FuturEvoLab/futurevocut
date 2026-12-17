#!/usr/bin/env node
// FuturEvoCut: open-source CapCut alternative that people and AI agents can both edit.
// Usage: futurevocut [project-folder] [--port 4646] [--no-open] [--landscape]
//        futurevocut mcp [--port 4646]   (MCP over stdio, for AI agents)

import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startFrontServer } from "../src/server.mjs";
import { createOwnServices } from "../src/api.mjs";
import { emptyStarterProject } from "../src/project.mjs";
import { runStdioBridge } from "../src/mcp-stdio.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(here, "..", "dist", "web");
const require = createRequire(import.meta.url);
const hyperframesBin = join(dirname(require.resolve("hyperframes/package.json")), "bin", "hyperframes.mjs");

// ── Arguments ────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
if (args[0] === "mcp") {
  // stdout belongs to the MCP protocol here: nothing else may print to it.
  await runStdioBridge({ port: Number(option("--port", "4646")) });
} else {
if (flag("--help") || flag("-h")) {
  console.log(`FuturEvoCut — 开源剪映平替，人和 AI 一起剪

用法：futurevocut [工程文件夹] [选项]

  工程文件夹      不填时使用当前文件夹；文件夹里还没有工程时，会新建一个竖屏 9:16 工程
  --port <端口>   编辑器网页的端口，默认 4646
  --landscape    新建工程时用横屏 16:9（默认竖屏 9:16）
  --no-open      不自动打开浏览器

让 AI 助手一起剪（编辑器开着时）：
  Claude Code    claude mcp add --transport http futurevocut http://localhost:4646/mcp
  其他助手        把 MCP 地址设为 http://localhost:4646/mcp，
                 或用命令方式：futurevocut mcp [--port 4646]
`);
  process.exit(0);
}
const positional = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--port");
const projectDir = resolve(positional[0] ?? ".");
const port = Number(option("--port", "4646"));

// FuturEvoCut keeps everything on this computer.
const env = {
  ...process.env,
  HYPERFRAMES_NO_TELEMETRY: "1",
  DO_NOT_TRACK: "1",
  HYPERFRAMES_NO_UPDATE_CHECK: "1",
  HYPERFRAMES_SKIP_SKILLS: "1",
};

if (!existsSync(join(webDir, "index.html"))) {
  console.error("找不到编辑器页面（dist/web）。在源码目录里请先运行：npm run build");
  process.exit(1);
}

// ── Project ──────────────────────────────────────────────────────────────────
const isProject = (dir) => existsSync(join(dir, "hyperframes.json")) || existsSync(join(dir, "index.html"));
const isEmptyOrMissing = (dir) => !existsSync(dir) || readdirSync(dir).filter((f) => !f.startsWith(".")).length === 0;

function run(argv) {
  return new Promise((ok, fail) => {
    // HyperFrames' own getting-started text points at its tools, not ours: keep it
    // unless something goes wrong (or FEC_DEBUG is set).
    const child = spawn(process.execPath, [hyperframesBin, ...argv], { env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    child.stdout.on("data", (c) => (log += c));
    child.stderr.on("data", (c) => (log += c));
    child.on("exit", (code) => {
      if (code !== 0 || process.env.FEC_DEBUG) process.stdout.write(log);
      code === 0 ? ok() : fail(new Error(`hyperframes ${argv[0]} 退出码 ${code}`));
    });
  });
}

let dir = projectDir;
if (!isProject(dir)) {
  if (!isEmptyOrMissing(dir)) {
    // Never write a project into a folder that already holds other things.
    dir = join(projectDir, "futurevocut-project");
    if (isProject(dir)) console.log(`打开工程：${dir}`);
  }
  if (!isProject(dir)) {
    const resolution = flag("--landscape") ? "landscape" : "portrait";
    console.log(`新建${resolution === "portrait" ? "竖屏 9:16" : "横屏 16:9"}工程：${dir}`);
    await run(["init", dir, "--resolution", resolution, "--non-interactive", "--skip-skills"]);
    const index = join(dir, "index.html");
    const emptied = emptyStarterProject(readFileSync(index, "utf8"));
    if (emptied) writeFileSync(index, emptied);
  }
}

// ── Servers ──────────────────────────────────────────────────────────────────
function freePort() {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port: p } = s.address();
      s.close(() => ok(p));
    });
  });
}

async function waitFor(url, child, timeoutMs = 120_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (child.exitCode !== null) throw new Error("HyperFrames 预览服务启动失败");
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("等待 HyperFrames 预览服务超时");
}

const upstreamPort = await freePort();
const preview = spawn(
  process.execPath,
  [hyperframesBin, "preview", dir, "--port", String(upstreamPort), "--no-open", "--foreground", "--force-new"],
  { env, stdio: ["ignore", "pipe", "pipe"] },
);
const quietPrefix = (chunk) => String(chunk).replace(/^/gm, "  [hyperframes] ");
preview.stdout.on("data", (c) => process.env.FEC_DEBUG && process.stdout.write(quietPrefix(c)));
preview.stderr.on("data", (c) => process.stderr.write(quietPrefix(c)));

const stop = () => {
  if (preview.exitCode === null) preview.kill("SIGTERM");
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
preview.on("exit", (code) => {
  if (code) console.error(`HyperFrames 预览服务已退出（${code}）`);
  process.exit(code ?? 0);
});

try {
  await waitFor(`http://127.0.0.1:${upstreamPort}/`, preview);
  const { handleOwnApi, handleMcp, indexWritten } = createOwnServices({ upstreamPort, projectId: basename(dir), projectDir: dir, port });
  await startFrontServer({ webDir, upstreamPort, port, handleOwnApi, handleMcp, indexWritten });
} catch (err) {
  console.error(String(err?.message ?? err));
  stop();
}

const url = `http://localhost:${port}/`;
console.log(
  `\nFuturEvoCut 已启动：${url}\n工程文件夹：${dir}\nAI 助手（MCP）地址：${url}mcp\n按 Ctrl+C 退出\n`,
);
if (!flag("--no-open")) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  spawn(opener, [url], { stdio: "ignore", detached: true }).unref();
}
}
