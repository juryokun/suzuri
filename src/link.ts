export type Link = { action: "new" } | { action: "recent" } | { action: "open"; file: string };

/** Parses `suzuri://new`, `suzuri://recent` and `suzuri://open?file=…`; anything else is ignored. */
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
  const file = parsed.searchParams.get("file");
  return parsed.host === "open" && file ? { action: "open", file } : null;
}
