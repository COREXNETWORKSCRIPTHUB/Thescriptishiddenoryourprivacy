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

app.get("/run/:slug", (req, res) => {
  const slug = sanitizeSlug(req.params.slug);
  const code = scripts.get(slug);
  if (!code) {
    res.status(404).type("text/plain; charset=utf-8").send(`warn("[playpro_100] Script not found: ${slug}")`);
    return;
  }
  res.type("text/plain; charset=utf-8").send(toProtectedLua(code));
});
