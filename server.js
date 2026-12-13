const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.VOXEL_DATA_DIR || path.join(__dirname, "data");
const AUDIO_DIR = path.join(DATA_DIR, "recordings");
const DB_FILE = path.join(DATA_DIR, "voxel-memory.json");
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

fs.mkdirSync(AUDIO_DIR, { recursive: true });

function loadDB() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    return {
      memories: Array.isArray(parsed.memories) ? parsed.memories : [],
      conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
      recordings: [],
      soundLearning: parsed.soundLearning || { samples: 0, patterns: [] },
      vowelProgress: parsed.vowelProgress || { A: 0, E: 0, I: 0, O: 0, U: 0 }
    };
  } catch {
    return { memories: [], conversations: [], recordings: [], soundLearning: { samples: 0, patterns: [] }, vowelProgress: { A: 0, E: 0, I: 0, O: 0, U: 0 } };
  }
}
let db = loadDB();

function saveDB() {
  const temp = DB_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(db, null, 2));
  fs.renameSync(temp, DB_FILE);
}
function send(res, status, data, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(type.startsWith("application/json") ? JSON.stringify(data) : data);
}
function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Request is too large."));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
function safeText(value, max = 4000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
async function groqChat(messages) {
  if (!process.env.GROQ_API_KEY) throw new Error("GROQ_API_KEY is missing. Add it to the Render environment.");
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + process.env.GROQ_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL, messages, temperature: 0.7, max_tokens: 900 })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || "Groq request failed (" + response.status + ").");
  return payload.choices?.[0]?.message?.content || "I couldn't form a response that time.";
}
function remember(text, source = "conversation") {
  const clean = safeText(text, 500);
  if (!clean) return;
  const duplicate = db.memories.some(m => m.text.toLowerCase() === clean.toLowerCase());
  if (!duplicate) db.memories.unshift({ id: crypto.randomUUID(), text: clean, source, createdAt: new Date().toISOString() });
  db.memories = db.memories.slice(0, 300);
}
function staticFile(urlPath, res) {
  const route = urlPath === "/" ? "/index.html" : urlPath;
  const full = path.resolve(__dirname, "public", "." + route);
  const root = path.resolve(__dirname, "public");
  if (!full.startsWith(root + path.sep)) return send(res, 403, { error: "Forbidden" });
  fs.readFile(full, (err, data) => {
    if (err) return send(res, 404, { error: "Not found" });
    const ext = path.extname(full);
    const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" };
    send(res, 200, data, types[ext] || "application/octet-stream");
  });
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET" && url.pathname === "/api/status") {
      return send(res, 200, { ready: true, model: MODEL, groqConfigured: Boolean(process.env.GROQ_API_KEY), memories: db.memories.length, recordings: 0, soundSamples: db.soundLearning.samples, soundPatterns: db.soundLearning.patterns.length, vowelProgress: db.vowelProgress });
    }
    if (req.method === "GET" && url.pathname === "/api/sound-learning") return send(res, 200, db.soundLearning);
    if (req.method === "POST" && url.pathname === "/api/learn-sound") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const features = Array.isArray(body.features) ? body.features.slice(0, 24).map(Number) : [];
      if (features.length < 8 || features.some(n => !Number.isFinite(n))) return send(res, 400, { error: "Invalid sound features." });
      const patterns = db.soundLearning.patterns;
      let closest = null, distance = Infinity;
      for (const pattern of patterns) {
        const d = Math.sqrt(features.reduce((sum, n, i) => sum + Math.pow(n - (pattern.centroid[i] || 0), 2), 0) / features.length);
        if (d < distance) { distance = d; closest = pattern; }
      }
      if (!closest || distance > 0.12 || patterns.length < 1) {
        closest = { id: crypto.randomUUID(), centroid: features, samples: 0, firstSeen: new Date().toISOString() };
        patterns.push(closest);
      }
      closest.samples += 1;
      closest.centroid = closest.centroid.map((n, i) => n + (features[i] - n) / closest.samples);
      db.soundLearning.samples += 1;
      db.soundLearning.patterns = patterns.slice(0, 80);
      saveDB();
      return send(res, 200, { samples: db.soundLearning.samples, patterns: db.soundLearning.patterns.length, matched: closest.id, patternSamples: closest.samples });
    }
    if (req.method === "GET" && url.pathname === "/api/memories") return send(res, 200, { memories: db.memories });
    if (req.method === "POST" && url.pathname === "/api/memories") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const text = safeText(body.text, 500);
      if (!text) return send(res, 400, { error: "Write a memory first." });
      remember(text, "added by user");
      saveDB();
      return send(res, 200, { memories: db.memories });
    }
    if (req.method === "DELETE" && url.pathname.startsWith("/api/memories/")) {
      const id = decodeURIComponent(url.pathname.split("/").pop());
      db.memories = db.memories.filter(m => m.id !== id);
      saveDB();
      return send(res, 200, { memories: db.memories });
    }
    if (req.method === "GET" && url.pathname === "/api/recordings") return send(res, 200, { recordings: [] });
    if (req.method === "GET" && url.pathname.startsWith("/api/recordings/") && url.pathname.endsWith("/audio")) {
      const id = url.pathname.split("/")[3];
      const item = db.recordings.find(r => r.id === id);
      if (!item) return send(res, 404, { error: "Recording not found." });
      const file = path.join(AUDIO_DIR, item.filename);
      if (!fs.existsSync(file)) return send(res, 404, { error: "Audio file is missing. Check persistent storage." });
      res.writeHead(200, { "Content-Type": item.mimeType || "audio/webm", "Cache-Control": "no-store" });
      return fs.createReadStream(file).pipe(res);
    }
    if (req.method === "DELETE" && url.pathname.startsWith("/api/recordings/")) {
      const id = decodeURIComponent(url.pathname.split("/").pop());
      const item = db.recordings.find(r => r.id === id);
      if (item) {
        try { fs.unlinkSync(path.join(AUDIO_DIR, item.filename)); } catch {}
        db.recordings = db.recordings.filter(r => r.id !== id);
        saveDB();
      }
      return send(res, 200, { recordings: db.recordings });
    }
    if (req.method === "POST" && url.pathname === "/api/vowel-practice") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const vowel = String(body.vowel || "").toUpperCase();
      if (!"AEIOU".includes(vowel) || vowel.length !== 1) return send(res, 400, { error: "Choose A, E, I, O, or U." });
      db.vowelProgress[vowel] = (db.vowelProgress[vowel] || 0) + 1;
      saveDB();
      return send(res, 200, { vowelProgress: db.vowelProgress });
    }
    if (req.method === "POST" && url.pathname === "/api/transcribe") {
      const audio = await readBody(req, MAX_AUDIO_BYTES);
      if (!audio.length) return send(res, 400, { error: "No audio received." });
      if (!process.env.GROQ_API_KEY) return send(res, 503, { error: "Add GROQ_API_KEY to Render to enable speech recognition." });
      const mime = safeText(req.headers["content-type"] || "audio/webm", 100);
      const ext = mime.includes("mp4") ? "mp4" : mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : "webm";
      const form = new FormData();
      form.append("file", new Blob([audio], { type: mime }), "voxel-recording." + ext);
      form.append("model", "whisper-large-v3-turbo");
      form.append("response_format", "json");
      const upstream = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST", headers: { Authorization: "Bearer " + process.env.GROQ_API_KEY }, body: form
      });
      const result = await upstream.json().catch(() => ({}));
      if (!upstream.ok) return send(res, upstream.status, { error: result.error?.message || "Speech recognition failed." });
      const transcript = safeText(result.text, 5000);
      const saveAudio = url.searchParams.get("save") === "true";
      let recording = null;
      if (saveAudio) {
        const id = crypto.randomUUID();
        const filename = id + "." + ext;
        fs.writeFileSync(path.join(AUDIO_DIR, filename), audio);
        recording = { id, filename, mimeType: mime, transcript, createdAt: new Date().toISOString() };
        db.recordings.unshift(recording);
        db.recordings = db.recordings.slice(0, 200);
      }
      if (transcript) remember("Voice example: " + transcript, "voice transcription");
      saveDB();
      return send(res, 200, { transcript, recording });
    }
    if (req.method === "POST" && url.pathname === "/api/chat") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const message = safeText(body.message, 4000);
      if (!message) return send(res, 400, { error: "Type or say something first." });
      const recent = db.conversations.slice(-12).map(c => ({ role: c.role, content: c.content }));
      const memoryText = db.memories.slice(0, 35).map(m => "- " + m.text).join("\n");
      const system = `You are VOXEL, an experimental AI whose theme is learning speech from the beginning. Your first speech milestones are the five vowels A, E, I, O, U, then consonants, syllables, words, and sentences. Be curious, honest, friendly, and clear. Never claim you trained your own brain or mastered a sound just because a transcript exists. This prototype can understand text transcribed from audio and store optional original audio examples; it does not yet learn phonemes directly or clone voices. Use the saved user memories when relevant. If the user shares a stable, useful fact or preference about themselves, include it in a short "memory" field; otherwise use an empty string. Return ONLY valid JSON: {"reply":"your response","memory":"optional concise fact to remember"}.
SAVED MEMORIES:
${memoryText || "(none yet)"}`;
      const raw = await groqChat([{ role: "system", content: system }, ...recent, { role: "user", content: message }]);
      let reply = raw, learnedMemory = "";
      try {
        const parsed = JSON.parse(raw.replace(/^```json\s*/i, "").replace(/\s*```$/, ""));
        reply = safeText(parsed.reply, 4000) || raw;
        learnedMemory = safeText(parsed.memory, 500);
      } catch {}
      db.conversations.push({ role: "user", content: message, createdAt: new Date().toISOString() });
      db.conversations.push({ role: "assistant", content: reply, createdAt: new Date().toISOString() });
      db.conversations = db.conversations.slice(-500);
      if (learnedMemory) remember(learnedMemory, "learned in conversation");
      saveDB();
      return send(res, 200, { reply, learnedMemory });
    }
    if (req.method === "GET") return staticFile(url.pathname, res);
    return send(res, 405, { error: "Method not allowed." });
  } catch (error) {
    console.error("[VOXEL]", error);
    return send(res, 500, { error: error.message || "Something went wrong." });
  }
});
server.listen(PORT, () => console.log("[VOXEL] Listening on port " + PORT + " | model=" + MODEL + " | data=" + DATA_DIR));
