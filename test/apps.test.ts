import { describe, expect, it } from "vitest";
import { activeApps, appOf, isArchivedProject, parseApps, projectChoices, projectsOf, register, type AppEntry } from "../src/apps";

const apps: AppEntry[] = [
  { name: "A", projects: ["共通", "a1"] },
  { name: "B", projects: ["共通"] },
];

describe("apps and projects", () => {
  it("lists the projects of an app", () => {
    expect(projectsOf(apps, "B")).toEqual(["共通"]);
    expect(projectsOf(apps, "")).toEqual(["共通", "a1"]);
  });
  it("finds the app only when it is unambiguous", () => {
    expect(appOf(apps, "a1")).toBe("A");
    expect(appOf(apps, "共通")).toBe("");
  });
  it("registers names coming from Notion", () => {
    const list = structuredClone(apps);
    register(list, "C", "c1");
    register(list, "B", "共通");
    register(list, "", "迷子");
    expect(list).toEqual([...apps, { name: "C", projects: ["c1"] }]);
  });
  it("validates the settings form", () => {
    expect(parseApps([{ name: " A ", projects: ["x", "", " x ", "y"], archivedProjects: ["y", "z"] }, { name: "", projects: [""] }])).toEqual([
      { name: "A", projects: ["x", "y"], archived: false, archivedProjects: ["z"] },
    ]);
    expect(() => parseApps([{ name: "", projects: ["x"] }])).toThrow();
    expect(() => parseApps([{ name: "A", projects: [] }, { name: "A", projects: [], archived: true }])).toThrow();
    expect(() => parseApps([{ name: "A", projects: ["x,y"] }])).toThrow();
  });

  it("stops offering archived names but remembers them", () => {
    const list: AppEntry[] = [
      { name: "A", projects: ["a1"], archivedProjects: ["old"] },
      { name: "Z", projects: ["z1"], archived: true },
    ];
    expect(activeApps(list)).toEqual(["A"]);
    expect(projectsOf(list, "")).toEqual(["a1"]);
    expect(appOf(list, "z1")).toBe("");
    expect(isArchivedProject(list, "A", "old")).toBe(true);
    expect(isArchivedProject(list, "", "z1")).toBe(true);
    expect(isArchivedProject(list, "A", "a1")).toBe(false);
    register(list, "A", "old");
    expect(list[0].projects).toEqual(["a1"]);
  });
});

describe("project choices for a memo", () => {
  const list: AppEntry[] = [
    { name: "A", projects: ["共通"], archivedProjects: ["old"] },
    { name: "B", projects: ["共通"] },
    { name: "C", projects: [] },
  ];
  it("offers every active project under its app", () => {
    expect(projectChoices(list, "", "")).toEqual([
      { app: "A", projects: ["共通"] },
      { app: "B", projects: ["共通"] },
    ]);
  });
  it("keeps the memo's current pair selectable", () => {
    expect(projectChoices(list, "A", "old")[0]).toEqual({ app: "A", projects: ["共通", "old"] });
    expect(projectChoices(list, "", "迷子").at(-1)).toEqual({ app: "", projects: ["迷子"] });
  });
});
