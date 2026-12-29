import type { Memo } from "./memo";

/** Memos by when they were last opened (else changed), narrowed by every word of the query (body included). */
export function recentMemos(memos: Memo[], usedAt: (m: Memo) => number, query: string): Memo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return memos
    .filter((m) => words.every((w) => `${m.title}\n${m.project}\n${m.app}\n${m.body}`.toLowerCase().includes(w)))
    .sort((a, b) => usedAt(b) - usedAt(a));
}

interface Options {
  usedAt: (m: Memo) => number;
  choose: (m: Memo) => void;
  /** The filters beside the query. */
  accepts: (m: Memo) => boolean;
  /** The line under a title. */
  info: (m: Memo) => string;
}

/**
 * Shows the list and calls `choose` with the memo picked by keyboard or mouse.
 * Returns a function that redraws the list after a filter change.
 */
export function openPicker(memos: Memo[], { usedAt, choose, accepts, info: infoOf }: Options) {
  const dialog = document.getElementById("picker") as HTMLDialogElement;
  const input = document.getElementById("picker-query") as HTMLInputElement;
  const list = document.getElementById("picker-list")!;
  let shown: Memo[] = [];
  let index = 0;

  const pick = (memo: Memo | undefined) => {
    if (!memo) return;
    dialog.close();
    choose(memo);
  };
  const highlight = () => {
    [...list.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === index)));
    list.children[index]?.scrollIntoView({ block: "nearest" });
  };
  const render = () => {
    shown = recentMemos(memos.filter(accepts), usedAt, input.value);
    index = 0;
    list.replaceChildren(
      ...shown.map((memo) => {
        const li = document.createElement("li");
        li.setAttribute("role", "option");
        li.textContent = memo.title || "無題";
        const info = document.createElement("small");
        info.textContent = infoOf(memo);
        li.append(info);
        li.onclick = () => pick(memo);
        return li;
      }),
    );
    highlight();
  };

  input.value = "";
  input.oninput = render;
  input.onkeydown = (e) => {
    // Enter and arrows belong to the IME while a word is being converted.
    if (e.isComposing || e.keyCode === 229) return;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step && shown.length) {
      e.preventDefault();
      index = (index + step + shown.length) % shown.length;
      highlight();
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(shown[index]);
    } else if (e.key === "Escape") {
      // A search field would otherwise only clear itself.
      e.preventDefault();
      dialog.close();
    }
  };
  render();
  dialog.showModal();
  input.focus();
  return render;
}
