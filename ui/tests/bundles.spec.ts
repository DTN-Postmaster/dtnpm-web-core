import { test, expect } from '@playwright/test';
import { sanitizeAudioMimeType } from '../src/utils/audio';

const mockBundles = [
  {
    id: '[dtn://f4jxq/, 1000, 0]',
    source: 'dtn://f4jxq/echo',
    destination: 'dtn://remote/inbox',
    creation_time: 1000,
    created_at: '2026-11-04T12:00:00Z',
    lifetime_secs: 3600,
    size: 245,
    status: 'New',
  },
  {
    id: '[dtn://remote/sensor, 1001, 0]',
    source: 'dtn://remote/sensor',
    destination: 'dtn://f4jxq/telemetry',
    creation_time: 1001,
    created_at: '2026-11-04T12:05:00Z',
    lifetime_secs: 86400,
    size: 512,
    status: 'Waiting',
  },
];

const mockDetailText = {
  id: '[dtn://f4jxq/, 1000, 0]',
  source: 'dtn://f4jxq/echo',
  destination: 'dtn://remote/inbox',
  creation_time: 1000,
  created_at: '2026-11-04T12:00:00Z',
  lifetime_secs: 3600,
  size: 245,
  status: 'New',
  mime_type: 'text/plain',
  is_binary: false,
  payload_size: 19,
  storage_name: 'payload_001.bin',
  payload_preview: 'Hello Hamradio DTN!',
  hex_dump: null,
};

const mockStationConfig = {
  status: 'running',
  version: '0.1.0',
  callsign: 'F4JXQ',
  node_id: 'dtn://f4jxq/',
  admin_endpoints: ['dtn://f4jxq/~admin'],
  storage: { in_memory: false, sqlite_path: '/tmp/bundles.db' },
  grpc: { enabled: true, address: '127.0.0.1:50051' },
  web: { address: '0.0.0.0:8080', static_dir: './web/dist' },
  clas: [],
  routes: [],
};

