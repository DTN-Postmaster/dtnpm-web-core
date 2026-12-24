import { h } from 'preact';
import { useState, useEffect, useRef, useCallback } from 'preact/hooks';
import { Icon } from '../Icon';
import { ClaConsoleEntry, ClaDetailResponse, ClaTelemetryItem } from './types';
import { ClaStatusBadge, PttBadge } from './ClaStatusBadge';
import { ClaPeerConnectivityList, PeerStatusFallbackInfo } from './ClaPeerConnectivityList';
import { EspHardwareDrawer } from './EspHardwareDrawer';
import { formatMmSs, isTelemetryStale, isTotAlertActive } from '../../utils/telemetryGuards';
import { playChime } from '../../utils/audio';
import { formatAgeShort, AtlasHeardItem } from '../AtlasView';
import {
  extractConfiguredPeers,
  findFallbackStatus,
  getAliasField,
  getAprsGatewayEid,
  normalizeClaEngineType,
  postClaAction,
  resolvePeerTarget,
} from './claHelpers';

interface ClaLiveCockpitProps {
  detail: ClaDetailResponse;
  liveTelemetry: ClaTelemetryItem | null;
  lastTelemetryClientMs: number | null;
  subscribeClaConsole?: (cb: (entry: ClaConsoleEntry) => void) => () => void;
  sseStatus: 'connected' | 'disconnected' | 'connecting';
  canManageAdmin: boolean;
  onActionDone: () => void;
  onOpenCatLink: () => void;
  initialOpenContact?: boolean;
  onInitialOpenContactHandled?: () => void;
  peerStatuses?: Record<string, PeerStatusFallbackInfo>;
  onForceConnectPeer?: (claName: string, peerTarget: string) => Promise<void>;
  connectingPeer?: string | null;
  connectMessage?: { claName: string; success: boolean; text: string } | null;
  onDismissConnectMessage?: () => void;
}

