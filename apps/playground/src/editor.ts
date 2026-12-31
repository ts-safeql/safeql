import type { Extension } from "@codemirror/state";
import { basicSetup, EditorView } from "codemirror";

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
}
