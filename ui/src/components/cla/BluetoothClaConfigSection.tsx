import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../Icon';
import { NumericField } from './NumericField';
import { setCanonicalField } from './claHelpers';

interface BluetoothClaConfigSectionProps {
  draft: Record<string, any>;
  onChange: (next: Record<string, any>) => void;
  locked: boolean;
  onValidityChange?: (valid: boolean) => void;
}

const DEFAULT_SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb';
const DEFAULT_SERVICE_NAME = 'DtnPostmaster';

interface OptionalDefaultTextFieldProps {
  id: string;
  label: string;
  value: unknown;
  defaultDisplay: string;
  placeholder: string;
  disabled: boolean;
  labelClass?: string;
  inputClass?: string;
  onCommit: (next: string | undefined) => void;
}

function OptionalDefaultTextField({
  id,
  label,
  value,
  defaultDisplay,
  placeholder,
  disabled,
  labelClass = 'block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1',
  inputClass = 'w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60',
  onCommit,
}: OptionalDefaultTextFieldProps) {
  const externalValue = typeof value === 'string' ? value : undefined;
  const [text, setText] = useState<string>(() => externalValue ?? defaultDisplay);
  const lastCommittedRef = useRef<string | undefined>(externalValue);

  useEffect(() => {
    if (externalValue !== lastCommittedRef.current) {
      lastCommittedRef.current = externalValue;
      setText(externalValue ?? defaultDisplay);
    }
  }, [externalValue, defaultDisplay]);

  return (
    <div>
      <label for={id} class={labelClass}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        disabled={disabled}
        value={text}
        placeholder={placeholder}
        onInput={(e) => {
          const raw = (e.target as HTMLInputElement).value;
          setText(raw);
          const trimmed = raw.trim();
          const committed = trimmed || undefined;
          lastCommittedRef.current = committed;
          onCommit(committed);
        }}
        onBlur={() => {
          setText((prev) => prev.trim());
        }}
        class={inputClass}
      />
    </div>
  );
}

