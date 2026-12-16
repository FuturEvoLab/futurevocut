// FuturEvoCut's local server.
//
// HyperFrames' own `hyperframes preview` does the real work (project files, preview,
// render, captions). We run it on a private port and put a thin server in front:
// the editor page and its files come from FuturEvoCut's build, every other request is
// passed through to HyperFrames unchanged.

import { createServer, request as httpRequest } from "node:http";
import { connect } from "node:net";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";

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

export function startFrontServer({ webDir, upstreamPort, port, host = "127.0.0.1" }) {
  const upstream = { hostname: "127.0.0.1", port: upstreamPort, host: `127.0.0.1:${upstreamPort}` };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://local");
    const own = req.method === "GET" || req.method === "HEAD" ? ownPath(url.pathname) : null;
    if (own) return sendFile(res, webDir, own);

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

    const proxied = httpRequest(
      {
        hostname: upstream.hostname,
        port: upstream.port,
        method: req.method,
        path: req.url,
        headers: upstreamHeaders(req.headers, upstream),
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, downstreamHeaders(up.headers, upstream, req.headers.host));
        up.pipe(res);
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
