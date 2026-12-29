import { describe, expect, it } from "vitest";
import { jumpLabels, jumpPoints, pointsToward } from "../src/jump";

describe("jumpLabels", () => {
  it("uses single letters while they are enough", () => {
    expect(jumpLabels(3)).toEqual(["a", "s", "d"]);
    expect(jumpLabels(26).every((l) => l.length === 1)).toBe(true);
  });

  it("never makes a label that starts another", () => {
    for (const count of [27, 100, 676, 1000]) {
      const labels = jumpLabels(count);
      expect(labels).toHaveLength(Math.min(count, 676));
      expect(new Set(labels).size).toBe(labels.length);
      expect(labels.some((a) => labels.some((b) => a !== b && b.startsWith(a)))).toBe(false);
    }
  });
});

describe("jumpPoints", () => {
  it("finds the line start and each word", () => {
    expect(jumpPoints("- [ ] buy milk")).toEqual([0, 6, 10]);
  });

  it("splits Japanese into words", () => {
    const points = jumpPoints("今日は東京へ行く");
    expect(points).toContain(0);
    expect(points).toContain(3);
  });

  it("has nothing for a blank line", () => {
    expect(jumpPoints("   ")).toEqual([]);
  });
});

describe("pointsToward", () => {
  // Words start at 10, 14 and 18.
  const line = "one two six";

  it("offers the words after the cursor, nearest first", () => {
    expect(pointsToward(line, 10, { cursor: 14, forward: true })).toEqual([18]);
    expect(pointsToward(line, 10, { cursor: 0, forward: true })).toEqual([10, 14, 18]);
  });

  it("offers the words before the cursor, nearest first", () => {
    expect(pointsToward(line, 10, { cursor: 18, forward: false })).toEqual([14, 10]);
    expect(pointsToward(line, 10, { cursor: 10, forward: false })).toEqual([]);
  });
});
