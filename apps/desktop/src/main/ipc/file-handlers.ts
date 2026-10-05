import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { relative } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { app, shell } from "electron";
import type { AppContext } from "../app-context";
import { locateFile } from "../locate-file";
import type { Handlers } from "./register";

const exec = promisify(execFile);

/**
 * Files the agent mentions in its replies, opened from the transcript. Paths are looked up in the open project's
 * folders, and anything outside them is refused: the transcript shows agent output, which can't be trusted.
 */
export function fileHandlers(ctx: AppContext): Pick<Handlers, "findFile" | "openFile"> {
  const { store } = ctx;

  function find(path: string) {
    const project = store.project(store.activeProjectId);
    if (!project) return null;
    const folders = project.artifacts.filter((a) => a.kind === "folder").map((a) => ({ name: a.name, path: a.path }));
    const file = locateFile(folders, path);
    return file && existsSync(file.absolute) ? file : null;
  }

  return {
    findFile(path) {
      const file = find(path);
      if (!file) return null;
      return { absolute: file.absolute, relative: relative(file.root, file.absolute).split("\\").join("/") };
    },

    async openFile(path, action) {
      const file = find(path);
      if (!file) throw new Error(`${path} isn't in this project.`);
      if (action === "reveal") return shell.showItemInFolder(file.absolute);
      if (action === "default") {
        const error = await shell.openPath(file.absolute);
        if (error) throw new Error(error);
        return;
      }
      // The default browser, whatever app the file type would normally open in.
      const browser = await app.getApplicationInfoForProtocol("https://").catch(() => null);
      if (process.platform === "darwin" && browser?.path) {
        await exec("open", ["-a", browser.path, file.absolute]);
      } else {
        await shell.openExternal(pathToFileURL(file.absolute).href);
      }
    },
  };
}
