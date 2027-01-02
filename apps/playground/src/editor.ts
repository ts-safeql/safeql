import { indentLess } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { acceptCompletion, autocompletion } from "@codemirror/autocomplete";
import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import { type Extension, Text } from "@codemirror/state";
import { tags } from "@lezer/highlight";
import { keymap } from "@codemirror/view";
import { basicSetup, EditorView } from "codemirror";
import type { Fix } from "./fixes";
import { formatCode } from "./format";
import { indent } from "./indent";

interface CodeEditorOptions {
  readonly parent: HTMLElement;
  readonly label: string;
  readonly language: Extension;
  onChange(): void;
}

export class CodeEditor {
  private readonly view: EditorView;

  constructor({ parent, label, language, onChange }: CodeEditorOptions) {
    this.view = new EditorView({
      parent,
      extensions: [
        basicSetup,
        document.documentElement.hasAttribute("data-embed") ? EditorView.lineWrapping : [],
        autocompletion({ icons: false }),
        keymap.of([
          { key: "Tab", run: acceptCompletion },
          { key: "Tab", run: indent, shift: indentLess },
        ]),
        language,
        theme,
        syntaxHighlighting(highlightStyle),
        EditorView.contentAttributes.of({ "aria-label": label }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChange();
          }
        }),
      ],
    });
  }

  read(): string {
    return this.view.state.doc.toString();
  }

  write(text: string): void {
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: text } });
  }

  showDiagnostics(diagnostics: readonly Diagnostic[]): void {
    this.view.dispatch(setDiagnostics(this.view.state, diagnostics));
  }

  applyFixes(fixes: readonly Fix[]): void {
    this.view.dispatch({ changes: toChanges(fixes) });
  }

  async applyFixesAndFormat(fixes: readonly Fix[]): Promise<void> {
    const { state } = this.view;
    const changes = state.changes(toChanges(fixes));
    const cursor = changes.mapPos(state.selection.main.head, 1);
    const formatted = await formatCode(changes.apply(state.doc).toString(), cursor);

    if (this.view.state.doc.eq(state.doc) && !state.doc.eq(Text.of(formatted.text.split("\n")))) {
      this.view.dispatch({
        changes: { from: 0, to: state.doc.length, insert: formatted.text },
        selection: { anchor: formatted.cursor },
      });
    }
  }

  goToLine(number: number): void {
    const { doc } = this.view.state;
    const { from } = doc.line(Math.min(number, doc.lines));
    this.view.dispatch({
      selection: { anchor: from },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    this.view.focus();
  }

  findWordEnd(from: number): number {
    const word = syntaxTree(this.view.state).resolveInner(from, 1);
    return word.from === from ? word.to : from;
  }

  toOffset(line: number, column: number): number {
    const { doc } = this.view.state;
    return Math.min(doc.line(line).from + column - 1, doc.length);
  }
}

function toChanges(fixes: readonly Fix[]) {
  return fixes.map(({ range: [from, to], text }) => ({ from, to, insert: text }));
}

const theme = EditorView.theme({
  "&": { backgroundColor: "var(--background)", color: "var(--foreground)", fontSize: "13px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "22px", letterSpacing: "0" },
  ".cm-content": { padding: "8px 0", caretColor: "var(--foreground)" },
  ".cm-cursor": { borderLeftColor: "var(--foreground)" },
  ".cm-gutters": { backgroundColor: "var(--background)", border: "none", color: "var(--subtle)" },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "calc(3ch + 12px)", padding: "0 4px 0 8px" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--foreground)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
    { backgroundColor: "color-mix(in oklab, var(--brand) 22%, transparent)" },
  ".cm-selectionMatch, .cm-searchMatch": { backgroundColor: "var(--brand-soft)" },
  "&.cm-focused .cm-matchingBracket": {
    backgroundColor: "var(--brand-soft)",
    outline: "1px solid var(--brand-line)",
  },
  ".cm-foldPlaceholder": {
    border: "none",
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
  },
  ".cm-panels": { backgroundColor: "var(--wash)", color: "var(--foreground)" },
  ".cm-tooltip": {
    maxWidth: "min(560px, 90vw)",
    overflow: "hidden",
    border: "none",
    borderRadius: "var(--radius-popover)",
    backgroundColor: "var(--popover)",
    color: "var(--foreground)",
    boxShadow: "var(--shadow-float)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    maxHeight: "240px",
    padding: "6px",
    fontFamily: "var(--mono)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    justifyContent: "space-between",
    gap: "24px",
    padding: "3px 10px",
    borderRadius: "var(--radius-control)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--control-hover)",
    color: "var(--foreground)",
  },
  ".cm-completionMatchedText": { color: "var(--brand)", textDecoration: "none" },
  ".cm-completionDetail": { color: "var(--subtle)", fontStyle: "normal" },
  ".cm-diagnostic": {
    padding: "10px 14px",
    borderLeft: "none",
    fontFamily: "var(--mono)",
    whiteSpace: "pre-wrap",
  },
  ".cm-diagnosticAction": {
    display: "block",
    height: "26px",
    margin: "8px 0 0",
    padding: "0 8px",
    border: "1px solid var(--input)",
    borderRadius: "var(--radius-control)",
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
    font: "500 var(--label-size) / 1 var(--sans)",
    cursor: "pointer",
  },
});

const highlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: "var(--code-comment)" },
  { tag: [tags.keyword, tags.operatorKeyword], color: "var(--code-keyword)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--code-string)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--code-number)" },
  { tag: [tags.typeName, tags.standard(tags.name)], color: "var(--code-type)" },
]);
