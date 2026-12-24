/**
 * Zero-dependency TOML v1.0 serializer and parser for custom plugin CLA configurations.
 *
 * Supports comments, bare/quoted/dotted keys, [table] and [[array_of_tables]] headers,
 * basic/literal/multi-line strings, booleans, decimal/hex/oct/bin integers with underscores,
 * finite floats, single/multi-line arrays, and inline tables.
 * Rejects duplicate keys, prototype-pollution keys, non-finite floats, and malformed syntax
 * with line-numbered Error messages.
 */

const BARE_KEY_RE = /^[A-Za-z0-9_-]+$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_DEPTH = 64;

const HEX_INT_RE = /^0x[0-9a-fA-F](?:_?[0-9a-fA-F])*$/;
const OCT_INT_RE = /^0o[0-7](?:_?[0-7])*$/;
const BIN_INT_RE = /^0b[01](?:_?[01])*$/;
const RADIX_INT_PATTERNS: ReadonlyArray<readonly [RegExp, number]> = [
  [HEX_INT_RE, 16],
  [OCT_INT_RE, 8],
  [BIN_INT_RE, 2],
];
const DEC_INT_RE = /^[+-]?(?:0|[1-9](?:_?[0-9])*)$/;
const FLOAT_RE =
  /^[+-]?(?:0|[1-9](?:_?[0-9])*)(?:\.[0-9](?:_?[0-9])*(?:[eE][+-]?[0-9](?:_?[0-9])*)?|[eE][+-]?[0-9](?:_?[0-9])*)$/;
const NON_FINITE_FLOAT_RE = /^[+-]?(?:inf|nan)$/i;

interface TableMeta {
  explicit: boolean;
  inline: boolean;
  dottedDefined: boolean;
  headerDefined: boolean;
  depth: number;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function assertNoForbiddenKeys(value: unknown, depth = 0): void {
  if (depth > MAX_DEPTH) {
    throw new Error('Maximum configuration nesting depth exceeded');
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoForbiddenKeys(item, depth + 1);
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new Error(`Forbidden key '${key}'`);
      }
      assertNoForbiddenKeys(value[key], depth + 1);
    }
  }
}

function formatBasicString(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    const code = value.charCodeAt(i);
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\r') out += '\\r';
    else if (code < 0x20 || code === 0x7f) {
      out += '\\u' + code.toString(16).padStart(4, '0');
    } else {
      out += ch;
    }
  }
  out += '"';
  return out;
}

function formatKey(key: string): string {
  return BARE_KEY_RE.test(key) ? key : formatBasicString(key);
}

function formatPath(path: string[]): string {
  return path.map(formatKey).join('.');
}

function formatInlineValue(value: unknown, depth: number): string | null {
  if (depth > MAX_DEPTH) {
    throw new Error('Maximum TOML nesting depth exceeded');
  }
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }
    if (Object.is(value, -0)) return '0';
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
      const s = String(value);
      return /[eE.]/.test(s) ? s : `${s}.0`;
    }
    return String(value);
  }
  if (typeof value === 'string') {
    return formatBasicString(value);
  }
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (const item of value) {
      const formatted = formatInlineValue(item, depth + 1);
      if (formatted !== null) {
        items.push(formatted);
      }
    }
    return `[${items.join(', ')}]`;
  }
  if (isPlainObject(value)) {
    const entries: string[] = [];
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      const formatted = formatInlineValue(value[key], depth + 1);
      if (formatted !== null) {
        entries.push(`${formatKey(key)} = ${formatted}`);
      }
    }
    return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;
  }
  return null;
}

function isArrayOfTables(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.length > 0 && value.every(isPlainObject);
}

