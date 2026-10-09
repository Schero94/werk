import assert from "node:assert/strict";
import { test } from "node:test";
import { Tabs } from "../src/main/tabs.ts";
import type { Terminals } from "../src/main/terminals.ts";
import type { PlaceTabs } from "../src/shared/types.ts";

/** Shells that only record what happened to them. */
function fakeTerminals() {
  let next = 0;
  const started: string[] = [];
  const closed: string[] = [];
  const terminals = {
    start: (path: string) => {
      started.push(path);
      return `shell-${++next}`;
    },
    close: (id: string) => void closed.push(id),
  } as unknown as Terminals;
  return { terminals, started, closed };
}

const main = { projectId: "p", worktreeId: null };
const worktree = { projectId: "p", worktreeId: "w" };
const roku = { name: "roku", path: "/code/roku" };

test("each checkout has its own tabs, and several terminals can share a folder", () => {
  const { terminals, started } = fakeTerminals();
  const pushes: PlaceTabs[] = [];
  const tabs = new Tabs(terminals, (t) => pushes.push(t));

  const a = tabs.openTerminal(main, roku);
  const b = tabs.openTerminal(main, roku);
  tabs.openTerminal(worktree, { name: "roku", path: "/wt/roku" });

  assert.deepEqual(
    tabs.list(main).map((t) => t.title),
    ["roku", "roku 2"],
  );
  assert.notEqual(a.terminalId, b.terminalId);
  assert.equal(tabs.list(worktree).length, 1);
  assert.deepEqual(started, ["/code/roku", "/code/roku", "/wt/roku"]);
  assert.deepEqual(pushes.at(-1), { ...worktree, tabs: tabs.list(worktree) });
});

test("closing a tab ends its shell; closing a checkout ends them all", () => {
  const { terminals, closed } = fakeTerminals();
  const tabs = new Tabs(terminals, () => undefined);
  const a = tabs.openTerminal(main, roku);
  const b = tabs.openTerminal(worktree, roku);
  const c = tabs.openTerminal(worktree, roku);

  tabs.close(main, a.id);
  assert.deepEqual(closed, [a.terminalId]);
  assert.deepEqual(tabs.list(main), []);

  tabs.closePlace(worktree);
  assert.deepEqual(closed, [a.terminalId, b.terminalId, c.terminalId]);
  assert.deepEqual(tabs.list(worktree), []);
});

test("a shell that ends marks its tab, and a restart gives it a fresh shell in the same folder", () => {
  const { terminals, started, closed } = fakeTerminals();
  const tabs = new Tabs(terminals, () => undefined);
  const tab = tabs.openTerminal(main, roku);
  tabs.rename(main, tab.id, "server");

  tabs.terminalExited(tab.terminalId);
  assert.equal(tabs.list(main)[0]?.exited, true);

  const restarted = tabs.restart(main, tab.id);
  assert.equal(restarted.kind === "terminal" && restarted.exited, false);
  assert.notEqual(restarted.kind === "terminal" && restarted.terminalId, tab.terminalId);
  assert.equal(restarted.title, "server");
  assert.deepEqual(started, ["/code/roku", "/code/roku"]);
  assert.deepEqual(closed, [tab.terminalId]);
});
