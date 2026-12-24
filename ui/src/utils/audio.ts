export interface VoiceCapabilities {
  ffmpeg_available: boolean;
  opus_transcode: boolean;
  codec2: boolean;
  codec2_modes: string[];
  opus_bitrates_kbps: number[];
}

export const EMPTY_VOICE_CAPABILITIES: VoiceCapabilities = {
  ffmpeg_available: false,
  opus_transcode: false,
  codec2: false,
  codec2_modes: [],
  opus_bitrates_kbps: [],
};

const AUDIO_ESSENCE_RE = /^audio\/[a-z0-9][a-z0-9._+-]{0,126}$/;
const CODEC_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_CODEC_TOKENS = 4;
const MAX_MIME_LENGTH = 512;

function splitMimeParameters(input: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      current += ch;
      escaped = false;
    } else if (ch === '\\' && inQuotes) {
      current += ch;
      escaped = true;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === ';' && !inQuotes) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/**
 * Validates and sanitizes an `audio/*` MIME type for use in HTML `<source type="...">`.
 *
 * - Normalizes the MIME essence (`audio/<subtype>`) to lowercase and validates safe RFC 6838 chars.
 * - Preserves a single validated `codecs` parameter (e.g. `audio/ogg; codecs=opus`,
 *   `audio/webm; codecs=opus`, `audio/mp4; codecs=mp4a.40.2`) and strips unexpected parameters.
 * - Returns `null` for empty, overlong, malformed, or non-`audio/*` MIME types so callers omit
 *   `type` and rely on browser sniffing / HTTP `Content-Type`.
 */
export function sanitizeAudioMimeType(mimeType: string | null | undefined): string | null {
  if (!mimeType || mimeType.length > MAX_MIME_LENGTH) return null;

  const parts = splitMimeParameters(mimeType);
  const essence = parts[0].trim().toLowerCase();
  if (essence === 'audio/codec2' || essence === 'audio/x-codec2') {
    // Browsers cannot decode raw .c2 natively; omit <source type> so <audio> fetches the WAV stream.
    return null;
  }
  if (!AUDIO_ESSENCE_RE.test(essence)) {
    return null;
  }

  for (let i = 1; i < parts.length; i++) {
    const segment = parts[i].trim();
    if (!segment) continue;

    const eqIdx = segment.indexOf('=');
    if (eqIdx <= 0) continue;

    const paramName = segment.slice(0, eqIdx).trim().toLowerCase();
    if (paramName !== 'codecs') continue;

    let rawValue = segment.slice(eqIdx + 1).trim();
    if (rawValue.length >= 2 && rawValue.startsWith('"') && rawValue.endsWith('"')) {
      rawValue = rawValue.slice(1, -1).trim();
    }

    const tokens = rawValue.split(',').map((token) => token.trim());
    if (
      tokens.length > 0 &&
      tokens.length <= MAX_CODEC_TOKENS &&
      tokens.every((token) => CODEC_TOKEN_RE.test(token))
    ) {
      const formattedCodecs = tokens.length === 1 ? tokens[0] : `"${tokens.join(', ')}"`;
      return `${essence}; codecs=${formattedCodecs}`;
    }
    break;
  }

  return essence;
}

/**
 * Synthesizes a discrete notification chime using the standard Web Audio API.
 * Requires zero external audio files.
 */
export function playChime() {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;

    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    // Melodic ascending chime (D5 -> A5)
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.setValueAtTime(880.0, ctx.currentTime + 0.08);

    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch (_err) {
    // Gracefully ignore audio permission or autoplay restriction errors
  }
}