function emitTable(
  obj: Record<string, unknown>,
  path: string[],
  blocks: string[],
  depth: number,
  kind: 'root' | 'table' | 'aot',
): void {
  if (depth > MAX_DEPTH) {
    throw new Error('Maximum TOML nesting depth exceeded');
  }

  const scalarLines: string[] = [];
  const subTables: Array<[string, Record<string, unknown>]> = [];
  const arrayTables: Array<[string, Record<string, unknown>[]]> = [];

  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const val = obj[key];
    if (val === undefined || val === null) continue;
    if (typeof val === 'number' && !Number.isFinite(val)) continue;

    if (isPlainObject(val)) {
      subTables.push([key, val]);
    } else if (isArrayOfTables(val)) {
      arrayTables.push([key, val]);
    } else {
      const formatted = formatInlineValue(val, depth + 1);
      if (formatted !== null) {
        scalarLines.push(`${formatKey(key)} = ${formatted}`);
      }
    }
  }

  if (kind === 'root') {
    if (scalarLines.length > 0) {
      blocks.push(scalarLines.join('\n'));
    }
  } else if (kind === 'aot') {
    const header = `[[${formatPath(path)}]]`;
    blocks.push(scalarLines.length > 0 ? `${header}\n${scalarLines.join('\n')}` : header);
  } else if (scalarLines.length > 0 || (subTables.length === 0 && arrayTables.length === 0)) {
    const header = `[${formatPath(path)}]`;
    blocks.push(scalarLines.length > 0 ? `${header}\n${scalarLines.join('\n')}` : header);
  }

  for (const [key, subObj] of subTables) {
    emitTable(subObj, [...path, key], blocks, depth + 1, 'table');
  }

  for (const [key, items] of arrayTables) {
    const nextPath = [...path, key];
    for (const item of items) {
      emitTable(item, nextPath, blocks, depth + 1, 'aot');
    }
  }
}

/**
 * Serialize a plain JavaScript object into clean TOML text.
 */
export function stringifyToml(obj: Record<string, unknown>): string {
  if (!isPlainObject(obj)) {
    throw new Error('TOML root must be a plain object');
  }
  const blocks: string[] = [];
  emitTable(obj, [], blocks, 0, 'root');
  return blocks.join('\n\n');
}

function isBareKeyChar(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    (code >= 0x30 && code <= 0x39) || // 0-9
    code === 0x5f || // _
    code === 0x2d // -
  );
}

function isPrimitiveDelimiter(ch: string): boolean {
  return (
    ch === '' ||
    ch === ' ' ||
    ch === '\t' ||
    ch === '\n' ||
    ch === ',' ||
    ch === ']' ||
    ch === '}' ||
    ch === '#'
  );
}

function isDisallowedControlChar(code: number, allowNewline: boolean): boolean {
  if (code === 0x09) return false; // tab
  if (allowNewline && code === 0x0a) return false; // newline
  return code < 0x20 || code === 0x7f;
}

class TomlParser {
  private readonly input: string;
  private pos = 0;
  private line = 1;
  private readonly root: Record<string, unknown>;
  private currentTable: Record<string, unknown>;
  private readonly meta = new WeakMap<Record<string, unknown>, TableMeta>();
  private readonly aotArrays = new WeakSet<unknown[]>();

  constructor(rawInput: string) {
    this.input = rawInput.replace(/\r\n/g, '\n');
    this.root = this.createTable({
      explicit: true,
      inline: false,
      dottedDefined: false,
      headerDefined: true,
      depth: 0,
    });
    this.currentTable = this.root;
  }

