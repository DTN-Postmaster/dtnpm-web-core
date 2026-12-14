import { h } from 'preact';
import { useState } from 'preact/hooks';

export interface ScheduleValue {
  type: 'recurring' | 'one-shot';
  cron?: string;
  duration?: string;
  start?: string | null;
  end?: string | null;
}

interface ScheduleConfigEditorProps {
  value: ScheduleValue | null;
  onChange: (next: ScheduleValue | null) => void;
  nextWindowsUtc?: string[];
  disabled?: boolean;
  compact?: boolean;
}

const CRON_PRESETS: Array<{ label: string; cron: string; duration: string }> = [
  { label: 'Every 5 min (1 min)', cron: '*/5 * * * *', duration: '1min' },
  { label: 'Every 15 min (3 min)', cron: '*/15 * * * *', duration: '3min' },
  { label: 'Hourly at :00 (5 min)', cron: '0 * * * *', duration: '5min' },
  { label: 'Hourly at :43 (1 min, TCPCL)', cron: '43 * * * *', duration: '1min' },
];

export function ScheduleConfigEditor({
  value,
  onChange,
  nextWindowsUtc = [],
  disabled = false,
  compact = false,
}: ScheduleConfigEditorProps) {
  const mode: 'manual' | 'recurring' | 'one-shot' = !value
    ? 'manual'
    : value.type === 'one-shot'
    ? 'one-shot'
    : 'recurring';

  const [presetOpen, setPresetOpen] = useState(false);

  const handleModeChange = (nextMode: 'manual' | 'recurring' | 'one-shot') => {
    if (disabled) return;
    if (nextMode === 'manual') {
      onChange(null);
    } else if (nextMode === 'recurring') {
      onChange({
        type: 'recurring',
        cron: value?.cron || '*/15 * * * *',
        duration: value?.duration || '60s',
      });
    } else {
      const nowIso = new Date().toISOString().slice(0, 19) + 'Z';
      const endIso = new Date(Date.now() + 10 * 60_000).toISOString().slice(0, 19) + 'Z';
      onChange({
        type: 'one-shot',
        start: value?.start || nowIso,
        end: value?.end || endIso,
      });
    }
  };

  return (
    <div class="space-y-3">
      <div class="flex flex-wrap gap-2" role="radiogroup" aria-label="Schedule mode">
        {(
          [
            { id: 'manual', label: 'Manual / Opportunistic' },
            { id: 'recurring', label: 'Recurring (Cron + Duration)' },
            { id: 'one-shot', label: 'One-Shot (UTC Window)' },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={mode === opt.id}
            disabled={disabled}
            onClick={() => handleModeChange(opt.id)}
            class={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${
              mode === opt.id
                ? 'bg-emerald-600 text-white border-emerald-700'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {mode === 'manual' && (
        <p class="text-xs text-slate-500 dark:text-slate-400">
          No automatic dial schedule. The CLA remains ready for passive RX or manual{' '}
          <span class="font-semibold">Open Contact Now</span> triggers.
        </p>
      )}

      {mode === 'recurring' && value && (
        <div
          class={`space-y-2.5 p-3 rounded-lg bg-slate-50 dark:bg-slate-900/50 ${
            compact ? '' : 'border border-slate-200 dark:border-slate-700'
          }`}
        >
          <div class={`grid grid-cols-1 ${compact ? '' : 'sm:grid-cols-2'} gap-3`}>
            <div>
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                <span>Cron Expression (UTC, 5 fields)</span>
                <input
                  type="text"
                  disabled={disabled}
                  value={value.cron || ''}
                  onInput={(e) =>
                    onChange({
                      ...value,
                      type: 'recurring',
                      cron: (e.target as HTMLInputElement).value,
                    })
                  }
                  placeholder="*/15 * * * *"
                  class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </label>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                <span>Window Duration</span>
                <input
                  type="text"
                  disabled={disabled}
                  value={value.duration || ''}
                  onInput={(e) =>
                    onChange({
                      ...value,
                      type: 'recurring',
                      duration: (e.target as HTMLInputElement).value,
                    })
                  }
                  placeholder="60s"
                  class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </label>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPresetOpen(!presetOpen)}
              class="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {presetOpen ? '▾ Hide Cron Presets' : '▸ Visual Cron Presets'}
            </button>
            {presetOpen &&
              CRON_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    onChange({ type: 'recurring', cron: p.cron, duration: p.duration })
                  }
                  class="px-2 py-0.5 text-[11px] rounded border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
          </div>

          {nextWindowsUtc.length > 0 && (
            <div class="pt-1 text-[11px] text-slate-600 dark:text-slate-300">
              <span class="font-semibold">Next 3 UTC Windows:</span>{' '}
              <span class="font-mono">{nextWindowsUtc.slice(0, 3).join(' · ')}</span>
            </div>
          )}
        </div>
      )}

      {mode === 'one-shot' && value && (
        <div
          class={`grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-900/50 ${
            compact ? '' : 'border border-slate-200 dark:border-slate-700'
          }`}
        >
          <div>
            <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              <span>Start (RFC 3339 UTC)</span>
              <input
                type="text"
                disabled={disabled}
                value={value.start || ''}
                onInput={(e) => {
                  const v = (e.target as HTMLInputElement).value.trim();
                  onChange({ ...value, type: 'one-shot', start: v || null });
                }}
                placeholder="2026-12-03T12:00:00Z"
                class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </label>
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              <span>End (RFC 3339 UTC)</span>
              <input
                type="text"
                disabled={disabled}
                value={value.end || ''}
                onInput={(e) => {
                  const v = (e.target as HTMLInputElement).value.trim();
                  onChange({ ...value, type: 'one-shot', end: v || null });
                }}
                placeholder="2026-12-03T12:15:00Z"
                class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
