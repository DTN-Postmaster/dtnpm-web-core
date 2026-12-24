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

export function extractConfiguredPeers(rawPeers: unknown): any[] {
  if (Array.isArray(rawPeers)) return rawPeers;
  if (rawPeers && typeof rawPeers === 'object') {
    return Object.keys(rawPeers as Record<string, unknown>)
      .map((eid) => eid.trim())
      .filter((eid) => eid.length > 0)
      .sort()
      .map((eid) => ({ eid }));
  }
  return [];
}

export function resolvePeerTarget(peer: any): string {
  if (typeof peer === 'string') return peer;
  if (!peer || typeof peer !== 'object') return '';
  return (
    peer.address ||
    peer.callsign ||
    (peer.mac ? String(peer.mac).trim().toUpperCase() : '') ||
    peer['node-id'] ||
    peer.node_id ||
    peer.eid ||
    (peer.engine_id !== undefined ? String(peer.engine_id) : '') ||
    (peer['engine-id'] !== undefined ? String(peer['engine-id']) : '')
  );
}

export function findFallbackStatus<T>(
  peerStatuses: Record<string, T> | undefined,
  target: string,
): T | undefined {
  if (!peerStatuses || !target) return undefined;
  if (peerStatuses[target]) return peerStatuses[target];
  const lower = target.toLowerCase();
  const matchedKey = Object.keys(peerStatuses).find((k) => k.toLowerCase() === lower);
  return matchedKey ? peerStatuses[matchedKey] : undefined;
}

export function formatPeerLabel(p: any): string {
  if (!p || typeof p !== 'object') return String(p ?? '');
  if (p.callsign) return String(p.callsign);
  if (p.mac) {
    const mac = String(p.mac).trim().toUpperCase();
    const nodeId = p['node-id'] || p.node_id;
    return nodeId ? `${mac} (${nodeId})` : mac;
  }
  const engineId = p['engine-id'] ?? p.engine_id;
  if (engineId !== undefined && engineId !== null) return `Engine ${engineId}`;
  if (p.eid) return String(p.eid);
  if (p.address) return String(p.address);
  if (p['node-id'] || p.node_id) return String(p['node-id'] || p.node_id);
  return 'Peer';
}

export function getPeerKey(p: any, fallbackIndex?: number): string {
  if (typeof p === 'string') return p;
  if (p && typeof p === 'object') {
    if (p.callsign) return `cs:${p.callsign}`;
    if (p.mac) return `mac:${String(p.mac).trim().toUpperCase()}`;
    const engineId = p['engine-id'] ?? p.engine_id;
    if (engineId !== undefined && engineId !== null) return `eng:${engineId}`;
    if (p.eid) return `eid:${p.eid}`;
    if (p.address) return `addr:${p.address}`;
    const nodeId = p['node-id'] || p.node_id;
    if (nodeId) return `nid:${nodeId}`;
  }
  return `idx:${fallbackIndex ?? 0}`;
}

export interface ClaEngineMeta {
  canonicalType: string;
  label: string;
  icon: IconName;
  badgeClasses: string;
}

export function normalizeClaEngineType(claType: string): string {
  const lower = (claType || '').trim().toLowerCase();
  switch (lower) {
    case 'mercury':
      return 'mercury-arq';
    case 'tcpcl':
      return 'tcpclv4';
    case 'file':
      return 'file-cla';
    case 'bluetooth':
      return 'cscl-bluetooth';
    case 'aprs':
      return 'aprs-kiss';
    default:
      return lower;
  }
}

export function getClaEngineMeta(claType: string): ClaEngineMeta {
  const canonicalType = normalizeClaEngineType(claType);
  switch (canonicalType) {
    case 'cscl-bluetooth':
      return {
        canonicalType,
        label: 'Bluetooth RFCOMM/SPP (CSCL-02)',
        icon: 'bluetooth',
        badgeClasses:
          'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200',
      };
    case 'aprs-kiss':
      return {
        canonicalType,
        label: 'Direwolf APRS KISS Gateway',
        icon: 'radio',
        badgeClasses:
          'bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-200',
      };
    case 'tcpclv4':
      return {
        canonicalType,
        label: 'TCPCLv4 (RFC 9174 TCP)',
        icon: 'network',
        badgeClasses:
          'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300',
      };
    case 'mercury-arq':
      return {
        canonicalType,
        label: 'Mercury ARQ (HF)',
        icon: 'radio',
        badgeClasses:
          'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300',
      };
    case 'ltp':
      return {
        canonicalType,
        label: 'LTP (RFC 5326)',
        icon: 'radio',
        badgeClasses:
          'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300',
      };
    case 'hqfbp':
      return {
        canonicalType,
        label: 'HQFBP (FEC Broadcast)',
        icon: 'radio',
        badgeClasses:
          'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300',
      };
    case 'file-cla':
      return {
        canonicalType,
        label: 'File-CLA (Spool Bridge)',
        icon: 'folder',
        badgeClasses:
          'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200',
      };
    default:
      return {
        canonicalType,
        label: claType || 'Custom CLA',
        icon: 'plug',
        badgeClasses:
          'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200',
      };
  }
}

export function parseCsvList(
  raw: string,
  transform?: (entry: string) => string,
): string[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => (transform ? transform(part) : part));
}

export function formatCsvList(items: unknown): string {
  if (!Array.isArray(items)) return '';
  return items
    .map((item) => String(item ?? '').trim())
    .filter((item) => item.length > 0)
    .join(', ');
}

/**
 * Reads a config field using its canonical kebab-case key first, then fallback aliases
 * (e.g. legacy snake_case keys loaded from hand-edited TOML/YAML).
 */
export function getAliasField<T = any>(
  obj: Record<string, any> | null | undefined,
  kebab: string,
  ...aliases: string[]
): T | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  if (obj[kebab] !== undefined && obj[kebab] !== null) {
    return obj[kebab] as T;
  }
  for (const alias of aliases) {
    if (obj[alias] !== undefined && obj[alias] !== null) {
      return obj[alias] as T;
    }
  }
  return undefined;
}

/**
 * Returns a shallow copy of `obj` with all `aliases` removed, setting `kebab` to `value`
 * (or deleting `kebab` cleanly if `value === undefined`).
 */
export function setCanonicalField(
  obj: Record<string, any>,
  kebab: string,
  value: unknown,
  ...aliases: string[]
): Record<string, any> {
  const next: Record<string, any> = { ...obj };
  for (const alias of aliases) {
    delete next[alias];
  }
  if (value === undefined) {
    delete next[kebab];
  } else {
    next[kebab] = value;
  }
  return next;
}

/**
 * Returns the canonical APRS virtual gateway peer EID from a raw CLA config object,
 * checking all legacy aliases (`gateway-peer-eid`, `gateway_peer_eid`, `gateway-eid`, `gateway_eid`).
 */
export function getAprsGatewayEid(
  rawCfg: Record<string, any> | null | undefined,
  fallback = 'dtn://aprs-gw/',
): string {
  const raw = getAliasField<unknown>(
    rawCfg,
    'gateway-peer-eid',
    'gateway_peer_eid',
    'gateway-eid',
    'gateway_eid',
  );
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  return fallback;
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
