import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadCatalog } from "@rokura/core";
import { app, BrowserWindow } from "electron";
import { AppContext } from "./app-context";
import { fileHandlers } from "./ipc/file-handlers";
import { githubHandlers } from "./ipc/github-handlers";
import { mcpHandlers } from "./ipc/mcp-handlers";
import { projectHandlers } from "./ipc/project-handlers";
import { registerHandlers } from "./ipc/register";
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

adoptLoginShellPath();
registerPreviewScheme();

const window = new MainWindow();
let ctx: AppContext | undefined;

app.whenReady().then(() => {
  if (process.platform === "darwin" && existsSync(APP_ICON)) app.dock?.setIcon(APP_ICON);
  const settings = new SettingsStore();
  const store = new WorkspaceStore(settings.takeLegacyWorkspace());
  const context = new AppContext(settings, store, window);
  ctx = context;
  handlePreviews((threadId) => store.attachmentsDir(threadId));
  window.onFocus = () => context.windowFocused();
  registerHandlers(
    {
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
    },
    window.isTrustedSender,
  );
  window.open();

  // Fresh model data arrives in the background; the bundled catalog covers the first launch and offline use.
  void loadCatalog({ cacheFile: join(app.getPath("userData"), "models-catalog.json") }).then((c) => {
    context.catalog = c;
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) window.open();
  });
});

app.on("before-quit", () => {
  ctx?.threads.shutdown();
  ctx?.terminals.shutdown();
  void ctx?.mcp.close();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
