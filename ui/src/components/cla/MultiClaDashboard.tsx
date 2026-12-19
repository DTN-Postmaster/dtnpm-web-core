import { h } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { Icon, type IconName } from '../Icon';
import {
  ClaOverviewListResponse,
  ClaSummaryItem,
  ClaTelemetryItem,
  NodeLinkHealthSummary,
  canonicalClaAliases,
} from './types';
import { ClaStatusBadge } from './ClaStatusBadge';
import { ClaDetailTab } from './ClaDetailView';
import { formatPeerLabel, getPeerKey, isAbortableState } from './claHelpers';

interface PeerStatusInfo {
  address: string;
  status: 'connected' | 'disconnected' | 'connecting';
  last_attempt_at: string | null;
}

interface MultiClaDashboardProps {
  fallbackClas: Array<{ name: string; type: string; [key: string]: any }>;
  peerStatuses: Record<string, PeerStatusInfo>;
  telemetryByCla: Record<string, ClaTelemetryItem>;
  refreshTick?: number;
  canManageAdmin: boolean;
  onOpenCla: (name: string, tab: ClaDetailTab, options?: { openContact?: boolean }) => void;
  onNewCla: () => void;
  onForceConnectPeer: (claName: string, peerTarget: string) => Promise<void>;
  connectingPeer: string | null;
  connectMessage: { claName: string; success: boolean; text: string } | null;
  onDismissConnectMessage: () => void;
}

