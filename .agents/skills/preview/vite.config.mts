// Builds a static preview of desktop renderer components with the app's own aliases, React and Tailwind setup.
// Copy next to a preview's `src/` folder (index.html + main.tsx) and build from apps/desktop:
//   pnpm exec vite build --config <preview-dir>/vite.config.mts
// The output goes to <preview-dir>/out, ready for show_preview.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// Previews live in .rokura/previews/<thread>/<name>, four levels below the repository root.
const desktop = path.resolve(here, "../../../../apps/desktop");
// The plugins are the desktop app's dependencies, so they resolve from there.
const require = createRequire(path.join(desktop, "package.json"));
const load = async (name: string) => (await import(pathToFileURL(require.resolve(name)).href)).default;
const tailwindcss = await load("@tailwindcss/vite");
const react = await load("@vitejs/plugin-react");
const { defineConfig } = await import(pathToFileURL(require.resolve("vite")).href);

export default defineConfig({
  root: path.join(here, "src"),
  base: "./",
  resolve: {
    alias: {
      "@": path.join(desktop, "src/renderer/src"),
      "@shared": path.join(desktop, "src/shared"),
    },
  },
  plugins: [
    {
      // Packages imported from the preview's own files resolve as if from the renderer, where they're installed.
      name: "resolve-from-desktop",
      enforce: "pre",
      resolveId(id: string, importer: string | undefined, options: object) {
        if (!importer?.startsWith(here) || /^[./]|^@\/|^@shared|^\0/.test(id)) return null;
        return this.resolve(id, path.join(desktop, "src/renderer/src/main.tsx"), { ...options, skipSelf: true });
      },
    },
    react(),
    tailwindcss(),
  ],
  build: { outDir: path.join(here, "out"), emptyOutDir: true, chunkSizeWarningLimit: 10_000 },
});
