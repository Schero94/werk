import {randomUUID} from 'node:crypto';

import type {BrowserControl, BrowserPage} from '@n8n-loop/host';
import type {BrowserState, BrowserTab} from '@n8n-loop/protocol/host-api/ipc';
import {session, shell, type WebContents, WebContentsView} from 'electron';

import {type FindKey, findKey} from './find-keys';
import type {MainWindow} from './window';

/** Sign-ins and cookies persist across launches, apart from the app's own pages. */
const PARTITION = 'persist:rokura-browser';
/** Longest an agent's action waits for the page it started to load. */
const LOAD_TIMEOUT_MS = 30_000;
const HOME = 'about:blank';
/** How long the page stays locked after the agent's last action, so it doesn't flicker between steps. */
const AGENT_LINGER_MS = 2500;
/** How wide the chat's peek picture of a page is, in pixels (it shows at about half this, sharp on retina). */
const THUMB_WIDTH = 640;
/** The size a page gets while it has never been shown, so it can still be captured. */
const HIDDEN_BOUNDS = {x: 0, y: 0, width: 1280, height: 800};
/** How many times a capture is tried before the page counts as blank. */
const CAPTURE_ATTEMPTS = 3;
/** Longest an aborted load waits for the page to leave the blank start page. */
const LEAVE_HOME_MS = 5000;

