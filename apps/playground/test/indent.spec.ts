import { EditorState, type SelectionRange } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { indent } from "../src/indent";

describe("indent", () => {
  it("should add spaces at the cursor, up to the next even column", () => {
    expect(pressTab("SELECT|", 6)).toBe("SELECT  |");
    expect(pressTab("a|", 1)).toBe("a |");
  });

  it("should indent every selected line", () => {
    expect(pressTab("id,\nname", 0, 8)).toBe("  id,\n  name|");
  });
});

function pressTab(text: string, anchor: number, head = anchor): string {
  let state = EditorState.create({ doc: text.replace("|", ""), selection: { anchor, head } });
  indent({ state, dispatch: (transaction) => (state = transaction.state) });
  const { to }: SelectionRange = state.selection.main;
  return `${state.sliceDoc(0, to)}|${state.sliceDoc(to)}`;
}