test.describe('Bundle Storage Inspector & Multi-Format Viewer', () => {
  test.beforeEach(async ({ page }) => {
    // Mock station config
    await page.route('**/api/v1/config', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockStationConfig),
      });
    });

    // Mock active services
    await page.route('**/api/v1/services', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    });

    // Mock bundle list and bundle details/delete (using wildcard for query params)
    await page.route('**/api/v1/bundles*', async (route) => {
      const url = new URL(route.request().url());
      const id = url.searchParams.get('id');

      if (route.request().method() === 'DELETE') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'deleted', bundle_id: id }),
        });
        return;
      }

      if (id) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockDetailText),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockBundles),
      });
    });

    // Navigate to homepage
    await page.goto('/');
  });

  test('displays correct navbar tabs order: Station -> Chat -> Files -> SenML -> Send Bundle', async ({ page }) => {
    const navButtons = page.locator('header nav button');
    await expect(navButtons).toHaveCount(5);
    await expect(navButtons.nth(0)).toContainText('Station');
    await expect(navButtons.nth(1)).toContainText('Chat');
    await expect(navButtons.nth(2)).toContainText('Files');
    await expect(navButtons.nth(3)).toContainText('SenML');
    await expect(navButtons.nth(4)).toContainText('Send Bundle');
  });

  test('navigates to Bundles tab and renders bundle storage table', async ({ page }) => {
    // Click Station then Bundles sub-tab
    await page.locator('header nav button:has-text("Station")').click();
    await page.locator('button:has-text("Storage & Bundles")').click();

    // Check title
    await expect(page.locator('h1')).toContainText('Bundle Storage Inspector');

    // Check table headers
    await expect(page.locator('table th:has-text("Status")')).toBeVisible();
    await expect(page.locator('table th:has-text("Bundle ID")')).toBeVisible();
    await expect(page.locator('table th:has-text("Source")')).toBeVisible();
    await expect(page.locator('table th:has-text("Destination")')).toBeVisible();

    // Verify both mocked bundles appear
    await expect(page.locator('text=dtn://remote/inbox')).toBeVisible();
    await expect(page.locator('text=dtn://f4jxq/telemetry')).toBeVisible();
  });

  test('filters bundles using search input and status selector', async ({ page }) => {
    await page.goto('/#/station/bundles');

    const searchInput = page.locator('input[placeholder*="Search by ID"]');
    await searchInput.fill('sensor');

    // Should only show matching sensor bundle
    await expect(page.locator('td:has-text("dtn://remote/sensor")').first()).toBeVisible();
    await expect(page.locator('text=dtn://remote/inbox')).not.toBeVisible();

    // Clear search
    await searchInput.fill('');
    await expect(page.locator('text=dtn://remote/inbox')).toBeVisible();
  });

  test('opens inspector modal, views details and switches to hex dump', async ({ page }) => {
    await page.goto('/#/station/bundles');

    // Click "Inspect" on the first bundle
    const inspectBtn = page.locator('button:has-text("Inspect")').first();
    await inspectBtn.click();

    // Modal should be visible
    await expect(page.locator('h3:has-text("Bundle Inspector")')).toBeVisible();
    await expect(page.locator('text=text/plain')).toBeVisible();
    await expect(page.locator('text=Hello Hamradio DTN!')).toBeVisible();

    // Switch view mode to Hex Dump
    await page.locator('button:has-text("Hex Dump")').click();
    await expect(page.locator('text=Offset (h)')).toBeVisible();

    // Close modal
    await page.locator('button[aria-label="Close modal"]').click();
    await expect(page.locator('h3:has-text("Bundle Inspector")')).not.toBeVisible();
  });

  test('triggers bundle delete flow with confirmation modal', async ({ page }) => {
    await page.goto('/#/station/bundles');

    // Click Delete on first bundle
    const deleteBtn = page.locator('button[title="Delete bundle from storage"]').first();
    await deleteBtn.click();

    // Confirmation modal should appear
    await expect(page.locator('h3:has-text("Delete Bundle?")')).toBeVisible();
    await expect(page.locator('text=permanently delete')).toBeVisible();

    // Confirm deletion
    await page.locator('button:has-text("Confirm Delete")').click();

    // Success notification should be displayed
    await expect(page.locator('text=deleted successfully')).toBeVisible();
  });

  test('renders <audio> player sources using actual bundle mime_type with untyped fallback (P1-17)', async ({ page }) => {
    const audioCases: Array<{
      id: string;
      mimeType: string;
      expectedTypedSource: string | null;
    }> = [
      { id: '[dtn://f4jxq/, 2001, 0]', mimeType: 'audio/wav', expectedTypedSource: 'audio/wav' },
      { id: '[dtn://f4jxq/, 2002, 0]', mimeType: 'audio/mpeg', expectedTypedSource: 'audio/mpeg' },
      { id: '[dtn://f4jxq/, 2003, 0]', mimeType: 'audio/flac', expectedTypedSource: 'audio/flac' },
      { id: '[dtn://f4jxq/, 2004, 0]', mimeType: 'audio/mp4', expectedTypedSource: 'audio/mp4' },
      { id: '[dtn://f4jxq/, 2005, 0]', mimeType: 'audio/ogg', expectedTypedSource: 'audio/ogg' },
      {
        id: '[dtn://f4jxq/, 2006, 0]',
        mimeType: 'audio/ogg; codecs=opus',
        expectedTypedSource: 'audio/ogg; codecs=opus',
      },
      { id: '[dtn://f4jxq/, 2007, 0]', mimeType: 'audio/webm', expectedTypedSource: 'audio/webm' },
      {
        id: '[dtn://f4jxq/, 2008, 0]',
        mimeType: 'audio/webm; codecs=opus',
        expectedTypedSource: 'audio/webm; codecs=opus',
      },
      {
        id: '[dtn://f4jxq/, 2009, 0]',
        mimeType: 'AUDIO/WAV; charset=binary',
        expectedTypedSource: 'audio/wav',
      },
      {
        id: '[dtn://f4jxq/, 2010, 0]',
        mimeType: 'audio/',
        expectedTypedSource: null,
      },
    ];

    const audioSummaries = audioCases.map((c, idx) => ({
      id: c.id,
      source: 'dtn://f4jxq/audio',
      destination: `dtn://remote/audio-${idx}`,
      creation_time: 2001 + idx,
      created_at: '2026-11-04T12:10:00Z',
      lifetime_secs: 3600,
      size: 4096,
      status: 'New',
    }));

    const detailById = new Map(
      audioCases.map((c, idx) => [
        c.id,
        {
          ...audioSummaries[idx],
          mime_type: c.mimeType,
          is_binary: true,
          payload_size: 4096,
          storage_name: `audio_${idx}.bin`,
          payload_preview: null,
          hex_dump: '00000000  00 01 02 03  ....',
        },
      ]),
    );

    await page.route('**/api/v1/bundles*', async (route) => {
      const url = new URL(route.request().url());
      const id = url.searchParams.get('id');

      if (url.pathname.endsWith('/payload')) {
        const detail = id ? detailById.get(id) : undefined;
        await route.fulfill({
          status: 200,
          contentType: detail?.mime_type || 'application/octet-stream',
          body: '',
        });
        return;
      }

      if (id && detailById.has(id)) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(detailById.get(id)),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(audioSummaries),
      });
    });

    await page.goto('/#/station/bundles');

    for (let idx = 0; idx < audioCases.length; idx++) {
      const audioCase = audioCases[idx];
      const expectedSrc = `/api/v1/bundles/payload?id=${encodeURIComponent(audioCase.id)}`;

      const row = page.locator('tbody tr', { hasText: `dtn://remote/audio-${idx}` });
      await row.locator('button:has-text("Inspect")').click();

      await expect(page.locator('h3:has-text("Bundle Inspector")')).toBeVisible();
      const audioEl = page.locator('div[role="dialog"] audio');
      await expect(audioEl).toBeVisible();
      await expect(audioEl).toHaveAttribute('controls', '');
      expect(await audioEl.getAttribute('src')).toBeNull();

      const sources = audioEl.locator('source');
      if (audioCase.expectedTypedSource !== null) {
        await expect(sources).toHaveCount(2);
        await expect(sources.nth(0)).toHaveAttribute('src', expectedSrc);
        await expect(sources.nth(0)).toHaveAttribute('type', audioCase.expectedTypedSource);
        await expect(sources.nth(1)).toHaveAttribute('src', expectedSrc);
        expect(await sources.nth(1).getAttribute('type')).toBeNull();

        if (!audioCase.expectedTypedSource.startsWith('audio/ogg')) {
          const allTypes = await sources.evaluateAll((els) =>
            els.map((el) => el.getAttribute('type')).filter((t): t is string => t !== null),
          );
          expect(allTypes.every((t) => !t.includes('audio/ogg'))).toBe(true);
        }
      } else {
        await expect(sources).toHaveCount(1);
        await expect(sources.nth(0)).toHaveAttribute('src', expectedSrc);
        expect(await sources.nth(0).getAttribute('type')).toBeNull();
      }

      await page.locator('button[aria-label="Close modal"]').click();
      await expect(page.locator('h3:has-text("Bundle Inspector")')).not.toBeVisible();
    }
  });

  test('renders full blocks list, unknown block hex dump, and TREB timeline in BundleInspectorModal', async ({ page }) => {
    const richDetail = {
      ...mockDetailText,
      routing_extensions: {
        hop_count: { count: 2, limit: 10 },
        treb: {
          hops: [
            {
              node_eid: 'dtn://alpha/',
              arrival_time_ms: 1700000000000,
              departure_time_ms: 1700000000120,
              cla_info: 'tcpclv4',
            },
            {
              node_eid: 'dtn://relay1/',
              arrival_time_ms: 1700000001000,
              departure_time_ms: 1700000001450,
              cla_info: 'hqfbp',
            },
          ],
        },
      },
      primary_block: {
        version: 7,
        flags: ['do_not_fragment'],
        crc_type: 'CRC-32C',
        destination: 'dtn://remote/inbox',
        source: 'dtn://f4jxq/echo',
        report_to: 'dtn://f4jxq/',
        creation_timestamp_ms: 1700000000000,
        sequence_number: 42,
        lifetime_ms: 3600000,
      },
      blocks: [
        {
          block_number: 1,
          block_type_code: 1,
          block_type_name: 'Payload',
          is_known: true,
          crc_type: 'None',
          flags: [],
          data_size: 19,
          decoded: { size: 19 },
          hex_dump: null,
          hex_dump_truncated: false,
        },
        {
          block_number: 2,
          block_type_code: 201,
          block_type_name: 'TREB (Traceroute)',
          is_known: true,
          crc_type: 'CRC-16',
          flags: ['must_replicate'],
          data_size: 64,
          decoded: { hops: [{ node_eid: 'dtn://alpha/' }, { node_eid: 'dtn://relay1/' }] },
          hex_dump: '00000000: a1 01 82 ...',
          hex_dump_truncated: false,
        },
        {
          block_number: 3,
          block_type_code: 242,
          block_type_name: 'Unknown',
          is_known: false,
          crc_type: 'None',
          flags: ['report_on_failure'],
          data_size: 4,
          decoded: null,
          hex_dump: '00000000: de ad be ef                                      ....',
          hex_dump_truncated: false,
        },
      ],
    };

    await page.route('**/api/v1/bundles*', async (route) => {
      const url = new URL(route.request().url());
      const id = url.searchParams.get('id');
      if (id) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(richDetail),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockBundles),
      });
    });

    await page.goto('/#/station/bundles');
    await page.locator('button:has-text("Inspect")').first().click();

    await expect(page.locator('[data-testid="treb-path-section"]')).toBeVisible();
    await expect(page.locator('[data-testid="treb-path-section"]')).toContainText('dtn://alpha/');
    await expect(page.locator('[data-testid="treb-path-section"]')).toContainText('tcpclv4');
    await expect(page.locator('[data-testid="treb-path-section"]')).toContainText('hqfbp');

    await expect(page.locator('[data-testid="bundle-blocks-section"]')).toBeVisible();
    await expect(page.locator('[data-testid="bundle-block-0"]')).toContainText('Primary Block (BPv7)');
    await expect(page.locator('[data-testid="bundle-block-3"]')).toContainText('Type 242');
    await expect(page.locator('[data-testid="bundle-block-3"]')).toContainText('Unknown Block');
    await expect(page.locator('[data-testid="bundle-block-hex-3"]')).toContainText('de ad be ef');
  });

  test('opens BundleInspectorModal from FilesView and ChatView', async ({ page }) => {
    await page.route('**/api/files/v1', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: '[dtn://f4jxq/, 1000, 0]',
            source_eid: 'dtn://f4jxq/files',
            destination_eid: 'dtn://remote/files',
            creation_timestamp: 1000,
            lifetime_secs: 3600,
            expiry_timestamp: Date.now() + 3600000,
            size: 19,
            payload_path: '/tmp/test.txt',
            mime_type: 'text/plain',
            is_sticky: false,
            is_read: false,
            created_at: '2026-11-04T12:00:00Z',
          },
        ]),
      });
    });

    await page.route('**/api/files/v1/*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          bundle: {
            id: '[dtn://f4jxq/, 1000, 0]',
            source_eid: 'dtn://f4jxq/files',
            destination_eid: 'dtn://remote/files',
            creation_timestamp: 1000,
            lifetime_secs: 3600,
            expiry_timestamp: Date.now() + 3600000,
            size: 19,
            payload_path: '/tmp/test.txt',
            mime_type: 'text/plain',
            is_sticky: false,
            is_read: true,
            created_at: '2026-11-04T12:00:00Z',
          },
          payload_preview: 'File text preview',
          hex_dump: '00000000: 46 69 6c 65',
          hex_dump_truncated: false,
          file_missing: false,
        }),
      });
    });

    await page.route('**/api/chat/v1/conversations', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            peer: 'dtn://remote/chat',
            last_message: 'Hi from chat',
            last_direction: 'inbound',
            last_status: 'received',
            last_timestamp: 1000,
            last_created_at: '2026-11-04T12:00:00Z',
            unread_count: 0,
            total_messages: 1,
          },
        ]),
      });
    });

    await page.route('**/api/chat/v1/messages*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: '[dtn://f4jxq/, 1000, 0]',
            conversation_peer: 'dtn://remote/chat',
            sender_eid: 'dtn://remote/chat',
            recipient_eid: 'dtn://f4jxq/chat',
            content: 'Hi from chat',
            direction: 'inbound',
            status: 'received',
            is_read: true,
            timestamp: 1000,
            created_at: '2026-11-04T12:00:00Z',
          },
        ]),
      });
    });

    // 1. FilesView list-card Inspect button -> modal without navigating into Level 2 detail
    await page.goto('/#/files');
    await page.locator('[data-testid="inspect-file-card-bundle-btn"]').first().click();
    await expect(page.locator('[data-testid="bundle-inspector-modal"]')).toBeVisible();
    await expect(page.locator('[data-testid="bundle-inspector-modal"]')).toContainText('Hello Hamradio DTN!');
    await page.locator('button[aria-label="Close modal"]').click();
    await expect(page.locator('[data-testid="bundle-inspector-modal"]')).not.toBeVisible();
    await expect(page.locator('h1:has-text("File Bundles")')).toBeVisible();

    // 2. FilesView Level 2 detail: shared BundlePayloadViewer + Inspect Bundle button -> modal
    await page.locator('[role="button"]:has-text("dtn://f4jxq/files")').first().click();
    await expect(page.locator('text=File text preview')).toBeVisible();
    await page.locator('button:has-text("Hex Dump")').click();
    await expect(page.locator('pre[data-testid="binary-hex-dump"]')).toContainText('46 69 6c 65');

    await page.locator('[data-testid="inspect-file-bundle-btn"]').click();
    await expect(page.locator('[data-testid="bundle-inspector-modal"]')).toBeVisible();
    await expect(page.locator('[data-testid="bundle-inspector-modal"]')).toContainText('Hello Hamradio DTN!');
    await page.locator('button[aria-label="Close modal"]').click();

    // 3. ChatView: inspect button on message bubble -> modal
    await page.goto('/#/chat');
    await page.locator('text=dtn://remote/chat').first().click();
    await page.locator('[data-testid="inspect-chat-bundle-btn"]').first().click();
    await expect(page.locator('[data-testid="bundle-inspector-modal"]')).toBeVisible();
    await expect(page.locator('[data-testid="bundle-inspector-modal"]')).toContainText('Hello Hamradio DTN!');
  });

  test('stacked delete confirmation Escape only closes Delete modal, keeping BundleInspectorModal open', async ({ page }) => {
    await page.goto('/#/station/bundles');
    await page.locator('button:has-text("Inspect")').first().click();
    await expect(page.locator('[data-testid="bundle-inspector-modal"]')).toBeVisible();

    await page.locator('button:has-text("Delete from Storage")').click();
    await expect(page.locator('h3:has-text("Delete Bundle?")')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.locator('h3:has-text("Delete Bundle?")')).not.toBeVisible();
    await expect(page.locator('[data-testid="bundle-inspector-modal"]')).toBeVisible();
  });
});

