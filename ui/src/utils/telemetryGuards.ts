import { PttTelemetryDto } from '../components/cla/types';

export const STALE_DATA_THRESHOLD_MS = 3000;

export function isTelemetryStale(
  lastReceivedClientMs: number | null,
  sseStatus: 'connected' | 'disconnected' | 'connecting',
  nowClientMs: number = Date.now(),
  baselineClientMs: number | null = null,
): { stale: boolean; ageSec: number } {
  const refMs = lastReceivedClientMs ?? baselineClientMs;
  const diffMs = refMs !== null ? Math.max(0, nowClientMs - refMs) : 0;
  const ageSec = Math.floor(diffMs / 1000);
  if (sseStatus === 'disconnected') {
    return { stale: true, ageSec };
  }
  if (lastReceivedClientMs === null) {
    return {
      stale: baselineClientMs !== null && diffMs > STALE_DATA_THRESHOLD_MS,
      ageSec,
    };
  }
  return {
    stale: diffMs > STALE_DATA_THRESHOLD_MS,
    ageSec,
  };
}

export function formatMmSs(totalSec: number): string {
  const safe = Number.isFinite(totalSec) ? totalSec : 0;
  const s = Math.max(0, Math.floor(safe));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function isTotAlertActive(ptt: PttTelemetryDto | null | undefined): boolean {
  if (!ptt) return false;
  return (
    ptt.state === 'TX' &&
    (ptt.tot_exceeded ||
      (ptt.tot_warning_sec > 0 && ptt.tx_continuous_sec >= ptt.tot_warning_sec))
  );
}
