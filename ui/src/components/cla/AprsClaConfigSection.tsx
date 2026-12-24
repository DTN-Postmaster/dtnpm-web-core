import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../Icon';
import { NumericField } from './NumericField';
import { formatCsvList, getAliasField, parseCsvList, setCanonicalField } from './claHelpers';

interface AprsClaConfigSectionProps {
  draft: Record<string, any>;
  onChange: (next: Record<string, any>) => void;
  locked: boolean;
  canManageAdmin: boolean;
  inheritedCallsign: string | null;
  tcpProbeMsg: string | null;
  onProbeTcp: (addr: string) => void;
  onValidityChange?: (valid: boolean) => void;
}

interface CsvInputProps {
  id: string;
  label: string;
  hint?: string;
  items: unknown;
  placeholder: string;
  disabled: boolean;
  uppercase?: boolean;
  transform?: (entry: string) => string;
  onChangeItems: (next: string[]) => void;
}

function CsvListField({
  id,
  label,
  hint,
  items,
  placeholder,
  disabled,
  uppercase = false,
  transform,
  onChangeItems,
}: CsvInputProps) {
  const canonical = formatCsvList(items);
  const [text, setText] = useState(canonical);

  useEffect(() => {
    setText((prev) => {
      const prevCanonical = parseCsvList(prev, transform).join(', ');
      return prevCanonical === canonical ? prev : canonical;
    });
  }, [canonical]);

  return (
    <div>
      <label for={id} class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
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
          onChangeItems(parseCsvList(raw, transform));
        }}
        class={`w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60 ${
          uppercase ? 'uppercase' : ''
        }`}
      />
      {hint && <p class="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

function normalizeExplicitDestination(entry: string): string {
  const trimmed = entry.trim();
  if (/^(dtn|ipn):/i.test(trimmed)) {
    const colonIdx = trimmed.indexOf(':');
    return trimmed.slice(0, colonIdx).toLowerCase() + trimmed.slice(colonIdx);
  }
  return trimmed.toUpperCase();
}

function getTcpProbeColorClass(msg: string): string {
  if (msg.startsWith('Reachable')) {
    return 'text-emerald-700 dark:text-emerald-300';
  }
  if (msg.startsWith('Probing')) {
    return 'text-slate-600 dark:text-slate-400';
  }
  if (msg.startsWith('Unreachable')) {
    return 'text-amber-700 dark:text-amber-300';
  }
  return 'text-red-700 dark:text-red-400';
}

export function AprsClaConfigSection({
  draft,
  onChange,
  locked,
  canManageAdmin,
  inheritedCallsign,
  tcpProbeMsg,
  onProbeTcp,
  onValidityChange,
}: AprsClaConfigSectionProps) {
  const kissAddr = getAliasField<string>(draft, 'kiss-addr', 'kiss_addr') ?? '127.0.0.1:8001';
  const gatewayPeerEid =
    getAliasField<string>(
      draft,
      'gateway-peer-eid',
      'gateway_peer_eid',
      'gateway-eid',
      'gateway_eid',
    ) ?? 'dtn://aprs-gw/';
  const localTargetEid = getAliasField<string>(draft, 'local-target-eid', 'local_target_eid') || '';
  const senmlTargetEid = getAliasField<string>(draft, 'senml-target-eid', 'senml_target_eid') || '';
  const ingressPolicyPath =
    getAliasField<string>(draft, 'ingress-policy-path', 'ingress_policy_path') || '';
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

  const compactLabelClass =
    'block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1';
  const compactInputClass =
    'w-full px-2.5 py-1.5 text-xs font-mono font-normal rounded-lg border bg-white dark:bg-slate-900 disabled:opacity-60';

  return (
    <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Icon name="radio" size={16} className="text-sky-600 dark:text-sky-400" />
          <h3 class="text-sm font-bold text-slate-900 dark:text-white">
            Direwolf APRS KISS Gateway Configuration
          </h3>
        </div>
        {tcpProbeMsg && (
          <span class={`text-xs font-mono ${getTcpProbeColorClass(tcpProbeMsg)}`}>
            {tcpProbeMsg}
          </span>
        )}
      </div>

      {/* Direwolf KISS TCP */}
      <div class="space-y-3">
        <h4 class="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
          Direwolf KISS TCP Transport
        </h4>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div class="sm:col-span-2">
            <label
              for="aprs-kiss-addr"
              class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              KISS TCP Address (host:port)
            </label>
            <div class="flex gap-1.5">
              <input
                id="aprs-kiss-addr"
                type="text"
                disabled={locked}
                value={kissAddr}
                placeholder="127.0.0.1:8001"
                onInput={(e) =>
                  onChange(
                    setCanonicalField(
                      draft,
                      'kiss-addr',
                      (e.target as HTMLInputElement).value.trim(),
                      'kiss_addr',
                    ),
                  )
                }
                class="flex-1 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
              />
              <button
                type="button"
                disabled={!canManageAdmin}
                onClick={() => onProbeTcp(kissAddr || '127.0.0.1:8001')}
                class="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
              >
                Ping
              </button>
            </div>
          </div>

          <NumericField
            id="aprs-kiss-port"
            label="KISS Port (0-15)"
            value={getAliasField<number>(draft, 'kiss-port', 'kiss_port')}
            defaultValue={0}
            min={0}
            max={15}
            disabled={locked}
            onChangeValue={(n) =>
              onChange(setCanonicalField(draft, 'kiss-port', n, 'kiss_port'))
            }
            onValidityChange={(valid) => reportFieldValidity('kiss-port', valid)}
          />
        </div>
      </div>

      {/* RF Identity */}
      <div class="pt-4 border-t border-slate-200 dark:border-slate-700 space-y-3">
        <h4 class="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
          RF Identity &amp; AX.25 Path
        </h4>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label
              for="aprs-callsign"
              class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              Station Callsign (AX.25 TX)
            </label>
            <input
              id="aprs-callsign"
              type="text"
              disabled={locked}
              value={draft.callsign || ''}
              placeholder={inheritedCallsign || 'N0CALL-10'}
              onInput={(e) =>
                onChange({
                  ...draft,
                  callsign: (e.target as HTMLInputElement).value.trim().toUpperCase(),
                })
              }
              class="w-full px-3 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
            />
          </div>

          <div>
            <label
              for="aprs-tocall"
              class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              Destination Tocall
            </label>
            <input
              id="aprs-tocall"
              type="text"
              disabled={locked}
              value={draft.tocall ?? 'APZDTN'}
              placeholder="APZDTN"
              onInput={(e) =>
                onChange({
                  ...draft,
                  tocall: (e.target as HTMLInputElement).value.trim().toUpperCase(),
                })
              }
              class="w-full px-3 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
            />
          </div>

          <CsvListField
            id="aprs-tx-path"
            label="TX Digipeater Path"
            hint="Comma-separated AX.25 hops (max 8)."
            items={getAliasField(draft, 'tx-path', 'tx_path')}
            placeholder="WIDE1-1, WIDE2-1"
            disabled={locked}
            uppercase
            transform={(s) => s.toUpperCase()}
            onChangeItems={(next) =>
              onChange(setCanonicalField(draft, 'tx-path', next, 'tx_path'))
            }
          />
        </div>
      </div>

      {/* Phase 1 Chat & Virtual Gateway */}
      <div class="pt-4 border-t border-slate-200 dark:border-slate-700 space-y-3">
        <h4 class="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
          Phase 1: Chat Inbox &amp; Virtual Gateway Routing
        </h4>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <CsvListField
            id="aprs-local-callsigns"
            label="Local Callsigns (Inbox)"
            hint="APRS addressees delivered locally to Local Target EID."
            items={getAliasField(draft, 'local-callsigns', 'local_callsigns')}
            placeholder="N0CALL, N0CALL-10"
            disabled={locked}
            uppercase
            transform={(s) => s.toUpperCase()}
            onChangeItems={(next) =>
              onChange(setCanonicalField(draft, 'local-callsigns', next, 'local_callsigns'))
            }
          />

          <div>
            <label
              for="aprs-local-target-eid"
              class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              Local Target EID
            </label>
            <input
              id="aprs-local-target-eid"
              type="text"
              disabled={locked}
              value={localTargetEid}
              placeholder="dtn://n0call/chat"
              onInput={(e) => {
                const val = (e.target as HTMLInputElement).value.trim();
                onChange(
                  setCanonicalField(draft, 'local-target-eid', val || undefined, 'local_target_eid'),
                );
              }}
              class="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
            />
            <p class="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              BPv7 endpoint receiving APRS messages addressed to Local Callsigns.
            </p>
          </div>

          <div>
            <label
              for="aprs-gateway-peer-eid"
              class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              Virtual Gateway Peer EID
            </label>
            <input
              id="aprs-gateway-peer-eid"
              type="text"
              disabled={locked}
              value={gatewayPeerEid}
              placeholder="dtn://aprs-gw/"
              onInput={(e) =>
                onChange(
                  setCanonicalField(
                    draft,
                    'gateway-peer-eid',
                    (e.target as HTMLInputElement).value.trim(),
                    'gateway_peer_eid',
                    'gateway-eid',
                    'gateway_eid',
                  ),
                )
              }
              class="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
            />
            <p class="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Logical Hardy BPA peer NodeId representing the RF APRS gateway.
            </p>
          </div>

          <CsvListField
            id="aprs-explicit-destinations"
            label="Explicit Outbound Destinations"
            hint="Callsigns or EID patterns routed to RF (e.g. F4ABC-7, dtn://k2stat/**)."
            items={getAliasField(draft, 'explicit-destinations', 'explicit_destinations', 'routes')}
            placeholder="F4ABC-7, dtn://k2stat/**"
            disabled={locked}
            transform={normalizeExplicitDestination}
            onChangeItems={(next) =>
              onChange(
                setCanonicalField(
                  draft,
                  'explicit-destinations',
                  next,
                  'explicit_destinations',
                  'routes',
                ),
              )
            }
          />
        </div>
      </div>

      {/* Phase 2 SenML & Pre-Bundle Rego Policy */}
      <div class="pt-4 border-t border-slate-200 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label
            for="aprs-senml-target-eid"
            class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
          >
            Phase 2: SenML Target EID (optional)
          </label>
          <input
            id="aprs-senml-target-eid"
            type="text"
            disabled={locked}
            value={senmlTargetEid}
            placeholder="dtn://n0call/senml (disabled when empty)"
            onInput={(e) => {
              const val = (e.target as HTMLInputElement).value.trim();
              onChange(
                setCanonicalField(draft, 'senml-target-eid', val || undefined, 'senml_target_eid'),
              );
            }}
            class="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
          />
          <p class="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Opt-in BPv7 target for APRS weather and telemetry to RFC 8428 SenML JSON ingestion.
          </p>
        </div>

        <div>
          <label
            for="aprs-ingress-policy-path"
            class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
          >
            Pre-Bundle Rego Ingress Policy Path (optional)
          </label>
          <input
            id="aprs-ingress-policy-path"
            type="text"
            disabled={locked}
            value={ingressPolicyPath}
            placeholder="/etc/dtnpm/aprs_ingress.rego (embedded default)"
            onInput={(e) => {
              const val = (e.target as HTMLInputElement).value.trim();
              onChange(
                setCanonicalField(
                  draft,
                  'ingress-policy-path',
                  val || undefined,
                  'ingress_policy_path',
                ),
              );
            }}
            class="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
          />
          <p class="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Overrides embedded fail-closed <code>package dtn.aprs.ingress</code> policy. Must not
            contain <code>..</code> traversal.
          </p>
        </div>
      </div>

      {/* Anti-Amplification Ceilings & RF Pacing */}
      <details open class="pt-4 border-t border-slate-200 dark:border-slate-700">
        <summary class="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 cursor-pointer select-none">
          Anti-Amplification Ceilings &amp; RF Pacing (Advanced)
        </summary>
        <p class="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
          Hard ceilings enforced by Rust regardless of Rego policy decisions, plus 1200-baud AFSK
          RF rate limiting and inbound deduplication TTL.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
          <NumericField
            id="aprs-max-spray-quota"
            label="Max Spray Quota (1-16)"
            value={getAliasField<number>(draft, 'max-spray-quota', 'max_spray_quota')}
            defaultValue={4}
            min={1}
            max={16}
            disabled={locked}
            labelClass={compactLabelClass}
            inputClass={compactInputClass}
            onChangeValue={(n) =>
              onChange(setCanonicalField(draft, 'max-spray-quota', n, 'max_spray_quota'))
            }
            onValidityChange={(valid) => reportFieldValidity('max-spray-quota', valid)}
          />

          <NumericField
            id="aprs-max-lifetime-secs"
            label="Max Bundle Lifetime (s)"
            value={getAliasField<number>(draft, 'max-lifetime-secs', 'max_lifetime_secs')}
            defaultValue={3600}
            min={1}
            max={2592000}
            disabled={locked}
            labelClass={compactLabelClass}
            inputClass={compactInputClass}
            onChangeValue={(n) =>
              onChange(setCanonicalField(draft, 'max-lifetime-secs', n, 'max_lifetime_secs'))
            }
            onValidityChange={(valid) => reportFieldValidity('max-lifetime-secs', valid)}
          />

          <NumericField
            id="aprs-max-hop-limit"
            label="Max Hop Limit (1-32)"
            value={getAliasField<number>(draft, 'max-hop-limit', 'max_hop_limit')}
            defaultValue={8}
            min={1}
            max={32}
            disabled={locked}
            labelClass={compactLabelClass}
            inputClass={compactInputClass}
            onChangeValue={(n) =>
              onChange(setCanonicalField(draft, 'max-hop-limit', n, 'max_hop_limit'))
            }
            onValidityChange={(valid) => reportFieldValidity('max-hop-limit', valid)}
          />

          <NumericField
            id="aprs-rf-rate-limit-per-min"
            label="RF Rate Limit (frames/min)"
            value={getAliasField<number>(draft, 'rf-rate-limit-per-min', 'rf_rate_limit_per_min')}
            defaultValue={30}
            min={1}
            max={4294967295}
            disabled={locked}
            labelClass={compactLabelClass}
            inputClass={compactInputClass}
            onChangeValue={(n) =>
              onChange(
                setCanonicalField(draft, 'rf-rate-limit-per-min', n, 'rf_rate_limit_per_min'),
              )
            }
            onValidityChange={(valid) => reportFieldValidity('rf-rate-limit-per-min', valid)}
          />

          <NumericField
            id="aprs-rate-limit-bytes-per-sec"
            label="RF Byte Rate Limit (B/s)"
            value={getAliasField<number>(
              draft,
              'rate-limit-bytes-per-sec',
              'rate_limit_bytes_per_sec',
            )}
            defaultValue={120}
            min={1}
            max={Number.MAX_SAFE_INTEGER}
            disabled={locked}
            labelClass={compactLabelClass}
            inputClass={compactInputClass}
            onChangeValue={(n) =>
              onChange(
                setCanonicalField(
                  draft,
                  'rate-limit-bytes-per-sec',
                  n,
                  'rate_limit_bytes_per_sec',
                ),
              )
            }
            onValidityChange={(valid) => reportFieldValidity('rate-limit-bytes-per-sec', valid)}
          />

          <NumericField
            id="aprs-dedup-ttl-secs"
            label="Deduplication TTL (s)"
            value={getAliasField<number>(draft, 'dedup-ttl-secs', 'dedup_ttl_secs')}
            defaultValue={120}
            min={1}
            max={604800}
            disabled={locked}
            labelClass={compactLabelClass}
            inputClass={compactInputClass}
            onChangeValue={(n) =>
              onChange(setCanonicalField(draft, 'dedup-ttl-secs', n, 'dedup_ttl_secs'))
            }
            onValidityChange={(valid) => reportFieldValidity('dedup-ttl-secs', valid)}
          />
        </div>
      </details>
    </div>
  );
}