test.describe('sanitizeAudioMimeType helper', () => {
  test('accepts standard audio/* MIME types and validated codecs while stripping unsafe input', () => {
    expect(sanitizeAudioMimeType('audio/wav')).toBe('audio/wav');
    expect(sanitizeAudioMimeType('audio/mpeg')).toBe('audio/mpeg');
    expect(sanitizeAudioMimeType('audio/flac')).toBe('audio/flac');
    expect(sanitizeAudioMimeType('audio/mp4')).toBe('audio/mp4');
    expect(sanitizeAudioMimeType('audio/ogg')).toBe('audio/ogg');
    expect(sanitizeAudioMimeType('audio/ogg; codecs=opus')).toBe('audio/ogg; codecs=opus');
    expect(sanitizeAudioMimeType('audio/webm')).toBe('audio/webm');
    expect(sanitizeAudioMimeType('audio/webm; codecs=opus')).toBe('audio/webm; codecs=opus');
    expect(sanitizeAudioMimeType('audio/mp4; codecs="mp4a.40.2"')).toBe('audio/mp4; codecs=mp4a.40.2');
    expect(sanitizeAudioMimeType('audio/ogg; codecs="vorbis, opus"')).toBe('audio/ogg; codecs="vorbis, opus"');
    expect(sanitizeAudioMimeType(' AUDIO/WAV ; charset=binary ')).toBe('audio/wav');
    expect(sanitizeAudioMimeType('audio/ogg; codecs=opus; extra=1')).toBe('audio/ogg; codecs=opus');
    expect(sanitizeAudioMimeType('audio/ogg; codecs=bad/codec')).toBe('audio/ogg');
    expect(sanitizeAudioMimeType('audio/ogg; codecs=opus,')).toBe('audio/ogg');
    expect(sanitizeAudioMimeType('audio/wav; note="a; codecs=opus; b"')).toBe('audio/wav');
    expect(sanitizeAudioMimeType(`audio/wav; pad=${'a'.repeat(600)}`)).toBeNull();
    expect(sanitizeAudioMimeType('audio/')).toBeNull();
    expect(sanitizeAudioMimeType('')).toBeNull();
    expect(sanitizeAudioMimeType(null)).toBeNull();
    expect(sanitizeAudioMimeType('video/webm')).toBeNull();
    expect(sanitizeAudioMimeType('application/octet-stream')).toBeNull();
    expect(sanitizeAudioMimeType('audio/wav" onclick="alert(1)')).toBeNull();
    expect(sanitizeAudioMimeType('audio/codec2')).toBeNull();
    expect(sanitizeAudioMimeType('audio/x-codec2')).toBeNull();
  });
});
