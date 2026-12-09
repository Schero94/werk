import type {
  TerminalShellConfig,
  TerminalShellEnvVar,
} from '@n8n-loop/protocol/host-api/types';
import {PlusIcon, RotateCcwIcon, XIcon} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  SettingsCard,
  SettingsHeader,
  SettingsRow,
  SettingsSection,
} from '@/components/settings-group';
import {SettingsSelect} from '@/components/settings-select';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Switch} from '@/components/ui/switch';
import {terminalFont} from '@/lib/code-style';
import {local} from '@/lib/host';
import {
  isDefaultTerminalSettings,
  isTerminalCursorStyle,
  resetTerminalSettings,
  setTerminalSettings,
  type TerminalCursorStyle,
  useTerminalSettings,
} from '@/lib/terminal-settings';
import {getThemeId, getThemePreference, subscribeTheme} from '@/lib/theme';

const DEFAULT_SHELL_CONFIG: TerminalShellConfig = {
  shell: '',
  args: '',
  startupCommand: '',
  env: [],
};

const FONT_SIZE_OPTIONS = [
  {value: 'default', label: 'Theme default'},
  {value: '11', label: '11px'},
  {value: '12', label: '12px'},
  {value: '13', label: '13px'},
  {value: '14', label: '14px'},
  {value: '15', label: '15px'},
  {value: '16', label: '16px'},
  {value: '18', label: '18px'},
];

const LINE_HEIGHT_OPTIONS = [
  {value: 'default', label: 'Theme default'},
  {value: '1.2', label: 'Compact (1.2)'},
  {value: '1.35', label: 'Snug (1.35)'},
  {value: '1.5', label: 'Default (1.5)'},
  {value: '1.65', label: 'Relaxed (1.65)'},
  {value: '1.8', label: 'Airy (1.8)'},
];

const CURSOR_STYLE_OPTIONS: {value: TerminalCursorStyle; label: string}[] = [
  {value: 'block', label: 'Block'},
  {value: 'bar', label: 'Bar'},
  {value: 'underline', label: 'Underline'},
];

const SCROLLBACK_OPTIONS = [
  {value: '1000', label: '1,000 lines'},
  {value: '5000', label: '5,000 lines'},
  {value: '10000', label: '10,000 lines'},
  {value: '25000', label: '25,000 lines'},
  {value: '50000', label: '50,000 lines'},
];

const PRESET_SHELLS = [
  {value: '', label: 'System default ($SHELL)'},
  {value: '/bin/zsh', label: '/bin/zsh'},
  {value: '/bin/bash', label: '/bin/bash'},
  {value: '/opt/homebrew/bin/fish', label: '/opt/homebrew/bin/fish'},
  {value: '/opt/homebrew/bin/nu', label: '/opt/homebrew/bin/nu'},
  {value: '__custom__', label: 'Custom path…'},
];

const PRESET_SHELL_VALUES = new Set(
  PRESET_SHELLS.map(o => o.value).filter(v => v !== '__custom__'),
);

function isDefaultShellConfig(cfg: TerminalShellConfig): boolean {
  return (
    cfg.shell === '' &&
    cfg.args === '' &&
    cfg.startupCommand === '' &&
    cfg.env.length === 0
  );
}

interface EnvRow extends TerminalShellEnvVar {
  id: string;
}

let nextEnvId = 1;
const toEnvRows = (env: TerminalShellEnvVar[]): EnvRow[] =>
  env.map(item => ({id: `env-${nextEnvId++}`, ...item}));

const stripEnvIds = (rows: EnvRow[]): TerminalShellEnvVar[] =>
  rows.map(({key, value}) => ({key, value}));

