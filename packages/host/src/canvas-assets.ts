import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

/**
 * The canvas kit's shared files, served to every page from one address (`kitUrl`). They come from packages the app
 * depends on, so they ship inside the app on every platform and pages never need the network.
 */
const FILES: Record<string, {module: string; type: string}> = {
  'mermaid.js': {
    module: 'mermaid/dist/mermaid.min.js',
    type: 'text/javascript; charset=utf-8',
  },
  'inter.woff2': {
    module: '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
    type: 'font/woff2',
  },
};

const cache = new Map<string, Promise<Buffer | null>>();

/** A kit file by name, or null when there's no such file or it isn't installed. */
export function kitAsset(
  name: string,
): Promise<{body: Buffer; type: string} | null> {
  const file = Object.hasOwn(FILES, name) ? FILES[name] : undefined;
  if (!file) return Promise.resolve(null);
  let body = cache.get(name);

  if (!body) {
    body = (async () => {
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
