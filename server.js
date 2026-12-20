const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const DATA_FILE = path.join(__dirname, "scripts.json");

app.use(express.json({ limit: "5mb" }));
app.use(express.static(__dirname));

function loadScripts() {
  try {
    if (!fs.existsSync(DATA_FILE)) return {};
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    return JSON.parse(raw || "{}");
  } catch (_) {
    return {};
  }
}

function saveScripts(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), "utf8");
}

function sanitizeSlug(raw) {
  const cleaned = String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "script";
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

app.post("/api/save", (req, res) => {
  const slug = sanitizeSlug(req.body?.name);
  const code = String(req.body?.code || "");
  if (!code.trim()) {
    return res.status(400).json({ ok: false, error: "empty code" });
  }

  const scripts = loadScripts();
  scripts[slug] = code;
  saveScripts(scripts);

  return res.json({ ok: true, slug });
});

app.get("/run/:slug", (req, res) => {
  const slug = sanitizeSlug(req.params.slug);
  const scripts = loadScripts();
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
