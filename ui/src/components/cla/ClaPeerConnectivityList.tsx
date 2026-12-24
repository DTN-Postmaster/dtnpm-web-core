import { h } from 'preact';
import { Icon } from '../Icon';
import { PeerStatusPill } from './ClaStatusBadge';
import { ClaOperationalState, ManagedPeerEntryDto } from './types';
import { formatPeerLabel, getPeerKey, resolvePeerTarget, findFallbackStatus } from './claHelpers';
import { formatMmSs } from '../../utils/telemetryGuards';

export interface PeerStatusFallbackInfo {
  address: string;
  status: 'connected' | 'disconnected' | 'connecting';
  last_attempt_at: string | null;
}

export interface ClaPeerConnectivityListProps {
  claName: string;
  claState: ClaOperationalState;
  configuredPeers?: any[];
  runtimePeers?: ManagedPeerEntryDto[];
  peerStatuses?: Record<string, PeerStatusFallbackInfo>;
  activePeer?: string | null;
  mode: 'compact' | 'detailed';
  stale?: boolean;
  canManageAdmin: boolean;
  connectingPeer?: string | null;
  busyPeer?: string | null;
  connectMessage?: { claName: string; success: boolean; text: string } | null;
  onDismissConnectMessage?: () => void;
  onConnectPeer?: (peerTarget: string) => void | Promise<void>;
  onPeerAction?: (peerTarget: string, action: 'pause' | 'resume') => void | Promise<void>;
  emptyMessage?: string;
}

interface MergedPeerRow {
  key: string;
  target: string;
  label: string;
  isAdHoc: boolean;
  enabled: boolean;
  pausedByUser: boolean;
  status: 'connected' | 'disconnected' | 'connecting';
  lastAttemptAt: string | null;
  retryAttempt: number;
  nextRetryInSec: number | null;
  lastError: string | null;
  connectedSinceMs: number | null;
}

function findRuntimePeer(
  runtimePeers: ManagedPeerEntryDto[],
  target: string,
): ManagedPeerEntryDto | undefined {
  const lower = target.toLowerCase();
  return runtimePeers.find((p) => p.id.toLowerCase() === lower);
}

function ConnectMessageBanner({
  connectMessage,
  compact,
  onDismiss,
}: {
  connectMessage: { claName: string; success: boolean; text: string };
  compact: boolean;
  onDismiss?: () => void;
}) {
  return (
    <div
      role={connectMessage.success ? 'status' : 'alert'}
      class={`${compact ? 'mb-2 p-2 rounded-lg' : 'p-2.5 rounded-xl'} text-xs font-medium border flex items-center justify-between ${
        connectMessage.success
          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 text-emerald-800 dark:text-emerald-200'
          : 'bg-red-50 dark:bg-red-950/60 border-red-300 text-red-800 dark:text-red-200'
      }`}
    >
      <span class="inline-flex items-center gap-1.5">
        <Icon name={connectMessage.success ? 'check' : 'alert-triangle'} size={compact ? 13 : 14} />{' '}
        {connectMessage.text}
      </span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss peer message"
          class="text-xs hover:underline ml-2 cursor-pointer"
        >
          <Icon name="x" size={compact ? 13 : 14} />
        </button>
      )}
    </div>
  );
}

