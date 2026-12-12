import { h } from 'preact';
import { useState, useEffect, useCallback, useRef } from 'preact/hooks';
import { Icon } from './Icon';

export interface AtlasHeardItem {
  callsign: string;
  node_id?: string | null;
  cla_name: string;
  cla_type: string;
  source: string;
  verified: boolean;
  first_seen_ms: number;
  last_seen_ms: number;
  heard_count: number;
  snr_db?: number | null;
  freq_hz?: number | null;
  bw_hz?: number | null;
  grid?: string | null;
  lat?: number | null;
  lon?: number | null;
  alt_m?: number | null;
  mode?: string | null;
}

export interface AtlasSnapshot {
  version: number;
  node_eid: string;
  callsign?: string | null;
  generated_at_ms: number;
  is_digipeater: boolean;
  grid?: string | null;
  aliases?: {
    supported_aliases: string[];
    trapped_aliases: string[];
    cla_aliases: Array<{ cla_name: string; cla_type: string; aliases: string[] }>;
  } | null;
  heard: AtlasHeardItem[];
  contacts: Array<{
    target: string;
    node_id?: string | null;
    cla: string;
    schedule_kind: string;
    schedule_expr?: string | null;
    state: string;
  }>;
  groups: Array<{ name: string; member_count: number }>;
  routes: Array<{
    pattern: string;
    next_hop?: string | null;
    action: string;
    cla?: string | null;
  }>;
  truncated: boolean;
}

