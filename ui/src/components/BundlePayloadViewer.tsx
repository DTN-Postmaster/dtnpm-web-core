import { h } from 'preact';
import { useState, useEffect, useMemo, useRef } from 'preact/hooks';
import { renderMarkdown } from '../utils/markdown';
import { sanitizeAudioMimeType } from '../utils/audio';
import { formatBytes, sanitizeVideoMimeType } from '../utils/format';
import { Icon } from './Icon';

export interface BundlePayloadViewerProps {
  mimeType: string;
  payloadUrl: string;
  payloadSize: number;
  payloadPreview?: string | null;
  hexDump?: string | null;
  isBinary?: boolean;
  fileMissing?: boolean;
  hexDumpTruncated?: boolean;
  bundleId?: string;
  showModeSwitcher?: boolean;
}

function inferBinary(mimeType: string, isBinary?: boolean, payloadPreview?: string | null): boolean {
  if (typeof isBinary === 'boolean') return isBinary;
  const normalized = (mimeType || '').trim().toLowerCase();
  if (
    normalized.startsWith('image/') ||
    normalized.startsWith('video/') ||
    normalized.startsWith('audio/')
  ) {
    return normalized !== 'image/svg+xml';
  }
  if (
    normalized.startsWith('text/') ||
    normalized.includes('json') ||
    normalized.includes('senml') ||
    normalized.includes('xml')
  ) {
    return false;
  }
  return payloadPreview == null;
}

