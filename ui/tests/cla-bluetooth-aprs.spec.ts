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
    { name: 'bt0', type: 'cscl-bluetooth' },
    { name: 'aprs0', type: 'aprs-kiss' },
  ],
  routes: [],
};

const existingBtSummary = {
  name: 'bt0',
  cla_type: 'cscl-bluetooth',
  enabled: true,
  unidirectional: false,
  effective_aliases: ['BLUETOOTH', 'MOBILE'],
  configured_aliases: ['MOBILE'],
  state: 'CONNECTED',
  active_peer: '04:29:2E:CF:DF:B4',
  error_detail: null,
  window: {
    mode: 'manual',
    suspended: false,
    draining: false,
    active_peer: '04:29:2E:CF:DF:B4',
    remaining_sec: null,
    grace_remaining_sec: null,
    next_window_utc: null,
  },
  peers: [
    {
      id: '04:29:2E:CF:DF:B4',
      enabled: true,
      paused_by_user: false,
      status: 'connected',
      last_attempt_at: '2026-12-23T12:00:00Z',
      retry_attempt: 0,
      next_retry_in_sec: null,
      last_error: null,
      connected_since_ms: Date.now() - 15_000,
    },
  ],
  modem_process: { managed: false, running: false, pid: null, last_exit: null },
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
    online: true,
    sampled_at_ms: Date.now(),
    protocol: 'cscl-bluetooth',
    snr_db: null,
    bandwidth_hz: null,
    phy_rate_bps: null,
    tx_frames: 14,
    rx_frames: 19,
    retries: 1,
    ltp_turnaround: null,
    hqfbp_burst: null,
    kiss_hw: null,
    last_error: null,
  },
  queue: {
    queued_bundles: 0,
    queued_bytes: 0,
    min_ttl_sec: null,
    high_queue_warning: false,
    in_flight: null,
  },
  recommended_quick_action: 'abort',
  config: {
    name: 'bt0',
    type: 'cscl-bluetooth',
    enabled: true,
    aliases: ['MOBILE'],
    adapter: 'hci0',
    listen: true,
    'require-authentication': true,
    'spp-uuid': '00001101-0000-1000-8000-00805f9b34fb',
    'service-name': 'DtnPostmaster',
    'connect-timeout': '30s',
    'session-idle-close': '25s',
    'max-sessions': 16,
    cscl: {
      'local-mru': 16384,
      'ack-enabled': true,
      'ack-rto': '15s',
      'ack-max-retries': 3,
      'keepalive-idle': '15s',
      'keepalive-max-retries': 3,
    },
    peers: [
      {
        mac: '04:29:2E:CF:DF:B4',
        'node-id': 'dtn://phone/',
        enabled: true,
      },
    ],
  },
};

const existingAprsSummary = {
  name: 'aprs0',
  cla_type: 'aprs-kiss',
  enabled: true,
  unidirectional: false,
  effective_aliases: ['2M', 'APRS'],
  configured_aliases: ['2M'],
  state: 'CONNECTED',
  active_peer: 'dtn://aprs-gw/',
  error_detail: null,
  window: {
    mode: 'manual',
    suspended: false,
    draining: false,
    active_peer: 'dtn://aprs-gw/',
    remaining_sec: null,
    grace_remaining_sec: null,
    next_window_utc: null,
  },
  peers: [],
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
    protocol: 'aprs-kiss',
    snr_db: null,
    bandwidth_hz: null,
    phy_rate_bps: null,
    tx_frames: 6,
    rx_frames: 27,
    retries: 0,
    ltp_turnaround: null,
    hqfbp_burst: null,
    kiss_hw: null,
    last_error: null,
  },
  queue: {
    queued_bundles: 1,
    queued_bytes: 256,
    min_ttl_sec: 1200,
    high_queue_warning: false,
    in_flight: null,
  },
  recommended_quick_action: 'abort',
  config: {
    name: 'aprs0',
    type: 'aprs-kiss',
    enabled: true,
    aliases: ['2M'],
    'kiss-addr': '127.0.0.1:8001',
    'kiss-port': 0,
    callsign: 'F4JXQ-10',
    tocall: 'APZDTN',
    'tx-path': ['WIDE1-1', 'WIDE2-1'],
    'local-callsigns': ['F4JXQ', 'F4JXQ-10'],
    'local-target-eid': 'dtn://f4jxq/chat',
    'gateway-peer-eid': 'dtn://aprs-gw/',
    'explicit-destinations': ['F4ABC-7', 'dtn://k2stat/**'],
    'senml-target-eid': 'dtn://f4jxq/senml',
    'ingress-policy-path': '/etc/dtnpm/aprs_ingress.rego',
    'max-spray-quota': 4,
    'max-lifetime-secs': 3600,
    'max-hop-limit': 8,
    'rf-rate-limit-per-min': 30,
    'rate-limit-bytes-per-sec': 120,
    'dedup-ttl-secs': 120,
  },
};