// Laid over the page while the agent drives it: a light veil that takes the user's clicks and keys, with a note why.
const OVERLAY_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; height: 100%; cursor: not-allowed; user-select: none; }
  body { background: rgba(255, 255, 255, 0.35); display: flex; align-items: flex-start; justify-content: center;
    font: 500 12px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
  @media (prefers-color-scheme: dark) { body { background: rgba(0, 0, 0, 0.25); } }
  .pill { margin-top: 12px; display: inline-flex; align-items: center; gap: 6px; padding: 7px 11px; border-radius: 999px;
    background: rgba(24, 24, 27, 0.88); color: #fff; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18); }
  svg { width: 14px; height: 14px; }
</style></head><body><div class="pill">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
  Agent is using the browser
</div></body></html>`;

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Turns what the user typed in the address bar into a URL: an address as is, anything else a search. */
function toUrl(input: string): string {
  const text = input.trim();
  if (/^(https?|about|file):/i.test(text)) return text;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(text))
    return `http://${text}`;
  if (/^[^\s/]+\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(text))
    return `https://${text}`;

  return `https://duckduckgo.com/?q=${encodeURIComponent(text)}`;
}

// Numbers what can be clicked or typed into, and returns the page's text with each one marked [ref].
// Refs are assigned once per element from a monotonic per-tab counter, so they stay stable across reads
// on the same page and never collide with refs from an earlier page.
const readScript = (nextRef: number) => `(() => {
  const SEL = 'a[href], button, input, textarea, select, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [contenteditable=true], summary';
  let n = ${nextRef};
  const visible = el => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  const clean = s => String(s || '').trim().replace(/\\s+/g, ' ');
  const states = el => {
    const flags = [];
    const role = el.getAttribute('role');
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') flags.push('disabled');
    if (el.type === 'checkbox' || el.type === 'radio') {
      flags.push(el.checked ? 'checked' : 'unchecked');
    } else if (role === 'checkbox' || role === 'radio' || role === 'switch') {
      const ac = el.getAttribute('aria-checked');
      if (ac === 'true') flags.push('checked');
      else if (ac === 'false') flags.push('unchecked');
      else if (ac === 'mixed') flags.push('mixed');
    }
    const exp = el.getAttribute('aria-expanded');
    if (exp === 'true') flags.push('expanded');
    else if (exp === 'false') flags.push('collapsed');
    if (el.getAttribute('aria-selected') === 'true') flags.push('selected');
    if (el.getAttribute('aria-pressed') === 'true') flags.push('pressed');
    if (el.tagName === 'SUMMARY' && el.parentElement?.tagName === 'DETAILS') {
      flags.push(el.parentElement.open ? 'expanded' : 'collapsed');
    }
    return flags.length ? ' (' + flags.join(', ') + ')' : '';
  };
  const selectSummary = el => {
    const opts = [...el.options];
    const selected = opts.find(o => o.selected);
    const chosen = selected ? ' = "' + clean(selected.text).slice(0, 60) + '"' : '';
    const list = opts.slice(0, 12).map(o => clean(o.text).slice(0, 40)).filter(Boolean);
    const more = opts.length > 12 ? ', +' + (opts.length - 12) + ' more' : '';
    return chosen + (list.length ? ' [' + list.join(' | ') + more + ']' : '');
  };
  const label = el => {
    const t = el.tagName.toLowerCase();
    const name = clean(el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.alt || el.name || '').slice(0, 120);
    const st = states(el);
    if (t === 'a') return 'link "' + name + '"' + st;
    if (t === 'input') {
      const type = el.type || 'text';
      const val = el.value && type !== 'password' && type !== 'checkbox' && type !== 'radio' ? ' = "' + String(el.value).slice(0, 80) + '"' : '';
      return type + ' field "' + name + '"' + val + st;
    }
    if (t === 'textarea') {
      const val = el.value ? ' = "' + clean(el.value).slice(0, 80) + '"' : '';
      return 'text area "' + name + '"' + val + st;
    }
    if (t === 'select') return 'select "' + name + '"' + selectSummary(el) + st;
    return (el.getAttribute('role') || t) + ' "' + name + '"' + st;
  };
  const refOf = el => {
    const existing = el.getAttribute('data-rokura-ref');
    if (existing) return existing;
    const ref = String(++n);
    el.setAttribute('data-rokura-ref', ref);
    return ref;
  };
  const out = [];
  const walk = node => {
    if (node.nodeType === 3) {
      const text = node.textContent.replace(/\\s+/g, ' ');
      if (text.trim()) out.push(text);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node;
    const tag = el.tagName.toUpperCase();
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE' || tag === 'SVG') return;
    if (!visible(el) && !el.matches('input, textarea, select')) return;
    const isDialog = (tag === 'DIALOG' && el.open) || el.getAttribute('role') === 'dialog' || el.getAttribute('role') === 'alertdialog';
    if (isDialog) {
      const title = clean(el.getAttribute('aria-label') || '');
      out.push('\\n[dialog' + (title ? ' "' + title.slice(0, 80) + '"' : '') + ']\\n');
      for (const child of el.childNodes) walk(child);
      if (el.shadowRoot) for (const child of el.shadowRoot.childNodes) walk(child);
      out.push('\\n[/dialog]\\n');
      return;
    }
    if (tag === 'DETAILS' && !el.open) {
      for (const child of el.childNodes) {
        if (child.nodeType === 1 && child.tagName === 'SUMMARY') walk(child);
      }
      out.push('\\n');
      return;
    }
    if (el.matches(SEL) && visible(el)) {
      const ref = refOf(el);
      out.push(' [' + ref + '] ' + label(el) + ' ');
      return;
    }
    const block = /^(P|DIV|LI|TR|H[1-6]|SECTION|ARTICLE|HEADER|FOOTER|NAV|MAIN|FORM|TABLE|UL|OL|BR|HR)$/.test(tag);
    if (block) out.push('\\n');
    if (/^H[1-6]$/.test(tag)) out.push('#'.repeat(Number(tag[1])) + ' ');
    for (const child of el.childNodes) walk(child);
    if (el.shadowRoot) for (const child of el.shadowRoot.childNodes) walk(child);
    if (block) out.push('\\n');
  };
  walk(document.body || document.documentElement);
  return {
    text: out.join('').replace(/[ \\t]+/g, ' ').replace(/ *\\n[\\n ]*/g, '\\n').trim(),
    nextRef: n,
  };
})()`;

const find = (target: string, pageFirstRef: number, nextRef: number) =>
  `(() => {
    const t = ${JSON.stringify(target)};
    const isNum = /^\\d+$/.test(t);
    const el = isNum ? document.querySelector('[data-rokura-ref="' + t + '"]') : document.querySelector(t);
    if (!el) {
      if (isNum) {
        const num = Number(t);
        if (num > 0 && num < ${pageFirstRef}) {
          throw new Error('Ref ' + t + ' is from a previous page; call browser_read to see the current page.');
        }
        if (num >= ${pageFirstRef} && num <= ${nextRef}) {
          throw new Error('Ref ' + t + ' is no longer on the page; call browser_read to see the current page.');
        }
        throw new Error('No element with ref ' + t + '. Call browser_read to see available refs.');
      }
      throw new Error('Nothing matches ' + t + '.');
    }
    el.scrollIntoView({block: 'center', inline: 'center'});
    return el;
  })()`;

/**
 * The browser built into the app. Like artifacts, its tabs belong to threads, and a thread can have several; each is
 * its own page, sharing the sign-ins. The agent of a thread drives the tab of that thread the user last looked at.
 */
export class AppBrowser {
  private readonly tabs = new Map<string, BrowserTabView>();
  /** Per thread, the tab the agent acts in. */
  private readonly current = new Map<string, string>();
  /** Find's keys pressed in a tab's page, which the app's renderer never sees; true when find used the key. */
  onFindKey: ((id: string, key: FindKey) => boolean) | null = null;
  /** A tab was shown somewhere, hidden (null) or closed (null). */
  onPlaced: ((id: string, bounds: Bounds | null) => void) | null = null;

  constructor(private readonly window: MainWindow) {}

  /** A tab's page, or null when the tab is closed or has no page yet. */
  contents(id: string): WebContents | null {
    return this.tabs.get(id)?.contents() ?? null;
  }

  /** Where a tab's page sits in the window, or null when it's hidden or closed. */
  boundsOf(id: string): Bounds | null {
    return this.tabs.get(id)?.placed() ?? null;
  }

  list(): BrowserTab[] {
    return [...this.tabs.values()].map(t => t.info());
  }

  open(threadId: string): BrowserTab {
    const id = `browser:${randomUUID()}`;
    const tab = new BrowserTabView(
      id,
      threadId,
      this.window,
      (info, how) =>
        this.window.push('browserChanged', {
          tab: info,
          ...(how === 'reveal' ? {reveal: true} : {}),
          ...(how === 'touched' ? {touched: true} : {}),
        }),
      key => this.onFindKey?.(id, key) ?? false,
    );

    this.tabs.set(id, tab);
    this.current.set(threadId, id);
    tab.push();

    return tab.info();
  }

  close(id: string): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    this.tabs.delete(id);

    if (this.current.get(tab.threadId) === id) {
      const next = [...this.tabs.values()]
        .filter(t => t.threadId === tab.threadId)
        .at(-1);

      if (next) this.current.set(tab.threadId, next.id);
      else this.current.delete(tab.threadId);
    }

    const info = tab.info();
    tab.dispose();
    this.onPlaced?.(id, null);
    this.window.push('browserChanged', {tab: info, closed: true});
  }

  navigate(id: string, input: string): Promise<BrowserTab> {
    return this.get(id).navigate(input);
  }

  go(id: string, where: 'back' | 'forward' | 'reload' | 'stop'): BrowserTab {
    return this.get(id).go(where);
  }

  /** Where a tab's page sits, or null when it's hidden. A tab the user shows becomes the one the agent acts in. */
  setBounds(id: string, bounds: Bounds | null): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    if (bounds) this.current.set(tab.threadId, id);
    tab.setBounds(bounds && this.toWindow(bounds));
    this.onPlaced?.(id, tab.placed());
  }

  /** A small picture of a tab's page, for the chat's peek while it's hidden; null when there's nothing to show. */
  thumb(id: string): Promise<string | null> {
    return this.tabs.get(id)?.thumb() ?? Promise.resolve(null);
  }

  dispose(): void {
    for (const tab of this.tabs.values()) tab.dispose();
    this.tabs.clear();
    this.current.clear();
  }

  /** What a thread's agent tools call: its current tab, opened when it has none. */
  readonly control = {
    forThread: (threadId: string): BrowserControl => {
      const tab = () => {
        const id = this.current.get(threadId);
        const found = id ? this.tabs.get(id) : undefined;

        return found ?? this.get(this.open(threadId).id);
      };

      const existing = () => {
        const id = this.current.get(threadId);

        return id ? this.tabs.get(id) : undefined;
      };

      return {
        open: url => tab().control.open(url),
        read: () => tab().control.read(),
        click: target => tab().control.click(target),
        type: (target, text, submit) =>
          tab().control.type(target, text, submit),
        go: where => tab().control.go(where),
        evaluate: script => tab().control.evaluate(script),
        screenshot: async () =>
          (await existing()?.control.screenshot()) ?? null,
      };
    },
  };

  /**
   * The renderer measures its slot in CSS pixels; the view is placed in the window's points. They differ by the app's
   * zoom (View > Zoom In/Out), so without this a zoomed-out app puts the page past its frame.
   */
  private toWindow(b: Bounds): Bounds {
    const wc = this.window.browserWindow?.webContents;
    const zoom = wc && !wc.isDestroyed() ? wc.getZoomFactor() : 1;
    if (zoom === 1) return b;

    return {
      x: b.x * zoom,
      y: b.y * zoom,
      width: b.width * zoom,
      height: b.height * zoom,
    };
  }

  private get(id: string): BrowserTabView {
    const tab = this.tabs.get(id);
    if (!tab) throw new Error('That browser tab is closed.');

    return tab;
  }
}

