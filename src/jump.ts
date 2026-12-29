// Label jump for Vim mode (like EasyMotion / hop) in two steps: `s` (after the
// cursor) or `S` (before it) labels the words of the cursor's line and the other
// lines; choosing a line then labels its words.

import { Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { getCM, Vim } from "@replit/codemirror-vim";

/** Home row first. */
const KEYS = "asdfghjklqwertyuiopzxcvbnm";

/**
 * `count` labels (at most 676), none a prefix of another. Single letters come
 * first; only as many letters as needed start a two-letter label.
 */
export function jumpLabels(count: number): string[] {
  const n = Math.min(count, KEYS.length ** 2);
  let prefixes = 0;
  while (KEYS.length - prefixes + prefixes * KEYS.length < n) prefixes++;
  const singles = KEYS.length - prefixes;
  const labels = [...KEYS.slice(0, singles)];
  for (const first of KEYS.slice(singles)) for (const second of KEYS) labels.push(first + second);
  return labels.slice(0, n);
}

const segmenter = new Intl.Segmenter("ja", { granularity: "word" });

/** Offsets worth jumping to in one line: its first character and each word (Japanese included). */
export function jumpPoints(line: string): number[] {
  const points = new Set<number>();
  const first = line.search(/\S/);
  if (first >= 0) points.add(first);
  for (const part of segmenter.segment(line)) if (part.isWordLike) points.add(part.index);
  return [...points].sort((a, b) => a - b);
}

/** The cursor offset a jump starts from, and which side of it is offered. */
export interface Origin {
  cursor: number;
  forward: boolean;
}

/** Jump points of the line starting at `from` that are on the offered side, nearest first. */
export function pointsToward(line: string, from: number, { cursor, forward }: Origin): number[] {
  const points = jumpPoints(line).map((offset) => from + offset);
  return forward ? points.filter((p) => p > cursor) : points.filter((p) => p < cursor).reverse();
}

interface Target {
  pos: number;
  label: string;
  /** A whole line, whose words are still to be labelled. */
  line: boolean;
}

/** The labels on screen and the letters typed so far; null when not jumping. */
type Jump = { origin: Origin; targets: Target[]; typed: string } | null;

const setJump = StateEffect.define<Jump>();

class Label extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: Label) {
    return other.text === this.text;
  }
  toDOM() {
    // A zero-width anchor, so labels cover the text without moving it.
    const anchor = document.createElement("span");
    anchor.className = "cm-jump";
    anchor.appendChild(document.createElement("span")).textContent = this.text;
    return anchor;
  }
}

const jumpState = StateField.define<Jump>({
  create: () => null,
  update(jump, tr) {
    for (const e of tr.effects) if (e.is(setJump)) return e.value;
    // Anything else that edits or moves the cursor cancels the jump.
    return tr.docChanged || tr.selection ? null : jump;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (jump) =>
      Decoration.set(
        (jump?.targets ?? [])
          .filter((t) => t.label.startsWith(jump!.typed))
          .map((t) => Decoration.widget({ widget: new Label(t.label.slice(jump!.typed.length)), side: -1 }).range(t.pos)),
        true,
      ),
    ),
});

/** Labels the words and then the lines, so the words get the shorter labels. */
function labelled(words: number[], lines: number[] = []): Target[] {
  const positions = [...words, ...lines];
  return jumpLabels(positions.length).map((label, i) => ({ pos: positions[i], label, line: i >= words.length }));
}

/** Whether a position is scrolled into view. */
function onScreen(view: EditorView, pos: number) {
  const screen = view.scrollDOM.getBoundingClientRect();
  const coords = view.coordsAtPos(pos);
  return Boolean(coords && coords.bottom > screen.top && coords.top < screen.bottom);
}

/** The words of the line at `at` on the offered side, nearest first. */
function wordsAt(view: EditorView, at: number, origin: Origin): number[] {
  const line = view.state.doc.lineAt(at);
  return pointsToward(line.text, line.from, origin).filter((pos) => onScreen(view, pos));
}

/** First step: the words of the cursor's line, and the other lines on the offered side, nearest first. */
function firstTargets(view: EditorView, origin: Origin): Target[] {
  const { doc } = view.state;
  const current = doc.lineAt(origin.cursor).number;
  const lines: number[] = [];
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      const offered = line.number !== current && line.number > current === origin.forward;
      if (offered && onScreen(view, line.from)) lines.push(line.from);
      pos = line.to + 1;
    }
  }
  if (!origin.forward) lines.reverse();
  return labelled(wordsAt(view, origin.cursor, origin), lines);
}

/** An otherwise unused key that runs the motion to the chosen target. */
const GO = "<F20>";
let destination = 0;

let defined = false;
function defineJump() {
  if (defined) return;
  defined = true;
  Vim.defineAction("labelJump", (cm, args, vim) => {
    // In visual mode the editor's selection ends one past Vim's cursor.
    const at = vim.visualMode ? vim.sel.head : cm.getCursor();
    const cursor = cm.cm6.state.doc.line(at.line + 1).from + at.ch;
    const origin = { cursor, forward: Boolean((args as { forward?: boolean }).forward) };
    cm.cm6.dispatch({ effects: setJump.of({ origin, targets: firstTargets(cm.cm6, origin), typed: "" }) });
  });
  // Moving as a Vim motion keeps visual mode and the jump list (Ctrl-o) working.
  Vim.defineMotion("toLabel", (cm) => {
    const line = cm.cm6.state.doc.lineAt(destination);
    return { line: line.number - 1, ch: destination - line.from };
  });
  Vim.mapCommand(GO, "motion", "toLabel", { toJumplist: true }, {});
  // Replaces Vim's `s` and `S` (same as `cl` and `cc`).
  for (const context of ["normal", "visual"]) {
    Vim.mapCommand("s", "action", "labelJump", { forward: true }, { context });
    Vim.mapCommand("S", "action", "labelJump", { forward: false }, { context });
  }
}

/** Goes on to the words of a chosen line, or moves the cursor. */
function choose(view: EditorView, origin: Origin, { pos, line }: Target) {
  if (line) {
    const words = labelled(wordsAt(view, pos, origin));
    if (words.length > 1) return view.dispatch({ effects: setJump.of({ origin, targets: words, typed: "" }) });
    // Nothing to choose in this line, so go straight to it.
    pos = words[0]?.pos ?? pos;
  }
  view.dispatch({ effects: setJump.of(null) });
  const cm = getCM(view);
  if (!cm) return;
  destination = pos;
  Vim.handleKey(cm, GO, "user");
}

/** Takes the label keys before Vim sees them. */
const jumpKeys = Prec.highest(
  EditorView.domEventHandlers({
    keydown(event, view) {
      const jump = view.state.field(jumpState);
      if (!jump || ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return false;
      const typed = jump.typed + event.key;
      const matches = event.ctrlKey || event.metaKey ? [] : jump.targets.filter((t) => t.label.startsWith(typed));
      if (matches.length && matches[0].label !== typed) {
        view.dispatch({ effects: setJump.of({ ...jump, typed }) });
      } else if (!matches.length) {
        // Any other key cancels.
        view.dispatch({ effects: setJump.of(null) });
      } else {
        choose(view, jump.origin, matches[0]);
      }
      return true;
    },
    mousedown(_, view) {
      if (view.state.field(jumpState)) view.dispatch({ effects: setJump.of(null) });
      return false;
    },
  }),
);

/** Use together with `vim()`. */
export function labelJump() {
  defineJump();
  return [jumpState, jumpKeys];
}
