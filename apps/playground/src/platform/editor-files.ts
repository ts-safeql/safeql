const texts = new Map<string, string>();

/** Keeps the text of an editor for the code that reads a file in Node.js. */
export function setEditorFile(name: string, text: string): void {
  texts.set(name, text);
}

export function readEditorFile(name: string): string {
  return texts.get(name) ?? "";
}
