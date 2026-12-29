export type Link =
  | { action: "new" }
  | { action: "recent" }
  | { action: "open"; file: string }
  | { action: "key"; memo: KeyedMemo };

/** A memo named by the caller. `key` is any string; `title` and `project` are used only to create it. */
export interface KeyedMemo {
  key: string;
  title: string;
  project: string;
}

/** Parses `suzuri://new`, `recent`, `open?file=…` and `open?key=…&title=…&project=…`; anything else is ignored. */
export function parseLink(url: string): Link | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "suzuri:") return null;
  if (parsed.host === "new") return { action: "new" };
  if (parsed.host === "recent") return { action: "recent" };
  if (parsed.host !== "open") return null;
  const text = (name: string) => parsed.searchParams.get(name) ?? "";
  if (text("file")) return { action: "open", file: text("file") };
  const key = text("key");
  return key ? { action: "key", memo: { key, title: text("title"), project: text("project") } } : null;
}
