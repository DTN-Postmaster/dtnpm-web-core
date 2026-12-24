export type ClaOperationalState =
  | 'DISABLED'
  | 'MODEM_STARTING'
  | 'IDLE_SCHEDULED'
  | 'IDLE_MANUAL'
  | 'LISTENING'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'DRAINING'
  | 'PAUSED_BY_USER'
  | 'ERROR';

export interface PttTelemetryDto {
  state: 'RX' | 'TX' | 'UNKNOWN' | string;
  tx_continuous_sec: number;
  tot_warning_sec: number;
  tot_exceeded: boolean;
}

export interface CatTelemetrySnapshot {
  configured: boolean;
  online: boolean;
  sampled_at_ms: number | null;
  s_meter: string | null;
  rssi_dbm: number | null;
  freq_hz: number | null;
  mode: string | null;
  ptt_tx: boolean | null;
  error: string | null;
}

export interface EspPduStatusDto {
  channel: number;
  tx_power_qdbm: number;
  tx_power_dbm: number;
  phy_rate_code: number;
  phy_rate: string;
  is_long_range: boolean;
  rx_count: number;
  tx_count: number;
  last_rssi_dbm: number;
  last_src_mac: string;
}

export interface KissHardwareState {
  dialect: string;
  supports_set_hardware: boolean;
  esp_status: EspPduStatusDto | null;
  peer_mac: string | null;
  ascii_status: string | null;
  ascii_kv: Record<string, string>;
  raw_hex: string | null;
  updated_at_ms: number | null;
}

export interface TncTelemetryDto {
  online: boolean;
  sampled_at_ms: number | null;
  protocol: string;
  snr_db: number | null;
  bandwidth_hz: number | null;
  phy_rate_bps: number | null;
  tx_frames: number;
  rx_frames: number;
  retries: number;
  ltp_turnaround: {
    mode: string;
    waiting: boolean;
    elapsed_ms: number;
    timeout_ms: number;
  } | null;
  hqfbp_burst: {
    encoding_summary: string;
    emitted_blocks: number;
    total_blocks: number;
  } | null;
  kiss_hw: KissHardwareState | null;
  last_error: string | null;
}

export interface InFlightTransferDto {
  bundle_id: string;
  display_name: string;
  sent_bytes: number;
  total_bytes: number;
  progress_pct: number;
}

export interface ClaQueueSummaryDto {
  queued_bundles: number;
  queued_bytes: number;
  min_ttl_sec: number | null;
  high_queue_warning: boolean;
  in_flight: InFlightTransferDto | null;
}

export interface CoordinatorWindowStatus {
  mode: 'manual' | 'scheduled' | 'opportunistic' | string;
  suspended: boolean;
  draining: boolean;
  active_peer: string | null;
  remaining_sec: number | null;
  grace_remaining_sec: number | null;
  next_window_utc: string | null;
}

export interface ModemProcessStatus {
  managed: boolean;
  running: boolean;
  pid: number | null;
  last_exit: string | null;
}

export interface ManagedPeerEntryDto {
  id: string;
  enabled: boolean;
  paused_by_user: boolean;
  status: 'connected' | 'disconnected' | 'connecting';
  last_attempt_at: string | null;
  retry_attempt?: number;
  next_retry_in_sec?: number | null;
  last_error?: string | null;
  connected_since_ms?: number | null;
}

export interface ClaSummaryItem {
  name: string;
  cla_type: string;
  enabled: boolean;
  unidirectional: boolean;
  effective_aliases: string[];
  configured_aliases: string[];
  state: ClaOperationalState;
  active_peer: string | null;
  error_detail: string | null;
  window: CoordinatorWindowStatus;
  peers?: ManagedPeerEntryDto[];
  modem_process: ModemProcessStatus;
  cat_process?: ModemProcessStatus;
  ptt: PttTelemetryDto;
  cat: CatTelemetrySnapshot;
  tnc: TncTelemetryDto;
  queue: ClaQueueSummaryDto;
  recommended_quick_action:
    | 'abort'
    | 'open_window'
    | 'restart_modem'
    | 'resume'
    | 'enable'
    | 'details'
    | string;
  config: Record<string, any>;
}

export interface NodeLinkHealthSummary {
  active_count: number;
  scheduled_idle_count: number;
  error_count: number;
  total_queued_bundles: number;
}

export interface ClaOverviewListResponse {
  server_ts_ms: number;
  node_summary: NodeLinkHealthSummary;
  clas: ClaSummaryItem[];
}

export interface ClaConsoleEntry {
  id: number;
  server_ts_ms: number;
  cla: string;
  tag: string;
  line: string;
}

export interface ClaDetailResponse {
  server_ts_ms: number;
  summary: ClaSummaryItem;
  inherited_callsign: string | null;
  capabilities: {
    supports_kiss_set_hardware: boolean;
    has_cat_rigctld: boolean;
    has_managed_modem: boolean;
    has_managed_cat?: boolean;
    is_rf: boolean;
    unidirectional: boolean;
    config_locked_by_session: boolean;
  };
  queue_items: Array<{
    id: string;
    destination: string;
    routing_mode: string;
    size: number;
    ttl_remaining_sec: number;
    status: string;
  }>;
  console_backlog: ClaConsoleEntry[];
}

export interface ClaTelemetryItem {
  name: string;
  sampled_at_ms: number;
  state: ClaOperationalState;
  active_peer: string | null;
  error_detail?: string | null;
  window?: CoordinatorWindowStatus;
  peers?: ManagedPeerEntryDto[];
  ptt: PttTelemetryDto;
  cat: CatTelemetrySnapshot;
  tnc: TncTelemetryDto;
  queue: ClaQueueSummaryDto;
}

export interface DiscoveredKissEndpoint {
  label: string;
  hostname: string;
  ip: string;
  port: number;
  addr: string;
  service: string;
  is_local: boolean;
  hardware_hint: string;
}

export function autoClaTransportAlias(claType: string): string | null {
  if (typeof claType !== 'string') return null;
  switch (claType.trim().toLowerCase()) {
    case 'tcpclv4':
    case 'tcpcl':
      return 'TCPCL';
    case 'ltp':
      return 'LTP';
    case 'hqfbp':
      return 'HQFBP';
    case 'mercury-arq':
    case 'mercury':
      return 'MERCURY';
    case 'file-cla':
    case 'file':
      return 'FILE';
    case 'cscl-bluetooth':
    case 'bluetooth':
      return 'BLUETOOTH';
    case 'aprs-kiss':
    case 'aprs':
      return 'APRS';
    default:
      return null;
  }
}

export function canonicalClaAliases(claType: string, configured: string[]): string[] {
  const set = new Set<string>();
  const auto = autoClaTransportAlias(claType);
  if (auto) set.add(auto);
  for (const raw of configured) {
    if (typeof raw !== 'string') continue;
    const t = raw.trim().toUpperCase();
    if (t) set.add(t);
  }
  return Array.from(set).sort();
}

export function isNetworkConfigLocked(state: ClaOperationalState): boolean {
  return (
    state === 'MODEM_STARTING' ||
    state === 'CONNECTING' ||
    state === 'CONNECTED' ||
    state === 'DRAINING'
  );
}
