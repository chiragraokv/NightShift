import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverCommands } from "../workspaces.js";

test("workspace command discovery proposes project checks without executing them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "night-shift-commands-"));
  try {
    await writeFile(join(dir, "package.json"), JSON.stringify({ scripts: { test: "echo test", build: "echo build", deploy: "echo deploy" } }));
    await writeFile(join(dir, "pyproject.toml"), "[project]\nname = 'example'\n");
    assert.deepEqual(await discoverCommands(dir), [["npm", "run", "test"], ["npm", "run", "build"], ["python3", "-m", "pytest", "-q"]]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
