import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { checkout, git, handoff, testCommands, type Target } from "./edit.js";
import { experiment } from "./job.js";
import { github, papers, sonar, type Pull } from "./services.js";
import { type Shift } from "./runtime.js";

export type Dev = Target & { mode: "dev"; agenda: string; allowEdits?: boolean };
export type Research = Target & {
  mode: "research"; question: string; data: string; metric: string;
  zotero?: { library: string; key: string; fullText?: boolean }; paperSnapshot?: string;
  path: "existing" | "generate"; script: string; python?: string; args?: string[]; smokeArgs?: string[];
  checkpoint?: { file: string; args: string[] }; cpuSeconds: number;
};
export type Config = (Dev | Research) & { hours: number; model: string };

export async function dev(s: Shift, config: Dev) {
  if (config.allowEdits) throw new Error("Legacy editing workflow is unavailable. Use a workspace shift with Codex or Claude Code.");
  const cwd = await checkout(s, config);
  const input = await s.step("repository-evidence", async () => {
    const files = await git(cwd, ["ls-files"]);
    const [prs, findings] = await Promise.all([
      config.github ? github<Pull[]>(`/repos/${config.github}/pulls?state=open&per_page=30`)
        .then(items => items.map(pr => ({ title: pr.title, link: pr.html_url, draft: pr.draft, updated: pr.updated_at, excerpt: pr.body?.slice(0, 700) ?? "" }))) : [],
      config.sonarProject ? sonar<{ issues: { key: string; message: string; component: string; type: string }[] }>(
        "/api/issues/search", { componentKeys: config.sonarProject, resolved: "false", ps: "20" })
        .then(r => r.issues.filter(i => i.type === "CODE_SMELL" || i.type === "BUG").map(i => ({
          issue: i.key, message: i.message, file: i.component
        }))) : []
    ]);
    const docs = ["README.md", "package.json"].filter(file => files.split("\n").includes(file));
    const excerpts = await Promise.all(docs.map(async file => ({
      file, content: (await git(cwd, ["show", `${config.revision}:${file}`])).slice(0, 2000)
    })));
    return { files: files.slice(0, 3500), excerpts, prs, findings, agenda: config.agenda };
  });
  const agenda = await s.agent("planner", "Break the user agenda into bounded tasks, dependencies, and acceptance criteria. Stay within the agenda.", input);
  const [ranking, maintenance, performance, docs] = await Promise.all([
    s.agent("pr-reviewer", "Rank the supplied open PRs by urgency. Use their URLs and explain your evidence.", input),
    s.agent("maintainer", "Select small maintenance work from the approved agenda and give acceptance criteria.", { input, agenda }),
    s.agent("performance", "Identify a bounded optimization only if the agenda requests one. Explain how to benchmark it.", { input, agenda }),
    s.agent("documentation", "Identify an actionable documentation task within the agenda. State what is unverified.", { input, agenda })
  ]);
  const baseline = config.benchmark && config.allowEdits ? await testCommands(s, cwd, [config.benchmark], "benchmark-before") : [];
  let results = await testCommands(s, cwd, config.tests ?? [], "test");
  const benchmark = config.benchmark && config.allowEdits ? await testCommands(s, cwd, [config.benchmark, config.benchmark], "benchmark-after") : [];
  let review = await handoff(s, config, cwd, results.length > 0 && results.every(r => r.code === 0));
  const verification = await s.agent("verifier", "Review test and benchmark evidence. Report failures and human decisions. Only claim performance changes supported by measurements.", { results, baseline, benchmark });
  return `# Dev morning report\n\n## Agenda\n${agenda}\n\n## PR urgency\n${ranking}\n\n## Maintenance\n${maintenance}\n\n## Performance\n${performance}\n\n## Documentation\n${docs}\n\n## Verification\n${verification}\n\n${JSON.stringify(review, null, 2)}\n`;
}

export async function safePath(root: string, path: string) {
  const absolute = resolve(root, path);
  const canonical = await realpath(absolute);
  const child = relative(await realpath(root), canonical);
  if (!child || isAbsolute(child) || child === ".." || child.startsWith("../")) throw new Error("Script or checkpoint must be within the checkout");
  return canonical;
}

export async function research(s: Shift, config: Research) {
  if (config.path === "generate") throw new Error("Legacy script generation is unavailable. Use an existing script or a workspace shift.");
  const cwd = await checkout(s, config);
  const script = await safePath(cwd, config.script);
  const brief = { question: config.question, data: config.data, metric: config.metric, cpuSeconds: config.cpuSeconds };
  const sources = await s.step("zotero", async () => {
    const collected = await papers(config.zotero, config.paperSnapshot);
    return collected.slice(0, 12).map(p => ({ ...p, text: p.text.slice(0, 1400) }));
  });
  const [literature, inventory, logging] = await Promise.all([
    s.agent("literature", "Rank relevant evidence, cite supplied item URLs and label the evidence basis. Use only the supplied sources.", { brief, sources }),
    s.agent("script-reviewer", "Identify data and script prerequisites, possible pitfalls and missing details.", {
      brief, script: (await readFile(script, "utf8")).slice(0, 5000)
    }),
    s.agent("logging", "Design a concise experiment log and reporting checklist.", brief)
  ]);
  const plan = await s.agent("experiment-planner", "Specify a bounded experiment and how to measure the result. Cite evidence. Keep the requested data and metric.", { brief, literature, inventory, logging });
  const python = config.python ?? "python3";
  const checkpoint = config.checkpoint && await safePath(cwd, config.checkpoint.file).then(path => readFile(path).then(() => true), () => false);
  const argv = [python, script, ...(config.args ?? []), ...(checkpoint ? config.checkpoint!.args : [])];
  const result = await experiment(s, { argv, cwd, deadline: s.deadline - 45_000, cpuSeconds: config.cpuSeconds });
  const verification = null;
  const summary = await s.agent("research-verifier", "Report measured values from output only, label missing evidence and distinguish experiment execution from agreement with published results.", { brief, plan, result: { code: result.code, output: result.output.slice(-4500) }, verification });
  return `# Research morning report\n\n## Question\n${brief.question}\n\n## Literature\n${literature}\n\n${sources.map(p => `- [${p.title}](${p.link}) — ${p.basis}`).join("\n")}\n\n## Experiment\n${plan}\n\nCommand: ${JSON.stringify(argv)}\nExit: ${result.code}\nEvidence: [job result](job-result.json), [run log](shift.jsonl)\n\n## Findings\n${summary}\n`;
}
