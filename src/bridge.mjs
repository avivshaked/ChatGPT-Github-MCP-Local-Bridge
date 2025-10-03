// bridge.mjs (with logging)
import express from "express";
import "dotenv/config";
import { spawn } from "node:child_process";

// ---------- config ----------
const dockerImage = "ghcr.io/github/github-mcp-server";
const PORT = Number(process.env.PORT || 8767);
const SSE_PATH = "/sse";

if (!process.env.GITHUB_PERSONAL_ACCESS_TOKEN) {
  console.error("❌ Missing GITHUB_PERSONAL_ACCESS_TOKEN in .env");
  process.exit(1);
}

const env = {
  ...process.env,
  GITHUB_PERSONAL_ACCESS_TOKEN: process.env.GITHUB_PERSONAL_ACCESS_TOKEN,
};

// ---------- NDJSON framing helpers ----------
function writeLine(child, obj) {
  const json = JSON.stringify(obj);
  child.stdin.write(json + "\n");
  console.log("➡️ Sent to container:", json);
}

class LineReader {
  constructor(onMessage) {
    this.buf = "";
    this.onMessage = onMessage;
  }
  push(chunk) {
    this.buf += chunk.toString("utf8");
    let idx;
    while ((idx = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        console.log("⬅️ Received from container:", JSON.stringify(msg));
        this.onMessage(msg);
      } catch (e) {
        console.error("❌ Failed to parse JSON line:", line);
      }
    }
  }
}

// ---------- spawn MCP server ----------
function startChild() {
  const child = spawn(
    "docker",
    ["run", "-i", "--rm", "-e", "GITHUB_PERSONAL_ACCESS_TOKEN", dockerImage],
    { env }
  );
  child.on("exit", (code) => {
    console.error("⚠️ MCP container exited with code:", code);
  });
  child.stderr.on("data", (d) =>
    process.stderr.write("🐳 [container stderr] " + d.toString())
  );
  return child;
}

const child = startChild();

// ---------- HTTP bridge ----------
const app = express();
app.use(express.json({ limit: "2mb" }));

let sseRes = null;

// Pending request map for inline POST replies
const pending = new Map();
const REQUEST_TIMEOUT_MS = 15000;

// Reader: handle responses from container
const reader = new LineReader((msg) => {
  // If response has id, resolve any pending POST
  if (Object.prototype.hasOwnProperty.call(msg, "id")) {
    const key = String(msg.id);
    const entry = pending.get(key);
    if (entry) {
      clearTimeout(entry.timer);
      pending.delete(key);
      try {
        entry.res.status(200).json(msg);
        console.log("📬 Replied inline to POST for id", key);
      } catch (e) {
        console.error("❌ Failed replying inline for id", key, e);
      }
    }
  }

  // Always forward to SSE if connected
  if (sseRes) {
    sseRes.write(`data: ${JSON.stringify(msg)}\n\n`);
    console.log("📤 Forwarded to SSE client");
  }
});

child.stdout.on("data", (chunk) => {
  console.log("🐳 [container stdout raw]", chunk.toString());
  reader.push(chunk);
});

// GET /sse => SSE client subscribes
app.get(SSE_PATH, (req, res) => {
  console.log("🌐 Incoming GET /sse from", req.ip);
  if (sseRes) {
    console.log("⚠️ Replacing existing SSE client");
    try { sseRes.end(); } catch (_) {}
    sseRes = null;
  }
  req.socket.setTimeout(0);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  sseRes = res;
  const hb = setInterval(() => res.write(": keep-alive\n\n"), 15000);

  req.on("close", () => {
    clearInterval(hb);
    console.log("❌ SSE client disconnected");
    sseRes = null;
  });
});

// POST /sse => client sends JSON-RPC
app.post(SSE_PATH, (req, res) => {
  console.log("🌐 Incoming POST /sse", req.body);
  try {
    const msg = req.body;

    // If message has id, hold connection for inline reply
    if (msg && typeof msg === "object" && Object.prototype.hasOwnProperty.call(msg, "id")) {
      const key = String(msg.id);

      if (pending.has(key)) {
        try { pending.get(key).res.status(409).json({ error: "duplicate id" }); } catch {}
        pending.delete(key);
      }

      const timer = setTimeout(() => {
        if (pending.has(key)) {
          pending.delete(key);
          try { res.status(504).json({ error: "timeout waiting for response", id: msg.id }); } catch {}
          console.warn("⏱️ Timeout waiting for response id", key);
        }
      }, REQUEST_TIMEOUT_MS);

      pending.set(key, { res, timer });
      writeLine(child, msg);
      return;
    }

    // Otherwise, fire-and-forget
    writeLine(child, msg);
    res.status(202).json({ ok: true });
  } catch (e) {
    console.error("❌ Failed to forward to container:", e);
    res.status(500).json({ error: String(e) });
  }
});

// Health check
app.get("/health", (_req, res) => {
  res.json({ ok: true, containerRunning: child.exitCode === null });
});

app.listen(PORT, () => {
  console.log(`✅ MCP stdio↔SSE bridge running on http://127.0.0.1:${PORT}${SSE_PATH}`);
});