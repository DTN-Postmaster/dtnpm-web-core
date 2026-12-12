import { test, expect } from '@playwright/test';

const baseConfig = {
  status: 'running',
  version: '0.3.0',
  callsign: 'STATA',
  node_id: 'dtn://stata/',
  admin_endpoints: [],
  storage: { in_memory: true, sqlite_path: null },
  grpc: { enabled: true, address: '127.0.0.1:3050' },
  web: { address: '127.0.0.1:8081', static_dir: './ui/dist' },
  clas: [],
  routes: [],
};

function makeLocalAtlasSnapshot(includeStatb: boolean) {
  return {
    version: 1,
    node_eid: 'dtn://stata/',
    callsign: 'STATA',
    generated_at_ms: Date.now(),
    is_digipeater: true,
    grid: 'JN18',
    aliases: {
      supported_aliases: ['HF', '2G4'],
      trapped_aliases: ['WIDE3'],
      cla_aliases: [
        {
          cla_name: 'mercury-arq-a',
          cla_type: 'mercury-arq',
          aliases: ['MERCURY', '40M'],
        },
        {
          cla_name: 'ltp-over-esp',
          cla_type: 'ltp',
          aliases: ['LTP', '2G4'],
        },
      ],
    },
    heard: includeStatb
      ? [
          {
            callsign: 'STATB',
            node_id: 'dtn://statb/',
            cla_name: 'mercury-arq-a',
            cla_type: 'mercury-arq',
            source: 'beacon',
            verified: true,
            first_seen_ms: Date.now() - 60_000,
            last_seen_ms: Date.now() - 15_000,
            heard_count: 2,
            snr_db: -4.5,
            freq_hz: 7_102_500,
            bw_hz: 2300,
            grid: 'JN18',
          },
        ]
      : [],
    contacts: [
      {
        target: 'STATB',
        node_id: 'dtn://statb/',
        cla: 'mercury-arq-a',
        schedule_kind: 'manual',
        schedule_expr: null,
        state: 'idle_manual',
      },
    ],
    groups: [{ name: 'DTN-FR', member_count: 3 }],
    routes: [],
    truncated: false,
  };
}

const remoteAtlasSnapshot = {
  version: 1,
  node_eid: 'dtn://f4jxq-2/',
  callsign: 'F4JXQ-2',
  generated_at_ms: Date.now(),
  is_digipeater: true,
  grid: 'JN18',
  aliases: {
    supported_aliases: ['2G4', 'HF'],
    trapped_aliases: [],
    cla_aliases: [
      {
        cla_name: 'ltp-over-esp',
        cla_type: 'ltp',
        aliases: ['LTP', '2G4'],
      },
    ],
  },
  heard: [
    {
      callsign: 'K6ORJ',
      node_id: 'dtn://k6orj/',
      cla_name: 'mercury-arq-b',
      cla_type: 'mercury-arq',
      source: 'beacon',
      verified: false,
      first_seen_ms: Date.now() - 120_000,
      last_seen_ms: Date.now() - 30_000,
      heard_count: 1,
      snr_db: 3.2,
      freq_hz: 14_100_000,
      bw_hz: 2300,
      grid: 'CM87',
    },
  ],
  contacts: [
    {
      target: 'ESP-PEER',
      node_id: 'dtn://esp-peer/',
      cla: 'ltp-over-esp',
      schedule_kind: 'permanent',
      schedule_expr: null,
      state: 'connected',
    },
  ],
  groups: [{ name: 'EMCOMM', member_count: 4 }],
  routes: [
    {
      pattern: 'dtn://esp-peer/**',
      next_hop: 'dtn://esp-peer/',
      action: 'via',
      cla: 'ltp-over-esp',
    },
  ],
  truncated: false,
};

