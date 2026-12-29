import { createAppsForm } from "./apps-form";
import { activeApps, appOf, isArchivedProject, parseApps, projectChoices, projectsOf, register } from "./apps";
import { tauriBackend, type Backend, type Config } from "./backend";
import { createEditor } from "./editor";
import { KEY, keyedAttributes, keyedMemo } from "./keyed";
import { parseLink, type Link, type KeyedMemo } from "./link";
import { isBlank, localHashOf, newFileName, parseMemo, serializeMemo, UNTITLED, type Memo } from "./memo";
import { NotionClient, parseDatabaseId } from "./notion";
import { openPicker, recentMemos } from "./picker";

const DEFAULT_FONT = 13;
const MIN_FONT = 10;
const MAX_FONT = 32;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
const select = (id: string) => $<HTMLSelectElement>(id);

let backend: Backend = tauriBackend;
let config: Config;
let memos: Memo[] = [];
let current: Memo | null = null;
const modified = new Map<string, number>();
const unsynced = new Map<string, boolean>();
/** Memos with edits that are not on disk yet. */
const dirty = new Set<Memo>();
let saveTimer: number | undefined;
let saving: Promise<void> = Promise.resolve();

const appsForm = createAppsForm($("apps"));

const editor = createEditor($("editor"), (text) => {
  if (current) edit({ body: text });
}, () => save(), (e) => report(e), () => void backend.useAsciiInput().catch(report));

function applyConfig() {
  editor.setVim(config.vim);
  applyFontSize();
}

function applyFontSize() {
  document.documentElement.style.setProperty("--memo-font-size", `${config.fontSize}px`);
  editor.measure();
}

/** ⌘+ / ⌘- / ⌘0. The new size is kept in the settings. */
async function resizeText(size: number) {
  config.fontSize = Math.min(MAX_FONT, Math.max(MIN_FONT, size));
  applyFontSize();
  status(`文字サイズ: ${config.fontSize}px`);
  await backend.setConfig(config);
}

function save() {
  flush().then(() => status("保存しました。"), report);
}

let statusTimer: number | undefined;

/** Errors stay until clicked; other messages go away by themselves. */
function status(message: string, isError = false) {
  clearTimeout(statusTimer);
  $("status").textContent = message;
  $("status").classList.toggle("error", isError);
  if (!isError) statusTimer = window.setTimeout(() => ($("status").textContent = ""), 2500);
}

const report = (e: unknown) => status(e instanceof Error ? e.message : String(e), true);

function edit(change: Partial<Memo>) {
  if (!current) return;
  Object.assign(current, change);
  dirty.add(current);
  modified.set(current.file, Date.now());
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => flush().catch(report), 500);
}

/** Writes pending edits; writes are serialized so an older one never wins. */
function flush(): Promise<void> {
  clearTimeout(saveTimer);
  const next = saving.then(async () => {
    for (const memo of [...dirty]) {
      dirty.delete(memo);
      try {
        await write(memo);
      } catch (e) {
        dirty.add(memo);
        throw e;
      }
    }
    renderSync();
  });
  saving = next.catch(() => {});
  return next;
}

async function write(memo: Memo) {
  await backend.writeMemo(memo.file, serializeMemo(memo));
  unsynced.set(memo.file, Boolean(memo.notionPageId) && (await localHashOf(memo)) !== memo.localHash);
}

async function reload() {
  const files = await backend.listMemos();
  memos = files.map((f) => parseMemo(f.name, f.content));
  modified.clear();
  unsynced.clear();
  for (const f of files) modified.set(f.name, f.modified);
  for (const m of memos) unsynced.set(m.file, Boolean(m.notionPageId) && (await localHashOf(m)) !== m.localHash);
}

const ARCHIVED = "（アーカイブ）";

function fill(el: HTMLSelectElement, values: string[], empty: string, value: string, archived: (v: string) => boolean) {
  const all = [...new Set([...values, ...(value ? [value] : [])])];
  el.replaceChildren(new Option(empty, ""), ...all.map((v) => new Option(archived(v) ? v + ARCHIVED : v, v)));
  el.value = value;
}

const isArchivedApp = (name: string) => config.apps.some((a) => a.name === name && a.archived);

