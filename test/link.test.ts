import { describe, expect, it } from "vitest";
import { parseLink } from "../src/link";

describe("suzuri:// links", () => {
  it("parses the supported actions", () => {
    expect(parseLink("suzuri://new")).toEqual({ action: "new" });
    expect(parseLink("suzuri://recent")).toEqual({ action: "recent" });
    expect(parseLink(`suzuri://open?file=${encodeURIComponent("メモ & a.md")}`)).toEqual({ action: "open", file: "メモ & a.md" });
  });
  it("parses a link that opens by key", () => {
    const url = `suzuri://open?key=x%3A12&title=${encodeURIComponent("障害 & 調査+α")}&project=A`;
    expect(parseLink(url)).toEqual({ action: "key", memo: { key: "x:12", title: "障害 & 調査+α", project: "A" } });
    expect(parseLink("suzuri://open?key=")).toBeNull();
  });
  it("ignores anything else", () => {
    for (const url of ["suzuri://open", "suzuri://delete?file=a.md", "https://new", "x"]) expect(parseLink(url)).toBeNull();
  });
});
