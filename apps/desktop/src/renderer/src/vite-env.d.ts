// Vite turns an import ending in ?worker into a constructor for that module as a web worker.
// The parts of import.meta.env the renderer reads. DEV is true under `electron-vite dev` and false in builds.
interface ImportMetaEnv {
  readonly DEV: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "*?worker" {
  const WorkerConstructor: new () => Worker;
  export default WorkerConstructor;
}
