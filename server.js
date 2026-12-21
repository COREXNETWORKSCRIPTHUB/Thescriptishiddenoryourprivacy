const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
const SCRIPTS_FILE = path.join(__dirname, "scripts.json");
const ALIASES_FILE = path.join(__dirname, "aliases.json");

// ตั้งค่าใน Render Environment Variables ได้เลย (ถ้าไม่ตั้งจะใช้ค่าเริ่มต้นชั่วคราว)
const SECRET_KEY = process.env.SCRIPT_API_SECRET || "playpro_100_change_this_secret_key";
const ADMIN_TOKEN = process.env.SCRIPT_API_ADMIN_TOKEN || "";

app.use(express.json({ limit: "5mb" }));
app.use(express.static(__dirname));

// เปิด CORS แบบยืดหยุ่นสำหรับเรียก API จากหน้าเว็บ/เครื่องมือของคุณ
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-api-key");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

function readJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) return {};
    return JSON.parse(fs.readFileSync(filePath, "utf8") || "{}");
  } catch (_) {
    return {};
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}

function sanitizeSlug(raw) {
  const cleaned = String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "script";
}

function deriveKey(customKey) {
  const material = customKey ? `${SECRET_KEY}:${String(customKey)}` : SECRET_KEY;
  return crypto.createHash("sha256").update(material).digest();
}

function xorBytes(buf, keyBuf) {
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i += 1) {
    out[i] = buf[i] ^ keyBuf[i % keyBuf.length];
  }
  return out;
}

// รูปแบบของ API เรา: PX1.<payload_base64url>.<sig_base64url>
function packPayload(sourceText, customKey = "") {
  const key = deriveKey(customKey);
  const plain = Buffer.from(String(sourceText), "utf8");
  const cipher = xorBytes(plain, key);
  const payloadB64 = cipher.toString("base64url");
  const sig = crypto
    .createHmac("sha256", key)
    .update(payloadB64)
    .digest("base64url");
  return `PX1.${payloadB64}.${sig}`;
}

function unpackPayload(token, customKey = "") {
  const parts = String(token || "").trim().split(".");
  if (parts.length !== 3 || parts[0] !== "PX1") {
    throw new Error("รูปแบบแพ็กเกจไม่ถูกต้อง (ต้องเป็น PX1.<payload>.<sig>)");
  }
  const [, payloadB64, sig] = parts;
  const key = deriveKey(customKey);
  const expectedSig = crypto
    .createHmac("sha256", key)
    .update(payloadB64)
    .digest("base64url");

  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new Error("คีย์ไม่ถูกต้องหรือข้อมูลถูกแก้ไข");
  }

  const cipher = Buffer.from(payloadB64, "base64url");
  const plain = xorBytes(cipher, key);
  return plain.toString("utf8");
}

function decodeByteArrayLua(raw) {
  const match = String(raw || "").match(/(?:local\s+)?_b\s*=\s*\{([\s\S]*?)\}/i);
  if (!match) return null;
  const nums = match[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((n) => Number(n));
  if (!nums.length || nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    throw new Error("Byte Array ไม่ถูกต้อง");
  }
  return Buffer.from(nums).toString("utf8");
}

function toProtectedLua(source) {
  const bytes = Array.from(Buffer.from(source, "utf8")).join(",");
  return [
    "--Viewing this script is not permitted--",
    `local _b={${bytes}}`,
    "local _s=table.create(#_b)",
    "for _i=1,#_b do _s[_i]=string.char(_b[_i]) end",
    "local _fn=(loadstring or load)(table.concat(_s))",
    "if not _fn then warn('[playpro_100] compile failed') return end",
    "task.spawn(function() local ok,err=pcall(_fn) if not ok then warn('[playpro_100] runtime:',err) end end)"
  ].join("\n");
}

function requireAdminIfConfigured(req, res, next) {
  if (!ADMIN_TOKEN) return next();
  const provided = req.headers["x-api-key"] || req.body?.apiKey;
  if (provided !== ADMIN_TOKEN) {
    return res.status(401).json({ ok: false, error: "unauthorized" });
  }
  next();
}

// เช็กสถานะ API
app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "playpro-script-api", format: "PX1" });
});

// เข้ารหัสโค้ดเป็นรูปแบบ PX1 ของเรา
app.post("/api/encode", requireAdminIfConfigured, (req, res) => {
  const code = String(req.body?.code || "");
  const customKey = String(req.body?.key || "");
  if (!code.trim()) {
    return res.status(400).json({ ok: false, error: "empty code" });
  }
  const token = packPayload(code, customKey);
  return res.json({ ok: true, format: "PX1", token });
});

