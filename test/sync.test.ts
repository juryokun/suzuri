import { describe, expect, it } from "vitest";
import { localHashOf, newFileName, parseMemo, serializeMemo, type Memo } from "../src/memo";
import { NotionClient, parseDatabaseId, type Transport } from "../src/notion";

const DB = "0123456789abcdef0123456789abcdef";

/** A tiny in-memory stand-in for the parts of the Notion API the app uses. */
function fakeNotion() {
  const pages = new Map<string, { properties: any; markdown: string; in_trash: boolean }>();
  const schema: Record<string, any> = { Name: { type: "title" } };
  const calls: string[] = [];
  const asPage = (id: string) => {
    const p = pages.get(id)!;
    const props: any = {};
    for (const [k, v] of Object.entries<any>(p.properties)) {
      props[k] = v.title
        ? { type: "title", title: v.title.map((t: any) => ({ plain_text: t.text.content })) }
        : "date" in v
          ? { type: "date", date: v.date }
          : { type: "select", select: v.select };
    }
    if (schema["作成日"]?.type === "date") props["作成日"] ??= { type: "date", date: null };
    return { id, created_time: new Date(2026, 11, 27, 9, 5, 3).toISOString(), properties: props, in_trash: p.in_trash, last_edited_time: "2026-12-27T00:00:00.000Z" };
  };
  const transport: Transport = async (method, path, body: any) => {
    calls.push(`${method} ${path.split("?")[0]}`);
    const ok = (b: any) => ({ status: 200, body: b, retryAfter: null });
    const [, , kind, id, sub] = path.split("?")[0].split("/");
    if (kind === "databases") return ok({ data_sources: [{ id: "ds" }] });
    if (kind === "data_sources") {
      if (sub === "query") return ok({ results: [...pages.keys()].map(asPage), has_more: false });
      if (method === "PATCH") Object.assign(schema, body.properties);
      return ok({ properties: schema });
    }
    if (method === "POST") {
      const newId = `page${pages.size + 1}`;
      pages.set(newId, { properties: body.properties, markdown: body.markdown ?? "", in_trash: false });
      return ok({ id: newId });
    }
    const page = pages.get(id);
    if (!page) return { status: 404, body: { message: "not found" }, retryAfter: null };
    if (sub === "markdown") {
      if (method === "PATCH") page.markdown = body.replace_content.new_str;
      return ok({ markdown: page.markdown, truncated: false });
    }
    if (method === "PATCH") page.properties = { ...page.properties, ...body.properties };
    return ok(asPage(id));
  };
  return { transport, pages, schema, calls };
}

const memo = (over: Partial<Memo> = {}): Memo => ({
  file: "a.md", title: "題", project: "P", app: "A", body: "# 本文\n",
  notionPageId: "", localHash: "", remoteHash: "", extra: {}, ...over,
});
const yes = async () => true;
const no = async () => false;
const ignore = async () => {};

describe("memo files", () => {
  it("round-trips front matter and keeps unknown keys", () => {
    const m = memo({ title: "a: b # c", extra: { tags: ["x"] }, body: "---\n区切り線\n" });
    expect(parseMemo("a.md", serializeMemo(m))).toEqual(m);
  });
  it("reads a plain markdown file without losing text", () => {
    const m = parseMemo("note.md", "---\nただの区切り\n---\n本文");
    expect(m.title).toBe("note");
    expect(m.body).toBe("---\nただの区切り\n---\n本文");
  });
  it("keeps an emptied title empty", () => {
    expect(parseMemo("a.md", serializeMemo(memo({ title: "" }))).title).toBe("");
    expect(parseMemo("a.md", "---\nproject: P\n---\n").title).toBe("a");
  });
  it("avoids file name collisions", () => {
    const now = new Date(2026, 11, 27, 9, 5, 3);
    expect(newFileName(now, new Set(["20261227-090503.md"]))).toBe("20261227-090503-2.md");
  });
});

describe("database id", () => {
  it("accepts a URL and ignores the view id", () => {
    expect(parseDatabaseId(`https://www.notion.so/ws/My-Memo-${DB}?v=${"f".repeat(32)}`)).toBe(DB);
    expect(parseDatabaseId("01234567-89ab-cdef-0123-456789abcdef")).toBe(DB);
    expect(() => parseDatabaseId("abc")).toThrow();
  });
});

