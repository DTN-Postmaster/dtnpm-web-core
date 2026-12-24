import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { Icon, type IconName } from '../Icon';
import {
  ClaConsoleEntry,
  ClaDetailResponse,
  ClaTelemetryItem,
  autoClaTransportAlias,
  canonicalClaAliases,
  isNetworkConfigLocked,
} from './types';
import { ClaStatusBadge } from './ClaStatusBadge';
import { PeerStatusFallbackInfo } from './ClaPeerConnectivityList';
import { ClaLiveCockpit } from './ClaLiveCockpit';
import { ClaConfigTab } from './ClaConfigTab';
import { ClaPeersScheduleTab } from './ClaPeersScheduleTab';
import { createDefaultMercuryDraft, getClaEngineMeta, postClaAction } from './claHelpers';

export type ClaDetailTab = 'live' | 'config' | 'peers';

interface ClaDetailViewProps {
  claName: string;
  isNew?: boolean;
  stationNodeId?: string | null;
  stationCallsign?: string | null;
  activeTab: ClaDetailTab;
  onTabChange: (tab: ClaDetailTab) => void;
  onBack: () => void;
  liveTelemetry: ClaTelemetryItem | null;
  lastTelemetryClientMs: number | null;
  subscribeClaConsole?: (cb: (entry: ClaConsoleEntry) => void) => () => void;
  claRefreshTick?: number;
  sseStatus: 'connected' | 'disconnected' | 'connecting';
  canManageAdmin: boolean;
  onConfigChanged: () => void;
  initialOpenContact?: boolean;
  onInitialOpenContactHandled?: () => void;
  peerStatuses?: Record<string, PeerStatusFallbackInfo>;
  onForceConnectPeer?: (claName: string, peerTarget: string) => Promise<void>;
  connectingPeer?: string | null;
  connectMessage?: { claName: string; success: boolean; text: string } | null;
  onDismissConnectMessage?: () => void;
}

