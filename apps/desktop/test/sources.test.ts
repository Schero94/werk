import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { artifactProblem, migrateLegacyFolders, normalizeArtifacts, sandboxMounts } from "../src/main/artifacts.ts";

function dirs(...names: string[]) {
  const base = mkdtempSync(path.join(tmpdir(), "rokura-artifacts-"));
  return names.map((n) => {
    const dir = path.join(base, n);
    mkdirSync(dir, { recursive: true });
    return dir;
  });
}

test("new folders get unique names and duplicates are dropped", () => {
  const [a, b] = dirs("one/app", "two/app");
  const artifacts = normalizeArtifacts(
    [
      { kind: "folder", path: a! },
      { kind: "folder", path: b! },
      { kind: "folder", path: `${a}/` },
    ],
    [],
  );
  assert.deepEqual(
    artifacts.map((x) => [x.name, x.path]),
    [
      ["app", a],
      ["app-2", b],
    ],
  );
  assert.notEqual(artifacts[0]!.id, artifacts[1]!.id);
});

test("existing artifacts keep their id and name when others are added or removed", () => {
  const [a, b, c] = dirs("x/app", "y/app", "z/app");
  const first = normalizeArtifacts(
    [
      { kind: "folder", path: a! },
      { kind: "folder", path: b! },
    ],
    [],
  );
  // Drop the first "app", keep "app-2", add a third folder with the same base name.
  const second = normalizeArtifacts(
    [
      { id: first[1]!.id, kind: "folder", path: b! },
      { kind: "folder", path: c! },
    ],
    first,
  );
  assert.deepEqual(second[0], first[1]);
  assert.equal(second[1]!.name, "app");
});

test("folders become sandbox mounts and report when they're gone", () => {
  const [a] = dirs("repo");
  const artifacts = normalizeArtifacts(
    [
      { kind: "folder", path: a! },
      { kind: "folder", path: `${a}-gone` },
    ],
    [],
  );
  assert.deepEqual(sandboxMounts(artifacts), [
    { name: "repo", path: a },
    { name: "repo-gone", path: `${a}-gone` },
  ]);
  assert.equal(artifactProblem(artifacts[0]!), null);
  assert.match(artifactProblem(artifacts[1]!) ?? "", /Folder not found/);
});

test("projects saved with folders migrate to artifacts, keeping names", () => {
  const migrated = migrateLegacyFolders({ folders: [{ name: "core", path: "/work/core" }] });
  assert.equal(migrated?.length, 1);
  assert.deepEqual(
    { ...migrated![0], id: undefined },
    { id: undefined, kind: "folder", name: "core", path: "/work/core" },
  );
  assert.equal(migrateLegacyFolders({ artifacts: migrated! }), null);
});
