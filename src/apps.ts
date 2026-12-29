/** An app and the projects that belong to it. Archived names are no longer offered. */
export interface AppEntry {
  name: string;
  projects: string[];
  archived?: boolean;
  archivedProjects?: string[];
}

const unique = (names: string[]) => [...new Set(names.filter(Boolean))];

export const activeApps = (apps: AppEntry[]) => apps.filter((a) => !a.archived).map((a) => a.name);

/** Active projects of one app, or of every active app when none is chosen. */
export function projectsOf(apps: AppEntry[], app: string): string[] {
  return unique(apps.filter((a) => (app ? a.name === app : !a.archived)).flatMap((a) => a.projects));
}

/** The app owning a project, or "" when there is none or more than one. */
export function appOf(apps: AppEntry[], project: string): string {
  const owners = apps.filter((a) => !a.archived && a.projects.includes(project));
  return owners.length === 1 ? owners[0].name : "";
}

/** True when the project is archived (within `app`, or everywhere). */
export function isArchivedProject(apps: AppEntry[], app: string, project: string): boolean {
  const scope = apps.filter((a) => !app || a.name === app);
  const active = scope.some((a) => !a.archived && a.projects.includes(project));
  return !active && scope.some((a) => a.projects.includes(project) || a.archivedProjects?.includes(project));
}

/** Adds an app, and a project under it, if they are not registered yet. */
export function register(apps: AppEntry[], app: string, project: string) {
  if (!app) return;
  let entry = apps.find((a) => a.name === app);
  if (!entry) apps.push((entry = { name: app, projects: [] }));
  if (project && !entry.projects.includes(project) && !entry.archivedProjects?.includes(project)) {
    entry.projects.push(project);
  }
}

/** Cleans up and validates the apps edited in the settings dialog. */
export function parseApps(rows: AppEntry[]): AppEntry[] {
  const check = (name: string) => {
    // Notion does not allow commas in select options.
    if (name.includes(",") || name.length > 100) throw new Error(`「${name}」は使えません（カンマなし・100文字以内）。`);
    return name;
  };
  const clean = (names: string[] = []) => unique(names.map((s) => s.trim())).map(check);
  const apps: AppEntry[] = [];
  for (const row of rows) {
    const name = row.name.trim();
    const projects = clean(row.projects);
    const archivedProjects = clean(row.archivedProjects).filter((p) => !projects.includes(p));
    if (!name && !projects.length && !archivedProjects.length) continue;
    if (!name) throw new Error("アプリ名を入力してください。");
    if (apps.some((a) => a.name === name)) throw new Error(`アプリ「${name}」が重複しています（アーカイブ済みも確認してください）。`);
    apps.push({ name: check(name), projects, archived: Boolean(row.archived), archivedProjects });
  }
  return apps;
}

/**
 * Projects a memo can choose, grouped by app. The memo's current pair is
 * included even when it is archived or unregistered.
 */
export function projectChoices(apps: AppEntry[], app: string, project: string): { app: string; projects: string[] }[] {
  const groups = apps.filter((a) => !a.archived).map((a) => ({ app: a.name, projects: unique(a.projects) }));
  if (project) {
    const own = groups.find((g) => g.app === app);
    if (!own) groups.push({ app, projects: [project] });
    else if (!own.projects.includes(project)) own.projects.push(project);
  }
  return groups.filter((g) => g.projects.length);
}
