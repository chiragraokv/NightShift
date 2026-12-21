import { mkdir, readFile, writeFile } from "node:fs/promises";
import { agendaSchema, planSchema, reviewSchema } from "./orchestration/schemas.js";
import { join } from "node:path";
import { runOmegaAgent } from "./omega/adapter.js";
import { command, log, redact, type Shift } from "./runtime.js";
import type { Provider, AgentProfile } from "./settings.js";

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

export async function providerTask(shift: Shift, provider: Provider, cwd: string, id: string, prompt: string, mode: "read-only" | "edit" = "edit", route?: AgentProfile): Promise<string> {
  provider = route?.provider ?? provider;
  const path = join(shift.dir, "workers", id.replace(/[^a-zA-Z0-9_-]/g, "_"), "stdout.log");
  const saved = await shift.step(id, async () => {
    await mkdir(join(shift.dir, "workers", id.replace(/[^a-zA-Z0-9_-]/g, "_")), { recursive: true, mode: 0o700 });
    if (provider === "ollama" && (id.endsWith(":lead") || id.endsWith(":lead-retry"))) {
      const output = await runOmegaAgent(route?.model ? `ollama:${route.model.replace(/^ollama:/, "")}` : shift.model, id, "Plan bounded work from the supplied repository evidence.", { prompt }, shift.remaining());
      await writeFile(path, redact(output), { mode: 0o600 });
      return path;
    }
    await writeFile(join(path, "..", "prompt.txt"), redact(prompt), { mode: 0o600 });
    const schema = id === "agenda" ? agendaSchema :
      id.startsWith("review-") ? reviewSchema : /:lead(?:-retry)?$/.test(id) ? planSchema : undefined;
    const final = join(path, "..", "final.txt");
    const schemaPath = join(path, "..", "schema.json");
    if (provider === "codex") {
      if (schema) await writeFile(schemaPath, JSON.stringify(schema), { mode: 0o600 });
      await writeFile(final, "", { mode: 0o600 });
    }
    const codexSandbox = mode === "read-only" ? "read-only" : route?.permission === "full" ? "danger-full-access" : "workspace-write";
    const args = provider === "codex" ? ["codex", "exec", "--output-last-message", final, ...(route?.model ? ["--model", route.model] : []), ...(route?.effort ? ["-c", `model_reasoning_effort=${JSON.stringify(route.effort)}`] : []), ...(schema ? ["--output-schema", schemaPath] : []), "--sandbox", codexSandbox, prompt] :
      provider === "claude" ? ["claude", "--print", ...(route?.model ? ["--model", route.model] : []), "--permission-mode", mode === "read-only" ? "plan" : "acceptEdits", prompt] :
      provider === "tirion" || provider === "ollama" ? [
        "tirion", ...(route?.effort ? ["--reasoning-effort", route.effort] : []), ...(provider === "tirion" && route?.profile && route.model ? ["--build-base-model", route.model] : []), ...(provider === "ollama" ? ["--build-base-model", (route?.model ?? shift.model).replace(/^ollama:/, "")] : []),
        ...(mode === "read-only" ? ["--mode", "plan"] : ["--mode", "build"]),
        "--access", "workspace", "--shell-sandbox", "required", "--prompt-permission-mode", "fail-on-ask", "--prompt", prompt
      ] : [];
    await log(shift.dir, "provider-started", { provider, id, model: route?.model ?? null, effort: route?.effort ?? null, profile: route?.profile ?? null });
    let lastProgress = 0;
    let progress = Promise.resolve();
    const env = providerEnv(provider);
    if (provider === "ollama" || (provider === "tirion" && route?.profile)) {
      env.TIRION_BUILD_PROVIDER_PROFILE = provider === "ollama" ? "ollama" : route?.profile;
    }
    const result = await command(args, cwd, shift.remaining(), env, (bytes, stderrLines) => {
      if (provider === "tirion" || provider === "ollama") {
        for (const line of stderrLines) {
          const tool = line.match(/^tool: ([a-zA-Z0-9_-]+)/)?.[1];
          if (tool) progress = progress.then(() => log(shift.dir, "provider-tool", { provider, id, tool })).catch(() => {});
        }
      }
      const now = Date.now();
      if (now - lastProgress < 1000) return;
      lastProgress = now;
      progress = progress.then(() => log(shift.dir, "provider-progress", { provider, id, bytes })).catch(() => {});
    });
    await progress;
    await writeFile(path, redact(result.output), { mode: 0o600 });
    const usage = result.output.match(/^tirion: completed .*?, ([\w.-]+), ([\d,]+) input and ([\d,]+) output tokens, \$([\d.]+)/m);
    const observedModel = usage?.[1] ?? result.output.match(/^model: ([^\r\n]+)$/m)?.[1] ?? null;
    await log(shift.dir, "provider-finished", { provider, id, code: result.code, outputPath: path, observedModel,
      usage: usage ? { inputTokens: Number(usage[2].replaceAll(",", "")), outputTokens: Number(usage[3].replaceAll(",", "")), cost: Number(usage[4]) } : null });
    if (result.code) {
      if (/quota|credit|usage limit|rate limit|insufficient funds/i.test(result.output)) throw new ProviderError("credits", `${provider} usage limit reached`);
      throw new ProviderError("failed", `${provider} task failed. See shift.jsonl`);
    }
    if (provider === "codex") {
      const message = await readFile(final, "utf8");
      await writeFile(final, redact(message), { mode: 0o600 });
      if (message.trim()) return final;
    }
    return path;
  });
  return saved === path || saved === join(path, "..", "final.txt") ? readFile(saved, "utf8") : saved;
}