  private createTable(info: TableMeta): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    this.meta.set(obj, { ...info });
    return obj;
  }

  private tableDepth(table: Record<string, unknown>): number {
    return this.meta.get(table)?.depth ?? 0;
  }

  private sealInlineTree(table: Record<string, unknown>): void {
    const info = this.meta.get(table);
    if (info) {
      info.inline = true;
    }
    for (const key of Object.keys(table)) {
      const val = table[key];
      if (isPlainObject(val)) {
        this.sealInlineTree(val);
      }
    }
  }

  private eof(): boolean {
    return this.pos >= this.input.length;
  }

  private peek(offset = 0): string {
    return this.input[this.pos + offset] ?? '';
  }

  private advance(count = 1): void {
    for (let i = 0; i < count && this.pos < this.input.length; i++) {
      if (this.input[this.pos] === '\n') {
        this.line++;
      }
      this.pos++;
    }
  }

  private error(message: string, line = this.line): never {
    throw new Error(`Line ${line}: ${message}`);
  }

  private skipHorizontalWs(): void {
    while (!this.eof()) {
      const ch = this.peek();
      if (ch === ' ' || ch === '\t') {
        this.advance(1);
      } else {
        break;
      }
    }
  }

  private skipComment(): void {
    if (this.peek() !== '#') return;
    while (!this.eof() && this.peek() !== '\n') {
      const code = this.input.charCodeAt(this.pos);
      if (isDisallowedControlChar(code, false)) {
        this.error('Disallowed control character in comment');
      }
      this.advance(1);
    }
  }

  private skipWsAndComments(): void {
    while (!this.eof()) {
      const ch = this.peek();
      if (ch === ' ' || ch === '\t' || ch === '\n') {
        this.advance(1);
      } else if (ch === '#') {
        this.skipComment();
      } else {
        break;
      }
    }
  }

  private expectEndOfLine(): void {
    this.skipHorizontalWs();
    this.skipComment();
    if (this.eof()) return;
    if (this.peek() === '\n') {
      this.advance(1);
      return;
    }
    this.error(`Unexpected token '${this.peek()}' (expected newline or comment)`);
  }

  public parse(): Record<string, unknown> {
    while (true) {
      this.skipWsAndComments();
      if (this.eof()) {
        break;
      }

      const startLine = this.line;
      const ch = this.peek();

      if (this.input.startsWith('[[', this.pos)) {
        this.advance(2);
        this.skipHorizontalWs();
        const path = this.parseDottedKey();
        this.skipHorizontalWs();
        if (!this.input.startsWith(']]', this.pos)) {
          this.error("Expected ']]' to close array-of-tables header", startLine);
        }
        this.advance(2);
        this.expectEndOfLine();
        this.currentTable = this.resolveHeaderTable(path, true, startLine);
      } else if (ch === '[') {
        this.advance(1);
        this.skipHorizontalWs();
        const path = this.parseDottedKey();
        this.skipHorizontalWs();
        if (this.peek() !== ']') {
          this.error("Expected ']' to close table header", startLine);
        }
        this.advance(1);
        this.expectEndOfLine();
        this.currentTable = this.resolveHeaderTable(path, false, startLine);
      } else {
        const keys = this.parseDottedKey();
        this.skipHorizontalWs();
        if (this.peek() !== '=') {
          this.error(`Expected '=' after key '${keys.join('.')}'`, startLine);
        }
        this.advance(1);
        this.skipHorizontalWs();
        const valueDepth = this.tableDepth(this.currentTable) + keys.length - 1;
        const value = this.parseValue(valueDepth);
        this.assignDottedKey(this.currentTable, keys, value, startLine);
        this.expectEndOfLine();
      }
    }

    return this.root;
  }

  private parseKeySegment(): string {
    const startLine = this.line;
    const ch = this.peek();
    let key: string;

    if (ch === '"') {
      if (this.input.startsWith('"""', this.pos)) {
        this.error('Multi-line strings cannot be used as keys', startLine);
      }
      key = this.parseBasicString();
    } else if (ch === "'") {
      if (this.input.startsWith("'''", this.pos)) {
        this.error('Multi-line strings cannot be used as keys', startLine);
      }
      key = this.parseLiteralString();
    } else {
      const start = this.pos;
      while (!this.eof() && isBareKeyChar(this.peek())) {
        this.advance(1);
      }
      key = this.input.slice(start, this.pos);
      if (key.length === 0) {
        this.error(`Expected key (found '${ch || 'EOF'}')`, startLine);
      }
    }

    if (FORBIDDEN_KEYS.has(key)) {
      this.error(`Forbidden key '${key}'`, startLine);
    }
    return key;
  }

  private parseDottedKey(): string[] {
    const keys = [this.parseKeySegment()];
    while (true) {
      this.skipHorizontalWs();
      if (this.peek() === '.') {
        this.advance(1);
        this.skipHorizontalWs();
        keys.push(this.parseKeySegment());
      } else {
        break;
      }
    }
    return keys;
  }

  private resolveHeaderTable(
    path: string[],
    isAot: boolean,
    line: number,
  ): Record<string, unknown> {
    let node = this.root;

    for (let i = 0; i < path.length - 1; i++) {
      const seg = path[i];
      const nextDepth = this.tableDepth(node) + 1;
      if (nextDepth > MAX_DEPTH) {
        this.error('Maximum TOML nesting depth exceeded', line);
      }
      if (!hasOwn(node, seg)) {
        const next = this.createTable({
          explicit: false,
          inline: false,
          dottedDefined: false,
          headerDefined: true,
          depth: nextDepth,
        });
        node[seg] = next;
        node = next;
      } else {
        const existing = node[seg];
        if (Array.isArray(existing) && this.aotArrays.has(existing) && existing.length > 0) {
          node = existing[existing.length - 1] as Record<string, unknown>;
        } else if (isPlainObject(existing)) {
          const info = this.meta.get(existing);
          if (info?.inline) {
            this.error(`Cannot extend inline table '${path.slice(0, i + 1).join('.')}'`, line);
          }
          node = existing;
        } else {
          this.error(
            `Cannot define table under non-table key '${path.slice(0, i + 1).join('.')}'`,
            line,
          );
        }
      }
    }

    const last = path[path.length - 1];
    const nextDepth = this.tableDepth(node) + 1;
    if (nextDepth > MAX_DEPTH) {
      this.error('Maximum TOML nesting depth exceeded', line);
    }

    if (isAot) {
      if (!hasOwn(node, last)) {
        const arr: Record<string, unknown>[] = [];
        this.aotArrays.add(arr);
        node[last] = arr;
        const entry = this.createTable({
          explicit: true,
          inline: false,
          dottedDefined: false,
          headerDefined: true,
          depth: nextDepth,
        });
        arr.push(entry);
        return entry;
      }
      const existing = node[last];
      if (!Array.isArray(existing) || !this.aotArrays.has(existing)) {
        this.error(
          `Cannot define array of tables '[[${path.join('.')}]]': key already exists`,
          line,
        );
      }
      const entry = this.createTable({
        explicit: true,
        inline: false,
        dottedDefined: false,
        headerDefined: true,
        depth: nextDepth,
      });
      existing.push(entry);
      return entry;
    }

    if (!hasOwn(node, last)) {
      const table = this.createTable({
        explicit: true,
        inline: false,
        dottedDefined: false,
        headerDefined: true,
        depth: nextDepth,
      });
      node[last] = table;
      return table;
    }

    const existing = node[last];
    if (!isPlainObject(existing)) {
      this.error(`Cannot define table '[${path.join('.')}]': key already exists`, line);
    }
    const info = this.meta.get(existing);
    if (!info || info.explicit || info.inline || info.dottedDefined) {
      this.error(`Duplicate table definition '[${path.join('.')}]'`, line);
    }
    info.explicit = true;
    info.headerDefined = true;
    return existing;
  }

  private assignDottedKey(
    targetTable: Record<string, unknown>,
    keys: string[],
    value: unknown,
    line: number,
  ): void {
    let node = targetTable;

    for (let i = 0; i < keys.length - 1; i++) {
      const seg = keys[i];
      const nextDepth = this.tableDepth(node) + 1;
      if (nextDepth > MAX_DEPTH) {
        this.error('Maximum TOML nesting depth exceeded', line);
      }
      if (!hasOwn(node, seg)) {
        const next = this.createTable({
          explicit: false,
          inline: false,
          dottedDefined: true,
          headerDefined: false,
          depth: nextDepth,
        });
        node[seg] = next;
        node = next;
      } else {
        const existing = node[seg];
        if (!isPlainObject(existing)) {
          this.error(`Conflicting key '${keys.slice(0, i + 1).join('.')}'`, line);
        }
        const info = this.meta.get(existing);
        if (!info || info.inline || info.explicit || info.headerDefined) {
          this.error(
            `Cannot extend previously defined table '${keys.slice(0, i + 1).join('.')}' with dotted key`,
            line,
          );
        }
        node = existing;
      }
    }

    const last = keys[keys.length - 1];
    const valueDepth = this.tableDepth(node) + 1;
    if (valueDepth > MAX_DEPTH) {
      this.error('Maximum TOML nesting depth exceeded', line);
    }
    if (hasOwn(node, last)) {
      this.error(`Duplicate key '${keys.join('.')}'`, line);
    }
    node[last] = value;
  }

  private parseValue(depth: number): unknown {
    if (depth > MAX_DEPTH) {
      this.error('Maximum TOML nesting depth exceeded');
    }
    const ch = this.peek();
    if (this.input.startsWith('"""', this.pos)) {
      return this.parseMultilineBasicString();
    }
    if (ch === '"') {
      return this.parseBasicString();
    }
    if (this.input.startsWith("'''", this.pos)) {
      return this.parseMultilineLiteralString();
    }
    if (ch === "'") {
      return this.parseLiteralString();
    }
    if (ch === '[') {
      return this.parseArray(depth + 1);
    }
    if (ch === '{') {
      return this.parseInlineTable(depth + 1);
    }
    return this.parsePrimitive();
  }

  private parseEscapeSequence(escapeLine: number): string {
    if (this.eof()) {
      this.error('Unterminated escape sequence', escapeLine);
    }
    const esc = this.peek();
    this.advance(1);
    switch (esc) {
      case 'b':
        return '\b';
      case 't':
        return '\t';
      case 'n':
        return '\n';
      case 'f':
        return '\f';
      case 'r':
        return '\r';
      case '"':
        return '"';
      case '\\':
        return '\\';
      case 'u':
        return this.parseUnicodeEscape(4, escapeLine);
      case 'U':
        return this.parseUnicodeEscape(8, escapeLine);
      default:
        this.error(`Invalid escape sequence '\\${esc}'`, escapeLine);
    }
  }

  private parseUnicodeEscape(len: number, line: number): string {
    const hex = this.input.slice(this.pos, this.pos + len);
    if (hex.length !== len || !/^[0-9a-fA-F]+$/.test(hex)) {
      this.error(`Invalid Unicode escape sequence '\\${len === 4 ? 'u' : 'U'}${hex}'`, line);
    }
    this.advance(len);
    const codePoint = parseInt(hex, 16);
    if (codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
      this.error(`Invalid Unicode scalar value U+${hex.toUpperCase()}`, line);
    }
    return String.fromCodePoint(codePoint);
  }

  private parseBasicString(): string {
    const startLine = this.line;
    this.advance(1); // opening "
    let out = '';

    while (!this.eof()) {
      const ch = this.peek();
      if (ch === '"') {
        this.advance(1);
        return out;
      }
      if (ch === '\n') {
        this.error('Unterminated basic string', startLine);
      }
      if (ch === '\\') {
        const escLine = this.line;
        this.advance(1);
        out += this.parseEscapeSequence(escLine);
        continue;
      }
      const code = this.input.charCodeAt(this.pos);
      if (isDisallowedControlChar(code, false)) {
        this.error('Unescaped control character in basic string');
      }
      out += ch;
      this.advance(1);
    }

    this.error('Unterminated basic string', startLine);
  }

  private parseMultilineBasicString(): string {
    const startLine = this.line;
    this.advance(3); // opening """
    if (this.peek() === '\n') {
      this.advance(1);
    }
    let out = '';

    while (!this.eof()) {
      const ch = this.peek();
      if (ch === '\\') {
        const escLine = this.line;
        this.advance(1);
        // Check for line-ending backslash (backslash + optional horizontal ws + newline)
        let look = 0;
        while (this.peek(look) === ' ' || this.peek(look) === '\t') {
          look++;
        }
        if (this.peek(look) === '\n') {
          this.advance(look + 1);
          while (this.peek() === ' ' || this.peek() === '\t' || this.peek() === '\n') {
            this.advance(1);
          }
          continue;
        }
        out += this.parseEscapeSequence(escLine);
        continue;
      }
      if (ch === '"') {
        let quotes = 0;
        while (this.peek(quotes) === '"') {
          quotes++;
        }
        if (quotes < 3) {
          out += '"'.repeat(quotes);
          this.advance(quotes);
          continue;
        }
        if (quotes <= 5) {
          out += '"'.repeat(quotes - 3);
          this.advance(quotes);
          return out;
        }
        this.error('Too many consecutive quotes in multi-line basic string');
      }
      const code = this.input.charCodeAt(this.pos);
      if (isDisallowedControlChar(code, true)) {
        this.error('Unescaped control character in multi-line basic string');
      }
      out += ch;
      this.advance(1);
    }

    this.error('Unterminated multi-line basic string', startLine);
  }

  private parseLiteralString(): string {
    const startLine = this.line;
    this.advance(1); // opening '
    let out = '';

    while (!this.eof()) {
      const ch = this.peek();
      if (ch === "'") {
        this.advance(1);
        return out;
      }
      if (ch === '\n') {
        this.error('Unterminated literal string', startLine);
      }
      const code = this.input.charCodeAt(this.pos);
      if (isDisallowedControlChar(code, false)) {
        this.error('Unescaped control character in literal string');
      }
      out += ch;
      this.advance(1);
    }

    this.error('Unterminated literal string', startLine);
  }

  private parseMultilineLiteralString(): string {
    const startLine = this.line;
    this.advance(3); // opening '''
    if (this.peek() === '\n') {
      this.advance(1);
    }
    let out = '';

    while (!this.eof()) {
      const ch = this.peek();
      if (ch === "'") {
        let quotes = 0;
        while (this.peek(quotes) === "'") {
          quotes++;
        }
        if (quotes < 3) {
          out += "'".repeat(quotes);
          this.advance(quotes);
          continue;
        }
        if (quotes <= 5) {
          out += "'".repeat(quotes - 3);
          this.advance(quotes);
          return out;
        }
        this.error('Too many consecutive quotes in multi-line literal string');
      }
      const code = this.input.charCodeAt(this.pos);
      if (isDisallowedControlChar(code, true)) {
        this.error('Unescaped control character in multi-line literal string');
      }
      out += ch;
      this.advance(1);
    }

    this.error('Unterminated multi-line literal string', startLine);
  }

  private parseArray(depth: number): unknown[] {
    const startLine = this.line;
    if (depth > MAX_DEPTH) {
      this.error('Maximum TOML nesting depth exceeded', startLine);
    }
    this.advance(1); // opening [
    const arr: unknown[] = [];

    while (true) {
      this.skipWsAndComments();
      if (this.eof()) {
        this.error("Unterminated array (expected ']')", startLine);
      }
      if (this.peek() === ']') {
        this.advance(1);
        return arr;
      }
      arr.push(this.parseValue(depth));
      this.skipWsAndComments();
      if (this.eof()) {
        this.error("Unterminated array (expected ']')", startLine);
      }
      const next = this.peek();
      if (next === ',') {
        this.advance(1);
      } else if (next === ']') {
        this.advance(1);
        return arr;
      } else {
        this.error("Expected ',' or ']' in array");
      }
    }
  }

  private parseInlineTable(depth: number): Record<string, unknown> {
    const startLine = this.line;
    if (depth > MAX_DEPTH) {
      this.error('Maximum TOML nesting depth exceeded', startLine);
    }
    this.advance(1); // opening {
    const table = this.createTable({
      explicit: false,
      inline: false,
      dottedDefined: false,
      headerDefined: false,
      depth,
    });

    this.skipHorizontalWs();
    if (this.peek() === '}') {
      this.advance(1);
      this.sealInlineTree(table);
      return table;
    }

    while (true) {
      this.skipHorizontalWs();
      if (this.eof()) {
        this.error("Unterminated inline table (expected '}')", startLine);
      }
      if (this.peek() === '\n') {
        this.error('Newlines are not allowed inside inline tables');
      }
      if (this.peek() === '}') {
        this.error('Trailing comma is not allowed in inline tables');
      }
      const keyLine = this.line;
      const keys = this.parseDottedKey();
      this.skipHorizontalWs();
      if (this.peek() !== '=') {
        this.error(`Expected '=' after key '${keys.join('.')}' in inline table`, keyLine);
      }
      this.advance(1);
      this.skipHorizontalWs();
      const val = this.parseValue(this.tableDepth(table) + keys.length - 1);
      this.assignDottedKey(table, keys, val, keyLine);
      this.skipHorizontalWs();
      if (this.eof()) {
        this.error("Unterminated inline table (expected '}')", startLine);
      }
      const next = this.peek();
      if (next === ',') {
        this.advance(1);
      } else if (next === '}') {
        this.advance(1);
        this.sealInlineTree(table);
        return table;
      } else {
        this.error("Expected ',' or '}' in inline table");
      }
    }
  }

  private parsePrimitive(): boolean | number {
    const startLine = this.line;
    const start = this.pos;
    while (!this.eof() && !isPrimitiveDelimiter(this.peek())) {
      this.advance(1);
    }
    const raw = this.input.slice(start, this.pos);
    if (!raw) {
      this.error('Expected value', startLine);
    }

    if (raw === 'true') return true;
    if (raw === 'false') return false;

    if (NON_FINITE_FLOAT_RE.test(raw)) {
      this.error(`Non-finite float '${raw}' is not supported`, startLine);
    }

    for (const [pattern, radix] of RADIX_INT_PATTERNS) {
      if (pattern.test(raw)) {
        const n = parseInt(raw.slice(2).replace(/_/g, ''), radix);
        if (!Number.isSafeInteger(n)) {
          this.error(`Integer '${raw}' exceeds safe integer range`, startLine);
        }
        return n;
      }
    }
    if (DEC_INT_RE.test(raw)) {
      const n = Number(raw.replace(/_/g, ''));
      if (!Number.isSafeInteger(n)) {
        this.error(`Integer '${raw}' exceeds safe integer range`, startLine);
      }
      return Object.is(n, -0) ? 0 : n;
    }
    if (FLOAT_RE.test(raw)) {
      const n = Number(raw.replace(/_/g, ''));
      if (!Number.isFinite(n)) {
        this.error(`Float '${raw}' overflows finite range`, startLine);
      }
      return Object.is(n, -0) ? 0 : n;
    }

    this.error(`Invalid value '${raw}'`, startLine);
  }
}

/**
 * Parse TOML text into a plain JavaScript object.
 */
export function parseToml(input: string): Record<string, unknown> {
  if (typeof input !== 'string') {
    throw new Error('TOML input must be a string');
  }
  const parser = new TomlParser(input);
  return parser.parse();
}
