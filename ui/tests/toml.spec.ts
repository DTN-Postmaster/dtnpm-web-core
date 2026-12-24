import { test, expect } from '@playwright/test';
import { assertNoForbiddenKeys, parseToml, stringifyToml } from '../src/utils/toml';

test.describe('TOML parser and serializer', () => {
  test('parses scalars, comments, numbers, escapes, multiline strings, arrays, inline tables, and nested sections', () => {
    const doc = [
      '# Header comment',
      'name = "custom-plugin-a" # trailing comment',
      "literal = 'C:\\Users\\op\\file.txt'",
      'escaped = "line1\\nline2\\t\\"quoted\\"\\\\\\b\\f\\r\\u03A9\\U0001D11E"',
      'multiline_basic = """',
      'Hello \\',
      '    World"""',
      "multiline_literal = '''",
      'raw \\n text',
      "'''",
      'enabled = true',
      'disabled = false',
      'dec = 1_000',
      'neg = -42',
      'pos = +7',
      'hex = 0xdead_beef',
      'oct = 0o755',
      'bin = 0b1101_0110',
      'flt = 3.14_15',
      'sci = 6.626e-34',
      'arr = [',
      '  "a", # first',
      '  "b", # second',
      ']',
      'inline = { host = "127.0.0.1", port = 8080, nested.flag = true }',
      'dotted.sub = 99',
      'dotted.other = "ok"',
      '',
      '[transport."dtn://statb/"]',
      'rate = 1200',
      '',
      '[parent.child]',
      'x = 1',
      '',
      '[parent]',
      'y = 2',
      '',
      '[[peers]]',
      'node-id = "dtn://statb/"',
      '',
      '[peers.meta]',
      'prio = 1',
      '',
      '[[peers]]',
      'node-id = "dtn://statc/"',
    ].join('\n');

    expect(parseToml(doc)).toEqual({
      name: 'custom-plugin-a',
      literal: 'C:\\Users\\op\\file.txt',
      escaped: 'line1\nline2\t"quoted"\\\b\f\r\u03A9\u{1D11E}',
      multiline_basic: 'Hello World',
      multiline_literal: 'raw \\n text\n',
      enabled: true,
      disabled: false,
      dec: 1000,
      neg: -42,
      pos: 7,
      hex: 0xdeadbeef,
      oct: 0o755,
      bin: 0b11010110,
      flt: 3.1415,
      sci: 6.626e-34,
      arr: ['a', 'b'],
      inline: { host: '127.0.0.1', port: 8080, nested: { flag: true } },
      dotted: { sub: 99, other: 'ok' },
      transport: {
        'dtn://statb/': { rate: 1200 },
      },
      parent: {
        child: { x: 1 },
        y: 2,
      },
      peers: [
        { 'node-id': 'dtn://statb/', meta: { prio: 1 } },
        { 'node-id': 'dtn://statc/' },
      ],
    });
  });

  test('stringifyToml emits scalars first, then [tables], then [[array_of_tables]], skipping null/undefined and quoting non-bare keys', () => {
    const input = {
      name: 'plugin-1',
      type: 'custom-plugin',
      enabled: true,
      optional: null,
      missing: undefined,
      aliases: ['VHF', '2M'],
      'weird.key': 'line1\nline2\t"q"\\\u0007',
      empty_table: {},
      transport: {
        'server-addr': '127.0.0.1:8001',
        nested: { 'dtn://statb/': '/spool/b' },
      },
      peers: [
        { 'node-id': 'dtn://statb/', retries: 3, opts: { active: true } },
        { 'node-id': 'dtn://statc/', retries: 5 },
      ],
    };

    const toml = stringifyToml(input);
    const idxScalar = toml.indexOf('name = "plugin-1"');
    const idxTable = toml.indexOf('[transport]');
    const idxAot = toml.indexOf('[[peers]]');

    expect(idxScalar).toBeGreaterThanOrEqual(0);
    expect(idxTable).toBeGreaterThan(idxScalar);
    expect(idxAot).toBeGreaterThan(idxTable);
    expect(toml).not.toContain('optional');
    expect(toml).not.toContain('missing');
    expect(toml).toContain('"weird.key" = "line1\\nline2\\t\\"q\\"\\\\\\u0007"');
    expect(toml).toContain('[empty_table]');
    expect(toml).toContain('[transport.nested]');
    expect(toml).toContain('"dtn://statb/" = "/spool/b"');

    expect(parseToml(toml)).toEqual({
      name: 'plugin-1',
      type: 'custom-plugin',
      enabled: true,
      aliases: ['VHF', '2M'],
      'weird.key': 'line1\nline2\t"q"\\\u0007',
      empty_table: {},
      transport: {
        'server-addr': '127.0.0.1:8001',
        nested: { 'dtn://statb/': '/spool/b' },
      },
      peers: [
        { 'node-id': 'dtn://statb/', retries: 3, opts: { active: true } },
        { 'node-id': 'dtn://statc/', retries: 5 },
      ],
    });
  });

  test('rejects duplicate keys, prototype pollution, non-finite floats, and malformed syntax with line numbers', () => {
    const invalidCases: Array<[string, RegExp]> = [
      ['a = 1\na = 2', /Line 2:.*Duplicate key/],
      ['[a]\nx = 1\n[a]\ny = 2', /Line 3:.*Duplicate table/],
      ['a.b = 1\n[a]\nc = 2', /Line 2:.*Duplicate table/],
      ['a = { b = 1 }\na.c = 2', /Line 2:.*Cannot extend/],
      ['a = { b = 1 }\n[a.c]\nx = 1', /Line 2:.*inline table/],
      ['peers = []\n[[peers]]\nid = 1', /Line 2:.*array of tables/],
      ['__proto__ = 1', /Line 1:.*Forbidden key/],
      ['[constructor]\nx = 1', /Line 1:.*Forbidden key/],
      ['a = { prototype = 1 }', /Line 1:.*Forbidden key/],
      ['x = inf', /Line 1:.*Non-finite float/],
      ['x = -nan', /Line 1:.*Non-finite float/],
      ['x = 01', /Line 1:.*Invalid value/],
      ['x = 1__2', /Line 1:.*Invalid value/],
      ['x = unquoted', /Line 1:.*Invalid value/],
      ['[1, 2, 3]', /Line 1:/],
      ['{"a": 1}', /Line 1:/],
      ['42', /Line 1:.*Expected '=' /],
      ['a = 1 b = 2', /Line 1:.*Unexpected token/],
      ['a = "unterminated', /Line 1:.*Unterminated/],
      ['a = [1, 2', /Line 1:.*Unterminated array/],
      ['a = { x = 1, }', /Line 1:.*Trailing comma/],
    ];

    for (const [snippet, pattern] of invalidCases) {
      expect(() => parseToml(snippet), `expected failure for: ${snippet}`).toThrow(pattern);
    }
  });

  test('parses empty and comment-only documents as empty objects', () => {
    expect(parseToml('')).toEqual({});
    expect(parseToml('   \t\n\n  ')).toEqual({});
    expect(parseToml('# comment\n  # second\n')).toEqual({});
  });

  test('round-trips nested arrays of tables ([[a]] + [[a.b]])', () => {
    const input = {
      a: [
        {
          name: 'first',
          b: [
            { id: 1, tag: 'x' },
            { id: 2, tag: 'y' },
          ],
        },
        {
          name: 'second',
          b: [{ id: 3, tag: 'z' }],
        },
      ],
    };

    const toml = stringifyToml(input);
    expect(toml).toContain('[[a]]');
    expect(toml).toContain('[[a.b]]');
    expect(parseToml(toml)).toEqual(input);
  });

  test('round-trips keys with spaces, dots, and empty keys', () => {
    const input = {
      '': 1,
      'my key': 2,
      'a.b': {
        'c d': {
          enabled: true,
        },
      },
    };

    const toml = stringifyToml(input);
    expect(toml).toContain('"" = 1');
    expect(toml).toContain('"my key" = 2');
    expect(toml).toContain('["a.b"."c d"]');
    expect(parseToml(toml)).toEqual(input);

    expect(parseToml('"" = 1\n"my key" = 2\n["a.b"."c d"]\nenabled = true\n')).toEqual(input);
  });

  test('blocks prototype pollution across dotted keys, AoT headers, unicode escapes, and nested JSON', () => {
    const tomlPollutionCases = [
      'a.__proto__ = 1',
      '[[__proto__]]\nx = 1',
      '[[a.constructor]]\nx = 1',
      '"\\u005f\\u005fproto\\u005f\\u005f" = 1',
      '["\\u0063onstructor"]\nx = 1',
    ];

    for (const snippet of tomlPollutionCases) {
      expect(() => parseToml(snippet), `expected Forbidden key for: ${snippet}`).toThrow(
        /Forbidden key/,
      );
    }

    const nestedProto = JSON.parse('{"nested": {"__proto__": {"polluted": true}}}');
    expect(() => assertNoForbiddenKeys(nestedProto)).toThrow(/Forbidden key '__proto__'/);

    const arrayConstructor = JSON.parse('{"items": [{"constructor": {"x": 1}}]}');
    expect(() => assertNoForbiddenKeys(arrayConstructor)).toThrow(/Forbidden key 'constructor'/);

    const deepPrototype = JSON.parse('{"a": [{"b": {"prototype": true}}]}');
    expect(() => assertNoForbiddenKeys(deepPrototype)).toThrow(/Forbidden key 'prototype'/);

    expect(({} as any).polluted).toBeUndefined();
  });

  test('enforces MAX_DEPTH across dotted keys, table headers, arrays, inline tables, and combined nesting', () => {
    const deepDotted = `${'a.'.repeat(70)}b = 1`;
    expect(() => parseToml(deepDotted)).toThrow(/Maximum TOML nesting depth exceeded/);

    const deepHeader = `[${'a.'.repeat(70)}b]\nx = 1`;
    expect(() => parseToml(deepHeader)).toThrow(/Maximum TOML nesting depth exceeded/);

    const deepAotHeader = `[[${'a.'.repeat(70)}b]]\nx = 1`;
    expect(() => parseToml(deepAotHeader)).toThrow(/Maximum TOML nesting depth exceeded/);

    const deepArray = `a = ${'['.repeat(66)}${']'.repeat(66)}`;
    expect(() => parseToml(deepArray)).toThrow(/Maximum TOML nesting depth exceeded/);

    const deepInline = `a = ${'{ x = '.repeat(66)}1${' }'.repeat(66)}`;
    expect(() => parseToml(deepInline)).toThrow(/Maximum TOML nesting depth exceeded/);

    // Combined nesting: header (35) + dotted (20) + inline table + arrays (12) > 64
    const combined = `[${'h.'.repeat(34)}h]\n${'d.'.repeat(19)}d = { v = ${'['.repeat(12)}1${']'.repeat(12)} }`;
    expect(() => parseToml(combined)).toThrow(/Maximum TOML nesting depth exceeded/);
  });

  test('handles CRLF line endings, rejects bare CR, and round-trips unsafe integers cleanly', () => {
    const crlfDoc = 'name = "win"\r\n[section]\r\nval = 42\r\n';
    expect(parseToml(crlfDoc)).toEqual({ name: 'win', section: { val: 42 } });

    expect(() => parseToml('name = "bad\rvalue"')).toThrow(/Line 1:/);
    expect(() => parseToml('# bad\rcomment\na = 1')).toThrow(/Line 1:/);
    expect(() => parseToml('a = 1\rb = 2')).toThrow(/Line 1:/);
    expect(() => parseToml('a = "ok"\r')).toThrow(/Line 1:/);

    const bigNums = {
      negZero: -0,
      maxSafe: Number.MAX_SAFE_INTEGER,
      overSafe: 9007199254740992,
      negOverSafe: -9007199254740992,
      largeInt: 1e20,
      expInt: 1e25,
    };
    const serialized = stringifyToml(bigNums);
    expect(serialized).toContain('negZero = 0');
    expect(serialized).toContain('overSafe = 9007199254740992.0');
    expect(serialized).toContain('negOverSafe = -9007199254740992.0');
    expect(parseToml(serialized)).toEqual({
      negZero: 0,
      maxSafe: Number.MAX_SAFE_INTEGER,
      overSafe: 9007199254740992,
      negOverSafe: -9007199254740992,
      largeInt: 1e20,
      expInt: 1e25,
    });
  });
});
