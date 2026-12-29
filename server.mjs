// SealedFlap — Zero-Dependency Local Commit-Reveal Confidential Flap Auction Server
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SealedFlapAuction } from "./engine/sealed-flap-engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".sol": "text/plain; charset=utf-8",
};

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

export async function createSealedFlapServer() {
  const auction = new SealedFlapAuction();
  await auction.initDefault({ commitAll: true });

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = urlObj.pathname;

    if (pathname === "/health") {
      const snap = auction.getSnapshot();
      sendJson(res, 200, { ok: true, service: "sealed-flap", phase: snap.phase, totalCommitted: snap.totalCommitted });
      return;
    }

    if (pathname === "/api/state" && req.method === "GET") {
      sendJson(res, 200, auction.getSnapshot());
      return;
    }

    if (pathname === "/api/reset" && req.method === "POST") {
      const snap = await auction.initDefault({ commitAll: true });
      sendJson(res, 200, { ok: true, snapshot: snap });
      return;
    }

    if (pathname === "/api/commit" && req.method === "POST") {
      try {
        const body = JSON.parse((await readBody(req)) || "{}");
        const out = await auction.submitCommit(body);
        sendJson(res, out.httpStatus, { ...out, snapshot: auction.getSnapshot() });
      } catch (err) {
        sendJson(res, 400, { ok: false, errorCode: "ERR_BAD_JSON", message: err.message });
      }
      return;
    }

    if (pathname === "/api/open-reveal" && req.method === "POST") {
      const out = auction.openRevealPhase();
      sendJson(res, 200, { ...out, snapshot: auction.getSnapshot() });
      return;
    }

    if (pathname === "/api/reveal" && req.method === "POST") {
      try {
        const body = JSON.parse((await readBody(req)) || "{}");
        const out = await auction.revealBid(body);
        sendJson(res, out.httpStatus, { ...out, snapshot: auction.getSnapshot() });
      } catch (err) {
        sendJson(res, 400, { ok: false, errorCode: "ERR_BAD_JSON", message: err.message });
      }
      return;
    }

    if (pathname === "/api/clear" && req.method === "POST") {
      const out = await auction.finalizeUniformClearing();
      sendJson(res, out.httpStatus, { ...out, snapshot: auction.getSnapshot() });
      return;
    }

    const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const abs = path.resolve(__dirname, rel);
    if (!abs.startsWith(__dirname) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(abs)] || "application/octet-stream" });
    fs.createReadStream(abs).pipe(res);
  });

  return { server, auction };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8557);
  const { server } = await createSealedFlapServer();
  server.listen(port, () => {
    console.log(`SealedFlap Confidential Bonding-Curve Launch Desk running on http://127.0.0.1:${port}`);
    console.log(`  Auction API: GET http://127.0.0.1:${port}/api/state`);
  });
}
