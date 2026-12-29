import type { AppEntry } from "./apps";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: object = {}, ...children: Node[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

const button = (label: string, onclick: () => void) => el("button", { type: "button", textContent: label, onclick });

/** The app/project editor of the settings dialog. Returns the edited list on demand. */
export function createAppsForm(root: HTMLElement) {
  let apps: AppEntry[] = [];
  /** Which "archived" sections are open, kept across redraws. */
  const expanded = new Set<object>();

  const section = (key: object, count: number, rows: Node[]) => {
    const details = el("details", { open: expanded.has(key) }, el("summary", { textContent: `アーカイブ済み（${count}）` }), ...rows);
    details.ontoggle = () => void (details.open ? expanded.add(key) : expanded.delete(key));
    return details;
  };

  function field(value: string, label: string, oninput: (value: string) => void) {
    const input = el("input", { value, placeholder: label, ariaLabel: label });
    input.oninput = () => oninput(input.value);
    return input;
  }

  function card(app: AppEntry) {
    const archivedProjects = (app.archivedProjects ??= []);
    const projects = app.projects.map((name, i) =>
      el(
        "div",
        { className: "row project-row" },
        field(name, "プロジェクト名", (v) => (app.projects[i] = v)),
        button("アーカイブ", () => {
          const [moved] = app.projects.splice(i, 1);
          if (moved.trim()) archivedProjects.push(moved);
          draw();
        }),
        button("削除", () => {
          app.projects.splice(i, 1);
          draw();
        }),
      ),
    );
    const node = el(
      "div",
      { className: "app-entry" },
      el(
        "div",
        { className: "row" },
        field(app.name, "アプリ名", (v) => (app.name = v)),
        button("アーカイブ", () => {
          app.archived = true;
          draw();
        }),
        button("削除", () => {
          apps.splice(apps.indexOf(app), 1);
          draw();
        }),
      ),
      ...projects,
      button("＋ プロジェクトを追加", () => {
        app.projects.push("");
        draw();
        root.querySelectorAll(".app-entry")[apps.filter((a) => !a.archived).indexOf(app)]
          .querySelector<HTMLInputElement>(".project-row:last-of-type input")
          ?.focus();
      }),
    );
    if (archivedProjects.length) {
      node.append(
        section(
          app,
          archivedProjects.length,
          archivedProjects.map((name, i) =>
            el(
              "div",
              { className: "row archived-row" },
              el("span", { textContent: name }),
              button("戻す", () => {
                app.projects.push(...archivedProjects.splice(i, 1));
                draw();
              }),
            ),
          ),
        ),
      );
    }
    return node;
  }

  function draw() {
    const archived = apps.filter((a) => a.archived);
    root.replaceChildren(...apps.filter((a) => !a.archived).map(card));
    if (archived.length) {
      const rows = archived.map((app) =>
        el(
          "div",
          { className: "row archived-row" },
          el("span", { textContent: app.name || "（名称なし）" }),
          button("戻す", () => {
            app.archived = false;
            draw();
          }),
        ),
      );
      root.append(section(root, archived.length, rows));
    }
  }

  return {
    load(entries: AppEntry[]) {
      apps = structuredClone(entries);
      expanded.clear();
      if (!apps.length) apps.push({ name: "", projects: [] });
      draw();
    },
    add() {
      apps.push({ name: "", projects: [] });
      draw();
      [...root.querySelectorAll<HTMLInputElement>('.app-entry input[aria-label="アプリ名"]')].at(-1)?.focus();
    },
    value: () => apps,
  };
}
