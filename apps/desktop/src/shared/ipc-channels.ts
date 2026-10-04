/**
 * Channel names for the renderer <-> main contract in `ipc.ts`. Kept apart from the schemas
 * because the sandboxed preload imports this module and must stay small and dependency-free.
 */
export const invokeChannels = {
  getSettings: "settings:get",
  updateSettings: "settings:update",
  getCatalog: "catalog:list",
  getProviders: "provider:list",
  addCredential: "credential:add",
  updateCredential: "credential:update",
  removeCredential: "credential:remove",
  addModels: "model:add",
  updateModel: "model:update",
  removeModel: "model:remove",
  selectModel: "model:select",
  settings: "settings:request",
  getWorkspace: "workspace:get",
  pickFolders: "dialog:pick-folders",
  createProject: "project:create",
  updateProject: "project:update",
  deleteProject: "project:delete",
  newThread: "thread:new",
  openThread: "thread:open",
  renameThread: "thread:rename",
  deleteThread: "thread:delete",
  forkThread: "thread:fork",
  archiveThreads: "thread:archive",
  getSession: "session:get",
  send: "session:send",
  sendMessage: "session:send-message",
  attachmentPreview: "attachment:preview",
  attachmentImage: "attachment:image",
  getThreadContext: "thread:context",
  getAgentTranscript: "thread:agent",
  getFileDiff: "thread:file-diff",
  getGitState: "thread:git-state",
  commitChanges: "thread:commit",
  pushChanges: "thread:push",
  mcp: "mcp:request",
  mcpCatalog: "mcp:catalog",
  skills: "skills:list",
  openSkill: "skills:open",
  getUsage: "usage:get",
} as const;

/** Messages main pushes to the renderer; the preload exposes each as `on<Name>`. */
export const pushChannels = {
  event: "session:event",
  sessionChanged: "session:changed",
  workspaceChanged: "workspace:changed",
  settingsChanged: "settings:changed",
  mcpChanged: "mcp:changed",
} as const;
