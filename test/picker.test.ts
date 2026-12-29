import { describe, expect, it } from "vitest";
import { parseMemo } from "../src/memo";
import { recentMemos } from "../src/picker";

const memo = (file: string, title: string, project: string) => parseMemo(file, `---\ntitle: ${title}\nproject: ${project}\n---\n`);

describe("recent memos", () => {
  const memos = [memo("a.md", "設計", "社内"), memo("b.md", "議事録", "個人"), memo("c.md", "設計案", "個人")];
  const used: Record<string, number> = { "a.md": 1, "b.md": 3, "c.md": 2 };
  const files = (query: string) => recentMemos(memos, (m) => used[m.file], query).map((m) => m.file);

  it("orders by last use", () => expect(files("")).toEqual(["b.md", "c.md", "a.md"]));
  it("matches every word across title and attributes", () => {
    expect(files("設計 個人")).toEqual(["c.md"]);
    expect(files("なし")).toEqual([]);
  });
});
