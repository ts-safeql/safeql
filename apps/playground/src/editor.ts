import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import type { Extension, Text } from "@codemirror/state";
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

  goToLine(line: number): void {
    const { doc } = this.view.state;
    const { from } = doc.line(Math.min(line, doc.lines));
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