function renderFilters() {
  const app = select("filter-app");
  // Archived names stay filterable while memos still use them.
  fill(app, [...activeApps(config.apps), ...memos.map((m) => m.app).filter(Boolean)], "全アプリ", app.value, isArchivedApp);
  // Only projects of the chosen app are offered.
  const used = memos.filter((m) => !app.value || m.app === app.value).map((m) => m.project).filter(Boolean);
  const available = [...projectsOf(config.apps, app.value), ...used];
  const project = select("filter-project");
  fill(project, available, "全プロジェクト", available.includes(project.value) ? project.value : "", (p) =>
    isArchivedProject(config.apps, app.value, p),
  );
}

/** The app and project selectors of the open memo. */
function renderAttributes(memo: Memo) {
  fill(select("app"), activeApps(config.apps), "（なし）", memo.app, isArchivedApp);
  // Every project is offered; choosing one also sets its app.
  const options = projectChoices(config.apps, memo.app, memo.project).flatMap(({ app, projects }) =>
    projects.map((p) => new Option(isArchivedProject(config.apps, app, p) ? p + ARCHIVED : p, JSON.stringify([app, p]))),
  );
  select("project").replaceChildren(new Option("（なし）", ""), ...options);
  select("project").value = memo.project ? JSON.stringify([memo.app, memo.project]) : "";
}

const syncState = (m: Memo) => (!m.notionPageId ? "ローカルのみ" : unsynced.get(m.file) ? "未アップロードの変更あり" : "同期済み");

function renderSync() {
  $("sync").textContent = current ? syncState(current) : "";
  $("menu-button").classList.toggle("unsynced", Boolean(current?.notionPageId && unsynced.get(current.file)));
}

function showMenu(open: boolean) {
  $("menu").hidden = !open;
  $("menu-button").setAttribute("aria-expanded", String(open));
}

/** Redraws the search results while the search window is open. */
let renderResults = () => {};

/** The search window. */
async function openSearch() {
  await flush();
  const opened = await backend.getOpened();
  showMenu(false);
  renderFilters();
  const app = select("filter-app");
  const project = select("filter-project");
  renderResults = openPicker(memos, {
    usedAt: (m) => opened[m.file] ?? modified.get(m.file) ?? 0,
    choose: (m) => void show(m).then(() => editor.focus(), report),
    accepts: (m) => (!app.value || m.app === app.value) && (!project.value || m.project === project.value),
    info: (m) => [m.project, m.app, syncState(m)].filter(Boolean).join(" · "),
  });
}

/** Trashes a memo nothing was written in. A failure must not block the caller. */
async function discardIfBlank(memo: Memo) {
  if (!isBlank(memo)) return;
  try {
    await backend.trashMemo(memo.file);
    memos = memos.filter((m) => m.file !== memo.file);
  } catch (e) {
    report(e);
  }
}

async function show(memo: Memo | null) {
  await flush();
  // Only when moving to another memo: a reload passes through null, and the file
  // may have been filled in outside the app since it was read.
  if (memo && current && current.file !== memo.file) await discardIfBlank(current);
  current = memo;
  $("title").hidden = !memo;
  $("editor").hidden = !memo;
  $("memo-menu").hidden = !memo;
  $("empty").hidden = Boolean(memo);
  if (memo) {
    input("title").value = memo.title;
    renderAttributes(memo);
    $<HTMLButtonElement>("download").disabled = !memo.notionPageId;
    editor.load(memo.body);
    // Only used for ordering in the search window, so a failure must not block the memo.
    backend.markOpened(memo.file).catch(report);
  }
  renderSync();
}

/** Settles when the current Notion operation ends. */
let working: Promise<void> = Promise.resolve();
const busy = (label: string, task: () => Promise<void>, save = true) => (working = runBusy(label, task, save));

/** Blocks the UI during a Notion operation or a reload so the memo cannot change underneath. */
async function runBusy(label: string, task: () => Promise<void>, save: boolean) {
  const active = document.activeElement as HTMLElement | null;
  active?.blur();
  $("busy").querySelector("span")!.textContent = label;
  $("busy").hidden = false;
  document.querySelectorAll<HTMLElement>("main").forEach((e) => (e.inert = true));
  status("");
  try {
    if (save) await flush();
    await task();
  } catch (e) {
    report(e);
  } finally {
    $("busy").hidden = true;
    document.querySelectorAll<HTMLElement>("main").forEach((e) => (e.inert = false));
  }
}

