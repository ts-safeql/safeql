import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { EditorView } from "codemirror";

const theme = EditorView.theme(
  {
    "&": {
      height: "100%",
      backgroundColor: "var(--panel)",
      color: "var(--text)",
      fontSize: "13px",
    },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.6" },
    ".cm-content": { caretColor: "var(--accent)" },
    ".cm-cursor": { borderLeftColor: "var(--accent)" },
    ".cm-gutters": {
      border: "none",
      backgroundColor: "var(--panel)",
      color: "var(--muted)",
    },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "rgb(255 255 255 / 0.03)" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
      { backgroundColor: "rgb(124 152 192 / 0.3)" },
    ".cm-tooltip": {
      maxWidth: "min(560px, 90vw)",
      border: "1px solid var(--line)",
      backgroundColor: "var(--raised)",
    },
    ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--mono)" },
    ".cm-diagnostic": {
      padding: "8px 12px",
      fontFamily: "var(--mono)",
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
    },
    ".cm-diagnostic-error": { borderLeftColor: "var(--error)" },
    ".cm-diagnosticAction": {
      display: "block",
      minHeight: "28px",
      margin: "8px 0 0",
      padding: "0 8px",
      borderRadius: "4px",
      backgroundColor: "var(--accent)",
      color: "var(--background)",
    },
  },
  { dark: true },
);

const highlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: "var(--muted)" },
  { tag: [tags.keyword, tags.operatorKeyword], color: "var(--accent)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--string)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--number)" },
  { tag: [tags.typeName, tags.standard(tags.name)], color: "var(--type)" },
]);

export const editorTheme = [theme, syntaxHighlighting(highlightStyle)];