export function ClaLiveCockpit({
  detail,
  liveTelemetry,
  lastTelemetryClientMs,
  subscribeClaConsole,
  sseStatus,
  canManageAdmin,
  onActionDone,
  onOpenCatLink,
  initialOpenContact = false,
  onInitialOpenContactHandled,
  peerStatuses,
  onForceConnectPeer,
  connectingPeer = null,
  connectMessage = null,
  onDismissConnectMessage,
}: ClaLiveCockpitProps) {
  const { summary, capabilities, queue_items, console_backlog } = detail;
  const state = liveTelemetry?.state ?? summary.state;
  const activePeer = liveTelemetry?.active_peer ?? summary.active_peer;
  const errorDetail = liveTelemetry?.error_detail ?? summary.error_detail;
  const windowStatus = liveTelemetry?.window ?? summary.window;
  const runtimePeers = liveTelemetry?.peers ?? summary.peers ?? [];
  const ptt = liveTelemetry?.ptt ?? summary.ptt;
  const cat = liveTelemetry?.cat ?? summary.cat;
  const tnc = liveTelemetry?.tnc ?? summary.tnc;
  const queue = liveTelemetry?.queue ?? summary.queue;
  const canonicalType = normalizeClaEngineType(summary.cla_type);
  const isBluetooth = canonicalType === 'cscl-bluetooth';
  const isAprs = canonicalType === 'aprs-kiss';
  const rawCfg = summary.config || {};

  // Isolated Stale Data Guard (> 3s): triggers re-render only when stale state or stale ageSec changes
  const mountClientMsRef = useRef<number>(Date.now());
  const [staleGuard, setStaleGuard] = useState<{ stale: boolean; ageSec: number }>(() =>
    isTelemetryStale(lastTelemetryClientMs, sseStatus, Date.now(), mountClientMsRef.current),
  );
  useEffect(() => {
    const compute = () => {
      const next = isTelemetryStale(
        lastTelemetryClientMs,
        sseStatus,
        Date.now(),
        mountClientMsRef.current,
      );
      setStaleGuard((prev) =>
        prev.stale === next.stale && (!next.stale || prev.ageSec === next.ageSec) ? prev : next,
      );
    };
    compute();
    const id = window.setInterval(compute, 250);
    return () => window.clearInterval(id);
  }, [lastTelemetryClientMs, sseStatus]);
  const { stale, ageSec } = staleGuard;
  const totActive = !stale && isTotAlertActive(ptt);

  // Audio chime on TOT exceedance
  const prevTotRef = useRef(false);
  useEffect(() => {
    if (totActive && !prevTotRef.current) {
      if (localStorage.getItem('dtn_sound_notifications') !== 'false') {
        playChime();
      }
    }
    prevTotRef.current = totActive;
  }, [totActive]);

  // Popovers & Console state
  const [openWindowOpen, setOpenWindowOpen] = useState(() =>
    Boolean(initialOpenContact && canManageAdmin),
  );
  useEffect(() => {
    if (initialOpenContact && canManageAdmin) {
      setOpenWindowOpen(true);
      onInitialOpenContactHandled?.();
    }
  }, [initialOpenContact, canManageAdmin, onInitialOpenContactHandled]);
  const [targetPeer, setTargetPeer] = useState<string>(() => {
    const peers = extractConfiguredPeers(summary.config?.peers);
    if (peers.length > 0) {
      return resolvePeerTarget(peers[0]);
    }
    return '';
  });
  const [heardPeers, setHeardPeers] = useState<AtlasHeardItem[]>([]);

  useEffect(() => {
    if (!openWindowOpen) return;
    let cancelled = false;
    fetch(`/api/v1/atlas?cla=${encodeURIComponent(summary.name)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.heard)) {
          setHeardPeers(data.heard);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [openWindowOpen, summary.name]);
  const [windowDurationInput, setWindowDurationInput] = useState<string>('10');

  const [abortConfirmOpen, setAbortConfirmOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [busyPeer, setBusyPeer] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [contactAttempt, setContactAttempt] = useState<{
    peer: string;
    durationSec: number;
    untilDrained: boolean;
    sawActive: boolean;
  } | null>(null);
  const [dismissedOutcome, setDismissedOutcome] = useState(false);

  // SetHardware drawer state
  const [espChannel, setEspChannel] = useState<number>(tnc.kiss_hw?.esp_status?.channel ?? 1);
  const [espPowerQdbm, setEspPowerQdbm] = useState<number>(
    tnc.kiss_hw?.esp_status?.tx_power_qdbm ?? 80,
  );
  const [espPhyRate, setEspPhyRate] = useState<string>(
    tnc.kiss_hw?.esp_status?.phy_rate ?? '1m',
  );
  const [kissTxDelay, setKissTxDelay] = useState<number>(25);
  const [asciiHwCmd, setAsciiHwCmd] = useState('');

  // Console state
  const [consoleLines, setConsoleLines] = useState<ClaConsoleEntry[]>(console_backlog);
  const [consoleFilter, setConsoleFilter] = useState('ALL');
  const [autoScroll, setAutoScroll] = useState(true);
  const [rawCmd, setRawCmd] = useState('');
  const [queueOpen, setQueueOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true,
  );
  const [consoleOpen, setConsoleOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true,
  );
  const consoleContainerRef = useRef<HTMLDivElement | null>(null);
  const abortDialogRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const clearedMaxIdRef = useRef(0);

  useEffect(() => {
    setConsoleLines((prev) => {
      const minId = clearedMaxIdRef.current;
      const byId = new Map<number, ClaConsoleEntry>();
      for (const l of console_backlog) {
        if (l.id > minId) byId.set(l.id, l);
      }
      for (const l of prev) {
        if (l.id > minId && !byId.has(l.id)) byId.set(l.id, l);
      }
      const merged = Array.from(byId.values()).sort((a, b) => a.id - b.id);
      return merged.length > 200 ? merged.slice(merged.length - 200) : merged;
    });
  }, [summary.name, console_backlog]);

  useEffect(() => {
    if (!subscribeClaConsole) return;
    return subscribeClaConsole((entry) => {
      if (entry.cla !== summary.name || entry.id <= clearedMaxIdRef.current) return;
      setConsoleLines((prev) => {
        if (prev.some((l) => l.id === entry.id)) return prev;
        const next = [...prev, entry];
        return next.length > 200 ? next.slice(next.length - 200) : next;
      });
    });
  }, [subscribeClaConsole, summary.name]);

  useEffect(() => {
    if (autoScroll && consoleContainerRef.current) {
      consoleContainerRef.current.scrollTop = consoleContainerRef.current.scrollHeight;
    }
  }, [consoleLines.length, autoScroll]);

  const callAction = useCallback(
    async (path: string, body?: any): Promise<boolean> => {
      try {
        setActionBusy(true);
        setActionMsg(null);
        const result = await postClaAction(summary.name, path, body);
        if (!result.ok) {
          setActionMsg({ ok: false, text: result.error });
          return false;
        }
        onActionDone();
        return true;
      } finally {
        setActionBusy(false);
      }
    },
    [summary.name, onActionDone],
  );

  const handleAbortClick = useCallback(() => {
    if (!canManageAdmin || actionBusy) return;
    // 1-click immediate abort in CONNECTING; confirm only when active transfer > 0%
    if (
      (state === 'CONNECTED' || state === 'DRAINING') &&
      queue.in_flight &&
      queue.in_flight.progress_pct > 0
    ) {
      prevFocusRef.current = document.activeElement as HTMLElement | null;
      setAbortConfirmOpen(true);
    } else {
      callAction('abort');
    }
  }, [canManageAdmin, actionBusy, state, queue.in_flight, callAction]);

  // Focus first button when Abort confirmation modal opens and restore on close
  useEffect(() => {
    if (abortConfirmOpen && abortDialogRef.current) {
      const btn = abortDialogRef.current.querySelector('button');
      btn?.focus();
    } else if (!abortConfirmOpen && prevFocusRef.current) {
      prevFocusRef.current.focus();
      prevFocusRef.current = null;
    }
  }, [abortConfirmOpen]);

  // Keyboard shortcuts: Escape closes popovers, Tab trapped in Abort modal, Ctrl+Shift+X triggers Abort
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (abortConfirmOpen && e.key === 'Tab' && abortDialogRef.current) {
        const focusables = Array.from(
          abortDialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (e.key === 'Escape') {
        setOpenWindowOpen(false);
        setAbortConfirmOpen(false);
      } else if (e.ctrlKey && e.shiftKey && e.key.toUpperCase() === 'X') {
        if (
          state === 'MODEM_STARTING' ||
          state === 'CONNECTING' ||
          state === 'CONNECTED' ||
          state === 'DRAINING' ||
          state === 'LISTENING'
        ) {
          e.preventDefault();
          handleAbortClick();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state, handleAbortClick, abortConfirmOpen]);

  const handleSendRaw = async (e: Event) => {
    e.preventDefault();
    const cmd = rawCmd.trim();
    if (!cmd) return;
    const ok = await callAction('raw-command', { command: cmd });
    if (!ok) return;
    setRawCmd('');
  };

  const canOpenContact =
    state === 'IDLE_SCHEDULED' ||
    state === 'IDLE_MANUAL' ||
    state === 'LISTENING' ||
    state === 'PAUSED_BY_USER';
  const canAbort =
    state === 'MODEM_STARTING' ||
    state === 'LISTENING' ||
    state === 'CONNECTING' ||
    state === 'CONNECTED' ||
    state === 'DRAINING';
  const canResume = state === 'DISABLED' || state === 'PAUSED_BY_USER' || state === 'ERROR';

  const isEspPdu =
    tnc.kiss_hw?.dialect === 'esp-pdu-tnc' || tnc.kiss_hw?.esp_status != null;
  const espLongRangeSelected = espPhyRate.startsWith('lr');

  const dialingPeer = runtimePeers.find((p) => p.status === 'connecting') ?? null;
  const connectedRuntimePeer = runtimePeers.find((p) => p.status === 'connected') ?? null;
  const isDialing = state === 'CONNECTING' || dialingPeer !== null;
  const attemptPeerEntry = contactAttempt
    ? runtimePeers.find((p) => p.id.toLowerCase() === contactAttempt.peer.toLowerCase())
    : undefined;

  useEffect(() => {
    if (!contactAttempt) return;
    if (
      state === 'CONNECTING' ||
      state === 'CONNECTED' ||
      dialingPeer !== null ||
      connectedRuntimePeer !== null
    ) {
      if (!contactAttempt.sawActive) {
        setContactAttempt((prev) => (prev ? { ...prev, sawActive: true } : prev));
      }
    }
  }, [contactAttempt, state, dialingPeer, connectedRuntimePeer]);

  const handleOpenContact = async (peer: string, durationSec: number, untilDrained: boolean) => {
    const trimmed = peer.trim();
    setDismissedOutcome(false);
    setContactAttempt(
      trimmed ? { peer: trimmed, durationSec, untilDrained, sawActive: false } : null,
    );
    await callAction('open-window', {
      peer: trimmed || null,
      duration_sec: durationSec,
      until_drained: untilDrained,
    });
  };

  const handlePeerConnect = async (peerTarget: string) => {
    if (!peerTarget) return;
    if (summary.cla_type.toLowerCase() === 'tcpclv4' && onForceConnectPeer) {
      await onForceConnectPeer(summary.name, peerTarget);
      onActionDone();
      return;
    }
    await handleOpenContact(peerTarget, 180, true);
  };

  const handlePeerPauseResume = async (peerTarget: string, action: 'pause' | 'resume') => {
    try {
      setBusyPeer(peerTarget);
      setActionMsg(null);
      const result = await postClaAction(
        summary.name,
        `peers/${encodeURIComponent(peerTarget)}/${action}`,
        {},
      );
      if (!result.ok) {
        setActionMsg({ ok: false, text: result.error });
        return;
      }
      onActionDone();
    } finally {
      setBusyPeer(null);
    }
  };

  const failedOutcomeError =
    !isDialing &&
    state !== 'CONNECTED' &&
    state !== 'DRAINING' &&
    !dismissedOutcome &&
    !(contactAttempt && !contactAttempt.sawActive)
      ? contactAttempt?.sawActive &&
        attemptPeerEntry?.status === 'disconnected' &&
        attemptPeerEntry.last_error
        ? {
            displayPeer: attemptPeerEntry.id,
            retryTarget: attemptPeerEntry.id,
            attempts: attemptPeerEntry.retry_attempt ?? 0,
            error: attemptPeerEntry.last_error,
          }
        : state !== 'ERROR' && errorDetail
        ? {
            displayPeer: contactAttempt?.peer || activePeer || 'Peer',
            retryTarget: contactAttempt?.peer || activePeer || null,
            attempts: attemptPeerEntry?.retry_attempt ?? 0,
            error: errorDetail,
          }
        : null
      : null;

  return (
    <div class="space-y-5">
      {/* Stale Data Guard Banner (> 3s) */}
      {stale && (
        <div
          role="alert"
          aria-live="assertive"
          class="p-3.5 rounded-xl border-2 border-amber-500 bg-amber-50 dark:bg-amber-950/70 text-amber-950 dark:text-amber-100 text-xs font-semibold flex items-center gap-2"
        >
          <Icon name="alert-triangle" size={16} className="text-amber-600 dark:text-amber-400" />
          <span>
            Real-time telemetry stream interrupted with BPA node ({ageSec}s ago). Displayed PTT state is no longer guaranteed.
          </span>
        </div>
      )}

      {/* PAUSED_BY_USER Anti-loop Banner */}
      {state === 'PAUSED_BY_USER' && (
        <div
          role="status"
          class="p-3.5 rounded-xl border border-yellow-400 bg-yellow-50 dark:bg-yellow-950/50 text-yellow-950 dark:text-yellow-100 text-xs flex flex-wrap items-center justify-between gap-3"
        >
          <span>
            <span class="inline-flex items-center gap-1.5"><Icon name="pause" size={14} /> <strong>Session manually interrupted</strong> — Schedule suspended to prevent empty call loops.</span>
          </span>
          {canManageAdmin && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => callAction('resume')}
              class="px-3 py-1.5 min-h-[40px] rounded-lg bg-yellow-600 hover:bg-yellow-700 text-white font-bold cursor-pointer disabled:opacity-50"
            >
              Resume Schedule
            </button>
          )}
        </div>
      )}

      {/* ERROR Banner */}
      {state === 'ERROR' && (
        <div
          role="alert"
          aria-live="assertive"
          class="p-3.5 rounded-xl border-2 border-red-600 bg-red-50 dark:bg-red-950/60 text-red-900 dark:text-red-100 text-xs flex flex-wrap items-center justify-between gap-3"
        >
          <span>
            <span class="inline-flex items-center gap-1.5"><Icon name="x" size={14} /> <strong>TNC / Modem Error:</strong> {summary.error_detail || tnc.last_error || 'Connection refused'}</span>
          </span>
          {canManageAdmin && capabilities.has_managed_modem && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => callAction('restart-modem')}
              class="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-bold cursor-pointer disabled:opacity-50"
            >
              Restart Modem
            </button>
          )}
        </div>
      )}

      {actionMsg && (
        <div
          role={actionMsg.ok ? 'status' : 'alert'}
          class={`p-3 rounded-xl text-xs font-medium border flex items-center justify-between ${
            actionMsg.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/50 border-red-300 dark:border-red-700 text-red-900 dark:text-red-200'
          }`}
        >
          <span>{actionMsg.text}</span>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            class="ml-3 font-bold cursor-pointer hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ZONE 1: Immediate Control Bar (Above the Fold on Mobile QRP < 640px) */}
      <div class="bg-white dark:bg-slate-800 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
          <div class="flex items-center gap-2">
            <ClaStatusBadge state={state} activePeer={activePeer} announce />
            {state === 'DRAINING' && windowStatus.grace_remaining_sec !== null && (
              <span class="font-mono px-2 py-0.5 rounded bg-orange-100 text-orange-950 dark:bg-orange-950 dark:text-orange-200">
                Grace: {formatMmSs(windowStatus.grace_remaining_sec)}
              </span>
            )}
            {windowStatus.remaining_sec !== null && (
              <span class="font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-900">
                Window: {formatMmSs(windowStatus.remaining_sec)} left
              </span>
            )}
            {windowStatus.mode === 'scheduled' && windowStatus.next_window_utc && (
              <span class="hidden sm:inline font-mono text-slate-500">
                Next: {windowStatus.next_window_utc}
              </span>
            )}
          </div>
          <div class="font-mono font-semibold">
            BPA Queue: {queue.queued_bundles} bdl ({Math.round(queue.queued_bytes / 1024)} KB)
          </div>
        </div>

        {canManageAdmin && (
          <div class="flex flex-col sm:flex-row flex-wrap gap-3">
            {canAbort && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={handleAbortClick}
                title="Shortcut: Ctrl + Shift + X"
                class={`w-full sm:w-auto min-h-12 px-5 py-2.5 rounded-xl font-black text-sm text-white bg-red-700 hover:bg-red-800 border-2 border-red-950 transition cursor-pointer disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500 ${
                  totActive ? 'ring-4 ring-red-400 animate-pulse' : ''
                }`}
              >
                <span class="inline-flex items-center gap-1.5"><Icon name="square" size={13} /> Abort / Cut {state === 'CONNECTED' ? 'Session' : ''}</span>
              </button>
            )}

            {canOpenContact && (
              <>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setOpenWindowOpen(!openWindowOpen)}
                  class="w-full sm:w-auto min-h-12 px-5 py-2.5 rounded-xl font-bold text-sm text-white bg-emerald-700 hover:bg-emerald-800 transition cursor-pointer disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
                >
                  <span class="inline-flex items-center gap-1.5"><Icon name="zap" size={13} /> Open Contact Now</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => callAction('pause')}
                  class="w-full sm:w-auto min-h-12 px-4 py-2.5 rounded-xl font-semibold text-xs border border-amber-400 text-amber-900 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition cursor-pointer disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
                >
                  <span class="inline-flex items-center gap-1.5"><Icon name="pause" size={13} /> Pause</span>
                </button>
              </>
            )}

            {canResume && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => callAction(state === 'DISABLED' ? 'enable' : 'resume')}
                class="w-full sm:w-auto min-h-12 px-5 py-2.5 rounded-xl font-bold text-sm text-white bg-sky-700 hover:bg-sky-800 transition cursor-pointer disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
              >
                <span class="inline-flex items-center gap-1.5">
                  <Icon name="play" size={13} />{' '}
                  {state === 'ERROR'
                    ? 'Retry Link'
                    : state === 'DISABLED'
                    ? 'Enable CLA'
                    : 'Resume'}
                </span>
              </button>
            )}

            {capabilities.has_managed_modem && !canAbort && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => callAction('restart-modem')}
                class="w-full sm:w-auto min-h-12 px-4 py-2.5 rounded-xl font-semibold text-xs border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              >
                <span class="inline-flex items-center gap-1.5"><Icon name="refresh-cw" size={13} /> Restart Modem</span>
              </button>
            )}
          </div>
        )}

        {/* Active Contact / Dialing Strip */}
        {isDialing && (
          <div
            role="status"
            aria-live="polite"
            class={`p-3 rounded-xl border border-amber-400 bg-amber-50 dark:bg-amber-950/50 text-amber-950 dark:text-amber-100 text-xs flex flex-wrap items-center justify-between gap-2 transition ${
              stale ? 'grayscale opacity-50' : ''
            }`}
          >
            <div class="flex flex-wrap items-center gap-2 font-mono">
              <Icon
                name="loader-2"
                size={14}
                className={`${stale ? '' : 'animate-spin'} text-amber-700 dark:text-amber-300`}
              />
              <span class="font-bold">
                Calling {dialingPeer?.id ?? activePeer ?? contactAttempt?.peer ?? 'peer'}
                {stale ? ' (Stale)' : ''}
              </span>
              {dialingPeer && (dialingPeer.retry_attempt ?? 0) > 0 && (
                <span>
                  — attempt #{dialingPeer.retry_attempt}
                  {dialingPeer.next_retry_in_sec != null
                    ? `, next retry in ${dialingPeer.next_retry_in_sec}s`
                    : ''}
                </span>
              )}
              {windowStatus.remaining_sec !== null && (
                <span class="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60">
                  {formatMmSs(windowStatus.remaining_sec)} left
                </span>
              )}
            </div>
            {dialingPeer?.last_error && (
              <span class="text-[11px] font-mono text-amber-900/90 dark:text-amber-200/90">
                Last error: {dialingPeer.last_error}
              </span>
            )}
          </div>
        )}

        {!isDialing && state === 'CONNECTED' && (
          <div
            role="status"
            aria-live="polite"
            class={`p-3 rounded-xl border border-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-950 dark:text-emerald-100 text-xs flex flex-wrap items-center justify-between gap-2 transition ${
              stale ? 'grayscale opacity-50' : ''
            }`}
          >
            <span class="inline-flex items-center gap-2 font-mono font-bold">
              <Icon name="check" size={14} className="text-emerald-700 dark:text-emerald-300" />
              Connected to {activePeer ?? connectedRuntimePeer?.id ?? 'peer'}
              {stale ? ' (Stale)' : ''}
            </span>
            <span class="font-mono text-[11px]">
              {windowStatus.remaining_sec !== null
                ? `Window: ${formatMmSs(windowStatus.remaining_sec)} left`
                : windowStatus.mode === 'opportunistic'
                ? 'Active until queue drained'
                : 'Active session'}
            </span>
          </div>
        )}

        {failedOutcomeError && (
          <div
            role="alert"
            class="p-3 rounded-xl border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/50 text-red-900 dark:text-red-100 text-xs flex flex-wrap items-center justify-between gap-2"
          >
            <div class="space-y-0.5">
              <div class="font-bold inline-flex items-center gap-1.5">
                <Icon name="alert-triangle" size={14} />
                <span>
                  Contact with {failedOutcomeError.displayPeer} failed
                  {failedOutcomeError.attempts > 0
                    ? ` after ${failedOutcomeError.attempts} attempt(s)`
                    : ''}
                </span>
              </div>
              <div class="font-mono text-[11px]">{failedOutcomeError.error}</div>
            </div>
            <div class="flex items-center gap-2">
              {canManageAdmin && failedOutcomeError.retryTarget && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() =>
                    handleOpenContact(
                      failedOutcomeError.retryTarget!,
                      contactAttempt?.durationSec ?? 600,
                      contactAttempt?.untilDrained ?? false,
                    )
                  }
                  class="min-h-12 sm:min-h-0 px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={() => setDismissedOutcome(true)}
                class="min-h-12 sm:min-h-0 px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-700 font-semibold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Opportunistic Window Popover */}
        {openWindowOpen && (
          <div
            role="dialog"
            aria-label="Open opportunistic contact window"
            class="p-4 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50/60 dark:bg-emerald-950/40 space-y-3"
          >
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                {(() => {
                  const listId = `atlas-heard-peers-${summary.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
                  const heardCallsigns = new Set(heardPeers.map((h) => h.callsign.toUpperCase()));
                  return (
                    <>
                      <label class="block text-xs font-semibold mb-1">
                        <span>Target Peer (type or select heard)</span>
                        <input
                          type="text"
                          list={listId}
                          value={targetPeer}
                          onInput={(e) => setTargetPeer((e.target as HTMLInputElement).value)}
                          placeholder="STATB"
                          class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                        />
                      </label>
                      <datalist id={listId}>
                        {heardPeers.map((h) => {
                          const details = [
                            h.source,
                            h.snr_db != null ? `SNR ${h.snr_db.toFixed(1)}dB` : null,
                            h.grid || null,
                            `${formatAgeShort(h.last_seen_ms)} ago`,
                          ]
                            .filter(Boolean)
                            .join(' · ');
                          return (
                            <option key={`heard-${h.callsign}`} value={h.callsign}>
                              {`${h.callsign} — ${details}`}
                            </option>
                          );
                        })}
                        {extractConfiguredPeers(summary.config?.peers).map(
                          (p: any, idx: number) => {
                            const val = resolvePeerTarget(p);
                            if (!val || heardCallsigns.has(String(val).toUpperCase())) return null;
                            const rt = runtimePeers.find(
                              (rp) => rp.id.toLowerCase() === String(val).toLowerCase(),
                            );
                            const fb = findFallbackStatus(peerStatuses, val);
                            const liveSt = rt?.status ?? fb?.status;
                            return (
                              <option key={`cfg-${idx}-${val}`} value={val}>
                                {`${val} — configured peer${liveSt ? ` (${liveSt})` : ''}`}
                              </option>
                            );
                          }
                        )}
                      </datalist>
                    </>
                  );
                })()}
              </div>
              <div>
                <label class="block text-xs font-semibold mb-1">
                  <span>Max Duration (min)</span>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    step={1}
                    value={windowDurationInput}
                    onInput={(e) => {
                      setWindowDurationInput((e.target as HTMLInputElement).value);
                    }}
                    onBlur={() => {
                      const raw = windowDurationInput.trim();
                      if (raw === '') {
                        setWindowDurationInput('10');
                        return;
                      }
                      const n = Number(raw);
                      if (Number.isFinite(n)) {
                        setWindowDurationInput(String(Math.min(60, Math.max(0, Math.floor(n)))));
                      } else {
                        setWindowDurationInput('10');
                      }
                    }}
                    class="mt-1 w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  />
                </label>
                <p class="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  0 min = until queue drained (60 min max)
                </p>
              </div>
              <div class="flex items-end gap-2">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={async () => {
                    const parsed = Number(windowDurationInput.trim() || '10');
                    const clampedMin = Number.isFinite(parsed)
                      ? Math.min(60, Math.max(0, Math.floor(parsed)))
                      : 10;
                    setWindowDurationInput(String(clampedMin));
                    setOpenWindowOpen(false);
                    await handleOpenContact(
                      targetPeer,
                      clampedMin === 0 ? 0 : clampedMin * 60,
                      clampedMin === 0,
                    );
                  }}
                  class="px-4 py-2 text-xs font-bold rounded-lg bg-emerald-600 text-white cursor-pointer disabled:opacity-50"
                >
                  Start Window
                </button>
                <button
                  type="button"
                  onClick={() => setOpenWindowOpen(false)}
                  class="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Active Transfer Abort Confirmation Popover */}
        {abortConfirmOpen && queue.in_flight && (
          <div
            ref={abortDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Confirm active transfer abort"
            class="p-4 rounded-xl border-2 border-red-400 bg-red-50 dark:bg-red-950/60 text-xs space-y-3"
          >
            <p class="font-semibold text-red-900 dark:text-red-100">
              Interrupt active transfer of <code>{queue.in_flight.display_name}</code> (
              {queue.in_flight.progress_pct}%)? The bundle will remain safely queued in BPA storage.
            </p>
            <div class="flex gap-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={async () => {
                  setAbortConfirmOpen(false);
                  await callAction('abort', { force: true });
                }}
                class="px-4 py-2 rounded-lg bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                Confirm Abort
              </button>
              <button
                type="button"
                onClick={() => setAbortConfirmOpen(false)}
                class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 cursor-pointer"
              >
                Keep Sending
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Peer Connectivity List (Parity with Multi-CLA Dashboard) */}
      <ClaPeerConnectivityList
        claName={summary.name}
        claState={state}
        configuredPeers={extractConfiguredPeers(summary.config?.peers)}
        runtimePeers={runtimePeers}
        peerStatuses={peerStatuses}
        activePeer={activePeer}
        mode="detailed"
        stale={stale}
        canManageAdmin={canManageAdmin}
        connectingPeer={connectingPeer}
        busyPeer={busyPeer}
        connectMessage={connectMessage}
        onDismissConnectMessage={onDismissConnectMessage}
        onConnectPeer={handlePeerConnect}
        onPeerAction={handlePeerPauseResume}
        emptyMessage={
          isAprs
            ? `APRS operates via virtual gateway peer ${getAprsGatewayEid(rawCfg)} with explicit outbound destinations and pre-bundle Rego ingress filtering.`
            : undefined
        }
      />

      {/* ZONE 2: Adaptive Signal/CAT (or Bluetooth RFCOMM Link) + Modem/TNC Telemetry */}
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {isBluetooth && !capabilities.has_cat_rigctld ? (
          <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3 transition">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                <Icon name="bluetooth" size={15} className="text-indigo-600 dark:text-indigo-400" />
                <span>Bluetooth RFCOMM &amp; Pairing</span>
              </h3>
              <span
                class={`px-2 py-0.5 text-[11px] font-bold rounded border ${
                  rawCfg['require-authentication'] === false
                    ? 'bg-amber-50 text-amber-900 border-amber-400 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-600'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700'
                }`}
              >
                {rawCfg['require-authentication'] === false ? 'Auth Disabled' : 'Pairing Required'}
              </span>
            </div>
            <div class="space-y-1.5 text-xs font-mono text-slate-600 dark:text-slate-300">
              <div class="flex items-center justify-between gap-2">
                <span class="text-slate-500">Adapter:</span>
                <span>{rawCfg.adapter || 'Default BlueZ adapter'}</span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="text-slate-500">Inbound RFCOMM:</span>
                <span>{rawCfg.listen === false ? 'Disabled (outbound only)' : 'Listening (SDP)'}</span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="text-slate-500">Service Name:</span>
                <span>{rawCfg['service-name'] || 'DtnPostmaster'}</span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="text-slate-500">CSCL MRU / ACK:</span>
                <span>
                  {rawCfg.cscl?.['local-mru'] ?? 16384} B ·{' '}
                  {rawCfg.cscl?.['ack-enabled'] === false ? 'ACK off' : 'ACK on'}
                </span>
              </div>
            </div>
          </div>
        ) : (
        /* Signal & CAT Card */
        <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3 transition">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Signal & CAT Control
            </h3>
            <PttBadge ptt={ptt} stale={stale} staleAgeSec={ageSec} />
          </div>

          <div class={stale ? 'grayscale opacity-50 space-y-2' : 'space-y-2'}>
          {!capabilities.has_cat_rigctld ? (
            <div class="flex items-center justify-between text-xs text-slate-500 py-2">
              <span>CAT rigctld not configured.</span>
              <button
                type="button"
                onClick={onOpenCatLink}
                class="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                + Link CAT rigctld
              </button>
            </div>
          ) : !cat.online ? (
            <div class="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-300 text-amber-900 dark:text-amber-200 text-xs">
              <Icon name="alert-triangle" size={14} className="text-amber-600 dark:text-amber-400 mr-1" /> CAT offline ({summary.config?.['cat-control']?.['rigctld-addr'] || ':4532'}) — Modem telemetry remains active.
            </div>
          ) : (
            <div class="space-y-2 text-xs font-mono" aria-live="off">
              <div class="flex items-center justify-between">
                <span class="text-slate-500">S-Meter:</span>
                <span
                  class="font-bold text-slate-900 dark:text-white"
                  aria-label={`S-meter ${cat.s_meter || 'S0'}, ${cat.rssi_dbm ?? 'unknown'} dBm`}
                >
                  {(() => {
                    const sMatch = /^S(\d)/i.exec(cat.s_meter || 'S0');
                    const filled = Math.min(9, Math.max(0, Number(sMatch?.[1] ?? 0)));
                    return `${'■'.repeat(filled)}${'□'.repeat(9 - filled)} ${cat.s_meter || 'S0'} (${cat.rssi_dbm ?? '--'} dBm)`;
                  })()}
                </span>
              </div>
              <div class="flex items-center justify-between">
                <span class="text-slate-500">Freq / Mode:</span>
                <span>
                  {cat.freq_hz ? `${(cat.freq_hz / 1e6).toFixed(4)} MHz` : '--'} · {cat.mode || '--'}
                </span>
              </div>
            </div>
          )}

          {tnc.snr_db !== null && (
            <div class="text-xs font-mono flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-700" aria-live="off">
              <span class="text-slate-500">Modem SNR:</span>
              <span class="font-bold text-emerald-700 dark:text-emerald-300">
                {tnc.snr_db >= 0 ? `+${tnc.snr_db.toFixed(1)}` : tnc.snr_db.toFixed(1)} dB
              </span>
            </div>
          )}
          </div>
        </div>
        )}

        {/* Modem / TNC State Card */}
        <div
          class={`bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3 transition ${
            stale ? 'grayscale opacity-50' : ''
          }`}
        >
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold text-slate-700 dark:text-slate-200">
              {isBluetooth
                ? `CSCL-02 Transport Telemetry (${summary.cla_type.toUpperCase()})`
                : isAprs
                ? `APRS KISS Gateway Telemetry (${summary.cla_type.toUpperCase()})`
                : `Modem / TNC State (${summary.cla_type.toUpperCase()})`}
            </h3>
            <span class="text-xs font-mono text-slate-500" aria-live="off">
              TX {tnc.tx_frames} | RX {tnc.rx_frames} | Retries {tnc.retries}
            </span>
          </div>

          <div class="grid grid-cols-2 gap-2 text-xs font-mono" aria-live="off">
            {isBluetooth && (
              <>
                <div>
                  Max Sessions: <strong>{rawCfg['max-sessions'] ?? 16}</strong>
                </div>
                <div>
                  Connect Timeout: <strong>{rawCfg['connect-timeout'] || '30s'}</strong>
                </div>
              </>
            )}
            {isAprs && (
              <>
                <div>
                  KISS TCP:{' '}
                  <strong>
                    {getAliasField<string>(rawCfg, 'kiss-addr', 'kiss_addr') || '127.0.0.1:8001'}{' '}
                    (p{getAliasField<number>(rawCfg, 'kiss-port', 'kiss_port') ?? 0})
                  </strong>
                </div>
                <div>
                  Callsign / Tocall:{' '}
                  <strong>
                    {rawCfg.callsign || '--'} / {rawCfg.tocall || 'APZDTN'}
                  </strong>
                </div>
                <div>
                  Gateway: <strong>{getAprsGatewayEid(rawCfg)}</strong>
                </div>
                <div>
                  SenML:{' '}
                  <strong>
                    {getAliasField<string>(rawCfg, 'senml-target-eid', 'senml_target_eid') ||
                      'Disabled'}
                  </strong>
                </div>
              </>
            )}
            {tnc.bandwidth_hz != null && (
              <div>
                BW: <strong>{tnc.bandwidth_hz} Hz</strong>
              </div>
            )}
            {tnc.phy_rate_bps != null && (
              <div>
                PHY: <strong>{tnc.phy_rate_bps} bps</strong>
              </div>
            )}
            {tnc.kiss_hw?.esp_status && (
              <>
                <div>
                  Ch: <strong>{tnc.kiss_hw.esp_status.channel}</strong> · PWR:{' '}
                  <strong>{tnc.kiss_hw.esp_status.tx_power_dbm.toFixed(1)} dBm</strong>
                </div>
                <div>
                  ESP Rate: <strong>{tnc.kiss_hw.esp_status.phy_rate}</strong> · RSSI:{' '}
                  <strong>{tnc.kiss_hw.esp_status.last_rssi_dbm} dBm</strong>
                </div>
                <div class="col-span-2 text-[11px] text-slate-500">
                  Last MAC: {tnc.kiss_hw.esp_status.last_src_mac}
                </div>
              </>
            )}
          </div>

          {tnc.ltp_turnaround && (
            <div class="text-xs font-mono p-2 rounded bg-slate-50 dark:bg-slate-900">
              Half-Duplex ({tnc.ltp_turnaround.mode}):{' '}
              {tnc.ltp_turnaround.waiting
                ? `Waiting for report (${(tnc.ltp_turnaround.elapsed_ms / 1000).toFixed(1)}s / ${(tnc.ltp_turnaround.timeout_ms / 1000).toFixed(1)}s)`
                : 'Ready'}
            </div>
          )}

          {tnc.hqfbp_burst && (
            <div class="text-xs font-mono p-2 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-900 dark:text-sky-200">
              FEC Burst ({tnc.hqfbp_burst.encoding_summary}): {tnc.hqfbp_burst.emitted_blocks}/
              {tnc.hqfbp_burst.total_blocks} blocks
            </div>
          )}

          {capabilities.supports_kiss_set_hardware && canManageAdmin && (
            <EspHardwareDrawer
              isEspPdu={isEspPdu}
              espChannel={espChannel}
              setEspChannel={setEspChannel}
              espPowerQdbm={espPowerQdbm}
              setEspPowerQdbm={setEspPowerQdbm}
              espPhyRate={espPhyRate}
              setEspPhyRate={setEspPhyRate}
              espLongRangeSelected={espLongRangeSelected}
              kissTxDelay={kissTxDelay}
              setKissTxDelay={setKissTxDelay}
              asciiHwCmd={asciiHwCmd}
              setAsciiHwCmd={setAsciiHwCmd}
              onCallAction={callAction}
            />
          )}
        </div>
      </div>

      {/* ZONE 3: Active Transfer Progress (Visible Above Fold) + Queue Accordion */}
      {queue.in_flight && (
        <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-emerald-300 dark:border-emerald-700 space-y-2">
          <div class="flex items-center justify-between text-xs font-mono">
            <span class="font-bold text-slate-900 dark:text-white">
              Active Transfer: {queue.in_flight.display_name}
            </span>
            <span>
              {queue.in_flight.progress_pct}% ({queue.in_flight.sent_bytes}/{queue.in_flight.total_bytes} B)
            </span>
          </div>
          <div class="w-full h-2.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
            <div
              class="h-full bg-emerald-600 transition-all"
              style={{ width: `${queue.in_flight.progress_pct}%` }}
            />
          </div>
        </div>
      )}

      {/* Collapsible Queue on Mobile (<640px closed by default, open on desktop) */}
      <details
        open={queueOpen}
        onToggle={(e) => setQueueOpen((e.currentTarget as HTMLDetailsElement).open)}
        class="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700"
      >
        <summary class="px-5 py-3.5 text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
          Queued Bundles on CLA ({queue_items.length})
        </summary>
        <div class="px-5 pb-4">
          {queue_items.length === 0 ? (
            <div class="flex flex-wrap items-center justify-between gap-3 py-2 text-xs text-slate-500">
              <span>No bundles queued on this CLA. Ready to receive or relay.</span>
              <a
                href="#/send"
                class="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                + Send Message / File
              </a>
            </div>
          ) : (
            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs font-mono">
                <thead class="text-slate-400 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th class="py-2 pr-3">Bundle ID</th>
                    <th class="py-2 pr-3">Destination</th>
                    <th class="py-2 pr-3">Routing</th>
                    <th class="py-2 pr-3">Size</th>
                    <th class="py-2">TTL</th>
                  </tr>
                </thead>
                <tbody>
                  {queue_items.map((b) => (
                    <tr key={b.id} class="border-b border-slate-100 dark:border-slate-800">
                      <td class="py-2 pr-3">{b.id}</td>
                      <td class="py-2 pr-3">{b.destination}</td>
                      <td class="py-2 pr-3">{b.routing_mode}</td>
                      <td class="py-2 pr-3">{b.size} B</td>
                      <td class="py-2">{formatMmSs(b.ttl_remaining_sec)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </details>

      {/* ZONE 4: Collapsible Live TNC / Command Console */}
      <details
        open={consoleOpen}
        onToggle={(e) => setConsoleOpen((e.currentTarget as HTMLDetailsElement).open)}
        class="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700"
      >
        <summary class="px-5 py-3.5 text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
          Live TNC / Command Console ({consoleLines.length}) — UTC
        </summary>
        <div class="px-5 pb-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2">
              <select
                aria-label="Filter console tags"
                value={consoleFilter}
                onChange={(e) => setConsoleFilter((e.target as HTMLSelectElement).value)}
                class="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
              >
                <option value="ALL">All Tags</option>
                <option value="CMD">CMD</option>
                <option value="TNC">TNC</option>
                <option value="CAT">CAT</option>
                <option value="LTP">LTP</option>
                <option value="HQFBP">HQFBP</option>
                <option value="APRS">APRS</option>
                <option value="CSCL">CSCL</option>
                <option value="MODEM">MODEM</option>
              </select>
              <label class="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoScroll}
                  onChange={(e) => setAutoScroll((e.target as HTMLInputElement).checked)}
                />
                <span>Auto-scroll</span>
              </label>
            </div>
            <div class="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  clearedMaxIdRef.current = Math.max(
                    clearedMaxIdRef.current,
                    ...consoleLines.map((l) => l.id),
                  );
                  setConsoleLines([]);
                }}
                class="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-600 cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() =>
                  navigator.clipboard?.writeText(
                    consoleLines.map((l) => `[${l.tag}] ${l.line}`).join('\n'),
                  )
                }
                class="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-600 cursor-pointer"
              >
                Copy
              </button>
            </div>
          </div>

          <div
            ref={consoleContainerRef}
            class="h-44 overflow-y-auto rounded-xl bg-slate-950 text-slate-100 p-3 font-mono text-[11px] space-y-1"
          >
            {consoleLines
              .filter((l) => consoleFilter === 'ALL' || l.tag === consoleFilter)
              .map((l) => (
                <div key={l.id}>
                  <span
                    class="text-slate-400 mr-1.5"
                    title={
                      Number.isFinite(l.server_ts_ms)
                        ? new Date(l.server_ts_ms).toISOString()
                        : undefined
                    }
                  >
                    {Number.isFinite(l.server_ts_ms)
                      ? `${new Date(l.server_ts_ms).toISOString().slice(11, 19)}Z`
                      : '--:--:--Z'}
                  </span>
                  <span class="text-slate-400">[{l.tag}]</span> {l.line}
                </div>
              ))}
          </div>

          {canManageAdmin && (
            <form onSubmit={handleSendRaw} class="flex gap-2">
              <input
                type="text"
                aria-label="Raw TNC or KISS command"
                value={rawCmd}
                onInput={(e) => setRawCmd((e.target as HTMLInputElement).value)}
                placeholder="Send raw TNC / KISS command..."
                class="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
              />
              <button
                type="submit"
                disabled={actionBusy}
                class="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-900 dark:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
              >
                Send
              </button>
            </form>
          )}
        </div>
      </details>
    </div>
  );
}
