# Omega adapter facts

Installed package is `@future-agi/omega-core@1.7.0` from `package.json`. `dist/durable-task-journal-store.d.ts` defines `FileOmegaDurableTaskJournalStore` with `save`, `get`, and `list`. The file-backed implementation is an append-only JSONL journal with replayed records. `src/runtime.ts` constructs it at `<run>/omega.json` and uses `stepId` as the idempotency key. The adapter must preserve this file for old runs.

UNVERIFIED: Omega does not expose the plan's `now`, `random`, or `sleepUntil` as one interface. These should be implemented in Night Shift's adapter using journaled values. A crash between an effect and journal save can repeat the effect; each effect needs its own idempotency check.
