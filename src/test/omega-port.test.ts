import test from "node:test";
import assert from "node:assert/strict";
import { MemoryOmega } from "../omega/memory.js";

test("journaled effects replay after restart without executing again", async () => {
  const first = new MemoryOmega("test-run", new Map(), () => 12345);
  const effects: string[] = [];
  const run = async (omega: MemoryOmega) => {
    const time = await omega.now();
    const results = await omega.parallel(["a", "b"].map(key => () => omega.step(key, async () => {
      effects.push(key);
      return key.toUpperCase();
    })));
    await omega.sleepUntil("next", time + 100);
    return { time, results };
  };
  const result = await run(first);
  const replayed: string[] = [];
  const resumed = first.restart();
  resumed.onReplay((key, isReplay) => { if (isReplay) replayed.push(key); });
  assert.deepEqual(await run(resumed), result);
  assert.deepEqual(effects.sort(), ["a", "b"]);
  assert.deepEqual(replayed.sort(), ["a", "b", "clock:0", "sleep:next"]);
});
