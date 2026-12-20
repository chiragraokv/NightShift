import { createServer } from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(process.env.NIGHT_SHIFT_RUNS ?? "runs");
const web = resolve("web");
const port = Number(process.env.PORT ?? 4173);

async function json(path: string) { try { return JSON.parse(await readFile(path, "utf8")); } catch { return null; } }
async function runs() {
  const names = await readdir(root).catch(() => []);
  const result = await Promise.all(names.map(async id => {
    if (!/^[\w-]+$/.test(id)) return null;
    const dir = join(root, id);
    if (!(await stat(dir).catch(() => null))?.isDirectory()) return null;
    const saved = await json(join(dir, "run.json"));
    if (!saved?.config) return null;
    const raw = await readFile(join(dir, "shift.jsonl"), "utf8").catch(() => "");
    const events = raw.trim().split("\n").filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }).slice(-150);
    const complete = !!(await stat(join(dir, "morning.md")).catch(() => null));
    const failed = !!(await stat(join(dir, "incomplete.md")).catch(() => null));
    return { id, mode: saved.config.mode, agenda: saved.config.agenda ?? saved.config.question, deadline: saved.deadline, events, status: complete ? "complete" : failed ? "interrupted" : "running", updated: events.at(-1)?.at ?? null };
  }));
  return result.filter(Boolean).sort((a, b) => String(b?.updated).localeCompare(String(a?.updated)));
}

createServer(async (req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  try {
    if (path === "/api/runs") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(await runs())); return;
    }
    const file = path === "/" ? "index.html" : path.slice(1);
    if (!["index.html", "app.js", "style.css"].includes(file)) { res.writeHead(404); res.end(); return; }
    const body = await readFile(join(web, file));
    res.writeHead(200, { "Content-Type": file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html", "Cache-Control": "no-store" });
    res.end(body);
  } catch { res.writeHead(500); res.end("Dashboard unavailable"); }
}).listen(port, "127.0.0.1", () => console.log(`Night Shift dashboard: http://127.0.0.1:${port}`));