export function formatAgeShort(lastSeenMs: number, nowMs: number = Date.now()): string {
  if (!Number.isFinite(lastSeenMs) || lastSeenMs <= 0) return '-';
  const sec = Math.max(0, Math.floor((nowMs - lastSeenMs) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}min`;
  const hr = Math.floor(min / 60);
  if (hr < 48) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

export interface AtlasViewProps {
  canManageAdmin?: boolean;
}

export function AtlasView({ canManageAdmin = true }: AtlasViewProps) {
  const [snapshot, setSnapshot] = useState<AtlasSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  // Remote query state
  const [remoteTarget, setRemoteTarget] = useState('');
  const [remoteKind, setRemoteKind] = useState('all');
  const [remoteFilter, setRemoteFilter] = useState('');
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteResult, setRemoteResult] = useState<AtlasSnapshot | null>(null);

  const localAbortRef = useRef<AbortController | null>(null);
  const remoteAbortRef = useRef<AbortController | null>(null);

  const fetchLocal = useCallback(async () => {
    localAbortRef.current?.abort();
    const ctrl = new AbortController();
    localAbortRef.current = ctrl;
    try {
      const res = await fetch('/api/v1/atlas', { signal: ctrl.signal });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      const data: AtlasSnapshot = await res.json();
      setSnapshot(data);
      setError(null);
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      setError(e?.message || 'Failed to load Atlas');
    } finally {
      if (localAbortRef.current === ctrl) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchLocal();
    const timer = setInterval(fetchLocal, 10000);
    return () => {
      clearInterval(timer);
      localAbortRef.current?.abort();
      remoteAbortRef.current?.abort();
    };
  }, [fetchLocal]);

  const handleDeleteHeard = async (cla: string, callsign: string) => {
    const key = `${cla}-${callsign}`;
    if (deletingKey === key) return;
    setDeletingKey(key);
    try {
      const res = await fetch(
        `/api/v1/atlas/heard/${encodeURIComponent(cla)}/${encodeURIComponent(callsign)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error || `Failed to remove heard entry (HTTP ${res.status})`);
        return;
      }
      await fetchLocal();
    } catch (e: any) {
      setError(e?.message || 'Failed to remove heard entry');
    } finally {
      setDeletingKey(null);
    }
  };

  const handleRemoteQuery = async (e: Event) => {
    e.preventDefault();
    if (!remoteTarget.trim()) return;
    remoteAbortRef.current?.abort();
    const ctrl = new AbortController();
    remoteAbortRef.current = ctrl;
    setRemoteLoading(true);
    setRemoteError(null);
    setRemoteResult(null);
    try {
      const res = await fetch('/api/v1/atlas/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          target_eid: remoteTarget.trim(),
          kind: remoteKind,
          filter: remoteKind === 'find' ? remoteFilter.trim() || null : null,
          timeout_sec: 60,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setRemoteResult(data);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setRemoteError(err?.message || 'Remote Atlas query failed');
    } finally {
      if (remoteAbortRef.current === ctrl) {
        setRemoteLoading(false);
      }
    }
  };

  const renderHeardTable = (items: AtlasHeardItem[], isLocal: boolean) => {
    if (items.length === 0) {
      return (
        <p class="text-xs text-slate-500 dark:text-slate-400 italic py-2">
          No stations heard yet. Enable Mercury beaconing or listen on radio CLAs.
        </p>
      );
    }
    return (
      <div class="overflow-x-auto">
        <table class="w-full text-left text-xs border-collapse">
          <thead>
            <tr class="border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 uppercase text-[11px]">
              <th class="py-2 pr-3">Callsign</th>
              <th class="py-2 pr-3">Node EID</th>
              <th class="py-2 pr-3">CLA</th>
              <th class="py-2 pr-3">Source</th>
              <th class="py-2 pr-3">SNR</th>
              <th class="py-2 pr-3">Freq</th>
              <th class="py-2 pr-3">Grid</th>
              <th class="py-2 pr-3">BW</th>
              <th class="py-2 pr-3">Age</th>
              <th class="py-2 pr-3">Cnt</th>
              {isLocal && <th class="py-2 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100 dark:divide-slate-700/60">
            {items.map((h, idx) => {
              const rowKey = `${h.cla_name}-${h.callsign}`;
              return (
              <tr key={`${rowKey}-${idx}`} class="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                <td class="py-2 pr-3 font-mono font-bold text-slate-900 dark:text-white">
                  {h.callsign}
                  {h.verified && (
                    <span class="ml-1.5 px-1.5 py-0.5 text-[10px] rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300">
                      verified
                    </span>
                  )}
                </td>
                <td class="py-2 pr-3 font-mono text-slate-600 dark:text-slate-300">{h.node_id || '-'}</td>
                <td class="py-2 pr-3">{h.cla_name}</td>
                <td class="py-2 pr-3">
                  <span class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-[11px]">
                    {h.source}
                  </span>
                </td>
                <td class="py-2 pr-3 font-mono">{h.snr_db != null ? `${h.snr_db.toFixed(1)} dB` : '-'}</td>
                <td class="py-2 pr-3 font-mono">
                  {h.freq_hz != null ? `${(h.freq_hz / 1_000_000).toFixed(4)} MHz` : '-'}
                </td>
                <td class="py-2 pr-3 font-mono">{h.grid || '-'}</td>
                <td class="py-2 pr-3 font-mono">{h.bw_hz != null ? `${h.bw_hz}` : '-'}</td>
                <td class="py-2 pr-3">{formatAgeShort(h.last_seen_ms)}</td>
                <td class="py-2 pr-3">{h.heard_count}</td>
                {isLocal && (
                  <td class="py-2 text-right space-x-2">
                    <button
                      type="button"
                      aria-label={`Query ${h.callsign}`}
                      onClick={() => setRemoteTarget(h.node_id || `dtn://${h.callsign.toLowerCase()}/atlas`)}
                      class="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 cursor-pointer"
                    >
                      Query
                    </button>
                    {canManageAdmin && (
                      <button
                        type="button"
                        aria-label={`Remove ${h.callsign} on ${h.cla_name}`}
                        disabled={deletingKey === rowKey}
                        onClick={() => handleDeleteHeard(h.cla_name, h.callsign)}
                        class="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </td>
                )}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const renderSnapshotBody = (snap: AtlasSnapshot, isLocal: boolean) => (
    <div class="mt-4 space-y-6">
      <div>
        <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
          Heard Stations ({snap.heard.length})
        </h4>
        {renderHeardTable(snap.heard, isLocal)}
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
          <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
            Node &amp; CLA Aliases
          </h4>
          {snap.aliases ? (
            <div class="space-y-2 text-xs">
              <div>
                <span class="font-semibold">Supported: </span>
                <span class="font-mono">
                  {snap.aliases.supported_aliases.join(', ') || '-'}
                </span>
              </div>
              {snap.aliases.trapped_aliases.length > 0 && (
                <div>
                  <span class="font-semibold">Trapped: </span>
                  <span class="font-mono text-amber-600">
                    {snap.aliases.trapped_aliases.join(', ')}
                  </span>
                </div>
              )}
              {snap.aliases.cla_aliases.map((c, idx) => (
                <div key={`${c.cla_name}-${idx}`} class="flex justify-between gap-2">
                  <span class="font-mono font-semibold">{c.cla_name} ({c.cla_type})</span>
                  <span class="font-mono text-slate-600 dark:text-slate-300">
                    {c.aliases.join(', ') || '-'}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p class="text-xs text-slate-500">-</p>
          )}
        </div>

        <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
          <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
            ANSRVR Groups ({snap.groups.length}) &amp; Contacts ({snap.contacts.length})
          </h4>
          <div class="space-y-2 text-xs">
            <div class="flex flex-wrap gap-1.5">
              {snap.groups.length > 0 ? (
                snap.groups.map((g) => (
                  <span
                    key={g.name}
                    class="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-800 dark:text-indigo-200 font-mono"
                  >
                    {g.name} ({g.member_count})
                  </span>
                ))
              ) : (
                <span class="text-slate-500">No active ANSRVR groups</span>
              )}
            </div>
            {snap.contacts.length > 0 && (
              <div class="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1">
                {snap.contacts.map((c, idx) => (
                  <div key={`${c.cla}-${c.target}-${idx}`} class="flex justify-between font-mono">
                    <span>{c.target} via {c.cla}</span>
                    <span class="text-slate-500">{c.schedule_kind} · {c.state}</span>
                  </div>
                ))}
              </div>
            )}
            {snap.routes.length > 0 && (
              <div class="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1">
                {snap.routes.map((r, idx) => (
                  <div key={`${r.pattern}-${idx}`} class="flex justify-between font-mono">
                    <span>{r.pattern} → {r.next_hop || '-'}</span>
                    <span class="text-slate-500">{r.action}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div class="space-y-6">
      <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-slate-200 dark:border-slate-700">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-700">
          <div class="flex items-center space-x-2">
            <Icon name="map" size={20} className="text-slate-500 dark:text-slate-400" />
            <div>
              <h3 class="text-base font-bold text-slate-900 dark:text-white">
                Station Atlas — Heard Stations, Aliases & Contacts
              </h3>
              <p class="text-xs text-slate-500 dark:text-slate-400">
                Composite directory served at <code>dtn://&lt;node&gt;/atlas</code> (Text &amp; CBOR)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={fetchLocal}
            class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 cursor-pointer"
          >
            Refresh
          </button>
        </div>

        {loading && <p class="text-xs text-slate-500 py-4">Loading Atlas...</p>}
        {error && <p role="alert" class="text-xs text-rose-600 py-2">{error}</p>}

        {snapshot && renderSnapshotBody(snapshot, true)}
      </div>

      {/* Remote DTN Atlas Query Panel */}
      <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-slate-200 dark:border-slate-700">
        <h3 class="text-sm font-bold text-slate-900 dark:text-white mb-3">
          Query Remote Station Atlas (CBOR over DTN)
        </h3>
        <form onSubmit={handleRemoteQuery} class="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            type="text"
            aria-label="Target station Atlas EID"
            value={remoteTarget}
            onInput={(e) => setRemoteTarget((e.target as HTMLInputElement).value)}
            placeholder="dtn://statb/atlas"
            class="sm:col-span-2 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
          />
          <select
            aria-label="Atlas query kind"
            value={remoteKind}
            onChange={(e) => setRemoteKind((e.target as HTMLSelectElement).value)}
            class="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
          >
            <option value="all">ALL</option>
            <option value="summary">SUMMARY</option>
            <option value="heard">HEARD</option>
            <option value="aliases">ALIASES</option>
            <option value="contacts">CONTACTS</option>
            <option value="groups">GROUPS</option>
            <option value="find">FIND</option>
          </select>
          <button
            type="submit"
            disabled={remoteLoading || !remoteTarget.trim() || (remoteKind === 'find' && !remoteFilter.trim())}
            class="px-4 py-2 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 cursor-pointer"
          >
            {remoteLoading ? 'Querying...' : 'Query DTN'}
          </button>
          {remoteKind === 'find' && (
            <input
              type="text"
              aria-label="Atlas find filter"
              value={remoteFilter}
              onInput={(e) => setRemoteFilter((e.target as HTMLInputElement).value)}
              placeholder="Search callsign / alias / group..."
              class="sm:col-span-4 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
            />
          )}
        </form>

        {remoteError && <p role="alert" class="mt-3 text-xs text-rose-600">{remoteError}</p>}

        {remoteResult && (
          <div class="mt-4 space-y-3 border-t border-slate-200 dark:border-slate-700 pt-4">
            <div class="text-xs font-mono text-slate-700 dark:text-slate-200">
              Reply from <strong>{remoteResult.node_eid}</strong>
              {remoteResult.callsign ? ` (${remoteResult.callsign})` : ''}
              {remoteResult.grid ? ` [${remoteResult.grid}]` : ''}
              {remoteResult.truncated ? ' [TRUNCATED]' : ''}
            </div>
            {renderSnapshotBody(remoteResult, false)}
          </div>
        )}
      </div>
    </div>
  );
}
