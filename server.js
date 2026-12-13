const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.VOXEL_DATA_DIR || path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "voxel-memory.json");

// Render may start with no data directory. Create it before loading or saving memory.
fs.mkdirSync(DATA_DIR, { recursive: true });
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";


function emptyVowelModels() {
  return {
    A: { centroid: null, samples: 0 },
    E: { centroid: null, samples: 0 },
    I: { centroid: null, samples: 0 },
    O: { centroid: null, samples: 0 },
    U: { centroid: null, samples: 0 }
  };
}
function emptyConsonantModels() {
  return Object.fromEntries(["M","S","F","L","R"].map(letter => [letter, { centroid: null, samples: 0 }]));
}
function loadDB() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    const vowelModels = emptyVowelModels();
    const consonantModels = emptyConsonantModels();
    for (const letter of Object.keys(consonantModels)) {
      const saved = parsed.consonantModels && parsed.consonantModels[letter];
      if (saved && Array.isArray(saved.centroid) && Number.isFinite(saved.samples)) {
        consonantModels[letter] = { centroid: saved.centroid.map(Number), samples: saved.samples };
      }
    }
    for (const vowel of Object.keys(vowelModels)) {
      const saved = parsed.vowelModels && parsed.vowelModels[vowel];
      if (saved && Array.isArray(saved.centroid) && Number.isFinite(saved.samples)) {
        vowelModels[vowel] = { centroid: saved.centroid.map(Number), samples: saved.samples };
      }
    }
    return {
      memories: Array.isArray(parsed.memories) ? parsed.memories : [],
      conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
      soundLearning: parsed.soundLearning || { samples: 0, patterns: [] },
      vowelModels,
      consonantModels,
      vowelProgress: parsed.vowelProgress || { A: 0, E: 0, I: 0, O: 0, U: 0 }
    };
  } catch {
    return {
      memories: [], conversations: [],
      soundLearning: { samples: 0, patterns: [] },
      vowelModels: emptyVowelModels(),
      consonantModels: emptyConsonantModels(),
      vowelProgress: { A: 0, E: 0, I: 0, O: 0, U: 0 }
    };
  }
}
let db = loadDB();

