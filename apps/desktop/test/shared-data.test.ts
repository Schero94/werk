import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { mock, test } from "node:test";
import type { CoreEvent } from "@rokura/protocol";

// Two stores on one folder stand in for a stable build and the dev server running side by side.
const dir = mkdtempSync(path.join(tmpdir(), "rokura-shared-"));

mock.module("electron", {
  namedExports: {
    app: { getPath: () => dir },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(`enc:${s}`),
      decryptString: (b: Buffer) => b.toString().replace(/^enc:/, ""),
    },
  },
});

async function load() {
  const { WorkspaceStore } = await import("../src/main/stores/workspace-store.ts");
  const { SettingsStore } = await import("../src/main/stores/settings-store.ts");
  const { ThreadRegistry } = await import("../src/main/thread-registry.ts");
  return { WorkspaceStore, SettingsStore, ThreadRegistry };
}

const message = (text: string, seq: number) => ({ type: "assistant.delta", sessionId: "s", seq, text }) as CoreEvent;

test("each copy sees the other's threads after a refresh and keeps its own open thread", async () => {
  const { WorkspaceStore } = await load();
  const stable = new WorkspaceStore(null);
  const project = stable.createProject({ name: "p", artifacts: [{ kind: "folder", path: dir }] });
  const dev = new WorkspaceStore(null);
  const first = stable.createThread(project.id, "first");
  dev.setActive(project.id, first.id);

  const second = stable.createThread(project.id, "second");
  stable.setActive(project.id, second.id);
  assert.equal(dev.thread(second.id), undefined);
  dev.refresh();
  assert.equal(dev.thread(second.id)?.title, "second");
  assert.equal(dev.activeThreadId, first.id);
});

test("a save doesn't drop what the other copy saved since this one last read", async () => {
  const { WorkspaceStore } = await load();
  const stable = new WorkspaceStore(null);
  const dev = new WorkspaceStore(null);
  const project = stable.projects[0]!;
  const added = stable.createThread(project.id, "added in stable");
  dev.updateThread(stable.threads[0]!.id, { title: "renamed in dev" });

  const fresh = new WorkspaceStore(null);
  assert.equal(fresh.thread(added.id)?.title, "added in stable");
  assert.equal(fresh.thread(stable.threads[0]!.id)?.title, "renamed in dev");
});

test("an idle thread shows messages the other copy saved", async () => {
  const { WorkspaceStore, SettingsStore, ThreadRegistry } = await load();
  const registry = (store: InstanceType<typeof WorkspaceStore>) =>
    new ThreadRegistry({
      settings: new SettingsStore(),
      store,
      runtime: () => {
        throw new Error("unused");
      },
      extraTools: async () => ({ tools: [] }) as never,
      onEvent: () => {},
      onTurnFinished: () => {},
      onStatusChanged: () => {},
      onThreadChanged: () => {},
      onTurnWithdrawn: () => {},
    });
  const stableStore = new WorkspaceStore(null);
  const devStore = new WorkspaceStore(null);
  const thread = stableStore.createThread(stableStore.projects[0]!.id, "chat");
  devStore.refresh();
  const dev = registry(devStore);
  assert.deepEqual(dev.events(thread.id), []);

  stableStore.saveThread(thread.id, { history: [], events: [message("from stable", 0)] });
  assert.deepEqual(dev.events(thread.id), [message("from stable", 0)]);
});

test("settings saved by one copy reach the other", async () => {
  const { SettingsStore } = await load();
  const stable = new SettingsStore();
  const dev = new SettingsStore();
  stable.update({ policy: "auto" });
  assert.equal(dev.refresh(), true);
  assert.equal(dev.policy, "auto");
  assert.equal(dev.refresh(), false);
});