test.describe('Station Atlas UI', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({
        json: { authenticated: true, user: 'admin', role: 'admin', auth_mode: 'none' },
      }),
    );
    await page.route('**/api/v1/capabilities', (route) =>
      route.fulfill({ json: { modules: [] } }),
    );
    await page.route('**/api/v1/config', (route) => route.fulfill({ json: baseConfig }));
    await page.route('**/api/v1/services', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/v1/routes', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/v1/clas', (route) =>
      route.fulfill({ json: { server_ts_ms: Date.now(), node_summary: {}, clas: [] } }),
    );
  });

  test('renders local heard stations, CLA aliases, ANSRVR groups, contacts, delete, and remote query all sections', async ({
    page,
  }) => {
    let statbPresent = true;
    let deleteCalled = false;
    let capturedQueryPayload: any = null;

    await page.route('**/api/v1/atlas', async (route) => {
      await route.fulfill({ json: makeLocalAtlasSnapshot(statbPresent) });
    });

    await page.route('**/api/v1/atlas/heard/mercury-arq-a/STATB', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCalled = true;
        statbPresent = false;
        await route.fulfill({ json: { deleted: true } });
      } else {
        await route.continue();
      }
    });

    await page.route('**/api/v1/atlas/query', async (route) => {
      capturedQueryPayload = JSON.parse(route.request().postData() || '{}');
      await route.fulfill({ json: remoteAtlasSnapshot });
    });

    await page.goto('/#/station/atlas');

    // Local Atlas sections
    await expect(page.getByText('Station Atlas — Heard Stations, Aliases & Contacts')).toBeVisible();
    await expect(page.getByText('STATB').first()).toBeVisible();
    await expect(page.getByText('7.1025 MHz')).toBeVisible();
    await expect(page.getByText('ltp-over-esp (ltp)')).toBeVisible();
    await expect(page.getByText('LTP, 2G4')).toBeVisible();
    await expect(page.getByText('DTN-FR (3)')).toBeVisible();

    // Remove heard station
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect.poll(() => deleteCalled).toBe(true);
    await expect(page.getByText('Heard Stations (0)')).toBeVisible();

    // Query remote station (ALL) and verify ALL sections (including remote CLA alias 2G4) render
    await page.getByPlaceholder('dtn://statb/atlas').fill('dtn://f4jxq-2/atlas');
    await page.getByRole('button', { name: 'Query DTN' }).click();

    await expect.poll(() => capturedQueryPayload).toMatchObject({
      target_eid: 'dtn://f4jxq-2/atlas',
      kind: 'all',
    });

    await expect(page.getByText('Reply from')).toBeVisible();
    await expect(page.getByRole('cell', { name: 'K6ORJ', exact: true })).toBeVisible();
    await expect(page.getByText('14.1000 MHz')).toBeVisible();
    await expect(page.getByText('EMCOMM (4)')).toBeVisible();
    await expect(page.getByText('ESP-PEER via ltp-over-esp')).toBeVisible();
    await expect(page.getByText('dtn://esp-peer/** → dtn://esp-peer/')).toBeVisible();
    // Ensure remote ltp-over-esp 2G4 alias is visible in the remote result panel
    await expect(page.getByText('LTP, 2G4')).toHaveCount(2);
  });

  test('handles local 503 error, remote 504 error, row Query button, and FIND mode payload', async ({
    page,
  }) => {
    let capturedFindPayload: any = null;

    await page.route('**/api/v1/atlas', async (route) => {
      await route.fulfill({
        status: 503,
        json: { error: 'Atlas directory is not attached to this server' },
      });
    });

    await page.goto('/#/station/atlas');
    await expect(page.getByRole('alert')).toContainText('Atlas directory is not attached');

    // Switch local route to valid snapshot and test row Query + FIND mode + 504 error
    await page.unroute('**/api/v1/atlas');
    await page.route('**/api/v1/atlas', async (route) => {
      await route.fulfill({ json: makeLocalAtlasSnapshot(true) });
    });
    await page.getByRole('button', { name: 'Refresh', exact: true }).last().click();
    await expect(page.getByRole('button', { name: 'Query STATB' })).toBeVisible();

    await page.getByRole('button', { name: 'Query STATB' }).click();
    await expect(page.getByLabel('Target station Atlas EID')).toHaveValue('dtn://statb/');

    await page.route('**/api/v1/atlas/query', async (route) => {
      capturedFindPayload = JSON.parse(route.request().postData() || '{}');
      await route.fulfill({ status: 504, contentType: 'text/html', body: '<html>504</html>' });
    });

    await page.getByLabel('Atlas query kind').selectOption('find');
    await page.getByLabel('Atlas find filter').fill('K6ORJ');
    await page.getByRole('button', { name: 'Query DTN' }).click();

    await expect.poll(() => capturedFindPayload).toMatchObject({
      target_eid: 'dtn://statb/',
      kind: 'find',
      filter: 'K6ORJ',
    });
    await expect(page.getByRole('alert')).toContainText('HTTP 504');
  });
});