// ถอดรหัส: รองรับ PX1, Alias ที่บันทึกไว้ และ Byte Array
app.post("/api/decode", (req, res) => {
  const input = String(req.body?.input ?? req.body?.code ?? req.body?.key ?? "").trim();
  const customKey = String(req.body?.secretKey || "");
  if (!input) {
    return res.status(400).json({ ok: false, error: "empty input" });
  }

  try {
    // 1) เช็ก Alias ที่เคยผูกไว้ก่อน (เช่น /Spsi#101922003/doweii/soek)
    const aliases = readJson(ALIASES_FILE);
    if (Object.prototype.hasOwnProperty.call(aliases, input)) {
      const entry = aliases[input];
      const code = entry.startsWith("PX1.") ? unpackPayload(entry, customKey) : entry;
      return res.json({ ok: true, source: "alias", code });
    }

    // 2) เช็กแพ็กเกจ PX1 ของเรา
    if (input.startsWith("PX1.")) {
      const code = unpackPayload(input, customKey);
      return res.json({ ok: true, source: "px1", code });
    }

    // 3) เช็ก Byte Array แบบเก่า
    const byteDecoded = decodeByteArrayLua(input);
    if (byteDecoded !== null) {
      return res.json({ ok: true, source: "byte_array", code: byteDecoded });
    }

    return res.status(404).json({
      ok: false,
      error: "ไม่พบข้อมูลในระบบ และไม่ใช่รูปแบบ PX1 หรือ Byte Array"
    });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message || "decode failed" });
  }
});

// บันทึกคู่รหัสสั้น (Alias) -> โค้ดจริง (เก็บแบบ PX1 ถ้ามีคีย์หรือเข้ารหัสอัตโนมัติ)
app.post("/api/alias/save", requireAdminIfConfigured, (req, res) => {
  const aliasKey = String(req.body?.key || "").trim();
  const code = String(req.body?.code || "");
  const customKey = String(req.body?.secretKey || "");
  const encryptAtRest = Boolean(req.body?.encrypt);

  if (!aliasKey || !code.trim()) {
    return res.status(400).json({ ok: false, error: "key and code required" });
  }

  const aliases = readJson(ALIASES_FILE);
  aliases[aliasKey] = encryptAtRest ? packPayload(code, customKey) : code;
  writeJson(ALIASES_FILE, aliases);

  return res.json({ ok: true, key: aliasKey, encrypted: encryptAtRest });
});

// Endpoint แยกสำหรับเรียกถอดรหัส Alias โดยตรง
app.post("/api/alias/decode", (req, res) => {
  const aliasKey = String(req.body?.key || "").trim();
  const customKey = String(req.body?.secretKey || "");
  const aliases = readJson(ALIASES_FILE);

  if (!Object.prototype.hasOwnProperty.call(aliases, aliasKey)) {
    return res.status(404).json({ ok: false, error: "alias not found" });
  }

  try {
    const entry = aliases[aliasKey];
    const code = entry.startsWith("PX1.") ? unpackPayload(entry, customKey) : entry;
    return res.json({ ok: true, key: aliasKey, code });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message || "decode failed" });
  }
});

// บันทึกสคริปต์ตามชื่อ slug
app.post("/api/save", requireAdminIfConfigured, (req, res) => {
  const slug = sanitizeSlug(req.body?.name);
  const code = String(req.body?.code || "");
  if (!code.trim()) {
    return res.status(400).json({ ok: false, error: "empty code" });
  }
  const scripts = readJson(SCRIPTS_FILE);
  scripts[slug] = code;
  writeJson(SCRIPTS_FILE, scripts);
  return res.json({ ok: true, slug });
});

// Route ให้ Roblox HttpGet ดึงโค้ดที่ห่อ Byte Array แล้ว
app.get("/run/:slug", (req, res) => {
  const slug = sanitizeSlug(req.params.slug);
  const scripts = readJson(SCRIPTS_FILE);
  const code = scripts[slug];
  if (!code) {
    res
      .status(404)
      .type("text/plain; charset=utf-8")
      .send(`warn("[playpro_100] Script not found: ${slug}")`);
    return;
  }
  res.type("text/plain; charset=utf-8").send(toProtectedLua(code));
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
