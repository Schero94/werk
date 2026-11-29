import type {Checkout} from '@n8n-loop/protocol/host-api/inputs';
import type {Placement} from '@n8n-loop/protocol/host-api/types';

import type {useAppState} from '@/app/use-app-state';
import type {useThreadTabs} from '@/app/use-thread-tabs';
import {
  type Artifacts,
  ArtifactView,
  CommandView,
  FileView,
  PickFileView,
} from '@/features/artifacts';
import {AgentPanel} from '@/features/browser/agent-panel';
import {BrowserView} from '@/features/browser/browser-view';
import {ToolView} from '@/features/tabs';
import {cn} from '@/lib/utils';

type ThreadTabsState = ReturnType<typeof useThreadTabs>;
type AnswerFn = ReturnType<typeof useAppState>['answer'];

export interface ThreadTabDeckProps {
  hasProject: boolean;
  place: {
    projectId: string;
    worktreeId: string | null;
    placement?: Placement;
  } | null;
  tabs: ThreadTabsState;
  artifacts: Artifacts;
  activeTabId: string | null;
  showingTool: boolean;
  showingArtifact: boolean;
  columnShown: boolean;
  artifactSidebarHost: HTMLDivElement | null;
  gitAt: Checkout | null;
  gitVersion: number;
  explorerKey: string | null;
  viewed: ReadonlySet<string>;
  onToggleViewed: (path: string) => void;
  filePulse: number;
  askingClose: string | null;
  setAskingClose: (id: string | null) => void;
  hiddenAsk: string | null;
  setHiddenAsk: (id: string | null) => void;
  answer: AnswerFn;
  onOpenArtifactTab: ThreadTabsState['artifactTabs']['open'];
  onToChat: () => void;
  onCloseTabNow: (id: string) => void;
  onRestartToolTab: (id: string) => void;
  onFileCreated: (path: string) => void;
  onShowFolder: (dir: string) => void;
}

/**
 * Mounted deck of non-chat tabs over a thread: terminals (ToolView), artifacts, files, command outputs, and browser
 * tabs. Keeping them mounted preserves scroll, editor, and webview state between tab switches.
 */
export function ThreadTabDeck({
  hasProject,
  place,
  tabs,
  artifacts,
  activeTabId,
  showingTool,
  showingArtifact,
  columnShown,
  artifactSidebarHost,
  gitAt,
  gitVersion,
  explorerKey,
  viewed,
  onToggleViewed,
  filePulse,
  askingClose,
  setAskingClose,
  hiddenAsk,
  setHiddenAsk,
  answer,
  onOpenArtifactTab,
  onToChat,
  onCloseTabNow,
  onRestartToolTab,
  onFileCreated,
  onShowFolder,
}: ThreadTabDeckProps) {
  const {artifactTabs, fileTabs, commandTabs, browserTabs, toolTabs} = tabs;

  return (
    <>
      {hasProject && place && toolTabs.length > 0 && (
        <ToolView
          tabs={toolTabs}
          activeId={tabs.active.tool?.id ?? null}
          className={cn('absolute inset-0', !showingTool && 'hidden')}
          onRestart={onRestartToolTab}
        />
      )}

      {/* Every open artifact stays mounted, like tool tabs, so its page keeps its state between visits. */}
      {artifactTabs.tabs.length +
        fileTabs.tabs.length +
        commandTabs.tabs.length +
        browserTabs.tabs.length >
        0 && (
        <div
          className={cn(
            'absolute inset-0 overflow-hidden',
            !showingArtifact && 'hidden',
          )}
        >
          {artifactTabs.tabs.map(t => {
            const a = artifacts.byGroup.get(t.group);
            const isActive = showingArtifact && t.id === activeTabId;

            return (
              a && (
                <div
                  key={t.id}
                  className={cn('absolute inset-0', !isActive && 'hidden')}
                >
                  <ArtifactView
                    artifact={a}
                    at={t}
                    active={isActive}
                    sidebarHost={columnShown ? artifactSidebarHost : null}
                    onMove={onOpenArtifactTab}
                    onBack={onToChat}
                    onClose={() => onCloseTabNow(t.id)}
                  />
                </div>
              )
            );
          })}
          {fileTabs.tabs.map(t => {
            const isActive = showingArtifact && t.id === activeTabId;

            return (
              <div
                key={t.id}
                className={cn('absolute inset-0', !isActive && 'hidden')}
              >
                {t.pick ? (
                  <PickFileView active={isActive} onBack={onToChat} />
                ) : (
                  <FileView
                    tab={t}
                    at={gitAt}
                    version={gitVersion}
                    scope={explorerKey ?? ''}
                    active={isActive}
                    viewed={viewed.has(t.path)}
                    onToggleViewed={
                      typeof gitAt === 'string'
                        ? () => onToggleViewed(t.path)
                        : undefined
                    }
                    pulse={filePulse}
                    askClose={askingClose === t.id}
                    onBack={onToChat}
                    onClose={() => {
                      setAskingClose(null);
                      onCloseTabNow(t.id);
                    }}
                    onCancelClose={() => setAskingClose(null)}
                    onCreated={onFileCreated}
                    onShowFolder={onShowFolder}
                  />
                )}
              </div>
            );
          })}
          {commandTabs.tabs.map(t => {
            const isActive = showingArtifact && t.id === activeTabId;

            return (
              <div
                key={t.id}
                className={cn('absolute inset-0', !isActive && 'hidden')}
              >
                <CommandView
                  tab={t}
                  call={tabs.commandCalls.get(t.callId)}
                  active={isActive}
                  onBack={onToChat}
                  onClose={() => onCloseTabNow(t.id)}
                />
              </div>
            );
          })}
          {browserTabs.tabs.map(t => {
            const isActive = showingArtifact && t.id === activeTabId;

            return (
              <div
                key={t.id}
                className={cn('absolute inset-0', !isActive && 'hidden')}
              >
                <BrowserView
                  tab={t}
                  active={isActive}
                  aside={
                    tabs.browserAsk &&
                    !(
                      tabs.browserAsk.kind === 'done' &&
                      tabs.browserAsk.id === hiddenAsk
                    ) && (
                      <AgentPanel
                        ask={tabs.browserAsk}
                        onAnswer={answer}
                        onOpenChat={onToChat}
                        onDismiss={() =>
                          tabs.browserAsk?.kind === 'done' &&
                          setHiddenAsk(tabs.browserAsk.id)
                        }
                      />
                    )
                  }
                  onBack={onToChat}
                />
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
