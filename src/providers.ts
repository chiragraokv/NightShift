import { command, log, type Shift } from "./runtime.js";
import type { Provider } from "./settings.js";

export class ProviderError extends Error {
  constructor(readonly kind: "credits" | "failed", message: string) { super(message); }
}

export async function providerTask(shift: Shift, provider: Provider, cwd: string, id: string, prompt: string): Promise<string> {
  return shift.step(id, async () => {
    const args = provider === "codex" ? ["codex", "exec", "--full-auto", prompt] :
      provider === "claude" ? ["claude", "--print", "--permission-mode", "acceptEdits", prompt] :
      provider === "tirion" ? ["tirion", "--access", "workspace", "--shell-sandbox", "required", "--prompt-permission-mode", "fail-on-ask", "--prompt", prompt] : [];
    if (!args.length) return shift.agent(id + "-ollama", "Work within the approved agenda and report evidence.", { prompt });
    await log(shift.dir, "provider-started", { provider, id });
    const result = await command(args, cwd, shift.remaining());
    await log(shift.dir, "provider-finished", { provider, id, code: result.code, output: result.output });
    if (result.code) {
      if (/quota|credit|usage limit|rate limit|insufficient funds/i.test(result.output)) throw new ProviderError("credits", `${provider} usage limit reached`);
      throw new ProviderError("failed", `${provider} task failed. See shift.jsonl`);
    }
    return result.output;
  });
}
