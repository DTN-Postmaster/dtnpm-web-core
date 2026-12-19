/**
 * Web Notification API utilities for background operator alerts.
 */

export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermissionState {
  if (!isNotificationSupported()) {
    return 'unsupported';
  }
  return Notification.permission as NotificationPermissionState;
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (!isNotificationSupported()) {
    return 'unsupported';
  }
  try {
    const perm = await Notification.requestPermission();
    return perm as NotificationPermissionState;
  } catch (err) {
    console.warn('Failed to request notification permission', err);
    return Notification.permission as NotificationPermissionState;
  }
}

export interface ChatNotificationInput {
  sender_eid?: string | null;
  conversation_peer?: string | null;
  content?: string | null;
}

export interface ChatNotificationPayload {
  title: string;
  body: string;
  tag: string;
}

const MAX_NOTIFICATION_BODY_LENGTH = 240;

export function buildChatNotificationPayload(
  msg: ChatNotificationInput | null | undefined
): ChatNotificationPayload {
  const sender =
    (typeof msg?.sender_eid === 'string' && msg.sender_eid.trim()) ||
    (typeof msg?.conversation_peer === 'string' && msg.conversation_peer.trim()) ||
    'Unknown station';

  const rawContent = typeof msg?.content === 'string' ? msg.content.trim() : '';
  const body =
    rawContent.length > MAX_NOTIFICATION_BODY_LENGTH
      ? `${rawContent.slice(0, MAX_NOTIFICATION_BODY_LENGTH - 3)}...`
      : rawContent || 'New message received';

  return {
    title: `[DTN Chat] ${sender}`,
    body,
    tag: `dtn-chat-${sender}`,
  };
}

export function isNotificationEnabled(): boolean {
  if (!isNotificationSupported()) return false;
  try {
    const stored = localStorage.getItem('dtn_web_notifications_enabled');
    return stored !== 'false' && Notification.permission === 'granted';
  } catch {
    return Notification.permission === 'granted';
  }
}

export function setNotificationEnabled(enabled: boolean) {
  try {
    localStorage.setItem('dtn_web_notifications_enabled', enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function sendWebNotification(
  title: string,
  options?: NotificationOptions,
  onClick?: () => void
): Notification | null {
  if (!isNotificationSupported() || !isNotificationEnabled()) {
    return null;
  }

  try {
    const notif = new Notification(title, {
      icon: '/icons/icon.svg',
      badge: '/icons/icon.svg',
      ...options,
    });

    if (onClick) {
      notif.onclick = (event) => {
        event.preventDefault();
        window.focus();
        onClick();
        notif.close();
      };
    }

    return notif;
  } catch (err) {
    console.warn('Failed to dispatch web notification', err);
    return null;
  }
}
