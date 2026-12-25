import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { SecurityBadge } from './SecurityBadge';
import { Icon } from './Icon';
import {
  formatBytes,
  formatLifetime,
  formatBundleStatus,
  getStatusBadge,
} from '../utils/format';
import {
  BundleInspectorModal,
  BundleSummary,
  BundleDetail,
  HopCountInfo,
  ReplicationControlInfo,
  TrebHopEntryInfo,
  RoutingExtensionsSummary,
  PrimaryBlockInfo,
  BundleBlockInfo,
} from './BundleInspectorModal';

export type {
  BundleSummary,
  BundleDetail,
  HopCountInfo,
  ReplicationControlInfo,
  TrebHopEntryInfo,
  RoutingExtensionsSummary,
  PrimaryBlockInfo,
  BundleBlockInfo,
};

interface BundlesViewProps {
  onRefresh?: () => void;
  canManageAdmin?: boolean;
}

function formatShortId(id: string): string {
  if (id.length <= 14) return id;
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}

export function BundlesView({ onRefresh, canManageAdmin = true }: BundlesViewProps) {
  const [bundles, setBundles] = useState<BundleSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Inspection modal state
  const [selectedBundleId, setSelectedBundleId] = useState<string | null>(null);

  // Deletion modal state
  const [bundleToDelete, setBundleToDelete] = useState<BundleSummary | null>(null);
  const bundleToDeleteRef = useRef<BundleSummary | null>(null);
  bundleToDeleteRef.current = bundleToDelete;
  const [deleting, setDeleting] = useState(false);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const fetchBundles = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/bundles');
      if (!res.ok) {
        throw new Error(`Failed to fetch bundles: HTTP ${res.status}`);
      }
      const data: BundleSummary[] = await res.json();
      setBundles(data);
    } catch (err: any) {
      setError(err.message || 'Error loading bundles');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBundles();
  }, []);

  // Escape key closes delete confirmation modal immediately without useEffect re-bind lag
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && bundleToDeleteRef.current) {
        setBundleToDelete(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Open shared inspection modal
  const handleInspect = (id: string) => {
    setSelectedBundleId(id);
  };

  // Perform deletion
  const handleConfirmDelete = async () => {
    if (!bundleToDelete) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/v1/bundles?id=${encodeURIComponent(bundleToDelete.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setActionSuccess(`Bundle ${bundleToDelete.id} deleted successfully`);
      setBundleToDelete(null);
      if (selectedBundleId === bundleToDelete.id) {
        setSelectedBundleId(null);
      }
      fetchBundles();
      if (onRefresh) onRefresh();
    } catch (err: any) {
      setError(err.message || 'Failed to delete bundle');
    } finally {
      setDeleting(false);
    }
  };

  const copyToClipboard = async (text: string) => {
    if (!navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      setActionSuccess('Copied to clipboard!');
      setTimeout(() => setActionSuccess(null), 2500);
    } catch {
      // Clipboard unavailable on insecure HTTP origins
    }
  };

  // Filtered bundles
  const filteredBundles = bundles.filter((b) => {
    const term = searchTerm.toLowerCase();
    const matchesSearch =
      b.id.toLowerCase().includes(term) ||
      b.source.toLowerCase().includes(term) ||
      b.destination.toLowerCase().includes(term);
    const matchesStatus =
      statusFilter === 'ALL' || b.status.toUpperCase() === statusFilter.toUpperCase();
    return matchesSearch && matchesStatus;
  });

  return (
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Top Header & Actions */}
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            <Icon name="package" size={20} className="text-slate-500 dark:text-slate-400" />
            <span>Bundle Storage Inspector</span>
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Stored, queued, and dispatched bundles in BPA storage.
          </p>
        </div>

        <div class="flex items-center space-x-3">
          <button
            onClick={() => {
              fetchBundles();
              if (onRefresh) onRefresh();
            }}
            disabled={loading}
            class="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors flex items-center space-x-2"
          >
            <Icon name="refresh-cw" size={14} className={loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Action Notification */}
      {actionSuccess && (
        <div aria-live="polite" class="p-3 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 rounded-lg text-emerald-800 dark:text-emerald-300 text-sm flex items-center justify-between">
          <span class="inline-flex items-center gap-1.5"><Icon name="check" size={14} /> {actionSuccess}</span>
          <button
            onClick={() => setActionSuccess(null)}
            class="text-xs text-emerald-600 dark:text-emerald-400 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Global Error */}
      {error && (
        <div role="alert" class="p-4 bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800 rounded-lg text-red-800 dark:text-red-300 text-sm">
          <span class="inline-flex items-center gap-1.5"><Icon name="alert-triangle" size={14} /> {error}</span>
        </div>
      )}

      {/* Search and Filters Bar */}
      <div class="bg-white dark:bg-slate-800 rounded-xl p-4 shadow-sm border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row gap-3 items-center justify-between">
        <div class="relative w-full sm:w-96">
          <span class="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-slate-400" aria-hidden="true">
            <Icon name="search" size={14} className="text-slate-400" />
          </span>
          <input
            type="text"
            value={searchTerm}
            onInput={(e) => setSearchTerm((e.target as HTMLInputElement).value)}
            placeholder="Search by ID, source or destination EID..."
            aria-label="Search by ID, source or destination EID"
            class="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>

        <div class="flex items-center space-x-3 w-full sm:w-auto justify-end">
          <label for="bundle-status-filter" class="text-xs font-medium text-slate-500 dark:text-slate-400">Status:</label>
          <select
            id="bundle-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter((e.target as HTMLSelectElement).value)}
            class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            <option value="ALL">All Statuses</option>
            <option value="NEW">New</option>
            <option value="WAITING">Waiting</option>
            <option value="FORWARDPENDING">Pending Forward</option>
            <option value="WAITINGFORSERVICE">Waiting for Service</option>
            <option value="COMPLETED">Completed</option>
            <option value="STORED">Stored</option>
          </select>

          <span class="text-xs text-slate-500 dark:text-slate-400 font-mono">
            {filteredBundles.length} / {bundles.length} bundles
          </span>
        </div>
      </div>

      {/* Bundles Table */}
      <div class="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
        {loading && bundles.length === 0 ? (
          <div class="flex items-center justify-center p-16">
            <div class="animate-spin rounded-full h-10 w-10 border-b-2 border-emerald-600"></div>
          </div>
        ) : filteredBundles.length === 0 ? (
          <div class="p-16 text-center text-slate-500 dark:text-slate-400">
            <div class="mb-3 flex justify-center"><Icon name="inbox" size={36} className="text-slate-300 dark:text-slate-600" /></div>
            <div class="text-base font-medium">No bundles found</div>
            <div class="text-xs text-slate-400 dark:text-slate-500 mt-1">
              {bundles.length === 0
                ? 'BPA storage currently contains no bundles.'
                : 'No bundles matched your current search filters.'}
            </div>
          </div>
        ) : (
          <div class="overflow-x-auto">
            <table class="w-full text-left text-sm">
              <thead class="bg-slate-50 dark:bg-slate-900/50 text-xs font-semibold text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th class="px-3 py-3.5 whitespace-nowrap">Status</th>
                  <th class="px-3 py-3.5 whitespace-nowrap">Auth</th>
                  <th class="px-3 py-3.5 whitespace-nowrap">Bundle ID</th>
                  <th class="px-3 py-3.5">Source</th>
                  <th class="px-3 py-3.5">Destination</th>
                  <th class="px-3 py-3.5 whitespace-nowrap">Size</th>
                  <th class="px-3 py-3.5 whitespace-nowrap">Lifetime</th>
                  <th class="px-3 py-3.5 whitespace-nowrap">Created At</th>
                  <th class="px-3 py-3.5 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200 dark:divide-slate-700">
                {filteredBundles.map((b) => (
                  <tr
                    key={b.id}
                    class="hover:bg-slate-50/80 dark:hover:bg-slate-700/30 transition-colors"
                  >
                    <td class="px-3 py-3 whitespace-nowrap">
                      <span
                        class={`inline-block px-2 py-0.5 text-xs font-semibold rounded-full border ${getStatusBadge(
                          b.status
                        )}`}
                      >
                        {formatBundleStatus(b.status)}
                      </span>
                    </td>
                    <td class="px-3 py-3 whitespace-nowrap">
                      <SecurityBadge status={b.auth_status} showLabel={false} />
                    </td>
                    <td class="px-3 py-3 font-mono text-xs text-slate-900 dark:text-slate-200 whitespace-nowrap">
                      <div class="inline-flex items-center space-x-1.5" title={b.id}>
                        <span
                          class="font-medium hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer select-all transition-colors"
                          onClick={() => copyToClipboard(b.id)}
                          title={`Click to copy: ${b.id}`}
                        >
                          {formatShortId(b.id)}
                        </span>
                        <button
                          onClick={() => copyToClipboard(b.id)}
                          title="Copy Full Bundle ID"
                          class="p-0.5 hover:text-emerald-500 text-slate-400 transition-colors flex-shrink-0"
                        >
                          <Icon name="copy" size={14} />
                        </button>
                      </div>
                    </td>
                    <td class="px-3 py-3 font-mono text-xs text-slate-600 dark:text-slate-300 max-w-[130px] truncate" title={b.source}>
                      {b.source}
                    </td>
                    <td class="px-3 py-3 font-mono text-xs text-slate-600 dark:text-slate-300 max-w-[130px] truncate" title={b.destination}>
                      {b.destination}
                    </td>
                    <td class="px-3 py-3 whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
                      {formatBytes(b.size)}
                    </td>
                    <td class="px-3 py-3 whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
                      {formatLifetime(b.lifetime_secs)}
                    </td>
                    <td class="px-3 py-3 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400" title={b.created_at}>
                      {b.created_at.length > 19 ? b.created_at.substring(0, 19).replace('T', ' ') : b.created_at}
                    </td>
                    <td class="px-3 py-3 whitespace-nowrap text-right space-x-1">
                      {/* Inspect button */}
                      <button
                        onClick={() => handleInspect(b.id)}
                        title="Inspect bundle details and payload"
                        class="px-2.5 py-1 text-xs font-medium rounded border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        <span class="inline-flex items-center gap-1"><Icon name="search" size={13} /> Inspect</span>
                      </button>

                      {/* Download payload link */}
                      <a
                        href={`/api/v1/bundles/payload?id=${encodeURIComponent(b.id)}`}
                        download
                        title="Download raw payload"
                        class="inline-block px-2.5 py-1 text-xs font-medium rounded border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        <Icon name="download" size={14} />
                      </a>

                      {/* Delete button */}
                      {canManageAdmin && (
                        <button
                          onClick={() => setBundleToDelete(b)}
                          title="Delete bundle from storage"
                          class="px-2.5 py-1 text-xs font-medium rounded border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/50 text-red-600 dark:text-red-400 transition-colors"
                        >
                          <Icon name="trash-2" size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Shared Bundle Inspector Modal */}
      <BundleInspectorModal
        bundleId={selectedBundleId}
        onClose={() => setSelectedBundleId(null)}
        canDelete={canManageAdmin}
        onRequestDelete={(detail) => setBundleToDelete(detail)}
        disableEscape={Boolean(bundleToDelete)}
      />

      {/* Delete Confirmation Modal */}
      {bundleToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-bundle-title"
          class="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div class="bg-white dark:bg-slate-800 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-700 max-w-md w-full p-6 space-y-4 animate-in fade-in duration-150">
            <div class="flex items-center space-x-3 text-red-600 dark:text-red-400">
              <Icon name="alert-triangle" size={28} className="text-amber-500" />
              <h3 id="delete-bundle-title" class="text-lg font-bold text-slate-900 dark:text-white">Delete Bundle?</h3>
            </div>

            <p class="text-sm text-slate-600 dark:text-slate-300">
              Are you sure you want to delete this bundle from BPA storage?
            </p>

            <div class="p-3 bg-slate-100 dark:bg-slate-900 rounded-lg text-xs font-mono text-slate-800 dark:text-slate-200 break-all border border-slate-200 dark:border-slate-700">
              {bundleToDelete.id}
            </div>

            <p class="text-xs text-amber-600 dark:text-amber-400 font-medium">
              This action will permanently delete this bundle and its payload from station storage.
            </p>

            <div class="flex items-center justify-end space-x-3 pt-2">
              <button
                onClick={() => setBundleToDelete(null)}
                disabled={deleting}
                class="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={deleting}
                class="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white shadow-sm transition-colors flex items-center space-x-2"
              >
                {deleting && <Icon name="loader-2" size={14} className="animate-spin" />}
                <span>{deleting ? 'Deleting...' : 'Confirm Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
