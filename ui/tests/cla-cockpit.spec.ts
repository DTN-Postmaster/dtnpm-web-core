import { test, expect } from '@playwright/test';

const baseConfig = {
  status: 'running',
  version: '0.3.0',
  callsign: 'STATA',
  node_id: 'dtn://stata.ampr.org/',
  admin_endpoints: [],
  storage: { in_memory: true, sqlite_path: null },
  grpc: { enabled: true, address: '127.0.0.1:3050' },
  web: { address: '127.0.0.1:8081', static_dir: './ui/dist' },
  clas: [
    { name: 'ltp-esp-a', type: 'ltp' },
    { name: 'mercury-arq-a', type: 'mercury-arq' },
    { name: 'hqfbp-dw-a', type: 'hqfbp' },
  ],
  routes: [],
};

const mockOverview = {
  server_ts_ms: Date.now(),
  node_summary: {
    active_count: 1,
    scheduled_idle_count: 1,
    error_count: 1,
    total_queued_bundles: 11,
  },
  clas: [
    {
      name: 'ltp-esp-a',
      cla_type: 'ltp',
      enabled: true,
      unidirectional: false,
      effective_aliases: ['LTP', 'VHF'],
      configured_aliases: ['VHF'],
      state: 'IDLE_SCHEDULED',
      active_peer: null,
      error_detail: null,
      window: {
        mode: 'scheduled',
        suspended: false,
        draining: false,
        active_peer: null,
        remaining_sec: null,
        grace_remaining_sec: null,
        next_window_utc: '2026-12-03T12:15:00Z',
      },
      modem_process: { managed: false, running: false, pid: null, last_exit: null },
      ptt: { state: 'RX', tx_continuous_sec: 0, tot_warning_sec: 60, tot_exceeded: false },
      cat: {
        configured: false,
        online: false,
        sampled_at_ms: null,
        s_meter: null,
        rssi_dbm: null,
        freq_hz: null,
        mode: null,
        ptt_tx: null,
        error: null,
      },
      tnc: {
        online: true,
        sampled_at_ms: Date.now(),
        protocol: 'ltp',
        snr_db: null,
        bandwidth_hz: null,
        phy_rate_bps: null,
        tx_frames: 10,
        rx_frames: 8,
        retries: 0,
        ltp_turnaround: null,
        hqfbp_burst: null,
        kiss_hw: null,
        last_error: null,
      },
      queue: {
        queued_bundles: 8,
        queued_bytes: 42000,
        min_ttl_sec: 600,
        high_queue_warning: true,
        in_flight: null,
      },
      recommended_quick_action: 'open_window',
      config: { name: 'ltp-esp-a', type: 'ltp', 'engine-id': 1, peers: [] },
    },
    {
      name: 'hqfbp-dw-a',
      cla_type: 'hqfbp',
      enabled: true,
      unidirectional: true,
      effective_aliases: ['2M', 'HQFBP'],
      configured_aliases: ['2M'],
      state: 'ERROR',
      active_peer: null,
      error_detail: 'Connection refused 127.0.0.1:8001',
      window: {
        mode: 'manual',
        suspended: false,
        draining: false,
        active_peer: null,
        remaining_sec: null,
        grace_remaining_sec: null,
        next_window_utc: null,
      },
      modem_process: { managed: true, running: false, pid: null, last_exit: 'exit 1' },
      ptt: { state: 'UNKNOWN', tx_continuous_sec: 0, tot_warning_sec: 60, tot_exceeded: false },
      cat: {
        configured: false,
        online: false,
        sampled_at_ms: null,
        s_meter: null,
        rssi_dbm: null,
        freq_hz: null,
        mode: null,
        ptt_tx: null,
        error: null,
      },
      tnc: {
        online: false,
        sampled_at_ms: null,
        protocol: 'hqfbp',
        snr_db: null,
        bandwidth_hz: null,
        phy_rate_bps: null,
        tx_frames: 0,
        rx_frames: 0,
        retries: 0,
        ltp_turnaround: null,
        hqfbp_burst: null,
        kiss_hw: null,
        last_error: 'Connection refused 127.0.0.1:8001',
      },
      queue: {
        queued_bundles: 0,
        queued_bytes: 0,
        min_ttl_sec: null,
        high_queue_warning: false,
        in_flight: null,
      },
      recommended_quick_action: 'restart_modem',
      config: { name: 'hqfbp-dw-a', type: 'hqfbp', peers: [] },
    },
    {
      name: 'mercury-arq-a',
      cla_type: 'mercury-arq',
      enabled: true,
      unidirectional: false,
      effective_aliases: ['40M', 'MERCURY'],
      configured_aliases: ['40M'],
      state: 'CONNECTED',
      active_peer: 'STATB',
      error_detail: null,
      window: {
        mode: 'scheduled',
        suspended: false,
        draining: false,
        active_peer: 'STATB',
        remaining_sec: 42,
        grace_remaining_sec: null,
        next_window_utc: null,
      },
      modem_process: { managed: true, running: true, pid: 4120, last_exit: null },
      ptt: { state: 'TX', tx_continuous_sec: 65, tot_warning_sec: 60, tot_exceeded: true },
      cat: {
        configured: true,
        online: true,
        sampled_at_ms: Date.now(),
        s_meter: 'S7',
        rssi_dbm: -85,
        freq_hz: 7042000,
        mode: 'USB-D',
        ptt_tx: true,
        error: null,
      },
      tnc: {
        online: true,
        sampled_at_ms: Date.now(),
        protocol: 'mercury-arq',
        snr_db: 6.5,
        bandwidth_hz: 2300,
        phy_rate_bps: 1450,
        tx_frames: 42,
        rx_frames: 39,
        retries: 2,
        ltp_turnaround: null,
        hqfbp_burst: null,
        kiss_hw: {
          dialect: 'esp-pdu-tnc',
          supports_set_hardware: true,
          esp_status: {
            channel: 1,
            tx_power_qdbm: 80,
            tx_power_dbm: 20.0,
            phy_rate_code: 0,
            phy_rate: '1m',
            is_long_range: false,
            rx_count: 39,
            tx_count: 42,
            last_rssi_dbm: -72,
            last_src_mac: 'A4:CF:12:88:01:02',
          },
          peer_mac: 'FF:FF:FF:FF:FF:FF',
          ascii_status: null,
          ascii_kv: {},
          raw_hex: null,
          updated_at_ms: Date.now(),
        },
        last_error: null,
      },
      queue: {
        queued_bundles: 3,
        queued_bytes: 14336,
        min_ttl_sec: 3600,
        high_queue_warning: false,
        in_flight: {
          bundle_id: 'bdl-49f2',
          display_name: 'Photo_SOTA.jpg',
          sent_bytes: 5712,
          total_bytes: 8400,
          progress_pct: 68,
        },
      },
      recommended_quick_action: 'abort',
      config: {
        name: 'mercury-arq-a',
        type: 'mercury-arq',
        aliases: ['40M'],
        'control-addr': '127.0.0.1:8300',
        'data-addr': '127.0.0.1:8301',
        bandwidth: 2300,
        'cat-control': { enabled: true, 'rigctld-addr': '127.0.0.1:4532', 'tx-tot-warning-sec': 60 },
        peers: [{ callsign: 'STATB', 'node-id': null, schedule: null }],
      },
    },
  ],
};