export function BundlePayloadViewer({
  mimeType,
  payloadUrl,
  payloadSize,
  payloadPreview = null,
  hexDump = null,
  isBinary,
  fileMissing = false,
  hexDumpTruncated = false,
  bundleId,
  showModeSwitcher = true,
}: BundlePayloadViewerProps) {
  const [viewMode, setViewMode] = useState<'preview' | 'hex' | 'raw'>('preview');
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setViewMode('preview');
    setCopiedLabel(null);
  }, [bundleId, payloadUrl]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const normalizedMime = (mimeType || 'application/octet-stream').trim().toLowerCase();
  const binary = inferBinary(normalizedMime, isBinary, payloadPreview);
  const isImage = normalizedMime.startsWith('image/');
  const isVideo = normalizedMime.startsWith('video/');
  const videoMimeType = isVideo ? sanitizeVideoMimeType(mimeType) : null;
  const isAudio = normalizedMime.startsWith('audio/');
  const audioMimeType = isAudio ? sanitizeAudioMimeType(mimeType) : null;
  const isJson = normalizedMime.includes('senml') || normalizedMime.includes('json');
  const isMarkdown = normalizedMime === 'text/markdown';
  const hasRawText = !binary && payloadPreview != null;

  const formattedJson = useMemo(() => {
    if (!isJson || payloadPreview == null) return null;
    try {
      return JSON.stringify(JSON.parse(payloadPreview || '{}'), null, 2);
    } catch {
      return payloadPreview;
    }
  }, [isJson, payloadPreview]);

  const copyText = async (text: string, label: string) => {
    if (!navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      setCopiedLabel(label);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedLabel(null);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      // Clipboard unavailable on insecure HTTP origins
    }
  };

  return (
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Icon name="file-text" size={14} />
          <span>Payload Content</span>
        </div>

        {showModeSwitcher && !fileMissing && (
          <div
            class="flex items-center space-x-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-700"
            role="group"
            aria-label="Payload view mode"
          >
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              aria-pressed={viewMode === 'preview'}
              class={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                viewMode === 'preview'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Preview
            </button>
            <button
              type="button"
              onClick={() => setViewMode('hex')}
              aria-pressed={viewMode === 'hex'}
              class={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                viewMode === 'hex'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Hex Dump
            </button>
            {hasRawText && (
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                aria-pressed={viewMode === 'raw'}
                class={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                  viewMode === 'raw'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Raw Text
              </button>
            )}
          </div>
        )}
      </div>

      {fileMissing ? (
        <div class="py-10 text-center text-slate-400 bg-slate-50 dark:bg-slate-900/70 rounded-xl border border-slate-200 dark:border-slate-700 p-4">
          <span class="flex justify-center mb-2">
            <Icon name="alert-triangle" size={32} className="text-amber-500" />
          </span>
          <p class="font-medium text-slate-700 dark:text-slate-200 text-sm">
            Payload file is missing from station storage
          </p>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Preview and download are unavailable for this bundle.
          </p>
        </div>
      ) : viewMode === 'preview' && !isImage && !isVideo && !isAudio && !(isJson && payloadPreview != null) && !(!binary && payloadPreview != null) && hexDump ? (
        <div class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Binary payload (<span class="font-mono">{mimeType}</span> · {formatBytes(payloadSize)})
              {hexDumpTruncated ? ' · showing first 4 KB' : ''}
            </span>
            <button
              type="button"
              onClick={() => copyText(hexDump || '', 'hex-preview')}
              class="hover:text-emerald-500"
            >
              <span class="inline-flex items-center gap-1">
                <Icon name={copiedLabel === 'hex-preview' ? 'check' : 'copy'} size={13} />
                {copiedLabel === 'hex-preview' ? 'Copied' : 'Copy Hex'}
              </span>
            </button>
          </div>
          <div class="bg-slate-950 rounded-xl p-4 overflow-hidden">
            <div class="text-[11px] text-slate-400 font-mono mb-2">
              Offset (h) -- 00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F -- ASCII
            </div>
            <pre
              data-testid="binary-hex-dump"
              class="font-mono text-xs text-emerald-400 bg-slate-950 overflow-x-auto max-h-96 select-text"
            >
              {hexDump}
            </pre>
          </div>
          {hexDumpTruncated && (
            <p class="text-xs text-slate-500 dark:text-slate-400">
              Hex dump truncated to the first 4 KB. Download the payload to inspect the complete file.
            </p>
          )}
        </div>
      ) : viewMode === 'preview' ? (
        <div class="bg-slate-50 dark:bg-slate-900/70 rounded-xl p-4 overflow-hidden">
          {isImage ? (
            <div class="flex flex-col items-center justify-center p-4">
              <img
                src={payloadUrl}
                alt="Bundle Image Payload"
                class="max-h-96 max-w-full rounded-lg shadow-md border border-slate-200 dark:border-slate-700 object-contain bg-white dark:bg-slate-950 p-2"
              />
              <div class="text-xs text-slate-500 dark:text-slate-400 mt-2 font-mono">
                {mimeType} · {formatBytes(payloadSize)}
              </div>
            </div>
          ) : isVideo ? (
            <div class="flex flex-col items-center justify-center p-4 space-y-3">
              <video
                key={`${bundleId || payloadUrl}:${videoMimeType ?? ''}`}
                controls
                playsinline
                preload="metadata"
                class="max-h-96 max-w-full rounded-lg shadow-md border border-slate-200 dark:border-slate-700 bg-black"
              >
                {videoMimeType && <source src={payloadUrl} type={videoMimeType} />}
                <source src={payloadUrl} />
                Your browser does not support the video element.
              </video>
              <div class="text-xs text-slate-500 dark:text-slate-400 font-mono">
                {mimeType} · {formatBytes(payloadSize)}
              </div>
            </div>
          ) : isAudio ? (
            <div class="flex flex-col items-center justify-center p-6 space-y-4">
              <div class="flex justify-center">
                <Icon name="mic" size={36} className="text-slate-400" />
              </div>
              <audio
                key={`${bundleId || payloadUrl}:${audioMimeType ?? ''}`}
                controls
                preload="metadata"
                class="w-full max-w-md"
              >
                {audioMimeType && <source src={payloadUrl} type={audioMimeType} />}
                <source src={payloadUrl} />
                Your browser does not support the audio element.
              </audio>
              <div class="text-xs text-slate-500 dark:text-slate-400 font-mono">
                {mimeType} · {formatBytes(payloadSize)}
              </div>
            </div>
          ) : isJson && payloadPreview != null ? (
            <div class="space-y-2">
              <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Structured JSON / SenML Sensor Record</span>
                <button
                  type="button"
                  onClick={() => copyText(payloadPreview || '', 'json')}
                  class="hover:text-emerald-500"
                >
                  <span class="inline-flex items-center gap-1">
                    <Icon name={copiedLabel === 'json' ? 'check' : 'copy'} size={13} />
                    {copiedLabel === 'json' ? 'Copied' : 'Copy JSON'}
                  </span>
                </button>
              </div>
              <pre class="font-mono text-xs text-slate-900 dark:text-slate-200 bg-slate-100 dark:bg-slate-950 p-4 rounded-lg overflow-x-auto max-h-96">
                {formattedJson}
              </pre>
            </div>
          ) : !binary && payloadPreview != null ? (
            <div class="space-y-2">
              <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>{isMarkdown ? 'Markdown Document' : 'Plain Text'}</span>
                <button
                  type="button"
                  onClick={() => copyText(payloadPreview || '', 'text')}
                  class="hover:text-emerald-500"
                >
                  <span class="inline-flex items-center gap-1">
                    <Icon name={copiedLabel === 'text' ? 'check' : 'copy'} size={13} />
                    {copiedLabel === 'text' ? 'Copied' : 'Copy Text'}
                  </span>
                </button>
              </div>
              {isMarkdown ? (
                <div
                  class="prose prose-sm dark:prose-invert max-w-none p-4 bg-slate-100 dark:bg-slate-950 rounded-lg overflow-y-auto max-h-96"
                  dangerouslySetInnerHTML={{
                    __html: renderMarkdown(payloadPreview || '', { allowImages: true }),
                  }}
                />
              ) : (
                <pre class="font-sans text-sm text-slate-900 dark:text-slate-200 whitespace-pre-wrap break-words bg-slate-100 dark:bg-slate-950 p-4 rounded-lg overflow-y-auto max-h-96">
                  {payloadPreview}
                </pre>
              )}
            </div>
          ) : (
            <div class="py-10 text-center text-slate-400">
              <span class="flex justify-center mb-2">
                <Icon name="package" size={36} className="text-slate-300 dark:text-slate-600" />
              </span>
              <p class="font-medium text-slate-600 dark:text-slate-300 text-sm">
                Binary payload ({formatBytes(payloadSize)})
              </p>
              <p class="text-xs text-slate-400 mt-1">
                No inline preview available. Use the Download button to inspect this payload.
              </p>
            </div>
          )}
        </div>
      ) : viewMode === 'hex' ? (
        <div class="space-y-2">
          <div class="bg-slate-950 rounded-xl p-4 border border-slate-800 overflow-hidden">
            <div class="flex items-center justify-between text-xs text-slate-400 font-mono mb-2 gap-2">
              <span>Offset (h) -- 00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F -- ASCII</span>
              {hexDump && (
                <button
                  type="button"
                  onClick={() => copyText(hexDump, 'hex')}
                  class="hover:text-emerald-400 shrink-0"
                >
                  <span class="inline-flex items-center gap-1">
                    <Icon name={copiedLabel === 'hex' ? 'check' : 'copy'} size={13} />
                    {copiedLabel === 'hex' ? 'Copied' : 'Copy Hex'}
                  </span>
                </button>
              )}
            </div>
            <pre
              data-testid="binary-hex-dump"
              class="font-mono text-xs text-emerald-400 bg-slate-950 overflow-x-auto max-h-96 select-text"
            >
              {hexDump || 'No payload hex dump available'}
            </pre>
          </div>
          {hexDumpTruncated && (
            <p class="text-xs text-slate-500 dark:text-slate-400">
              Hex dump truncated to the first 4 KB. Download the payload to inspect the complete file.
            </p>
          )}
        </div>
      ) : (
        <div class="bg-slate-100 dark:bg-slate-950 rounded-xl p-4 border border-slate-200 dark:border-slate-800 space-y-2">
          <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Raw UTF-8 Text</span>
            <button
              type="button"
              onClick={() => copyText(payloadPreview || '', 'raw')}
              class="hover:text-emerald-500"
            >
              <span class="inline-flex items-center gap-1">
                <Icon name={copiedLabel === 'raw' ? 'check' : 'copy'} size={13} />
                {copiedLabel === 'raw' ? 'Copied' : 'Copy Raw'}
              </span>
            </button>
          </div>
          <textarea
            readOnly
            value={payloadPreview || ''}
            rows={12}
            class="w-full font-mono text-xs bg-transparent text-slate-900 dark:text-slate-200 border-none resize-none focus:outline-none"
          />
        </div>
      )}
    </div>
  );
}
