import { h } from 'preact';
import { useState } from 'preact/hooks';
import { Icon } from '../Icon';

const HQFBP_PIPELINE_TOKENS = [
  'gzip',
  'chunk(150)',
  'crc32',
  'h',
  'rs(255, 233)',
  'rq(dlen, 140, 2)',
];

interface HqfbpPipelineEditorProps {
  draft: Record<string, any>;
  onChange: (next: Record<string, any>) => void;
  locked: boolean;
  hqfbpEspWarning: boolean;
}

export function HqfbpPipelineEditor({
  draft,
  onChange,
  locked,
  hqfbpEspWarning,
}: HqfbpPipelineEditorProps) {
  const [rawEncMode, setRawEncMode] = useState(false);
  const hqfbpEncStr = String(draft['default-bundle-encodings'] || '');

  return (
    <div class="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500">
          FEC & Content Encoding Pipeline
        </h4>
        <div class="flex gap-2">
          <button
            type="button"
            disabled={locked}
            onClick={() =>
              onChange({
                ...draft,
                'hailing-encodings': 'gzip, chunk(150), crc32, h, rs(255, 233)',
                'default-bundle-encodings': 'gzip, chunk(150), crc32, h, rs(255, 233)',
              })
            }
            class="px-2 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-600 cursor-pointer"
          >
            Direwolf RS Preset
          </button>
          <button
            type="button"
            disabled={locked}
            onClick={() =>
              onChange({
                ...draft,
                'hailing-encodings': 'h',
                'default-bundle-encodings': 'gzip, crc32, rq(dlen, 140, 2), h',
              })
            }
            class="px-2 py-1 text-[11px] font-semibold rounded border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 cursor-pointer"
          >
            ESP-NOW RaptorQ Preset
          </button>
          <button
            type="button"
            onClick={() => setRawEncMode(!rawEncMode)}
            class="px-2 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-600 cursor-pointer"
          >
            {rawEncMode ? 'Visual Badges' : 'Raw Text'}
          </button>
        </div>
      </div>

      {hqfbpEspWarning && (
        <div
          role="alert"
          class="p-2.5 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 text-xs"
        >
          <Icon name="alert-triangle" size={14} className="mr-1" /> <strong>ESP-NOW 250-byte MTU warning:</strong> Reed-Solomon{' '}
          <code>rs(255, 233)</code> exceeds 250 bytes and will be dropped by{' '}
          <code>esp-pdu-tnc</code>. Use RaptorQ (<code>gzip, crc32, rq(dlen, 140, 2), h</code>).
        </div>
      )}

      <div>
        <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
          <span>Hailing Encodings</span>
          <input
            type="text"
            disabled={locked}
            value={draft['hailing-encodings'] || ''}
            onInput={(e) =>
              onChange({ ...draft, 'hailing-encodings': (e.target as HTMLInputElement).value })
            }
            class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
          />
        </label>
      </div>

      <div>
        <div class="flex items-center justify-between mb-1">
          <label
            for="hqfbp-default-enc-input"
            class="text-xs font-semibold text-slate-600 dark:text-slate-300"
          >
            Default Bundle Encodings
          </label>
          <button
            type="button"
            disabled={locked}
            onClick={() =>
              onChange({
                ...draft,
                'default-bundle-encodings': draft['hailing-encodings'] || '',
              })
            }
            class="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
          >
            Copy from hailing pipeline
          </button>
        </div>
        {rawEncMode ? (
          <input
            id="hqfbp-default-enc-input"
            type="text"
            disabled={locked}
            value={hqfbpEncStr}
            onInput={(e) =>
              onChange({
                ...draft,
                'default-bundle-encodings': (e.target as HTMLInputElement).value,
              })
            }
            class="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
          />
        ) : (
          <div class="space-y-2">
            <div class="flex flex-wrap items-center gap-1.5 p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900">
              {hqfbpEncStr
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .map((stage, i, arr) => (
                  <span key={`${stage}-${i}`} class="inline-flex items-center gap-1">
                    <span class="px-2 py-0.5 text-xs font-mono rounded bg-emerald-100 dark:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200">
                      {stage}
                      {!locked && (
                        <button
                          type="button"
                          aria-label={`Remove ${stage}`}
                          onClick={() => {
                            const parts = hqfbpEncStr
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean);
                            parts.splice(i, 1);
                            onChange({ ...draft, 'default-bundle-encodings': parts.join(', ') });
                          }}
                          class="ml-1 text-red-600 hover:text-red-800 cursor-pointer"
                        >
                          ×
                        </button>
                      )}
                    </span>
                    {i < arr.length - 1 && <span class="text-slate-400">→</span>}
                  </span>
                ))}
            </div>
            {!locked && (
              <div class="flex flex-wrap gap-1.5">
                {HQFBP_PIPELINE_TOKENS.map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => {
                      const current = hqfbpEncStr
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean);
                      current.push(tok);
                      onChange({ ...draft, 'default-bundle-encodings': current.join(', ') });
                    }}
                    class="px-2 py-0.5 text-[11px] font-mono rounded border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    + {tok}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
