// The editor core without the bundled languages, whose workers (TypeScript, JSON, ...) aren't needed to read code.
// The basic languages give syntax colours by file type; the one editor worker computes the diffs.
import 'monaco-editor/esm/vs/editor/edcore.main';
import type {Environment} from 'monaco-editor';
import 'monaco-editor/esm/vs/basic-languages/monaco.contribution';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';

(self as typeof self & {MonacoEnvironment: Environment}).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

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
