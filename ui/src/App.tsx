import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { Navbar, NavTabId } from './components/Navbar';
import { Icon } from './components/Icon';
import { LoginModal, AuthState } from './components/LoginModal';
import { ConfigView, StationConfig, ActiveService, StationSubTab } from './components/ConfigView';
import { ClaConsoleEntry, ClaTelemetryItem } from './components/cla/types';
import { ClaDetailTab } from './components/cla/ClaDetailView';
import { SendBundleView } from './components/SendBundleView';
import { ChatView, ChatMessage } from '@dtnpm/mod-chat-ui';
import { FilesView } from '@dtnpm/mod-files-ui';
import { SenmlView } from '@dtnpm/mod-senml-ui';
import { LogRecord } from './components/LogsView';
import { playChime, VoiceCapabilities, EMPTY_VOICE_CAPABILITIES } from './utils/audio';
import {
  buildChatNotificationPayload,
  getNotificationPermission,
  requestNotificationPermission,
  isNotificationEnabled,
  setNotificationEnabled as persistNotificationEnabled,
  sendWebNotification,
  NotificationPermissionState,
} from './utils/notifications';
import {
  subscribePwaInstall,
  promptPwaInstall,
  subscribePwaUpdate,
  applyPwaUpdate,
  subscribeNetworkStatus,
} from './utils/pwa';

function parseHash(hash: string): {
  tab: NavTabId;
  stationSubTab?: StationSubTab;
  claName?: string | null;
  claTab?: ClaDetailTab;
  fileId: string | null;
  destination: string | null;
} {
  const clean = hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = clean.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const head = segments[0] || 'station';

  let destination: string | null = null;
  if (queryPart) {
    const params = new URLSearchParams(queryPart);
    destination = params.get('to') || params.get('dest');
  }

  if (head === 'chat') {
    return { tab: 'chat', fileId: null, destination };
  } else if (head === 'files') {
    const fileId = segments[1] ? decodeURIComponent(segments.slice(1).join('/')) : null;
    return { tab: 'files', fileId, destination };
  } else if (head === 'senml') {
    return { tab: 'senml', fileId: null, destination };
  } else if (head === 'rego_routing') {
    return { tab: 'station', stationSubTab: 'rego_routing', fileId: null, destination };
  } else if (head === 'send') {
    return { tab: 'send', fileId: null, destination };
  } else if (head === 'bundles') {
    return { tab: 'station', stationSubTab: 'bundles', fileId: null, destination };
  } else if (head === 'logs') {
    return { tab: 'station', stationSubTab: 'logs', fileId: null, destination };
  } else if (head === 'atlas') {
    return { tab: 'station', stationSubTab: 'atlas', fileId: null, destination };
  } else if (head === 'station' || head === 'config') {
    const validSubTabs: StationSubTab[] = ['radio', 'atlas', 'routes', 'rego_routing', 'security', 'bundles', 'logs', 'advanced'];
    const rawSub = segments[1] === 'rego' ? 'rego_routing' : segments[1];
    const sub = rawSub as StationSubTab;
    const stationSubTab: StationSubTab = validSubTabs.includes(sub) ? sub : 'radio';
    let claName: string | null = null;
    let claTab: ClaDetailTab = 'live';
    if (stationSubTab === 'radio' && segments[2]) {
      claName = decodeURIComponent(segments[2]);
      if (segments[3] === 'config' || segments[3] === 'peers' || segments[3] === 'live') {
        claTab = segments[3];
      }
    }
    return { tab: 'station', stationSubTab, claName, claTab, fileId: null, destination };
  }
  return { tab: 'station', stationSubTab: 'radio', claName: null, claTab: 'live', fileId: null, destination };
}

