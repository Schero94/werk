import type {monaco} from './monaco';

/** What the plain editor and both sides of the diff editor share; theme and type come from codeEditorOptions(). */
export const EDITOR_OPTIONS: monaco.editor.IEditorOptions = {
  readOnly: true,
  domReadOnly: true,
  wordWrap: 'on',
  // A wrapped line's rows sit one indent further in, so they read as a continuation rather than new lines.
  wrappingIndent: 'indent',
  glyphMargin: false,
  folding: false,
  lineNumbersMinChars: 4,
  // Room for the +/− markers, which otherwise run into the line numbers and the code.
  lineDecorationsWidth: 18,
  renderLineHighlight: 'none',
  occurrencesHighlight: 'off',
  selectionHighlight: false,
  matchBrackets: 'never',
  guides: {indentation: false},
  stickyScroll: {enabled: false},
  contextmenu: false,
  minimap: {enabled: false},
  overviewRulerLanes: 0,
  hideCursorInOverviewRuler: true,
  scrollBeyondLastLine: false,
  scrollbar: {
    vertical: 'hidden',
    horizontal: 'hidden',
    alwaysConsumeMouseWheel: false,
    handleMouseWheel: false,
  },
  automaticLayout: true,
  padding: {top: 0, bottom: 0},
  // Copy plain text: the default puts the editor's colours, font and white background on the clipboard too,
  // which pastes as a styled block into chat apps, docs and mail.
  copyWithSyntaxHighlighting: false,
  // With nothing selected, ⌘C would otherwise copy the line under the hidden cursor over what's on the clipboard.
  emptySelectionClipboard: false,
};
