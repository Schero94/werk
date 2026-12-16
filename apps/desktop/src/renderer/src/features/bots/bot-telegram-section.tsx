import type {Bot} from '@n8n-loop/protocol/host-api/bots';
import {useState} from 'react';

import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from '@/components/settings-group';
import {Switch} from '@/components/ui/switch';
import {useSettings} from '@/features/settings/use-settings';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {cn} from '@/lib/utils';

import {useBots} from './use-bots';

export function BotTelegramSection({bot}: {bot: Bot}) {
  const settings = useSettings();
  const botsView = useBots();
  const tg = settings?.telegram;
  const [busy, setBusy] = useState<'show' | 'general' | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);

  const showInTelegram = Boolean(bot.showInTelegram);
  const topicId = tg?.botTopics?.[bot.id];
  const isGeneral = tg?.generalBotId === bot.id;
  const otherGeneralBot =
    tg?.generalBotId && tg.generalBotId !== bot.id
      ? botsView?.bots.find(b => b.id === tg.generalBotId)
      : undefined;

  const isConnected = Boolean(tg?.enabled && tg.ownerUserId !== undefined);

  const onToggleShow = async (checked: boolean) => {
    setBusy('show');
    setNotice(null);

    try {
      await host.setBotShowInTelegram(bot.id, checked);
      setNotice({
        tone: 'ok',
        text: checked
          ? `Enabled Show in Telegram for ${bot.name}.`
          : `Unlinked ${bot.name}'s Telegram topic.`,
      });
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  const onToggleGeneral = async (checked: boolean) => {
    setBusy('general');
    setNotice(null);

    try {
      await host.setTelegramGeneralBot(checked ? bot.id : null);
      setNotice({
        tone: 'ok',
        text: checked
          ? `${bot.name} now controls Telegram General.`
          : `${bot.name} no longer controls Telegram General.`,
      });
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  let showDescription =
    'Create and maintain a dedicated Telegram topic named after this bot.';

  if (showInTelegram && topicId !== undefined) {
    showDescription = `Synced with Telegram topic #${topicId}. Renaming this bot updates the topic title automatically.`;
  } else if (showInTelegram && !isConnected) {
    showDescription =
      'A dedicated topic will be created when you pair Telegram in Settings → Editor.';
  }

  let generalDescription =
    'Route Telegram’s General topic and manually created topics to this bot.';

  if (isGeneral) {
    generalDescription =
      'This bot owns Telegram’s General topic and manually created topics.';
  } else if (otherGeneralBot) {
    generalDescription = `Currently owned by ${otherGeneralBot.name}. Turning this on transfers General to ${bot.name}.`;
  }

  return (
    <SettingsSection
      title="Telegram"
      hint={
        tg?.enabled && tg.botUsername
          ? `Enabling either option shares this bot’s replies, media and approval requests with the account paired to @${tg.botUsername}, including desktop turns.`
          : 'Connect your shared Telegram bot in Settings → Editor to chat with bots from Telegram.'
      }
    >
      <SettingsCard>
        <SettingsRow title="Show in Telegram" description={showDescription}>
          <Switch
            aria-label="Show in Telegram"
            checked={showInTelegram}
            disabled={busy !== null}
            onCheckedChange={checked => void onToggleShow(checked)}
          />
        </SettingsRow>

        <SettingsRow title="Controls General" description={generalDescription}>
          <Switch
            aria-label="Controls General"
            checked={isGeneral}
            disabled={busy !== null}
            onCheckedChange={checked => void onToggleGeneral(checked)}
          />
        </SettingsRow>

        {notice && (
          <div
            className={cn(
              'border-t border-hairline px-4 py-2 text-[12px]',
              notice.tone === 'error'
                ? 'bg-danger/5 text-danger'
                : 'bg-success-ink/5 text-success-ink',
            )}
          >
            {notice.text}
          </div>
        )}
      </SettingsCard>
    </SettingsSection>
  );
}
