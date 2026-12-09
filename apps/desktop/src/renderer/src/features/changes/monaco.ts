// The editor core without the bundled languages, whose workers (TypeScript, JSON, ...) aren't needed to read code.
// Monaco's basic-language contributions register metadata up front (including mimetypes for embedded languages) and
// lazy-load each Monarch grammar on demand; the one editor worker computes the diffs.
import 'monaco-editor/esm/vs/editor/edcore.main';
import type {Environment} from 'monaco-editor';
import 'monaco-editor/esm/vs/basic-languages/monaco.contribution';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';

import {trackEditor} from '@/features/find/editor-find';

import './monaco.css';

(self as typeof self & {MonacoEnvironment: Environment}).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

// The app's find bar searches the focused editor (Cmd+F), in place of Monaco's own find widget.
monaco.editor.onDidCreateEditor(trackEditor);

export {monaco};

export function languageFor(path: string): string {
  const name = path.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  const ext = name.includes('.') ? `.${name.split('.').pop()}` : '';
  const found = monaco.languages
    .getLanguages()
    .find(
      l =>
        l.filenames?.some(f => f.toLowerCase() === name) ||
        (ext && l.extensions?.includes(ext)),
    );

  return found?.id ?? 'plaintext';
}