export function App() {
  const initialNav = parseHash(window.location.hash);
  const [activeTab, setActiveTab] = useState<NavTabId>(initialNav.tab);
  const [stationSubTab, setStationSubTab] = useState<StationSubTab>(initialNav.stationSubTab || 'radio');
  const [selectedClaName, setSelectedClaName] = useState<string | null>(initialNav.claName || null);
  const [selectedClaTab, setSelectedClaTab] = useState<ClaDetailTab>(initialNav.claTab || 'live');
  const [claTelemetryMap, setClaTelemetryMap] = useState<Record<string, ClaTelemetryItem>>({});
  const [lastTelemetryClientMs, setLastTelemetryClientMs] = useState<number | null>(null);
  const [lastTelemetryMsByCla, setLastTelemetryMsByCla] = useState<Record<string, number>>({});
  const consoleListenersRef = useRef<Set<(entry: ClaConsoleEntry) => void>>(new Set());
  const subscribeClaConsole = useRef((cb: (entry: ClaConsoleEntry) => void) => {
    consoleListenersRef.current.add(cb);
    return () => {
      consoleListenersRef.current.delete(cb);
    };
  }).current;
  const [claRefreshTick, setClaRefreshTick] = useState(0);
  const [sseReconnectTick, setSseReconnectTick] = useState(0);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(initialNav.fileId);
  const [sendDestination, setSendDestination] = useState<string | null>(initialNav.destination);
  const [voiceCapabilities, setVoiceCapabilities] = useState<VoiceCapabilities>(EMPTY_VOICE_CAPABILITIES);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return (
      localStorage.getItem('theme') === 'dark' ||
      (!('theme' in localStorage) &&
        window.matchMedia('(prefers-color-scheme: dark)').matches)
    );
  });

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    return localStorage.getItem('dtn_sound_notifications') !== 'false';
  });
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const [config, setConfig] = useState<StationConfig | null>(null);
  const [services, setServices] = useState<ActiveService[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bundlesKey, setBundlesKey] = useState(0);
  const [unreadChatTotal, setUnreadChatTotal] = useState(0);
  const [unreadFilesTotal, setUnreadFilesTotal] = useState(0);
  const [enabledModules, setEnabledModules] = useState<string[]>(['chat', 'files', 'senml']);
  const enabledModulesRef = useRef(enabledModules);
  enabledModulesRef.current = enabledModules;
  const [lastChatMessage, setLastChatMessage] = useState<ChatMessage | null>(null);

  const [sseStatus, setSseStatus] = useState<'connected' | 'disconnected' | 'connecting'>('connecting');
  const [incomingLog, setIncomingLog] = useState<LogRecord | null>(null);
  const [authState, setAuthState] = useState<AuthState | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  // PWA & Network status states
  const [canInstall, setCanInstall] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [isOnline, setIsOnline] = useState(true);

  // Web Notification states
  const [notifPermission, setNotifPermission] = useState<NotificationPermissionState>(() =>
    getNotificationPermission()
  );
  const [notifEnabled, setNotifEnabled] = useState<boolean>(() => isNotificationEnabled());
  const notifEnabledRef = useRef(notifEnabled);
  notifEnabledRef.current = notifEnabled;

  const handleToggleNotification = async () => {
    if (notifPermission === 'default') {
      const perm = await requestNotificationPermission();
      setNotifPermission(perm);
      if (perm === 'granted') {
        setNotifEnabled(true);
        persistNotificationEnabled(true);
        sendWebNotification('DTN Postmaster', {
          body: 'Notifications enabled for alerts and chat messages.',
        });
      }
    } else if (notifPermission === 'granted') {
      const next = !notifEnabled;
      setNotifEnabled(next);
      persistNotificationEnabled(next);
    }
  };

  useEffect(() => {
    const unsubInstall = subscribePwaInstall(setCanInstall);
    const unsubUpdate = subscribePwaUpdate(() => setUpdateAvailable(true));
    const unsubNet = subscribeNetworkStatus(setIsOnline);

    return () => {
      unsubInstall();
      unsubUpdate();
      unsubNet();
    };
  }, []);

  const handleInstallClick = async () => {
    const installed = await promptPwaInstall();
    if (installed) {
      setCanInstall(false);
    }
  };

  // Sync state with browser hash navigation
  useEffect(() => {
    const handleHashChange = () => {
      const nav = parseHash(window.location.hash);
      setActiveTab(nav.tab);
      if (nav.stationSubTab) {
        setStationSubTab(nav.stationSubTab);
      }
      setSelectedClaName(nav.claName || null);
      if (nav.claTab) {
        setSelectedClaTab(nav.claTab);
      }
      setSelectedFileId(nav.fileId);
      if (nav.destination) {
        setSendDestination(nav.destination);
      }
    };

    // Immediate check on mount in case hash changed during initial render
    handleHashChange();

    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('popstate', handleHashChange);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('popstate', handleHashChange);
    };
  }, []);

  const navigateToTab = (tab: NavTabId) => {
    setActiveTab(tab);
    if (tab === 'files') {
      window.location.hash = '#/files';
      setSelectedFileId(null);
    } else if (tab === 'station') {
      window.location.hash = stationSubTab ? `#/station/${stationSubTab}` : '#/station/radio';
    } else {
      window.location.hash = '#/' + tab;
    }
  };

  const handleStationSubTabChange = (subTab: StationSubTab) => {
    setStationSubTab(subTab);
    window.location.hash = `#/station/${subTab}`;
  };

  const handleSelectFile = (id: string | null) => {
    setSelectedFileId(id);
    if (id) {
      window.location.hash = `#/files/${encodeURIComponent(id)}`;
    } else {
      window.location.hash = '#/files';
    }
  };

  const handleReplyFile = (sourceEid: string) => {
    setSendDestination(sourceEid);
    window.location.hash = `#/send?dest=${encodeURIComponent(sourceEid)}`;
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    localStorage.setItem('dtn_sound_notifications', next ? 'true' : 'false');
    if (next) {
      playChime();
    }
  };

  // Dark mode effect
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [darkMode]);

  // Initial data loading
  const fetchConfig = async () => {
    try {
      const res = await fetch('/api/v1/config');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setConfig(data);
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Failed to fetch config');
    }
  };

  const fetchServices = async () => {
    try {
      const res = await fetch('/api/v1/services');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setServices(data);
    } catch (err) {
      console.warn('Failed to fetch services', err);
    }
  };

  const fetchCapabilities = async (): Promise<string[]> => {
    try {
      const res = await fetch('/api/capabilities');
      if (!res.ok) return ['chat', 'files', 'senml'];
      const data = await res.json();
      if (data?.voice && typeof data.voice === 'object') {
        setVoiceCapabilities({
          ffmpeg_available: Boolean(data.voice.ffmpeg_available),
          opus_transcode: Boolean(data.voice.opus_transcode),
          codec2: Boolean(data.voice.codec2),
          codec2_modes: Array.isArray(data.voice.codec2_modes) ? data.voice.codec2_modes : [],
          opus_bitrates_kbps: Array.isArray(data.voice.opus_bitrates_kbps)
            ? data.voice.opus_bitrates_kbps
            : [],
        });
      }
      if (Array.isArray(data?.modules)) {
        const ids = data.modules
          .map((m: any) => (typeof m === 'string' ? m : m?.id))
          .filter(Boolean);
        setEnabledModules(ids);
        return ids;
      }
    } catch (err) {
      console.warn('Failed to fetch capabilities', err);
    }
    return ['chat', 'files', 'senml'];
  };

  const fetchUnreadChat = async () => {
    try {
      const res = await fetch('/api/chat/v1/conversations');
      if (!res.ok) return;
      const convs = await res.json();
      if (Array.isArray(convs)) {
        const total = convs.reduce((sum: number, c: any) => sum + (c.unread_count || 0), 0);
        setUnreadChatTotal(total);
      }
    } catch (err) {
      console.warn('Failed to fetch unread chat count', err);
    }
  };

  const fetchUnreadFiles = async () => {
    try {
      const res = await fetch('/api/files/v1/unread');
      if (!res.ok) return;
      const data = await res.json();
      const count = data.unread_count ?? data.unread ?? 0;
      setUnreadFilesTotal(count);
    } catch (err) {
      console.warn('Failed to fetch unread files count', err);
    }
  };

  const fetchAuthMe = async (): Promise<AuthState> => {
    const fallback: AuthState = {
      authenticated: true,
      username: 'anonymous',
      roles: ['Admin'],
      auth_mode: 'none',
      capabilities: {
        can_manage_clas: true,
        can_restart_server: true,
        can_inject_bundles: true,
      },
    };
    try {
      const res = await fetch('/api/v1/auth/me');
      if (res.ok) {
        const data: AuthState = await res.json();
        setAuthState(data);
        setAuthChecked(true);
        return data;
      }
    } catch (err) {
      console.warn('Failed to fetch /api/v1/auth/me', err);
    }
    setAuthState(fallback);
    setAuthChecked(true);
    return fallback;
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/v1/auth/logout', { method: 'POST' });
    } catch (err) {
      console.warn('Logout request failed', err);
    }
    await fetchAuthMe();
  };

  const refreshAll = async () => {
    setLoading(true);
    const mods = await fetchCapabilities();
    await Promise.all([
      fetchConfig(),
      fetchServices(),
      mods.includes('chat') ? fetchUnreadChat() : Promise.resolve(),
      mods.includes('files') ? fetchUnreadFiles() : Promise.resolve(),
    ]);
    setLoading(false);
  };

  useEffect(() => {
    (async () => {
      const auth = await fetchAuthMe();
      if (auth.auth_mode !== 'local' || auth.authenticated) {
        await refreshAll();
      } else {
        setLoading(false);
      }
    })();
  }, []);

  // Setup Server-Sent Events (SSE) listener for reactive updates
  useEffect(() => {
    if (!authChecked) return;
    if (authState?.auth_mode === 'local' && !authState.authenticated) {
      return;
    }
    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;
    try {
      const qs = new URLSearchParams();
      if (activeTab === 'station' && stationSubTab === 'logs') {
        qs.set('logs', 'true');
      }
      if (activeTab === 'station' && stationSubTab === 'radio') {
        qs.set('cla_telemetry', 'true');
        if (selectedClaName && selectedClaName !== 'new' && selectedClaTab === 'live') {
          qs.set('cla_console', selectedClaName);
        }
      } else {
        setLastTelemetryClientMs(null);
        setLastTelemetryMsByCla({});
      }
      const queryStr = qs.toString();
      const sseUrl = queryStr ? `/api/v1/events?${queryStr}` : '/api/v1/events';
      setSseStatus('connecting');
      es = new EventSource(sseUrl);

      es.onopen = () => {
        setSseStatus('connected');
      };

      es.onerror = () => {
        setSseStatus('disconnected');
        if (es && es.readyState === EventSource.CLOSED && reconnectTimer === null) {
          reconnectTimer = window.setTimeout(() => {
            setSseReconnectTick((t) => t + 1);
          }, 3000);
        }
      };

      es.addEventListener('services_update', (e) => {
        try {
          const updated: ActiveService[] = JSON.parse(e.data);
          setServices(updated);
        } catch (err) {
          console.error('Failed to parse services_update event', err);
        }
      });

      es.addEventListener('bundles_update', () => {
        setBundlesKey((k) => k + 1);
        if (enabledModulesRef.current.includes('files')) {
          fetchUnreadFiles();
        }
      });

      es.addEventListener('chat_message', (e) => {
        try {
          const msg: ChatMessage = JSON.parse(e.data);
          setLastChatMessage(msg);
          fetchUnreadChat();
          if (soundEnabledRef.current) {
            playChime();
          }
          if (
            document.visibilityState === 'hidden' &&
            notifEnabledRef.current &&
            msg?.direction !== 'outbound'
          ) {
            const payload = buildChatNotificationPayload(msg);
            sendWebNotification(
              payload.title,
              {
                body: payload.body,
                tag: payload.tag,
              },
              () => navigateToTab('chat')
            );
          }
        } catch (err) {
          console.error('Failed to parse chat_message event', err);
        }
      });

      es.addEventListener('file_received', () => {
        setBundlesKey((k) => k + 1);
        fetchUnreadFiles();
        if (soundEnabledRef.current) {
          playChime();
        }
      });

      es.addEventListener('cla_state_changed', () => {
        fetchConfig();
        setClaRefreshTick((t) => t + 1);
      });

      es.addEventListener('cla_console_line', (e) => {
        try {
          const entry: ClaConsoleEntry = JSON.parse(e.data);
          if (entry?.cla) {
            for (const cb of consoleListenersRef.current) {
              cb(entry);
            }
          }
        } catch (err) {
          console.error('Failed to parse cla_console_line event', err);
        }
      });

      es.addEventListener('cla_telemetry', (e) => {
        try {
          const payload = JSON.parse(e.data);
          if (Array.isArray(payload?.clas)) {
            const now = Date.now();
            const next: Record<string, ClaTelemetryItem> = {};
            const nextMs: Record<string, number> = {};
            for (const item of payload.clas) {
              if (item?.name) {
                next[item.name] = item;
                nextMs[item.name] = now;
              }
            }
            setClaTelemetryMap(next);
            setLastTelemetryClientMs(now);
            setLastTelemetryMsByCla((prev) => ({ ...prev, ...nextMs }));
          }
        } catch (err) {
          console.error('Failed to parse cla_telemetry event', err);
        }
      });

      es.addEventListener('contact_window', () => {
        fetchConfig();
        setClaRefreshTick((t) => t + 1);
      });

      es.addEventListener('log_entry', (e) => {
        try {
          const log: LogRecord = JSON.parse(e.data);
          setIncomingLog(log);
        } catch (err) {
          console.error('Failed to parse log_entry event', err);
        }
      });
    } catch (err) {
      console.warn('Failed to initialize EventSource SSE connection', err);
      setSseStatus('disconnected');
    }

    return () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (es) {
        es.close();
      }
    };
  }, [
    activeTab,
    stationSubTab,
    selectedClaName,
    selectedClaTab,
    authChecked,
    authState?.auth_mode,
    authState?.authenticated,
    sseReconnectTick,
  ]);

  // Collect known peer candidates from config safely
  const peerSuggestions: string[] = Array.from(
    new Set([
      ...(config?.clas || []).flatMap((c: any) => {
        const list: string[] = [];
        if (Array.isArray(c.peers)) {
          for (const p of c.peers) {
            if (typeof p === 'string') list.push(p);
            else if (p && typeof p === 'object') {
              if (p.callsign) list.push(p.callsign);
              if (p['node-id'] || p.node_id) list.push(p['node-id'] || p.node_id);
            }
          }
        } else if (c.peers && typeof c.peers === 'object') {
          list.push(...Object.keys(c.peers));
        }
        if (typeof c.connect === 'string') {
          list.push(c.connect);
        } else if (Array.isArray(c.connect)) {
          list.push(...c.connect);
        }
        return list;
      }),
      ...(config?.routes || []).flatMap((r: any) => {
        const list: string[] = [];
        if (r.next_hop) list.push(r.next_hop);
        if (r['next-hop']) list.push(r['next-hop']);
        if (typeof r.pattern === 'string' && r.pattern.startsWith('dtn://') && !r.pattern.includes('**')) {
          const clean = r.pattern.replace('dtn://', '').replace('/*', '').replace('*', '');
          if (clean && !clean.includes('/')) list.push(clean);
        }
        return list;
      }),
    ])
  ).filter(Boolean);

  return (
    <div class="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-900 transition-colors">
      <a
        href="#main-content"
        class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:bg-emerald-600 focus:text-white focus:rounded-lg focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-white text-sm font-semibold"
      >
        Skip to main content
      </a>

      {/* Offline Status Warning Banner */}
      {!isOnline && (
        <div class="bg-amber-500 text-slate-950 px-4 py-2 text-xs font-semibold text-center flex items-center justify-center space-x-2 shadow-sm">
          <Icon name="radio" size={16} />
          <span>Offline mode active — Viewing locally cached messages and files.</span>
        </div>
      )}

      {/* PWA Update Banner */}
      {updateAvailable && (
        <div class="bg-emerald-600 text-white px-4 py-2 text-xs font-semibold flex items-center justify-between shadow-md">
          <div class="flex items-center space-x-2">
            <Icon name="zap" size={16} />
            <span>A new version of the application is available.</span>
          </div>
          <button
            onClick={applyPwaUpdate}
            class="px-3 py-1 bg-white text-emerald-800 rounded text-xs font-bold hover:bg-emerald-50 transition-colors shadow-xs"
          >
            Update
          </button>
        </div>
      )}

      {/* SSO / Reverse-Proxy Auth Missing Banner */}
      {authChecked && authState?.auth_mode === 'proxy' && !authState.authenticated && (
        <div class="bg-amber-600 text-white px-4 py-2 text-xs font-semibold text-center flex items-center justify-center space-x-2 shadow-sm">
          <Icon name="lock" size={16} />
          <span>
            SSO authentication required: no trusted proxy identity header detected. Read-only / anonymous access restricted.
          </span>
        </div>
      )}

      {/* Local Authentication Modal */}
      {authChecked && authState?.auth_mode === 'local' && !authState.authenticated && (
        <LoginModal
          stationCallsign={config?.callsign || undefined}
          onSuccess={(auth) => {
            setAuthState(auth);
            setError(null);
            refreshAll();
          }}
        />
      )}

      <Navbar
        activeTab={activeTab}
        onTabChange={navigateToTab}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode(!darkMode)}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        notificationPermission={notifPermission}
        notificationEnabled={notifEnabled}
        onToggleNotification={handleToggleNotification}
        sseStatus={sseStatus}
        stationCallsign={config?.callsign || undefined}
        nodeId={config?.node_id}
        unreadChatCount={unreadChatTotal}
        unreadFilesCount={unreadFilesTotal}
        enabledModules={enabledModules}
        canInstall={canInstall}
        onInstall={handleInstallClick}
        authState={authState}
        onLogout={handleLogout}
      />

      {/* Main content with bottom padding for mobile navigation bar */}
      <main id="main-content" class="flex-1 pb-20 md:pb-6" tabIndex={-1}>
        {activeTab === 'station' ? (
          <ConfigView
            config={config}
            services={services}
            loading={loading}
            error={error}
            onRefresh={refreshAll}
            activeSubTab={stationSubTab}
            onSubTabChange={handleStationSubTabChange}
            bundlesKey={bundlesKey}
            onSendReply={(dest) => {
              setSendDestination(dest);
              navigateToTab('send');
            }}
            incomingLog={incomingLog}
            sseStatus={sseStatus}
            canManageAdmin={authState?.capabilities?.can_manage_clas ?? true}
            enabledModules={enabledModules}
            selectedClaName={selectedClaName}
            selectedClaTab={selectedClaTab}
            onSelectCla={(name, tab) => {
              setSelectedClaName(name);
              setSelectedClaTab(tab || 'live');
              window.location.hash = name
                ? `#/station/radio/${encodeURIComponent(name)}/${tab || 'live'}`
                : '#/station/radio';
            }}
            claTelemetryMap={claTelemetryMap}
            lastTelemetryClientMs={lastTelemetryClientMs}
            lastTelemetryMsByCla={lastTelemetryMsByCla}
            subscribeClaConsole={subscribeClaConsole}
            claRefreshTick={claRefreshTick}
          />
        ) : activeTab === 'chat' ? (
          <ChatView
            stationCallsign={config?.callsign || undefined}
            stationNodeId={config?.node_id}
            peerSuggestions={peerSuggestions}
            lastReceivedChatMessage={lastChatMessage}
            onUnreadTotalChange={setUnreadChatTotal}
            sseStatus={sseStatus}
          />
        ) : activeTab === 'files' ? (
          <FilesView
            stationNodeId={config?.node_id}
            stationCallsign={config?.callsign || undefined}
            selectedBundleId={selectedFileId}
            onSelectBundle={handleSelectFile}
            onReply={handleReplyFile}
            onUnreadChange={setUnreadFilesTotal}
          />
        ) : activeTab === 'senml' ? (
          <SenmlView />
        ) : (
          <SendBundleView
            stationNodeId={config?.node_id}
            stationCallsign={config?.callsign || undefined}
            defaultDestination={sendDestination || undefined}
            voiceCapabilities={voiceCapabilities}
          />
        )}
      </main>

      <footer class="hidden md:block py-4 border-t border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400">
        DTN Postmaster · Amateur Radio DTN BPv7 (RFC 9171) Web Console
      </footer>
    </div>
  );
}
