import { ClaOperationalState, ClaSummaryItem } from './types';
import type { IconName } from '../Icon';

export type ClaActionResult =
  | { ok: true; data: Record<string, any> }
  | { ok: false; error: string };

/** POST a runtime or lifecycle action to `/api/v1/clas/<name>/<action>`. */
export async function postClaAction(
  claName: string,
  action: string,
  body?: unknown,
): Promise<ClaActionResult> {
  try {
    const res = await fetch(`/api/v1/clas/${encodeURIComponent(claName)}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : '{}',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, data };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Network error' };
  }
}

export interface QuickActionMeta {
  endpoint: string;
  body: Record<string, unknown>;
  icon: IconName;
  label: string;
}

const QUICK_ACTION_TABLE: Record<string, QuickActionMeta> = {
  abort: {
    endpoint: 'abort',
    body: { force: true },
    icon: 'square',
    label: 'Abort',
  },
  restart_modem: {
    endpoint: 'restart-modem',
    body: {},
    icon: 'refresh-cw',
    label: 'Restart',
  },
  resume: {
    endpoint: 'resume',
    body: {},
    icon: 'play',
    label: 'Resume',
  },
  enable: {
    endpoint: 'enable',
    body: {},
    icon: 'play',
    label: 'Enable',
  },
  open_window: {
    endpoint: 'open-window',
    body: { duration_sec: 180, until_drained: true },
    icon: 'zap',
    label: 'Open',
  },
};

export function getQuickActionMeta(
  action: string,
  state?: ClaOperationalState,
): QuickActionMeta {
  const base = QUICK_ACTION_TABLE[action] ?? QUICK_ACTION_TABLE.open_window;
  if (action === 'resume' && state === 'ERROR') {
    return { ...base, label: 'Retry' };
  }
  return base;
}

export function formatPeerLabel(p: any): string {
  if (!p || typeof p !== 'object') return String(p ?? '');
  if (p.callsign) return String(p.callsign);
  const engineId = p['engine-id'] ?? p.engine_id;
  if (engineId !== undefined && engineId !== null) return `Engine ${engineId}`;
  if (p.eid) return String(p.eid);
  if (p.address) return String(p.address);
  return 'Peer';
}

export function getPeerKey(p: any, fallbackIndex?: number): string {
  if (typeof p === 'string') return p;
  if (p && typeof p === 'object') {
    if (p.callsign) return `cs:${p.callsign}`;
    const engineId = p['engine-id'] ?? p.engine_id;
    if (engineId !== undefined && engineId !== null) return `eng:${engineId}`;
    if (p.eid) return `eid:${p.eid}`;
    if (p.address) return `addr:${p.address}`;
  }
  return `idx:${fallbackIndex ?? 0}`;
}

export function createDefaultMercuryDraft(): Record<string, any> {
  return {
    name: '',
    type: 'mercury-arq',
    enabled: true,
    aliases: [],
    'control-addr': '127.0.0.1:10000',
    'data-addr': '127.0.0.1:10001',
    bandwidth: 2300,
    'connect-timeout': '20s',
    'grace-period': '30s',
    'idle-timeout': '120s',
    peers: [],
  };
}

export function isAbortableState(state: ClaOperationalState): boolean {
  return state === 'CONNECTED' || state === 'CONNECTING' || state === 'DRAINING';
}
