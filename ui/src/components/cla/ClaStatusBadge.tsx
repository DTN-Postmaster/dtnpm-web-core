import { h } from 'preact';
import { ClaOperationalState, PttTelemetryDto } from './types';
import { Icon, type IconName } from '../Icon';
import { formatMmSs, isTotAlertActive } from '../../utils/telemetryGuards';

interface ClaStatusBadgeProps {
  state: ClaOperationalState;
  activePeer?: string | null;
  compact?: boolean;
  announce?: boolean;
}

export function ClaStatusBadge({
  state,
  activePeer,
  compact = false,
  announce = false,
}: ClaStatusBadgeProps) {
  const meta: Record<
    ClaOperationalState,
    { icon: IconName; label: string; classes: string; assertive?: boolean }
  > = {
    DISABLED: {
      icon: 'shield-off',
      label: 'Disabled',
      classes:
        'bg-slate-200 text-slate-800 border-slate-400 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600',
    },
    MODEM_STARTING: {
      icon: 'refresh-cw',
      label: 'Starting Modem...',
      classes:
        'bg-sky-100 text-sky-900 border-sky-400 dark:bg-sky-950 dark:text-sky-200 dark:border-sky-700 animate-pulse',
    },
    IDLE_SCHEDULED: {
      icon: 'clock',
      label: 'Idle (Scheduled)',
      classes:
        'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600',
    },
    IDLE_MANUAL: {
      icon: 'radio',
      label: 'Ready (Opportunistic)',
      classes:
        'bg-emerald-50 text-emerald-900 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700',
    },
    LISTENING: {
      icon: 'radio',
      label: 'Listening',
      classes:
        'bg-cyan-100 text-cyan-900 border-cyan-400 dark:bg-cyan-950 dark:text-cyan-200 dark:border-cyan-700',
    },
    CONNECTING: {
      icon: 'loader-2',
      label: activePeer ? `Calling ${activePeer}...` : 'Connecting...',
      classes:
        'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-600 animate-pulse',
    },
    CONNECTED: {
      icon: 'play',
      label: activePeer ? `Connected (${activePeer})` : 'Connected',
      // WCAG AAA >= 7:1 contrast for critical field visibility
      classes:
        'bg-emerald-700 text-white border-emerald-900 dark:bg-emerald-600 dark:text-white dark:border-emerald-400',
      assertive: true,
    },
    DRAINING: {
      icon: 'clock',
      label: 'Draining (Grace)',
      classes:
        'bg-orange-100 text-orange-950 border-orange-400 dark:bg-orange-950 dark:text-orange-200 dark:border-orange-600',
    },
    PAUSED_BY_USER: {
      icon: 'pause',
      label: 'Paused (Manual)',
      classes:
        'bg-yellow-100 text-yellow-950 border-yellow-400 dark:bg-yellow-950 dark:text-yellow-200 dark:border-yellow-600',
    },
    ERROR: {
      icon: 'x',
      label: 'Link / TNC Error',
      // WCAG AAA >= 7:1 contrast
      classes:
        'bg-red-800 text-white border-red-950 dark:bg-red-700 dark:text-white dark:border-red-400',
      assertive: true,
    },
  };

  const info = meta[state] || meta.IDLE_MANUAL;
  return (
    <span
      role={announce && info.assertive ? 'alert' : undefined}
      aria-live={announce && info.assertive ? 'assertive' : 'off'}
      class={`inline-flex items-center gap-1.5 font-bold rounded-lg border ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      } ${info.classes}`}
    >
      <Icon name={info.icon} size={compact ? 12 : 13} />
      <span>{info.label}</span>
    </span>
  );
}

interface PttBadgeProps {
  ptt: PttTelemetryDto;
  stale: boolean;
  staleAgeSec: number;
}

