import { dateOfFileName, hashContent, localHashOf, type Memo } from "./memo";

export const PROJECT_PROPERTY = "プロジェクト";
export const APP_PROPERTY = "アプリ";
export const CREATED_PROPERTY = "作成日";

export interface ApiResponse {
  status: number;
  body: any;
  retryAfter: number | null;
}
export type Transport = (method: string, path: string, body?: unknown) => Promise<ApiResponse>;

export interface RemoteSummary {
  id: string;
  title: string;
  project: string;
  app: string;
  editedAt: string;
}

export interface RemotePage extends RemoteSummary {
  markdown: string;
  /** The 作成日 column, or when the page was made if that is empty. */
  createdAt: Date;
  /** The 作成日 column is a date column with no value yet. */
  missingDate: boolean;
  /** Some content could not be represented as Markdown. */
  incomplete: boolean;
  hash: string;
}

export class NotionError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Accepts a database ID or a database URL. */
export function parseDatabaseId(input: string): string {
  const path = input.trim().split(/[?#]/)[0];
  const found = path.replace(/-/g, "").match(/[0-9a-f]{32}(?![0-9a-f])/gi);
  if (!found) throw new Error("データベースのURLまたはIDを確認してください。");
  return found[found.length - 1].toLowerCase();
}

const plain = (rich: any[] | undefined) => (rich ?? []).map((t) => t.plain_text).join("");

/**
 * A date column may hold a day without a time; the time then comes from when the
 * page was made, so that file names from the same day stay distinct.
 */
function createdAt(page: any): Date {
  const column = page.properties?.[CREATED_PROPERTY];
  const value: string = column?.date?.start ?? column?.created_time ?? "";
  const made = new Date(page.created_time);
  if (!value) return made;
  if (value.length > 10) return new Date(value);
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, made.getHours(), made.getMinutes(), made.getSeconds());
}

const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** File URLs hosted by Notion are re-signed on every read; ignore the signature. */
const stable = (markdown: string) => markdown.replace(/(https?:\/\/[^\s)"'>?]+)\?[^\s)"'>]*X-Amz-[^\s)"'>]*/g, "$1");

export class NotionClient {
  constructor(
    private transport: Transport,
    private database: string,
    private sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {}

  private async call(method: string, path: string, body?: unknown): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.transport(method, path, body);
      if (res.status === 429 && attempt < 3) {
        await this.sleep((res.retryAfter ?? 1) * 1000);
        continue;
      }
      if (res.status >= 200 && res.status < 300) return res.body;
      const hint =
        res.status === 404
          ? "（データベースやページがインテグレーションに共有されているか確認してください）"
          : res.status === 401
            ? "（トークンを確認してください）"
            : "";
      throw new NotionError(`Notion API ${res.status}: ${res.body?.message ?? "エラー"}${hint}`, res.status);
    }
  }

  private source?: { id: string; titleProperty: string; writesDate: boolean };

  /** Finds the data source and adds the project, app and creation date columns if they are missing. */
  private async dataSource() {
    if (this.source) return this.source;
    const db = await this.call("GET", `/v1/databases/${parseDatabaseId(this.database)}`);
    if (db.data_sources?.length !== 1) {
      throw new Error("データソースが1つだけのデータベースを指定してください。");
    }
    const id: string = db.data_sources[0].id;
    const schema = await this.call("GET", `/v1/data_sources/${id}`);
    const properties: Record<string, { type: string }> = schema.properties;
    const titleProperty = Object.keys(properties).find((k) => properties[k].type === "title");
    if (!titleProperty) throw new Error("データベースにタイトル列がありません。");
    const missing: Record<string, unknown> = {};
    for (const name of [PROJECT_PROPERTY, APP_PROPERTY]) {
      if (!properties[name]) missing[name] = { type: "select", select: { options: [] } };
      else if (properties[name].type !== "select") {
        throw new Error(`データベースの「${name}」列はセレクト型にしてください。`);
      }
    }
    // Notion fills a "created time" column itself; a date column is filled here.
    const created = properties[CREATED_PROPERTY]?.type;
    if (!created) missing[CREATED_PROPERTY] = { type: "date", date: {} };
    else if (created !== "date" && created !== "created_time") {
      throw new Error(`データベースの「${CREATED_PROPERTY}」列は日付型か作成日時型にしてください。`);
    }
    if (Object.keys(missing).length) {
      await this.call("PATCH", `/v1/data_sources/${id}`, { properties: missing });
    }
    return (this.source = { id, titleProperty, writesDate: created !== "created_time" });
  }

  private summary(page: any): RemoteSummary {
    const props = page.properties ?? {};
    const title = Object.values<any>(props).find((p) => p.type === "title");
    return {
      id: page.id,
      title: plain(title?.title) || "無題",
      project: props[PROJECT_PROPERTY]?.select?.name ?? "",
      app: props[APP_PROPERTY]?.select?.name ?? "",
      editedAt: page.last_edited_time,
    };
  }

  async list(): Promise<RemoteSummary[]> {
    const { id, titleProperty } = await this.dataSource();
    const query = [titleProperty, PROJECT_PROPERTY, APP_PROPERTY]
      .map((p) => `filter_properties=${encodeURIComponent(p)}`)
      .join("&");
    const pages: RemoteSummary[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.call("POST", `/v1/data_sources/${id}/query?${query}`, {
        page_size: 100,
        sorts: [{ timestamp: "last_edited_time", direction: "descending" }],
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      pages.push(...res.results.map((p: any) => this.summary(p)));
      cursor = res.has_more ? res.next_cursor : undefined;
    } while (cursor);
    return pages;
  }

  /** Returns null when the page was deleted or moved to the trash. */
  async fetch(pageId: string): Promise<RemotePage | null> {
    let page: any;
    try {
      page = await this.call("GET", `/v1/pages/${pageId}`);
    } catch (e) {
      if (e instanceof NotionError && e.status === 404) return null;
      throw e;
    }
    if (page.in_trash || page.archived) return null;
    const content = await this.call("GET", `/v1/pages/${pageId}/markdown`);
    const summary = this.summary(page);
    const column = page.properties?.[CREATED_PROPERTY];
    const markdown: string = content.markdown;
    return {
      ...summary,
      createdAt: createdAt(page),
      missingDate: column?.type === "date" && !column.date,
      markdown,
      incomplete: Boolean(content.truncated) || /<unknown[\s/>]/.test(markdown),
      hash: await hashContent(summary.title, summary.project, summary.app, stable(markdown)),
    };
  }

  /** `day` fills the 作成日 column; leave it empty to keep what Notion has. */
  private async properties(memo: Memo, day: string) {
    const { titleProperty, writesDate } = await this.dataSource();
    const select = (name: string) => ({ select: name ? { name } : null });
    return {
      [titleProperty]: { title: chunks(memo.title).map((content) => ({ text: { content } })) },
      [PROJECT_PROPERTY]: select(memo.project),
      [APP_PROPERTY]: select(memo.app),
      ...(writesDate && day ? { [CREATED_PROPERTY]: { date: { start: day } } } : {}),
    };
  }

  /**
   * Creates or overwrites the Notion page for a memo and returns the memo with
   * its sync state updated. `onCreated` runs as soon as a new page exists, so a
   * later failure cannot cause a duplicate on retry.
   */
  async upload(
    memo: Memo,
    confirm: (message: string) => Promise<boolean>,
    onCreated: (linked: Memo) => Promise<void>,
  ): Promise<Memo | null> {
    const { id } = await this.dataSource();
    const remote = memo.notionPageId ? await this.fetch(memo.notionPageId) : null;
    if (memo.notionPageId && !remote) {
      if (!(await confirm("Notion側のページが見つかりません（削除された可能性があります）。新しいページを作成しますか？"))) return null;
    }
    let pageId = remote?.id;
    if (remote) {
      if (remote.hash !== memo.remoteHash) {
        if (!(await confirm("前回の同期以降にNotion側が変更されています。ローカルの内容で上書きしますか？"))) return null;
      }
      if (remote.incomplete) {
        if (!(await confirm("NotionのページにはMarkdownで表せないブロックがあります。上書きすると失われる可能性があります。続けますか？"))) return null;
      }
      // A date already in Notion is kept. A downloaded memo may be named after
      // the day it was downloaded, so the page's own date wins when earlier.
      let day = "";
      if (remote.missingDate) {
        const made = localDay(remote.createdAt);
        const named = dateOfFileName(memo.file);
        day = named && named < made ? named : made;
      }
      await this.call("PATCH", `/v1/pages/${pageId}`, { properties: await this.properties(memo, day) });
      await this.call("PATCH", `/v1/pages/${pageId}/markdown`, {
        type: "replace_content",
        replace_content: { new_str: memo.body },
      });
    } else {
      const page = await this.call("POST", "/v1/pages", {
        parent: { type: "data_source_id", data_source_id: id },
        properties: await this.properties(memo, dateOfFileName(memo.file)),
        ...(memo.body.trim() ? { markdown: memo.body } : {}),
      });
      pageId = page.id as string;
      await onCreated({ ...memo, notionPageId: pageId, localHash: "", remoteHash: "" });
    }
    const after = await this.fetch(pageId!);
    return {
      ...memo,
      notionPageId: pageId!,
      localHash: await localHashOf(memo),
      remoteHash: after?.hash ?? "",
    };
  }

  /**
   * Returns the memo filled with the Notion page. `existing` is the local memo
   * already linked to the page, if any; otherwise `nameFor` names the new file
   * after the page's creation date.
   */
  async download(
    pageId: string,
    existing: Memo | null,
    nameFor: (createdAt: Date) => string,
    confirm: (message: string) => Promise<boolean>,
  ): Promise<Memo | null> {
    const remote = await this.fetch(pageId);
    if (!remote) throw new Error("Notion側のページが見つかりません。");
    if (existing && (await localHashOf(existing)) !== existing.localHash) {
      if (!(await confirm(`「${existing.title || "無題"}」には未アップロードの変更があります。Notionの内容で上書きしますか？`))) return null;
    }
    if (remote.incomplete) {
      if (!(await confirm("一部のブロックはMarkdownに変換できず、<unknown> と表示されます。ダウンロードしますか？"))) return null;
    }
    const memo: Memo = {
      file: existing?.file ?? nameFor(remote.createdAt),
      extra: existing?.extra ?? {},
      title: remote.title,
      project: remote.project,
      app: remote.app,
      body: remote.markdown,
      notionPageId: remote.id,
      localHash: "",
      remoteHash: remote.hash,
    };
    memo.localHash = await localHashOf(memo);
    return memo;
  }
}

/** Notion limits one rich text item to 2000 characters. */
function chunks(text: string): string[] {
  return text.match(/[\s\S]{1,2000}/g) ?? [""];
}
