interface ModBrowser {
  tabs: readonly {id: string; url: string}[];
  open(): Promise<string | null>;
  close(id: string): void;
  navigate(id: string, url: string): Promise<unknown>;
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
  // A reload would detach a running debugger and lose its session state.
  const existing = browser.tabs.find(tab => tab.url === url.href);
  if (existing) return browser.select(existing.id);
  const id = await browser.open();
  if (!id) throw new Error('Could not create a browser tab.');

  if (!browser.current()) {
    browser.close(id);
    throw new Error('The active thread changed.');
  }

  browser.select(id);
  await browser.navigate(id, url.href);
}
