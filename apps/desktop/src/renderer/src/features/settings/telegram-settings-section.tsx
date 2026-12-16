import {DEFAULT_TELEGRAM_MESSAGING_PROMPT} from '@n8n-loop/protocol/host-api/bots';
import type {AppSettings} from '@n8n-loop/protocol/host-api/types';
import {CheckIcon, CopyIcon, RefreshCwIcon, UnlinkIcon} from 'lucide-react';
import {useEffect, useState} from 'react';

import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from '@/components/settings-group';
import {SettingsSelect} from '@/components/settings-select';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {useBots} from '@/features/bots/use-bots';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {cn} from '@/lib/utils';

const NONE_BOT_VALUE = '__none__';

function statusMeta(tg: AppSettings['telegram']): {
  label: string;
  dot: string;
} {
  if (!tg?.enabled) {
    return {label: 'Not connected', dot: 'bg-muted-ink/40'};
  }

  switch (tg.connectionState) {
    case 'connected':
      return {label: 'Connected', dot: 'bg-success-ink'};
    case 'connecting':
      return {label: 'Connecting…', dot: 'bg-warning-ink'};
    case 'error':
      return {label: 'Connection error', dot: 'bg-danger'};
    default:
      return {label: 'Disconnected', dot: 'bg-muted-ink/40'};
  }
}

