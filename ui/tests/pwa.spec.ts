import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { isIosSafari, isStandalone } from '../src/utils/pwa';
import { buildChatNotificationPayload } from '../src/utils/notifications';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type SwListener = (event: any) => void;

function createSwHarness(
  fetchImpl: (req: Request) => Promise<Response>,
  initialCaches: Record<string, Record<string, Response>> = {}
) {
  const swPath = path.resolve(__dirname, '../public/sw.js');
  const swSource = fs.readFileSync(swPath, 'utf-8');

  const store = new Map<string, Map<string, Response>>();
  for (const [cacheName, entries] of Object.entries(initialCaches)) {
    const map = new Map<string, Response>();
    for (const [key, res] of Object.entries(entries)) {
      map.set(key, res);
    }
    store.set(cacheName, map);
  }

  const normalizeKey = (input: Request | string): string => {
    const raw = typeof input === 'string' ? input : input.url;
    const url = new URL(raw, 'https://station.local');
    return `${url.pathname}${url.search}`;
  };

  const makeCache = (cacheName: string) => {
    const getMap = () => {
      if (!store.has(cacheName)) {
        store.set(cacheName, new Map());
      }
      return store.get(cacheName)!;
    };

    return {
      async addAll(urls: string[]) {
        const map = getMap();
        for (const u of urls) {
          map.set(normalizeKey(u), new Response(`precached:${u}`, { status: 200 }));
        }
      },
      async put(req: Request | string, res: Response) {
        getMap().set(normalizeKey(req), res);
      },
      async match(req: Request | string) {
        const found = getMap().get(normalizeKey(req));
        return found ? found.clone() : undefined;
      },
    };
  };

  const cachesMock = {
    async open(cacheName: string) {
      return makeCache(cacheName);
    },
    async keys() {
      return Array.from(store.keys());
    },
    async delete(cacheName: string) {
      return store.delete(cacheName);
    },
    async match(req: Request | string) {
      for (const map of store.values()) {
        const found = map.get(normalizeKey(req));
        if (found) return found.clone();
      }
      return undefined;
    },
  };

  const listeners: Record<string, SwListener[]> = {};
  let skipWaitingCalls = 0;
  let clientsClaimCalls = 0;

  const selfMock: any = {
    location: new URL('https://station.local/sw.js'),
    addEventListener(type: string, cb: SwListener) {
      (listeners[type] ||= []).push(cb);
    },
    skipWaiting() {
      skipWaitingCalls += 1;
      return Promise.resolve();
    },
    clients: {
      claim() {
        clientsClaimCalls += 1;
        return Promise.resolve();
      },
    },
  };

  const context = vm.createContext({
    self: selfMock,
    caches: cachesMock,
    fetch: fetchImpl,
    URL,
    Request,
    Response,
    Headers,
    Promise,
  });

  vm.runInContext(swSource, context, { filename: 'sw.js' });

  const dispatchExtendable = async (type: string, extra: Record<string, any> = {}) => {
    const waitPromises: Promise<unknown>[] = [];
    const event = {
      ...extra,
      waitUntil(p: Promise<unknown>) {
        waitPromises.push(Promise.resolve(p));
      },
    };
    for (const cb of listeners[type] || []) {
      cb(event);
    }
    await Promise.all(waitPromises);
  };

  const dispatchFetch = async (
    urlPath: string,
    init: RequestInit & { mode?: string } = {}
  ): Promise<{ intercepted: boolean; response?: Response }> => {
    const fullUrl = urlPath.startsWith('http') ? urlPath : `https://station.local${urlPath}`;
    const headers = new Headers(init.headers);
    const request: any = {
      url: fullUrl,
      method: (init.method || 'GET').toUpperCase(),
      mode: init.mode || 'cors',
      headers,
    };

    let responsePromise: Promise<Response> | null = null;
    const waitPromises: Promise<unknown>[] = [];
    const event = {
      request,
      respondWith(p: Promise<Response> | Response) {
        responsePromise = Promise.resolve(p);
      },
      waitUntil(p: Promise<unknown>) {
        waitPromises.push(Promise.resolve(p));
      },
    };

    for (const cb of listeners.fetch || []) {
      cb(event);
    }

    if (!responsePromise) {
      return { intercepted: false };
    }
    const response = await responsePromise;
    await Promise.all(waitPromises);
    return { intercepted: true, response };
  };

  return {
    store,
    dispatchExtendable,
    dispatchFetch,
    dispatchMessage(data: any) {
      for (const cb of listeners.message || []) {
        cb({ data });
      }
    },
    get skipWaitingCalls() {
      return skipWaitingCalls;
    },
    get clientsClaimCalls() {
      return clientsClaimCalls;
    },
  };
}

