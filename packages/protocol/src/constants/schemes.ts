/**
 * Custom URL schemes shared across the protocol, host, and desktop clients.
 */

/**
 * Serves saved previews to the sandboxed frames that show them. Each preview is its own host,
 * `rokura-preview://<threadId>.<key>/`, so a build's root-relative paths ("/assets/app.js") resolve inside it.
 */
export const PREVIEW_SCHEME = 'rokura-preview';

/** Prefix for internal `loop://` links naming a thread, bot, app, or project. */
export const LOOP_SCHEME_PREFIX = 'loop://';

/** Prefix for internal thread links (`loop://thread/<id>`). */
export const LOOP_THREAD_PREFIX = `${LOOP_SCHEME_PREFIX}thread/`;