/** One browser tab: its page, shown in the window where the renderer's tab sits. */
class BrowserTabView {
  private view: WebContentsView | null = null;
  /** The window the view was added to; macOS can close the window and open a new one. */
  private host: Electron.BrowserWindow | null = null;
  private bounds: Bounds | null = null;
  /** Whether the view has been composited once; until then a hidden capture comes back empty. */
  private painted = false;
  /** Over the page while the agent acts, so the user can't click or type into it. */
  private overlay: WebContentsView | null = null;
  /** Agent actions in flight, and the timer that unlocks the page after the last one. */
  private agentActions = 0;
  private unlockTimer: NodeJS.Timeout | null = null;
  /** Monotonic ref counter for this tab; never resets, so refs from earlier pages never collide. */
  private nextRef = 0;
  /** First ref number valid on the current document; anything smaller belongs to a previous page. */
  private pageFirstRef = 1;

  constructor(
    readonly id: string,
    readonly threadId: string,
    private readonly window: MainWindow,
    private readonly onChange: (
      tab: BrowserTab,
      how?: 'reveal' | 'touched',
    ) => void,
    private readonly onFindKey: (key: FindKey) => boolean,
  ) {}

  contents(): WebContents | null {
    const wc = this.view?.webContents;

    return wc && !wc.isDestroyed() ? wc : null;
  }

