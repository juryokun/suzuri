import { invoke } from "@tauri-apps/api/core";
import { ask, open } from "@tauri-apps/plugin-dialog";
import type { AppEntry } from "./apps";
import type { ApiResponse } from "./notion";

export interface Config {
  memoDir: string;
  database: string;
  apps: AppEntry[];
  vim: boolean;
  /** Text size of the memo body in px. */
  fontSize: number;
  /** Where a broken settings file was moved, when the defaults replaced it. */
  recovered?: string;
}

export interface MemoFile {
  name: string;
  content: string;
  modified: number;
}

export interface Backend {
  getConfig(): Promise<Config>;
  setConfig(config: Config): Promise<void>;
  listMemos(): Promise<MemoFile[]>;
  writeMemo(name: string, content: string): Promise<void>;
  trashMemo(name: string): Promise<void>;
  /** The number of memos in `.trash`. */
  countTrash(): Promise<number>;
  /** Deletes the memos in `.trash` for good. */
  emptyTrash(): Promise<void>;
  markOpened(name: string): Promise<void>;
  getOpened(): Promise<Record<string, number>>;
  hasToken(): Promise<boolean>;
  setToken(token: string): Promise<void>;
  notion(method: string, path: string, body?: unknown): Promise<ApiResponse>;
  confirm(message: string): Promise<boolean>;
  pickFolder(current: string): Promise<string | null>;
  useAsciiInput(): Promise<void>;
  /** Whether this is a development build, which is marked on screen. */
  isDev(): Promise<boolean>;
}

export const tauriBackend: Backend = {
  getConfig: () => invoke("get_config"),
  setConfig: (config) => invoke("set_config", { config }),
  listMemos: () => invoke("list_memos"),
  writeMemo: (name, content) => invoke("write_memo", { name, content }),
  trashMemo: (name) => invoke("trash_memo", { name }),
  countTrash: () => invoke("count_trash"),
  emptyTrash: () => invoke("empty_trash"),
  markOpened: (name) => invoke("mark_opened", { name }),
  getOpened: () => invoke("get_opened"),
  hasToken: () => invoke("has_token"),
  setToken: (token) => invoke("set_token", { token }),
  useAsciiInput: () => invoke("use_ascii_input"),
  isDev: () => invoke("is_dev"),
  notion: (method, path, body) => invoke("notion_request", { method, path, body }),
  confirm: (message) => ask(message, { title: "Suzuri", kind: "warning" }),
  pickFolder: (current) => open({ directory: true, defaultPath: current }),
};
