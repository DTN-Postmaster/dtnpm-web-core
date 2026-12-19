import { h } from 'preact';
import { useState } from 'preact/hooks';
import { NotificationPermissionState } from '../utils/notifications';
import {
  dismissIosInstallGuide,
  isIosInstallGuideDismissed,
  isIosSafari,
} from '../utils/pwa';
import { AuthState } from './LoginModal';
import { Icon, type IconName } from './Icon';

export type NavTabId = 'station' | 'chat' | 'files' | 'senml' | 'send';

interface NavbarProps {
  activeTab: NavTabId | 'config' | 'bundles' | 'logs';
  onTabChange: (tab: NavTabId) => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  notificationPermission?: NotificationPermissionState;
  notificationEnabled?: boolean;
  onToggleNotification?: () => void;
  sseStatus: 'connected' | 'disconnected' | 'connecting';
  stationCallsign?: string;
  nodeId?: string;
  unreadChatCount?: number;
  unreadFilesCount?: number;
  enabledModules?: string[];
  canInstall?: boolean;
  onInstall?: () => void;
  authState?: AuthState | null;
  onLogout?: () => void;
}

export function Navbar({
  activeTab,
  onTabChange,
  darkMode,
  onToggleDarkMode,
  soundEnabled,
  onToggleSound,
  notificationPermission = 'unsupported',
  notificationEnabled = false,
  onToggleNotification,
  sseStatus,
  stationCallsign,
  nodeId,
  unreadChatCount = 0,
  unreadFilesCount = 0,
  enabledModules,
  canInstall = false,
  onInstall,
  authState,
  onLogout,
}: NavbarProps) {
  const [showIosInstallGuide, setShowIosInstallGuide] = useState<boolean>(
    () => isIosSafari() && !isIosInstallGuideDismissed()
  );

  const handleDismissIosInstallGuide = () => {
    dismissIosInstallGuide();
    setShowIosInstallGuide(false);
  };

  const allTabs: Array<{
    id: NavTabId;
    label: string;
    shortLabel: string;
    icon: IconName;
    count?: number;
    moduleId?: string;
  }> = [
    { id: 'station', label: 'Station', shortLabel: 'Station', icon: 'settings' },
    { id: 'chat', label: 'Chat', shortLabel: 'Chat', icon: 'message-square', count: unreadChatCount, moduleId: 'chat' },
    { id: 'files', label: 'Files', shortLabel: 'Files', icon: 'folder', count: unreadFilesCount, moduleId: 'files' },
    { id: 'senml', label: 'SenML', shortLabel: 'SenML', icon: 'activity', moduleId: 'senml' },
    { id: 'send', label: 'Send Bundle', shortLabel: 'Send', icon: 'mail' },
  ];
  const tabs = enabledModules
    ? allTabs.filter((t) => !('moduleId' in t) || enabledModules.includes(t.moduleId!))
    : allTabs;

  const isTabActive = (tabId: NavTabId) => {
    if (activeTab === tabId) return true;
    if (tabId === 'station' && (activeTab === 'config' || activeTab === 'bundles' || activeTab === 'logs')) return true;
    return false;
  };

  return (
    <>
      {/* Top Header */}
      <header class="bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 shadow-sm sticky top-0 z-30">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between h-16">
          <div class="flex items-center space-x-3">
            <div class="flex items-center justify-center w-10 h-10 rounded-xl bg-emerald-600 text-white shadow-md shrink-0">
              <Icon name="radio" size={20} />
            </div>
            <div>
              <div class="flex items-center space-x-2">
                <span class="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                  DTN Postmaster
                </span>
                <span class="px-2 py-0.5 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
                  Hamradio
                </span>
                {/* SSE Live status pill */}
                <span
                  class={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    sseStatus === 'connected'
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                      : sseStatus === 'connecting'
                      ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                      : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                  }`}
                  title={`SSE real-time stream is ${sseStatus}`}
                >
                  <span
                    class={`w-1.5 h-1.5 rounded-full ${
                      sseStatus === 'connected'
                        ? 'bg-emerald-500'
                        : sseStatus === 'connecting'
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                    }`}
                  />
                  <span class="hidden sm:inline">{sseStatus === 'connected' ? 'Live' : sseStatus}</span>
                </span>
              </div>
              <div class={`text-xs text-slate-500 dark:text-slate-400 ${stationCallsign ? 'font-mono' : ''}`}>
                {stationCallsign ? (
                  <span>
                    <strong class="text-emerald-600 dark:text-emerald-400 font-semibold">{stationCallsign}</strong>
                    {nodeId ? ` · ${nodeId}` : ''}
                  </span>
                ) : (
                  'DTN BPv7 Station'
                )}
              </div>
            </div>
          </div>

          {/* Desktop Navigation Tabs */}
          <nav aria-label="Main navigation" class="hidden md:flex items-center space-x-1 lg:space-x-2">
            {tabs.map((tab) => {
              const isActive = isTabActive(tab.id);
              return (
                <button
                  key={tab.id}
                  onClick={() => onTabChange(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  class={`px-3 py-2 text-sm font-medium rounded-lg transition-colors flex items-center space-x-1.5 relative ${
                    isActive
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/50'
                  }`}
                >
                  <Icon name={tab.icon} size={16} />
                  <span>{tab.label}</span>
                  {tab.count !== undefined && tab.count > 0 && (
                    <span
                      class="inline-flex items-center justify-center px-1.5 py-0.5 text-xs font-bold leading-none text-white bg-emerald-600 rounded-full shadow-sm ml-1"
                      aria-label={`${tab.count} unread`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Controls: Install, Sound & Theme */}
          <div class="flex items-center space-x-1.5">
            {canInstall && (
              <button
                onClick={onInstall}
                class="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs flex items-center space-x-1 transition-colors"
                title="Install app on this device"
                aria-label="Install PWA on this device"
              >
                <Icon name="smartphone" size={14} />
                <span class="hidden sm:inline">Install</span>
              </button>
            )}

            {/* Web Push / Desktop Notification toggle */}
            {notificationPermission !== 'unsupported' && (
              <button
                onClick={onToggleNotification}
                title={
                  notificationPermission === 'denied'
                    ? 'System notifications blocked by browser (change in site settings)'
                    : notificationEnabled
                    ? 'Disable background system notifications'
                    : 'Enable background system notifications'
                }
                aria-label={
                  notificationPermission === 'denied'
                    ? 'System notifications blocked'
                    : notificationEnabled
                    ? 'Disable system notifications'
                    : 'Enable system notifications'
                }
                class={`p-2 rounded-lg transition-colors min-h-[48px] min-w-[48px] flex items-center justify-center ${
                  notificationPermission === 'denied'
                    ? 'text-rose-400 opacity-60 cursor-not-allowed hover:bg-rose-50 dark:hover:bg-rose-950/30'
                    : notificationEnabled
                    ? 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50'
                    : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/50'
                }`}
              >
                <Icon
                  name={
                    notificationPermission === 'denied'
                      ? 'bell-off'
                      : notificationEnabled
                      ? 'bell-ring'
                      : 'bell'
                  }
                  size={18}
                />
              </button>
            )}

            {/* Sound Notification toggle */}
            <button
              onClick={onToggleSound}
              title={soundEnabled ? 'Disable audio notification chime' : 'Enable audio notification chime on incoming messages'}
              aria-label={soundEnabled ? 'Disable audio notification chime' : 'Enable audio notification chime on incoming messages'}
              class={`p-2 rounded-lg transition-colors min-h-[48px] min-w-[48px] flex items-center justify-center ${
                soundEnabled
                  ? 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50'
                  : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/50'
              }`}
            >
              <Icon name={soundEnabled ? 'volume-2' : 'volume-x'} size={18} />
            </button>

            {/* User identity & role badge + optional Logout */}
            {authState?.authenticated && authState.auth_mode !== 'none' && (
              <div class="flex items-center space-x-1.5 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200">
                <Icon name="user" size={14} />
                <span class="font-mono font-semibold">{authState.username || 'user'}</span>
                <span class="hidden sm:inline px-1.5 py-0.5 text-[10px] rounded bg-emerald-100 dark:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 font-semibold">
                  {authState.roles[0] || 'Viewer'}
                </span>
                {authState.auth_mode === 'local' && onLogout && (
                  <button
                    onClick={onLogout}
                    title="Sign out"
                    aria-label="Sign out"
                    class="ml-1 pl-1.5 border-l border-slate-300 dark:border-slate-500 text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 cursor-pointer transition-colors"
                  >
                    <Icon name="log-out" size={14} />
                  </button>
                )}
              </div>
            )}

            {/* Theme toggle */}
            <button
              onClick={onToggleDarkMode}
              title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-pressed={darkMode}
              class="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700/50 transition-colors min-h-[48px] min-w-[48px] flex items-center justify-center"
            >
              <Icon name={darkMode ? 'sun' : 'moon'} size={18} />
            </button>
          </div>
        </div>
      </header>

      {/* iOS / Safari Add to Home Screen guidance banner */}
      {!canInstall && showIosInstallGuide && (
        <div
          role="region"
          aria-label="Install app on iOS Safari"
          class="bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-700"
        >
          <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex items-center justify-between gap-3 text-xs text-slate-700 dark:text-slate-200">
            <div class="flex items-center flex-wrap gap-1.5">
              <Icon name="smartphone" size={15} className="text-emerald-600 dark:text-emerald-400" />
              <span class="font-semibold text-slate-900 dark:text-white">Install app:</span>
              <span class="inline-flex items-center flex-wrap gap-1">
                <span>Tap</span>
                <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 font-medium text-slate-800 dark:text-slate-100">
                  <Icon name="share" size={12} />
                  <span>Share</span>
                </span>
                <span aria-hidden="true">&gt;</span>
                <span class="sr-only">, then</span>
                <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 font-medium text-slate-800 dark:text-slate-100">
                  <Icon name="square-plus" size={12} />
                  <span>Add to Home Screen</span>
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={handleDismissIosInstallGuide}
              class="p-2 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 transition-colors shrink-0 min-h-[48px] min-w-[48px] flex items-center justify-center"
              title="Dismiss iOS install guide"
              aria-label="Dismiss iOS install guide"
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar (Fixed thumb zone) */}
      <nav
        aria-label="Mobile navigation"
        class="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-[env(safe-area-inset-bottom)] shadow-lg flex items-center justify-around h-16"
      >
        {tabs.map((tab) => {
          const isActive = isTabActive(tab.id);
          return (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              class={`flex-1 flex flex-col items-center justify-center py-1 min-h-[48px] min-w-[48px] text-[11px] font-medium transition-colors relative ${
                isActive
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Icon name={tab.icon} size={18} className="mb-1" />
              <span class="truncate max-w-[54px]">{tab.shortLabel}</span>
              {tab.count !== undefined && tab.count > 0 && (
                <span
                  class="absolute top-1 right-2 inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-bold leading-none text-white bg-emerald-600 rounded-full shadow-xs"
                  aria-label={`${tab.count} unread`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </>
  );
}
