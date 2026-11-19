import {register} from 'node:module';

/** `node --import @n8n-loop/host/raw-loader`: lets Node load `?raw` imports the way Vite does (see raw-hooks.mjs). */
register('./raw-hooks.mjs', import.meta.url);
