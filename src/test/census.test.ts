import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../edit.js";
import { census } from "../orchestration/census.js";

test("census captures repository evidence for planning", async () => {
  const repo = await mkdtemp(join(tmpdir(), "ns-census-"));
  try {
    await git(repo, ["init"]);
    await mkdir(join(repo, "src"));
    await mkdir(join(repo, "tests"));
    await writeFile(join(repo, "README.md"), "# Example\nResearch agenda\n");
    await writeFile(join(repo, "package.json"), '{"scripts":{"test":"node --test"}}');
    await writeFile(join(repo, "src", "app.ts"), "// TODO: verify result\n");
    await writeFile(join(repo, "tests", "app.test.ts"), "export {};\n");
    await git(repo, ["add", "."]);
    await git(repo, ["-c", "user.name=Night Shift", "-c", "user.email=night-shift@users.noreply.github.com", "commit", "-m", "seed"]);
    const result = await census(repo);
    assert.match(result.readme, /Research agenda/);
    assert.ok(result.tests.includes("tests/app.test.ts"));
    assert.ok(result.manifests.includes("package.json"));
    assert.ok(result.todos.some(line => line.includes("TODO")));
    assert.ok(result.recentCommits.some(line => line.includes("seed")));
    assert.ok(result.languages.some(item => item.extension === ".ts" && item.count === 2));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
