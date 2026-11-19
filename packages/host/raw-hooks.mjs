import {readFile} from 'node:fs/promises';

/**
 * Node module hooks for Vite's `?raw` imports (a file's text as the default export), so the host's sources run the
 * same under tsx (tests, apps/server) as in the desktop's Vite build. Registered by raw-loader.mjs.
 */

const RAW = '?raw';

export async function resolve(specifier, context, next) {
  if (!specifier.endsWith(RAW)) return next(specifier, context);
  const resolved = await next(specifier.slice(0, -RAW.length), context);

  return {url: `${resolved.url}${RAW}`, shortCircuit: true};
}

export async function load(url, context, next) {
  if (!url.endsWith(RAW)) return next(url, context);
  const text = await readFile(new URL(url.slice(0, -RAW.length)), 'utf8');

  return {
    format: 'module',
    source: `export default ${JSON.stringify(text)};`,
    shortCircuit: true,
  };
}
