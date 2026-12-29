import { describe, expect, it } from "vitest";
import { isBlank, parseMemo } from "../src/memo";

const memo = (meta: string, body = "") => parseMemo("20261229-153000.md", `---\n${meta}\n---\n\n${body}`);

describe("isBlank", () => {
  it("is true for a memo nothing was written in", () => {
    for (const meta of ["title: 無題", 'title: ""', "title: 無題\nproject: p\napp: a", "title: 無題\nkey: x:1"]) {
      expect(isBlank(memo(meta)), meta).toBe(true);
    }
    expect(isBlank(memo("title: 無題", " \n\n"))).toBe(true);
  });

  it("keeps a memo with anything of its own", () => {
    expect(isBlank(memo("title: 無題", "本文"))).toBe(false);
    for (const meta of ["title: 買い物", "title: 無題\nnotion_page_id: abc", "title: 無題\ntags: [a]"]) {
      expect(isBlank(memo(meta)), meta).toBe(false);
    }
    // Without a title key the memo is named after its file.
    expect(isBlank(parseMemo("note.md", ""))).toBe(false);
  });
});
