import { describe, expect, it } from "vitest";
import { parseLink } from "../src/link";

describe("shirusu:// links", () => {
  it("parses the supported actions", () => {
    expect(parseLink("shirusu://new")).toEqual({ action: "new" });
    expect(parseLink("shirusu://recent")).toEqual({ action: "recent" });
    expect(parseLink(`shirusu://open?file=${encodeURIComponent("メモ & a.md")}`)).toEqual({ action: "open", file: "メモ & a.md" });
  });
  it("ignores anything else", () => {
    for (const url of ["shirusu://open", "shirusu://delete?file=a.md", "https://new", "x"]) expect(parseLink(url)).toBeNull();
  });
});