export function MultiClaDashboard({
  fallbackClas,
  peerStatuses,
  telemetryByCla,
  refreshTick = 0,
  canManageAdmin,
  onOpenCla,
  onNewCla,
  onForceConnectPeer,
  connectingPeer,
  connectMessage,
  onDismissConnectMessage,
}: MultiClaDashboardProps) {
  const [overview, setOverview] = useState<ClaOverviewListResponse | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'alerts_active'>('all');
  const [busyCla, setBusyCla] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchOverview = async () => {
    try {
      const res = await fetch('/api/v1/clas');
      if (res.ok) {
        const data: ClaOverviewListResponse = await res.json();
        if (Array.isArray(data.clas)) {
          setOverview(data);
        }
      }
    } catch {
      // Fallback to config.clas synthesis for offline mocked specs
    }
  };

  useEffect(() => {
    fetchOverview();
  }, [fallbackClas.length, refreshTick]);

  // Synthesize from config.clas when /api/v1/clas is not populated or mocked
  const synthesizedClas: ClaSummaryItem[] = fallbackClas.map((c) => {
    const anyConnected =
      Array.isArray(c.peers) &&
      c.peers.some((p: any) => {
        const key = typeof p === 'string' ? p : p.address || p.callsign || p['node-id'] || '';
        return peerStatuses[key]?.status === 'connected';
      });
    const state = anyConnected ? 'CONNECTED' : c.schedule ? 'IDLE_SCHEDULED' : 'IDLE_MANUAL';
    return {
      name: c.name,
      cla_type: c.type,
      enabled: c.enabled ?? true,
      unidirectional: (c.type || '').toLowerCase() === 'hqfbp',
      effective_aliases: canonicalClaAliases(c.type || '', c.aliases || []),
      configured_aliases: c.aliases || [],
      state,
      active_peer: null,
      error_detail: null,
      window: {
        mode: c.schedule ? 'scheduled' : 'manual',
        suspended: false,
        draining: false,
        active_peer: null,
        remaining_sec: null,
        grace_remaining_sec: null,
        next_window_utc: null,
      },
      modem_process: { managed: false, running: false, pid: null, last_exit: null },
      ptt: { state: 'UNKNOWN', tx_continuous_sec: 0, tot_warning_sec: 60, tot_exceeded: false },
      cat: {
        configured: false,
        online: false,
        sampled_at_ms: null,
        s_meter: null,
        rssi_dbm: null,
        freq_hz: null,
        mode: null,
        ptt_tx: null,
        error: null,
      },
      tnc: {
        online: true,
        sampled_at_ms: null,
        protocol: c.type || '',
        snr_db: null,
        bandwidth_hz: c.bandwidth ?? null,
        phy_rate_bps: null,
        tx_frames: 0,
        rx_frames: 0,
        retries: 0,
        ltp_turnaround: null,
        hqfbp_burst: null,
        kiss_hw: null,
        last_error: null,
      },
      queue: {
        queued_bundles: 0,
        queued_bytes: 0,
        min_ttl_sec: null,
        high_queue_warning: false,
        in_flight: null,
      },
      recommended_quick_action: anyConnected ? 'abort' : 'open_window',
      config: c,
    };
  });

  const recommendedForState = (
    st: ClaSummaryItem['state'],
    modemManaged?: boolean,
  ): ClaSummaryItem['recommended_quick_action'] => {
    if (isAbortableState(st) || st === 'MODEM_STARTING') {
      return 'abort';
    }
    if (st === 'PAUSED_BY_USER') return 'resume';
    if (st === 'DISABLED') return 'enable';
    if (st === 'ERROR') return modemManaged ? 'restart_modem' : 'open_window';
    return 'open_window';
  };

  const baseClas = overview !== null ? overview.clas : synthesizedClas;
  const enrichedClas = baseClas.map((item) => {
    const tel = telemetryByCla[item.name];
    if (!tel) return item;
    return {
      ...item,
      state: tel.state,
      active_peer: tel.active_peer,
      ptt: tel.ptt,
      cat: tel.cat,
      tnc: tel.tnc,
      queue: tel.queue,
      recommended_quick_action: recommendedForState(tel.state, item.modem_process?.managed),
    };
  });

  // Sort by operational priority
  const sortedClas = [...enrichedClas].sort((a, b) => {
    const rank = (x: ClaSummaryItem) => {
      if (x.state === 'ERROR') return 0;
      if (x.state === 'CONNECTED' && x.ptt.state === 'TX') return 1;
      if (x.state === 'CONNECTED') return 2;
      if (x.state === 'DRAINING') return 3;
      if (x.state === 'CONNECTING') return 4;
      if (x.queue.high_queue_warning) return 5;
      return 6;
    };
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    return b.queue.queued_bundles - a.queue.queued_bundles;
  });

  const filteredClas =
    filterMode === 'alerts_active'
      ? sortedClas.filter(
          (c) =>
            c.state === 'ERROR' ||
            c.state === 'CONNECTED' ||
            c.state === 'CONNECTING' ||
            c.state === 'DRAINING' ||
            c.queue.high_queue_warning,
        )
      : sortedClas;

  const nodeSummary: NodeLinkHealthSummary = {
    active_count: enrichedClas.filter((c) =>
      ['LISTENING', 'CONNECTING', 'CONNECTED', 'DRAINING'].includes(c.state),
    ).length,
    scheduled_idle_count: enrichedClas.filter((c) => c.state === 'IDLE_SCHEDULED').length,
    error_count: enrichedClas.filter((c) => c.state === 'ERROR').length,
    total_queued_bundles: enrichedClas.reduce((acc, c) => acc + c.queue.queued_bundles, 0),
  };

  const triggerQuickAction = async (cla: ClaSummaryItem) => {
    const isOpenWindowAction =
      cla.recommended_quick_action !== 'abort' &&
      cla.recommended_quick_action !== 'restart_modem' &&
      cla.recommended_quick_action !== 'resume' &&
      cla.recommended_quick_action !== 'enable';
    const requiresPeerPrompt = !(
      cla.unidirectional || (cla.cla_type || '').toLowerCase() === 'hqfbp'
    );
    if (isOpenWindowAction && requiresPeerPrompt) {
      onOpenCla(cla.name, 'live', { openContact: true });
      return;
    }
    if (
      cla.recommended_quick_action === 'abort' &&
      (cla.queue.in_flight?.progress_pct ?? 0) > 0 &&
      !window.confirm(
        `Abort active transfer (${cla.queue.in_flight?.progress_pct}%) on '${cla.name}' and pause scheduled windows?`,
      )
    ) {
      return;
    }
    try {
      setBusyCla(cla.name);
      setActionError(null);
      let res: Response;
      if (cla.recommended_quick_action === 'abort') {
        res = await fetch(`/api/v1/clas/${encodeURIComponent(cla.name)}/abort`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force: true }),
        });
      } else if (cla.recommended_quick_action === 'restart_modem') {
        res = await fetch(`/api/v1/clas/${encodeURIComponent(cla.name)}/restart-modem`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
      } else if (cla.recommended_quick_action === 'resume') {
        res = await fetch(`/api/v1/clas/${encodeURIComponent(cla.name)}/resume`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
      } else if (cla.recommended_quick_action === 'enable') {
        res = await fetch(`/api/v1/clas/${encodeURIComponent(cla.name)}/enable`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
      } else {
        res = await fetch(`/api/v1/clas/${encodeURIComponent(cla.name)}/open-window`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ duration_sec: 180, until_drained: true }),
        });
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setActionError(errData.error || `Action failed on '${cla.name}' (HTTP ${res.status})`);
      }
      await fetchOverview();
    } catch (e: any) {
      setActionError(e?.message || `Action failed on '${cla.name}'`);
    } finally {
      setBusyCla(null);
    }
  };

  return (
    <div class="bg-white dark:bg-slate-800 p-5 sm:p-6 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 space-y-5">
      {actionError && (
        <div
          role="alert"
          class="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-700 text-red-900 dark:text-red-200 text-xs font-medium flex items-center justify-between"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            class="ml-3 font-bold cursor-pointer hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}
      {/* Header & Health Summary */}
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700 pb-4">
        <div class="flex items-center space-x-2">
          <Icon name="radio" size={18} className="text-slate-500 dark:text-slate-400" />
          <h3 class="text-base font-bold text-slate-900 dark:text-white">
            Convergence Layer Adapters (CLAs)
          </h3>
          <span class="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
            {enrichedClas.length} configured
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 font-semibold border border-emerald-200 dark:border-emerald-800">
            <span class="inline-flex items-center gap-1"><Icon name="check" size={13} /> {nodeSummary.active_count} Online</span>
          </span>
          <span class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 font-semibold border border-slate-200 dark:border-slate-700">
            ◷ {nodeSummary.scheduled_idle_count} Idle (Cron)
          </span>
          {nodeSummary.error_count > 0 && (
            <span class="px-2.5 py-1 rounded-lg bg-red-100 dark:bg-red-950 text-red-900 dark:text-red-200 font-bold border border-red-300 dark:border-red-700">
              <span class="inline-flex items-center gap-1"><Icon name="alert-triangle" size={13} /> {nodeSummary.error_count} Link Error</span>
            </span>
          )}
          <span class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 font-mono">
            Queue: {nodeSummary.total_queued_bundles} bdl
          </span>
        </div>
      </div>

      {/* Filter & New CLA Bar */}
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2 text-xs">
          <button
            type="button"
            aria-pressed={filterMode === 'all'}
            onClick={() => setFilterMode('all')}
            class={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 ${
              filterMode === 'all'
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'
            }`}
          >
            All ({enrichedClas.length})
          </button>
          <button
            type="button"
            aria-pressed={filterMode === 'alerts_active'}
            onClick={() => setFilterMode('alerts_active')}
            class={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 ${
              filterMode === 'alerts_active'
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'
            }`}
          >
            Alerts / Active Only
          </button>
        </div>

        {canManageAdmin && (
          <button
            type="button"
            onClick={onNewCla}
            class="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition cursor-pointer"
          >
            + New CLA
          </button>
        )}
      </div>

      {/* CLA Cards / Rows */}
      {filteredClas.length === 0 ? (
        <p class="text-sm text-slate-500 dark:text-slate-400 italic">No CLAs match the current filter.</p>
      ) : (
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredClas.map((cla) => {
            const rawCfg = cla.config || {};
            const quickIcon: IconName =
              cla.recommended_quick_action === 'abort'
                ? 'square'
                : cla.recommended_quick_action === 'restart_modem'
                ? 'refresh-cw'
                : cla.recommended_quick_action === 'resume' ||
                    cla.recommended_quick_action === 'enable'
                ? 'play'
                : 'zap';
            const quickLabel =
              cla.recommended_quick_action === 'abort'
                ? 'Abort'
                : cla.recommended_quick_action === 'restart_modem'
                ? 'Restart'
                : cla.recommended_quick_action === 'resume'
                ? 'Resume'
                : cla.recommended_quick_action === 'enable'
                ? 'Enable'
                : 'Open';

            return (
              <div
                key={cla.name}
                class="border border-slate-200 dark:border-slate-700 rounded-xl p-4 bg-slate-50/50 dark:bg-slate-800/50 hover:border-emerald-500/50 transition space-y-3"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="font-bold text-sm text-slate-900 dark:text-white font-mono">
                      {cla.name}
                    </span>
                    <span class="px-2 py-0.5 text-[11px] rounded-md bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 font-semibold uppercase">
                      {cla.cla_type}
                    </span>
                  </div>
                  <ClaStatusBadge state={cla.state} activePeer={cla.active_peer} compact />
                </div>

                {/* Effective APRS Alias Chips */}
                <div class="flex flex-wrap gap-1">
                  {cla.effective_aliases.map((a) => (
                    <span
                      key={a}
                      class="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200"
                    >
                      {a}
                    </span>
                  ))}
                  {cla.queue.high_queue_warning && (
                    <span class="px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-900 border border-amber-300">
                      <span class="inline-flex items-center gap-1"><Icon name="alert-triangle" size={12} /> High Queue ({cla.queue.queued_bundles} bdl)</span>
                    </span>
                  )}
                </div>

                {/* Transport & Signal summary */}
                <div class="text-xs space-y-1 font-mono text-slate-600 dark:text-slate-300">
                  {rawCfg['control-addr'] && (
                    <div>
                      Control Port:{' '}
                      <span class="text-emerald-600 dark:text-emerald-400">{rawCfg['control-addr']}</span>
                    </div>
                  )}
                  {rawCfg['data-addr'] && (
                    <div>
                      Data Port:{' '}
                      <span class="text-emerald-600 dark:text-emerald-400">{rawCfg['data-addr']}</span>
                    </div>
                  )}
                  {rawCfg.bandwidth != null && <div>Bandwidth: {rawCfg.bandwidth} Hz</div>}
                  {rawCfg.address && <div>Bind Address: {rawCfg.address}</div>}
                  {rawCfg['engine-id'] != null && <div>LTP Engine ID: {rawCfg['engine-id']}</div>}
                  {cla.cat.s_meter && (
                    <div>
                      Signal: {cla.cat.s_meter} ({cla.cat.rssi_dbm} dBm)
                    </div>
                  )}
                  {cla.window.next_window_utc && (
                    <div>Next Window (UTC): {cla.window.next_window_utc}</div>
                  )}
                  {cla.error_detail && (
                    <div class="text-red-700 dark:text-red-400 font-semibold">{cla.error_detail}</div>
                  )}
                </div>

                {/* Quick Actions */}
                <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                  <div class="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenCla(cla.name, 'live')}
                      class="px-3 py-1.5 min-h-11 sm:min-h-0 text-xs font-bold rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 text-white cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
                    >
                      Live Cockpit
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenCla(cla.name, 'config')}
                      class="px-2.5 py-1.5 min-h-11 sm:min-h-0 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
                    >
                      Config
                    </button>
                  </div>

                  {canManageAdmin && (
                    <button
                      type="button"
                      disabled={busyCla === cla.name}
                      onClick={() => triggerQuickAction(cla)}
                      class={`px-3 py-1.5 min-h-11 sm:min-h-0 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 ${
                        cla.recommended_quick_action === 'abort'
                          ? 'bg-red-700 hover:bg-red-800 text-white'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      }`}
                    >
                      <span class="inline-flex items-center gap-1"><Icon name={quickIcon} size={13} /> {quickLabel}</span>
                    </button>
                  )}
                </div>

                {/* Compact Configured Peers list (keeps legacy station-overview.spec.ts parity) */}
                {Array.isArray(rawCfg.peers) && rawCfg.peers.length > 0 && (
                  <div class="pt-2 border-t border-slate-200 dark:border-slate-700 text-xs">
                    {connectMessage && connectMessage.claName === cla.name && (
                      <div
                        class={`mb-2 p-2 rounded-lg text-xs font-medium border flex items-center justify-between ${
                          connectMessage.success
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 text-emerald-800 dark:text-emerald-300'
                            : 'bg-red-50 dark:bg-red-950/60 border-red-300 text-red-800 dark:text-red-300'
                        }`}
                      >
                        <span>
                          <span class="inline-flex items-center gap-1"><Icon name={connectMessage.success ? 'check' : 'alert-triangle'} size={13} /> {connectMessage.text}</span>
                        </span>
                        <button
                          type="button"
                          onClick={onDismissConnectMessage}
                          class="text-xs hover:underline ml-2 cursor-pointer"
                        >
                          <Icon name="x" size={13} />
                        </button>
                      </div>
                    )}
                    <div class="divide-y divide-slate-200/80 dark:divide-slate-700/80">
                      {rawCfg.peers.map((peer: any, idx: number) => {
                        const peerTarget =
                          typeof peer === 'string'
                            ? peer
                            : peer.address ||
                              peer.callsign ||
                              peer['node-id'] ||
                              (peer.engine_id !== undefined ? String(peer.engine_id) : '');
                        const isConnecting = connectingPeer === peerTarget;
                        const statusObj =
                          peerStatuses[peerTarget] ||
                          (typeof peer === 'string' ? peerStatuses[peer] : undefined);
                        const status = statusObj?.status || 'disconnected';
                        return (
                          <div
                            key={getPeerKey(peer, idx)}
                            class="py-1.5 flex items-center justify-between font-mono text-[11px]"
                          >
                            <span class="font-semibold text-slate-800 dark:text-slate-200">
                              {formatPeerLabel(peer)}
                            </span>
                            <div class="flex items-center gap-2">
                              <span
                                class={`px-2 py-0.5 rounded flex items-center gap-1 ${
                                  status === 'connected'
                                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    : status === 'connecting'
                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                    : 'bg-slate-200/70 text-slate-600 dark:bg-slate-700/70 dark:text-slate-300'
                                }`}
                              >
                                <span
                                  class={`w-2 h-2 rounded-full ${
                                    status === 'connected'
                                      ? 'bg-emerald-500'
                                      : status === 'connecting'
                                      ? 'bg-amber-500'
                                      : 'bg-rose-500'
                                  }`}
                                  aria-hidden="true"
                                />
                                <span class="capitalize">{status}</span>
                              </span>
                              {canManageAdmin && (
                                <button
                                  type="button"
                                  onClick={() => onForceConnectPeer(cla.name, peerTarget)}
                                  disabled={isConnecting}
                                  class="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-300 cursor-pointer disabled:opacity-50"
                                >
                                  <Icon
                                    name={isConnecting ? 'loader-2' : 'plug'}
                                    size={12}
                                    className={isConnecting ? 'animate-spin' : ''}
                                  />{' '}
                                  <span>{isConnecting ? 'Connecting...' : 'Connect'}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