test.describe('PWA Service Worker (sw.js) behavior', () => {
  test('install precaches shell into v2 cache without calling skipWaiting', async () => {
    const sw = createSwHarness(async () => new Response('ok', { status: 200 }));

    await sw.dispatchExtendable('install');

    expect(sw.skipWaitingCalls).toBe(0);
    expect(sw.store.has('hardy-ham-shell-v2')).toBe(true);
    expect(sw.store.get('hardy-ham-shell-v2')?.has('/index.html')).toBe(true);
    expect(sw.store.get('hardy-ham-shell-v2')?.has('/manifest.webmanifest')).toBe(true);
  });

  test('SKIP_WAITING message triggers skipWaiting and activate purges stale v1 caches', async () => {
    const sw = createSwHarness(async () => new Response('ok', { status: 200 }), {
      'hardy-ham-shell-v1': { '/index.html': new Response('old', { status: 200 }) },
      'hardy-ham-data-v1': { '/api/v1/config': new Response('{}', { status: 200 }) },
      'hardy-ham-shell-v2': { '/index.html': new Response('new', { status: 200 }) },
      'hardy-ham-data-v2': { '/api/v1/config': new Response('{"v":2}', { status: 200 }) },
    });

    sw.dispatchMessage({ type: 'OTHER' });
    expect(sw.skipWaitingCalls).toBe(0);

    sw.dispatchMessage({ type: 'SKIP_WAITING' });
    expect(sw.skipWaitingCalls).toBe(1);

    await sw.dispatchExtendable('activate');
    expect(sw.store.has('hardy-ham-shell-v1')).toBe(false);
    expect(sw.store.has('hardy-ham-data-v1')).toBe(false);
    expect(sw.store.has('hardy-ham-shell-v2')).toBe(true);
    expect(sw.store.has('hardy-ham-data-v2')).toBe(true);
    expect(sw.clientsClaimCalls).toBe(1);
  });

  test('bypasses all SSE endpoints, text/event-stream headers, non-GET, and cross-origin requests', async () => {
    let fetchCalls = 0;
    const sw = createSwHarness(async () => {
      fetchCalls += 1;
      return new Response('should not run', { status: 200 });
    });

    const bypassCases: Array<[string, RequestInit?]> = [
      ['/api/v1/events'],
      ['/api/v1/events?logs=true&cla_telemetry=true'],
      ['/api/senml/v1/stream'],
      ['/api/senml/v1/stream/'],
      ['/api/custom/v1/stream'],
      ['/api/custom/v1/events'],
      ['/api/custom/v1/feed', { headers: { Accept: 'text/event-stream' } }],
      ['/api/chat/v1/conversations', { method: 'POST' }],
      ['/api/files/v1/abc', { method: 'DELETE' }],
      ['/api/v1/config', { method: 'PUT' }],
      ['/sw.js'],
      ['https://external.example.org/image.png'],
    ];

    for (const [url, init] of bypassCases) {
      const result = await sw.dispatchFetch(url, init);
      expect(result.intercepted, `Expected ${init?.method || 'GET'} ${url} to bypass SW`).toBe(false);
    }
    expect(fetchCalls).toBe(0);
  });

  test('applies Network-First to all /api/* module endpoints and falls back to cache or 503 offline', async () => {
    let online = true;
    const apiPaths = [
      '/api/chat/v1/conversations',
      '/api/files/v1/unread',
      '/api/senml/v1/records',
      '/api/rego_routing/v1/policies',
      '/api/capabilities',
      '/api/v1/config',
    ];

    const sw = createSwHarness(
      async (req) => {
        if (!online) {
          throw new Error('network offline');
        }
        const pathname = new URL(req.url).pathname;
        return new Response(JSON.stringify({ fresh: true, path: pathname }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      {
        'hardy-ham-data-v2': {
          '/api/chat/v1/conversations': new Response(JSON.stringify({ fresh: false }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        },
      }
    );

    // Online: must hit network first even when stale data exists in cache
    for (const apiPath of apiPaths) {
      const res = await sw.dispatchFetch(apiPath);
      expect(res.intercepted).toBe(true);
      expect(res.response?.status).toBe(200);
      const body = await res.response?.json();
      expect(body).toEqual({ fresh: true, path: apiPath });
    }

    // Offline: returns cached responses for previously fetched endpoints
    online = false;
    for (const apiPath of apiPaths) {
      const res = await sw.dispatchFetch(apiPath);
      expect(res.intercepted).toBe(true);
      expect(res.response?.status).toBe(200);
      const body = await res.response?.json();
      expect(body).toEqual({ fresh: true, path: apiPath });
    }

    // Offline & uncached: returns 503 JSON error
    const uncached = await sw.dispatchFetch('/api/files/v1/never-fetched');
    expect(uncached.intercepted).toBe(true);
    expect(uncached.response?.status).toBe(503);
    const offlineBody = await uncached.response?.json();
    expect(offlineBody.offline).toBe(true);
  });

  test('does not cache non-200 or text/event-stream responses on /api/* endpoints', async () => {
    const sw = createSwHarness(async (req) => {
      const pathname = new URL(req.url).pathname;
      if (pathname === '/api/v1/error') {
        return new Response('server error', { status: 500 });
      }
      return new Response(': keepalive\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const errRes = await sw.dispatchFetch('/api/v1/error');
    expect(errRes.response?.status).toBe(500);

    const sseRes = await sw.dispatchFetch('/api/v1/unlisted-sse');
    expect(sseRes.response?.status).toBe(200);

    expect(sw.store.get('hardy-ham-data-v2')?.has('/api/v1/error')).toBeFalsy();
    expect(sw.store.get('hardy-ham-data-v2')?.has('/api/v1/unlisted-sse')).toBeFalsy();
  });

  test('serves navigation offline fallback and static assets via stale-while-revalidate', async () => {
    let fetchCount = 0;
    const sw = createSwHarness(
      async (req) => {
        fetchCount += 1;
        const pathname = new URL(req.url).pathname;
        if (pathname === '/') {
          throw new Error('offline');
        }
        return new Response('asset-v2', { status: 200 });
      },
      {
        'hardy-ham-shell-v2': {
          '/index.html': new Response('<html>cached shell</html>', { status: 200 }),
          '/assets/app.js': new Response('asset-v1', { status: 200 }),
        },
      }
    );

    const navRes = await sw.dispatchFetch('/', { mode: 'navigate' });
    expect(navRes.intercepted).toBe(true);
    expect(await navRes.response?.text()).toBe('<html>cached shell</html>');

    const assetFirst = await sw.dispatchFetch('/assets/app.js');
    expect(await assetFirst.response?.text()).toBe('asset-v1');
    expect(fetchCount).toBe(2);

    // Subsequent request receives revalidated asset-v2
    const assetSecond = await sw.dispatchFetch('/assets/app.js');
    expect(await assetSecond.response?.text()).toBe('asset-v2');
  });
});

test.describe('PWA iOS/Safari detection & chat notification helpers', () => {
  test('isStandalone detects navigator.standalone and display-mode media query', () => {
    expect(isStandalone({ standalone: true })).toBe(true);
    expect(
      isStandalone({
        standalone: false,
        matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }),
      })
    ).toBe(true);
    expect(
      isStandalone({
        standalone: false,
        matchMedia: () => ({ matches: false }),
      })
    ).toBe(false);
  });

  test('isIosSafari matches iPhone, iPad, and iPadOS desktop-mode Safari only when not standalone', () => {
    const iphoneSafariUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
    const ipadClassicUa =
      'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
    const macSafariUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
    const iphoneChromeUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0.6312.52 Mobile/15E148 Safari/604.1';
    const iphoneFirefoxUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/124.0 Mobile/15E148 Safari/605.1.15';
    const iphoneWebViewUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
    const androidChromeUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36';

    expect(isIosSafari({ userAgent: iphoneSafariUa, platform: 'iPhone', maxTouchPoints: 5 })).toBe(true);
    expect(isIosSafari({ userAgent: ipadClassicUa, platform: 'iPad', maxTouchPoints: 5 })).toBe(true);
    // iPadOS 13+ requests desktop Safari UA with MacIntel + multi-touch
    expect(isIosSafari({ userAgent: macSafariUa, platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);

    // Already installed as standalone PWA
    expect(
      isIosSafari({
        userAgent: iphoneSafariUa,
        platform: 'iPhone',
        maxTouchPoints: 5,
        standalone: true,
      })
    ).toBe(false);
    expect(
      isIosSafari({
        userAgent: iphoneSafariUa,
        platform: 'iPhone',
        maxTouchPoints: 5,
        matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }),
      })
    ).toBe(false);

    // Non-iOS or non-Safari browsers
    expect(isIosSafari({ userAgent: macSafariUa, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
    expect(isIosSafari({ userAgent: iphoneChromeUa, platform: 'iPhone', maxTouchPoints: 5 })).toBe(false);
    expect(isIosSafari({ userAgent: iphoneFirefoxUa, platform: 'iPhone', maxTouchPoints: 5 })).toBe(false);
    expect(isIosSafari({ userAgent: iphoneWebViewUa, platform: 'iPhone', maxTouchPoints: 5 })).toBe(false);
    expect(isIosSafari({ userAgent: androidChromeUa, platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe(false);
    expect(isIosSafari({ userAgent: '' })).toBe(false);
  });

  test('buildChatNotificationPayload reads sender_eid and content with clean fallbacks', () => {
    expect(
      buildChatNotificationPayload({
        sender_eid: 'dtn://f4abc/chat',
        conversation_peer: 'dtn://f4abc/chat',
        content: 'Field station QRV on 144.800 MHz',
      })
    ).toEqual({
      title: '[DTN Chat] dtn://f4abc/chat',
      body: 'Field station QRV on 144.800 MHz',
      tag: 'dtn-chat-dtn://f4abc/chat',
    });

    expect(
      buildChatNotificationPayload({
        sender_eid: '   ',
        conversation_peer: 'dtn://f4xyz/chat',
        content: '',
      })
    ).toEqual({
      title: '[DTN Chat] dtn://f4xyz/chat',
      body: 'New message received',
      tag: 'dtn-chat-dtn://f4xyz/chat',
    });

    expect(buildChatNotificationPayload(null)).toEqual({
      title: '[DTN Chat] Unknown station',
      body: 'New message received',
      tag: 'dtn-chat-Unknown station',
    });

    const longMessage = 'A'.repeat(300);
    const truncated = buildChatNotificationPayload({
      sender_eid: 'dtn://f4abc/chat',
      content: longMessage,
    });
    expect(truncated.body.length).toBe(240);
    expect(truncated.body.endsWith('...')).toBe(true);
  });
});

test.describe('PWA & Field Mobile Ergonomics', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          username: 'f4pwa',
          roles: ['Admin'],
          auth_mode: 'none',
          capabilities: {
            can_manage_clas: true,
            can_restart_server: true,
            can_inject_bundles: true,
          },
        }),
      });
    });

    await page.route('**/api/capabilities', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ modules: ['chat', 'files', 'senml'] }),
      });
    });

    await page.route('**/api/v1/config', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          callsign: 'F4PWA',
          node_id: 'dtn://f4pwa/',
          storage: { in_memory: true },
          clas: [],
          routes: [],
        }),
      });
    });

    await page.route('**/api/v1/services', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    });

    await page.route('**/api/chat/v1/conversations', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    });

    await page.route('**/api/files/v1/unread', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ unread_count: 0 }),
      });
    });

    await page.route('**/api/v1/events*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: ': keepalive\n\n',
      });
    });
  });

  test('declares web manifest and PWA meta tags in HTML head', async ({ page }) => {
    await page.goto('/');

    const manifestLink = page.locator('link[rel="manifest"]');
    await expect(manifestLink).toHaveAttribute('href', '/manifest.webmanifest');

    const themeColor = page.locator('meta[name="theme-color"]');
    await expect(themeColor).toHaveAttribute('content', '#059669');

    const appleCapable = page.locator('meta[name="apple-mobile-web-app-capable"]');
    await expect(appleCapable).toHaveAttribute('content', 'yes');
  });

  test('renders mobile bottom navigation bar with >= 48px touch targets on smartphone viewport', async ({
    page,
  }) => {
    // Set viewport to mobile smartphone dimensions
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');

    const mobileNav = page.locator('nav[aria-label="Mobile navigation"]');
    await expect(mobileNav).toBeVisible();

    // Verify all 5 tabs exist in mobile bottom bar
    const tabLabels = ['Station', 'Chat', 'Files', 'SenML', 'Send'];
    for (const label of tabLabels) {
      const btn = mobileNav.getByRole('button', { name: label });
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(48);
      expect(box?.width).toBeGreaterThanOrEqual(48);
    }

    // Switch to Chat using bottom bar
    await mobileNav.getByRole('button', { name: 'Chat' }).click();
    await expect(page).toHaveURL(/#\/chat/);

    // Switch to Send using bottom bar
    await mobileNav.getByRole('button', { name: 'Send' }).click();
    await expect(page).toHaveURL(/#\/send/);
  });

  test('toggles web notifications button in navbar and requests permission', async ({ page }) => {
    // Mock Notification API in window
    await page.addInitScript(() => {
      let permissionState: NotificationPermission = 'default';
      (window as any).Notification = class MockNotification {
        static get permission() {
          return permissionState;
        }
        static requestPermission() {
          permissionState = 'granted';
          return Promise.resolve(permissionState);
        }
        constructor(public title: string, public options?: any) {}
      };
    });

    await page.goto('/');

    // Notification button initially present with 'Enable system notifications'
    const notifBtn = page.getByRole('button', { name: /Enable system notifications/i });
    await expect(notifBtn).toBeVisible();

    // Click to request permission and enable
    await notifBtn.click();

    // Now button switches to 'Disable system notifications'
    const disableBtn = page.getByRole('button', { name: /Disable system notifications/i });
    await expect(disableBtn).toBeVisible();
  });

  test('dispatches background chat Web Notification with sender_eid and content fields', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('dtn_web_notifications_enabled', 'true');
      Object.defineProperty(document, 'visibilityState', {
        value: 'hidden',
        configurable: true,
      });

      const dispatched: Array<{ title: string; options: any }> = [];
      (window as any).__dispatchedNotifications = dispatched;

      (window as any).Notification = class MockNotification {
        static get permission() {
          return 'granted';
        }
        static requestPermission() {
          return Promise.resolve('granted');
        }
        onclick: ((event: Event) => void) | null = null;
        close() {}
        constructor(public title: string, public options?: any) {
          dispatched.push({ title, options });
        }
      };
    });

    const inboundMsg = {
      id: 'bundle-1',
      conversation_peer: 'dtn://f4abc/chat',
      sender_eid: 'dtn://f4abc/chat',
      recipient_eid: 'dtn://f4pwa/chat',
      content: 'Signal report 59 over VHF KISS',
      direction: 'inbound',
      status: 'received',
      is_read: false,
      timestamp: 1700000000,
      created_at: '2026-12-19T12:00:00Z',
    };

    const outboundMsg = {
      ...inboundMsg,
      id: 'bundle-2',
      direction: 'outbound',
      content: 'Own message should not trigger alert',
    };

    const fallbackMsg = {
      id: 'bundle-3',
      conversation_peer: '',
      sender_eid: '',
      recipient_eid: 'dtn://f4pwa/chat',
      content: '',
      direction: 'inbound',
      status: 'received',
      is_read: false,
      timestamp: 1700000001,
      created_at: '2026-12-19T12:00:01Z',
    };

    await page.route('**/api/v1/events*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: [
          `event: chat_message\ndata: ${JSON.stringify(inboundMsg)}\n\n`,
          `event: chat_message\ndata: ${JSON.stringify(outboundMsg)}\n\n`,
          `event: chat_message\ndata: ${JSON.stringify(fallbackMsg)}\n\n`,
        ].join(''),
      });
    });

    await page.goto('/');

    await expect
      .poll(async () => {
        return page.evaluate(() => ((window as any).__dispatchedNotifications || []).length);
      })
      .toBe(2);

    const dispatched = await page.evaluate(() => (window as any).__dispatchedNotifications);
    expect(dispatched[0].title).toBe('[DTN Chat] dtn://f4abc/chat');
    expect(dispatched[0].options.body).toBe('Signal report 59 over VHF KISS');
    expect(dispatched[0].options.tag).toBe('dtn-chat-dtn://f4abc/chat');

    expect(dispatched[1].title).toBe('[DTN Chat] Unknown station');
    expect(dispatched[1].options.body).toBe('New message received');
    expect(dispatched[1].options.tag).toBe('dtn-chat-Unknown station');
  });

  test('shows offline banner when device goes offline', async ({ page }) => {
    await page.goto('/');

    // Simulate window offline event
    await page.evaluate(() => {
      window.dispatchEvent(new Event('offline'));
    });

    await expect(
      page.getByText(/Offline mode active/i)
    ).toBeVisible();

    // Simulate recovery to online
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
    });

    await expect(
      page.getByText(/Offline mode active/i)
    ).not.toBeVisible();
  });

  test('displays install button when beforeinstallprompt fires', async ({ page }) => {
    await page.goto('/');

    // Simulate beforeinstallprompt event
    await page.evaluate(() => {
      const event = new Event('beforeinstallprompt');
      (event as any).prompt = () => {};
      (event as any).userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(event);
    });

    const installBtn = page.getByRole('button', { name: /Install/i });
    await expect(installBtn).toBeVisible();
  });

  test('renders dismissible iOS Safari install guide and persists dismissal', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        value:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
        configurable: true,
      });
      Object.defineProperty(navigator, 'platform', {
        value: 'iPhone',
        configurable: true,
      });
      Object.defineProperty(navigator, 'maxTouchPoints', {
        value: 5,
        configurable: true,
      });
    });

    await page.goto('/');

    const guide = page.getByRole('region', { name: /Install app on iOS Safari/i });
    await expect(guide).toBeVisible();
    await expect(guide).toContainText('Share');
    await expect(guide).toContainText('Add to Home Screen');

    // Verify ADR 0006 compliance: no Unicode emojis inside the install guide
    const text = (await guide.textContent()) || '';
    expect(text).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\uFE0F]/u);

    const dismissBtn = guide.getByRole('button', { name: /Dismiss iOS install guide/i });
    const box = await dismissBtn.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(48);
    expect(box?.width).toBeGreaterThanOrEqual(48);
    await dismissBtn.click();
    await expect(guide).not.toBeVisible();

    // Persists dismissal across reload
    await page.reload();
    await expect(page.getByRole('region', { name: /Install app on iOS Safari/i })).not.toBeVisible();
  });

  test('hides iOS Safari install guide when already running in standalone mode or on desktop Chrome', async ({
    page,
  }) => {
    // 1. Default Desktop Chrome: guide must not appear
    await page.goto('/');
    await expect(page.getByRole('region', { name: /Install app on iOS Safari/i })).not.toBeVisible();

    // 2. iOS Safari in standalone mode: guide must not appear
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        value:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
        configurable: true,
      });
      Object.defineProperty(navigator, 'standalone', {
        value: true,
        configurable: true,
      });
    });

    await page.reload();
    await expect(page.getByRole('region', { name: /Install app on iOS Safari/i })).not.toBeVisible();
  });
});