function parseUserId(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^[1-9]\d{0,15}$/.test(trimmed)) return null;
  const n = Number(trimmed);

  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function TelegramSettingsSection({settings}: {settings: AppSettings}) {
  const tg = settings.telegram;
  const bots = useBots()?.bots ?? [];
  const [token, setToken] = useState('');
  const [manualOwner, setManualOwner] = useState(
    tg?.ownerUserId ? String(tg.ownerUserId) : '',
  );

  const [promptDraft, setPromptDraft] = useState(
    tg?.messagingPrompt ?? DEFAULT_TELEGRAM_MESSAGING_PROMPT,
  );

  const [busy, setBusy] = useState<
    | 'connect'
    | 'test'
    | 'disconnect'
    | 'refresh'
    | 'owner'
    | 'prompt'
    | 'general'
    | null
  >(null);

  const [notice, setNotice] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [copied, setCopied] = useState(false);

  // Reset the drafts when the saved values change, during render rather than in an effect.
  const [seenOwner, setSeenOwner] = useState(tg?.ownerUserId);

  if (seenOwner !== tg?.ownerUserId) {
    setSeenOwner(tg?.ownerUserId);
    setManualOwner(tg?.ownerUserId ? String(tg.ownerUserId) : '');
  }

  const [seenPrompt, setSeenPrompt] = useState(tg?.messagingPrompt);

  if (seenPrompt !== tg?.messagingPrompt) {
    setSeenPrompt(tg?.messagingPrompt);
    setPromptDraft(tg?.messagingPrompt ?? DEFAULT_TELEGRAM_MESSAGING_PROMPT);
  }

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);

    return () => clearTimeout(timer);
  }, [copied]);

  const status = statusMeta(tg);
  const hasSavedToken = Boolean(tg?.hasToken);
  const canUseToken = token.trim().length > 0 || hasSavedToken;
  const connectLabel = tg?.enabled ? 'Reconnect' : 'Connect';
  const startCommand = tg?.pairingCode ? `/start ${tg.pairingCode}` : '';

  const generalBot = bots.find(b => b.id === tg?.generalBotId);
  const generalOptions = [
    {
      value: NONE_BOT_VALUE,
      label: 'None',
      description: 'Do not route Telegram General messages to a bot.',
    },
    ...bots.map(b => ({
      value: b.id,
      label: b.name,
      description:
        b.id === tg?.generalBotId
          ? 'Currently controls Telegram General and unmapped topics.'
          : 'Transfer Telegram General and unmapped topics to this bot.',
    })),
  ];

  const onTest = async () => {
    setBusy('test');
    setNotice(null);

    try {
      const res = await host.testTelegram(token.trim() || undefined);

      if (res.ok) {
        setNotice({
          tone: 'ok',
          text: res.botUsername
            ? `Token valid for @${res.botUsername}.`
            : 'Token valid.',
        });
      } else {
        setNotice({
          tone: 'error',
          text: res.error ?? 'Token test failed.',
        });
      }
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  const onConnect = async () => {
    setBusy('connect');
    setNotice(null);

    try {
      const updated = await host.connectTelegram(
        token.trim() ? {token: token.trim()} : {},
      );

      setToken('');
      setNotice({
        tone: 'ok',
        text: updated.botUsername
          ? `Connected to @${updated.botUsername}.`
          : 'Connected to Telegram.',
      });
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  const onDisconnect = async () => {
    setBusy('disconnect');
    setNotice(null);

    try {
      await host.disconnectTelegram(false);
      setNotice({
        tone: 'ok',
        text: 'Telegram disconnected. Your token is saved for reconnection.',
      });
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  const onRefreshCode = async () => {
    setBusy('refresh');
    setNotice(null);

    try {
      await host.refreshTelegramPairingCode();
      setNotice({tone: 'ok', text: 'Generated a new pairing code.'});
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  const onCopyStart = async () => {
    if (!startCommand) return;

    try {
      await navigator.clipboard.writeText(startCommand);
      setCopied(true);
    } catch {
      setNotice({tone: 'error', text: 'Could not copy to clipboard.'});
    }
  };

  const onSaveOwner = async () => {
    const parsed = parseUserId(manualOwner);

    if (!parsed) {
      setNotice({
        tone: 'error',
        text: 'Enter a valid numeric Telegram user ID.',
      });

      return;
    }

    setBusy('owner');
    setNotice(null);

    try {
      await host.setTelegramOwner(parsed);
      setNotice({tone: 'ok', text: `Paired with Telegram user ${parsed}.`});
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  const onUnpairOwner = async () => {
    setBusy('owner');
    setNotice(null);

    try {
      await host.setTelegramOwner(null);
      setNotice({
        tone: 'ok',
        text: 'Unpaired owner. Send the new pairing code in Telegram to pair again.',
      });
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  const onChangeGeneralBot = async (value: string) => {
    const nextId = value === NONE_BOT_VALUE ? null : value;
    setBusy('general');
    setNotice(null);

    try {
      await host.setTelegramGeneralBot(nextId);
      const picked = bots.find(b => b.id === nextId);
      setNotice({
        tone: 'ok',
        text: picked
          ? `${picked.name} now controls Telegram General.`
          : 'Cleared General bot assignment.',
      });
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  const onSavePrompt = async () => {
    const trimmed = promptDraft.trim();
    const nextValue =
      !trimmed || trimmed === DEFAULT_TELEGRAM_MESSAGING_PROMPT
        ? null
        : trimmed;

    setBusy('prompt');
    setNotice(null);

    try {
      await host.setTelegramPrompt(nextValue);
      setNotice({tone: 'ok', text: 'Saved Telegram messaging instructions.'});
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  const onResetPrompt = async () => {
    setBusy('prompt');
    setNotice(null);

    try {
      await host.setTelegramPrompt(null);
      setPromptDraft(DEFAULT_TELEGRAM_MESSAGING_PROMPT);
      setNotice({tone: 'ok', text: 'Reset Telegram instructions to default.'});
    } catch (error) {
      setNotice({tone: 'error', text: ipcErrorMessage(error)});
    } finally {
      setBusy(null);
    }
  };

  return (
    <SettingsSection
      title="Telegram"
      hint="Choose a bot for General and unmapped topics, or enable dedicated topics in Bot Settings. Selected bots also send desktop replies, media and approval requests to the paired Telegram account."
    >
      <SettingsCard>
        <SettingsRow
          title="Connection"
          description={
            tg?.botUsername
              ? `Shared bot @${tg.botUsername}. Long-polling runs locally without webhooks.`
              : 'Create a bot in @BotFather, enable Threaded Mode, and paste its token below.'
          }
        >
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface-muted px-2.5 py-1 text-[11px] font-medium text-ink">
              <span className={cn('size-1.5 rounded-full', status.dot)} />
              {status.label}
            </span>
            {tg?.enabled && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => void onDisconnect()}
              >
                <UnlinkIcon className="mr-1.5 size-3.5" />
                Disconnect
              </Button>
            )}
          </div>
        </SettingsRow>

        {tg?.lastError && (
          <div className="border-t border-hairline bg-danger/5 px-4 py-2.5 text-[12px] text-danger">
            {tg.lastError}
          </div>
        )}

        <SettingsRow
          title="BotFather token"
          description={
            hasSavedToken
              ? 'A token is saved. Leave blank to reuse it, or paste a new token to replace it.'
              : 'Saved in Loop’s auth store, not sent to models.'
          }
        >
          <div className="flex w-full max-w-[360px] items-center gap-2">
            <Input
              aria-label="BotFather token"
              type="password"
              value={token}
              onChange={e => setToken(e.target.value)}
              placeholder={
                hasSavedToken ? 'Saved (paste to replace)' : '123456789:AA...'
              }
              className="h-8 flex-1 text-[12px]"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canUseToken || busy !== null}
              onClick={() => void onTest()}
            >
              {busy === 'test' ? 'Testing…' : 'Test'}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!canUseToken || busy !== null}
              onClick={() => void onConnect()}
            >
              {busy === 'connect' ? 'Connecting…' : connectLabel}
            </Button>
          </div>
        </SettingsRow>

        <SettingsRow
          title="Controls General"
          description="Only one bot owns Telegram's General topic and manually created topics at a time."
        >
          <SettingsSelect
            aria-label="Controls General"
            disabled={busy !== null || bots.length === 0}
            label={generalBot?.name ?? 'None'}
            value={tg?.generalBotId ?? NONE_BOT_VALUE}
            options={generalOptions}
            onValueChange={value => void onChangeGeneralBot(value)}
          />
        </SettingsRow>

        {tg?.enabled && (
          <SettingsRow
            title="Owner pairing"
            description={
              tg.ownerUserId !== undefined
                ? `Paired with ${tg.pairedUsername ? `@${tg.pairedUsername}` : (tg.pairedName ?? 'owner')} (ID ${tg.ownerUserId}). Only this Telegram user can message Loop.`
                : 'Send this one-time command to your bot in Telegram to lock it to your account.'
            }
          >
            {tg.ownerUserId !== undefined ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => void onUnpairOwner()}
              >
                Unpair
              </Button>
            ) : (
              <div className="flex flex-col items-end gap-2">
                {startCommand && (
                  <div className="flex items-center gap-1.5">
                    <code className="rounded border border-hairline bg-surface-muted px-2 py-1 font-mono text-[11px] text-ink">
                      {startCommand}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label="Copy pairing command"
                      onClick={() => void onCopyStart()}
                    >
                      {copied ? (
                        <CheckIcon className="size-3.5" />
                      ) : (
                        <CopyIcon className="size-3.5" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      aria-label="Refresh pairing code"
                      onClick={() => void onRefreshCode()}
                    >
                      <RefreshCwIcon className="size-3.5" />
                    </Button>
                  </div>
                )}
                <div className="flex items-center gap-1.5">
                  <Input
                    aria-label="Manual Telegram user ID"
                    value={manualOwner}
                    onChange={e => setManualOwner(e.target.value)}
                    placeholder="Or enter Telegram user ID"
                    className="h-7 w-[170px] text-[11px]"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy !== null || !manualOwner.trim()}
                    onClick={() => void onSaveOwner()}
                  >
                    Set owner
                  </Button>
                </div>
              </div>
            )}
          </SettingsRow>
        )}

        {tg?.enabled && (
          <div className="flex flex-col gap-2 border-t border-hairline px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[13px] font-medium text-ink">
                  Default Telegram prompt
                </div>
                <div className="text-[12px] text-muted-ink">
                  Appended to every Telegram-connected bot&apos;s instructions
                  so replies read cleanly on mobile.
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void onResetPrompt()}
                >
                  Reset
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void onSavePrompt()}
                >
                  {busy === 'prompt' ? 'Saving…' : 'Save'}
                </Button>
              </div>
            </div>
            <Textarea
              aria-label="Default Telegram prompt"
              value={promptDraft}
              onChange={e => setPromptDraft(e.target.value)}
              rows={3}
              className="text-[12px]"
            />
          </div>
        )}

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
