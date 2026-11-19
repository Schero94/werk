import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {basename, join} from 'node:path';

/**
 * The canvas kit's shared files, served to every page from one address (`kitUrl`), so pages never need the network.
 * They come from packages this one depends on. An installed app doesn't carry those packages, so its build copies
 * just these files into a folder beside it (apps/desktop/electron-builder.yml), which is looked in first.
 */
const FILES: Record<string, {module: string; type: string}> = {
  'mermaid.js': {
    module: 'mermaid/dist/mermaid.min.js',
    type: 'text/javascript; charset=utf-8',
  },
  'elk.js': {
    module: 'elkjs/lib/elk.bundled.js',
    type: 'text/javascript; charset=utf-8',
  },
  'inter.woff2': {
    module: '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
    type: 'font/woff2',
  },
};

const cache = new Map<string, Promise<Buffer | null>>();

/**
 * A kit file by name, or null when there's no such file or it isn't installed. `dir` is the folder an installed app
 * ships them in, each under its own file name.
 */
export function kitAsset(
  name: string,
  dir?: string,
): Promise<{body: Buffer; type: string} | null> {
  const file = Object.hasOwn(FILES, name) ? FILES[name] : undefined;
  if (!file) return Promise.resolve(null);
  let body = cache.get(name);

  if (!body) {
    body = (async () => {
      if (dir) {
        try {
          return await readFile(join(dir, basename(file.module)));
        } catch {
          // Not shipped beside the app (a dev build): read it from the package.
        }
      }

      try {
        return await readFile(
          createRequire(import.meta.url).resolve(file.module),
        );
      } catch (err) {
        console.error(`The canvas kit's ${name} isn't installed:`, err);
        cache.delete(name);

        return null;
      }
    })();

    cache.set(name, body);
  }

  return body.then(b => (b ? {body: b, type: file.type} : null));
}
