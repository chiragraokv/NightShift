import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

type Model = {
  model: string;
  displayName: string;
  supportedReasoningEfforts?: Array<{ reasoningEffort: string }>;
  inputModalities?: string[];
};

export function discoverCodexModels(): Promise<Model[]> {
  return new Promise((resolve, reject) => {
    const child = spawn("codex", ["app-server", "--listen", "stdio://"], { stdio: ["pipe", "pipe", "ignore"] });
    const input = createInterface({ input: child.stdout });
    const models: Model[] = [];
    const timer = setTimeout(() => finish(new Error("Codex model discovery timed out")), 8000);
    function finish(error?: Error) {
      clearTimeout(timer);
      input.close();
      child.kill();
      if (error) reject(error);
      else resolve(models);
    }
    function send(message: object) {
      child.stdin.write(JSON.stringify(message) + "\n");
    }
    child.on("error", finish);
    child.stdin.on("error", finish);
    child.on("exit", () => finish(new Error("Codex app server exited during discovery")));
    input.on("line", line => {
      try {
        const message = JSON.parse(line);
        if (message.id === 1 && message.result) {
          send({ method: "initialized", params: {} });
          send({ id: 2, method: "model/list", params: { limit: 100 } });
        } else if (message.id === 2 && Array.isArray(message.result?.data)) {
          models.push(...message.result.data);
          if (message.result.nextCursor) {
            send({ id: 2, method: "model/list", params: { limit: 100, cursor: message.result.nextCursor } });
          } else finish();
        } else if (message.error && [1, 2].includes(message.id)) finish(new Error(message.error.message));
      } catch (error) { finish(error as Error); }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "night-shift", version: "2.3" } } });
  });
}