function client() {
  if (!config.database) throw new Error("設定画面でNotionのデータベースを登録してください。");
  return new NotionClient((m, p, b) => backend.notion(m, p, b), config.database);
}

/** Replaces (or adds) a memo after a sync and saves it. */
async function store(memo: Memo) {
  await write(memo);
  const index = memos.findIndex((m) => m.file === memo.file);
  if (index < 0) memos.push(memo);
  else memos[index] = memo;
  if (current?.file === memo.file) current = memo;
  modified.set(memo.file, Date.now());
}

const upload = () =>
  busy("アップロード中…", async () => {
    if (!current) return;
    const result = await client().upload(current, backend.confirm, store);
    if (!result) return status("アップロードを中止しました。");
    await store(result);
    await show(result);
    status(`「${result.title || "無題"}」をアップロードしました。`);
  });

async function download(pageId: string) {
  const existing = memos.find((m) => m.notionPageId === pageId) ?? null;
  const nameFor = (createdAt: Date) => newFileName(createdAt, new Set(memos.map((m) => m.file)));
  const result = await client().download(pageId, existing, nameFor, backend.confirm);
  if (!result) return status("ダウンロードを中止しました。");
  // Names that only exist in Notion are registered locally too.
  register(config.apps, result.app, result.project);
  await backend.setConfig(config);
  await store(result);
  await show(result);
  status(`「${result.title}」をダウンロードしました。`);
}

const openRemote = () =>
  busy("一覧を取得中…", async () => {
    const pages = await client().list();
    const items = pages.map((page) => {
      const label = document.createElement("span");
      label.textContent = page.title;
      const info = document.createElement("small");
      const local = memos.some((m) => m.notionPageId === page.id);
      info.textContent = [page.project, page.app, new Date(page.editedAt).toLocaleString("ja-JP"), local ? "ローカルにあり" : ""]
        .filter(Boolean)
        .join(" · ");
      label.append(info);
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "ダウンロード";
      button.onclick = () => {
        $<HTMLDialogElement>("remote-dialog").close();
        busy("ダウンロード中…", () => download(page.id));
      };
      const li = document.createElement("li");
      li.append(label, button);
      return li;
    });
    $("remote-list").replaceChildren(...(items.length ? items : [Object.assign(document.createElement("li"), { textContent: "ページがありません。" })]));
    $<HTMLDialogElement>("remote-dialog").showModal();
  });

async function openSettings() {
  await flush();
  input("token").value = "";
  $("token-state").textContent = (await backend.hasToken()) ? "（登録済み。変更する場合のみ入力）" : "（未登録）";
  input("database").value = config.database;
  input("memo-dir").value = config.memoDir;
  appsForm.load(config.apps);
  input("vim").checked = config.vim;
  input("font-size").value = String(config.fontSize);
  $("settings-error").textContent = "";
  $<HTMLDialogElement>("settings").showModal();
}

async function saveSettings() {
  const next: Config = {
    database: input("database").value.trim(),
    memoDir: input("memo-dir").value.trim(),
    apps: parseApps(appsForm.value()),
    vim: input("vim").checked,
    fontSize: Number(input("font-size").value),
  };
  if (!Number.isInteger(next.fontSize) || next.fontSize < MIN_FONT || next.fontSize > MAX_FONT) {
    throw new Error(`文字サイズは${MIN_FONT}〜${MAX_FONT}の整数で入力してください。`);
  }
  if (next.database) parseDatabaseId(next.database);
  const token = input("token").value.trim();
  if (token) await backend.setToken(token);
  await flush();
  await backend.setConfig(next);
  config = await backend.getConfig();
  applyConfig();
  $<HTMLDialogElement>("settings").close();
  // Reload even for the same folder, so that a failed load is retried.
  const open = current?.file;
  current = null;
  memos = [];
  await show(null);
  await reload();
  await show(memos.find((m) => m.file === open) ?? null);
  status("設定を保存しました。");
}

async function createMemo(given: Partial<Memo> = {}) {
  // A new memo continues with the open one's app and project, unless archived.
  const chosenApp = current?.app ?? "";
  const appValue = isArchivedApp(chosenApp) ? "" : chosenApp;
  const chosen = current?.project ?? "";
  const project = chosen && !isArchivedProject(config.apps, chosenApp, chosen) ? chosen : "";
  const memo: Memo = {
    file: newFileName(new Date(), new Set(memos.map((m) => m.file))),
    title: UNTITLED,
    project,
    app: appValue || appOf(config.apps, project),
    body: "",
    notionPageId: "",
    localHash: "",
    remoteHash: "",
    extra: {},
    ...given,
  };
  await store(memo);
  await show(memo);
  input("title").select();
}

