import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

test("stopping a shift cancels its active command group", { timeout: 10000 }, async () => {
  const runtime = resolve("dist/runtime.js");
  const child = spawn(process.execPath, ["--input-type=module", "-e",
    `import { command } from ${JSON.stringify(new URL(`file://${runtime}`).href)}; console.log('ready'); try { await command(['sleep','30'], process.cwd(), 40000); process.exitCode=2; } catch { console.log('stopped'); }`],
    { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); if (output.includes("ready")) setTimeout(() => child.kill("SIGTERM"), 100); });
  const exit = await new Promise<number | null>(resolve => child.once("close", resolve));
  assert.equal(exit, 0);
  assert.match(output, /stopped/);
});
