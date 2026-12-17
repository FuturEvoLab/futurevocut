// FuturEvoCut's local server.
//
// HyperFrames' own `hyperframes preview` does the real work (project files, preview,
// render, captions). We run it on a private port and put a thin server in front:
// the editor page and its files come from FuturEvoCut's build, every other request is
// passed through to HyperFrames unchanged.

import { createServer, request as httpRequest } from "node:http";
import { connect } from "node:net";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize, sep } from "node:path";

const require = createRequire(import.meta.url);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};

/** Paths FuturEvoCut serves itself. Everything else belongs to HyperFrames. */
function ownPath(pathname) {
  if (pathname === "/" || pathname === "/index.html") return "index.html";
  if (pathname.startsWith("/fec-assets/") || pathname === "/fec-favicon.svg") return pathname.slice(1);
  return null;
}

function sendFile(res, webDir, relative) {
  const file = normalize(join(webDir, relative));
  if (!file.startsWith(webDir + sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("not found");
    return;
  }
  const headers = { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" };
  headers["Cache-Control"] = relative.startsWith("fec-assets/")
    ? "public, max-age=31536000, immutable"
    : "no-store";
  // The editor frames its own preview pages; keep framing to this origin, as HyperFrames does.
  if (relative === "index.html") headers["X-Frame-Options"] = "SAMEORIGIN";
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
}

// ── GSAP without the internet ────────────────────────────────────────────────
// Projects load GSAP from cdn.jsdelivr.net. HyperFrames already swaps in its own
// copy when it renders; we do the same for the live preview, so editing works
// offline too (and where jsDelivr is slow or blocked).
const GSAP_CDN = /https:\/\/cdn\.jsdelivr\.net\/npm\/gsap@(\d+\.\d+\.\d+)\/dist\//g;
const GSAP_LOCAL_PREFIX = "/fec-vendor/gsap@";

function gsapDirs(version) {
  const dirs = [];
  try {
    const hf = dirname(require.resolve("hyperframes/package.json"));
    dirs.push(join(hf, "dist", "vendor", "npm", `gsap@${version}`, "dist"));
  } catch {}
  try {
    // Fallback: the GSAP the editor itself ships with (same major version).
    dirs.push(join(dirname(require.resolve("gsap/package.json")), "dist"));
  } catch {}
  return dirs;
}

/** Serve /fec-vendor/gsap@<version>/dist/<file> from a local copy. */
function sendGsap(res, pathname) {
  const m = pathname.match(/^\/fec-vendor\/gsap@(\d+\.\d+\.\d+)\/dist\/([A-Za-z0-9._-]+\.js)$/);
  if (!m) return false;
  for (const dir of gsapDirs(m[1])) {
    const file = join(dir, m[2]);
    if (existsSync(file)) {
      res.writeHead(200, {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
      });
      createReadStream(file).pipe(res);
      return true;
    }
  }
  // No local copy of that file: let the browser fetch it from the CDN after all.
  res.writeHead(302, { Location: `https://cdn.jsdelivr.net/npm/gsap@${m[1]}/dist/${m[2]}` }).end();
  return true;
}

/**
 * Preview pages whose GSAP links we point at the local copy. Only what the preview
 * shows: never /files/, which the editor reads and writes back, so the project's
 * own source keeps its original links and renders the same anywhere.
 */
function rewritesGsap(pathname) {
  return pathname.startsWith("/api/projects/") && pathname.includes("/preview");
}

/** Make a browser request look like it was made to HyperFrames' own address. */
function upstreamHeaders(headers, upstream) {
  const out = { ...headers, host: upstream.host };
  for (const key of ["origin", "referer"]) {
    if (typeof out[key] === "string") {
      try {
        const u = new URL(out[key]);
        u.host = upstream.host;
        u.protocol = "http:";
        out[key] = key === "origin" ? u.origin : u.toString();
      } catch {
        delete out[key];
      }
    }
  }
  return out;
}

/** Turn HyperFrames' own address back into ours in a redirect. */
function downstreamHeaders(headers, upstream, publicHost) {
  const out = { ...headers };
  if (typeof out.location === "string") {
    out.location = out.location.replace(`http://${upstream.host}`, `http://${publicHost}`);
  }
  return out;
}

export function startFrontServer({ webDir, upstreamPort, port, host = "127.0.0.1", handleOwnApi, handleMcp, indexWritten }) {
  const upstream = { hostname: "127.0.0.1", port: upstreamPort, host: `127.0.0.1:${upstreamPort}` };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://local");
    const own = req.method === "GET" || req.method === "HEAD" ? ownPath(url.pathname) : null;
    if (own) return sendFile(res, webDir, own);
    if (url.pathname.startsWith(GSAP_LOCAL_PREFIX) && sendGsap(res, url.pathname)) return;
    if (url.pathname === "/mcp" && handleMcp) {
      handleMcp(req, res).catch((err) => {
        if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: String(err?.message ?? err) }, id: null }));
      });
      return;
    }
    if (url.pathname.startsWith("/fec-api/") && handleOwnApi) {
      handleOwnApi(req, res, url).catch((err) => {
        if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: String(err?.message ?? err) }));
      });
      return;
    }

    // The editor asks here whether to advertise HeyGen's desktop app (a header button
    // and a pop-up card with images from HeyGen's servers). FuturEvoCut answers
    // "no desktop app", so neither appears and nothing is loaded from HeyGen.
    if (url.pathname === "/api/open-in-desktop") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(
        JSON.stringify({ available: false, handoff: false, downloadUrl: null, os: process.platform, installed: false }),
      );
      return;
    }

    const rewrite = req.method === "GET" && rewritesGsap(url.pathname);
    const headers = upstreamHeaders(req.headers, upstream);
    // Ask for plain text when we may need to edit the body.
    if (rewrite) headers["accept-encoding"] = "identity";
    const proxied = httpRequest(
      { hostname: upstream.hostname, port: upstream.port, method: req.method, path: req.url, headers },
      (up) => {
        const outHeaders = downstreamHeaders(up.headers, upstream, req.headers.host);
        const type = String(up.headers["content-type"] ?? "");
        const textual = /text\/html|javascript/.test(type) && !up.headers["content-encoding"];
        if (req.method === "PUT" && /\/api\/projects\/[^/]+\/files\/index\.html$/.test(url.pathname) && (up.statusCode ?? 500) < 300) {
          up.on("end", () => indexWritten?.());
        }
        if (!rewrite || !textual) {
          res.writeHead(up.statusCode ?? 502, outHeaders);
          up.pipe(res);
          return;
        }
        const chunks = [];
        up.on("data", (c) => chunks.push(c));
        up.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8").replace(GSAP_CDN, `${GSAP_LOCAL_PREFIX}$1/dist/`);
          delete outHeaders["content-length"];
          delete outHeaders["etag"];
          res.writeHead(up.statusCode ?? 502, outHeaders);
          res.end(body);
        });
        up.on("error", () => res.destroy());
      },
    );
    proxied.on("error", (err) => {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`HyperFrames 服务没有响应：${err.message}`);
    });
    req.on("aborted", () => proxied.destroy());
    req.pipe(proxied);
  });

  // WebSocket and other upgraded connections go straight through.
  server.on("upgrade", (req, socket, head) => {
    const up = connect(upstream.port, upstream.hostname, () => {
      const headers = upstreamHeaders(req.headers, upstream);
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (const [k, v] of Object.entries(headers)) {
        for (const value of Array.isArray(v) ? v : [v]) lines.push(`${k}: ${value}`);
      }
      up.write(lines.join("\r\n") + "\r\n\r\n");
      if (head?.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}
