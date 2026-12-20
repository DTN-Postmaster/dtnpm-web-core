import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { Icon } from '../Icon';
import { DiscoveredKissEndpoint } from './types';
import { HqfbpPipelineEditor } from './HqfbpPipelineEditor';
import { ModemCatSection } from './ModemCatSection';
import { deriveLtpEngineIdFromEid } from './ltpEngineId';

interface ClaConfigTabProps {
  draft: Record<string, any>;
  onChange: (next: Record<string, any>) => void;
  isNew: boolean;
  networkLocked: boolean;
  inheritedCallsign: string | null;
  stationNodeId?: string | null;
  canManageAdmin: boolean;
  onJsonValidityChange?: (valid: boolean) => void;
}

export function ClaConfigTab({
  draft,
  onChange,
  isNew,
  networkLocked,
  inheritedCallsign,
  stationNodeId = null,
  canManageAdmin,
  onJsonValidityChange,
}: ClaConfigTabProps) {
  const [mdnsLoading, setMdnsLoading] = useState(false);
  const [mdnsEndpoints, setMdnsEndpoints] = useState<DiscoveredKissEndpoint[]>([]);
  const [mdnsStatusMsg, setMdnsStatusMsg] = useState<string | null>(null);
  const [mdnsRemoteSelected, setMdnsRemoteSelected] = useState(false);
  const [tcpProbeMsg, setTcpProbeMsg] = useState<string | null>(null);
  const [catProbeMsg, setCatProbeMsg] = useState<string | null>(null);
  const [otherJsonText, setOtherJsonText] = useState(() => JSON.stringify(draft, null, 2));
  const [otherJsonError, setOtherJsonError] = useState<string | null>(null);
  const lastEmittedDraftRef = useRef<any>(null);

  const claType = (draft.type || 'tcpclv4').toLowerCase();
  const locked = !canManageAdmin || networkLocked;
  const transport = draft.transport || { type: 'kiss-tcp', 'server-addr': '127.0.0.1:8001', port: 0 };

  const updateTransport = (patch: Record<string, any>) => {
    onChange({ ...draft, transport: { ...transport, ...patch } });
  };

  const handleEngineSwitch = (nextType: string) => {
    const name = draft.name || '';
    const aliases = draft.aliases || [];
    if (nextType === 'mercury-arq') {
      onChange({
        name,
        type: 'mercury-arq',
        enabled: draft.enabled ?? true,
        aliases,
        'control-addr': '127.0.0.1:8300',
        'data-addr': '127.0.0.1:8301',
        bandwidth: 2300,
        'connect-timeout': '3min',
        'grace-period': '30s',
        'idle-timeout': '2min',
        peers: [],
      });
    } else if (nextType === 'ltp') {
      onChange({
        name,
        type: 'ltp',
        enabled: draft.enabled ?? true,
        aliases,
        'engine-id': deriveLtpEngineIdFromEid(stationNodeId) ?? 1,
        'max-segment-payload-len': 200,
        rtt: '2s',
        'ack-margin': '1s',
        transport: {
          type: 'kiss-tcp',
          'server-addr': '127.0.0.1:8101',
          port: 0,
          'half-duplex': true,
          'turnaround-mode': 'wait-for-report',
          'turnaround-timeout': '3s',
          'rate-limit-bytes-per-sec': 1200,
          'burst-capacity-bytes': 1024,
          'min-frame-len': 15,
          'hardware-profile': 'auto',
        },
        peers: [],
      });
    } else if (nextType === 'hqfbp') {
      onChange({
        name,
        type: 'hqfbp',
        enabled: draft.enabled ?? true,
        aliases,
        callsign: inheritedCallsign || 'N0CALL',
        transport: {
          type: 'kiss-tcp',
          'server-addr': '127.0.0.1:8001',
          port: 0,
          'rate-limit-bytes-per-sec': 1200,
          'burst-capacity-bytes': 1024,
          'hardware-profile': 'auto',
        },
        'hailing-encodings': 'gzip, chunk(150), crc32, h, rs(255, 233)',
        'default-bundle-encodings': 'gzip, chunk(150), crc32, h, rs(255, 233)',
        peers: [],
      });
    } else if (nextType === 'tcpclv4') {
      onChange({
        name,
        type: 'tcpclv4',
        enabled: draft.enabled ?? true,
        aliases,
        listeners: ['[::]:4556'],
        'require-tls': false,
        peers: [],
      });
    } else if (nextType === 'file-cla') {
      onChange({
        name,
        type: 'file-cla',
        enabled: draft.enabled ?? true,
        aliases,
        outbox: '/var/lib/dtnpm/spool/outbox',
        peers: {},
      });
    } else {
      const next = { name, type: nextType, enabled: draft.enabled ?? true, aliases };
      lastEmittedDraftRef.current = next;
      setOtherJsonText(JSON.stringify(next, null, 2));
      setOtherJsonError(null);
      onJsonValidityChange?.(true);
      onChange(next);
    }
  };

  const handleMdnsScan = async () => {
    try {
      setMdnsLoading(true);
      setMdnsStatusMsg(null);
      const res = await fetch('/api/v1/clas/discover/mdns?timeout_ms=1500', { method: 'POST' });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setMdnsStatusMsg(errData.error || `mDNS scan failed (HTTP ${res.status})`);
        return;
      }
      const data = await res.json();
      const eps = Array.isArray(data.endpoints) ? data.endpoints : [];
      setMdnsEndpoints(eps);
      if (eps.length === 0) {
        setMdnsStatusMsg('No KISS TNC endpoints discovered on LAN.');
      }
    } catch (e: any) {
      setMdnsStatusMsg(e?.message || 'mDNS discovery request failed.');
    } finally {
      setMdnsLoading(false);
    }
  };

  const handleProbeTcp = async (addr: string) => {
    setTcpProbeMsg('Probing...');
    try {
      const res = await fetch('/api/v1/clas/probe/tcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ addr }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setTcpProbeMsg(`Probe failed: ${errData.error || `HTTP ${res.status}`}`);
        return;
      }
      const data = await res.json();
      setTcpProbeMsg(
        data.reachable
          ? `Reachable (${data.latency_ms} ms)`
          : `Unreachable: ${data.error || 'failed'}`,
      );
    } catch (e: any) {
      setTcpProbeMsg(`Error: ${e.message}`);
    }
  };

  const handleProbeCat = async () => {
    const addr = draft['cat-control']?.['rigctld-addr'] || '127.0.0.1:4532';
    setCatProbeMsg('Testing CAT...');
    try {
      const res = await fetch('/api/v1/clas/probe/cat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rigctld_addr: addr }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setCatProbeMsg(`CAT failed: ${errData.error || `HTTP ${res.status}`}`);
        return;
      }
      const data = await res.json();
      setCatProbeMsg(
        data.reachable
          ? `CAT Online: ${data.s_meter || 'S?'} (${data.rssi_dbm ?? '?'} dBm) · ${
              data.freq_hz != null ? `${(data.freq_hz / 1e6).toFixed(4)} MHz` : '--'
            } ${data.mode || ''}`
          : `CAT Offline: ${data.error || 'unreachable'}`,
      );
    } catch (e: any) {
      setCatProbeMsg(`Error: ${e.message}`);
    }
  };

  const isKnownEngine = ['mercury-arq', 'mercury', 'ltp', 'hqfbp', 'tcpclv4', 'tcpcl', 'file-cla', 'file'].includes(
    claType,
  );
  const canonicalEngineType =
    claType === 'mercury'
      ? 'mercury-arq'
      : claType === 'tcpcl'
      ? 'tcpclv4'
      : claType === 'file'
      ? 'file-cla'
      : claType;
  const isRfEngine = ['mercury-arq', 'mercury', 'ltp', 'hqfbp'].includes(claType);
  const transportType = transport.type || 'kiss-tcp';
  const isKissTcp = (claType === 'ltp' || claType === 'hqfbp') && transportType === 'kiss-tcp';
  const isKissSerial = claType === 'hqfbp' && transportType === 'kiss-serial';
  const isUdpTransport = (claType === 'ltp' || claType === 'hqfbp') && transportType === 'udp';

  useEffect(() => {
    if (!isKnownEngine && draft !== lastEmittedDraftRef.current) {
      setOtherJsonText(JSON.stringify(draft, null, 2));
      setOtherJsonError(null);
      onJsonValidityChange?.(true);
    } else if (isKnownEngine) {
      onJsonValidityChange?.(true);
    }
  }, [draft, isKnownEngine]);

  const modemCfg = draft['modem-process'] || {
    enabled: false,
    preset: 'custom',
    'binary-path': '',
    args: [],
    'auto-restart': true,
  };
  const catCfg = draft['cat-control'] || {
    enabled: false,
    'rigctld-addr': '127.0.0.1:4532',
    'poll-interval': '1s',
    'tx-tot-warning-sec': 60,
  };

  const hqfbpEncStr = String(draft['default-bundle-encodings'] || '');
  const hqfbpEspWarning =
    claType === 'hqfbp' &&
    transport['hardware-profile'] === 'esp-pdu-tnc' &&
    hqfbpEncStr.toLowerCase().includes('rs(255');

  return (
    <div class="space-y-6">
      {networkLocked && (
        <div
          role="status"
          class="p-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 text-xs font-medium"
        >
          <span class="inline-flex items-center gap-1.5"><Icon name="lock" size={14} /> End the active session to modify network ports or the CLA engine. APRS aliases and peers remain editable.</span>
        </div>
      )}

      {/* Common Block */}
      <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
        <h3 class="text-sm font-bold text-slate-900 dark:text-white">General Identity & Engine</h3>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label for="cla-name" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              CLA Name
            </label>
            <input
              id="cla-name"
              type="text"
              disabled={!isNew || locked}
              value={draft.name || ''}
              onInput={(e) => onChange({ ...draft, name: (e.target as HTMLInputElement).value })}
              placeholder="hqfbp-direwolf-a"
              class="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
            />
          </div>
          <div>
            <label for="cla-type" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Protocol Engine
            </label>
            <select
              id="cla-type"
              disabled={!isNew || locked}
              value={isKnownEngine ? canonicalEngineType : 'other'}
              onChange={(e) => {
                const v = (e.target as HTMLSelectElement).value;
                handleEngineSwitch(v === 'other' ? 'custom-plugin' : v);
              }}
              class="w-full px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
            >
              <option value="tcpclv4">tcpclv4 (RFC 9174 TCP)</option>
              <option value="mercury-arq">mercury-arq (Connected HF ARQ)</option>
              <option value="ltp">ltp (RFC 5326 / KISS TCP / UDP)</option>
              <option value="hqfbp">hqfbp (Unidirectional FEC Broadcast)</option>
              <option value="file-cla">file-cla (Sneakernet / Spool)</option>
              <option value="other">Other Plugin (Custom)</option>
            </select>
          </div>
          <div>
            <label for="cla-policy" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Egress Rego Policy (optional)
            </label>
            <input
              id="cla-policy"
              type="text"
              disabled={locked}
              value={draft.policy || ''}
              onInput={(e) => {
                const val = (e.target as HTMLInputElement).value;
                onChange({ ...draft, policy: val.trim() ? val : null });
              }}
              placeholder="Global BPA policy"
              class="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 disabled:opacity-60"
            />
          </div>
        </div>
      </div>

      {/* Engine-specific forms */}
      {(claType === 'mercury-arq' || claType === 'mercury') && (
        <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-bold text-slate-900 dark:text-white">Mercury ARQ Configuration</h3>
            {tcpProbeMsg && <span class="text-xs font-mono text-emerald-700 dark:text-emerald-300">{tcpProbeMsg}</span>}
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                <span>My Callsign</span>
                <input
                  type="text"
                  disabled={locked}
                  value={draft['my-callsign'] || ''}
                  onInput={(e) => {
                    const val = (e.target as HTMLInputElement).value.trim().toUpperCase();
                    onChange({ ...draft, 'my-callsign': val || null });
                  }}
                  placeholder={inheritedCallsign || 'STATA'}
                  class="mt-1 w-full px-3 py-2 text-xs font-mono font-normal uppercase rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                />
              </label>
            </div>
            <div>
              <label for="mercury-control-addr" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Control Address
              </label>
              <div class="flex gap-1.5">
                <input
                  id="mercury-control-addr"
                  type="text"
                  disabled={locked}
                  value={draft['control-addr'] || '127.0.0.1:8300'}
                  onInput={(e) =>
                    onChange({ ...draft, 'control-addr': (e.target as HTMLInputElement).value })
                  }
                  class="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                />
                <button
                  type="button"
                  onClick={() => handleProbeTcp(draft['control-addr'] || '127.0.0.1:8300')}
                  class="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Ping
                </button>
              </div>
            </div>
            <div>
              <label for="mercury-data-addr" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Data Address
              </label>
              <div class="flex gap-1.5">
                <input
                  id="mercury-data-addr"
                  type="text"
                  disabled={locked}
                  value={draft['data-addr'] || '127.0.0.1:8301'}
                  onInput={(e) =>
                    onChange({ ...draft, 'data-addr': (e.target as HTMLInputElement).value })
                  }
                  class="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                />
                <button
                  type="button"
                  onClick={() => handleProbeTcp(draft['data-addr'] || '127.0.0.1:8301')}
                  class="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Ping
                </button>
              </div>
              {draft['control-addr'] && draft['control-addr'] === draft['data-addr'] && (
                <p class="text-[11px] text-red-600 mt-1">Data address must differ from Control address.</p>
              )}
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
            <div>
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Bandwidth
              </label>
              <div class="flex rounded-lg overflow-hidden border border-slate-300 dark:border-slate-600">
                {[500, 2300, 2750].map((bw) => (
                  <button
                    key={bw}
                    type="button"
                    disabled={locked}
                    onClick={() => onChange({ ...draft, bandwidth: bw })}
                    class={`flex-1 py-1.5 text-xs font-semibold cursor-pointer ${
                      (draft.bandwidth || 2300) === bw
                        ? 'bg-emerald-600 text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {bw} Hz
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                <span>Connect Timeout</span>
                <input
                  type="text"
                  disabled={locked}
                  value={draft['connect-timeout'] ?? ''}
                  placeholder="3min"
                  onInput={(e) => {
                    const val = (e.target as HTMLInputElement).value.trim();
                    onChange({ ...draft, 'connect-timeout': val || null });
                  }}
                  class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                />
              </label>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                <span>Grace Period</span>
                <input
                  type="text"
                  disabled={locked}
                  value={draft['grace-period'] ?? ''}
                  placeholder="30s"
                  onInput={(e) => {
                    const val = (e.target as HTMLInputElement).value.trim();
                    onChange({ ...draft, 'grace-period': val || null });
                  }}
                  class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                />
              </label>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                <span>Idle Timeout (optional)</span>
                <input
                  type="text"
                  disabled={locked}
                  value={draft['idle-timeout'] || ''}
                  onInput={(e) =>
                    onChange({ ...draft, 'idle-timeout': (e.target as HTMLInputElement).value || null })
                  }
                  placeholder="2min"
                  class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {(claType === 'ltp' || claType === 'hqfbp') && (
        <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-bold text-slate-900 dark:text-white">
              {claType === 'ltp' ? 'LTP Engine & KISS Transport' : 'HQFBP Broadcast & KISS Transport'}
            </h3>
            {claType === 'hqfbp' && (
              <span class="px-2.5 py-0.5 text-[11px] font-bold rounded-full bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200 border border-sky-300 dark:border-sky-700">
                Unidirectional (TX / Broadcast / FEC)
              </span>
            )}
          </div>

          {claType === 'ltp' ? (
            <div class="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  <span>Local Engine ID</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    disabled={locked}
                    value={draft['engine-id'] ?? 1}
                    onInput={(e) => {
                      const raw = (e.target as HTMLInputElement).value.trim();
                      if (!raw) return;
                      const n = Number(raw);
                      if (Number.isSafeInteger(n) && n >= 0) {
                        onChange({ ...draft, 'engine-id': n });
                      }
                    }}
                    class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  />
                </label>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  <span>Max Segment Payload (B)</span>
                  <input
                    type="number"
                    disabled={locked}
                    value={draft['max-segment-payload-len'] ?? 1400}
                    onInput={(e) => {
                      const raw = (e.target as HTMLInputElement).value.trim();
                      if (!raw) return;
                      const n = Number(raw);
                      if (Number.isFinite(n)) {
                        onChange({ ...draft, 'max-segment-payload-len': n });
                      }
                    }}
                    class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  />
                </label>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  <span>Estimated RTT</span>
                  <input
                    type="text"
                    disabled={locked}
                    value={draft.rtt || '2s'}
                    onInput={(e) => onChange({ ...draft, rtt: (e.target as HTMLInputElement).value })}
                    class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  />
                </label>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  <span>ACK Margin</span>
                  <input
                    type="text"
                    disabled={locked}
                    value={draft['ack-margin'] || '1s'}
                    onInput={(e) =>
                      onChange({ ...draft, 'ack-margin': (e.target as HTMLInputElement).value })
                    }
                    class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  />
                </label>
              </div>
            </div>
          ) : (
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  <span>TX Callsign</span>
                  <input
                    type="text"
                    disabled={locked}
                    value={draft.callsign || ''}
                    onInput={(e) =>
                      onChange({ ...draft, callsign: (e.target as HTMLInputElement).value.toUpperCase() })
                    }
                    placeholder={inheritedCallsign || 'STATA'}
                    class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal uppercase rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  />
                </label>
              </div>
            </div>
          )}

          {/* Transport KISS-TCP / KISS-Serial / UDP */}
          <div class="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-3">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  <span>Transport Type</span>
                  <select
                    disabled={locked}
                    value={transportType}
                    onChange={(e) => {
                      const nextT = (e.target as HTMLSelectElement).value;
                      if (nextT === 'udp') {
                        onChange({
                          ...draft,
                          transport: {
                            type: 'udp',
                            'bind-addr': transport['bind-addr'] || '0.0.0.0:1113',
                            'peer-addr': transport['peer-addr'] || null,
                          },
                        });
                      } else if (nextT === 'kiss-serial') {
                        onChange({
                          ...draft,
                          transport: {
                            type: 'kiss-serial',
                            device: transport.device || '/dev/ttyUSB0',
                            'baud-rate': transport['baud-rate'] || 9600,
                            port: transport.port ?? 0,
                            'hardware-profile': transport['hardware-profile'] || 'auto',
                          },
                        });
                      } else {
                        onChange({
                          ...draft,
                          transport: {
                            type: 'kiss-tcp',
                            'server-addr': transport['server-addr'] || '127.0.0.1:8001',
                            port: transport.port ?? 0,
                            'hardware-profile': transport['hardware-profile'] || 'auto',
                          },
                        });
                      }
                    }}
                    class="mt-1 w-full px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  >
                    <option value="kiss-tcp">KISS TCP (Direwolf / ESP-PDU / TNC)</option>
                    {claType === 'hqfbp' && <option value="kiss-serial">KISS Serial (/dev/ttyUSB0)</option>}
                    <option value="udp">UDP</option>
                  </select>
                </label>
              </div>

              {isUdpTransport && (
                <>
                  <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      <span>UDP Bind Address</span>
                      <input
                        type="text"
                        disabled={locked}
                        value={transport['bind-addr'] || ''}
                        placeholder="0.0.0.0:1113"
                        onInput={(e) =>
                          updateTransport({
                            'bind-addr': (e.target as HTMLInputElement).value.trim() || null,
                          })
                        }
                        class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                      />
                    </label>
                  </div>
                  <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      <span>UDP Peer Address (optional)</span>
                      <input
                        type="text"
                        disabled={locked}
                        value={transport['peer-addr'] || ''}
                        placeholder="127.0.0.1:1114"
                        onInput={(e) =>
                          updateTransport({
                            'peer-addr': (e.target as HTMLInputElement).value.trim() || null,
                          })
                        }
                        class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                      />
                    </label>
                  </div>
                </>
              )}

              {isKissSerial && (
                <>
                  <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      <span>Serial Device</span>
                      <input
                        type="text"
                        disabled={locked}
                        value={transport.device || ''}
                        placeholder="/dev/ttyUSB0"
                        onInput={(e) =>
                          updateTransport({ device: (e.target as HTMLInputElement).value })
                        }
                        class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                      />
                    </label>
                  </div>
                  <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      <span>Baud Rate</span>
                      <input
                        type="number"
                        min={1200}
                        disabled={locked}
                        value={transport['baud-rate'] ?? 9600}
                        onInput={(e) => {
                          const raw = (e.target as HTMLInputElement).value.trim();
                          if (!raw) return;
                          const n = Number(raw);
                          if (Number.isFinite(n)) updateTransport({ 'baud-rate': n });
                        }}
                        class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                      />
                    </label>
                  </div>
                </>
              )}

              {isKissTcp && (
                <>
                  <div class="sm:col-span-2">
                    <label for="kiss-server-addr" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      KISS Server Address (mDNS / Avahi or host:port)
                    </label>
                    <div class="flex flex-wrap gap-2">
                      <input
                        id="kiss-server-addr"
                        type="text"
                        disabled={locked}
                        value={transport['server-addr'] || '127.0.0.1:8001'}
                        onInput={(e) => {
                          setMdnsRemoteSelected(false);
                          updateTransport({ 'server-addr': (e.target as HTMLInputElement).value });
                        }}
                        class="flex-1 min-w-[180px] px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                      />
                      <button
                        type="button"
                        disabled={locked || mdnsLoading}
                        onClick={handleMdnsScan}
                        class="px-3 py-1.5 text-xs font-semibold rounded-lg border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-200 hover:bg-sky-100 cursor-pointer disabled:opacity-50"
                      >
                        {mdnsLoading ? 'Scanning...' : <span class="inline-flex items-center gap-1"><Icon name="search" size={13} /> Scan mDNS / Avahi</span>}
                      </button>
                      <button
                        type="button"
                        disabled={!canManageAdmin}
                        onClick={() => handleProbeTcp(transport['server-addr'] || '127.0.0.1:8001')}
                        class="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 cursor-pointer disabled:opacity-50"
                      >
                        Ping
                      </button>
                    </div>
                    {mdnsStatusMsg && (
                      <p class="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {mdnsStatusMsg}
                      </p>
                    )}
                    {mdnsEndpoints.length > 0 && (
                      <div class="mt-2 flex flex-wrap gap-1.5">
                        {mdnsEndpoints.map((ep) => (
                          <button
                            key={ep.addr}
                            type="button"
                            onClick={() => {
                              const isRemote = !ep.is_local;
                              setMdnsRemoteSelected(isRemote);
                              const nextTransport = {
                                ...transport,
                                'server-addr': ep.addr,
                                'hardware-profile':
                                  ep.hardware_hint === 'esp-pdu-tnc'
                                    ? 'esp-pdu-tnc'
                                    : ep.hardware_hint === 'direwolf'
                                    ? 'direwolf'
                                    : transport['hardware-profile'] || 'auto',
                              };
                              onChange({
                                ...draft,
                                transport: nextTransport,
                                ...(isRemote
                                  ? { 'modem-process': { ...modemCfg, enabled: false } }
                                  : {}),
                              });
                            }}
                            class="px-2.5 py-1 text-[11px] font-mono rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 cursor-pointer"
                          >
                            <Icon name="radio" size={13} /> {ep.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {isKissTcp && (
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                    <span>KISS Port (0-15)</span>
                    <input
                      type="number"
                      min={0}
                      max={15}
                      disabled={locked}
                      value={transport.port ?? 0}
                      onInput={(e) => {
                        const raw = (e.target as HTMLInputElement).value.trim();
                        if (!raw) return;
                        const n = Number(raw);
                        if (Number.isFinite(n)) updateTransport({ port: n });
                      }}
                      class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                    />
                  </label>
                </div>
                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                    <span>Hardware Profile (0x06)</span>
                    <select
                      disabled={locked}
                      value={transport['hardware-profile'] || 'auto'}
                      onChange={(e) =>
                        updateTransport({ 'hardware-profile': (e.target as HTMLSelectElement).value })
                      }
                      class="mt-1 w-full px-3 py-1.5 text-xs font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                    >
                      <option value="auto">Auto-detect</option>
                      <option value="esp-pdu-tnc">ESP-PDU TNC (ESP-NOW)</option>
                      <option value="direwolf">Direwolf</option>
                      <option value="kenwood">Kenwood</option>
                      <option value="ascii">Generic ASCII</option>
                      <option value="none">Disabled</option>
                    </select>
                  </label>
                </div>
                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                    <span>Rate Limit (B/s)</span>
                    <input
                      type="number"
                      disabled={locked}
                      value={transport['rate-limit-bytes-per-sec'] ?? ''}
                      onInput={(e) => {
                        const raw = (e.target as HTMLInputElement).value.trim();
                        if (!raw) {
                          updateTransport({ 'rate-limit-bytes-per-sec': null });
                          return;
                        }
                        const n = Number(raw);
                        if (Number.isFinite(n)) updateTransport({ 'rate-limit-bytes-per-sec': n });
                      }}
                      class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                    />
                  </label>
                </div>
                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                    <span>Burst Capacity (B)</span>
                    <input
                      type="number"
                      disabled={locked}
                      value={transport['burst-capacity-bytes'] ?? 1024}
                      onInput={(e) => {
                        const raw = (e.target as HTMLInputElement).value.trim();
                        if (!raw) return;
                        const n = Number(raw);
                        if (Number.isFinite(n)) updateTransport({ 'burst-capacity-bytes': n });
                      }}
                      class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                    />
                  </label>
                </div>
              </div>
            )}

            {claType === 'ltp' && isKissTcp && (
              <div class="grid grid-cols-1 sm:grid-cols-4 gap-3 items-center pt-2">
                <label class="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={locked}
                    checked={Boolean(transport['half-duplex'])}
                    onChange={(e) =>
                      updateTransport({ 'half-duplex': (e.target as HTMLInputElement).checked })
                    }
                  />
                  <span>Half-Duplex Pacing</span>
                </label>
                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                    <span>Turnaround Mode</span>
                    <select
                      disabled={locked}
                      value={transport['turnaround-mode'] || 'wait-for-report'}
                      onChange={(e) =>
                        updateTransport({ 'turnaround-mode': (e.target as HTMLSelectElement).value })
                      }
                      class="mt-1 w-full px-2.5 py-1.5 text-xs font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                    >
                      <option value="wait-for-report">Wait for report</option>
                      <option value="fixed-dwell">Fixed dwell</option>
                    </select>
                  </label>
                </div>
                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                    <span>Turnaround Timeout</span>
                    <input
                      type="text"
                      disabled={locked}
                      value={transport['turnaround-timeout'] || '3s'}
                      onInput={(e) =>
                        updateTransport({ 'turnaround-timeout': (e.target as HTMLInputElement).value })
                      }
                      class="mt-1 w-full px-2.5 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                    />
                  </label>
                </div>
                <div>
                  <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                    <span>Min Frame Len (B)</span>
                    <input
                      type="number"
                      disabled={locked}
                      value={transport['min-frame-len'] ?? 15}
                      onInput={(e) => {
                        const raw = (e.target as HTMLInputElement).value.trim();
                        if (!raw) return;
                        const n = Number(raw);
                        if (Number.isFinite(n)) updateTransport({ 'min-frame-len': n });
                      }}
                      class="mt-1 w-full px-2.5 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* HQFBP FEC Pipeline Builder */}
          {claType === 'hqfbp' && (
            <HqfbpPipelineEditor
              draft={draft}
              onChange={onChange}
              locked={locked}
              hqfbpEspWarning={hqfbpEspWarning}
            />
          )}
        </div>
      )}

      {(claType === 'tcpclv4' || claType === 'tcpcl') && (
        <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
          <h3 class="text-sm font-bold text-slate-900 dark:text-white">TCPCLv4 (Hamnet / 44Net / Internet)</h3>
          <div class="space-y-2">
            <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Listening Socket Addresses
            </label>
            {(draft.listeners || (draft.address ? [draft.address] : ['[::]:4556'])).map(
              (addr: string, idx: number, arr: string[]) => (
                <div key={idx} class="flex gap-2">
                  <input
                    type="text"
                    aria-label={`Listening Socket Address ${idx + 1}`}
                    disabled={locked}
                    value={addr}
                    onInput={(e) => {
                      const next = [...arr];
                      next[idx] = (e.target as HTMLInputElement).value;
                      onChange({ ...draft, listeners: next, address: undefined });
                    }}
                    class="flex-1 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  />
                  {!locked && arr.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = arr.filter((_, i) => i !== idx);
                        onChange({ ...draft, listeners: next, address: undefined });
                      }}
                      class="px-2.5 py-1.5 text-xs text-red-600 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ),
            )}
            {!locked && (
              <button
                type="button"
                onClick={() => {
                  const arr = draft.listeners || (draft.address ? [draft.address] : ['[::]:4556']);
                  onChange({ ...draft, listeners: [...arr, '0.0.0.0:4556'], address: undefined });
                }}
                class="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                + Add listening interface
              </button>
            )}
          </div>

          <div class="flex items-start gap-2 pt-2">
            <input
              id="tcpcl-tls"
              type="checkbox"
              disabled={locked}
              checked={Boolean(draft['require-tls'])}
              onChange={(e) =>
                onChange({ ...draft, 'require-tls': (e.target as HTMLInputElement).checked })
              }
            />
            <label for="tcpcl-tls" class="text-xs text-slate-700 dark:text-slate-300">
              <span class="font-semibold">Require TLS</span>
              <span class="block text-[11px] text-slate-500">
                Disabled by default for amateur radio compliance (Hamnet / 44Net cleartext regulations).
              </span>
            </label>
          </div>

          <details class="pt-2 border-t border-slate-200 dark:border-slate-700">
            <summary class="text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              Advanced MRU Limits (optional)
            </summary>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
              <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  <span>Segment MRU (bytes)</span>
                  <input
                    type="number"
                    min={1024}
                    disabled={locked}
                    value={draft['segment-mru'] ?? ''}
                    placeholder="Default"
                    onInput={(e) => {
                      const raw = (e.target as HTMLInputElement).value.trim();
                      onChange({ ...draft, 'segment-mru': raw ? Number(raw) : undefined });
                    }}
                    class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  />
                </label>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  <span>Transfer MRU (bytes)</span>
                  <input
                    type="number"
                    min={1024}
                    disabled={locked}
                    value={draft['transfer-mru'] ?? ''}
                    placeholder="Default"
                    onInput={(e) => {
                      const raw = (e.target as HTMLInputElement).value.trim();
                      onChange({ ...draft, 'transfer-mru': raw ? Number(raw) : undefined });
                    }}
                    class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  />
                </label>
              </div>
            </div>
          </details>
        </div>
      )}

      {(claType === 'file-cla' || claType === 'file') && (
        <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
          <h3 class="text-sm font-bold text-slate-900 dark:text-white">
            File-CLA Spool Bridge (Sneakernet / External Tools)
          </h3>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                <span>Outbox Directory (ingest)</span>
                <input
                  type="text"
                  disabled={locked}
                  value={draft.outbox || ''}
                  placeholder="/var/lib/dtnpm/spool/outbox"
                  onInput={(e) => {
                    const val = (e.target as HTMLInputElement).value.trim();
                    onChange({ ...draft, outbox: val || undefined });
                  }}
                  class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                />
              </label>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                <span>Max Bundle Size (optional)</span>
                <input
                  type="text"
                  disabled={locked}
                  value={draft['max-bundle-size'] || ''}
                  placeholder="16MB"
                  onInput={(e) => {
                    const val = (e.target as HTMLInputElement).value.trim();
                    onChange({ ...draft, 'max-bundle-size': val || undefined });
                  }}
                  class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                />
              </label>
            </div>
          </div>
          <p class="text-[11px] text-slate-500">
            Configure per-peer spool inbox directories under the <strong>Peers & Schedule</strong> tab.
          </p>
        </div>
      )}

      {!isKnownEngine && (
        <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-bold text-slate-900 dark:text-white">
              Custom Plugin Configuration (<code>{draft.type}</code>)
            </h3>
          </div>
          <textarea
            rows={10}
            aria-label="Custom plugin JSON configuration"
            disabled={locked}
            value={otherJsonText}
            onInput={(e) => {
              const txt = (e.target as HTMLTextAreaElement).value;
              setOtherJsonText(txt);
              try {
                const parsed = JSON.parse(txt);
                setOtherJsonError(null);
                onJsonValidityChange?.(true);
                lastEmittedDraftRef.current = parsed;
                onChange(parsed);
              } catch (err: any) {
                setOtherJsonError(err.message || 'Invalid JSON');
                onJsonValidityChange?.(false);
              }
            }}
            class="w-full p-3 text-xs font-mono rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900"
          />
          {otherJsonError && (
            <p role="alert" class="text-xs text-red-600 dark:text-red-400">
              {otherJsonError}
            </p>
          )}
        </div>
      )}

      {/* Optional External Modem CLI & CAT rigctld for RF CLAs */}
      {isRfEngine && (
        <ModemCatSection
          draft={draft}
          onChange={onChange}
          modemCfg={modemCfg}
          catCfg={catCfg}
          locked={locked}
          canManageAdmin={canManageAdmin}
          mdnsRemoteSelected={mdnsRemoteSelected}
          catProbeMsg={catProbeMsg}
          onProbeCat={handleProbeCat}
        />
      )}
    </div>
  );
}
