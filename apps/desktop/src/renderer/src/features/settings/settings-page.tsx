import type {AppSettings} from '@shared/types';

import {
  Page,
  PageBody,
  PageDescription,
  PageHeader,
  PageTitle,
} from '@/components/page';
import {McpPanel} from '@/features/mcp';
import {MemoryPanel} from '@/features/memory/memory-panel';
import {SkillsPanel} from '@/features/skills';

import {AgentTab, type Save} from './agent-tab';
import {
  type CredentialActions,
  type ModelActions,
  ModelsTab,
} from './models-tab';
import {SETTINGS_TABS, type SettingsTabId} from './settings-tabs';

export function SettingsPage({
  settings,
  tab,
  onClose,
  onSave,
  onModels,
  onCredentials,
}: {
  settings: AppSettings;
  tab: SettingsTabId;
  onClose: () => void;
  onSave: Save;
  onModels: ModelActions;
  onCredentials: CredentialActions;
}) {
  const current = SETTINGS_TABS.find(t => t.id === tab)!;

  return (
    // Catches Escape bubbling from any control on the page.
    <Page wide onKeyDown={e => e.key === 'Escape' && onClose()}>
      <PageBody key={tab}>
        <PageHeader>
          <PageTitle>{current.label}</PageTitle>
          <PageDescription>{current.blurb}</PageDescription>
        </PageHeader>

        {tab === 'models' && (
          <ModelsTab
            settings={settings}
            onModels={onModels}
            onCredentials={onCredentials}
            onSave={onSave}
          />
        )}
        {tab === 'agent' && <AgentTab settings={settings} onSave={onSave} />}
        {tab === 'mcp' && <McpPanel projectId={null} />}
        {tab === 'skills' && <SkillsPanel projectId={null} />}
        {tab === 'memory' && <MemoryPanel />}
      </PageBody>
    </Page>
  );
}
