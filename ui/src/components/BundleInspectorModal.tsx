import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { SecurityBadge } from './SecurityBadge';
import { Icon } from './Icon';
import { BundlePayloadViewer } from './BundlePayloadViewer';
import {
  formatBytes,
  formatLifetime,
  formatBundleStatus,
  formatBpv7Flag,
  getStatusBadge,
  getMimeBadge,
} from '../utils/format';

export interface BundleSummary {
  id: string;
  source: string;
  destination: string;
  creation_time: number;
  created_at: string;
  lifetime_secs: number;
  size: number;
  status: string;
  auth_status?: string;
}

export interface HopCountInfo {
  count: number;
  limit: number;
}

export interface ReplicationControlInfo {
  quota: number;
  mode?: number;
  phase?: number;
  generation?: number;
}

export interface TrebHopEntryInfo {
  node_eid: string;
  arrival_time_ms?: number;
  departure_time_ms?: number;
  cla_info?: string;
}

export interface RoutingExtensionsSummary {
  hop_count?: HopCountInfo | null;
  spray_permit?: number | null;
  aprs_path_formatted?: string | null;
  mesh_routing?: {
    replication_control?: ReplicationControlInfo | null;
  } | null;
  treb?: {
    hops: TrebHopEntryInfo[];
  } | null;
}

export interface PrimaryBlockInfo {
  version: number;
  flags: string[];
  crc_type: string;
  destination: string;
  source: string;
  report_to: string;
  creation_timestamp_ms: number;
  sequence_number: number;
  lifetime_ms: number;
  fragment_offset?: number | null;
  total_adu_length?: number | null;
}

export interface BundleBlockInfo {
  block_number: number;
  block_type_code: number;
  block_type_name: string;
  is_known: boolean;
  crc_type: string;
  flags: string[];
  data_size: number;
  decoded?: Record<string, any> | null;
  hex_dump?: string | null;
  hex_dump_truncated?: boolean;
}

export interface BundleDetail extends BundleSummary {
  mime_type: string;
  is_binary: boolean;
  payload_size: number;
  storage_name: string | null;
  payload_preview: string | null;
  hex_dump: string | null;
  hex_dump_truncated?: boolean;
  routing_extensions?: RoutingExtensionsSummary | null;
  primary_block?: PrimaryBlockInfo | null;
  blocks?: BundleBlockInfo[];
}

export interface BundleInspectorModalProps {
  bundleId: string | null;
  onClose: () => void;
  canDelete?: boolean;
  onRequestDelete?: (detail: BundleDetail) => void;
  initialDetail?: BundleDetail | null;
  disableEscape?: boolean;
}

