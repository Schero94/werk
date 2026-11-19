/** A file's text, imported with Vite's `?raw` (raw-hooks.mjs does the same under Node). */
declare module '*?raw' {
  const text: string;
  export default text;
}