  /** Where the page shows, or null while it's hidden. */
  placed(): Bounds | null {
    const b = this.bounds;

    return b && b.width >= 1 && b.height >= 1 && this.view ? b : null;
  }

  info(): BrowserTab {
    return {id: this.id, threadId: this.threadId, ...this.state()};
  }

  /** The page as the address bar shows it. */
  state(): BrowserState {
    const wc = this.view?.webContents;
    if (!wc || wc.isDestroyed())
      return {
        url: '',
        title: '',
        loading: false,
        canGoBack: false,
        canGoForward: false,
      };
    const url = wc.getURL();

    return {
      url: url === HOME ? '' : url,
      title: wc.getTitle(),
      loading: wc.isLoading(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
    };
  }

  /** Where the tab sits, or null when it's hidden. */
  setBounds(bounds: Bounds | null): void {
    this.bounds = bounds;
    this.place();
  }

  /** Captures the page without showing it, scaled down to a JPEG data URL. */
  async thumb(): Promise<string | null> {
    // The peek is for a page out of sight; capturing one that's on screen makes it blink.
    if (this.placed()) return null;
    const image = await this.capture();

    return image
      ? `data:image/jpeg;base64,${image
          .resize({width: THUMB_WIDTH, quality: 'good'})
          .toJPEG(75)
          .toString('base64')}`
      : null;
  }

  /**
   * Captures the page whether or not the user can see it; null when there's no page or it stays blank. Tries again,
   * parked, when a capture comes back empty: a page just loaded, or a view just remade, may not have painted yet.
   */
  private async capture(): Promise<Electron.NativeImage | null> {
    for (let attempt = 0; attempt < CAPTURE_ATTEMPTS; attempt++) {
      const image = await this.captureOnce(attempt > 0);
      if (image) return image;
      if (!this.contents() || this.contents()?.getURL() === HOME) return null;
    }

    return null;
  }

  private async captureOnce(
    retry: boolean,
  ): Promise<Electron.NativeImage | null> {
    const wc = this.view?.webContents;
    const view = this.view;
    if (!view || !wc || wc.isDestroyed() || wc.getURL() === HOME) return null;
    // A view that has never been composited captures as an empty image, even with stayHidden, and one placed
    // wholly outside the window isn't composited either. So the first time, show it with a single column of pixels
    // inside the window's left edge; once it has painted, hidden captures stay fresh.
    const parked = !this.bounds && (!this.painted || retry);

    if (parked) {
      view.setBounds({...HIDDEN_BOUNDS, x: 1 - HIDDEN_BOUNDS.width});
      view.setVisible(true);
    }

    if (parked || retry)
      await new Promise(r => setTimeout(r, retry ? 250 : 100));

    const image = await wc
      .capturePage(undefined, {stayHidden: true})
      .catch(() => null)
      .finally(() => {
        // The user may have opened the tab while the capture ran.
        if (parked && !this.bounds && !view.webContents.isDestroyed()) {
          view.setVisible(false);
          view.setBounds(HIDDEN_BOUNDS);
        }
      });

    if (!image || image.isEmpty()) return null;
    this.painted = true;

    return image;
  }

  async navigate(input: string): Promise<BrowserTab> {
    await this.load(toUrl(input)).catch(() => undefined);

    return this.info();
  }

  go(where: 'back' | 'forward' | 'reload' | 'stop'): BrowserTab {
    const wc = this.ensure().webContents;
    if (where === 'back' && wc.navigationHistory.canGoBack())
      wc.navigationHistory.goBack();
    else if (where === 'forward' && wc.navigationHistory.canGoForward())
      wc.navigationHistory.goForward();
    else if (where === 'reload') wc.reload();
    else if (where === 'stop') wc.stop();

    return this.info();
  }

  dispose(): void {
    if (this.unlockTimer) clearTimeout(this.unlockTimer);
    this.unlockTimer = null;
    this.agentActions = 0;
    this.dropOverlay();
    const view = this.view;
    this.view = null;
    if (!view) return;
    if (this.host && !this.host.isDestroyed())
      this.host.contentView.removeChildView(view);
    this.host = null;
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  /** What the agent's browser tools call; the page is locked to the user while each runs. */
  readonly control: BrowserControl = Object.fromEntries(
    Object.entries(this.agentControl()).map(([name, fn]) => [
      name,
      (...args: unknown[]) =>
        this.whileAgent(() =>
          (fn as (...a: unknown[]) => Promise<unknown>)(...args),
        ),
    ]),
  ) as unknown as BrowserControl;

  /** Locks the page for the length of an agent action, and a moment after. */
  private async whileAgent<T>(action: () => Promise<T>): Promise<T> {
    if (this.unlockTimer) clearTimeout(this.unlockTimer);
    this.unlockTimer = null;
    this.agentActions++;
    // Each action brings the tab forward; the renderer decides whether to follow, by whether the user took over.
    this.reveal();
    this.place();

    try {
      return await action();
    } finally {
      this.agentActions--;

      if (this.agentActions === 0) {
        this.unlockTimer = setTimeout(() => {
          this.unlockTimer = null;
          this.place();
        }, AGENT_LINGER_MS);
      }
    }
  }

  private get agentActive(): boolean {
    return this.agentActions > 0 || this.unlockTimer !== null;
  }

  private agentControl(): BrowserControl {
    return {
      open: async url => {
        this.reveal();
        await this.load(toUrl(url));

        return this.page();
      },
      read: async () => {
        const result = (await this.run(readScript(this.nextRef))) as {
          text: string;
          nextRef: number;
        };

        this.nextRef = result.nextRef;

        return {
          page: this.page(),
          text: result.text || '(The page has no text.)',
        };
      },
      click: async target => {
        await this.act(
          `(() => { const el = ${find(target, this.pageFirstRef, this.nextRef)}; el.focus?.(); el.click(); })()`,
        );

        return this.page();
      },
      type: async (target, text, submit) => {
        await this.run(`(() => {
        const el = ${find(target, this.pageFirstRef, this.nextRef)};
        el.focus();
        if (el.isContentEditable) { el.textContent = ''; return; }
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, '');
        el.dispatchEvent(new Event('input', {bubbles: true}));
      })()`);

        const wc = this.ensure().webContents;
        await wc.insertText(text);
        await this.run(
          `(() => { const el = document.activeElement; el?.dispatchEvent(new Event('change', {bubbles: true})); })()`,
        );

        if (submit) {
          await this.act(async () => {
            wc.sendInputEvent({type: 'keyDown', keyCode: 'Enter'});
            wc.sendInputEvent({type: 'char', keyCode: '\r'});
            wc.sendInputEvent({type: 'keyUp', keyCode: 'Enter'});
          });
        } else {
          // Give JS-driven updates (e.g. live search / validation) a beat to paint before the tool reads.
          await new Promise(r => setTimeout(r, 100));
        }

        return this.page();
      },
      go: async where => {
        await this.act(async () => void this.go(where));

        return this.page();
      },
      evaluate: async script => {
        const body = /\breturn\b|\bawait\b|;/.test(script)
          ? `(async () => { ${script} })()`
          : `(async () => (${script}))()`;

        const value = await this.run(body);

        return value === undefined
          ? 'undefined'
          : JSON.stringify(value, null, 2);
      },
      screenshot: async () => {
        // The tab comes forward so the user sees what the agent looks at, but the capture doesn't wait on that.
        this.reveal();
        const image = await this.capture();

        return image ? image.toPNG() : null;
      },
    };
  }

  /** The veil over the page, made on first use in the window the page is in. */
  private ensureOverlay(): WebContentsView | null {
    const win = this.host;
    if (!win || win.isDestroyed()) return null;
    if (this.overlay && !this.overlay.webContents.isDestroyed())
      return this.overlay;
    const overlay = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: false,
      },
    });