export function ClaPeerConnectivityList({
  claName,
  claState,
  configuredPeers = [],
  runtimePeers = [],
  peerStatuses,
  activePeer = null,
  mode,
  stale = false,
  canManageAdmin,
  connectingPeer = null,
  busyPeer = null,
  connectMessage = null,
  onDismissConnectMessage,
  onConnectPeer,
  onPeerAction,
  emptyMessage,
}: ClaPeerConnectivityListProps) {
  const merged: MergedPeerRow[] = [];
  const seenTargets = new Set<string>();

  configuredPeers.forEach((peer, idx) => {
    const target = resolvePeerTarget(peer);
    const norm = target.toLowerCase();
    if (norm) seenTargets.add(norm);
    const rt = target ? findRuntimePeer(runtimePeers, target) : undefined;
    const fb = target ? findFallbackStatus(peerStatuses, target) : undefined;
    const cfgEnabled =
      typeof peer === 'object' && peer !== null && typeof peer.enabled === 'boolean'
        ? peer.enabled
        : true;
    const status = rt?.status ?? fb?.status ?? 'disconnected';
    merged.push({
      key: getPeerKey(peer, idx),
      target,
      label: formatPeerLabel(peer),
      isAdHoc: false,
      enabled: rt?.enabled ?? cfgEnabled,
      pausedByUser: rt?.paused_by_user ?? false,
      status,
      lastAttemptAt: rt?.last_attempt_at ?? fb?.last_attempt_at ?? null,
      retryAttempt: rt?.retry_attempt ?? 0,
      nextRetryInSec: rt?.next_retry_in_sec ?? null,
      lastError: rt?.last_error ?? null,
      connectedSinceMs: rt?.connected_since_ms ?? null,
    });
  });

  // Include runtime-tracked ad-hoc peers (e.g. from Open Contact Now)
  for (const rt of runtimePeers) {
    const norm = rt.id.toLowerCase();
    if (seenTargets.has(norm)) continue;
    seenTargets.add(norm);
    merged.push({
      key: `rt:${rt.id}`,
      target: rt.id,
      label: rt.id,
      isAdHoc: true,
      enabled: rt.enabled,
      pausedByUser: rt.paused_by_user,
      status: rt.status,
      lastAttemptAt: rt.last_attempt_at,
      retryAttempt: rt.retry_attempt ?? 0,
      nextRetryInSec: rt.next_retry_in_sec ?? null,
      lastError: rt.last_error ?? null,
      connectedSinceMs: rt.connected_since_ms ?? null,
    });
  }

  // Ensure an activePeer from CLA telemetry is visible even if runtimePeers was omitted
  if (activePeer && !seenTargets.has(activePeer.toLowerCase())) {
    const fb = findFallbackStatus(peerStatuses, activePeer);
    const derivedStatus: 'connected' | 'disconnected' | 'connecting' =
      fb?.status ??
      (claState === 'CONNECTED'
        ? 'connected'
        : claState === 'CONNECTING'
        ? 'connecting'
        : 'disconnected');
    merged.push({
      key: `active:${activePeer}`,
      target: activePeer,
      label: activePeer,
      isAdHoc: true,
      enabled: true,
      pausedByUser: false,
      status: derivedStatus,
      lastAttemptAt: fb?.last_attempt_at ?? null,
      retryAttempt: 0,
      nextRetryInSec: null,
      lastError: null,
      connectedSinceMs: null,
    });
  }

  const claSilenced = claState === 'DISABLED' || claState === 'PAUSED_BY_USER';

  if (mode === 'compact') {
    if (merged.length === 0) return null;
    return (
      <div class="pt-2 border-t border-slate-200 dark:border-slate-700 text-xs">
        {connectMessage && connectMessage.claName === claName && (
          <ConnectMessageBanner
            connectMessage={connectMessage}
            compact
            onDismiss={onDismissConnectMessage}
          />
        )}
        <div class="divide-y divide-slate-200/80 dark:divide-slate-700/80">
          {merged.map((row) => {
            const isConnecting =
              connectingPeer === row.target || busyPeer === row.target;
            return (
              <div
                key={row.key}
                class="py-1.5 flex items-center justify-between gap-2 font-mono text-[11px]"
              >
                <span class="font-semibold text-slate-800 dark:text-slate-200 truncate">
                  {row.label}
                </span>
                <div class="flex items-center gap-2 shrink-0">
                  <PeerStatusPill
                    status={row.status}
                    enabled={row.enabled}
                    pausedByUser={row.pausedByUser}
                    compact
                  />
                  {canManageAdmin && onConnectPeer && (
                    <button
                      type="button"
                      onClick={() => onConnectPeer(row.target)}
                      disabled={isConnecting || !row.enabled || claSilenced}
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
    );
  }

  // Detailed mode for Live Cockpit
  const connectedCount = merged.filter((r) => r.status === 'connected').length;

  return (
    <div class="bg-white dark:bg-slate-800 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Icon name="network" size={16} className="text-slate-500 dark:text-slate-400" />
          <h3 class="text-sm font-semibold text-slate-700 dark:text-slate-200">
            Peer Connectivity
          </h3>
        </div>
        {merged.length > 0 && (
          <span
            class={`px-2.5 py-0.5 text-xs font-mono font-semibold rounded-full border ${
              connectedCount > 0
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700'
                : 'bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700'
            }`}
          >
            {connectedCount}/{merged.length} Connected
          </span>
        )}
      </div>

      {connectMessage && connectMessage.claName === claName && (
        <ConnectMessageBanner
          connectMessage={connectMessage}
          compact={false}
          onDismiss={onDismissConnectMessage}
        />
      )}

      {merged.length === 0 ? (
        <p class="text-xs text-slate-500 dark:text-slate-400">
          {emptyMessage ? (
            emptyMessage
          ) : (
            <>
              No peers configured on this CLA. Use <strong>Open Contact Now</strong> to dial an
              ad-hoc peer, or add peers under <strong>Peers &amp; Schedule</strong>.
            </>
          )}
        </p>
      ) : (
        <div class={`divide-y divide-slate-200/80 dark:divide-slate-700/80 ${stale ? 'grayscale opacity-50' : ''}`}>
          {merged.map((row) => {
            const isConnecting =
              connectingPeer === row.target || busyPeer === row.target;
            const connectedDurationSec =
              row.status === 'connected' && row.connectedSinceMs != null
                ? Math.max(0, Math.floor((Date.now() - row.connectedSinceMs) / 1000))
                : null;

            return (
              <div
                key={row.key}
                class="py-2.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div class="min-w-0 space-y-0.5">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="font-mono font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                      {row.label}
                    </span>
                    {row.isAdHoc && (
                      <span class="px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200">
                        ad-hoc
                      </span>
                    )}
                    <PeerStatusPill
                      status={row.status}
                      enabled={row.enabled}
                      pausedByUser={row.pausedByUser}
                      retryAttempt={row.retryAttempt}
                      nextRetryInSec={row.nextRetryInSec}
                      stale={stale}
                    />
                  </div>
                  <div class="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {stale ? (
                      <span>Telemetry stale</span>
                    ) : row.lastError && row.status !== 'connected' ? (
                      <span class="text-red-700 dark:text-red-400 font-semibold">
                        Last error: {row.lastError}
                      </span>
                    ) : connectedDurationSec !== null ? (
                      <span>Up {formatMmSs(connectedDurationSec)}</span>
                    ) : row.lastAttemptAt ? (
                      <span>Last attempt: {row.lastAttemptAt}</span>
                    ) : (
                      <span>No contact attempts yet</span>
                    )}
                  </div>
                </div>

                {canManageAdmin && (
                  <div class="flex items-center gap-2 shrink-0">
                    {row.pausedByUser && row.enabled && !claSilenced && onPeerAction && (
                      <button
                        type="button"
                        disabled={isConnecting}
                        onClick={() => onPeerAction(row.target, 'resume')}
                        class="min-h-12 sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-lg border border-sky-400 text-sky-800 dark:text-sky-200 hover:bg-sky-50 dark:hover:bg-sky-950/50 cursor-pointer disabled:opacity-50"
                      >
                        <span class="inline-flex items-center gap-1">
                          <Icon name="play" size={12} /> Resume
                        </span>
                      </button>
                    )}

                    {row.enabled &&
                      !row.pausedByUser &&
                      !claSilenced &&
                      row.status === 'disconnected' &&
                      onConnectPeer && (
                        <button
                          type="button"
                          disabled={isConnecting}
                          onClick={() => onConnectPeer(row.target)}
                          class="min-h-12 sm:min-h-0 px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                        >
                          <span class="inline-flex items-center gap-1">
                            <Icon
                              name={isConnecting ? 'loader-2' : 'plug'}
                              size={12}
                              className={isConnecting ? 'animate-spin' : ''}
                            />
                            <span>{isConnecting ? 'Connecting...' : 'Connect'}</span>
                          </span>
                        </button>
                      )}

                    {row.enabled &&
                      !row.pausedByUser &&
                      !claSilenced &&
                      (row.status === 'connected' || row.status === 'connecting') &&
                      onPeerAction && (
                        <button
                          type="button"
                          disabled={isConnecting}
                          onClick={() => onPeerAction(row.target, 'pause')}
                          class="min-h-12 sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-400 text-amber-900 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer disabled:opacity-50"
                        >
                          <span class="inline-flex items-center gap-1">
                            <Icon name="pause" size={12} /> Pause
                          </span>
                        </button>
                      )}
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
