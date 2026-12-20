import { readFile } from "node:fs/promises";

async function api<T>(origin: string, path: string, headers: Record<string, string>, init: RequestInit = {}): Promise<T> {
  const response = await fetch(new URL(path, origin), {
    ...init, headers, redirect: "error", signal: AbortSignal.timeout(20_000)
  });
  if (!response.ok) throw new Error(`${origin} returned HTTP ${response.status} for ${path.split("?")[0]}`);
  return await response.json() as T;
}

export interface Pull {
  number: number; title: string; html_url: string; draft: boolean; body: string | null;
  updated_at: string; head: { sha: string }; base: { ref: string };
}
export function github<T>(path: string, init?: RequestInit) {
  const token = process.env.GITHUB_TOKEN;
  return api<T>("https://api.github.com", path, {
    Accept: "application/vnd.github+json", "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  }, init);
}

export function sonar<T>(path: string, query: Record<string, string>) {
  const token = process.env.SONAR_TOKEN;
  return api<T>("https://sonarcloud.io", path + "?" + new URLSearchParams(query),
    token ? { Authorization: `Bearer ${token}` } : {});
}

interface Scan { name: string; head_sha: string; status: string; conclusion: string | null; app: { slug: string } | null }
export function qualityGate(sha: string, scans: Scan[], context: string, app: string) {
  const scan = scans.find(check => check.name === context && check.head_sha === sha && check.app?.slug === app);
  if (scan?.status !== "completed") return "pending";
  return scan.conclusion === "success" ? "passed" : "failed";
}

export async function checks(repo: string, pr: Pull, context: string, app: string) {
  const response = await github<{ check_runs: Scan[] }>(`/repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`);
  return qualityGate(pr.head.sha, response.check_runs, context, app);
}

export interface Paper { title: string; link: string; text: string; basis: string }
interface Item { key: string; links?: { alternate?: { href: string } }; data: { title?: string; abstractNote?: string; DOI?: string; itemType: string } }
export async function searchPapers(library: string, agenda: string, token: string): Promise<Paper[]> {
  if (!/^(users|groups)\/\d+$/.test(library)) throw new Error("Invalid Zotero library");
  const terms = agenda.split(/\s+/).filter(word => word.length > 4).slice(0, 4);
  const query = new URLSearchParams({ q: terms.join(" "), limit: "20", itemType: "-attachment" });
  const items = await api<Item[]>("https://api.zotero.org", `/${library}/items/top?${query}`,
    { "Zotero-API-Key": token, "Zotero-API-Version": "3" });
  return items.filter(item => item.data.title).map(item => ({
    title: item.data.title!, link: item.links?.alternate?.href ?? `https://www.zotero.org/${library}/items/${item.key}`,
    text: item.data.abstractNote ?? "", basis: item.data.abstractNote ? "abstract" : "title only"
  }));
}
export async function papers(collection?: { library: string; key: string; fullText?: boolean }, snapshot?: string): Promise<Paper[]> {
  if (snapshot) {
    const result = JSON.parse(await readFile(snapshot, "utf8")) as Paper[];
    if (!Array.isArray(result) || result.some(p => !p.title || !p.link || typeof p.text !== "string" || !p.basis)) {
      throw new Error("Invalid Zotero snapshot");
    }
    return result;
  }
  if (!collection) throw new Error("Research requires a Zotero collection or snapshot");
  if (!/^(users|groups)\/\d+$/.test(collection.library) || !/^[A-Z0-9]+$/.test(collection.key)) throw new Error("Invalid Zotero collection");
  const token = process.env.ZOTERO_API_KEY;
  const headers = { "Zotero-API-Version": "3", ...(token ? { "Zotero-API-Key": token } : {}) };
  const get = <T>(path: string) => api<T>("https://api.zotero.org", `/${collection.library}${path}`, headers);
  const items = await get<Item[]>(`/collections/${collection.key}/items/top?limit=25`);
  return Promise.all(items.filter(i => i.data.title).map(async i => {
    let text = i.data.abstractNote ?? "";
    let basis = text ? "abstract" : "title only";
    if (collection.fullText) {
      const children = await get<Item[]>(`/items/${i.key}/children`);
      const attachment = children.find(child => child.data.itemType === "attachment");
      if (attachment) {
        const indexed = await get<{ content: string }>(`/items/${attachment.key}/fulltext`).catch(() => undefined);
        if (indexed?.content) { text = indexed.content; basis = "indexed full-text excerpt"; }
      }
    }
    return { title: i.data.title!, link: i.links?.alternate?.href ?? `https://www.zotero.org/${collection.library}/items/${i.key}`, basis, text: text.slice(0, 2800) };
  }));
}
