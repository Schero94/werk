interface ModBrowser {
  threadId: string;
  pending: Map<string, Promise<void>>;
  list(): Promise<readonly {id: string; url: string; threadId: string}[]>;
  open(): Promise<string | null>;
  close(id: string): void;
  navigate(
    id: string,
    url: string,
  ): Promise<{url: string; loadFailed?: boolean}>;
  select(id: string): void;
  current(): boolean;
}

/** A panel may open a local tool, never a file, search or external browser. */
export async function openModTab(
  input: unknown,
  browser: ModBrowser,
): Promise<void> {
  const url =
    typeof input === 'string' && URL.canParse(input) ? new URL(input) : null;

  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  ) {
    throw new Error('Expected an HTTP(S) loopback URL without credentials.');
  }

  if (!browser.current()) throw new Error('Open a local thread first.');
  const key = JSON.stringify([browser.threadId, url.href]);
  const pending = browser.pending.get(key);
  if (pending) return pending;

  const opening = focusOrOpen(url.href, browser);
  browser.pending.set(key, opening);

  try {
    await opening;
  } finally {
    browser.pending.delete(key);
  }
}

async function focusOrOpen(href: string, browser: ModBrowser) {
  // The renderer snapshot can lag behind a just-completed navigation.
  const tabs = await browser.list();
  if (!browser.current()) throw new Error('The active thread changed.');
  const existing = tabs.find(
    tab => tab.threadId === browser.threadId && tab.url === href,
  );

  if (existing) return browser.select(existing.id);
  const id = await browser.open();
  if (!id) throw new Error('Could not create a browser tab.');

  if (!browser.current()) {
    browser.close(id);
    throw new Error('The active thread changed.');
  }

  // Selecting leaves the rail page and unmounts the frame waiting for errors.
  const result = await browser.navigate(id, href);

  if (result.loadFailed) {
    // Don't close a tab the user has already navigated elsewhere.
    if (!result.url || result.url === href) browser.close(id);
    throw new Error('Could not load the local tool.');
  }

  if (!browser.current()) throw new Error('The active thread changed.');
  browser.select(id);
}