function TerminalSample({
  fontFamily,
  fontSize,
  lineHeight,
  cursorStyle,
  cursorBlink,
}: {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorStyle: TerminalCursorStyle;
  cursorBlink: boolean;
}) {
  return (
    <div className="py-4">
      <div
        className="overflow-x-auto rounded-[6px] border border-hairline bg-code-bg px-4 py-3 text-body-strong"
        style={{fontFamily, fontSize: `${fontSize}px`, lineHeight}}
      >
        <div className="whitespace-nowrap">
          <span className="text-info">~/Projects/rokura</span>{' '}
          <span className="text-brand">main</span>{' '}
          <span className="text-muted-soft">❯</span>{' '}
          <span className="text-ink">pnpm test</span>
        </div>
        <div className="whitespace-nowrap text-muted-ink">
          <span className="text-diff-insert-ink">✓</span>{' '}
          apps/desktop/test/terminals.test.ts{' '}
          <span className="text-diff-insert-ink">(12 passed)</span>
        </div>
        <div className="whitespace-nowrap">
          <span className="text-info">~/Projects/rokura</span>{' '}
          <span className="text-brand">main</span>{' '}
          <span className="text-muted-soft">❯</span>{' '}
          {cursorStyle === 'block' && (
            <span
              className={`inline-block w-[0.55em] bg-body-strong align-text-bottom ${
                cursorBlink ? 'animate-pulse' : ''
              }`}
              style={{height: '1.05em'}}
            />
          )}
          {cursorStyle === 'bar' && (
            <span
              className={`inline-block w-[2px] bg-body-strong align-text-bottom ${
                cursorBlink ? 'animate-pulse' : ''
              }`}
              style={{height: '1.1em'}}
            />
          )}
          {cursorStyle === 'underline' && (
            <span
              className={`inline-block w-[0.55em] border-b-2 border-body-strong align-text-bottom ${
                cursorBlink ? 'animate-pulse' : ''
              }`}
              style={{height: '1.05em'}}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export function TerminalTab({blurb}: {blurb: string}) {
  const settings = useTerminalSettings();
  // Subscribe to theme changes so the live sample reflects the active theme's fallback tokens.
  const themeId = useSyncExternalStore(subscribeTheme, getThemeId);
  const themePref = useSyncExternalStore(subscribeTheme, getThemePreference);

  const localApi = local();
  const [shell, setShell] = useState('');
  const [customShell, setCustomShell] = useState(false);
  const [args, setArgs] = useState('');
  const [startupCommand, setStartupCommand] = useState('');
  const [envRows, setEnvRows] = useState<EnvRow[]>([]);
  const [shellLoaded, setShellLoaded] = useState(!localApi);

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingConfig = useRef<TerminalShellConfig | null>(null);

  const flushShellSave = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }

    const next = pendingConfig.current;
    pendingConfig.current = null;

    if (next && localApi) {
      void localApi.setTerminalShellConfig(next).catch(() => undefined);
    }
  }, [localApi]);

  const scheduleShellSave = useCallback(
    (next: TerminalShellConfig, immediate = false) => {
      if (!localApi) return;
      pendingConfig.current = next;

      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }

      if (immediate) {
        flushShellSave();
      } else {
        saveTimer.current = setTimeout(flushShellSave, 250);
      }
    },
    [flushShellSave, localApi],
  );

  useEffect(() => {
    if (!localApi) return;
    let active = true;

    void localApi
      .terminalShellConfig()
      .then(cfg => {
        if (!active) return;
        setShell(cfg.shell);
        setCustomShell(
          Boolean(cfg.shell) && !PRESET_SHELL_VALUES.has(cfg.shell),
        );

        setArgs(cfg.args);
        setStartupCommand(cfg.startupCommand);
        setEnvRows(toEnvRows(cfg.env));
        setShellLoaded(true);
      })
      .catch(() => {
        if (active) setShellLoaded(true);
      });

    return () => {
      active = false;
      flushShellSave();
    };
  }, [flushShellSave, localApi]);

  const currentShellConfig = useMemo<TerminalShellConfig>(
    () => ({
      shell,
      args,
      startupCommand,
      env: stripEnvIds(envRows),
    }),
    [shell, args, startupCommand, envRows],
  );

  const updateShellConfig = (
    patch: Partial<TerminalShellConfig>,
    immediate = false,
  ) => {
    const next: TerminalShellConfig = {...currentShellConfig, ...patch};
    scheduleShellSave(next, immediate);
  };

  const themeResolved = useMemo(() => {
    void themeId;
    void themePref;

    return terminalFont();
  }, [themeId, themePref]);

  const resolvedFontFamily = settings.fontFamily.trim()
    ? `${settings.fontFamily.trim()}, ${themeResolved.family}`
    : themeResolved.family;

  const resolvedFontSize = settings.fontSize ?? themeResolved.size;
  const resolvedLineHeight =
    settings.lineHeight ?? themeResolved.lineHeight / themeResolved.size;

  const hasChanges =
    !isDefaultTerminalSettings(settings) ||
    (Boolean(localApi) && !isDefaultShellConfig(currentShellConfig));

  const resetAll = () => {
    resetTerminalSettings();

    if (localApi) {
      setShell('');
      setCustomShell(false);
      setArgs('');
      setStartupCommand('');
      setEnvRows([]);
      scheduleShellSave(DEFAULT_SHELL_CONFIG, true);
    }
  };

  const selectShellValue = customShell ? '__custom__' : shell;

  const sizeValue =
    settings.fontSize === null ? 'default' : String(settings.fontSize);

  const lineHeightValue =
    settings.lineHeight === null ? 'default' : String(settings.lineHeight);

  const scrollbackValue = String(settings.scrollback);

  return (
    <>
      <SettingsHeader title="Terminal" description={blurb}>
        {hasChanges && (
          <Button
            size="sm"
            variant="ghost"
            className="h-8 gap-1.5 text-muted-ink hover:text-ink"
            onClick={resetAll}
          >
            <RotateCcwIcon size={13} />
            Reset
          </Button>
        )}
      </SettingsHeader>

      <SettingsSection
        title="Appearance"
        hint="Updates open terminal tabs live. Leave font blank to follow the active theme."
      >
        <SettingsCard>
          <SettingsRow
            title="Font family"
            description="Any font installed on this computer, including Nerd Fonts."
          >
            <Input
              aria-label="Font family"
              value={settings.fontFamily}
              onChange={e => setTerminalSettings({fontFamily: e.target.value})}
              placeholder="Theme default"
              className="w-60 font-mono text-xs"
            />
          </SettingsRow>

          <SettingsRow
            title="Font size & spacing"
            description="Text size and row height."
          >
            <div className="flex items-center gap-2">
              <SettingsSelect
                aria-label="Font size"
                label={
                  FONT_SIZE_OPTIONS.find(o => o.value === sizeValue)?.label ??
                  `${settings.fontSize}px`
                }
                value={sizeValue}
                options={FONT_SIZE_OPTIONS}
                onValueChange={value => {
                  if (value === 'default')
                    setTerminalSettings({fontSize: null});
                  else setTerminalSettings({fontSize: Number(value)});
                }}
              />
              <SettingsSelect
                aria-label="Line height"
                label={
                  LINE_HEIGHT_OPTIONS.find(o => o.value === lineHeightValue)
                    ?.label ?? String(settings.lineHeight)
                }
                value={lineHeightValue}
                options={LINE_HEIGHT_OPTIONS}
                onValueChange={value => {
                  if (value === 'default')
                    setTerminalSettings({lineHeight: null});
                  else setTerminalSettings({lineHeight: Number(value)});
                }}
              />
            </div>
          </SettingsRow>

          <SettingsRow
            title="Cursor"
            description="Style and blink in active tabs."
          >
            <div className="flex items-center gap-4">
              <SettingsSelect
                aria-label="Cursor style"
                label={
                  CURSOR_STYLE_OPTIONS.find(
                    o => o.value === settings.cursorStyle,
                  )?.label
                }
                value={settings.cursorStyle}
                options={CURSOR_STYLE_OPTIONS}
                onValueChange={value => {
                  if (isTerminalCursorStyle(value))
                    setTerminalSettings({cursorStyle: value});
                }}
              />
              <label className="flex cursor-pointer items-center gap-2 type-small text-muted-ink">
                <span>Blink</span>
                <Switch
                  aria-label="Cursor blink"
                  checked={settings.cursorBlink}
                  onCheckedChange={checked =>
                    setTerminalSettings({cursorBlink: checked})
                  }
                />
              </label>
            </div>
          </SettingsRow>

          <TerminalSample
            fontFamily={resolvedFontFamily}
            fontSize={resolvedFontSize}
            lineHeight={resolvedLineHeight}
            cursorStyle={settings.cursorStyle}
            cursorBlink={settings.cursorBlink}
          />
        </SettingsCard>
      </SettingsSection>

      {localApi && shellLoaded && (
        <SettingsSection
          title="Shell"
          hint="Used when opening new local tabs. Shells always receive TERM_PROGRAM=n8n Loop."
        >
          <SettingsCard>
            <SettingsRow
              title="Executable"
              description="Which shell to launch for new tabs."
            >
              <div className="flex flex-col items-end gap-2">
                <SettingsSelect
                  aria-label="Shell executable"
                  label={
                    PRESET_SHELLS.find(o => o.value === selectShellValue)?.label
                  }
                  value={selectShellValue}
                  options={PRESET_SHELLS}
                  onValueChange={value => {
                    if (value === '__custom__') {
                      setCustomShell(true);
                    } else {
                      setCustomShell(false);
                      setShell(value);
                      updateShellConfig({shell: value}, true);
                    }
                  }}
                />
                {customShell && (
                  <Input
                    aria-label="Custom shell path"
                    value={shell}
                    onChange={e => {
                      const next = e.target.value;
                      setShell(next);
                      updateShellConfig({shell: next});
                    }}
                    placeholder="/usr/local/bin/zsh"
                    className="w-60 font-mono text-xs"
                  />
                )}
              </div>
            </SettingsRow>

            <SettingsRow
              title="Arguments"
              description="Flags passed on launch. Defaults to -l for a login shell."
            >
              <Input
                aria-label="Shell arguments"
                value={args}
                onChange={e => {
                  const next = e.target.value;
                  setArgs(next);
                  updateShellConfig({args: next});
                }}
                placeholder="-l"
                className="w-40 font-mono text-xs"
              />
            </SettingsRow>

            <SettingsRow
              title="Startup command"
              description="Optional command run once a new shell is ready."
            >
              <Input
                aria-label="Startup command"
                value={startupCommand}
                onChange={e => {
                  const next = e.target.value;
                  setStartupCommand(next);
                  updateShellConfig({startupCommand: next});
                }}
                placeholder="source ~/.config/loop.zsh"
                className="w-60 font-mono text-xs"
              />
            </SettingsRow>

            <div className="flex flex-col gap-3 py-4">
              <div className="flex items-center justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                  <div className="type-small font-medium text-ink">
                    Environment
                  </div>
                  <div className="type-small text-muted-ink">
                    Extra variables passed into every local shell.
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 px-2.5 text-xs"
                  onClick={() => {
                    const next = [
                      ...envRows,
                      {id: `env-${nextEnvId++}`, key: '', value: ''},
                    ];

                    setEnvRows(next);
                    updateShellConfig({env: stripEnvIds(next)}, true);
                  }}
                >
                  <PlusIcon size={12} />
                  Add variable
                </Button>
              </div>

              {envRows.length > 0 && (
                <div className="flex flex-col gap-2">
                  {envRows.map(row => (
                    <div key={row.id} className="flex items-center gap-2">
                      <Input
                        aria-label="Environment variable name"
                        value={row.key}
                        onChange={e => {
                          const next = envRows.map(item =>
                            item.id === row.id
                              ? {...item, key: e.target.value}
                              : item,
                          );

                          setEnvRows(next);
                          updateShellConfig({env: stripEnvIds(next)});
                        }}
                        placeholder="KEY"
                        className="w-44 font-mono text-xs"
                      />
                      <span className="font-mono text-xs text-muted-soft">
                        =
                      </span>
                      <Input
                        aria-label="Environment variable value"
                        value={row.value}
                        onChange={e => {
                          const next = envRows.map(item =>
                            item.id === row.id
                              ? {...item, value: e.target.value}
                              : item,
                          );

                          setEnvRows(next);
                          updateShellConfig({env: stripEnvIds(next)});
                        }}
                        placeholder="value"
                        className="min-w-0 flex-1 font-mono text-xs"
                      />
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Remove environment variable"
                        className="size-8 shrink-0 text-muted-soft hover:text-ink"
                        onClick={() => {
                          const next = envRows.filter(
                            item => item.id !== row.id,
                          );

                          setEnvRows(next);
                          updateShellConfig({env: stripEnvIds(next)}, true);
                        }}
                      >
                        <XIcon size={14} />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </SettingsCard>
        </SettingsSection>
      )}

      <SettingsSection
        title="Behavior"
        hint="Keyboard and scrollback settings."
      >
        <SettingsCard>
          <SettingsRow
            title="Option key as Meta"
            description="Send Escape sequences with Option on macOS."
          >
            <Switch
              aria-label="Option key as Meta"
              checked={settings.macOptionIsMeta}
              onCheckedChange={checked =>
                setTerminalSettings({macOptionIsMeta: checked})
              }
            />
          </SettingsRow>

          <SettingsRow title="Scrollback" description="Lines kept per tab.">
            <SettingsSelect
              aria-label="Scrollback"
              label={
                SCROLLBACK_OPTIONS.find(o => o.value === scrollbackValue)
                  ?.label ?? `${settings.scrollback.toLocaleString()} lines`
              }
              value={scrollbackValue}
              options={SCROLLBACK_OPTIONS}
              onValueChange={value =>
                setTerminalSettings({scrollback: Number(value)})
              }
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
