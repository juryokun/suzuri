// In-memory backend for `npm run dev` in an ordinary browser (UI checks only).
import type { Backend, Config, MemoFile } from "./backend";

let config: Config = { memoDir: "(ブラウザプレビュー)", database: "", apps: [{ name: "Suzuri", projects: ["個人開発", "社内ツール"] }, { name: "タスク管理", projects: ["リニューアル"] }], vim: false, fontSize: 13 };
const files = new Map<string, MemoFile>([
  [
    "sample.md",
    {
      name: "sample.md",
      modified: Date.now(),
      content: `---
title: サンプルメモ
project: 個人開発
app: Suzuri
---

# 見出し1
## 見出し2

**太字**、*斜体*、~~取り消し~~、\`inline code\`、[リンク](https://example.com)

- [ ] タスク
- 箇条書き

> 引用

\`\`\`ts
const answer: number = 42; // コメント
console.log("hello", answer);
\`\`\`
`,
    },
  ],
]);

let trashed = 0;

export const previewBackend: Backend = {
  getConfig: async () => ({ ...config }),
  setConfig: async (next) => void (config = next),
  listMemos: async () => [...files.values()],
  writeMemo: async (name, content) => void files.set(name, { name, content, modified: Date.now() }),
  trashMemo: async (name) => void (files.delete(name) && trashed++),
  countTrash: async () => trashed,
  emptyTrash: async () => void (trashed = 0),
  markOpened: async () => {},
  getOpened: async () => ({}),
  hasToken: async () => false,
  setToken: async () => {},
  notion: async () => ({ status: 400, body: { message: "プレビューではNotionに接続しません" }, retryAfter: null }),
  confirm: async (message) => window.confirm(message),
  pickFolder: async () => null,
  isDev: async () => true,
  useAsciiInput: async () => {},
};
