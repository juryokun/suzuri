import { describe, expect, it } from "vitest";
import { parseLink } from "../src/link";

describe("suzuri:// links", () => {
  it("parses the supported actions", () => {
    expect(parseLink("suzuri://new")).toEqual({ action: "new" });
    expect(parseLink("suzuri://recent")).toEqual({ action: "recent" });
    expect(parseLink(`suzuri://open?file=${encodeURIComponent("メモ & a.md")}`)).toEqual({ action: "open", file: "メモ & a.md" });
  });
  it("ignores anything else", () => {
    for (const url of ["suzuri://open", "suzuri://delete?file=a.md", "https://new", "x"]) expect(parseLink(url)).toBeNull();
  });
});