export function PttBadge({ ptt, stale, staleAgeSec }: PttBadgeProps) {
  if (stale) {
    return (
      <span
        aria-live="off"
        class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border bg-slate-200 text-slate-900 border-slate-500 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-500"
      >
        <span aria-hidden="true">?</span>
        <span>UNKNOWN — Stale data {staleAgeSec}s ago</span>
      </span>
    );
  }

  if (isTotAlertActive(ptt)) {
    return (
      <span
        role="alert"
        aria-live="assertive"
        class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-black border bg-red-800 text-white border-red-950 animate-pulse"
      >
        <Icon name="alert-triangle" size={14} />
        <span>LONG TX {formatMmSs(ptt.tx_continuous_sec)} — Check PTT</span>
      </span>
    );
  }

  if (ptt.state === 'TX') {
    return (
      <span
        aria-live="off"
        class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border bg-red-700 text-white border-red-900"
      >
        <span aria-hidden="true">↑</span>
        <span>TX {formatMmSs(ptt.tx_continuous_sec)}</span>
      </span>
    );
  }

  if (ptt.state === 'RX') {
    return (
      <span
        aria-live="off"
        class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border bg-emerald-700 text-white border-emerald-900"
      >
        <span aria-hidden="true">↓</span>
        <span>RX</span>
      </span>
    );
  }

  return (
    <span
      aria-live="off"
      class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
    >
      <span aria-hidden="true">○</span>
      <span>IDLE</span>
    </span>
  );
}

export interface PeerStatusPillProps {
  status: 'connected' | 'disconnected' | 'connecting';
  enabled?: boolean;
  pausedByUser?: boolean;
  retryAttempt?: number;
  nextRetryInSec?: number | null;
  stale?: boolean;
  compact?: boolean;
}

export function PeerStatusPill({
  status,
  enabled = true,
  pausedByUser = false,
  retryAttempt = 0,
  nextRetryInSec = null,
  stale = false,
  compact = false,
}: PeerStatusPillProps) {
  const sizeCls = compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs';
  const iconSize = compact ? 11 : 12;

  if (!enabled) {
    return (
      <span
        class={`inline-flex items-center gap-1.5 font-semibold rounded-md border bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600 ${sizeCls}`}
      >
        <Icon name="shield-off" size={iconSize} />
        <span>Disabled</span>
      </span>
    );
  }

  if (pausedByUser) {
    return (
      <span
        class={`inline-flex items-center gap-1.5 font-semibold rounded-md border bg-yellow-100 text-yellow-950 border-yellow-400 dark:bg-yellow-950 dark:text-yellow-200 dark:border-yellow-600 ${sizeCls}`}
      >
        <Icon name="pause" size={iconSize} />
        <span>Paused</span>
      </span>
    );
  }

  if (stale) {
    return (
      <span
        class={`inline-flex items-center gap-1.5 font-semibold rounded-md border bg-slate-200 text-slate-700 border-slate-400 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600 ${sizeCls}`}
      >
        <span class="w-2 h-2 rounded-full bg-slate-400" aria-hidden="true" />
        <span class="capitalize">{status}</span>
        {!compact && <span class="text-[10px] opacity-80">(Stale)</span>}
      </span>
    );
  }

  if (status === 'connected') {
    return (
      <span
        class={`inline-flex items-center gap-1.5 font-bold rounded-md border bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-700 ${sizeCls}`}
      >
        <span class="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
        <Icon name="check" size={iconSize} />
        <span class="capitalize">{status}</span>
      </span>
    );
  }

  if (status === 'connecting') {
    return (
      <span
        class={`inline-flex items-center gap-1.5 font-bold rounded-md border bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-600 ${sizeCls}`}
      >
        <span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse" aria-hidden="true" />
        <Icon name="loader-2" size={iconSize} className="animate-spin" />
        <span class="capitalize">{status}</span>
        {!compact && retryAttempt > 0 && (
          <span class="font-mono text-[10px] opacity-90">
            #{retryAttempt}
            {nextRetryInSec != null ? ` · retry ${nextRetryInSec}s` : ''}
          </span>
        )}
      </span>
    );
  }

  return (
    <span
      class={`inline-flex items-center gap-1.5 font-semibold rounded-md border bg-slate-200/70 text-slate-700 border-slate-300 dark:bg-slate-700/70 dark:text-slate-200 dark:border-slate-600 ${sizeCls}`}
    >
      <span class="w-2 h-2 rounded-full bg-rose-500" aria-hidden="true" />
      <Icon name="x-circle" size={iconSize} />
      <span class="capitalize">{status}</span>
    </span>
  );
}
