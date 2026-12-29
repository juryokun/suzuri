import { appOf } from "./apps";
import type { AppEntry } from "./apps";
import type { Memo } from "./memo";

/** Front matter key of a memo opened by key. Kept in `extra`, so it is never sent to Notion. */
export const KEY = "key";

/** The memo with the key; the one used last when there are several. */
export function keyedMemo(memos: Memo[], key: string, usedAt: (m: Memo) => number): Memo | undefined {
  return memos.filter((m) => String(m.extra[KEY]) === key).sort((a, b) => usedAt(b) - usedAt(a))[0];
}

/** The app and project of a new memo: set only when the name is registered under exactly one app. */
export function keyedAttributes(apps: AppEntry[], project: string): { app: string; project: string } {
  const app = appOf(apps, project);
  return app ? { app, project } : { app: "", project: "" };
}