export function ClaDetailView({
  claName,
  isNew = false,
  stationNodeId = null,
  stationCallsign = null,
  activeTab,
  onTabChange,
  onBack,
  liveTelemetry,
  lastTelemetryClientMs,
  subscribeClaConsole,
  claRefreshTick = 0,
  sseStatus,
  canManageAdmin,
  onConfigChanged,
  initialOpenContact = false,
  onInitialOpenContactHandled,
  peerStatuses,
  onForceConnectPeer,
  connectingPeer = null,
  connectMessage = null,
  onDismissConnectMessage,
}: ClaDetailViewProps) {
  const [detail, setDetail] = useState<ClaDetailResponse | null>(null);
  const [loading, setLoading] = useState(!isNew);
  const [error, setError] = useState<string | null>(null);

  const [draft, setDraft] = useState<Record<string, any>>(() =>
    isNew ? createDefaultMercuryDraft() : {},
  );
  const [dirty, setDirty] = useState(false);
  const [otherJsonValid, setOtherJsonValid] = useState(true);
  const [fieldsValid, setFieldsValid] = useState(true);
  const [resetSeq, setResetSeq] = useState(0);
  const [newAlias, setNewAlias] = useState('');
  const [nextWindowsUtc, setNextWindowsUtc] = useState<string[]>([]);
  const [validationMsg, setValidationMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const fetchDetail = async (preserveDraftIfDirty = false) => {
    if (isNew) return;
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/v1/clas/${encodeURIComponent(claName)}`, {
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: ClaDetailResponse = await res.json();
      setDetail(data);
      if (!preserveDraftIfDirty || !dirtyRef.current) {
        setDraft(
          JSON.parse(
            JSON.stringify(data.summary.config || { name: claName, type: data.summary.cla_type }),
          ),
        );
        setDirty(false);
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      setError(e.message || 'Failed to load CLA details');
    } finally {
      if (abortRef.current === ctrl) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [claName]);

  useEffect(() => {
    fetchDetail(false);
    return () => {
      abortRef.current?.abort();
    };
  }, [claName, isNew]);

  useEffect(() => {
    if (!isNew && claRefreshTick > 0) {
      fetchDetail(true);
    }
  }, [claRefreshTick]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const handleDraftChange = (next: Record<string, any>) => {
    setDraft(next);
    setDirty(true);
    setValidationMsg(null);
  };

  const handleValidateDryRun = async () => {
    if (validating) return;
    try {
      setValidating(true);
      const res = await fetch('/api/v1/clas/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: draft, preview_windows: 3 }),
      });
      const data = await res.json();
      if (Array.isArray(data.next_windows_utc)) {
        setNextWindowsUtc(data.next_windows_utc);
      }
      if (data.valid) {
        const warnText =
          data.warnings?.length > 0 ? ` (${data.warnings.map((w: any) => w.message).join('; ')})` : '';
        setValidationMsg({ ok: true, text: `Validation passed${warnText}` });
      } else {
        setValidationMsg({
          ok: false,
          text: (data.errors || []).map((e: any) => `${e.field}: ${e.message}`).join('; ') || 'Validation failed',
        });
      }
    } catch (e: any) {
      setValidationMsg({ ok: false, text: e.message || 'Validation request failed' });
    } finally {
      setValidating(false);
    }
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      setValidationMsg(null);
      const url = isNew ? '/api/v1/clas' : `/api/v1/clas/${encodeURIComponent(claName)}`;
      const method = isNew ? 'POST' : 'PUT';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: draft, persist: true }),
      });
      const rawText = await res.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = {};
      }
      if (!res.ok) {
        setValidationMsg({
          ok: false,
          text: data.error || rawText || `Save failed (HTTP ${res.status})`,
        });
        return;
      }
      setDirty(false);
      setValidationMsg({ ok: true, text: 'Configuration saved and applied.' });
      onConfigChanged();
      if (!isNew) {
        await fetchDetail(false);
      } else {
        onBack();
      }
    } catch (e: any) {
      setValidationMsg({ ok: false, text: e.message || 'Save failed' });
    } finally {
      setSaving(false);
    }
  };

  const handleTabSwitch = (nextTab: ClaDetailTab) => {
    if (dirty && nextTab === 'live' && activeTab !== 'live') {
      if (!window.confirm('You have unsaved configuration changes. Discard and switch tabs?')) {
        return;
      }
      if (detail) {
        setDraft(
          JSON.parse(
            JSON.stringify(
              detail.summary.config || { name: claName, type: detail.summary.cla_type },
            ),
          ),
        );
        setDirty(false);
        setOtherJsonValid(true);
        setFieldsValid(true);
        setResetSeq((s) => s + 1);
      }
    } else if (!dirty && nextTab !== activeTab) {
      setOtherJsonValid(true);
      setFieldsValid(true);
    }
    onTabChange(nextTab);
  };

  const handleBackClick = () => {
    if (dirty) {
      if (!window.confirm('You have unsaved configuration changes. Discard and go back?')) {
        return;
      }
    }
    onBack();
  };

  const handleToggleEnabled = async () => {
    if (!detail) return;
    const isDisabled = currentState === 'DISABLED';
    const action = isDisabled ? 'enable' : 'disable';
    try {
      setSaving(true);
      setValidationMsg(null);
      const result = await postClaAction(claName, action);
      if (!result.ok) {
        setValidationMsg({ ok: false, text: result.error || `Failed to ${action} CLA` });
        return;
      }
      onConfigChanged();
      await fetchDetail(true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCla = async () => {
    if (!window.confirm(`Delete CLA '${claName}' and remove it from station configuration?`)) {
      return;
    }
    try {
      setSaving(true);
      setValidationMsg(null);
      const res = await fetch(`/api/v1/clas/${encodeURIComponent(claName)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setValidationMsg({ ok: false, text: d.error || `Delete failed (HTTP ${res.status})` });
        return;
      }
      onConfigChanged();
      onBack();
    } catch (e: any) {
      setValidationMsg({ ok: false, text: e.message || 'Delete failed' });
    } finally {
      setSaving(false);
    }
  };

  if (loading && !detail && !isNew) {
    return (
      <div class="p-8 text-center text-sm text-slate-500">
        Loading CLA cockpit for {claName}...
      </div>
    );
  }

  if (error && !detail && !isNew) {
    return (
      <div class="p-6 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-300 text-red-900 dark:text-red-200 text-sm space-y-3">
        <p>Failed to load CLA "{claName}": {error}</p>
        <button
          type="button"
          onClick={onBack}
          class="px-3 py-1.5 rounded-lg border border-red-400 font-semibold text-xs cursor-pointer"
        >
          ← Back to CLAs
        </button>
      </div>
    );
  }

  const rawType =
    typeof draft.type === 'string' && draft.type.trim()
      ? draft.type
      : detail?.summary.cla_type || 'tcpclv4';
  const currentType = String(rawType).toLowerCase();
  const engineMeta = getClaEngineMeta(currentType);
  const autoTag = autoClaTransportAlias(currentType);
  const configuredAliases: string[] = Array.isArray(draft.aliases)
    ? draft.aliases.filter((raw): raw is string => typeof raw === 'string')
    : [];
  const effectiveAliases = canonicalClaAliases(currentType, configuredAliases);
  const currentState = liveTelemetry?.state ?? detail?.summary.state ?? 'IDLE_MANUAL';
  const networkLocked = !isNew && isNetworkConfigLocked(currentState);
  const modemStatus = detail?.summary.modem_process;
  const effectiveTab: ClaDetailTab = isNew && activeTab === 'live' ? 'config' : activeTab;
  const resolvedInheritedCallsign = detail?.inherited_callsign ?? stationCallsign ?? null;

  const addAlias = () => {
    const clean = newAlias.trim().toUpperCase();
    if (!clean) return;
    if (!configuredAliases.map((a) => a.toUpperCase()).includes(clean) && clean !== autoTag) {
      handleDraftChange({ ...draft, aliases: [...configuredAliases, clean] });
    }
    setNewAlias('');
  };

  const removeAlias = (tag: string) => {
    handleDraftChange({
      ...draft,
      aliases: configuredAliases.filter((a) => a.toUpperCase() !== tag.toUpperCase()),
    });
  };

  return (
    <div class="space-y-5 pb-20">
      {error && (
        <div
          role="alert"
          class="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-700 text-red-900 dark:text-red-200 text-xs font-medium flex items-center justify-between"
        >
          <span>Refresh error: {error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            class="ml-3 font-bold cursor-pointer hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}
      {/* Permanent Top Control Header */}
      <div class="bg-white dark:bg-slate-800 p-4 sm:p-5 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleBackClick}
              class="px-3 py-1.5 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
            >
              ← Back to CLAs
            </button>
            <h2 class="text-lg font-black font-mono text-slate-900 dark:text-white inline-flex items-center gap-2">
              <Icon name={engineMeta.icon} size={17} className="text-slate-500 dark:text-slate-400" />
              <span>{isNew ? 'New CLA' : draft.name || claName}</span>
            </h2>
            {autoTag && (
              <span class={`px-2 py-0.5 text-[11px] font-bold rounded ${engineMeta.badgeClasses}`}>
                {autoTag}
              </span>
            )}
            {!isNew && (
              <ClaStatusBadge
                state={currentState}
                activePeer={liveTelemetry?.active_peer ?? detail?.summary.active_peer}
              />
            )}
            {modemStatus?.managed && (
              <span class="px-2 py-0.5 text-[11px] font-mono rounded bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700">
                Modem: {modemStatus.running ? `Active (PID ${modemStatus.pid ?? '?'})` : 'Stopped'}
              </span>
            )}
          </div>
        </div>

        {/* Effective APRS Aliases Bar */}
        <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-700 text-xs">
          <span class="text-slate-500 font-semibold">APRS Aliases:</span>
          {effectiveAliases.map((tag) => {
            const isSystem = tag === autoTag;
            return (
              <span
                key={tag}
                title={isSystem ? 'Automatic canonical transport alias (locked)' : 'Operator band/mode tag'}
                class={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono font-bold text-[11px] border ${
                  isSystem
                    ? 'bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600'
                    : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700'
                }`}
              >
                <span>{tag}</span>
                {!isSystem && canManageAdmin && (
                  <button
                    type="button"
                    aria-label={`Remove alias ${tag}`}
                    onClick={() => removeAlias(tag)}
                    class="text-red-600 hover:text-red-800 cursor-pointer"
                  >
                    ×
                  </button>
                )}
              </span>
            );
          })}
          {canManageAdmin && (
            <div class="inline-flex items-center gap-1">
              <input
                type="text"
                aria-label="New alias tag"
                value={newAlias}
                onInput={(e) => setNewAlias((e.target as HTMLInputElement).value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addAlias();
                  }
                }}
                placeholder="+ Tag (e.g. 40M)"
                class="w-28 px-2 py-0.5 text-[11px] font-mono uppercase rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={addAlias}
                class="px-2 py-0.5 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-600 cursor-pointer"
              >
                Add
              </button>
            </div>
          )}
          {!isNew && canManageAdmin && (
            <div class="ml-auto flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleToggleEnabled}
                class="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
              >
                {currentState === 'DISABLED' ? 'Enable CLA' : 'Disable CLA'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleDeleteCla}
                class="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-red-300 dark:border-red-700 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer disabled:opacity-50"
              >
                Delete
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Tab Navigation Bar (3 tabs for existing CLAs; Config + Peers for new CLAs) */}
      <nav
        role="tablist"
        aria-label="CLA detail tabs"
        class="flex items-center gap-2 p-1.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 overflow-x-auto"
      >
        {(
          isNew
            ? [
                { id: 'config' as const, icon: 'sliders-horizontal' as IconName, label: 'Configuration & Transport' },
                { id: 'peers' as const, icon: 'calendar-clock' as IconName, label: 'Peers & Schedule' },
              ]
            : [
                { id: 'live' as const, icon: 'play' as IconName, label: 'Live Operation' },
                { id: 'config' as const, icon: 'sliders-horizontal' as IconName, label: 'Configuration & Transport' },
                { id: 'peers' as const, icon: 'calendar-clock' as IconName, label: 'Peers & Schedule' },
              ]
        ).map((t) => (
          <button
            key={t.id}
            id={`cla-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={effectiveTab === t.id}
            aria-controls={`cla-tabpanel-${t.id}`}
            onClick={() => handleTabSwitch(t.id)}
            class={`px-4 py-2 min-h-[44px] rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 ${
              effectiveTab === t.id
                ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs border border-slate-200 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Icon name={t.icon} size={14} className="mr-1.5" />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      {validationMsg && (
        <div
          role={validationMsg.ok ? 'status' : 'alert'}
          class={`p-3 rounded-xl text-xs font-medium border ${
            validationMsg.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 text-emerald-900 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/50 border-red-300 text-red-900 dark:text-red-200'
          }`}
        >
          {validationMsg.text}
        </div>
      )}

      {/* Active Tab Content */}
      <div
        role="tabpanel"
        id={`cla-tabpanel-${effectiveTab}`}
        aria-labelledby={`cla-tab-${effectiveTab}`}
      >
        {!isNew && effectiveTab === 'live' && detail && (
          <ClaLiveCockpit
            key={claName}
            detail={detail}
            liveTelemetry={liveTelemetry}
            lastTelemetryClientMs={lastTelemetryClientMs}
            subscribeClaConsole={subscribeClaConsole}
            sseStatus={sseStatus}
            canManageAdmin={canManageAdmin}
            onActionDone={() => fetchDetail(true)}
            onOpenCatLink={() => handleTabSwitch('config')}
            initialOpenContact={initialOpenContact}
            onInitialOpenContactHandled={onInitialOpenContactHandled}
            peerStatuses={peerStatuses}
            onForceConnectPeer={onForceConnectPeer}
            connectingPeer={connectingPeer}
            connectMessage={connectMessage}
            onDismissConnectMessage={onDismissConnectMessage}
          />
        )}

        {effectiveTab === 'config' && (
          <ClaConfigTab
            key={`${claName}-${resetSeq}`}
            draft={draft}
            onChange={handleDraftChange}
            isNew={isNew}
            networkLocked={networkLocked}
            inheritedCallsign={resolvedInheritedCallsign}
            stationNodeId={stationNodeId}
            canManageAdmin={canManageAdmin}
            onJsonValidityChange={setOtherJsonValid}
            onFieldValidityChange={setFieldsValid}
          />
        )}

        {effectiveTab === 'peers' && (
          <ClaPeersScheduleTab
            key={claName}
            draft={draft}
            onChange={handleDraftChange}
            nextWindowsUtc={nextWindowsUtc}
            canManageAdmin={canManageAdmin}
            onCallNow={
              isNew
                ? undefined
                : async (peer) => {
                    if (
                      dirty &&
                      !window.confirm(
                        'You have unsaved peer/config changes. Opening a window now uses the saved config. Continue?',
                      )
                    ) {
                      return;
                    }
                    const result = await postClaAction(claName, 'open-window', {
                      peer,
                      duration_sec: 180,
                    });
                    if (!result.ok) {
                      setValidationMsg({ ok: false, text: result.error || 'Call failed' });
                      return;
                    }
                    handleTabSwitch('live');
                    await fetchDetail(true);
                  }
            }
          />
        )}
      </div>

      {/* Sticky Unsaved Changes Bar (Dirty State) */}
      {dirty && canManageAdmin && (
        <div class="fixed bottom-20 md:bottom-4 left-4 right-4 max-w-5xl mx-auto z-40 p-3.5 rounded-2xl shadow-xl border-2 border-emerald-500 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
          <span class="text-xs font-bold text-slate-900 dark:text-white">
            ● Unsaved configuration changes
            {!otherJsonValid && (
              <span class="ml-2 text-red-700 dark:text-red-400">
                (Fix invalid custom configuration syntax before saving)
              </span>
            )}
            {otherJsonValid && !fieldsValid && (
              <span class="ml-2 text-red-700 dark:text-red-400">
                (Fix invalid field values before saving)
              </span>
            )}
          </span>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                if (isNew) {
                  onBack();
                } else if (detail) {
                  setDraft(
                    JSON.parse(
                      JSON.stringify(
                        detail.summary.config || { name: claName, type: detail.summary.cla_type },
                      ),
                    ),
                  );
                  setDirty(false);
                  setOtherJsonValid(true);
                  setFieldsValid(true);
                  setResetSeq((s) => s + 1);
                }
              }}
              class="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
            >
              Discard
            </button>
            <button
              type="button"
              disabled={validating || saving || !otherJsonValid || !fieldsValid}
              onClick={handleValidateDryRun}
              class="px-3 py-1.5 text-xs font-semibold rounded-lg border border-sky-400 text-sky-800 dark:text-sky-200 cursor-pointer disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
            >
              {validating ? 'Validating...' : 'Validate (Dry-Run)'}
            </button>
            <button
              type="button"
              disabled={saving || !otherJsonValid || !fieldsValid}
              onClick={handleSave}
              class="px-4 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
            >
              {saving ? 'Saving...' : 'Save & Apply'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
