// GitHub's "Files changed" look: its button styles and the light theme its diffs use.
import { monaco } from "./monaco";

export const GH_BUTTON =
  "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[#d1d9e0] whitespace-nowrap bg-[#f6f8fa] px-3 text-[12px] font-medium text-[#25292e] hover:bg-[#eff2f5] disabled:cursor-not-allowed disabled:opacity-50";
export const GH_PRIMARY =
  "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[#1f883d] whitespace-nowrap bg-[#1f883d] px-3 text-[12px] font-medium text-white hover:bg-[#1c8139] disabled:cursor-not-allowed disabled:opacity-50";

export const GH_THEME = "github-light";

monaco.editor.defineTheme(GH_THEME, {
  base: "vs",
  inherit: true,
  rules: [
    { token: "", foreground: "1f2328" },
    { token: "comment", foreground: "59636e", fontStyle: "" },
    { token: "keyword", foreground: "cf222e" },
    { token: "string", foreground: "0a3069" },
    { token: "number", foreground: "0550ae" },
    { token: "regexp", foreground: "0a3069" },
    { token: "type", foreground: "953800" },
    { token: "type.identifier", foreground: "953800" },
    { token: "tag", foreground: "116329" },
    { token: "attribute.name", foreground: "0550ae" },
    { token: "attribute.value", foreground: "0a3069" },
    { token: "delimiter", foreground: "1f2328" },
    { token: "identifier", foreground: "1f2328" },
    { token: "variable", foreground: "953800" },
    { token: "constant", foreground: "0550ae" },
  ],
  colors: {
    "editor.background": "#ffffff",
    "editor.foreground": "#1f2328",
    "editorLineNumber.foreground": "#59636e",
    "editorLineNumber.activeForeground": "#59636e",
    "editorGutter.background": "#ffffff",
    "editor.lineHighlightBackground": "#00000000",
    "editor.lineHighlightBorder": "#00000000",
    "editor.selectionBackground": "#b6e3ff",
    "editor.inactiveSelectionBackground": "#b6e3ff99",
    "editorIndentGuide.background1": "#00000000",
    "editorIndentGuide.activeBackground1": "#00000000",
    "editorCursor.foreground": "#00000000",
    "diffEditor.insertedLineBackground": "#e6ffec",
    "diffEditor.removedLineBackground": "#ffebe9",
    // Monaco marks wholly new or removed lines as changed words too, so these stay soft enough to stack.
    "diffEditor.insertedTextBackground": "#abf2bc66",
    "diffEditor.removedTextBackground": "#ff818240",
    // The unified view paints its two number columns as one block, which put a red edge on added lines.
    "diffEditorGutter.insertedLineBackground": "#00000000",
    "diffEditorGutter.removedLineBackground": "#00000000",
    "diffEditor.border": "#d1d9e0",
    "diffEditor.diagonalFill": "#00000000",
    "diffEditor.unchangedRegionBackground": "#ddf4ff",
    "diffEditor.unchangedRegionForeground": "#59636e",
    "diffEditor.unchangedCodeBackground": "#00000000",
  },
});
