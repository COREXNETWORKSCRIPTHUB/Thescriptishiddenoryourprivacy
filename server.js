const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

// เสิร์ฟหน้าเว็บ index.html ที่อยู่โฟลเดอร์เดียวกับ server.js (ถ้ามี)
app.use(express.static(__dirname));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"), (err) => {
    if (err) {
      res.type("text/plain; charset=utf-8").send("Server is running. Use /run?code=...");
    }
  });
});

// รับ ?id=...&code=... แล้วถอดรหัส Base64 (UTF-8) ส่งกลับเป็นข้อความดิบ
app.get("/run", (req, res) => {
  const rawCode = req.query.code;
  if (!rawCode) {
    return res.status(400).type("text/plain; charset=utf-8").send("missing code");
  }

  try {
    // รองรับทั้งกรณี encodeURIComponent มาแล้ว และกรณีส่ง Base64 ตรงๆ (รวมถึง + ที่กลายเป็นช่องว่างใน query)
    const normalized = decodeURIComponent(String(rawCode)).replace(/ /g, "+");
    const decoded = Buffer.from(normalized, "base64").toString("utf8");

    if (!decoded) {
      return res.status(400).type("text/plain; charset=utf-8").send("empty code");
    }

    res.type("text/plain; charset=utf-8").send(decoded);
  } catch (err) {
    res.status(400).type("text/plain; charset=utf-8").send("invalid code");
  }
});

app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
