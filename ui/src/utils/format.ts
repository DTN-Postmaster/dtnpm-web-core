/**
 * Shared formatting and badge helpers for bundle, file, and payload views.
 */

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function formatLifetime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return '0s';
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.round(secs / 60)}min`;
  if (secs < 86400) return `${(secs / 3600).toFixed(1)}h`;
  return `${(secs / 86400).toFixed(1)}d`;
}

export function getStatusBadge(status: string): string {
  switch (status.toLowerCase()) {
    case 'new':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800';
    case 'waiting':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-300 dark:border-amber-800';
    case 'forwardpending':
      return 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border-blue-300 dark:border-blue-800';
    case 'waitingforservice':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-300 dark:border-amber-800';
    case 'completed':
    case 'delivered':
      return 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border-teal-300 dark:border-teal-800';
    default:
      return 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700';
  }
}

export function getMimeBadge(mime: string): string {
  const normalized = (mime || '').trim().toLowerCase();
  if (normalized.startsWith('image/')) {
    return 'bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-300 border-pink-300';
  }
  if (normalized.startsWith('video/')) {
    return 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 border-sky-300';
  }
  if (normalized.startsWith('audio/')) {
    return 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border-teal-300';
  }
  if (normalized.includes('pdf')) {
    return 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border-rose-300';
  }
  if (
    normalized.includes('zip') ||
    normalized.includes('compressed') ||
    normalized.includes('tar') ||
    normalized.includes('gzip') ||
    normalized.includes('zstd') ||
    normalized.includes('xz') ||
    normalized.includes('bzip')
  ) {
    return 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300 border-cyan-300';
  }
  if (normalized.includes('sqlite') || normalized.includes('sql')) {
    return 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border-blue-300';
  }
  if (normalized.includes('gpx') || normalized.includes('kml') || normalized.includes('geo')) {
    return 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border-teal-300';
  }
  if (normalized.includes('senml') || normalized.includes('json')) {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-300';
  }
  if (normalized.includes('markdown') || normalized.startsWith('text/')) {
    return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-300';
  }
  return 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300 border-slate-300';
}

const BUNDLE_STATUS_LABELS: Record<string, string> = {
  new: 'New',
  waiting: 'Waiting',
  forwardpending: 'Pending Forward',
  waitingforservice: 'Waiting for Service',
  adufragment: 'ADU Fragment',
  dispatching: 'Dispatching',
  completed: 'Completed',
  delivered: 'Delivered',
  stored: 'Stored',
};

export function formatBundleStatus(status: string): string {
  const key = (status || '').trim().toLowerCase();
  return BUNDLE_STATUS_LABELS[key] || status;
}

const BPV7_FLAG_LABELS: Record<string, string> = {
  is_fragment: 'Fragment',
  is_admin_record: 'Admin record',
  do_not_fragment: 'Do not fragment',
  app_ack_requested: 'App ack requested',
  report_status_time: 'Report status time',
  receipt_report_requested: 'Receipt report',
  forward_report_requested: 'Forward report',
  delivery_report_requested: 'Delivery report',
  delete_report_requested: 'Delete report',
  must_replicate: 'Must replicate',
  report_on_failure: 'Report on failure',
  delete_bundle_on_failure: 'Delete bundle on failure',
  delete_block_on_failure: 'Delete block on failure',
};

export function formatBpv7Flag(flag: string): string {
  return BPV7_FLAG_LABELS[flag] || flag;
}

/**
 * Validates a `video/*` MIME type string (with optional safe `codecs=...` parameter)
 * for `<video><source type=...>` without passing arbitrary header parameters.
 */
export function sanitizeVideoMimeType(rawMime?: string | null): string | null {
  if (!rawMime || rawMime.length > 256) return null;
  const trimmed = rawMime.trim();
  const [essenceRaw, ...params] = trimmed.split(';');
  const essence = essenceRaw.trim().toLowerCase();
  if (!/^video\/[a-z0-9][a-z0-9.+-]*$/.test(essence)) {
    return null;
  }
  for (const p of params) {
    const m = /^\s*codecs\s*=\s*"?([a-zA-Z0-9.,\s_-]+)"?\s*$/i.exec(p);
    if (m && m[1].trim().length > 0 && !m[1].trim().endsWith(',')) {
      return `${essence}; codecs=${m[1].trim()}`;
    }
  }
  return essence;
}
