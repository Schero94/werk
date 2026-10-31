import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadCatalog } from "@rokura/core";
import { app, BrowserWindow } from "electron";
import { AppContext } from "./app-context";
import { DevData } from "./dev-data";
import { devDataHandlers } from "./ipc/dev-data-handlers";
import { fileHandlers } from "./ipc/file-handlers";
import { githubHandlers } from "./ipc/github-handlers";
import { mcpHandlers } from "./ipc/mcp-handlers";
import { projectHandlers } from "./ipc/project-handlers";
import { type Handlers, registerHandlers } from "./ipc/register";
import { settingsHandlers } from "./ipc/settings-handlers";
import { skillHandlers } from "./ipc/skill-handlers";
import { terminalHandlers } from "./ipc/terminal-handlers";
import { threadHandlers } from "./ipc/thread-handlers";
import { usageHandlers } from "./ipc/usage-handlers";
import { worktreeHandlers } from "./ipc/worktree-handlers";
import { handlePreviews, registerPreviewScheme } from "./preview";
import { adoptLoginShellPath } from "./shell-path";
import { SettingsStore } from "./stores/settings-store";
import { WorkspaceStore } from "./stores/workspace-store";
import { APP_ICON, MainWindow } from "./window";

// Dev and stable builds share data by default; ROKURA_SEPARATE_DATA=1 gives the dev server instance its own.
if (process.env.ELECTRON_RENDERER_URL && process.env.ROKURA_SEPARATE_DATA === "1") {
  app.setPath("userData", `${app.getPath("userData")} Dev`);
}

// The dev build can switch to a saved or fresh data folder from the DEV pill; this picks up the last choice.
const devData = new DevData();
if (DevData.enabled) devData.apply();

adoptLoginShellPath();
registerPreviewScheme();

const window = new MainWindow();
let ctx: AppContext | undefined;
let handlers: Handlers | undefined;

/** Builds the stores, context and handlers on the current userData folder. */
function boot(): AppContext {
  const settings = new SettingsStore();
  const store = new WorkspaceStore(settings.takeLegacyWorkspace());
  const context = new AppContext(settings, store, window);
  ctx = context;
  handlers = {
    ...settingsHandlers(context),
    ...projectHandlers(context),
    ...threadHandlers(context),
    ...mcpHandlers(context),
    ...skillHandlers(context),
    ...fileHandlers(context),
    ...usageHandlers(context),
    ...worktreeHandlers(context),
    ...terminalHandlers(context),
    ...githubHandlers(context),
    ...devDataHandlers(devData, restart),
  };
  // Fresh model data arrives in the background; the bundled catalog covers the first launch and offline use.
  void loadCatalog({ cacheFile: join(app.getPath("userData"), "models-catalog.json") }).then((c) => {
    context.catalog = c;
  });
  return context;
}

async function shutdown(): Promise<void> {
  ctx?.threads.shutdown();
  ctx?.terminals.shutdown();
  await ctx?.mcp.close();
}

/** Dev build: stops everything, rebuilds it on the newly chosen data folder and reloads the page. */
async function restart(): Promise<void> {
  await shutdown();
  devData.apply();
  boot();
  // After the reply has gone back, so the renderer's call resolves before the page goes away.
  setTimeout(() => window.browserWindow?.webContents.reload(), 50);
}

app.whenReady().then(() => {
  if (process.platform === "darwin" && existsSync(APP_ICON)) app.dock?.setIcon(APP_ICON);
  boot();
  handlePreviews((threadId) => (ctx as AppContext).store.attachmentsDir(threadId));
  window.onFocus = () => ctx?.windowFocused();
  registerHandlers(() => handlers as Handlers, window.isTrustedSender);
  window.open();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) window.open();
  });
});

app.on("before-quit", () => {
  void shutdown();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
