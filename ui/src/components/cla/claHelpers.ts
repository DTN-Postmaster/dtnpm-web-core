import { ClaOperationalState } from './types';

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
