import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import type { Extension, Text } from "@codemirror/state";
import { tags } from "@lezer/highlight";
import { basicSetup, EditorView } from "codemirror";
import type { Linter } from "eslint";

type Range = Pick<Diagnostic, "from" | "to">;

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

  replace(from: number, to: number, insert: string): void {
    this.view.dispatch({ changes: { from, to, insert } });
  }

  goToLine(number: number): void {
    const { doc } = this.view.state;
    const { from } = doc.line(Math.min(number, doc.lines));
    this.view.dispatch({ selection: { anchor: from }, scrollIntoView: true });
    this.view.focus();
  }

  findRange(problem: Linter.LintMessage): Range {
    return findRange(this.view.state.doc, problem);
  }
}

export function findRange(doc: Text, problem: Linter.LintMessage): Range {
  const { line, column, endLine = line, endColumn = column, fatal } = problem;
  const firstColumn = fatal ? 0 : 1;
  const toOffset = (line: number, column: number) => doc.line(line).from + column - firstColumn;
  return { from: toOffset(line, column), to: toOffset(endLine, endColumn) };
}

const theme = EditorView.theme(
  {
    "&": { backgroundColor: "var(--panel)", color: "var(--text)", fontSize: "13px" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.6" },
    ".cm-content": { caretColor: "var(--accent)" },
    ".cm-cursor": { borderLeftColor: "var(--accent)" },
    ".cm-gutters": {
      backgroundColor: "var(--panel)",
      border: "none",
      color: "rgb(255 255 255 / 0.4)",
    },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "rgb(255 255 255 / 0.03)" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
      { backgroundColor: "rgb(124 152 192 / 0.3)" },
    ".cm-tooltip": {
      maxWidth: "min(560px, 90vw)",
      border: "1px solid var(--line)",
      backgroundColor: "var(--raised)",
    },
    ".cm-diagnostic": {
      padding: "8px 12px",
      borderLeft: "none",
      fontFamily: "var(--mono)",
      whiteSpace: "pre-wrap",
    },
    ".cm-diagnosticAction": {
      display: "block",
      minHeight: "28px",
      margin: "8px 0 0",
      borderRadius: "4px",
      backgroundColor: "var(--accent)",
      color: "var(--background)",
    },
  },
  { dark: true },
);

const highlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: "#85858d" },
  { tag: [tags.keyword, tags.operatorKeyword], color: "#9bb2d6" },
  { tag: [tags.string, tags.special(tags.string)], color: "#a9d1b5" },
  { tag: [tags.number, tags.bool, tags.null], color: "#dcb98a" },
  { tag: [tags.typeName, tags.standard(tags.name)], color: "#c9b3e6" },
]);
