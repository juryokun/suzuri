import { parse, stringify } from "yaml";

export interface Memo {
  /** File name inside the memo folder. */
  file: string;
  title: string;
  project: string;
  app: string;
  body: string;
  notionPageId: string;
  /** Hash of the local content at the last sync. */
  localHash: string;
  /** Hash of the Notion content at the last sync. */
  remoteHash: string;
  /** Front matter keys this app does not use, preserved as they are. */
  extra: Record<string, unknown>;
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export function parseMemo(file: string, content: string): Memo {
  let meta: Record<string, unknown> = {};
  let body = content;
  const match = FRONT_MATTER.exec(content);
  if (match) {
    try {
      const value: unknown = parse(match[1]);
      if (value && typeof value === "object" && !Array.isArray(value)) {
        meta = value as Record<string, unknown>;
        body = content.slice(match[0].length).replace(/^\r?\n/, "");
      }
    } catch {
      // Not valid YAML: keep the whole file as the body so nothing is lost.
    }
  }
  const { title, project, app, notion_page_id, local_hash, remote_hash, ...extra } = meta;
  const str = (v: unknown) => (v == null ? "" : String(v));
  return {
    file,
    // An emptied title stays empty; only a file without the key is named after itself.
    title: "title" in meta ? str(title) : file.replace(/\.md$/, ""),
    project: str(project),
    app: str(app),
    body,
    notionPageId: str(notion_page_id),
    localHash: str(local_hash),
    remoteHash: str(remote_hash),
    extra,
  };
}

export function serializeMemo(memo: Memo): string {
  const meta: Record<string, unknown> = { ...memo.extra, title: memo.title };
  if (memo.project) meta.project = memo.project;
  if (memo.app) meta.app = memo.app;
  if (memo.notionPageId) meta.notion_page_id = memo.notionPageId;
  if (memo.localHash) meta.local_hash = memo.localHash;
  if (memo.remoteHash) meta.remote_hash = memo.remoteHash;
  return `---\n${stringify(meta)}---\n\n${memo.body}`;
}

/** The title of a memo nobody has named. */
export const UNTITLED = "無題";

/**
 * Whether nothing was written in the memo, so it can be discarded. A title, a
 * Notion page or front matter added by hand is worth keeping; `key` is not,
 * as opening the key again recreates the memo.
 */
export function isBlank(memo: Memo): boolean {
  const title = memo.title.trim();
  return (
    !memo.body.trim() &&
    (!title || title === UNTITLED) &&
    !memo.notionPageId &&
    Object.keys(memo.extra).every((k) => k === "key")
  );
}

export async function hashContent(title: string, project: string, app: string, body: string): Promise<string> {
  const data = new TextEncoder().encode(JSON.stringify([title, project, app, body.trimEnd()]));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export const localHashOf = (m: Memo) => hashContent(m.title, m.project, m.app, m.body);

/** `YYYY-MM-DD` of a memo named by its creation time, or "" for any other name. */
export function dateOfFileName(file: string): string {
  const found = /^(\d{4})(\d{2})(\d{2})-\d{6}(-\d+)?\.md$/.exec(file);
  return found ? `${found[1]}-${found[2]}-${found[3]}` : "";
}

export function newFileName(now: Date, taken: Set<string>): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const base = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  let name = `${base}.md`;
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}.md`;
  return name;
}