describe("sync", () => {
  it("creates a page with attributes, then updates the same page", async () => {
    const n = fakeNotion();
    const client = new NotionClient(n.transport, DB);
    const first = (await client.upload(memo(), no, ignore))!;
    expect(Object.keys(n.schema)).toEqual(["Name", "プロジェクト", "アプリ", "作成日"]);
    expect(n.pages.get("page1")!.properties["プロジェクト"]).toEqual({ select: { name: "P" } });
    expect(first.localHash).toBe(await localHashOf(first));

    // `no` would abort if a conflict were wrongly detected.
    const second = await client.upload({ ...first, body: "更新", app: "" }, no, ignore);
    expect(second).not.toBeNull();
    expect(n.pages.size).toBe(1);
    expect(n.pages.get("page1")!.markdown).toBe("更新");
    expect(n.pages.get("page1")!.properties["アプリ"]).toEqual({ select: null });
  });

  it("does not overwrite a Notion edit without confirmation", async () => {
    const n = fakeNotion();
    const client = new NotionClient(n.transport, DB);
    const synced = (await client.upload(memo(), no, ignore))!;
    n.pages.get("page1")!.markdown = "Notionで編集";
    expect(await client.upload({ ...synced, body: "ローカル" }, no, ignore)).toBeNull();
    expect(n.pages.get("page1")!.markdown).toBe("Notionで編集");
    expect(await client.upload({ ...synced, body: "ローカル" }, yes, ignore)).not.toBeNull();
    expect(n.pages.get("page1")!.markdown).toBe("ローカル");
  });

  it("ignores re-signed file URLs", async () => {
    const n = fakeNotion();
    const client = new NotionClient(n.transport, DB);
    const synced = (await client.upload(memo({ body: "![a](https://x.test/i.png?X-Amz-Signature=1)" }), no, ignore))!;
    n.pages.get("page1")!.markdown = "![a](https://x.test/i.png?X-Amz-Signature=2)";
    expect(await client.upload(synced, no, ignore)).not.toBeNull();
  });

  it("downloads, and protects unsent local edits", async () => {
    const n = fakeNotion();
    const client = new NotionClient(n.transport, DB);
    const synced = (await client.upload(memo(), no, ignore))!;
    n.pages.get("page1")!.markdown = "Notion版";

    const fresh = (await client.download("page1", null, () => "new.md", no))!;
    expect(fresh).toMatchObject({ file: "new.md", title: "題", project: "P", app: "A", body: "Notion版" });
    expect(await client.download("page1", { ...synced, body: "未送信" }, () => "x.md", no)).toBeNull();
    expect((await client.download("page1", synced, () => "x.md", no))!.file).toBe("a.md");
    expect((await client.list())[0]).toMatchObject({ id: "page1", title: "題", project: "P" });
  });

  it("fills 作成日 from the file name and keeps a date set in Notion", async () => {
    const n = fakeNotion();
    const client = new NotionClient(n.transport, DB);
    const synced = (await client.upload(memo({ file: "20250301-120000.md" }), no, ignore))!;
    expect(n.pages.get("page1")!.properties["作成日"]).toEqual({ date: { start: "2025-03-01" } });

    n.pages.get("page1")!.properties["作成日"] = { date: { start: "2024-05-06" } };
    await client.upload(synced, no, ignore);
    expect(n.pages.get("page1")!.properties["作成日"]).toEqual({ date: { start: "2024-05-06" } });

    const name = (d: Date) => newFileName(d, new Set());
    expect((await client.download("page1", null, name, no))!.file).toBe("20240506-090503.md");
  });

  it("names a download after the page when 作成日 is empty, and fills it later", async () => {
    const n = fakeNotion();
    const client = new NotionClient(n.transport, DB);
    const synced = (await client.upload(memo(), no, ignore))!;
    const name = (d: Date) => newFileName(d, new Set());
    expect((await client.download("page1", null, name, no))!.file).toBe("20261227-090503.md");
    await client.upload({ ...synced, file: "20270101-000000.md" }, no, ignore);
    expect(n.pages.get("page1")!.properties["作成日"]).toEqual({ date: { start: "2026-12-27" } });
  });

  it("asks before recreating a trashed page", async () => {
    const n = fakeNotion();
    const client = new NotionClient(n.transport, DB);
    const synced = (await client.upload(memo(), no, ignore))!;
    n.pages.get("page1")!.in_trash = true;
    expect(await client.upload(synced, no, ignore)).toBeNull();
    expect((await client.upload(synced, yes, ignore))!.notionPageId).toBe("page2");
  });

  it("retries when rate limited", async () => {
    const n = fakeNotion();
    let limited = false;
    const client = new NotionClient(
      async (...args) => (limited ? n.transport(...args) : ((limited = true), { status: 429, body: {}, retryAfter: 2 })),
      DB,
      ignore,
    );
    expect(await client.list()).toEqual([]);
  });
});
