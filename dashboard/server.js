const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createDecipheriv } = require("node:crypto");

const ROOT = __dirname;
const HOST = process.env.DASHBOARD_HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 8000);
const AAD = Buffer.from("wei-huan-telemetry-v1", "utf8");
const keyHex = process.env.WEIHUAN_AES_KEY_HEX || "";
const AES_KEY = /^[0-9a-fA-F]{64}$/.test(keyHex) ? Buffer.from(keyHex, "hex") : null;
const NONCE_CACHE_MS = 5 * 60 * 1000;
const MAX_NONCES = 10000;
const usedNonces = new Map();
let latest = null;
let receivedAt = 0;

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon"
};

function json(res, status, body) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": data.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(data);
}

function decodeBase64(value) {
  if (typeof value !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error("Invalid base64");
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.toString("base64") !== value) throw new Error("Invalid base64");
  return decoded;
}

function decryptEnvelope(envelope) {
  if (!AES_KEY) throw new Error("Server AES key is not configured");
  if (!envelope || envelope.version !== 1) throw new Error("Unsupported envelope");
  const nonce = decodeBase64(envelope.nonce);
  const sealed = decodeBase64(envelope.ciphertext);
  if (nonce.length !== 12 || sealed.length < 16) throw new Error("Invalid envelope size");
  const nonceId = nonce.toString("hex");
  const now = Date.now();
  for (const [id, time] of usedNonces) if (now - time > NONCE_CACHE_MS) usedNonces.delete(id);
  if (usedNonces.has(nonceId)) throw new Error("Repeated nonce");

  const ciphertext = sealed.subarray(0, sealed.length - 16);
  const tag = sealed.subarray(sealed.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", AES_KEY, nonce, { authTagLength: 16 });
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  const payload = JSON.parse(plaintext);

  if (!payload || typeof payload.deviceId !== "string" || payload.deviceId.length > 64) throw new Error("Invalid device ID");
  let rpm = null;
  if (payload.rpm !== undefined && payload.rpm !== null) {
    rpm = Number(payload.rpm);
    if (!Number.isFinite(rpm) || rpm < 0 || rpm > 100000) throw new Error("Invalid rpm");
  }
  let tempC = null;
  if (payload.tempC !== undefined && payload.tempC !== null) {
    tempC = Number(payload.tempC);
    if (!Number.isFinite(tempC) || tempC < -40 || tempC > 150) throw new Error("Invalid temperature");
  }
  if (typeof payload.detected !== "boolean" && rpm === null && tempC === null) throw new Error("Missing telemetry reading");

  usedNonces.set(nonceId, now);
  while (usedNonces.size > MAX_NONCES) usedNonces.delete(usedNonces.keys().next().value);
  return { deviceId: payload.deviceId, rpm, tempC, detected: payload.detected };
}

function receiveEncrypted(req, res) {
  if (!AES_KEY) return json(res, 503, { error: "AES-GCM key not configured on server" });
  let size = 0;
  let tooLarge = false;
  const chunks = [];
  req.on("data", chunk => {
    size += chunk.length;
    if (size > 16384) { tooLarge = true; chunks.length = 0; }
    else if (!tooLarge) chunks.push(chunk);
  });
  req.on("end", () => {
    if (tooLarge) return json(res, 413, { error: "Payload too large" });
    try {
      const envelope = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const data = decryptEnvelope(envelope);
      receivedAt = Date.now();
      latest = data;
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
    } catch (_) {
      json(res, 400, { error: "Encrypted telemetry rejected" });
    }
  });
}

function serveStatic(req, res, pathname) {
  let relative;
  try { relative = decodeURIComponent(pathname === "/" ? "/index.html" : pathname); }
  catch (_) { return json(res, 400, { error: "Invalid path" }); }
  const filename = path.resolve(ROOT, "." + relative);
  if (filename !== ROOT && !filename.startsWith(ROOT + path.sep)) return json(res, 403, { error: "Forbidden" });
  if (path.relative(ROOT, filename).toLowerCase() === path.join("program", "secrets.h").toLowerCase()) {
    return json(res, 403, { error: "Forbidden" });
  }
  fs.readFile(filename, (error, data) => {
    if (error) return json(res, error.code === "ENOENT" ? 404 : 500, { error: "File unavailable" });
    res.writeHead(200, {
      "Content-Type": mime[path.extname(filename).toLowerCase()] || "application/octet-stream",
      "Content-Length": data.length,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache"
    });
    if (req.method === "HEAD") res.end(); else res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/api/latest") {
    const connected = Boolean(latest && Date.now() - receivedAt < 5000);
    return json(res, 200, { connected, receivedAt: connected ? receivedAt : null, telemetry: connected ? latest : null });
  }
  if (req.method === "POST" && url.pathname === "/api/telemetry/encrypted") return receiveEncrypted(req, res);
  if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res, url.pathname);
  json(res, 405, { error: "Method not allowed" });
});

server.listen(PORT, HOST, () => {
  console.log("Wei Huan dashboard: http://127.0.0.1:" + PORT + "/");
  console.log("Listening on " + HOST + ":" + PORT);
  if (!AES_KEY) console.log("AES-GCM receiver is disabled until WEIHUAN_AES_KEY_HEX is set to a 64-character hex key.");
});