const mockOverview = {
  server_ts_ms: Date.now(),
  node_summary: {
    active_count: 2,
    scheduled_idle_count: 0,
    error_count: 0,
    total_queued_bundles: 1,
  },
  clas: [existingBtSummary, existingAprsSummary],
};

test.describe('Bluetooth CSCL-02 & APRS KISS CLA GUI', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/config', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(baseConfig),
      }),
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
    await page.route('**/api/v1/clas', (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockOverview),
        });
      }
      return route.fallback();
    });
  });

  test('creates a cscl-bluetooth CLA with defaults, edits CSCL + Bluetooth fields and peer, and submits exact JSON payload', async ({
    page,
  }) => {
    let submittedBody: any = null;
    await page.route('**/api/v1/clas', async (route) => {
      if (route.request().method() === 'POST') {
        submittedBody = JSON.parse(route.request().postData() || '{}');
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'created' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockOverview),
      });
    });

    await page.goto('/#/station/radio/new');
    await page.locator('#cla-name').fill('bt-handheld');
    await page.locator('#cla-type').selectOption('cscl-bluetooth');

    // Canonical BLUETOOTH alias badge and Bluetooth config section render without RF modem section
    await expect(page.getByText('BLUETOOTH', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Bluetooth RFCOMM / SPP (CSCL-02) Configuration')).toBeVisible();
    await expect(page.getByText('External Modem CLI Auto-Launch')).toHaveCount(0);

    // Verify defaults
    await expect(page.getByLabel(/Listen for Inbound RFCOMM Connections/i)).toBeChecked();
    await expect(page.getByLabel(/Require Link-Layer Authentication/i)).toBeChecked();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByLabel('BlueZ Adapter (optional)')).toHaveValue('');
    await expect(page.getByLabel('SDP Service Name')).toHaveValue('DtnPostmaster');
    await expect(page.getByLabel('SPP Profile UUID')).toHaveValue(
      '00001101-0000-1000-8000-00805f9b34fb',
    );
    await expect(page.getByLabel('Connect Timeout')).toHaveValue('30s');
    await expect(page.getByLabel('Session Idle Close (optional)')).toHaveValue('25s');
    await expect(page.getByLabel('Max Concurrent Sessions')).toHaveValue('16');
    await expect(page.getByLabel('CSCL Local MRU (bytes)')).toHaveValue('16384');
    await expect(page.getByLabel('Bundle ACK Enabled')).toBeChecked();
    await expect(page.getByLabel('ACK Retransmit Timeout')).toHaveValue('15s');
    await expect(page.getByLabel('ACK Max Retries')).toHaveValue('3');
    await expect(page.getByLabel('Keepalive Idle')).toHaveValue('15s');
    await expect(page.getByLabel('Keepalive Max Retries')).toHaveValue('3');

    // Edit Bluetooth & CSCL fields; disabling authentication surfaces warning banner
    await page.getByLabel(/Require Link-Layer Authentication/i).uncheck();
    await expect(
      page.getByRole('alert').filter({ hasText: /Bluetooth link-layer authentication is disabled/i }),
    ).toBeVisible();

    await page.getByLabel('BlueZ Adapter (optional)').fill('hci0');
    await page.getByLabel('SDP Service Name').fill('  HamDtnSPP  ');
    await page.getByLabel('Connect Timeout').fill('45s');
    await page.getByLabel('Session Idle Close (optional)').fill('60s');
    await page.getByLabel('Max Concurrent Sessions').fill('8');

    // Out-of-range numeric value shows inline error and blocks saving until corrected
    await page.getByLabel('CSCL Local MRU (bytes)').fill('100');
    await expect(page.getByText(/Must be between 256 and 65535/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Save & Apply/i })).toBeDisabled();
    await page.getByLabel('CSCL Local MRU (bytes)').fill('8192');
    await expect(page.getByText(/Must be between 256 and 65535/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Save & Apply/i })).toBeEnabled();

    await page.getByLabel('ACK Retransmit Timeout').fill('20s');
    await page.getByLabel('ACK Max Retries').fill('5');
    await page.getByLabel('Keepalive Idle').fill('30s');
    await page.getByLabel('Keepalive Max Retries').fill('4');

    // Switch to Peers & Schedule tab and add a Bluetooth peer (no ghost RFCOMM channel field)
    await page.getByRole('tab', { name: /Peers & Schedule/i }).click();
    await page.getByRole('button', { name: /\+ Add Peer/i }).click();
    await expect(page.getByLabel(/RFCOMM Ch/i)).toHaveCount(0);
    await page.getByLabel('Bluetooth MAC Address').fill('04:29:2e:cf:df:b4');
    await page.getByLabel('BPv7 Node ID (optional)').fill('dtn://phone/');

    // Submit and verify exact kebab-case JSON payload
    await page.getByRole('button', { name: /Save & Apply/i }).click();
    await expect.poll(() => submittedBody).not.toBeNull();
    expect(submittedBody).toEqual({
      config: {
        name: 'bt-handheld',
        type: 'cscl-bluetooth',
        enabled: true,
        aliases: [],
        listen: true,
        'require-authentication': false,
        adapter: 'hci0',
        'spp-uuid': '00001101-0000-1000-8000-00805f9b34fb',
        'service-name': 'HamDtnSPP',
        'connect-timeout': '45s',
        'session-idle-close': '60s',
        'max-sessions': 8,
        cscl: {
          'local-mru': 8192,
          'ack-enabled': true,
          'ack-rto': '20s',
          'ack-max-retries': 5,
          'keepalive-idle': '30s',
          'keepalive-max-retries': 4,
        },
        peers: [
          {
            mac: '04:29:2E:CF:DF:B4',
            'node-id': 'dtn://phone/',
            enabled: true,
          },
        ],
      },
      persist: true,
    });
  });

  test('creates an aprs-kiss CLA with defaults, TCP probe, Phase 1/2 fields, and submits exact JSON payload', async ({
    page,
  }) => {
    const submittedPayloads: any[] = [];
    let probedAddr: string | null = null;

    await page.route('**/api/v1/clas/probe/tcp', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}');
      probedAddr = body.addr;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ reachable: true, latency_ms: 4 }),
      });
    });

    await page.route('**/api/v1/clas', async (route) => {
      if (route.request().method() === 'POST') {
        submittedPayloads.push(JSON.parse(route.request().postData() || '{}'));
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'created' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockOverview),
      });
    });

    await page.goto('/#/station/radio/new');
    await page.locator('#cla-name').fill('aprs-2m');
    await page.locator('#cla-type').selectOption('aprs-kiss');

    // Canonical APRS alias badge, APRS section, and optional Direwolf ModemCatSection render
    await expect(page.getByText('APRS', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Direwolf APRS KISS Gateway Configuration')).toBeVisible();
    await expect(page.getByText('External Modem CLI Auto-Launch')).toBeVisible();

    // Verify defaults (inheriting station callsign STATA)
    await expect(page.locator('#aprs-kiss-addr')).toHaveValue('127.0.0.1:8001');
    await expect(page.locator('#aprs-kiss-port')).toHaveValue('0');
    await expect(page.locator('#aprs-callsign')).toHaveValue('STATA');
    await expect(page.locator('#aprs-tocall')).toHaveValue('APZDTN');
    await expect(page.locator('#aprs-tx-path')).toHaveValue('WIDE1-1, WIDE2-1');
    await expect(page.locator('#aprs-local-callsigns')).toHaveValue('STATA');
    await expect(page.locator('#aprs-local-target-eid')).toHaveValue('dtn://stata.ampr.org/chat');
    await expect(page.locator('#aprs-gateway-peer-eid')).toHaveValue('dtn://aprs-gw/');
    await expect(page.locator('#aprs-explicit-destinations')).toHaveValue('');
    await expect(page.locator('#aprs-senml-target-eid')).toHaveValue('');
    await expect(page.locator('#aprs-ingress-policy-path')).toHaveValue('');
    await expect(page.locator('#aprs-max-spray-quota')).toHaveValue('4');
    await expect(page.locator('#aprs-max-lifetime-secs')).toHaveValue('3600');
    await expect(page.locator('#aprs-max-hop-limit')).toHaveValue('8');
    await expect(page.locator('#aprs-rf-rate-limit-per-min')).toHaveValue('30');
    await expect(page.locator('#aprs-rate-limit-bytes-per-sec')).toHaveValue('120');
    await expect(page.locator('#aprs-dedup-ttl-secs')).toHaveValue('120');

    // Probe Direwolf KISS TCP endpoint
    await page.getByRole('button', { name: 'Ping', exact: true }).click();
    await expect.poll(() => probedAddr).toBe('127.0.0.1:8001');
    await expect(page.getByText('Reachable (4 ms)')).toBeVisible();

    // Edit APRS fields
    await page.locator('#aprs-kiss-addr').fill('127.0.0.1:8002');
    await page.locator('#aprs-kiss-port').fill('1');
    await page.locator('#aprs-callsign').fill('F4JXQ-10');
    await page.locator('#aprs-tx-path').fill('WIDE1-1, WIDE2-2');
    await page.locator('#aprs-local-callsigns').fill('F4JXQ, F4JXQ-10');
    await page.locator('#aprs-local-target-eid').fill('dtn://f4jxq/chat');
    await page.locator('#aprs-explicit-destinations').fill('F4ABC-7, dtn://k2stat/**');
    await page.locator('#aprs-senml-target-eid').fill('dtn://f4jxq/senml');
    await page.locator('#aprs-ingress-policy-path').fill('/etc/dtnpm/aprs_ingress.rego');
    await page.locator('#aprs-max-spray-quota').fill('6');
    await page.locator('#aprs-dedup-ttl-secs').fill('180');

    // Peers & Schedule tab renders virtual gateway informational card without + Add Peer
    await page.getByRole('tab', { name: /Peers & Schedule/i }).click();
    await expect(page.getByText('APRS Virtual Gateway Peer & Routing Policy')).toBeVisible();
    await expect(page.getByText('dtn://aprs-gw/')).toBeVisible();
    await expect(page.getByText('F4ABC-7, dtn://k2stat/**')).toBeVisible();
    await expect(page.getByText('/etc/dtnpm/aprs_ingress.rego')).toBeVisible();
    await expect(page.getByRole('button', { name: /\+ Add Peer/i })).toHaveCount(0);

    // Submit and verify exact JSON payload
    await page.getByRole('button', { name: /Save & Apply/i }).click();
    await expect.poll(() => submittedPayloads.length).toBe(1);
    expect(submittedPayloads[0]).toEqual({
      config: {
        name: 'aprs-2m',
        type: 'aprs-kiss',
        enabled: true,
        aliases: [],
        'kiss-addr': '127.0.0.1:8002',
        'kiss-port': 1,
        callsign: 'F4JXQ-10',
        tocall: 'APZDTN',
        'tx-path': ['WIDE1-1', 'WIDE2-2'],
        'local-callsigns': ['F4JXQ', 'F4JXQ-10'],
        'local-target-eid': 'dtn://f4jxq/chat',
        'gateway-peer-eid': 'dtn://aprs-gw/',
        'explicit-destinations': ['F4ABC-7', 'dtn://k2stat/**'],
        'senml-target-eid': 'dtn://f4jxq/senml',
        'ingress-policy-path': '/etc/dtnpm/aprs_ingress.rego',
        'max-spray-quota': 6,
        'max-lifetime-secs': 3600,
        'max-hop-limit': 8,
        'rf-rate-limit-per-min': 30,
        'rate-limit-bytes-per-sec': 120,
        'dedup-ttl-secs': 180,
      },
      persist: true,
    });

    // Clearing optional senml-target-eid and ingress-policy-path omits them from JSON
    await expect(page).toHaveURL(/#\/station\/radio$/);
    await page.getByRole('button', { name: /\+ New CLA/i }).click();
    await expect(page.locator('#cla-name')).toBeVisible();
    await page.locator('#cla-name').fill('aprs-minimal');
    await page.locator('#cla-type').selectOption('aprs-kiss');
    await page.locator('#aprs-senml-target-eid').fill('dtn://stata/senml');
    await page.locator('#aprs-senml-target-eid').fill('');
    await page.locator('#aprs-ingress-policy-path').fill('/etc/dtnpm/test.rego');
    await page.locator('#aprs-ingress-policy-path').fill('');
    await page.getByRole('button', { name: /Save & Apply/i }).click();
    await expect.poll(() => submittedPayloads.length).toBe(2);
    expect('senml-target-eid' in submittedPayloads[1].config).toBe(false);
    expect('ingress-policy-path' in submittedPayloads[1].config).toBe(false);
  });

  test('renders existing cscl-bluetooth and aprs-kiss CLAs across dashboard, cockpit, config (networkLocked when CONNECTED), and peers tabs', async ({
    page,
  }) => {
    await page.route('**/api/v1/clas/bt0', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: existingBtSummary,
          inherited_callsign: 'STATA',
          capabilities: {
            supports_kiss_set_hardware: false,
            has_cat_rigctld: false,
            has_managed_modem: false,
            is_rf: false,
            unidirectional: false,
            config_locked_by_session: true,
          },
          queue_items: [],
          console_backlog: [],
        }),
      }),
    );

    await page.route('**/api/v1/clas/aprs0', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: existingAprsSummary,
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
      }),
    );

    // 1. Multi-CLA dashboard renders both cards cleanly
    await page.goto('/#/station/radio');
    const btCard = page.locator('div.rounded-xl', { hasText: 'bt0' }).first();
    await expect(btCard).toBeVisible();
    await expect(btCard).toContainText('cscl-bluetooth');
    await expect(btCard).toContainText('BLUETOOTH');
    await expect(btCard).toContainText('Adapter: hci0');
    await expect(btCard).toContainText('04:29:2E:CF:DF:B4 (dtn://phone/)');

    const aprsCard = page.locator('div.rounded-xl', { hasText: 'aprs0' }).first();
    await expect(aprsCard).toBeVisible();
    await expect(aprsCard).toContainText('aprs-kiss');
    await expect(aprsCard).toContainText('APRS');
    await expect(aprsCard).toContainText('KISS TCP: 127.0.0.1:8001 (Port 0)');
    await expect(aprsCard).toContainText('Callsign: F4JXQ-10');
    await expect(aprsCard).toContainText('SenML Target: dtn://f4jxq/senml');

    // 2. Existing Bluetooth CLA: Live Cockpit, locked Config tab, editable Peers tab
    await page.goto('/#/station/radio/bt0/live');
    await expect(page.getByText('Bluetooth RFCOMM & Pairing')).toBeVisible();
    await expect(page.getByText('CSCL-02 Transport Telemetry (CSCL-BLUETOOTH)')).toBeVisible();
    await expect(page.getByText('04:29:2E:CF:DF:B4 (dtn://phone/)')).toBeVisible();

    await page.getByRole('tab', { name: /Configuration & Transport/i }).click();
    await expect(page.getByText(/End the active session to modify network ports/i)).toBeVisible();
    await expect(page.getByLabel(/Listen for Inbound RFCOMM Connections/i)).toBeDisabled();
    await expect(page.getByLabel(/Require Link-Layer Authentication/i)).toBeDisabled();
    await expect(page.getByLabel('BlueZ Adapter (optional)')).toBeDisabled();
    await expect(page.getByLabel('SDP Service Name')).toBeDisabled();
    await expect(page.getByLabel('SPP Profile UUID')).toBeDisabled();
    await expect(page.getByLabel('Connect Timeout')).toBeDisabled();
    await expect(page.getByLabel('Session Idle Close (optional)')).toBeDisabled();
    await expect(page.getByLabel('Max Concurrent Sessions')).toBeDisabled();
    await expect(page.getByLabel('CSCL Local MRU (bytes)')).toBeDisabled();
    await expect(page.getByLabel('Bundle ACK Enabled')).toBeDisabled();
    await expect(page.getByLabel('ACK Retransmit Timeout')).toBeDisabled();
    await expect(page.getByLabel('ACK Max Retries')).toBeDisabled();
    await expect(page.getByLabel('Keepalive Idle')).toBeDisabled();
    await expect(page.getByLabel('Keepalive Max Retries')).toBeDisabled();

    await page.getByRole('tab', { name: /Peers & Schedule/i }).click();
    await expect(page.getByLabel('Bluetooth MAC Address').first()).toBeEnabled();
    await expect(page.getByLabel('Bluetooth MAC Address').first()).toHaveValue('04:29:2E:CF:DF:B4');
    await expect(page.getByLabel('BPv7 Node ID (optional)').first()).toHaveValue('dtn://phone/');
    await expect(page.getByLabel(/RFCOMM Ch/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /\+ Add Peer/i })).toBeEnabled();

    // 3. Existing APRS CLA: Live Cockpit, locked Config tab, informational Peers tab
    await page.goto('/#/station/radio/aprs0/live');
    await expect(page.getByText('APRS KISS Gateway Telemetry (APRS-KISS)')).toBeVisible();
    await expect(page.getByText('127.0.0.1:8001 (p0)')).toBeVisible();
    await expect(page.getByText('F4JXQ-10 / APZDTN')).toBeVisible();
    await expect(page.getByText('dtn://f4jxq/senml')).toBeVisible();

    await page.getByRole('tab', { name: /Configuration & Transport/i }).click();
    await expect(page.getByText(/End the active session to modify network ports/i)).toBeVisible();
    await expect(page.locator('#aprs-kiss-addr')).toBeDisabled();
    await expect(page.locator('#aprs-kiss-port')).toBeDisabled();
    await expect(page.locator('#aprs-callsign')).toBeDisabled();
    await expect(page.locator('#aprs-tocall')).toBeDisabled();
    await expect(page.locator('#aprs-tx-path')).toBeDisabled();
    await expect(page.locator('#aprs-local-callsigns')).toBeDisabled();
    await expect(page.locator('#aprs-local-target-eid')).toBeDisabled();
    await expect(page.locator('#aprs-gateway-peer-eid')).toBeDisabled();
    await expect(page.locator('#aprs-explicit-destinations')).toBeDisabled();
    await expect(page.locator('#aprs-senml-target-eid')).toBeDisabled();
    await expect(page.locator('#aprs-ingress-policy-path')).toBeDisabled();
    await expect(page.locator('#aprs-max-spray-quota')).toBeDisabled();
    await expect(page.locator('#aprs-max-lifetime-secs')).toBeDisabled();
    await expect(page.locator('#aprs-max-hop-limit')).toBeDisabled();
    await expect(page.locator('#aprs-rf-rate-limit-per-min')).toBeDisabled();
    await expect(page.locator('#aprs-rate-limit-bytes-per-sec')).toBeDisabled();
    await expect(page.locator('#aprs-dedup-ttl-secs')).toBeDisabled();

    await page.getByRole('tab', { name: /Peers & Schedule/i }).click();
    await expect(page.getByText('APRS Virtual Gateway Peer & Routing Policy')).toBeVisible();
    await expect(page.getByText('Global CLA Contact Schedule')).toBeVisible();
    await expect(page.getByText('F4ABC-7, dtn://k2stat/**')).toBeVisible();
  });

  test('loads legacy snake_case APRS keys cleanly and saves canonical kebab-case keys without duplicates', async ({
    page,
  }) => {
    const legacyAprsSummary = {
      ...existingAprsSummary,
      name: 'aprs-legacy',
      state: 'IDLE_MANUAL',
      active_peer: null,
      config: {
        name: 'aprs-legacy',
        type: 'aprs-kiss',
        enabled: true,
        aliases: ['2M'],
        callsign: 'F4JXQ-10',
        kiss_addr: '127.0.0.1:8009',
        kiss_port: 2,
        gateway_eid: 'dtn://legacy-aprs-gw/',
        tx_path: ['WIDE1-1', 'WIDE2-2'],
        senml_target_eid: 'dtn://f4jxq/legacy-senml',
        local_callsigns: ['F4JXQ'],
        local_target_eid: 'dtn://f4jxq/chat',
        explicit_destinations: ['F4ABC-7'],
        ingress_policy_path: '/etc/dtnpm/legacy.rego',
        max_spray_quota: 5,
      },
    };

    let updatedBody: any = null;
    await page.route('**/api/v1/clas/aprs-legacy', async (route) => {
      if (route.request().method() === 'PUT') {
        updatedBody = JSON.parse(route.request().postData() || '{}');
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'updated' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          server_ts_ms: Date.now(),
          summary: legacyAprsSummary,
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
      });
    });

    // Live Cockpit displays snake_case values cleanly
    await page.goto('/#/station/radio/aprs-legacy/live');
    await expect(page.getByText('127.0.0.1:8009 (p2)')).toBeVisible();
    await expect(page.getByText('dtn://legacy-aprs-gw/').first()).toBeVisible();
    await expect(page.getByText('dtn://f4jxq/legacy-senml')).toBeVisible();

    // Config tab populates all legacy snake_case keys
    await page.getByRole('tab', { name: /Configuration & Transport/i }).click();
    await expect(page.locator('#aprs-kiss-addr')).toHaveValue('127.0.0.1:8009');
    await expect(page.locator('#aprs-kiss-port')).toHaveValue('2');
    await expect(page.locator('#aprs-gateway-peer-eid')).toHaveValue('dtn://legacy-aprs-gw/');
    await expect(page.locator('#aprs-tx-path')).toHaveValue('WIDE1-1, WIDE2-2');
    await expect(page.locator('#aprs-senml-target-eid')).toHaveValue('dtn://f4jxq/legacy-senml');
    await expect(page.locator('#aprs-max-spray-quota')).toHaveValue('5');

    // Peers tab reflects snake_case gateway/destinations/policy before editing
    await page.getByRole('tab', { name: /Peers & Schedule/i }).click();
    await expect(page.getByText('dtn://legacy-aprs-gw/')).toBeVisible();
    await expect(page.getByText('F4ABC-7')).toBeVisible();
    await expect(page.getByText('/etc/dtnpm/legacy.rego')).toBeVisible();

    // Edit the 4 legacy fields and save: must emit canonical kebab-case keys without snake_case duplicates
    await page.getByRole('tab', { name: /Configuration & Transport/i }).click();
    await page.locator('#aprs-kiss-addr').fill('127.0.0.1:8010');
    await page.locator('#aprs-gateway-peer-eid').fill('dtn://aprs-gw-clean/');
    await page.locator('#aprs-tx-path').fill('WIDE1-1');
    await page.locator('#aprs-senml-target-eid').fill('dtn://f4jxq/clean-senml');

    await page.getByRole('button', { name: /Save & Apply/i }).click();
    await expect.poll(() => updatedBody).not.toBeNull();
    const cfg = updatedBody.config;
    expect(cfg['kiss-addr']).toBe('127.0.0.1:8010');
    expect(cfg['gateway-peer-eid']).toBe('dtn://aprs-gw-clean/');
    expect(cfg['tx-path']).toEqual(['WIDE1-1']);
    expect(cfg['senml-target-eid']).toBe('dtn://f4jxq/clean-senml');
    expect('kiss_addr' in cfg).toBe(false);
    expect('gateway_eid' in cfg).toBe(false);
    expect('gateway-eid' in cfg).toBe(false);
    expect('gateway_peer_eid' in cfg).toBe(false);
    expect('tx_path' in cfg).toBe(false);
    expect('senml_target_eid' in cfg).toBe(false);
  });
});
