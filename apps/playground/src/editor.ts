import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import { basicSetup, EditorView } from "codemirror";
import type { Linter } from "eslint";
import { editorTheme } from "./editor-theme";

type Range = Pick<Diagnostic, "from" | "to">;

const ESLINT_LINE_BREAK = /[\n\u2028\u2029]/;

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
        editorTheme,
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
  showMarks(marks: readonly Diagnostic[]): void {
    this.view.dispatch(setDiagnostics(this.view.state, marks));
  }

  replace(from: number, to: number, insert: string): void {
    this.view.dispatch({ changes: { from, to, insert } });
  }

  goTo(offset: number): void {
    const anchor = Math.min(offset, this.view.state.doc.length);
    this.view.dispatch({ selection: { anchor }, scrollIntoView: true });
    this.view.focus();
  }

  getLine(offset: number): number {
    return this.view.state.doc.lineAt(offset).number;
  }
}

export function findRange(text: string, problem: Linter.LintMessage): Range {
  const { line, column, endLine = line, endColumn = column, fatal } = problem;
  const isParserError = fatal && problem.endColumn === undefined;
  const firstColumn = isParserError ? 0 : 1;

  return {
    from: findLineStart(text, line) + column - firstColumn,
    to: findLineStart(text, endLine) + endColumn - firstColumn,
  };
}

export function findLineStart(text: string, line: number): number {
  const linesBefore = text.split(ESLINT_LINE_BREAK).slice(0, line - 1);
  return linesBefore.reduce((start, { length }) => start + length + 1, 0);
}
