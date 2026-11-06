// Refreshes src/renderer/src/assets/provider-logos/ from models.dev, one monochrome SVG per provider.
// They're bundled so Settings shows them offline; the renderer tints them with the theme's ink colour.
//   node scripts/update-provider-logos.mjs
import {mkdirSync, writeFileSync} from 'node:fs';

const out = new URL(
  '../src/renderer/src/assets/provider-logos/',
  import.meta.url,
);

mkdirSync(out, {recursive: true});

const res = await fetch('https://models.dev/api.json');
if (!res.ok) throw new Error(`models.dev responded ${res.status}`);
const ids = Object.keys(await res.json()).filter(id => /^[a-z0-9-]+$/.test(id));

let saved = 0;
const queue = [...ids];
await Promise.all(
  Array.from({length: 16}, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const logo = await fetch(`https://models.dev/logos/${id}.svg`);
      const svg = logo.ok ? await logo.text() : '';
      if (!svg.trimStart().startsWith('<svg')) continue;
      writeFileSync(new URL(`${id}.svg`, out), svg);
      saved++;
    }
  }),
);

console.log(`saved ${saved} of ${ids.length} provider logos`);