async function removeMemo() {
  const memo = current;
  if (!memo) return;
  if (!(await backend.confirm(`「${memo.title || "無題"}」を削除しますか？\n（保存フォルダの .trash に移動します。Notion側のページは残ります）`))) return;
  await flush();
  await backend.trashMemo(memo.file);
  memos = memos.filter((m) => m !== memo);
  current = null;
  await show(null);
}

async function emptyTrash() {
  const count = await backend.countTrash();
  if (!count) return status("ゴミ箱は空です。");
  if (!(await backend.confirm(`ゴミ箱（.trash）のメモ${count}件を完全に削除しますか？\n元に戻せません。`))) return;
  await backend.emptyTrash();
  status("ゴミ箱を空にしました。");
}

/** Reads the memo folder again, to pick up changes made outside the app. */
const reloadFolder = () =>
  busy(
    "再読み込み中…",
    async () => {
      try {
        await flush();
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        if (!(await backend.confirm(`保存できない編集があります（${reason}）。\n編集を破棄して再読み込みしますか？`))) return;
        dirty.clear();
      }
      const open = current?.file;
      // Emptied first, so nothing stale is left to edit if the folder cannot be read.
      memos = [];
      await show(null);
      await reload();
      await show(memos.find((m) => m.file === open) ?? null);
      status("再読み込みしました。");
    },
    false,
  );

/** Picks up files added since the list was loaded, keeping the open memo. */
async function refresh() {
  await flush();
  const open = current?.file;
  await reload();
  current = memos.find((m) => m.file === open) ?? null;
}

/** Opens the memo with the key, creating it the first time. */
async function openKeyed({ key, title, project }: KeyedMemo) {
  const opened = await backend.getOpened();
  const find = () => keyedMemo(memos, key, (m) => opened[m.file] ?? modified.get(m.file) ?? 0);
  if (!find()) await refresh();
  const memo = find();
  if (memo) await show(memo);
  else {
    await createMemo({
      title: title || UNTITLED,
      ...keyedAttributes(config.apps, project),
      extra: { [KEY]: key },
    });
  }
  editor.focus();
}

/** Handles `suzuri://` URLs, e.g. from a launcher. */
async function follow(link: Link) {
  await working;
  document.querySelectorAll("dialog[open]").forEach((d) => (d as HTMLDialogElement).close());
  showMenu(false);
  if (link.action === "new") {
    await createMemo();
    editor.focus();
    return;
  }
  if (link.action === "recent") return openSearch();
  if (link.action === "key") return openKeyed(link.memo);
  let memo = memos.find((m) => m.file === link.file);
  if (!memo) {
    // The file may have been added since the list was loaded.
    await refresh();
    memo = memos.find((m) => m.file === link.file);
  }
  if (!memo) {
    await show(current);
    return status(`メモが見つかりません: ${link.file}`, true);
  }
  await show(memo);
  editor.focus();
}

async function listenForLinks() {
  const { getCurrent, onOpenUrl } = await import("@tauri-apps/plugin-deep-link");
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  let queue: Promise<void> = Promise.resolve();
  let received = false;
  const handle = (urls: string[]) => {
    for (const url of urls) {
      const link = parseLink(url);
      if (!link) continue;
      queue = queue
        .then(async () => {
          await getCurrentWindow().unminimize();
          await getCurrentWindow().setFocus();
          await follow(link);
        })
        .catch(report);
    }
  };
  await onOpenUrl((urls) => {
    received = true;
    handle(urls);
  });
  // The URL that launched the app arrives before the listener exists.
  const initial = await getCurrent();
  if (initial && !received) handle(initial);
}

