# Tirion adapter facts

Installed `tirion --help` supports `--prompt`, `--mode`, `--access workspace`, `--shell-sandbox required`, `--prompt-permission-mode fail-on-ask`, `--build-provider-profile`, `--build-base-model`, and `--session-storage-dir`. `tirion providers list` reports configured providers, including Ollama and ChatGPT on this machine. `src/providers.ts` currently runs one headless prompt and treats exit code zero as completion.

UNVERIFIED: stable machine-readable completion schema and actual usage-limit error strings. Contract tests must cover captured outputs before depending on their shape. Cancellation should terminate the process group.