test.describe('Multi-CLA Supervision & Live Cockpit', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/config', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(baseConfig) }),
    );
    await page.route('**/api/v1/services', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route('**/api/v1/routes*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route('**/api/v1/clas/status', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route('**/api/v1/clas', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockOverview) }),
    );
  });

  test('sorts CLAs by operational priority (ERROR -> CONNECTED TX -> IDLE) and shows health banner', async ({
    page,
  }) => {
    await page.goto('/#/station/radio');
    await expect(page.getByText('1 Online')).toBeVisible();
    await expect(page.getByText('1 Link Error')).toBeVisible();
    await expect(page.getByText('High Queue (8 bdl)')).toBeVisible();

    const cards = page.locator('div.rounded-xl', { hasText: /Live Cockpit/ });
    await expect(cards.nth(0)).toContainText('hqfbp-dw-a');
    await expect(cards.nth(1)).toContainText('mercury-arq-a');
    await expect(cards.nth(2)).toContainText('ltp-esp-a');
  });

  test('Live Cockpit triggers TOT TX alert, active transfer abort confirmation, and SetHardware 802.11LR warning', async ({
    page,
  }) => {
    const telemetryPayload = {
      server_ts_ms: Date.now(),
      clas: [
        {
          name: 'mercury-arq-a',
          sampled_at_ms: Date.now(),
          state: mockOverview.clas[2].state,
          active_peer: mockOverview.clas[2].active_peer,
          ptt: mockOverview.clas[2].ptt,
          cat: mockOverview.clas[2].cat,
          tnc: mockOverview.clas[2].tnc,
          queue: mockOverview.clas[2].queue,
        },
      ],
    };
    await page.addInitScript((payload) => {
      class MockEventSource {
        readyState = 1;
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        listeners: Record<string, Array<(e: MessageEvent) => void>> = {};
        constructor() {
          setTimeout(() => {
            this.onopen?.();
            const ev = new MessageEvent('cla_telemetry', { data: JSON.stringify(payload) });
            for (const fn of this.listeners['cla_telemetry'] || []) fn(ev);
          }, 50);
        }
        addEventListener(type: string, fn: (e: MessageEvent) => void) {
          this.listeners[type] = this.listeners[type] || [];
          this.listeners[type].push(fn);
        }
        close() {
          this.readyState = 2;
        }
      }
      (window as any).EventSource = MockEventSource;
    }, telemetryPayload);
    await page.route('**/api/v1/clas/mercury-arq-a', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: mockOverview.clas[2],
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: true,
            has_cat_rigctld: true,
            has_managed_modem: true,
            is_rf: true,
            unidirectional: false,
            config_locked_by_session: true,
          },
          queue_items: [],
          console_backlog: [{ id: 1, server_ts_ms: Date.now(), cla: 'mercury-arq-a', tag: 'TNC', line: 'CONNECTED STATA STATB' }],
        }),
      }),
    );

    await page.goto('/#/station/radio/mercury-arq-a/live');

    // TOT TX > 60s alert visible
    await expect(page.getByRole('alert').filter({ hasText: /LONG TX 01:05/ })).toBeVisible();
    await expect(page.getByText('Active Transfer: Photo_SOTA.jpg')).toBeVisible();

    // Abort on active transfer (> 0%) opens confirmation popover with Tab focus trap
    await page.getByRole('button', { name: /Abort \/ Cut/i }).click();
    const abortDialog = page.getByRole('dialog', { name: 'Confirm active transfer abort' });
    await expect(abortDialog).toBeVisible();
    await expect(page.getByText(/Interrupt active transfer of Photo_SOTA\.jpg \(68%\)/)).toBeVisible();
    const confirmAbortBtn = abortDialog.getByRole('button', { name: 'Confirm Abort' });
    const keepSendingBtn = abortDialog.getByRole('button', { name: 'Keep Sending' });
    await expect(confirmAbortBtn).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(keepSendingBtn).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirmAbortBtn).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(keepSendingBtn).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(abortDialog).not.toBeVisible();

    // SetHardware drawer opens & warns on 802.11LR selection
    await page.getByRole('button', { name: /Quick TX \/ Channel Control/i }).click();
    await page.getByLabel('PHY Rate').selectOption('lr-512k');
    await expect(page.getByText(/802\.11LR mode requires both peers/)).toBeVisible();
  });

  test('Config Form validates mDNS remote host & HQFBP ESP-NOW MTU warning', async ({ page }) => {
    await page.route('**/api/v1/clas/discover/mdns*', (route) => {
      if (route.request().method() !== 'POST') {
        return route.fulfill({ status: 405 });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          endpoints: [
            {
              label: 'esp-pdu @ esp-pdu.local:18001',
              hostname: 'esp-pdu.local',
              ip: '192.168.1.55',
              port: 18001,
              addr: '192.168.1.55:18001',
              service: '_kiss-tnc._tcp',
              is_local: false,
              hardware_hint: 'esp-pdu-tnc',
            },
          ],
        }),
      });
    });

    await page.goto('/#/station/radio/new');
    await page.locator('#cla-type').selectOption('hqfbp');
    await expect(page.getByText('Unidirectional (TX / Broadcast / FEC)')).toBeVisible();

    await page.getByRole('button', { name: /Scan mDNS \/ Avahi/i }).click();
    await page.getByRole('button', { name: /esp-pdu @ esp-pdu\.local:18001/ }).click();

    // ESP-NOW + rs(255, 233) triggers MTU warning, and remote mDNS disables local modem auto-launch
    await expect(page.getByText(/ESP-NOW 250-byte MTU warning/)).toBeVisible();
    await expect(page.getByText(/Disabled automatically because a remote mDNS KISS host/)).toBeVisible();
  });

  test('Mobile QRP viewport (< 640px) renders 48px touch target & collapsed accordions', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.route('**/api/v1/clas/mercury-arq-a', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: mockOverview.clas[2],
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: false,
            has_cat_rigctld: true,
            has_managed_modem: false,
            is_rf: true,
            unidirectional: false,
            config_locked_by_session: true,
          },
          queue_items: [],
          console_backlog: [],
        }),
      }),
    );

    await page.goto('/#/station/radio/mercury-arq-a/live');
    const abortBtn = page.getByRole('button', { name: /Abort \/ Cut/i });
    await expect(abortBtn).toBeVisible();
    const box = await abortBtn.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);

    // Both <details> accordions should start collapsed on mobile (< 640px)
    const queueDetails = page.locator('details', { hasText: 'Queued Bundles on CLA' });
    const consoleDetails = page.locator('details', { hasText: 'Live TNC / Command Console' });
    await expect(queueDetails).not.toHaveAttribute('open', '');
    await expect(consoleDetails).not.toHaveAttribute('open', '');
  });

  test('Stale Data Guard triggers UNKNOWN badge when SSE disconnects', async ({ page }) => {
    await page.route('**/api/v1/events*', (route) => route.abort());
    await page.route('**/api/v1/clas/mercury-arq-a', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: mockOverview.clas[2],
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: false,
            has_cat_rigctld: true,
            has_managed_modem: false,
            is_rf: true,
            unidirectional: false,
            config_locked_by_session: true,
          },
          queue_items: [],
          console_backlog: [],
        }),
      }),
    );

    await page.goto('/#/station/radio/mercury-arq-a/live');
    await expect(page.getByText(/UNKNOWN — Stale data/)).toBeVisible();
  });

  test('PAUSED_BY_USER banner, Ctrl+Shift+X abort, and 409 SESSION_ACTIVE_LOCK', async ({ page }) => {
    let abortCalled = false;
    await page.route('**/api/v1/clas/mercury-arq-a', (route) => {
      if (route.request().method() === 'PUT') {
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'SESSION_ACTIVE_LOCK: End the active session before changing network ports',
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: {
            ...mockOverview.clas[2],
            state: 'CONNECTING',
            queue: { ...mockOverview.clas[2].queue, in_flight: null },
          },
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: false,
            has_cat_rigctld: false,
            has_managed_modem: false,
            is_rf: true,
            unidirectional: false,
            config_locked_by_session: true,
          },
          queue_items: [],
          console_backlog: [],
        }),
      });
    });
    await page.route('**/api/v1/clas/mercury-arq-a/abort', (route) => {
      abortCalled = true;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'PAUSED_BY_USER' }),
      });
    });

    await page.goto('/#/station/radio/mercury-arq-a/live');
    await expect(page.getByRole('button', { name: /Abort \/ Cut/i })).toBeVisible();
    await page.keyboard.press('Control+Shift+KeyX');
    await expect.poll(() => abortCalled).toBe(true);

    // Config tab shows 409 lock error if PUT is rejected
    await page.getByRole('tab', { name: /Configuration & Transport/i }).click();
    await page.getByPlaceholder('+ Tag (e.g. 40M)').fill('HF2');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: /Save & Apply/i }).click();
    await expect(page.getByText(/SESSION_ACTIVE_LOCK/)).toBeVisible();
  });

  test('file-cla engine renders Outbox and Peer Spool editor preserving focus, plus Other TOML/JSON & LTP peer rendering', async ({
    page,
  }) => {
    await page.goto('/#/station/radio/new');
    await page.locator('#cla-type').selectOption('file-cla');
    await expect(page.getByText('File-CLA Spool Bridge (Sneakernet / External Tools)')).toBeVisible();
    await expect(page.getByLabel(/Outbox Directory/i)).toBeVisible();

    // Switch to ClaType::Other: defaults to TOML editor pre-populated with valid TOML
    await page.locator('#cla-type').selectOption('other');
    const tomlBox = page.getByLabel('Custom plugin TOML configuration');
    await expect(tomlBox).toBeVisible();
    const initialToml = await tomlBox.inputValue();
    expect(initialToml).toContain('name = ""');
    expect(initialToml).toContain('type = "custom-plugin"');
    expect(initialToml).toContain('enabled = true');

    // Invalid TOML shows alert and disables Save & Apply / Validate
    await tomlBox.fill('name = "unterminated');
    await expect(page.locator('p[role="alert"]')).toBeVisible();
    await expect(page.getByText(/Fix invalid custom configuration syntax before saving/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Save & Apply/i })).toBeDisabled();
    await expect(page.getByRole('button', { name: /Validate \(Dry-Run\)/i })).toBeDisabled();

    // Valid TOML re-enables Save & Apply and Validate
    const validToml = 'name = "custom-1"\ntype = "custom-plugin"\nenabled = true\nfoo = 42';
    await tomlBox.fill(validToml);
    await expect(tomlBox).toHaveValue(validToml);
    await expect(page.getByRole('button', { name: /Save & Apply/i })).toBeEnabled();

    // Toggle to JSON converts cleanly, validates JSON, and toggles back to TOML
    const formatGroup = page.getByRole('group', { name: 'Custom plugin configuration format' });
    await formatGroup.getByRole('button', { name: 'JSON', exact: true }).click();
    const jsonBox = page.getByLabel('Custom plugin JSON configuration');
    await expect(jsonBox).toBeVisible();
    expect(JSON.parse(await jsonBox.inputValue())).toEqual({
      name: 'custom-1',
      type: 'custom-plugin',
      enabled: true,
      foo: 42,
    });
    await jsonBox.fill('{invalid');
    await expect(page.locator('p[role="alert"]')).toBeVisible();
    await expect(page.getByText(/Fix invalid custom configuration syntax before saving/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Save & Apply/i })).toBeDisabled();
    await jsonBox.fill('{"name":"custom-1","type":"custom-plugin","enabled":true,"foo":42}');
    await expect(page.getByRole('button', { name: /Save & Apply/i })).toBeEnabled();
    await formatGroup.getByRole('button', { name: 'TOML', exact: true }).click();
    await expect(page.getByLabel('Custom plugin TOML configuration')).toBeVisible();

    // Dry-run validate previews next UTC windows
    await page.route('**/api/v1/clas/validate', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          valid: true,
          errors: [],
          warnings: [],
          effective_aliases: ['CUSTOM'],
          next_windows_utc: ['2026-12-03T15:00:00Z', '2026-12-03T15:15:00Z'],
        }),
      }),
    );
    await page.getByRole('button', { name: /Validate \(Dry-Run\)/i }).click();
    await expect(page.getByText(/Validation passed/)).toBeVisible();

    // Back to CLAs prompts confirmation when dirty
    let confirmMsg = '';
    page.once('dialog', async (d) => {
      confirmMsg = d.message();
      await d.dismiss();
    });
    await page.getByRole('button', { name: /Back to CLAs/i }).click();
    await expect.poll(() => confirmMsg).toContain('unsaved configuration changes');
  });

  test('Custom Plugin CLA TOML editor submits exact JSON payload and round-trips TOML/JSON toggle', async ({
    page,
  }) => {
    let postedBody: any = null;
    await page.route('**/api/v1/clas', (route) => {
      if (route.request().method() === 'POST') {
        postedBody = route.request().postDataJSON();
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockOverview),
      });
    });

    await page.goto('/#/station/radio/new');
    await page.locator('#cla-type').selectOption('other');

    const formatGroup = page.getByRole('group', { name: 'Custom plugin configuration format' });
    const tomlBtn = formatGroup.getByRole('button', { name: 'TOML', exact: true });
    const jsonBtn = formatGroup.getByRole('button', { name: 'JSON', exact: true });
    await expect(tomlBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(jsonBtn).toHaveAttribute('aria-pressed', 'false');

    const tomlBox = page.getByLabel('Custom plugin TOML configuration');
    await expect(tomlBox).toBeVisible();
    const defaultToml = await tomlBox.inputValue();
    expect(defaultToml).toMatch(/^name = /m);
    expect(defaultToml).toMatch(/^type = "custom-plugin"$/m);
    expect(defaultToml).toMatch(/^enabled = true$/m);

    // Invalid TOML shows alert and disables Save & Apply
    await tomlBox.fill('name = "dup"\nname = "dup2"');
    await expect(page.locator('p[role="alert"]')).toContainText(/Duplicate key/i);
    await expect(page.getByRole('button', { name: /Save & Apply/i })).toBeDisabled();

    // Rich valid TOML with comments, nested section, [[peers]], arrays, booleans, integers, floats
    const richToml = [
      '# Experimental RF custom plugin',
      'name = "custom-rf-1"',
      'type = "custom-plugin"',
      'enabled = true',
      'aliases = ["UHF", "EXP"]',
      'retries = 3',
      'tx_gain = 1.5',
      '',
      '[transport]',
      'host = "127.0.0.1"',
      'port = 9001',
      'half-duplex = true',
      '',
      '[[peers]]',
      'node-id = "dtn://statb/"',
      'priority = 10',
      '',
      '[[peers]]',
      'node-id = "dtn://statc/"',
      'priority = 20',
    ].join('\n');

    await tomlBox.fill(richToml);
    await expect(page.locator('p[role="alert"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Save & Apply/i })).toBeEnabled();

    const expectedConfig = {
      name: 'custom-rf-1',
      type: 'custom-plugin',
      enabled: true,
      aliases: ['UHF', 'EXP'],
      retries: 3,
      tx_gain: 1.5,
      transport: {
        host: '127.0.0.1',
        port: 9001,
        'half-duplex': true,
      },
      peers: [
        { 'node-id': 'dtn://statb/', priority: 10 },
        { 'node-id': 'dtn://statc/', priority: 20 },
      ],
    };

    // Switch to JSON and verify exact representation
    await jsonBtn.click();
    await expect(jsonBtn).toHaveAttribute('aria-pressed', 'true');
    const jsonBox = page.getByLabel('Custom plugin JSON configuration');
    await expect(jsonBox).toBeVisible();
    expect(JSON.parse(await jsonBox.inputValue())).toEqual(expectedConfig);

    // Switch back to TOML and verify clean round-trip formatting
    await tomlBtn.click();
    await expect(tomlBtn).toHaveAttribute('aria-pressed', 'true');
    const roundTrippedToml = await page.getByLabel('Custom plugin TOML configuration').inputValue();
    expect(roundTrippedToml).toContain('name = "custom-rf-1"');
    expect(roundTrippedToml).toContain('[transport]');
    expect(roundTrippedToml).toContain('[[peers]]');

    // Submit and assert exact JSON payload sent to POST /api/v1/clas
    await page.getByRole('button', { name: /Save & Apply/i }).click();
    await expect.poll(() => postedBody).toEqual({
      config: expectedConfig,
      persist: true,
    });
  });

  test('Custom Plugin editor stays open on empty/comment-only/bad type/aliases, blocks unsafe format switch, and rejects JSON __proto__', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/#/station/radio/new');
    await page.locator('#cla-type').selectOption('other');

    const tomlBox = page.getByLabel('Custom plugin TOML configuration');
    const formatGroup = page.getByRole('group', { name: 'Custom plugin configuration format' });
    const tomlBtn = formatGroup.getByRole('button', { name: 'TOML', exact: true });
    const jsonBtn = formatGroup.getByRole('button', { name: 'JSON', exact: true });
    const saveBtn = page.getByRole('button', { name: /Save & Apply/i });
    const validateBtn = page.getByRole('button', { name: /Validate \(Dry-Run\)/i });

    const invalidInputs: Array<[string, RegExp]> = [
      ['', /non-empty string "type"/],
      ['# comment only\n  # second line\n', /non-empty string "type"/],
      ['name = "custom-1"\ntype = 123\n', /non-empty string "type"/],
      ['name = "custom-1"\ntype = "custom-plugin"\naliases = [123]\n', /"aliases" must be an array of strings/],
      ['name = "custom-1"\ntype = "tcpclv4"\n', /Built-in engine/],
    ];

    for (const [snippet, errPattern] of invalidInputs) {
      await tomlBox.fill(snippet);
      await expect(tomlBox).toBeVisible();
      await expect(page.locator('#cla-type')).toHaveValue('other');
      await expect(page.locator('p[role="alert"]')).toContainText(errPattern);
      await expect(saveBtn).toBeDisabled();
      await expect(validateBtn).toBeDisabled();
    }

    // While TOML is invalid, JSON toggle is disabled and clicking it keeps TOML active & preserves unsaved text/error
    const brokenToml = 'name = "unsaved-draft"\ntype = "unterminated';
    await tomlBox.fill(brokenToml);
    await expect(page.locator('p[role="alert"]')).toBeVisible();
    await expect(jsonBtn).toBeDisabled();
    await expect(jsonBtn).toHaveAttribute('title', 'Fix syntax errors before switching format');
    await jsonBtn.click({ force: true });
    await expect(tomlBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(jsonBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(tomlBox).toHaveValue(brokenToml);
    await expect(page.locator('p[role="alert"]')).toBeVisible();

    // Fix TOML, switch to JSON, and verify __proto__ payload is rejected without polluting Object.prototype
    await tomlBox.fill('name = "custom-1"\ntype = "custom-plugin"\nenabled = true');
    await expect(jsonBtn).toBeEnabled();
    await jsonBtn.click();
    const jsonBox = page.getByLabel('Custom plugin JSON configuration');
    await expect(jsonBox).toBeVisible();

    await jsonBox.fill('{"__proto__": {"polluted": true}, "type": "custom-plugin"}');
    await expect(page.locator('p[role="alert"]')).toContainText(/Forbidden key '__proto__'/);
    await expect(saveBtn).toBeDisabled();
    await expect(validateBtn).toBeDisabled();
    await expect(tomlBtn).toBeDisabled();

    const polluted = await page.evaluate(() => ({} as any).polluted);
    expect(polluted).toBeUndefined();
    expect(pageErrors).toEqual([]);
  });

  test('Editing an existing custom plugin CLA defaults to TOML, preserves type, and Discard from Peers & Schedule resets invalid syntax state', async ({
    page,
  }) => {
    const customSummary = {
      ...mockOverview.clas[0],
      name: 'custom-lora-1',
      cla_type: 'lora-custom',
      enabled: true,
      unidirectional: false,
      effective_aliases: ['LORA'],
      configured_aliases: ['LORA'],
      state: 'IDLE_MANUAL',
      config: {
        name: 'custom-lora-1',
        type: 'lora-custom',
        enabled: true,
        aliases: ['LORA'],
        frequency_hz: 433175000,
      },
    };

    await page.route('**/api/v1/clas/custom-lora-1', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: customSummary,
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: false,
            has_cat_rigctld: false,
            has_managed_modem: false,
            is_rf: false,
            unidirectional: false,
            config_locked_by_session: false,
          },
          queue_items: [],
          console_backlog: [],
        }),
      }),
    );

    await page.goto('/#/station/radio/custom-lora-1/config');

    // Defaults to TOML and preserves existing custom type
    await expect(page.locator('#cla-type')).toBeDisabled();
    await expect(page.locator('#cla-type')).toHaveValue('other');
    await expect(page.getByText(/Custom Plugin Configuration \(lora-custom\)/)).toBeVisible();

    const formatGroup = page.getByRole('group', { name: 'Custom plugin configuration format' });
    await expect(formatGroup.getByRole('button', { name: 'TOML', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const tomlBox = page.getByLabel('Custom plugin TOML configuration');
    const loadedToml = await tomlBox.inputValue();
    expect(loadedToml).toContain('type = "lora-custom"');
    expect(loadedToml).toContain('frequency_hz = 433175000');

    // Rejects morphing an existing custom CLA into a built-in engine type
    await tomlBox.fill('name = "custom-lora-1"\ntype = "tcpclv4"\nenabled = true');
    await expect(tomlBox).toBeVisible();
    await expect(page.locator('p[role="alert"]')).toContainText(/built-in engine/i);

    // Make a valid edit (marks dirty), then introduce invalid syntax
    await tomlBox.fill(
      'name = "custom-lora-1"\ntype = "lora-custom"\nenabled = true\naliases = ["LORA"]\nfrequency_hz = 433200000',
    );
    const saveBtn = page.getByRole('button', { name: /Save & Apply/i });
    await expect(saveBtn).toBeEnabled();

    await tomlBox.fill('name = "custom-lora-1"\ntype = "lora-custom"\nbroken = [1, 2');
    await expect(page.locator('p[role="alert"]')).toBeVisible();
    await expect(saveBtn).toBeDisabled();

    // Switch to Peers & Schedule and click Discard
    await page.getByRole('tab', { name: /Peers & Schedule/i }).click();
    await expect(saveBtn).toBeDisabled();
    await page.getByRole('button', { name: /^Discard$/i }).click();
    await expect(saveBtn).toBeHidden();

    // Subsequent edit on Peers & Schedule (e.g. adding an APRS alias) must have Save & Apply enabled
    await page.getByPlaceholder('+ Tag (e.g. 40M)').fill('70CM');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(saveBtn).toBeEnabled();
    await expect(page.getByText(/Fix invalid custom configuration syntax before saving/)).toHaveCount(
      0,
    );

    // Returning to Configuration & Transport shows clean TOML preserving lora-custom and original frequency
    await page.getByRole('tab', { name: /Configuration & Transport/i }).click();
    const restoredToml = await page.getByLabel('Custom plugin TOML configuration').inputValue();
    expect(restoredToml).toContain('type = "lora-custom"');
    expect(restoredToml).toContain('frequency_hz = 433175000');
    await expect(page.locator('p[role="alert"]')).toHaveCount(0);
  });

  test('PAUSED_BY_USER banner, file-cla Peer Spool tab, LTP peer label, and live console SSE retention', async ({
    page,
  }) => {
    const overviewWithLtpPeer = {
      ...mockOverview,
      clas: [
        {
          ...mockOverview.clas[0],
          config: {
            name: 'ltp-esp-a',
            type: 'ltp',
            'engine-id': 1,
            peers: [{ 'engine-id': 2, 'node-id': 'dtn://statb/' }],
          },
        },
        mockOverview.clas[1],
        {
          ...mockOverview.clas[2],
          state: 'PAUSED_BY_USER',
        },
      ],
    };
    await page.route('**/api/v1/clas', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(overviewWithLtpPeer),
      }),
    );
    await page.route('**/api/v1/clas/mercury-arq-a', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: overviewWithLtpPeer.clas[2],
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: false,
            has_cat_rigctld: false,
            has_managed_modem: false,
            is_rf: true,
            unidirectional: false,
            config_locked_by_session: false,
          },
          queue_items: [],
          console_backlog: [
            { id: 1, server_ts_ms: Date.now(), cla: 'mercury-arq-a', tag: 'TNC', line: 'BOOT' },
          ],
        }),
      }),
    );
    await page.route('**/api/v1/clas/file-bridge', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: {
            ...mockOverview.clas[0],
            name: 'file-bridge',
            cla_type: 'file-cla',
            config: {
              name: 'file-bridge',
              type: 'file-cla',
              outbox: '/var/spool/dtn/out',
              peers: { 'dtn://peer1/': '/var/spool/dtn/peer1/in' },
            },
          },
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: false,
            has_cat_rigctld: false,
            has_managed_modem: false,
            is_rf: false,
            unidirectional: false,
            config_locked_by_session: false,
          },
          queue_items: [],
          console_backlog: [],
        }),
      }),
    );

    await page.addInitScript(() => {
      class MockEventSource {
        readyState = 1;
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        listeners: Record<string, Array<(e: MessageEvent) => void>> = {};
        constructor() {
          setTimeout(() => {
            this.onopen?.();
            const ev = new MessageEvent('cla_console_line', {
              data: JSON.stringify({
                id: 99,
                server_ts_ms: Date.now(),
                cla: 'mercury-arq-a',
                tag: 'TNC',
                line: 'LIVE_SSE_LINE_99',
              }),
            });
            for (const fn of this.listeners['cla_console_line'] || []) fn(ev);
          }, 80);
        }
        addEventListener(type: string, fn: (e: MessageEvent) => void) {
          this.listeners[type] = this.listeners[type] || [];
          this.listeners[type].push(fn);
        }
        close() {
          this.readyState = 2;
        }
      }
      (window as any).EventSource = MockEventSource;
    });

    // Multi-CLA Dashboard renders LTP peer as "Engine 2"
    await page.goto('/#/station/radio');
    await expect(page.getByText('Engine 2')).toBeVisible();

    // Live Cockpit shows PAUSED_BY_USER banner and retains live SSE console line
    await page.goto('/#/station/radio/mercury-arq-a/live');
    await expect(page.getByText(/Session manually interrupted/)).toBeVisible();
    await expect(page.getByText('LIVE_SSE_LINE_99')).toBeVisible();

    // file-cla Peers & Schedule tab preserves Peer EID input focus while typing
    await page.goto('/#/station/radio/file-bridge/peers');
    const eidInput = page.getByLabel('Peer EID').first();
    await eidInput.click();
    await eidInput.fill('dtn://peer-edited/');
    await expect(eidInput).toBeFocused();
    await expect(eidInput).toHaveValue('dtn://peer-edited/');
  });

  test('Open Window Target Peer is an editable dropdown populated with heard stations on this CLA', async ({
    page,
  }) => {
    let openWindowPayload: any = null;

    await page.route('**/api/v1/clas/mercury-arq-a', (route) =>
      route.fulfill({
        json: {
          summary: {
            ...mockOverview.clas[0],
            name: 'mercury-arq-a',
            cla_type: 'mercury-arq',
            state: 'IDLE_MANUAL',
            config: {
              name: 'mercury-arq-a',
              type: 'mercury-arq',
              peers: [{ callsign: 'STATB', 'node-id': 'dtn://statb/' }],
            },
          },
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: false,
            has_cat_rigctld: false,
            has_managed_modem: false,
            is_rf: true,
            unidirectional: false,
            config_locked_by_session: false,
          },
          queue_items: [],
          console_backlog: [],
        },
      }),
    );

    await page.route('**/api/v1/atlas?cla=mercury-arq-a', (route) =>
      route.fulfill({
        json: {
          version: 1,
          node_eid: 'dtn://stata/',
          callsign: 'STATA',
          generated_at_ms: Date.now(),
          is_digipeater: false,
          heard: [
            {
              callsign: 'K6ORJ',
              node_id: 'dtn://k6orj/',
              cla_name: 'mercury-arq-a',
              cla_type: 'mercury-arq',
              source: 'beacon',
              verified: false,
              first_seen_ms: Date.now() - 60_000,
              last_seen_ms: Date.now() - 10_000,
              heard_count: 1,
              snr_db: -4.5,
              grid: 'CM87',
            },
          ],
          contacts: [],
          groups: [],
          routes: [],
          truncated: false,
        },
      }),
    );

    await page.route('**/api/v1/clas/mercury-arq-a/open-window', async (route) => {
      openWindowPayload = JSON.parse(route.request().postData() || '{}');
      await route.fulfill({ json: { status: 'ok' } });
    });

    await page.goto('/#/station/radio/mercury-arq-a/live');
    await page.getByRole('button', { name: /Open Contact Now/i }).click();

    const targetInput = page.getByLabel(/Target Peer/);
    await expect(targetInput).toBeVisible();
    await expect(targetInput).toHaveAttribute('list', 'atlas-heard-peers-mercury-arq-a');

    // Datalist includes heard peer K6ORJ with SNR & grid, plus configured peer STATB
    const datalist = page.locator('#atlas-heard-peers-mercury-arq-a option');
    await expect(datalist).toHaveCount(2);
    await expect(datalist.first()).toHaveAttribute('value', 'K6ORJ');
    await expect(datalist.first()).toContainText('SNR -4.5dB');
    await expect(datalist.first()).toContainText('CM87');

    // Operator can freely type a custom peer and start the window
    await targetInput.fill('VA3NB');
    await page.getByRole('button', { name: 'Start Window' }).click();
    await expect.poll(() => openWindowPayload).toMatchObject({
      peer: 'VA3NB',
      duration_sec: 600,
      until_drained: false,
    });
  });

  test('Open quick action opens Live Cockpit and immediately expands Open Contact Now dialog without calling open-window', async ({
    page,
  }) => {
    let openWindowCalled = false;

    await page.route('**/api/v1/clas/ltp-esp-a', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: mockOverview.clas[0],
          inherited_callsign: 'STATA',
          capabilities: {
            has_managed_modem: false,
            has_cat_rigctld: false,
            supports_kiss_set_hardware: false,
            supports_raw_command: false,
            is_unidirectional: false,
          },
          queue_items: [],
          console_backlog: [],
        }),
      }),
    );

    await page.route('**/api/v1/atlas?cla=ltp-esp-a', (route) =>
      route.fulfill({
        json: {
          version: 1,
          node_eid: 'dtn://stata/',
          callsign: 'STATA',
          generated_at_ms: Date.now(),
          is_digipeater: false,
          heard: [],
          contacts: [],
          groups: [],
          routes: [],
          truncated: false,
        },
      }),
    );

    await page.route('**/api/v1/clas/ltp-esp-a/open-window', async (route) => {
      openWindowCalled = true;
      await route.fulfill({ json: { status: 'ok' } });
    });

    await page.goto('/#/station/radio');
    const card = page.locator('div.rounded-xl', { hasText: 'ltp-esp-a' }).first();
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: /^Open$/i }).click();

    await expect(page).toHaveURL(/#\/station\/radio\/ltp-esp-a\/live$/);
    const dialog = page.getByRole('dialog', { name: 'Open opportunistic contact window' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel(/Target Peer/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start Window' })).toBeVisible();
    expect(openWindowCalled).toBe(false);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // Returning to the list and clicking Live Cockpit should NOT auto-open the dialog
    await page.getByRole('button', { name: /Back to CLAs/i }).click();
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: /Live Cockpit/i }).click();
    await expect(page).toHaveURL(/#\/station\/radio\/ltp-esp-a\/live$/);
    await expect(page.getByRole('button', { name: /Open Contact Now/i })).toBeVisible();
    await expect(dialog).toBeHidden();
  });

  test('Open quick action on unidirectional HQFBP CLA calls open-window directly without leaving dashboard', async ({
    page,
  }) => {
    const hqfbpOverview = {
      ...mockOverview,
      clas: [
        {
          ...mockOverview.clas[1],
          name: 'hqfbp-dw-a',
          cla_type: 'hqfbp',
          unidirectional: true,
          state: 'IDLE_MANUAL',
          error_detail: null,
          recommended_quick_action: 'open_window',
          tnc: { ...mockOverview.clas[1].tnc, online: true, last_error: null },
        },
      ],
    };

    let openWindowPayload: any = null;
    await page.route('**/api/v1/clas', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(hqfbpOverview),
      }),
    );
    await page.route('**/api/v1/clas/hqfbp-dw-a/open-window', async (route) => {
      openWindowPayload = JSON.parse(route.request().postData() || '{}');
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"ok"}' });
    });

    await page.goto('/#/station/radio');
    const card = page.locator('div.rounded-xl', { hasText: 'hqfbp-dw-a' }).first();
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: /^Open$/i }).click();

    await expect.poll(() => openWindowPayload).toEqual({
      duration_sec: 180,
      until_drained: true,
    });
    await expect(page).toHaveURL(/#\/station\/radio$/);
  });

  test('DISABLED CLA quick action calls /enable and PAUSED_BY_USER calls /resume', async ({
    page,
  }) => {
    const overview = {
      ...mockOverview,
      clas: [
        {
          ...mockOverview.clas[0],
          name: 'tcpcl-dis',
          cla_type: 'tcpclv4',
          enabled: false,
          state: 'DISABLED',
          recommended_quick_action: 'enable',
        },
        {
          ...mockOverview.clas[0],
          name: 'tcpcl-paused',
          cla_type: 'tcpclv4',
          enabled: true,
          state: 'PAUSED_BY_USER',
          recommended_quick_action: 'resume',
        },
      ],
    };

    let enableCalled = false;
    let resumeCalled = false;
    await page.route('**/api/v1/clas', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(overview),
      }),
    );
    await page.route('**/api/v1/clas/tcpcl-dis/enable', async (route) => {
      if (route.request().method() !== 'POST') {
        return route.fulfill({ status: 405 });
      }
      enableCalled = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"state":"IDLE_MANUAL"}' });
    });
    await page.route('**/api/v1/clas/tcpcl-paused/resume', async (route) => {
      if (route.request().method() !== 'POST') {
        return route.fulfill({ status: 405 });
      }
      resumeCalled = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"state":"IDLE_MANUAL"}' });
    });

    await page.goto('/#/station/radio');
    const disCard = page.locator('div.rounded-xl', { hasText: 'tcpcl-dis' }).first();
    await disCard.getByRole('button', { name: /^Enable$/i }).click();
    await expect.poll(() => enableCalled).toBe(true);

    const pausedCard = page.locator('div.rounded-xl', { hasText: 'tcpcl-paused' }).first();
    await pausedCard.getByRole('button', { name: /^Resume$/i }).click();
    await expect.poll(() => resumeCalled).toBe(true);
  });

  test('ClaDetailView and ClaLiveCockpit wire Enable/Disable/Pause/Resume to POST endpoints', async ({
    page,
  }) => {
    let currentState = 'DISABLED';
    let currentEnabled = false;
    const calls: string[] = [];

    const makeDetail = () => ({
      server_ts_ms: Date.now(),
      summary: {
        ...mockOverview.clas[0],
        name: 'tcpcl-rf',
        cla_type: 'tcpclv4',
        enabled: currentEnabled,
        state: currentState,
        recommended_quick_action:
          currentState === 'DISABLED'
            ? 'enable'
            : currentState === 'PAUSED_BY_USER'
            ? 'resume'
            : 'open_window',
      },
      inherited_callsign: 'KE9BPC',
      capabilities: {
        supports_kiss_set_hardware: false,
        has_cat_rigctld: false,
        has_managed_modem: false,
        is_rf: false,
        unidirectional: false,
        config_locked_by_session: false,
      },
      queue_items: [],
      console_backlog: [],
    });

    await page.route('**/api/v1/clas/tcpcl-rf', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(makeDetail()),
      }),
    );
    await page.route('**/api/v1/clas/tcpcl-rf/enable', async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ status: 405 });
      calls.push('POST /enable');
      currentState = 'IDLE_MANUAL';
      currentEnabled = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"state":"IDLE_MANUAL"}' });
    });
    await page.route('**/api/v1/clas/tcpcl-rf/pause', async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ status: 405 });
      calls.push('POST /pause');
      currentState = 'PAUSED_BY_USER';
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"state":"PAUSED_BY_USER"}' });
    });
    await page.route('**/api/v1/clas/tcpcl-rf/resume', async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ status: 405 });
      calls.push('POST /resume');
      currentState = 'IDLE_MANUAL';
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"state":"IDLE_MANUAL"}' });
    });
    await page.route('**/api/v1/clas/tcpcl-rf/disable', async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ status: 405 });
      calls.push('POST /disable');
      currentState = 'DISABLED';
      currentEnabled = false;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"state":"DISABLED"}' });
    });

    await page.goto('/#/station/radio/tcpcl-rf');
    // 1. Live cockpit Enable CLA button on DISABLED state
    await page.locator('button', { hasText: 'Enable CLA' }).nth(1).click();
    await expect.poll(() => calls).toEqual(['POST /enable']);

    // 2. Live cockpit Pause button on IDLE_MANUAL state
    await page.getByRole('button', { name: /^Pause$/i }).click();
    await expect.poll(() => calls).toEqual(['POST /enable', 'POST /pause']);

    // 3. Live cockpit Resume button on PAUSED_BY_USER state
    await page.getByRole('button', { name: /^Resume$/i }).click();
    await expect.poll(() => calls).toEqual(['POST /enable', 'POST /pause', 'POST /resume']);

    // 4. ClaDetailView header Disable CLA -> Enable CLA
    await page.getByRole('button', { name: /^Disable CLA$/i }).click();
    await expect.poll(() => calls).toEqual([
      'POST /enable',
      'POST /pause',
      'POST /resume',
      'POST /disable',
    ]);
    await page.getByRole('button', { name: /^Enable CLA$/i }).first().click();
    await expect.poll(() => calls).toEqual([
      'POST /enable',
      'POST /pause',
      'POST /resume',
      'POST /disable',
      'POST /enable',
    ]);
  });

  test('LTP Engine ID is derived from station node_id on new CLA and from peer EID when adding peers', async ({
    page,
  }) => {
    await page.route('**/api/v1/clas/ltp-esp-a', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: mockOverview.clas[0],
          inherited_callsign: 'STATA',
          capabilities: {
            has_managed_modem: false,
            has_cat_rigctld: false,
            supports_kiss_set_hardware: false,
            supports_raw_command: false,
            is_unidirectional: false,
          },
          queue_items: [],
          console_backlog: [],
        }),
      }),
    );

    // 1. New CLA: switching Protocol Engine to ltp pre-fills Local Engine ID from baseConfig.node_id ('dtn://stata.ampr.org/')
    await page.goto('/#/station/radio/new');
    const engineSelect = page.locator('label', { hasText: 'Protocol Engine' }).locator('..').locator('select');
    await engineSelect.selectOption('ltp');

    const localEngineInput = page.getByLabel('Local Engine ID');
    await expect(localEngineInput).toHaveValue('110553885');

    // 2. LTP Peers & Schedule tab: auto-fill Remote Engine ID from BPv7 Node ID
    await page.goto('/#/station/radio/ltp-esp-a/peers');
    await page.getByRole('button', { name: /\+ Add Peer/i }).click();

    const remoteEngineInput = page.getByLabel('Remote Engine ID').first();
    const nodeIdInput = page.getByLabel('BPv7 Node ID').first();

    await expect(remoteEngineInput).toHaveValue('');
    await nodeIdInput.fill('dtn://f4jxq-2/');
    await expect(remoteEngineInput).toHaveValue('261732957');

    // Manual override is preserved on subsequent EID edits
    await remoteEngineInput.fill('99');
    await nodeIdInput.fill('dtn://f4jxq-12/');
    await expect(remoteEngineInput).toHaveValue('99');

    // Clearing Remote Engine ID re-enables auto-fill on next EID edit
    await remoteEngineInput.fill('');
    await nodeIdInput.fill('dtn://f4jxq-2/');
    await expect(remoteEngineInput).toHaveValue('261732957');
  });

  test('Live Cockpit shows Peer Connectivity list parity and explicit Open Contact Now dialing/connected/failed states', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      class MockEventSource {
        static instances: MockEventSource[] = [];
        listeners: Record<string, Array<(e: MessageEvent) => void>> = {};
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public url: string) {
          MockEventSource.instances.push(this);
          setTimeout(() => this.onopen?.(), 20);
        }
        addEventListener(type: string, cb: (e: MessageEvent) => void) {
          (this.listeners[type] ||= []).push(cb);
        }
        removeEventListener() {}
        close() {}
        emit(type: string, payload: unknown) {
          const ev = new MessageEvent(type, { data: JSON.stringify(payload) });
          for (const fn of this.listeners[type] || []) fn(ev);
        }
      }
      (window as any).__mockEventSources = MockEventSource.instances;
      (window as any).EventSource = MockEventSource;
    });

    await page.route('**/api/v1/clas/status', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { address: 'STATB', status: 'disconnected', last_attempt_at: null },
        ]),
      }),
    );

    await page.route('**/api/v1/clas/merc-1', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: {
            ...mockOverview.clas[1],
            state: 'IDLE_MANUAL',
            active_peer: null,
            peers: [
              {
                id: 'STATB',
                enabled: true,
                paused_by_user: false,
                status: 'disconnected',
                last_attempt_at: null,
                retry_attempt: 0,
                next_retry_in_sec: null,
                last_error: null,
                connected_since_ms: null,
              },
            ],
            config: { name: 'merc-1', type: 'mercury-arq', peers: [{ callsign: 'STATB' }] },
          },
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: false,
            has_cat_rigctld: false,
            has_managed_modem: false,
            is_rf: true,
            unidirectional: false,
            config_locked_by_session: false,
          },
          queue_items: [],
          console_backlog: [],
        }),
      }),
    );

    await page.route('**/api/v1/clas/merc-1/open-window', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"opened"}' }),
    );

    await page.goto('/#/station/radio/merc-1');

    // Peer Connectivity card is visible with STATB disconnected
    await expect(page.getByRole('heading', { name: 'Peer Connectivity' })).toBeVisible();
    await expect(page.getByText('0/1 Connected')).toBeVisible();
    await expect(page.getByText('disconnected', { exact: true })).toBeVisible();

    // Open Contact Now -> Start Window
    await page.getByRole('button', { name: /Open Contact Now/i }).click();
    await page.getByRole('button', { name: /Start Window/i }).click();

    // Push 1 Hz SSE telemetry: dialing STATB with retry backoff
    await page.evaluate(() => {
      const es = (window as any).__mockEventSources.find((x: any) =>
        x.url.includes('cla_telemetry=true'),
      );
      es?.emit('cla_telemetry', {
        clas: [
          {
            name: 'merc-1',
            sampled_at_ms: Date.now(),
            state: 'CONNECTING',
            active_peer: 'STATB',
            error_detail: null,
            window: {
              mode: 'opportunistic',
              suspended: false,
              draining: false,
              active_peer: 'STATB',
              remaining_sec: 585,
              grace_remaining_sec: null,
              next_window_utc: null,
            },
            peers: [
              {
                id: 'STATB',
                enabled: true,
                paused_by_user: false,
                status: 'connecting',
                last_attempt_at: '2026-12-20T12:00:00Z',
                retry_attempt: 2,
                next_retry_in_sec: 4,
                last_error: 'Timeout waiting for ACK',
                connected_since_ms: null,
              },
            ],
            ptt: { state: 'RX', tx_continuous_sec: 0, tot_warning_sec: 60, tot_exceeded: false },
            cat: { configured: false, online: false, sampled_at_ms: null, s_meter: null, rssi_dbm: null, freq_hz: null, mode: null, ptt_tx: null, error: null },
            tnc: { online: true, sampled_at_ms: null, protocol: 'mercury-arq', snr_db: null, bandwidth_hz: 2300, phy_rate_bps: null, tx_frames: 0, rx_frames: 0, retries: 0, ltp_turnaround: null, hqfbp_burst: null, kiss_hw: null, last_error: null },
            queue: { queued_bundles: 0, queued_bytes: 0, min_ttl_sec: null, high_queue_warning: false, in_flight: null },
          },
        ],
      });
    });

    await expect(page.getByText('Calling STATB', { exact: true })).toBeVisible();
    await expect(page.getByText(/attempt #2, next retry in 4s/i)).toBeVisible();

    // Push 1 Hz SSE telemetry: connected to STATB
    await page.evaluate(() => {
      const es = (window as any).__mockEventSources.find((x: any) =>
        x.url.includes('cla_telemetry=true'),
      );
      es?.emit('cla_telemetry', {
        clas: [
          {
            name: 'merc-1',
            sampled_at_ms: Date.now(),
            state: 'CONNECTED',
            active_peer: 'STATB',
            error_detail: null,
            window: {
              mode: 'opportunistic',
              suspended: false,
              draining: false,
              active_peer: 'STATB',
              remaining_sec: 540,
              grace_remaining_sec: null,
              next_window_utc: null,
            },
            peers: [
              {
                id: 'STATB',
                enabled: true,
                paused_by_user: false,
                status: 'connected',
                last_attempt_at: '2026-12-20T12:00:05Z',
                retry_attempt: 0,
                next_retry_in_sec: null,
                last_error: null,
                connected_since_ms: Date.now() - 10_000,
              },
            ],
            ptt: { state: 'RX', tx_continuous_sec: 0, tot_warning_sec: 60, tot_exceeded: false },
            cat: { configured: false, online: false, sampled_at_ms: null, s_meter: null, rssi_dbm: null, freq_hz: null, mode: null, ptt_tx: null, error: null },
            tnc: { online: true, sampled_at_ms: null, protocol: 'mercury-arq', snr_db: null, bandwidth_hz: 2300, phy_rate_bps: null, tx_frames: 1, rx_frames: 1, retries: 0, ltp_turnaround: null, hqfbp_burst: null, kiss_hw: null, last_error: null },
            queue: { queued_bundles: 0, queued_bytes: 0, min_ttl_sec: null, high_queue_warning: false, in_flight: null },
          },
        ],
      });
    });

    await expect(page.getByText('Connected to STATB')).toBeVisible();
    await expect(page.getByText('1/1 Connected')).toBeVisible();
    await expect(page.getByText('connected', { exact: true })).toBeVisible();

    // Push 1 Hz SSE telemetry: contact failed/timed out
    await page.evaluate(() => {
      const es = (window as any).__mockEventSources.find((x: any) =>
        x.url.includes('cla_telemetry=true'),
      );
      es?.emit('cla_telemetry', {
        clas: [
          {
            name: 'merc-1',
            sampled_at_ms: Date.now(),
            state: 'IDLE_MANUAL',
            active_peer: null,
            error_detail: 'Window expired without link',
            window: {
              mode: 'manual',
              suspended: false,
              draining: false,
              active_peer: null,
              remaining_sec: null,
              grace_remaining_sec: null,
              next_window_utc: null,
            },
            peers: [
              {
                id: 'STATB',
                enabled: true,
                paused_by_user: false,
                status: 'disconnected',
                last_attempt_at: '2026-12-20T12:01:00Z',
                retry_attempt: 3,
                next_retry_in_sec: null,
                last_error: 'Window expired without link',
                connected_since_ms: null,
              },
            ],
            ptt: { state: 'RX', tx_continuous_sec: 0, tot_warning_sec: 60, tot_exceeded: false },
            cat: { configured: false, online: false, sampled_at_ms: null, s_meter: null, rssi_dbm: null, freq_hz: null, mode: null, ptt_tx: null, error: null },
            tnc: { online: true, sampled_at_ms: null, protocol: 'mercury-arq', snr_db: null, bandwidth_hz: 2300, phy_rate_bps: null, tx_frames: 1, rx_frames: 1, retries: 0, ltp_turnaround: null, hqfbp_burst: null, kiss_hw: null, last_error: null },
            queue: { queued_bundles: 0, queued_bytes: 0, min_ttl_sec: null, high_queue_warning: false, in_flight: null },
          },
        ],
      });
    });

    await expect(page.getByText(/Contact with STATB failed after 3 attempt\(s\)/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Retry$/i })).toBeVisible();

    // Clicking Retry clears the failure banner without flashing a stale error before telemetry updates
    await page.getByRole('button', { name: /^Retry$/i }).click();
    await expect(page.getByText(/Contact with STATB failed after 3 attempt\(s\)/i)).not.toBeVisible();

    // Ad-hoc peer appears in Peer Connectivity list with 'ad-hoc' badge
    await page.evaluate(() => {
      const es = (window as any).__mockEventSources.find((x: any) =>
        x.url.includes('cla_telemetry=true'),
      );
      es?.emit('cla_telemetry', {
        clas: [
          {
            name: 'merc-1',
            sampled_at_ms: Date.now(),
            state: 'CONNECTED',
            active_peer: 'F4JXQ',
            error_detail: null,
            window: {
              mode: 'opportunistic',
              suspended: false,
              draining: false,
              active_peer: 'F4JXQ',
              remaining_sec: 120,
              grace_remaining_sec: null,
              next_window_utc: null,
            },
            peers: [
              {
                id: 'STATB',
                enabled: true,
                paused_by_user: false,
                status: 'disconnected',
                last_attempt_at: null,
              },
              {
                id: 'F4JXQ',
                enabled: true,
                paused_by_user: false,
                status: 'connected',
                last_attempt_at: '2026-12-20T12:02:00Z',
                connected_since_ms: Date.now() - 5_000,
              },
            ],
            ptt: { state: 'RX', tx_continuous_sec: 0, tot_warning_sec: 60, tot_exceeded: false },
            cat: { configured: false, online: false, sampled_at_ms: null, s_meter: null, rssi_dbm: null, freq_hz: null, mode: null, ptt_tx: null, error: null },
            tnc: { online: true, sampled_at_ms: null, protocol: 'mercury-arq', snr_db: null, bandwidth_hz: 2300, phy_rate_bps: null, tx_frames: 1, rx_frames: 1, retries: 0, ltp_turnaround: null, hqfbp_burst: null, kiss_hw: null, last_error: null },
            queue: { queued_bundles: 0, queued_bytes: 0, min_ttl_sec: null, high_queue_warning: false, in_flight: null },
          },
        ],
      });
    });

    await expect(page.getByText('F4JXQ', { exact: true })).toBeVisible();
    await expect(page.getByText('ad-hoc', { exact: true })).toBeVisible();
    await expect(page.getByText('Connected to F4JXQ')).toBeVisible();
  });

  test('Stale Data Guard dims Peer Connectivity and Active Contact strip when SSE stalls', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      class MockEventSource {
        static instances: MockEventSource[] = [];
        listeners: Record<string, Array<(e: MessageEvent) => void>> = {};
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public url: string) {
          MockEventSource.instances.push(this);
          setTimeout(() => this.onopen?.(), 20);
        }
        addEventListener(type: string, cb: (e: MessageEvent) => void) {
          (this.listeners[type] ||= []).push(cb);
        }
        removeEventListener() {}
        close() {}
        emit(type: string, payload: unknown) {
          const ev = new MessageEvent(type, { data: JSON.stringify(payload) });
          for (const fn of this.listeners[type] || []) fn(ev);
        }
      }
      (window as any).__mockEventSources = MockEventSource.instances;
      (window as any).EventSource = MockEventSource;
    });

    await page.route('**/api/v1/clas/merc-1', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: {
            ...mockOverview.clas[1],
            state: 'CONNECTED',
            active_peer: 'STATB',
            peers: [
              {
                id: 'STATB',
                enabled: true,
                paused_by_user: false,
                status: 'connected',
                last_attempt_at: '2026-12-20T12:00:00Z',
                connected_since_ms: Date.now() - 5_000,
              },
            ],
            config: { name: 'merc-1', type: 'mercury-arq', peers: [{ callsign: 'STATB' }] },
          },
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: false,
            has_cat_rigctld: false,
            has_managed_modem: false,
            is_rf: true,
            unidirectional: false,
            config_locked_by_session: false,
          },
          queue_items: [],
          console_backlog: [],
        }),
      }),
    );

    await page.goto('/#/station/radio/merc-1');
    await expect(page.getByText('Connected to STATB')).toBeVisible();

    // Wait > 3s without any SSE cla_telemetry tick so Stale Data Guard activates
    await expect(page.getByText('Connected to STATB (Stale)')).toBeVisible({ timeout: 6000 });
    await expect(page.getByText('(Stale)', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Telemetry stale')).toBeVisible();
  });
});