export function BluetoothClaConfigSection({
  draft,
  onChange,
  locked,
  onValidityChange,
}: BluetoothClaConfigSectionProps) {
  const listenEnabled = draft.listen !== false;
  const requireAuth = draft['require-authentication'] !== false;
  const cscl = draft.cscl && typeof draft.cscl === 'object' ? draft.cscl : {};
  const invalidFieldsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      onValidityChange?.(true);
    };
  }, []);

  const reportFieldValidity = (field: string, valid: boolean) => {
    if (valid) {
      invalidFieldsRef.current.delete(field);
    } else {
      invalidFieldsRef.current.add(field);
    }
    onValidityChange?.(invalidFieldsRef.current.size === 0);
  };

  const updateCsclField = (key: string, value: unknown) => {
    onChange({
      ...draft,
      cscl: setCanonicalField(cscl, key, value),
    });
  };

  const checkboxLabelClass = locked ? 'cursor-not-allowed opacity-70' : 'cursor-pointer';

  return (
    <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Icon name="bluetooth" size={16} className="text-indigo-600 dark:text-indigo-400" />
          <h3 class="text-sm font-bold text-slate-900 dark:text-white">
            Bluetooth RFCOMM / SPP (CSCL-02) Configuration
          </h3>
        </div>
        <span class="px-2.5 py-0.5 text-[11px] font-bold rounded-full bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700">
          BlueZ RFCOMM · CSCL-02
        </span>
      </div>

      {/* Security & Listener Toggles */}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label
          class={`flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 ${checkboxLabelClass}`}
        >
          <input
            type="checkbox"
            disabled={locked}
            checked={listenEnabled}
            onChange={(e) =>
              onChange({ ...draft, listen: (e.target as HTMLInputElement).checked })
            }
            class="mt-0.5"
          />
          <span class="text-xs text-slate-700 dark:text-slate-300">
            <span class="font-semibold block">Listen for Inbound RFCOMM Connections</span>
            <span class="text-[11px] text-slate-500 dark:text-slate-400">
              Advertises the SPP profile over SDP so paired handsets can initiate sessions.
            </span>
          </span>
        </label>

        <label
          class={`flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 ${checkboxLabelClass}`}
        >
          <input
            type="checkbox"
            disabled={locked}
            checked={requireAuth}
            onChange={(e) =>
              onChange({
                ...draft,
                'require-authentication': (e.target as HTMLInputElement).checked,
              })
            }
            class="mt-0.5"
          />
          <span class="text-xs text-slate-700 dark:text-slate-300">
            <span class="font-semibold block">Require Link-Layer Authentication (Pairing)</span>
            <span class="text-[11px] text-slate-500 dark:text-slate-400">
              Enforces BlueZ bonding/pairing before accepting RFCOMM sessions.
            </span>
          </span>
        </label>
      </div>

      {!requireAuth && (
        <div
          role="alert"
          class="p-3 rounded-xl border border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/60 text-amber-950 dark:text-amber-100 text-xs flex items-start gap-2"
        >
          <Icon name="alert-triangle" size={16} className="text-amber-600 dark:text-amber-400 mt-0.5" />
          <div>
            <strong>Security warning:</strong> Bluetooth link-layer authentication is disabled. Any
            unpaired Bluetooth device within radio range may connect and inject bundles. Keep
            enabled unless explicitly testing unauthenticated links.
          </div>
        </div>
      )}

      {/* Adapter & SDP Profile */}
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label
            for="bt-adapter"
            class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
          >
            BlueZ Adapter (optional)
          </label>
          <input
            id="bt-adapter"
            type="text"
            disabled={locked}
            value={draft.adapter || ''}
            placeholder="hci0 (default adapter)"
            onInput={(e) => {
              const val = (e.target as HTMLInputElement).value.trim();
              onChange(setCanonicalField(draft, 'adapter', val || undefined));
            }}
            class="w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
          />
        </div>

        <OptionalDefaultTextField
          id="bt-service-name"
          label="SDP Service Name"
          value={draft['service-name']}
          defaultDisplay={DEFAULT_SERVICE_NAME}
          placeholder={DEFAULT_SERVICE_NAME}
          disabled={locked}
          onCommit={(val) => onChange(setCanonicalField(draft, 'service-name', val))}
        />

        <div>
          <label
            for="bt-spp-uuid"
            class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
          >
            SPP Profile UUID
          </label>
          <input
            id="bt-spp-uuid"
            type="text"
            disabled={locked}
            value={draft['spp-uuid'] ?? DEFAULT_SPP_UUID}
            placeholder={DEFAULT_SPP_UUID}
            onInput={(e) =>
              onChange({ ...draft, 'spp-uuid': (e.target as HTMLInputElement).value.trim() })
            }
            class="w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
          />
        </div>
      </div>

      {/* Session Timeouts & Concurrency */}
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label
            for="bt-connect-timeout"
            class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
          >
            Connect Timeout
          </label>
          <input
            id="bt-connect-timeout"
            type="text"
            disabled={locked}
            value={draft['connect-timeout'] ?? '30s'}
            placeholder="30s"
            onInput={(e) =>
              onChange({ ...draft, 'connect-timeout': (e.target as HTMLInputElement).value.trim() })
            }
            class="w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
          />
        </div>

        <OptionalDefaultTextField
          id="bt-session-idle-close"
          label="Session Idle Close (optional)"
          value={draft['session-idle-close']}
          defaultDisplay="25s"
          placeholder="25s (uses default if omitted)"
          disabled={locked}
          onCommit={(val) => onChange(setCanonicalField(draft, 'session-idle-close', val))}
        />

        <NumericField
          id="bt-max-sessions"
          label="Max Concurrent Sessions"
          value={draft['max-sessions']}
          defaultValue={16}
          min={1}
          max={65535}
          disabled={locked}
          onChangeValue={(n) => onChange({ ...draft, 'max-sessions': n })}
          onValidityChange={(valid) => reportFieldValidity('max-sessions', valid)}
        />
      </div>

      {/* Grouped CSCL-02 Framing & ARQ Parameters */}
      <div class="pt-4 border-t border-slate-200 dark:border-slate-700 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 class="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              CSCL-02 Framing &amp; Link-Control Parameters
            </h4>
            <p class="text-[11px] text-slate-500 dark:text-slate-400">
              COBS-framed stream settings (draft-f4jxq-dtn-cscl-02) negotiated via FRAME_HELLO.
            </p>
          </div>
          <label
            class={`flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 ${checkboxLabelClass}`}
          >
            <input
              type="checkbox"
              disabled={locked}
              checked={cscl['ack-enabled'] !== false}
              onChange={(e) =>
                updateCsclField('ack-enabled', (e.target as HTMLInputElement).checked)
              }
            />
            <span>Bundle ACK Enabled</span>
          </label>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <NumericField
            id="bt-cscl-local-mru"
            label="CSCL Local MRU (bytes)"
            value={cscl['local-mru']}
            defaultValue={16384}
            min={256}
            max={65535}
            disabled={locked}
            labelClass="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1"
            inputClass="w-full px-2.5 py-1.5 text-xs font-mono font-normal rounded-lg border bg-white dark:bg-slate-900 disabled:opacity-60"
            onChangeValue={(n) => updateCsclField('local-mru', n)}
            onValidityChange={(valid) => reportFieldValidity('cscl.local-mru', valid)}
          />

          <div>
            <label
              for="bt-cscl-ack-rto"
              class="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1"
            >
              ACK Retransmit Timeout
            </label>
            <input
              id="bt-cscl-ack-rto"
              type="text"
              disabled={locked}
              value={cscl['ack-rto'] ?? '15s'}
              placeholder="15s"
              onInput={(e) =>
                updateCsclField('ack-rto', (e.target as HTMLInputElement).value.trim())
              }
              class="w-full px-2.5 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
            />
          </div>

          <NumericField
            id="bt-cscl-ack-max-retries"
            label="ACK Max Retries"
            value={cscl['ack-max-retries']}
            defaultValue={3}
            min={0}
            max={255}
            disabled={locked}
            labelClass="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1"
            inputClass="w-full px-2.5 py-1.5 text-xs font-mono font-normal rounded-lg border bg-white dark:bg-slate-900 disabled:opacity-60"
            onChangeValue={(n) => updateCsclField('ack-max-retries', n)}
            onValidityChange={(valid) => reportFieldValidity('cscl.ack-max-retries', valid)}
          />

          <OptionalDefaultTextField
            id="bt-cscl-keepalive-idle"
            label="Keepalive Idle"
            value={cscl['keepalive-idle']}
            defaultDisplay="15s"
            placeholder="15s (uses default if omitted)"
            disabled={locked}
            labelClass="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1"
            inputClass="w-full px-2.5 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
            onCommit={(val) => updateCsclField('keepalive-idle', val)}
          />

          <NumericField
            id="bt-cscl-keepalive-max-retries"
            label="Keepalive Max Retries"
            value={cscl['keepalive-max-retries']}
            defaultValue={3}
            min={0}
            max={255}
            disabled={locked}
            labelClass="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1"
            inputClass="w-full px-2.5 py-1.5 text-xs font-mono font-normal rounded-lg border bg-white dark:bg-slate-900 disabled:opacity-60"
            onChangeValue={(n) => updateCsclField('keepalive-max-retries', n)}
            onValidityChange={(valid) => reportFieldValidity('cscl.keepalive-max-retries', valid)}
          />
        </div>
      </div>

      <p class="text-[11px] text-slate-500 dark:text-slate-400">
        Configure static paired Bluetooth peer MAC addresses under the{' '}
        <strong>Peers &amp; Schedule</strong> tab.
      </p>
    </div>
  );
}
