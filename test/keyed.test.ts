import { describe, expect, it } from "vitest";
import { keyedAttributes, keyedMemo } from "../src/keyed";
import { parseMemo, serializeMemo } from "../src/memo";

const memo = (file: string, key: string) => parseMemo(file, `---\ntitle: t\nkey: ${key}\n---\n\nbody`);

describe("memos opened by key", () => {
  it("finds the memo of a key, the one used last first", () => {
    const memos = [memo("a.md", "x:1"), memo("b.md", "x:2"), memo("c.md", "x:1")];
    const used: Record<string, number> = { "a.md": 1, "c.md": 2 };
    expect(keyedMemo(memos, "x:1", (m) => used[m.file] ?? 0)?.file).toBe("c.md");
    expect(keyedMemo(memos, "x:3", () => 0)).toBeUndefined();
  });
  it("keeps the key when the memo is saved", () => {
    expect(keyedMemo([parseMemo("a.md", serializeMemo(memo("a.md", "x:7")))], "x:7", () => 0)).toBeDefined();
  });
  it("takes over a project only when one app owns it", () => {
    const apps = [{ name: "X", projects: ["A", "B"] }, { name: "Y", projects: ["B"] }];
    expect(keyedAttributes(apps, "A")).toEqual({ app: "X", project: "A" });
    expect(keyedAttributes(apps, "B")).toEqual({ app: "", project: "" });
    expect(keyedAttributes(apps, "C")).toEqual({ app: "", project: "" });
  });
});
