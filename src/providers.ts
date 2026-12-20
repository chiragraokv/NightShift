import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runOmegaAgent } from "./omega/adapter.js";
import { command, log, redact, type Shift } from "./runtime.js";
import type { Provider } from "./settings.js";

export function providerEnv(provider: Provider): NodeJS.ProcessEnv {
  const keys = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TERM", "TMPDIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME",
    "CODEX_HOME", "CLAUDE_CONFIG_DIR", "OLLAMA_HOST", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"];
  if (provider === "codex") keys.push("OPENAI_API_KEY");
  if (provider === "claude") keys.push("ANTHROPIC_API_KEY");
  return Object.fromEntries(keys.flatMap(key => process.env[key] ? [[key, process.env[key]]] : []));
}

export class ProviderError extends Error {
  constructor(readonly kind: "credits" | "failed", message: string) { super(message); }
}

export async function providerTask(shift: Shift, provider: Provider, cwd: string, id: string, prompt: string, mode: "read-only" | "edit" = "edit"): Promise<string> {
  const path = join(shift.dir, "workers", id.replace(/[^a-zA-Z0-9_-]/g, "_"), "stdout.log");
  const saved = await shift.step(id, async () => {
    await mkdir(join(shift.dir, "workers", id.replace(/[^a-zA-Z0-9_-]/g, "_")), { recursive: true, mode: 0o700 });
    if (provider === "ollama" && (id.endsWith(":lead") || id.endsWith(":lead-retry"))) {
      const output = await runOmegaAgent(shift.model, id, "Plan bounded work from the supplied repository evidence.", { prompt }, shift.remaining());
      await writeFile(path, redact(output), { mode: 0o600 });
      return path;
    }
    const args = provider === "codex" ? ["codex", "exec", ...(mode === "read-only" ? ["--sandbox", "read-only"] : ["--full-auto"]), prompt] :
      provider === "claude" ? ["claude", "--print", "--permission-mode", mode === "read-only" ? "plan" : "acceptEdits", prompt] :
      provider === "tirion" || provider === "ollama" ? [
        "tirion", ...(provider === "ollama" ? ["--build-provider-profile", "ollama", "--build-base-model", shift.model.replace(/^ollama:/, "")] : []),
        ...(mode === "read-only" ? ["--mode", "plan"] : ["--mode", "build"]),
        "--access", "workspace", "--shell-sandbox", "required", "--prompt-permission-mode", "fail-on-ask", "--prompt", prompt
      ] : [];
    await log(shift.dir, "provider-started", { provider, id });
    const result = await command(args, cwd, shift.remaining(), providerEnv(provider));
    await writeFile(path, redact(result.output), { mode: 0o600 });
    await log(shift.dir, "provider-finished", { provider, id, code: result.code, outputPath: path });
    if (result.code) {
      if (/quota|credit|usage limit|rate limit|insufficient funds/i.test(result.output)) throw new ProviderError("credits", `${provider} usage limit reached`);
      throw new ProviderError("failed", `${provider} task failed. See shift.jsonl`);
    }
    return path;
  });
  return saved === path ? readFile(path, "utf8") : saved;
}
