import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createOwnServices } from "../src/api.mjs";
import { emptyStarterProject } from "../src/project.mjs";
import { startFrontServer } from "../src/server.mjs";
import { STARTER_HTML, fakeHyperFrames } from "./helpers.mjs";

describe("MCP server", () => {
  let hf;
  let server;
  let port;
  let services;
  let client;
  const events = [];

  before(async () => {
    hf = await fakeHyperFrames({ html: emptyStarterProject(STARTER_HTML) });
    const webDir = await mkdtemp(join(tmpdir(), "fec-web-"));
    // Port 0 first to find a free one; the MCP handler checks Host against it.
    const probe = await startFrontServer({ webDir, upstreamPort: hf.upstreamPort, port: 0 });
    port = probe.address().port;
    await new Promise((r) => probe.close(r));
    services = createOwnServices({ ...hf, port });
    services.activity.subscribe((e) => events.push(e));
    server = await startFrontServer({ webDir, upstreamPort: hf.upstreamPort, port, ...services });
    client = new Client({ name: "claude-code", version: "test" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  });
  after(async () => {
    await client?.close();
    await new Promise((r) => server.close(r));
    await hf.close();
  });

  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = r.content.find((c) => c.type === "text")?.text ?? "";
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {}
    return { ...r, text, data };
  };

  test("offers the editing tools and tells the agent how to work", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    for (const name of ["get_project", "view_frame", "add_text", "update_clip", "split_clip", "make_captions", "remove_pauses", "set_caption_style", "set_background_music", "add_transitions", "set_transition", "set_filter", "add_effect", "set_text_animation", "set_clip_transform", "get_clip_motion", "remove_keyframe", "set_clip_animation", "set_background", "reverse_clip", "freeze_frame", "undo"]) {
      assert.ok(names.includes(name), `missing ${name}`);
    }
    assert.match(client.getInstructions(), /get_project first/);
    const readOnly = tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name);
    assert.ok(readOnly.includes("get_project") && !readOnly.includes("delete_clip"));
  });

  test("an agent edit lands in the project, credited to the agent", async () => {
    const r = await call("add_text", { text: "人和 AI 一起剪", start: 0, duration: 2, style: { top: "70%" } });
    assert.equal(r.isError, undefined);
    assert.equal(r.data.id, "text-1");
    assert.match(r.data.style, /top: 70%/);
    assert.match(await hf.readIndex(), /人和 AI 一起剪/);
    const entry = hf.history.at(-1);
    assert.deepEqual(entry.who, { kind: "agent", name: "Claude Code" });
    assert.match(entry.label, /添加文字/);
    assert.ok(events.some((e) => e.who === "Claude Code" && e.state === "done"), "the deck hears about it");
  });

  test("errors come back as tool errors, not crashes", async () => {
    const r = await call("delete_clip", { id: "nope-9" });
    assert.equal(r.isError, true);
    assert.match(r.text, /没有 id 为「nope-9」/);
  });

  test("undo takes back the agent's own last edit", async () => {
    await call("add_text", { text: "撤销我", start: 0, duration: 1 });
    const r = await call("undo");
    assert.equal(r.data.undone, "添加文字「撤销我」");
    assert.equal(hf.history.find((e) => e.label === "添加文字「撤销我」").undone, true);
  });

  test("web pages and other hosts are turned away", async () => {
    const post = (headers) =>
      fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }).then((r) => r.status);
    assert.equal(await post({ origin: "https://evil.example" }), 403);
    // fetch cannot fake Host; send a raw request instead.
    const { request } = await import("node:http");
    const status = await new Promise((resolve) => {
      const req = request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: { host: `evil.example:${port}` } }, (res) =>
        resolve(res.statusCode),
      );
      req.end("{}");
    });
    assert.equal(status, 403);
  });

  test("the deck's own API needs its header", async () => {
    const r = await fetch(`http://127.0.0.1:${port}/fec-api/project`);
    assert.equal(r.status, 403);
    const ok = await fetch(`http://127.0.0.1:${port}/fec-api/project`, { headers: { "X-FEC": "1" } });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).width, 1080);
  });
});