async function start() {
  if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
    backend = (await import("./preview")).previewBackend;
  }
  void backend.isDev().then((dev) => {
    document.documentElement.classList.toggle("dev", dev);
    document.getElementById("dev")!.hidden = !dev;
  });
  config = await backend.getConfig();
  applyConfig();
  // An unreadable memo folder must not leave the buttons (and settings) dead.
  const loadError = await reload().then(() => null, (e: unknown) => e);
  if (loadError) report(loadError);
  if (config.recovered) {
    const also = loadError ? `\n${loadError}` : "";
    status(`設定ファイルが壊れていたため、初期設定で起動しました。元のファイル: ${config.recovered}${also}`, true);
  }
  // Blank memos left behind, e.g. by quitting while one was open.
  for (const memo of [...memos]) await discardIfBlank(memo);
  // Start on the memo used last, ready to be written in.
  const opened = await backend.getOpened().catch((): Record<string, number> => ({}));
  const [last] = recentMemos(memos, (m) => opened[m.file] ?? modified.get(m.file) ?? 0, "");
  if (last) {
    await show(last);
    editor.focus();
  }

  $("new").onclick = () => createMemo().catch(report);
  $("delete").onclick = () => removeMemo().catch(report);
  $("upload").onclick = upload;
  $("download").onclick = () => busy("ダウンロード中…", () => download(current!.notionPageId));
  $("remote").onclick = openRemote;
  $("empty-trash").onclick = () => emptyTrash().catch(report);
  $("reload").onclick = reloadFolder;
  $("open-settings").onclick = () => openSettings().catch(report);
  $("save-settings").onclick = (e) => {
    e.preventDefault();
    saveSettings().catch((err) => {
      if ($<HTMLDialogElement>("settings").open) $("settings-error").textContent = String(err.message ?? err);
      else report(err);
    });
  };
  $("pick").onclick = async () => {
    const dir = await backend.pickFolder(input("memo-dir").value);
    if (dir) input("memo-dir").value = dir;
  };
  input("title").oninput = () => edit({ title: input("title").value });
  select("project").onchange = () => {
    if (!current) return;
    const value = select("project").value;
    if (!value) return edit({ project: "" });
    const [app, project] = JSON.parse(value) as [string, string];
    edit({ app, project });
    renderAttributes(current);
  };
  select("app").onchange = () => {
    if (!current) return;
    const app = select("app").value;
    const keep = projectsOf(config.apps, app).includes(current.project);
    edit({ app, project: app && keep ? current.project : "" });
    renderAttributes(current);
  };
  $("add-app").onclick = () => appsForm.add();
  // Enter in a text field would otherwise close the dialog and drop the edits.
  $("settings").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
  });
  const refilter = () => {
    renderFilters();
    renderResults();
    input("picker-query").focus();
  };
  select("filter-project").onchange = refilter;
  select("filter-app").onchange = refilter;
  $("open-search").onclick = () => openSearch().catch(report);
  $("menu-button").onclick = () => showMenu(Boolean($("menu").hidden));
  // Every button of the menu starts something else, so the menu is done.
  $("menu").addEventListener("click", (e) => {
    if (e.target instanceof HTMLButtonElement) showMenu(false);
  });
  window.addEventListener("pointerdown", (e) => {
    if (!(e.target as Element).closest("#menu, #menu-button")) showMenu(false);
  });
  $("status").onclick = () => status("");
  window.addEventListener("blur", () => void flush().catch(report));
  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "s") {
      e.preventDefault();
      save();
    }
    if (e.key === "Escape" && !$("menu").hidden) showMenu(false);
    // Not while a dialog is open or Notion is being talked to.
    if (e.metaKey && (e.key === "p" || e.key === "n")) {
      e.preventDefault();
      if ($("busy").hidden && !document.querySelector("dialog[open]")) {
        const action = e.key === "p" ? openSearch() : createMemo().then(() => showMenu(false));
        action.catch(report);
      }
    }
    // The settings dialog has its own size field, so leave it alone there.
    if (e.metaKey && !$<HTMLDialogElement>("settings").open) {
      // "+" shares a key with "=" (US) or ";" (JIS).
      const size = ["+", "=", ";"].includes(e.key)
        ? config.fontSize + 1
        : e.key === "-"
          ? config.fontSize - 1
          : e.key === "0"
            ? DEFAULT_FONT
            : null;
      if (size !== null) {
        e.preventDefault();
        resizeText(size).catch(report);
      }
    }
  });
  if ("__TAURI_INTERNALS__" in window) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    // Finish saving before the window closes; stay open if saving fails.
    await getCurrentWindow().onCloseRequested(async (event) => {
      try {
        await flush();
      } catch (e) {
        event.preventDefault();
        report(e);
        return;
      }
      if (current) await discardIfBlank(current);
    });
    await listenForLinks();
  }
}

start().catch(report);
