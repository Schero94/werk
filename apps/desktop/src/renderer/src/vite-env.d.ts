// Vite turns an import ending in ?worker into a constructor for that module as a web worker.
// The parts of import.meta.env the renderer reads. DEV is true under `electron-vite dev` and false in builds.
interface ImportMetaEnv {
  readonly DEV: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
  /** Vite resolves this at build time into a map of matching file paths to their exports. */
  glob<T>(
    pattern: string,
    options: {eager: true; query?: string; import?: string},
  ): Record<string, T>;
}

declare module '*?worker' {
  const WorkerConstructor: new () => Worker;
  export default WorkerConstructor;
}

declare module 'monaco-editor/esm/vs/basic-languages/*' {
  import type * as monaco from 'monaco-editor';

  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
