// The editor core without the bundled languages, whose workers (TypeScript, JSON, ...) aren't needed to read code.
// Monaco's basic-language contributions register metadata up front (including mimetypes for embedded languages) and
// lazy-load each Monarch grammar on demand; the one editor worker computes the diffs.
import 'monaco-editor/esm/vs/editor/edcore.main';
import type {Environment} from 'monaco-editor';
import 'monaco-editor/esm/vs/basic-languages/monaco.contribution';
import {setHoverDelegateFactory} from 'monaco-editor/esm/vs/base/browser/ui/hover/hoverDelegateFactory';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import {StandaloneServices} from 'monaco-editor/esm/vs/editor/standalone/browser/standaloneServices';
import {WorkbenchHoverDelegate} from 'monaco-editor/esm/vs/platform/hover/browser/hover';

import {trackEditor} from '@/features/find/editor-find';

import './monaco.css';

(self as typeof self & {MonacoEnvironment: Environment}).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

// The app's find bar searches the focused editor (Cmd+F), in place of Monaco's own find widget.
monaco.editor.onDidCreateEditor(trackEditor);

// Monaco 0.52 bug: StandaloneCodeEditor overwrites the module-global hoverDelegateFactory with its
// InstantiationService. For a diff editor's two inner editors, that service is a per-diff child that
// gets disposed when the diff editor unmounts, leaving the global factory pointing at a disposed
// service. When a later diff editor disposes, SuggestController triggers createInstantHoverDelegate()
// and throws `InstantiationService has been disposed` -> `Encountered errors while disposing of store`.
// Restore the factory to the root StandaloneServices instantiation service after each diff editor mounts.
monaco.editor.onDidCreateDiffEditor(() => {
  const rootInstantiation = StandaloneServices.initialize({});
  setHoverDelegateFactory((placement, enableInstantHover) =>
    rootInstantiation.createInstance(
      WorkbenchHoverDelegate,
      placement,
      enableInstantHover,
      {},
    ),
  );
});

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
