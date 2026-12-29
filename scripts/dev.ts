// Local stand-in for Vercel: static files from public/, the same API handler, no extra dependencies.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { handleHandover } from "../src/http.js";

const port = Number(process.env.PORT ?? 3000);
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".md": "text/plain" };

createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  if (pathname === "/handover" || pathname === "/api/handover") {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const response = await handleHandover(new Request(`http://localhost${pathname}`, { method: req.method, body: hasBody ? Buffer.concat(chunks) : undefined }));
    res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
    return;
  }
  const path = normalize(pathname === "/" ? "/index.html" : pathname);
  const file = path.startsWith("/data/") ? join(".", path) : join("public", path);
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": `${types[extname(file)] ?? "application/octet-stream"}; charset=utf-8`,
      "Content-Security-Policy": "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    }).end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));