function saveDB() {
  // Re-create the directory if storage was removed or mounted after startup.
  fs.mkdirSync(DATA_DIR, { recursive: true });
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
      return send(res, 200, { ready: true, model: MODEL, groqConfigured: Boolean(process.env.GROQ_API_KEY), memories: db.memories.length, soundSamples: db.soundLearning.samples, soundPatterns: db.soundLearning.patterns.length, vowelProgress: db.vowelProgress, trainedVowels: Object.values(db.vowelModels).filter(m => m.samples > 0).length, trainedConsonants: Object.values(db.consonantModels).filter(m => m.samples > 0).length, stage: Object.values(db.vowelModels).every(m => m.samples > 0) ? "consonants" : "vowels" });
    }
    if (req.method === "GET" && url.pathname === "/api/sound-learning") {
      const vowelsComplete = Object.values(db.vowelModels).every(model => model.samples > 0);
      return send(res, 200, {
        ...db.soundLearning,
        vowelModels: db.vowelModels,
        consonantModels: db.consonantModels,
        stage: vowelsComplete ? "consonants" : "vowels",
        vowelsComplete
      });
    }
    if (req.method === "POST" && url.pathname === "/api/learn-vowel") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const vowel = String(body.vowel || "").toUpperCase();
      const features = Array.isArray(body.features) ? body.features.slice(0, 24).map(Number) : [];
      if (!Object.prototype.hasOwnProperty.call(db.vowelModels, vowel) ||
          features.length < 8 || features.length > 24 ||
          features.some(n => !Number.isFinite(n))) {
        return send(res, 400, { error: "A valid vowel and sound features are required." });
      }
      const model = db.vowelModels[vowel];
      if (!model.centroid || model.centroid.length !== features.length) {
        model.centroid = features;
        model.samples = 1;
      } else {
        model.samples += 1;
        model.centroid = model.centroid.map((n, i) => n + (features[i] - n) / model.samples);
      }
      db.vowelProgress[vowel] = model.samples;
      saveDB();
      return send(res, 200, { vowelModels: db.vowelModels, vowelProgress: db.vowelProgress });
    }
    if (req.method === "POST" && url.pathname === "/api/recognize-vowel") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const features = Array.isArray(body.features) ? body.features.slice(0, 24).map(Number) : [];
      if (features.length < 8 || features.some(n => !Number.isFinite(n))) {
        return send(res, 400, { error: "Invalid sound features." });
      }
      let best = null, bestDistance = Infinity;
      for (const [vowel, model] of Object.entries(db.vowelModels)) {
        if (!model.centroid || model.centroid.length !== features.length || model.samples < 1) continue;
        const distance = Math.sqrt(features.reduce((sum, n, i) =>
          sum + Math.pow(n - model.centroid[i], 2), 0) / features.length);
        if (distance < bestDistance) { bestDistance = distance; best = vowel; }
      }
      return send(res, 200, {
        vowel: best,
        distance: Number.isFinite(bestDistance) ? bestDistance : null,
        trained: Object.values(db.vowelModels).filter(m => m.samples > 0).length
      });
    }
    if (req.method === "POST" && url.pathname === "/api/learn-consonant") {
      const vowelsComplete = Object.values(db.vowelModels).every(model => model.samples > 0);
      if (!vowelsComplete) return send(res, 403, { error: "Complete all five vowel sounds before unlocking consonants." });
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const letter = String(body.consonant || "").toUpperCase();
      const features = Array.isArray(body.features) ? body.features.slice(0, 24).map(Number) : [];
      if (!Object.prototype.hasOwnProperty.call(db.consonantModels, letter) ||
          features.length < 8 || features.length > 24 ||
          features.some(n => !Number.isFinite(n))) {
        return send(res, 400, { error: "A valid starter consonant and sound features are required." });
      }
      const model = db.consonantModels[letter];
      if (!model.centroid || model.centroid.length !== features.length) {
        model.centroid = features;
        model.samples = 1;
      } else {
        model.samples += 1;
        model.centroid = model.centroid.map((n, i) => n + (features[i] - n) / model.samples);
      }
      saveDB();
      return send(res, 200, { consonantModels: db.consonantModels });
    }
    if (req.method === "POST" && url.pathname === "/api/recognize-consonant") {
      const vowelsComplete = Object.values(db.vowelModels).every(model => model.samples > 0);
      if (!vowelsComplete) return send(res, 403, { error: "The consonant stage is still locked." });
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const features = Array.isArray(body.features) ? body.features.slice(0, 24).map(Number) : [];
      if (features.length < 8 || features.some(n => !Number.isFinite(n))) {
        return send(res, 400, { error: "Invalid sound features." });
      }
      let best = null, bestDistance = Infinity;
      for (const [letter, model] of Object.entries(db.consonantModels)) {
        if (!model.centroid || model.centroid.length !== features.length || model.samples < 1) continue;
        const distance = Math.sqrt(features.reduce((sum, n, i) =>
          sum + Math.pow(n - model.centroid[i], 2), 0) / features.length);
        if (distance < bestDistance) { bestDistance = distance; best = letter; }
      }
      return send(res, 200, { consonant: best, distance: Number.isFinite(bestDistance) ? bestDistance : null });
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
    if (req.method === "POST" && url.pathname === "/api/vowel-practice") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const vowel = String(body.vowel || "").toUpperCase();
      if (!"AEIOU".includes(vowel) || vowel.length !== 1) return send(res, 400, { error: "Choose A, E, I, O, or U." });
      db.vowelProgress[vowel] = (db.vowelProgress[vowel] || 0) + 1;
      saveDB();
      return send(res, 200, { vowelProgress: db.vowelProgress });
    }
    if (req.method === "POST" && url.pathname === "/api/chat") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const message = safeText(body.message, 4000);
      if (!message) return send(res, 400, { error: "Type or say something first." });
      const recent = db.conversations.slice(-12).map(c => ({ role: c.role, content: c.content }));
      const memoryText = db.memories.slice(0, 35).map(m => "- " + m.text).join("\n");
      const system = `You are VOXEL, a friendly experimental AI. The live microphone learner currently groups recurring acoustic patterns, but it does not yet understand spoken language or identify phonemes. Be curious, honest, and clear. Never claim that sound clustering means you understand a word, learned a vowel, or learned the user’s voice. Text chat is a separate feature. Use the saved user memories when relevant. If the user shares a stable, useful fact or preference about themselves, include it in a short "memory" field; otherwise use an empty string. Return ONLY valid JSON: {"reply":"your response","memory":"optional concise fact to remember"}.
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