    overlay.setBackgroundColor('#00000000');
    overlay.setVisible(false);
    // Added after the page, so it sits on top of it.
    win.contentView.addChildView(overlay);
    void overlay.webContents.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_HTML)}`,
    );

    this.overlay = overlay;

    return overlay;
  }

  private dropOverlay(): void {
    const overlay = this.overlay;
    this.overlay = null;
    if (!overlay) return;
    if (this.host && !this.host.isDestroyed())
      this.host.contentView.removeChildView(overlay);
    if (!overlay.webContents.isDestroyed()) overlay.webContents.close();
  }

  private page(): BrowserPage {
    const {url, title} = this.state();

    return {url, title};
  }

  /** The view, made the first time it's needed. */
  private ensure(): WebContentsView {
    const win = this.window.browserWindow;
    if (this.view && !this.view.webContents.isDestroyed() && this.host === win)
      return this.view;
    if (this.view && !this.view.webContents.isDestroyed())
      this.view.webContents.close();
    this.dropOverlay();
    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    const wc = view.webContents;
    wc.setWindowOpenHandler(({url}) => {
      // Popups open in place, in the tab that opened them.
      if (/^https?:/i.test(url)) void wc.loadURL(url);

      return {action: 'deny'};
    });

    wc.on('will-navigate', e => {
      if (!/^(https?|about):/i.test(e.url)) {
        e.preventDefault();
        if (/^mailto:/i.test(e.url)) void shell.openExternal(e.url);
      }
    });

    // Cmd+F and friends reach the page, not the app's renderer, while it has focus; find takes them here, as Chrome's
    // find bar does over any page.
    wc.on('before-input-event', (e, input) => {
      const key = findKey(input, process.platform);
      if (key && this.onFindKey(key)) e.preventDefault();
      this.window.takeTabKeys(e, input);
    });

    // The user using the page themselves; the agent's own input events come while it acts, so they don't count.
    let lastTouch = 0;
    wc.on('input-event', (_e, input) => {
      if (this.agentActions > 0) return;
      if (!/^(mouseDown|keyDown|rawKeyDown|mouseWheel)$/.test(input.type))
        return;
      const now = Date.now();
      if (now - lastTouch < 1000) return;
      lastTouch = now;
      this.push('touched');
    });

    wc.on('did-navigate', () => {
      this.pageFirstRef = this.nextRef + 1;
    });

    const changed = () => this.push();
    for (const event of [
      'did-start-loading',
      'did-stop-loading',
      'did-navigate',
      'did-navigate-in-page',
      'page-title-updated',
    ] as const)
      wc.on(event as 'did-stop-loading', changed);

    // Nothing in the browser may ask for the camera, notifications or the like.
    session
      .fromPartition(PARTITION)
      .setPermissionRequestHandler((_wc, permission, done) =>
        done(
          permission === 'clipboard-sanitized-write' ||
            permission === 'fullscreen',
        ),
      );

    view.setVisible(false);
    win?.contentView.addChildView(view);
    this.host = win;
    this.view = view;
    // A new view hasn't been composited, whatever the last one had.
    this.painted = false;
    void wc.loadURL(HOME);
    this.place();

    return view;
  }

  private place(): void {
    const b = this.bounds;
    if (!b && !this.view) return;
    const view = this.ensure();

    if (!b || b.width < 1 || b.height < 1) {
      // A page never shown has no size, so it couldn't be captured for the peek: give it a window's worth.
      if (view.getBounds().width < 1) view.setBounds(HIDDEN_BOUNDS);
      view.setVisible(false);
      this.overlay?.setVisible(false);

      return;
    }

    const rect = {
      x: Math.round(b.x),
      y: Math.round(b.y),
      width: Math.round(b.width),
      height: Math.round(b.height),
    };

    view.setBounds(rect);
    view.setVisible(true);
    this.painted = true;

    if (this.agentActive) {
      const overlay = this.ensureOverlay();
      overlay?.setBounds(rect);
      overlay?.setVisible(true);
      // Keys go to the veil, not the page, while the agent acts.
      if (overlay && view.webContents.isFocused()) overlay.webContents.focus();
    } else {
      this.overlay?.setVisible(false);
    }
  }

  push(how?: 'reveal' | 'touched'): void {
    this.onChange(this.info(), how);
  }

  /** Asks the renderer to bring this tab to the front, so the user sees what the agent does. */
  private reveal(): void {
    this.ensure();
    this.push('reveal');
  }

  /** Loads a URL and waits for it, failing with the reason when it can't load. */
  private load(url: string): Promise<void> {
    const wc = this.ensure().webContents;

    return withTimeout(
      wc
        .loadURL(url)
        .catch((err: Error & {code?: string}) => {
          // A redirect aborts the first load; the page that follows still loads.
          if (err.code !== 'ERR_ABORTED')
            throw new Error(`Couldn't load ${url}: ${err.message}`);
        })
        // In a new tab the load can finish with the blank start page's own load, before the page has left it: wait
        // for the page to arrive, or a screenshot or read right after finds about:blank.
        .then(() => (url === HOME ? undefined : this.leaveHome()))
        .then(() => this.settle()),
      `Loading ${url} took over ${LOAD_TIMEOUT_MS / 1000}s; it may still be loading.`,
    );
  }

  /**
   * Runs a script in the page, returning its result or throwing the page's actual error message.
   * Electron's executeJavaScript replaces thrown page errors with a generic "Script failed to execute"
   * message, so we catch inside the page and return a tagged error object instead.
   */
  private async run(script: string): Promise<unknown> {
    const wc = this.ensure().webContents;
    const wrapped = `(async () => {
      try {
        return { __rokuraOk: true, value: await (${script}) };
      } catch (e) {
        return { __rokuraOk: false, message: e instanceof Error ? e.message : String(e) };
      }
    })()`;

    let result: unknown;

    try {
      result = await withTimeout(
        wc.executeJavaScript(wrapped, true),
        "The page didn't answer within 30s.",
      );
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : String(err));
    }

    if (result && typeof result === 'object' && '__rokuraOk' in result) {
      const tagged = result as
        | {__rokuraOk: true; value: unknown}
        | {__rokuraOk: false; message: string};

      if (!tagged.__rokuraOk) throw new Error(tagged.message);

      return tagged.value;
    }

    return result;
  }

  /** Does something that may start a navigation, and waits for any it starts to finish. */
  private async act(what: string | (() => Promise<void>)): Promise<void> {
    const wc = this.ensure().webContents;
    let navigated = false;

    const onStart = () => {
      navigated = true;
    };

    wc.once('did-start-loading', onStart);

    try {
      if (typeof what === 'string') await this.run(what);
      else await what();
      // Give a click's navigation a moment to start.
      await new Promise(r => setTimeout(r, 300));
    } finally {
      wc.off('did-start-loading', onStart);
    }

    if (navigated || wc.isLoading()) await this.settle();
  }

  /** Waits, a few seconds at most, for a page still on the blank start page to navigate somewhere. */
  private leaveHome(): Promise<void> {
    const wc = this.ensure().webContents;
    const url = wc.getURL();
    if (url !== '' && url !== HOME) return Promise.resolve();

    return new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer);
        wc.off('did-navigate', onNavigate);
        resolve();
      };

      // The start page's own navigation may still commit first; only another one counts.
      const onNavigate = (_e: unknown, to: string) => {
        if (to !== HOME) done();
      };

      const timer = setTimeout(done, LEAVE_HOME_MS);
      wc.on('did-navigate', onNavigate);
    });
  }

  /** Waits until the page stops loading. */
  private settle(): Promise<void> {
    const wc = this.ensure().webContents;
    if (!wc.isLoading()) return Promise.resolve();

    return withTimeout(
      new Promise<void>(resolve =>
        wc.once('did-stop-loading', () => resolve()),
      ),
      `The page took over ${LOAD_TIMEOUT_MS / 1000}s to load; it may still be loading.`,
    );
  }
}

function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;

  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), LOAD_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}
