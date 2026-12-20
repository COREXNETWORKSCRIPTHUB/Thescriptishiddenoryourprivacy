const express = require("express");
const app = express();

app.use(express.json({ limit: "2mb" }));
app.use(express.static(__dirname));

// เก็บสคริปต์ชั่วคราวตามชื่อ (ถ้า Restart บน Render แผนฟรีจะหาย แนะนำต่อไฟล์/DB ถ้าจะเก็บถาวร)
const scripts = new Map();

function sanitizeSlug(raw) {
  const cleaned = String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "script";
}

// หน้าเว็บรับโค้ด + ชื่อ แล้วบันทึก
app.post("/api/save", (req, res) => {
  const slug = sanitizeSlug(req.body?.name);
  const code = String(req.body?.code || "");
  if (!code.trim()) {
    return res.status(400).json({ ok: false, error: "empty code" });
  }
  scripts.set(slug, code);
  return res.json({ ok: true, slug });
});

// Route สำหรับให้ Roblox HttpGet ดึงโค้ดจริง
app.get("/run/:slug", (req, res) => {
  const slug = sanitizeSlug(req.params.slug);
  const code = scripts.get(slug);
  if (!code) {
    res.status(404).type("text/plain").send(`warn("[playpro_100] Script not found: ${slug}")`);
    return;
  }
  res.type("text/plain; charset=utf-8").send(code);
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
