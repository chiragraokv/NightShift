import { git } from "../edit.js";
import { command } from "../runtime.js";

export async function integrateCommit(review: string, commit: string, timeoutMs: number): Promise<"integrated" | "conflict"> {
  const equivalent = await git(review, ["cherry", "HEAD", commit]);
  if (equivalent.split("\n").some(line => line.startsWith("- "))) return "integrated";
  const result = await command(["git", "-c", "user.name=Night Shift", "-c", "user.email=night-shift@users.noreply.github.com", "cherry-pick", "-x", commit], review, timeoutMs);
  if (result.code === 0) return "integrated";
  await command(["git", "cherry-pick", "--abort"], review, 10000);
  return "conflict";
}