function formatUtcMs(ms?: number | null): string | null {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.toISOString().replace('T', ' ').slice(0, 23)} UTC`;
}

function formatDwellMs(arrivalMs?: number | null, departureMs?: number | null): string | null {
  if (arrivalMs == null || departureMs == null || departureMs < arrivalMs) return null;
  const delta = departureMs - arrivalMs;
  if (delta < 1000) return `${delta}ms`;
  if (delta < 60_000) return `${(delta / 1000).toFixed(2)}s`;
  return `${(delta / 60_000).toFixed(1)}min`;
}

function renderDecodedBlockSummary(block: BundleBlockInfo) {
  const d = block.decoded;
  if (!d) {
    return (
      <span class="text-slate-400 italic">
        No decoded fields available
      </span>
    );
  }
  switch (block.block_type_code) {
    case 1:
      return (
        <span class="font-mono text-slate-700 dark:text-slate-300">
          Application Data Unit ({formatBytes(Number(d.size ?? block.data_size))})
        </span>
      );
    case 6:
      return (
        <span class="font-mono text-slate-800 dark:text-slate-200">
          Previous Node EID: <span class="text-emerald-600 dark:text-emerald-400">{String(d.previous_node_eid ?? '—')}</span>
        </span>
      );
    case 7:
      return (
        <span class="font-mono text-slate-800 dark:text-slate-200">
          Bundle Age: {String(d.age_ms ?? 0)} ms
        </span>
      );
    case 10:
      return (
        <span class="font-mono text-slate-800 dark:text-slate-200">
          Hop Count: {String(d.count ?? 0)} / {String(d.limit ?? 0)}
        </span>
      );
    case 11:
      return (
        <span class="inline-flex items-center gap-2">
          <span class="text-slate-500 dark:text-slate-400">Integrity Verification:</span>
          <SecurityBadge status={String(d.auth_status ?? 'unsigned')} showLabel={true} />
        </span>
      );
    case 12:
      return (
        <span class="text-slate-700 dark:text-slate-300">
          {String(d.summary ?? 'Encrypted block (BCB)')}
        </span>
      );
    case 194:
      return (
        <span class="font-mono text-slate-800 dark:text-slate-200">
          Spray Permit: {String(d.spray_permit ?? '—')}
        </span>
      );
    case 201: {
      const hops = Array.isArray(d.hops) ? d.hops : [];
      return (
        <span class="font-mono text-slate-800 dark:text-slate-200">
          Traceroute Extension Block ({hops.length} {hops.length === 1 ? 'hop' : 'hops'} recorded)
        </span>
      );
    }
    default:
      return (
        <pre class="font-mono text-[11px] text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-950 p-2 rounded overflow-x-auto max-h-40">
          {JSON.stringify(d, null, 2)}
        </pre>
      );
  }
}

export function BundleInspectorModal({
  bundleId,
  onClose,
  canDelete = false,
  onRequestDelete,
  initialDetail = null,
  disableEscape = false,
}: BundleInspectorModalProps) {
  const [bundleDetail, setBundleDetail] = useState<BundleDetail | null>(initialDetail);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [expandedHexBlocks, setExpandedHexBlocks] = useState<Record<number, boolean>>({});
  const copyTimerRef = useRef<number | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (bundleId) {
      dialogRef.current?.focus();
    }
  }, [bundleId]);

  useEffect(() => {
    if (!bundleId) {
      setBundleDetail(null);
      setDetailError(null);
      setNotFound(false);
      setExpandedHexBlocks({});
      return;
    }

    if (initialDetail && initialDetail.id === bundleId) {
      setBundleDetail(initialDetail);
      setDetailError(null);
      setNotFound(false);
      setLoadingDetail(false);
      return;
    }

    let cancelled = false;
    setLoadingDetail(true);
    setDetailError(null);
    setNotFound(false);
    setBundleDetail(null);
    setExpandedHexBlocks({});

    (async () => {
      try {
        const res = await fetch(`/api/v1/bundles?id=${encodeURIComponent(bundleId)}`);
        if (cancelled) return;
        if (res.status === 404) {
          setNotFound(true);
          return;
        }
        if (!res.ok) {
          throw new Error(`Failed to fetch bundle details: HTTP ${res.status}`);
        }
        const detail: BundleDetail = await res.json();
        if (!cancelled) {
          setBundleDetail(detail);
        }
      } catch (err: any) {
        if (!cancelled) {
          setDetailError(err.message || 'Error loading bundle details');
        }
      } finally {
        if (!cancelled) {
          setLoadingDetail(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bundleId, initialDetail]);

  useEffect(() => {
    if (!bundleId || disableEscape) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [bundleId, disableEscape, onClose]);

  if (!bundleId) return null;

  const copyToClipboard = async (text: string, label = 'Copied!') => {
    if (!navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      setCopiedMsg(label);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedMsg(null);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      // Clipboard unavailable on insecure HTTP origins
    }
  };

  const toggleBlockHex = (blockNumber: number) => {
    setExpandedHexBlocks((prev) => ({
      ...prev,
      [blockNumber]: !prev[blockNumber],
    }));
  };

  const detailPayloadUrl = bundleDetail
    ? `/api/v1/bundles/payload?id=${encodeURIComponent(bundleDetail.id)}`
    : '';

  const hasTrebBlock =
    Boolean(bundleDetail?.routing_extensions?.treb) ||
    Boolean(bundleDetail?.blocks?.some((b) => b.block_type_code === 201));
  const trebHops: TrebHopEntryInfo[] = bundleDetail?.routing_extensions?.treb?.hops ?? [];

  const sortedBlocks = [...(bundleDetail?.blocks ?? [])].sort(
    (a, b) => a.block_number - b.block_number
  );

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspect-bundle-title"
      data-testid="bundle-inspector-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      class="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 focus:outline-none"
    >
      <div class="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div class="px-6 py-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between bg-slate-50 dark:bg-slate-900/50">
          <div class="min-w-0 flex-1 pr-4">
            <h3
              id="inspect-bundle-title"
              class="text-lg font-bold text-slate-900 dark:text-white flex items-center space-x-2"
            >
              <Icon name="search" size={18} className="text-slate-500 dark:text-slate-400" />
              <span>Bundle Inspector</span>
              {copiedMsg && (
                <span class="ml-2 px-2 py-0.5 text-[11px] font-medium rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  {copiedMsg}
                </span>
              )}
            </h3>
            <div class="flex items-center space-x-2 mt-1">
              <span class="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                {bundleId}
              </span>
              <button
                type="button"
                onClick={() => copyToClipboard(bundleId, 'ID copied')}
                class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                title="Copy full Bundle ID"
              >
                <Icon name="copy" size={14} />
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            class="p-2 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200/50 dark:hover:bg-slate-700 transition-colors"
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div class="p-6 overflow-y-auto flex-1 space-y-6">
          {loadingDetail ? (
            <div class="flex flex-col items-center justify-center py-12 space-y-3">
              <Icon name="loader-2" size={28} className="animate-spin text-emerald-500" />
              <div class="text-sm text-slate-500 dark:text-slate-400">
                Inspecting bundle structure and payload...
              </div>
            </div>
          ) : notFound ? (
            <div
              data-testid="bundle-inspector-unavailable"
              class="p-6 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-xl text-center space-y-2"
            >
              <div class="flex justify-center">
                <Icon name="clock" size={28} className="text-slate-400" />
              </div>
              <div class="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Raw BPv7 bundle is no longer available
              </div>
              <p class="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                This bundle may have been purged after its BPv7 lifetime expired or removed from station BPA storage.
              </p>
            </div>
          ) : detailError ? (
            <div class="p-4 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg text-red-700 dark:text-red-300 text-sm">
              {detailError}
            </div>
          ) : bundleDetail ? (
            <div class="space-y-6">
              {/* Metadata Summary Grid */}
              <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 p-4 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700">
                <div>
                  <div class="text-xs font-medium text-slate-500 dark:text-slate-400">Status</div>
                  <div class="mt-1">
                    <span
                      class={`inline-block px-2 py-0.5 text-xs font-semibold rounded-full border ${getStatusBadge(bundleDetail.status)}`}
                    >
                      {formatBundleStatus(bundleDetail.status)}
                    </span>
                  </div>
                </div>

                <div>
                  <div class="text-xs font-medium text-slate-500 dark:text-slate-400">MIME Type</div>
                  <div class="mt-1">
                    <span
                      class={`inline-block px-2 py-0.5 text-xs font-semibold rounded-full border ${getMimeBadge(bundleDetail.mime_type)}`}
                    >
                      {bundleDetail.mime_type}
                    </span>
                  </div>
                </div>

                <div>
                  <div class="text-xs font-medium text-slate-500 dark:text-slate-400">Payload Size</div>
                  <div class="mt-1 font-semibold text-slate-900 dark:text-white text-sm">
                    {formatBytes(bundleDetail.payload_size)}
                  </div>
                </div>

                <div>
                  <div class="text-xs font-medium text-slate-500 dark:text-slate-400">Total Size</div>
                  <div class="mt-1 font-semibold text-slate-900 dark:text-white text-sm">
                    {formatBytes(bundleDetail.size)}
                  </div>
                </div>
              </div>

              {/* EID & Timestamp Information */}
              <div class="divide-y divide-slate-200/70 dark:divide-slate-700/70 text-xs">
                <div class="flex justify-between py-2 gap-4">
                  <span class="text-slate-500 dark:text-slate-400 font-medium shrink-0">Source EID:</span>
                  <span class="font-mono text-slate-900 dark:text-slate-200 break-all text-right">
                    {bundleDetail.source}
                  </span>
                </div>
                <div class="flex justify-between py-2 gap-4">
                  <span class="text-slate-500 dark:text-slate-400 font-medium shrink-0">Destination EID:</span>
                  <span class="font-mono text-slate-900 dark:text-slate-200 break-all text-right">
                    {bundleDetail.destination}
                  </span>
                </div>
                <div class="flex justify-between py-2 gap-4">
                  <span class="text-slate-500 dark:text-slate-400 font-medium shrink-0">Created:</span>
                  <span class="text-slate-900 dark:text-slate-200">{bundleDetail.created_at}</span>
                </div>
                <div class="flex justify-between py-2 gap-4">
                  <span class="text-slate-500 dark:text-slate-400 font-medium shrink-0">BPSec BIB (RFC 9172):</span>
                  <SecurityBadge status={bundleDetail.auth_status} showLabel={true} />
                </div>
                <div class="flex justify-between py-2 gap-4">
                  <span class="text-slate-500 dark:text-slate-400 font-medium shrink-0">Lifetime:</span>
                  <span class="text-slate-900 dark:text-slate-200">
                    {formatLifetime(bundleDetail.lifetime_secs)} ({bundleDetail.lifetime_secs}s)
                  </span>
                </div>
                {bundleDetail.storage_name && (
                  <div class="flex justify-between py-2 gap-4">
                    <span class="text-slate-500 dark:text-slate-400 font-medium shrink-0">Stored File:</span>
                    <span class="font-mono text-slate-900 dark:text-slate-200 break-all text-right">
                      {bundleDetail.storage_name}
                    </span>
                  </div>
                )}
              </div>

              {/* TREB Path Timeline (Type 201) */}
              {hasTrebBlock && (
                <div
                  data-testid="treb-path-section"
                  class="pt-4 border-t border-slate-200 dark:border-slate-700 space-y-3 text-xs"
                >
                  <div class="text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-between gap-2">
                    <span class="inline-flex items-center gap-1.5">
                      <Icon name="route" size={14} className="text-emerald-500" />
                      <span>TREB Traceroute Path (Type 201)</span>
                    </span>
                    <span class="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {trebHops.length} {trebHops.length === 1 ? 'hop' : 'hops'}
                    </span>
                  </div>

                  {trebHops.length === 0 ? (
                    <div class="py-2 text-slate-500 dark:text-slate-400 italic">
                      TREB (Type 201) attached — 0 transit hops recorded yet.
                    </div>
                  ) : (
                    <div class="space-y-3">
                      <div class="font-mono text-[11px] text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60 px-3 py-2 rounded overflow-x-auto">
                        {trebHops.map((h) => h.node_eid).join(' -> ')}
                      </div>
                      <ol class="relative border-l-2 border-emerald-500/40 ml-2.5 pl-4 space-y-3">
                        {trebHops.map((hop, idx) => {
                          const arrStr = formatUtcMs(hop.arrival_time_ms);
                          const depStr = formatUtcMs(hop.departure_time_ms);
                          const dwell = formatDwellMs(hop.arrival_time_ms, hop.departure_time_ms);
                          return (
                            <li key={`${hop.node_eid}-${idx}`} class="relative">
                              <span class="absolute -left-[22px] top-1 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-800" />
                              <div class="space-y-0.5">
                                <div class="flex flex-wrap items-center justify-between gap-2">
                                  <div class="flex items-center gap-2">
                                    <span class="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                                      Hop {idx + 1}
                                    </span>
                                    <span class="font-mono font-semibold text-slate-900 dark:text-white">
                                      {hop.node_eid}
                                    </span>
                                  </div>
                                  <div class="flex items-center gap-1.5">
                                    {hop.cla_info && (
                                      <span class="px-2 py-0.5 text-[10px] font-mono font-semibold rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                        {hop.cla_info}
                                      </span>
                                    )}
                                    {dwell && (
                                      <span class="px-2 py-0.5 text-[10px] tabular-nums rounded-full bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300">
                                        dwell {dwell}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                {(arrStr || depStr) && (
                                  <div class="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                    {arrStr && <span>Arrival: {arrStr}</span>}
                                    {depStr && <span>Departure: {depStr}</span>}
                                  </div>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  )}
                </div>
              )}

              {/* Routing Extension Summary (Hop Count, APRS, Spray-and-Wait) */}
              {bundleDetail.routing_extensions &&
                (bundleDetail.routing_extensions.hop_count ||
                  bundleDetail.routing_extensions.spray_permit != null ||
                  bundleDetail.routing_extensions.mesh_routing?.replication_control ||
                  bundleDetail.routing_extensions.aprs_path_formatted) && (
                  <div class="pt-4 border-t border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                    <div class="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      <span class="inline-flex items-center gap-1.5">
                        <Icon name="route" size={14} /> Routing Extension Summary
                      </span>
                    </div>
                    {bundleDetail.routing_extensions.hop_count && (
                      <div class="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-800">
                        <span class="text-slate-500 dark:text-slate-400 font-medium">
                          Hop Count (Type 10):
                        </span>
                        <span class="font-mono text-slate-900 dark:text-slate-200">
                          {bundleDetail.routing_extensions.hop_count.count} /{' '}
                          {bundleDetail.routing_extensions.hop_count.limit}
                        </span>
                      </div>
                    )}
                    {bundleDetail.routing_extensions.spray_permit != null && (
                      <div class="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-800">
                        <span class="text-slate-500 dark:text-slate-400 font-medium">
                          Spray Permit (Type 194):
                        </span>
                        <span class="font-mono text-slate-900 dark:text-slate-200">
                          {bundleDetail.routing_extensions.spray_permit}
                        </span>
                      </div>
                    )}
                    {bundleDetail.routing_extensions.mesh_routing?.replication_control && (
                      <div class="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-800">
                        <span class="text-slate-500 dark:text-slate-400 font-medium">
                          Spray-and-Wait Quota (Type 200):
                        </span>
                        <span class="font-mono text-slate-900 dark:text-slate-200">
                          {bundleDetail.routing_extensions.mesh_routing.replication_control.quota}{' '}
                          copies
                          {bundleDetail.routing_extensions.mesh_routing.replication_control.mode !=
                          null
                            ? ` (mode ${bundleDetail.routing_extensions.mesh_routing.replication_control.mode})`
                            : ''}
                        </span>
                      </div>
                    )}
                    {bundleDetail.routing_extensions.aprs_path_formatted && (
                      <div class="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-800">
                        <span class="text-slate-500 dark:text-slate-400 font-medium">
                          APRS Future Path (Type 200):
                        </span>
                        <span class="font-mono text-emerald-700 dark:text-emerald-300">
                          {bundleDetail.routing_extensions.aprs_path_formatted}
                        </span>
                      </div>
                    )}
                  </div>
                )}

              {/* All BPv7 Blocks (Primary + Canonical/Extension Blocks) */}
              {(bundleDetail.primary_block || sortedBlocks.length > 0) && (
                <div
                  data-testid="bundle-blocks-section"
                  class="pt-4 border-t border-slate-200 dark:border-slate-700 space-y-3 text-xs"
                >
                  <div class="text-sm font-bold text-slate-900 dark:text-white flex items-center justify-between">
                    <span class="inline-flex items-center gap-2">
                      <Icon name="database" size={14} />
                      <span>Bundle Blocks</span>
                    </span>
                    <span class="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {(bundleDetail.primary_block ? 1 : 0) + sortedBlocks.length} total
                    </span>
                  </div>

                  <div class="divide-y divide-slate-200 dark:divide-slate-700 border-t border-slate-200 dark:border-slate-700">
                    {/* Primary Block (#0) */}
                    {bundleDetail.primary_block && (
                      <div
                        data-testid="bundle-block-0"
                        class="py-3 space-y-2"
                      >
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <div class="flex items-center gap-2 flex-wrap">
                            <span class="px-2 py-0.5 text-[11px] font-mono font-bold rounded bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100">
                              #0
                            </span>
                            <span class="font-semibold text-slate-900 dark:text-white">
                              Primary Block (BPv{bundleDetail.primary_block.version})
                            </span>
                          </div>
                          <span class="px-2 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300">
                            {bundleDetail.primary_block.crc_type}
                          </span>
                        </div>

                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                          <div>
                            <span class="text-slate-400">Report-To: </span>
                            <span class="font-mono break-all">
                              {bundleDetail.primary_block.report_to}
                            </span>
                          </div>
                          <div>
                            <span class="text-slate-400">Seq / Lifetime: </span>
                            <span class="font-mono">
                              #{bundleDetail.primary_block.sequence_number} ·{' '}
                              {bundleDetail.primary_block.lifetime_ms} ms
                            </span>
                          </div>
                          {bundleDetail.primary_block.fragment_offset != null && (
                            <div class="sm:col-span-2">
                              <span class="text-slate-400">Fragment: </span>
                              <span class="font-mono">
                                offset {bundleDetail.primary_block.fragment_offset} / total ADU{' '}
                                {bundleDetail.primary_block.total_adu_length ?? '?'}
                              </span>
                            </div>
                          )}
                        </div>

                        {bundleDetail.primary_block.flags.length > 0 && (
                          <div class="flex flex-wrap gap-1 pt-0.5">
                            {bundleDetail.primary_block.flags.map((flag) => (
                              <span
                                key={flag}
                                class="px-2 py-0.5 text-[10px] rounded bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                              >
                                {formatBpv7Flag(flag)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Canonical & Extension Blocks (#1..N) */}
                    {sortedBlocks.map((blk) => {
                      const showHex = blk.is_known ? Boolean(expandedHexBlocks[blk.block_number]) : true;
                      return (
                        <div
                          key={blk.block_number}
                          data-testid={`bundle-block-${blk.block_number}`}
                          class={`py-3 space-y-2 ${
                            blk.is_known
                              ? ''
                              : 'pl-3 border-l-2 border-amber-400 bg-amber-50/30 dark:bg-amber-950/15'
                          }`}
                        >
                          <div class="flex flex-wrap items-center justify-between gap-2">
                            <div class="flex items-center gap-2 flex-wrap">
                              <span class="px-2 py-0.5 text-[11px] font-mono font-bold rounded bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100">
                                #{blk.block_number}
                              </span>
                              <span class="font-semibold text-slate-900 dark:text-white">
                                {blk.block_type_name}
                              </span>
                              <span class="px-2 py-0.5 text-[10px] font-mono rounded-full bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300">
                                Type {blk.block_type_code}
                              </span>
                              {!blk.is_known && (
                                <span class="px-2 py-0.5 text-[10px] font-bold rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                                  Unknown Block
                                </span>
                              )}
                            </div>

                            <div class="flex items-center gap-2">
                              <span class="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                {formatBytes(blk.data_size)}
                              </span>
                              <span class="px-2 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300">
                                {blk.crc_type}
                              </span>
                              {blk.is_known && blk.hex_dump && (
                                <button
                                  type="button"
                                  onClick={() => toggleBlockHex(blk.block_number)}
                                  class="px-2 py-0.5 text-[10px] font-medium rounded border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                                >
                                  {showHex ? 'Hide Hex' : 'Show Hex'}
                                </button>
                              )}
                            </div>
                          </div>

                          {blk.flags.length > 0 && (
                            <div class="flex flex-wrap gap-1">
                              {blk.flags.map((flag) => (
                                <span
                                  key={flag}
                                  class="px-2 py-0.5 text-[10px] rounded bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                                >
                                  {formatBpv7Flag(flag)}
                                </span>
                              ))}
                            </div>
                          )}

                          {blk.is_known && (
                            <div class="text-[11px]">{renderDecodedBlockSummary(blk)}</div>
                          )}

                          {showHex && blk.hex_dump && (
                            <div class="bg-slate-950 rounded-lg p-3 overflow-hidden space-y-1.5">
                              <div class="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                                <span>
                                  Block #{blk.block_number} (Type {blk.block_type_code}) Hex Dump
                                  {blk.hex_dump_truncated ? ' · truncated to 4 KB' : ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyToClipboard(
                                      blk.hex_dump || '',
                                      `Block #${blk.block_number} hex copied`
                                    )
                                  }
                                  class="hover:text-emerald-400"
                                >
                                  <span class="inline-flex items-center gap-1">
                                    <Icon name="copy" size={11} /> Copy Hex
                                  </span>
                                </button>
                              </div>
                              <pre
                                data-testid={`bundle-block-hex-${blk.block_number}`}
                                class="font-mono text-[11px] text-emerald-400 overflow-x-auto max-h-56 select-text"
                              >
                                {blk.hex_dump}
                              </pre>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Shared Multi-Format Payload Viewer */}
              <BundlePayloadViewer
                bundleId={bundleDetail.id}
                mimeType={bundleDetail.mime_type}
                payloadUrl={detailPayloadUrl}
                payloadSize={bundleDetail.payload_size}
                payloadPreview={bundleDetail.payload_preview}
                hexDump={bundleDetail.hex_dump}
                isBinary={bundleDetail.is_binary}
                hexDumpTruncated={bundleDetail.hex_dump_truncated}
              />
            </div>
          ) : null}
        </div>

        {/* Modal Footer Actions */}
        <div class="px-6 py-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 flex items-center justify-between">
          <div>
            {bundleDetail && canDelete && onRequestDelete && (
              <button
                type="button"
                onClick={() => onRequestDelete(bundleDetail)}
                class="px-3 py-1.5 text-xs font-medium rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 border border-red-300 dark:border-red-900/60 transition-colors"
              >
                <span class="inline-flex items-center gap-1.5">
                  <Icon name="trash-2" size={14} /> Delete from Storage
                </span>
              </button>
            )}
          </div>
          <div class="flex items-center space-x-3">
            {bundleDetail && (
              <a
                href={`${detailPayloadUrl}&download=true`}
                download
                class="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm transition-colors flex items-center space-x-2"
              >
                <Icon name="download" size={14} />
                <span>Download Payload</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              class="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
