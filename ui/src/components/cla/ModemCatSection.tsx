import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';

interface ManagedProcessFieldsProps {
  binaryPath: string;
  args: string[];
  disabled: boolean;
  binaryLabel: string;
  argsLabel: string;
  binaryPlaceholder: string;
  argsPlaceholder: string;
  onUpdateBinary: (val: string) => void;
  onUpdateArgs: (args: string[]) => void;
}

function parseArgsString(raw: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3]);
  }
  return tokens;
}

function formatArgsString(args: string[]): string {
  return args
    .map((arg) => (/\s/.test(arg) && !/^["'].*["']$/.test(arg) ? `"${arg}"` : arg))
    .join(' ');
}

function ManagedProcessFields({
  binaryPath,
  args,
  disabled,
  binaryLabel,
  argsLabel,
  binaryPlaceholder,
  argsPlaceholder,
  onUpdateBinary,
  onUpdateArgs,
}: ManagedProcessFieldsProps) {
  const joinedArgs = formatArgsString(args);
  const [argsText, setArgsText] = useState(joinedArgs);

  useEffect(() => {
    setArgsText((prev) => {
      const prevTokens = formatArgsString(parseArgsString(prev));
      return prevTokens === joinedArgs ? prev : joinedArgs;
    });
  }, [joinedArgs]);

  return (
    <div class="space-y-2 pt-1">
      <input
        type="text"
        aria-label={binaryLabel}
        disabled={disabled}
        value={binaryPath}
        onInput={(e) => onUpdateBinary((e.target as HTMLInputElement).value)}
        placeholder={binaryPlaceholder}
        class="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
      />
      <input
        type="text"
        aria-label={argsLabel}
        disabled={disabled}
        value={argsText}
        onInput={(e) => {
          const raw = (e.target as HTMLInputElement).value;
          setArgsText(raw);
          onUpdateArgs(parseArgsString(raw));
        }}
        placeholder={argsPlaceholder}
        class="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
      />
      <div class="text-[11px] font-mono text-slate-500 bg-slate-50 dark:bg-slate-900 p-2 rounded">
        $ {binaryPath} {joinedArgs}
      </div>
    </div>
  );
}

interface ModemCatSectionProps {
  draft: Record<string, any>;
  onChange: (next: Record<string, any>) => void;
  modemCfg: Record<string, any>;
  catCfg: Record<string, any>;
  locked: boolean;
  canManageAdmin: boolean;
  mdnsRemoteSelected: boolean;
  catProbeMsg: string | null;
  onProbeCat: () => void;
}

export function ModemCatSection({
  draft,
  onChange,
  modemCfg,
  catCfg,
  locked,
  canManageAdmin,
  mdnsRemoteSelected,
  catProbeMsg,
  onProbeCat,
}: ModemCatSectionProps) {
  return (
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* External Modem CLI */}
      <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-bold text-slate-900 dark:text-white">
            External Modem CLI Auto-Launch
          </h3>
          <label class="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              disabled={locked || mdnsRemoteSelected}
              checked={Boolean(modemCfg.enabled) && !mdnsRemoteSelected}
              onChange={(e) =>
                onChange({
                  ...draft,
                  'modem-process': {
                    ...modemCfg,
                    enabled: (e.target as HTMLInputElement).checked,
                  },
                })
              }
            />
            <span>Enable</span>
          </label>
        </div>
        {mdnsRemoteSelected && (
          <p class="text-[11px] text-amber-700 dark:text-amber-300">
            Disabled automatically because a remote mDNS KISS host is selected.
          </p>
        )}
        <div class="flex gap-2">
          <button
            type="button"
            disabled={locked || mdnsRemoteSelected}
            onClick={() =>
              onChange({
                ...draft,
                'modem-process': {
                  enabled: true,
                  preset: 'direwolf-kiss',
                  'binary-path': '/usr/bin/direwolf',
                  args: ['-c', '/etc/dtnpm/direwolf.conf'],
                  'auto-restart': true,
                },
              })
            }
            class="px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-600 cursor-pointer"
          >
            Direwolf Preset
          </button>
          <button
            type="button"
            disabled={locked || mdnsRemoteSelected}
            onClick={() =>
              onChange({
                ...draft,
                'modem-process': {
                  enabled: true,
                  preset: 'mercury-cli',
                  'binary-path': '/usr/local/bin/mercury',
                  args: ['-C', '/etc/dtnpm/mercury.ini'],
                  'auto-restart': true,
                },
              })
            }
            class="px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-600 cursor-pointer"
          >
            Mercury CLI Preset
          </button>
        </div>
        {modemCfg.enabled && !mdnsRemoteSelected && (
          <ManagedProcessFields
            binaryPath={modemCfg['binary-path'] || ''}
            args={modemCfg.args || []}
            disabled={locked}
            binaryLabel="External modem binary path"
            argsLabel="External modem arguments"
            binaryPlaceholder="/usr/bin/direwolf"
            argsPlaceholder="-c /etc/dtnpm/direwolf.conf"
            onUpdateBinary={(val) =>
              onChange({
                ...draft,
                'modem-process': { ...modemCfg, 'binary-path': val },
              })
            }
            onUpdateArgs={(args) =>
              onChange({
                ...draft,
                'modem-process': { ...modemCfg, args },
              })
            }
          />
        )}
      </div>

      {/* CAT Control rigctld & TOT */}
      <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-bold text-slate-900 dark:text-white">
            CAT Control (Hamlib rigctld) & TX TOT
          </h3>
          <label class="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              disabled={locked}
              checked={Boolean(catCfg.enabled)}
              onChange={(e) =>
                onChange({
                  ...draft,
                  'cat-control': {
                    ...catCfg,
                    enabled: (e.target as HTMLInputElement).checked,
                  },
                })
              }
            />
            <span>Enable</span>
          </label>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              for="cat-rigctld-addr"
              class="block text-[11px] font-semibold text-slate-500 mb-1"
            >
              rigctld Address
            </label>
            <div class="flex gap-1.5">
              <input
                id="cat-rigctld-addr"
                type="text"
                disabled={locked}
                value={catCfg['rigctld-addr'] || '127.0.0.1:4532'}
                onInput={(e) =>
                  onChange({
                    ...draft,
                    'cat-control': {
                      ...catCfg,
                      'rigctld-addr': (e.target as HTMLInputElement).value,
                    },
                  })
                }
                class="flex-1 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
              />
              <button
                type="button"
                disabled={!canManageAdmin}
                onClick={onProbeCat}
                class="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 cursor-pointer disabled:opacity-50"
              >
                Test CAT
              </button>
            </div>
          </div>
          <div>
            <label class="block text-[11px] font-semibold text-slate-500 mb-1">
              <span>TX TOT Alert Threshold (s)</span>
              <input
                type="number"
                min={5}
                disabled={locked}
                value={catCfg['tx-tot-warning-sec'] ?? 60}
                onInput={(e) => {
                  const raw = (e.target as HTMLInputElement).value.trim();
                  if (!raw) return;
                  const n = Number(raw);
                  if (Number.isFinite(n)) {
                    onChange({
                      ...draft,
                      'cat-control': {
                        ...catCfg,
                        'tx-tot-warning-sec': n,
                      },
                    });
                  }
                }}
                class="mt-1 w-full px-2.5 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
              />
            </label>
          </div>
        </div>
        {catCfg.enabled && (
          <div class="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <label class="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={Boolean(catCfg.process?.enabled)}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    onChange({
                      ...draft,
                      'cat-control': {
                        ...catCfg,
                        process: {
                          'binary-path': '/usr/bin/rigctld',
                          args: ['-m', '1', '-t', '4532'],
                          'auto-restart': true,
                          ...(catCfg.process || {}),
                          enabled: checked,
                        },
                      },
                    });
                  }}
                />
                <span>Auto-launch rigctld if unavailable</span>
              </label>
              <button
                type="button"
                disabled={locked}
                onClick={() =>
                  onChange({
                    ...draft,
                    'cat-control': {
                      ...catCfg,
                      enabled: true,
                      process: {
                        enabled: true,
                        preset: 'custom',
                        'binary-path': '/usr/bin/rigctld',
                        args: ['-m', '1', '-t', '4532'],
                        'auto-restart': true,
                      },
                    },
                  })
                }
                class="px-2 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-600 cursor-pointer"
              >
                rigctld Preset
              </button>
            </div>
            {catCfg.process?.enabled && (
              <ManagedProcessFields
                binaryPath={catCfg.process?.['binary-path'] || ''}
                args={catCfg.process?.args || []}
                disabled={locked}
                binaryLabel="rigctld binary path"
                argsLabel="rigctld arguments"
                binaryPlaceholder="/usr/bin/rigctld"
                argsPlaceholder="-m 1 -t 4532"
                onUpdateBinary={(val) =>
                  onChange({
                    ...draft,
                    'cat-control': {
                      ...catCfg,
                      process: {
                        ...(catCfg.process || { enabled: true, 'auto-restart': true }),
                        'binary-path': val,
                      },
                    },
                  })
                }
                onUpdateArgs={(args) =>
                  onChange({
                    ...draft,
                    'cat-control': {
                      ...catCfg,
                      process: {
                        ...(catCfg.process || { enabled: true, 'auto-restart': true }),
                        args,
                      },
                    },
                  })
                }
              />
            )}
          </div>
        )}
        {catProbeMsg && (
          <p class="text-xs font-mono text-emerald-700 dark:text-emerald-300">{catProbeMsg}</p>
        )}
      </div>
    </div>
  );
}
