import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { tags as t } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { getCM, Vim, vim } from "@replit/codemirror-vim";
import { labelJump } from "./jump";

// Colours come from CSS variables so light and dark mode share one style.
const highlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: "1.5em", fontWeight: "700", color: "var(--hl-heading)" },
  { tag: t.heading2, fontSize: "1.3em", fontWeight: "700", color: "var(--hl-heading)" },
  { tag: t.heading3, fontSize: "1.15em", fontWeight: "700", color: "var(--hl-heading)" },
  { tag: t.heading, fontWeight: "700", color: "var(--hl-heading)" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--hl-link)" },
  { tag: t.monospace, color: "var(--hl-code)" },
  { tag: t.quote, color: "var(--muted)", fontStyle: "italic" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator, t.labelName], color: "var(--muted)" },
  { tag: t.list, color: "var(--hl-list)" },
  { tag: [t.keyword, t.operatorKeyword], color: "var(--hl-keyword)" },
  { tag: [t.string, t.regexp], color: "var(--hl-string)" },
  { tag: [t.number, t.bool, t.null], color: "var(--hl-number)" },
  { tag: t.comment, color: "var(--muted)" },
  { tag: [t.typeName, t.className, t.definition(t.variableName)], color: "var(--hl-type)" },
]);

/** Makes a plain Vim yank (`y`, `yy`) fill the system clipboard too; the library only does so for `"+y`. */
function yankToClipboard(onError: (e: unknown) => void) {
  const registers = Vim.getRegisterController();
  const push = registers.pushText.bind(registers);
  registers.pushText = (name, operator, ...rest) => {
    push(name, operator, ...rest);
    // Deletes and named registers stay inside Vim.
    if (operator === "yank" && !name) navigator.clipboard.writeText(registers.unnamedRegister.toString()).catch(onError);
  };
}

/** The Vim state while keys are commands (normal or visual mode), otherwise null. */
function commandState(view: EditorView) {
  const state = getCM(view)?.state.vim;
  return state && !state.insertMode ? state : null;
}

/** Keeps a Japanese IME out of normal and visual mode. */
function imeGuard(useAsciiInput: () => void) {
  const leaveIme = (view: EditorView) => {
    const state = commandState(view);
    // `f`, `r` and the like may be waiting for a Japanese character.
    if (state && !state.expectLiteralNext) useAsciiInput();
  };
  return [
    EditorView.domEventHandlers({
      focus: (_, view) => leaveIme(view),
      // The IME was switched on by hand and took this key.
      keydown: (e, view) => {
        if (e.key === "Process" || e.keyCode === 229) leaveIme(view);
      },
    }),
    // Vim runs a single converted character as a command; anything longer
    // (「っk」) would otherwise be typed into the memo.
    EditorView.inputHandler.of((view) => {
      if (!commandState(view) || getCM(view)?.curOp?.isVimOp) return false;
      // Redraw to drop what the IME already put on screen.
      view.contentDOM.blur();
      view.dispatch({});
      view.focus();
      return true;
    }),
  ];
}

export function createEditor(
  parent: HTMLElement,
  onChange: (text: string) => void,
  onSave: () => void,
  onError: (e: unknown) => void,
  useAsciiInput: () => void,
) {
  let useVim = false;
  // `:w` saves, like ⌘S.
  Vim.defineEx("write", "w", onSave);
  yankToClipboard(onError);
  const editable = new Compartment();
  const state = (doc: string) =>
    EditorState.create({
      doc,
      extensions: [
        // Must come before the other keymaps so Vim sees keys first.
        // The guard comes after Vim so that Vim gets the text first.
        useVim ? [vim({ status: true }), imeGuard(useAsciiInput), labelJump()] : [],
        basicSetup,
        keymap.of([indentWithTab]),
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        syntaxHighlighting(highlight),
        EditorView.lineWrapping,
        placeholder("Markdownで書く…"),
        editable.of(EditorView.editable.of(true)),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChange(u.state.doc.toString());
        }),
      ],
    });
  const view = new EditorView({ parent, state: state("") });
  return {
    /** Replaces the document and clears the undo history. */
    load: (doc: string) => {
      view.setState(state(doc));
      getCM(view)?.on("vim-mode-change", ({ mode }: { mode: string }) => {
        if (mode !== "insert" && mode !== "replace") useAsciiInput();
      });
    },
    focus: () => view.focus(),
    /** Call after the text size changes. */
    measure: () => view.requestMeasure(),
    /** Takes effect from the next `load`. */
    setVim: (on: boolean) => void (useVim = on),
  };
}
