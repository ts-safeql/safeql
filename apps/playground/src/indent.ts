import { indentMore } from "@codemirror/commands";
import { getIndentUnit } from "@codemirror/language";
import { countColumn, type StateCommand } from "@codemirror/state";

export const indent: StateCommand = ({ state, dispatch }) => {
  const { empty, head } = state.selection.main;

  if (!empty) {
    return indentMore({ state, dispatch });
  }

  const unit = getIndentUnit(state);
  const column = countColumn(state.sliceDoc(state.doc.lineAt(head).from, head), state.tabSize);
  const spaces = " ".repeat(unit - (column % unit));
  dispatch(state.update(state.replaceSelection(spaces), { userEvent: "input.indent" }));
  return true;
};
