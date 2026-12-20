import { h } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { Icon } from '../Icon';
import { ScheduleConfigEditor, ScheduleValue } from './ScheduleConfigEditor';
import { deriveLtpEngineIdFromEid } from './ltpEngineId';

interface ClaPeersScheduleTabProps {
  draft: Record<string, any>;
  onChange: (next: Record<string, any>) => void;
  nextWindowsUtc: string[];
  canManageAdmin: boolean;
  onCallNow?: (peerCallsign: string) => Promise<void>;
}

export function ClaPeersScheduleTab({
  draft,
  onChange,
  nextWindowsUtc,
  canManageAdmin,
  onCallNow,
}: ClaPeersScheduleTabProps) {
  const claType = (draft.type || '').toLowerCase();
  const isFileCla = claType === 'file-cla' || claType === 'file';
  const peers: any[] = Array.isArray(draft.peers) ? draft.peers : [];
  const filePeersMap: Record<string, string> =
    isFileCla && draft.peers && typeof draft.peers === 'object' && !Array.isArray(draft.peers)
      ? draft.peers
      : {};
  const [callingPeer, setCallingPeer] = useState<string | null>(null);
  const nextRowIdRef = useRef(1);
  const autoEngineIdRowsRef = useRef<Set<string>>(new Set());
  const peerRowIdsRef = useRef<string[]>([]);
  while (peerRowIdsRef.current.length < peers.length) {
    peerRowIdsRef.current.push(`peer-${nextRowIdRef.current++}`);
  }
  if (peerRowIdsRef.current.length > peers.length) {
    const removed = peerRowIdsRef.current.slice(peers.length);
    for (const key of removed) {
      autoEngineIdRowsRef.current.delete(key);
    }
    peerRowIdsRef.current = peerRowIdsRef.current.slice(0, peers.length);
  }
  const lastEmittedPeersRef = useRef<string>('');
  const [dupEidError, setDupEidError] = useState<string | null>(null);
  const [fileRows, setFileRows] = useState<Array<{ rowId: string; eid: string; dir: string }>>(() =>
    Object.entries(filePeersMap).map(([eid, dir]) => ({
      rowId: `fcla-${nextRowIdRef.current++}`,
      eid,
      dir: String(dir ?? ''),
    })),
  );

  useEffect(() => {
    if (!isFileCla) return;
    const serialized = JSON.stringify(filePeersMap);
    if (serialized !== lastEmittedPeersRef.current) {
      lastEmittedPeersRef.current = serialized;
      setDupEidError(null);
      setFileRows(
        Object.entries(filePeersMap).map(([eid, dir]) => ({
          rowId: `fcla-${nextRowIdRef.current++}`,
          eid,
          dir: String(dir ?? ''),
        })),
      );
    }
  }, [isFileCla, draft.peers]);

  const commitFileRows = (rows: Array<{ rowId: string; eid: string; dir: string }>) => {
    setFileRows(rows);
    const seen = new Set<string>();
    let dup: string | null = null;
    const nextMap: Record<string, string> = {};
    for (const r of rows) {
      if (r.eid && seen.has(r.eid)) {
        dup = `Duplicate peer EID "${r.eid}"`;
      } else {
        seen.add(r.eid);
        nextMap[r.eid] = r.dir;
      }
    }
    setDupEidError(dup);
    lastEmittedPeersRef.current = JSON.stringify(nextMap);
    onChange({ ...draft, peers: nextMap });
  };

  const updatePeers = (nextPeers: any[]) => {
    onChange({ ...draft, peers: nextPeers });
  };

  const handleAddPeer = () => {
    if (isFileCla) {
      let idx = 1;
      const existing = new Set(fileRows.map((r) => r.eid));
      while (existing.has(`dtn://peer${idx}/`)) {
        idx++;
      }
      const newEid = `dtn://peer${idx}/`;
      const newDir = `/var/spool/dtn/peer${idx}/in`;
      commitFileRows([
        ...fileRows,
        { rowId: `fcla-${nextRowIdRef.current++}`, eid: newEid, dir: newDir },
      ]);
      return;
    }
    if (claType === 'tcpclv4' || claType === 'tcpcl') {
      peerRowIdsRef.current.push(`peer-${nextRowIdRef.current++}`);
      updatePeers([...peers, '44.27.131.233:4556']);
    } else if (claType === 'ltp') {
      peerRowIdsRef.current.push(`peer-${nextRowIdRef.current++}`);
      updatePeers([...peers, { 'node-id': '' }]);
    } else {
      peerRowIdsRef.current.push(`peer-${nextRowIdRef.current++}`);
      updatePeers([...peers, { callsign: 'STATB', 'node-id': null, schedule: null }]);
    }
  };

  const handleRemovePeer = (idx: number) => {
    const [removedKey] = peerRowIdsRef.current.splice(idx, 1);
    if (removedKey) {
      autoEngineIdRowsRef.current.delete(removedKey);
    }
    updatePeers(peers.filter((_, i) => i !== idx));
  };

  const triggerCallNow = async (callsign: string) => {
    if (!onCallNow) return;
    try {
      setCallingPeer(callsign);
      await onCallNow(callsign);
    } finally {
      setCallingPeer(null);
    }
  };

  return (
    <div class="space-y-6">
      {/* Global CLA Schedule */}
      <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="text-sm font-bold text-slate-900 dark:text-white">
              Global CLA Contact Schedule
            </h3>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              Applies to the CLA as a whole (Mercury ARQ can also override per peer below).
            </p>
          </div>
        </div>
        <ScheduleConfigEditor
          value={(draft.schedule as ScheduleValue) || null}
          onChange={(sched) => onChange({ ...draft, schedule: sched })}
          nextWindowsUtc={nextWindowsUtc}
          disabled={!canManageAdmin}
        />
      </div>

      {/* Peers Table */}
      <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="text-sm font-bold text-slate-900 dark:text-white">
              Configured Peers ({isFileCla ? fileRows.length : peers.length})
            </h3>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              Peer additions and removals remain editable even during an active session.
            </p>
          </div>
          {canManageAdmin && (
            <button
              type="button"
              onClick={handleAddPeer}
              class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition cursor-pointer"
            >
              + Add Peer
            </button>
          )}
        </div>

        {isFileCla ? (
          fileRows.length === 0 ? (
            <p class="text-xs text-slate-500 dark:text-slate-400">
              No peer spool directories configured.
            </p>
          ) : (
            <div class="divide-y divide-slate-200 dark:divide-slate-700">
              {dupEidError && (
                <p role="alert" class="pb-2 text-xs font-semibold text-red-700 dark:text-red-400">
                  {dupEidError}
                </p>
              )}
              {fileRows.map((row, rIdx) => (
                <div
                  key={row.rowId}
                  class="grid grid-cols-1 sm:grid-cols-5 gap-2 items-center py-3 first:pt-0 last:pb-0"
                >
                  <input
                    type="text"
                    aria-label="Peer EID"
                    disabled={!canManageAdmin}
                    value={row.eid}
                    onInput={(e) => {
                      const nextKey = (e.target as HTMLInputElement).value;
                      commitFileRows(
                        fileRows.map((r, i) => (i === rIdx ? { ...r, eid: nextKey } : r)),
                      );
                    }}
                    class="sm:col-span-2 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
                  />
                  <input
                    type="text"
                    aria-label="Peer Spool Directory"
                    disabled={!canManageAdmin}
                    value={row.dir}
                    onInput={(e) => {
                      const nextDir = (e.target as HTMLInputElement).value;
                      commitFileRows(
                        fileRows.map((r, i) => (i === rIdx ? { ...r, dir: nextDir } : r)),
                      );
                    }}
                    class="sm:col-span-2 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
                  />
                  {canManageAdmin && (
                    <button
                      type="button"
                      onClick={() => commitFileRows(fileRows.filter((_, i) => i !== rIdx))}
                      class="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
          )
        ) : peers.length === 0 ? (
          <p class="text-xs text-slate-500 dark:text-slate-400 italic">
            No static peers configured.
          </p>
        ) : (
          <div class="divide-y divide-slate-200 dark:divide-slate-700">
            {peers.map((peer, idx) => {
              const rowKey = peerRowIdsRef.current[idx] || `peer-${idx}`;
              if (claType === 'tcpclv4' || claType === 'tcpcl') {
                const addr = typeof peer === 'string' ? peer : peer.address || '';
                return (
                  <div
                    key={rowKey}
                    class="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <input
                      type="text"
                      aria-label="TCPCLv4 Peer Address"
                      disabled={!canManageAdmin}
                      value={addr}
                      onInput={(e) => {
                        const next = [...peers];
                        next[idx] = (e.target as HTMLInputElement).value;
                        updatePeers(next);
                      }}
                      placeholder="44.27.131.233:4556"
                      class="flex-1 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                    {canManageAdmin && (
                      <button
                        type="button"
                        onClick={() => handleRemovePeer(idx)}
                        class="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                );
              }

              if (claType === 'ltp') {
                return (
                  <div
                    key={rowKey}
                    class="grid grid-cols-1 sm:grid-cols-3 gap-3 py-3 first:pt-0 last:pb-0 items-end"
                  >
                    <div>
                      <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                        <span>Remote Engine ID</span>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          disabled={!canManageAdmin}
                          value={peer['engine-id'] ?? ''}
                          placeholder="Auto from EID"
                          onInput={(e) => {
                            autoEngineIdRowsRef.current.delete(rowKey);
                            const raw = (e.target as HTMLInputElement).value.trim();
                            const next = [...peers];
                            if (!raw) {
                              const updated = { ...peer };
                              delete updated['engine-id'];
                              next[idx] = updated;
                              updatePeers(next);
                              return;
                            }
                            const n = Number(raw);
                            if (Number.isSafeInteger(n) && n >= 0) {
                              next[idx] = { ...peer, 'engine-id': n };
                              updatePeers(next);
                            }
                          }}
                          class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
                        />
                      </label>
                    </div>
                    <div>
                      <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                        <span>BPv7 Node ID</span>
                        <input
                          type="text"
                          disabled={!canManageAdmin}
                          value={peer['node-id'] || ''}
                          onInput={(e) => {
                            const newNodeId = (e.target as HTMLInputElement).value;
                            const updated: Record<string, any> = {
                              ...peer,
                              'node-id': newNodeId,
                            };
                            const isEmpty =
                              peer['engine-id'] === undefined ||
                              peer['engine-id'] === null ||
                              peer['engine-id'] === '';
                            const isAuto = autoEngineIdRowsRef.current.has(rowKey);
                            if (isEmpty || isAuto) {
                              const derived = deriveLtpEngineIdFromEid(newNodeId);
                              if (derived !== null) {
                                updated['engine-id'] = derived;
                                autoEngineIdRowsRef.current.add(rowKey);
                              } else if (isAuto) {
                                delete updated['engine-id'];
                                autoEngineIdRowsRef.current.delete(rowKey);
                              }
                            }
                            const next = [...peers];
                            next[idx] = updated;
                            updatePeers(next);
                          }}
                          placeholder="dtn://statb.ampr.org/"
                          class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
                        />
                      </label>
                    </div>
                    <div class="flex justify-end">
                      {canManageAdmin && (
                        <button
                          type="button"
                          onClick={() => handleRemovePeer(idx)}
                          class="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-red-700 dark:text-red-400 hover:bg-red-50 cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              // Mercury ARQ or HQFBP peer
              const callsign = (peer.callsign || '').toUpperCase();
              const derivedNodeId = callsign
                ? `dtn://${callsign.toLowerCase()}/`
                : 'dtn://callsign/';

              return (
                <div
                  key={rowKey}
                  class="py-3.5 first:pt-0 last:pb-0 space-y-3"
                >
                  <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div>
                      <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                        <span>Peer Callsign</span>
                        <input
                          type="text"
                          disabled={!canManageAdmin}
                          value={peer.callsign || ''}
                          onInput={(e) => {
                            const next = [...peers];
                            next[idx] = {
                              ...peer,
                              callsign: (e.target as HTMLInputElement).value.toUpperCase(),
                            };
                            updatePeers(next);
                          }}
                          placeholder="STATB"
                          class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal uppercase rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
                        />
                      </label>
                    </div>
                    <div>
                      <label class="block text-[11px] font-semibold text-slate-500 mb-1">
                        <span>Node ID (optional)</span>
                        <input
                          type="text"
                          disabled={!canManageAdmin}
                          value={peer['node-id'] || ''}
                          onInput={(e) => {
                            const next = [...peers];
                            next[idx] = {
                              ...peer,
                              'node-id': (e.target as HTMLInputElement).value || null,
                            };
                            updatePeers(next);
                          }}
                          placeholder={derivedNodeId}
                          class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 placeholder:text-slate-400"
                        />
                      </label>
                    </div>
                    <div class="flex items-center justify-end gap-2">
                      {canManageAdmin && (claType === 'mercury-arq' || claType === 'mercury') && onCallNow && callsign && (
                        <button
                          type="button"
                          disabled={callingPeer === callsign}
                          onClick={() => triggerCallNow(callsign)}
                          class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition cursor-pointer disabled:opacity-50"
                        >
                          {callingPeer === callsign ? 'Calling...' : <span class="inline-flex items-center gap-1"><Icon name="zap" size={13} /> Call Now</span>}
                        </button>
                      )}
                      {canManageAdmin && (
                        <button
                          type="button"
                          onClick={() => handleRemovePeer(idx)}
                          class="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-red-700 dark:text-red-400 hover:bg-red-50 cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>

                  {(claType === 'mercury-arq' || claType === 'mercury') && (
                    <div class="pt-2 border-t border-slate-200 dark:border-slate-700/70">
                      <div class="text-[11px] font-semibold text-slate-500 mb-1.5">
                        Per-Peer Schedule Override
                      </div>
                      <ScheduleConfigEditor
                        compact
                        value={(peer.schedule as ScheduleValue) || null}
                        onChange={(sched) => {
                          const next = [...peers];
                          next[idx] = { ...peer, schedule: sched };
                          updatePeers(next);
                        }}
                        disabled={!canManageAdmin}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
