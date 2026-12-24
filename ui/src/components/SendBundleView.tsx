import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { Icon } from './Icon';
import { VoiceCapabilities } from '../utils/audio';

interface SendBundleViewProps {
  stationNodeId?: string;
  stationCallsign?: string;
  defaultDestination?: string;
  voiceCapabilities?: VoiceCapabilities;
}

interface SendResult {
  status: string;
  bundle_id: string;
  source: string;
  destination: string;
  payload_size: number;
  lifetime_secs: number;
}

const DEFAULT_OPUS_BITRATES = [6, 12, 24];
const DEFAULT_CODEC2_MODES = ['700C', '1200', '1300', '1600', '2400', '3200'];

export function computeDefaultFilesSource(nodeId?: string, callsign?: string): string {
  if (callsign && callsign.trim()) {
    return `dtn://${callsign.trim().toLowerCase()}/files`;
  }
  if (nodeId && nodeId.trim()) {
    const base = nodeId.trim().replace(/\/+$/, '');
    if (base.startsWith('ipn:')) {
      return base;
    }
    return `${base}/files`;
  }
  return '';
}

function formatRecordingTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export function SendBundleView({
  stationNodeId,
  stationCallsign,
  defaultDestination,
  voiceCapabilities,
}: SendBundleViewProps) {
  const defaultSource = computeDefaultFilesSource(stationNodeId, stationCallsign);
  const [source, setSource] = useState(defaultSource);
  const [destination, setDestination] = useState(defaultDestination || '');
  const [lifetime, setLifetime] = useState('259200');
  const [aprsPath, setAprsPath] = useState('');
  const [hopLimit, setHopLimit] = useState('');
  const [sprayQuota, setSprayQuota] = useState('');
  const [statusReports, setStatusReports] = useState(false);
  const [showRoutingOpts, setShowRoutingOpts] = useState(false);
  const [mode, setMode] = useState<'text' | 'file' | 'voice'>('text');
  const [textPayload, setTextPayload] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (
      selectedFile &&
      (selectedFile.type.startsWith('video/') ||
        selectedFile.type.startsWith('image/') ||
        selectedFile.name.match(/\.(mp4|webm|ogv|png|jpg|jpeg|gif|webp|svg)$/i))
    ) {
      const url = URL.createObjectURL(selectedFile);
      setFilePreviewUrl(url);
      return () => {
        URL.revokeObjectURL(url);
      };
    } else {
      setFilePreviewUrl(null);
    }
  }, [selectedFile]);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [recordingError, setRecordingError] = useState<string | null>(null);

  const supportsOpusTranscode = Boolean(voiceCapabilities?.opus_transcode);
  const supportsCodec2 = Boolean(voiceCapabilities?.codec2);
  const hasCodecSelector = supportsOpusTranscode || supportsCodec2;
  const opusBitrates = voiceCapabilities?.opus_bitrates_kbps?.length
    ? voiceCapabilities.opus_bitrates_kbps
    : DEFAULT_OPUS_BITRATES;
  const codec2Modes = voiceCapabilities?.codec2_modes?.length
    ? voiceCapabilities.codec2_modes
    : DEFAULT_CODEC2_MODES;

  const [voiceCodec, setVoiceCodec] = useState<'default' | 'opus' | 'codec2'>('default');
  const [opusBitrateKbps, setOpusBitrateKbps] = useState<number>(12);
  const [codec2Mode, setCodec2Mode] = useState<string>('1200');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [encodedPreviewSize, setEncodedPreviewSize] = useState<number | null>(null);

  useEffect(() => {
    if (voiceCodec === 'codec2' && !supportsCodec2) {
      setVoiceCodec('default');
    } else if (voiceCodec === 'opus' && !supportsOpusTranscode) {
      setVoiceCodec('default');
    }
  }, [supportsCodec2, supportsOpusTranscode, voiceCodec]);

  useEffect(() => {
    if (opusBitrates.length > 0 && !opusBitrates.includes(opusBitrateKbps)) {
      setOpusBitrateKbps(opusBitrates.includes(12) ? 12 : opusBitrates[0]);
    }
  }, [opusBitrates, opusBitrateKbps]);

  useEffect(() => {
    if (codec2Modes.length > 0 && !codec2Modes.includes(codec2Mode)) {
      setCodec2Mode(codec2Modes.includes('1200') ? '1200' : codec2Modes[0]);
    }
  }, [codec2Modes, codec2Mode]);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // Cleanup media stream/timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Generate post-encoding audio preview whenever recording or codec selection changes
  useEffect(() => {
    if (!recordedBlob) {
      setAudioUrl(null);
      setEncodedPreviewSize(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    if (!hasCodecSelector || voiceCodec === 'default') {
      const rawUrl = URL.createObjectURL(recordedBlob);
      setAudioUrl(rawUrl);
      setEncodedPreviewSize(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return () => {
        URL.revokeObjectURL(rawUrl);
      };
    }

    const controller = new AbortController();
    let activeObjectUrl: string | null = null;

    setPreviewLoading(true);
    setPreviewError(null);

    const ext = recordedBlob.type.includes('ogg') ? 'ogg' : 'webm';
    const formData = new FormData();
    formData.append('file', recordedBlob, `preview.${ext}`);
    formData.append('voice_codec', voiceCodec);
    formData.append('voice_mode', voiceCodec === 'codec2' ? codec2Mode : String(opusBitrateKbps));

    fetch('/api/v1/bundles/voice-preview', {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(text || `Preview failed (${res.status})`);
        }
        const sizeHeader = res.headers.get('X-Encoded-Size');
        const parsedSize = sizeHeader ? Number(sizeHeader) : NaN;
        const previewBlob = await res.blob();
        if (controller.signal.aborted) return;
        activeObjectUrl = URL.createObjectURL(previewBlob);
        setAudioUrl(activeObjectUrl);
        setEncodedPreviewSize(Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : null);
        setPreviewLoading(false);
      })
      .catch((err: any) => {
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        activeObjectUrl = URL.createObjectURL(recordedBlob);
        setAudioUrl(activeObjectUrl);
        setEncodedPreviewSize(null);
        setPreviewError('Encoded preview unavailable; playing raw capture');
        setPreviewLoading(false);
      });

    return () => {
      controller.abort();
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
      }
    };
  }, [recordedBlob, voiceCodec, opusBitrateKbps, codec2Mode, hasCodecSelector]);

  const startRecording = async () => {
    try {
      setRecordingError(null);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Microphone audio recording is not supported in this browser environment');
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      audioChunksRef.current = [];

      let mimeType = '';
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported) {
        if (MediaRecorder.isTypeSupported('audio/ogg; codecs=opus')) {
          mimeType = 'audio/ogg; codecs=opus';
        } else if (MediaRecorder.isTypeSupported('audio/ogg')) {
          mimeType = 'audio/ogg';
        } else if (MediaRecorder.isTypeSupported('audio/webm; codecs=opus')) {
          mimeType = 'audio/webm; codecs=opus';
        } else if (MediaRecorder.isTypeSupported('audio/webm')) {
          mimeType = 'audio/webm';
        }
      }

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        const effectiveMime = recorder.mimeType || mimeType || 'audio/ogg';
        const blob = new Blob(audioChunksRef.current, { type: effectiveMime });
        setRecordedBlob(blob);
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
        }
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordingDuration(0);

      const timer = window.setInterval(() => {
        setRecordingDuration((prev) => prev + 1);
      }, 1000);
      timerRef.current = timer;
    } catch (err: any) {
      setRecordingError(err.message || 'Microphone access denied or unavailable');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsRecording(false);
  };

  const cancelRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.ondataavailable = null;
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsRecording(false);
    setRecordingDuration(0);
    audioChunksRef.current = [];
  };

  const resetVoice = () => {
    cancelRecording();
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      setAudioUrl(null);
    }
    setRecordedBlob(null);
    setRecordingDuration(0);
  };

  // Sync default station files service endpoint into source field when config is loaded
  useEffect(() => {
    const computed = computeDefaultFilesSource(stationNodeId, stationCallsign);
    if (computed && (!source || source === stationNodeId)) {
      setSource(computed);
    }
  }, [stationNodeId, stationCallsign]);

  // Sync default destination when passed from external navigation (e.g. Reply)
  useEffect(() => {
    if (defaultDestination) {
      setDestination(defaultDestination);
    }
  }, [defaultDestination]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SendResult | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    setError(null);
    setResult(null);

    if (!destination.trim()) {
      setError('Please provide a destination EID (e.g. dtn://statb/incoming)');
      return;
    }

    if (mode === 'text' && !textPayload) {
      setError('Please enter a text message payload');
      return;
    }

    if (mode === 'file' && !selectedFile) {
      setError('Please choose a file to transmit');
      return;
    }

    if (mode === 'voice' && !recordedBlob) {
      setError('Please record a voice note before transmitting');
      return;
    }

    const parsedLifetime = Number(lifetime.trim());
    if (!Number.isInteger(parsedLifetime) || parsedLifetime < 1) {
      setError('Lifetime must be a positive integer (seconds)');
      return;
    }

    let parsedHopLimit: number | undefined;
    if (hopLimit.trim()) {
      const n = Number(hopLimit.trim());
      if (!Number.isInteger(n) || n < 1 || n > 255) {
        setError('Hop Limit must be an integer between 1 and 255');
        return;
      }
      parsedHopLimit = n;
    }

    let parsedSprayQuota: number | undefined;
    if (sprayQuota.trim()) {
      const n = Number(sprayQuota.trim());
      if (!Number.isInteger(n) || n < 1) {
        setError('Spray-and-Wait Quota must be an integer >= 1');
        return;
      }
      parsedSprayQuota = n;
    }

    setLoading(true);

    try {
      const multipartFile: { blob: Blob; filename?: string } | null =
        mode === 'voice' && recordedBlob
          ? {
              blob: recordedBlob,
              filename: `voice_note_${Date.now()}.${recordedBlob.type.includes('ogg') ? 'ogg' : 'webm'}`,
            }
          : mode === 'file' && selectedFile
            ? { blob: selectedFile }
            : null;

      let res: Response;
      if (multipartFile) {
        const formData = new FormData();
        formData.append('destination', destination.trim());
        if (source.trim()) {
          formData.append('source', source.trim());
        }
        formData.append('lifetime', String(parsedLifetime));
        if (aprsPath.trim()) {
          formData.append('aprs_path', aprsPath.trim());
        }
        if (parsedHopLimit !== undefined) {
          formData.append('hop_limit', String(parsedHopLimit));
        }
        if (parsedSprayQuota !== undefined) {
          formData.append('spray_quota', String(parsedSprayQuota));
        }
        if (statusReports) {
          formData.append('status_reports', 'true');
        }
        if (mode === 'voice' && hasCodecSelector && voiceCodec !== 'default') {
          formData.append('voice_codec', voiceCodec);
          formData.append(
            'voice_mode',
            voiceCodec === 'codec2' ? codec2Mode : String(opusBitrateKbps)
          );
        }
        if (multipartFile.filename) {
          formData.append('file', multipartFile.blob, multipartFile.filename);
        } else {
          formData.append('file', multipartFile.blob);
        }

        res = await fetch('/api/v1/bundles', {
          method: 'POST',
          body: formData,
        });
      } else {
        res = await fetch('/api/v1/bundles', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            destination: destination.trim(),
            source: source.trim() || undefined,
            lifetime: parsedLifetime,
            hop_limit: parsedHopLimit,
            aprs_path: aprsPath.trim() || undefined,
            spray_quota: parsedSprayQuota,
            status_reports: statusReports,
            payload: textPayload,
          }),
        });
      }

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setResult(data);
    } catch (err: any) {
      setError(err.message || 'Unknown network error occurred');
    } finally {
      setLoading(false);
    }
  };

  const copyBundleId = async () => {
    if (result?.bundle_id && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(result.bundle_id);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        // Clipboard unavailable on insecure HTTP origins
      }
    }
  };

  return (
    <div class="max-w-3xl mx-auto py-6 px-4 sm:px-6">
      <div class="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
        {/* Card Header */}
        <div class="p-6 border-b border-slate-100 dark:border-slate-700">
          <div class="flex items-center space-x-3">
            <div class="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center text-xl">
              <Icon name="mail" size={20} className="text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h2 class="text-xl font-bold text-slate-900 dark:text-white">
                Generic Bundle Dispatcher
              </h2>
              <p class="text-sm text-slate-500 dark:text-slate-400">
                Compose text messages, transmit files, or send voice notes across the amateur radio DTN network
              </p>
            </div>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} class="p-6 space-y-6">
          {/* Sender / Source EID (From) */}
          <div>
            <label for="send-source-eid" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Sender / Source Endpoint ID (From)
            </label>
            <input
              id="send-source-eid"
              type="text"
              value={source}
              onInput={(e) => setSource((e.target as HTMLInputElement).value)}
              placeholder={defaultSource || 'dtn://<callsign>/files'}
              class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 font-mono text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition"
            />
            <p class="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              The transmitting node or service endpoint. Automatically defaults to station files service:{' '}
              <span class="font-mono">{defaultSource || 'dtn://<callsign>/files'}</span>
            </p>
          </div>

          {/* Recipient / Destination EID (To) */}
          <div>
            <label for="send-dest-eid" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Recipient / Destination Endpoint ID (To) <span class="text-emerald-500">*</span>
            </label>
            <input
              id="send-dest-eid"
              type="text"
              value={destination}
              onInput={(e) => setDestination((e.target as HTMLInputElement).value)}
              placeholder="dtn://statb/incoming or ipn:2.1"
              required
              class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 font-mono text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition"
            />
            <p class="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Target DTN node and optional service endpoint. Trailing slash is automatically normalized.
            </p>
          </div>

          {/* Bundle Lifetime */}
          <div>
            <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
              <label for="send-lifetime-input" class="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Bundle Lifetime (Seconds)
              </label>
              {/* Quick duration presets */}
              <div class="flex items-center space-x-1">
                {[
                  { label: '1h', secs: 3600 },
                  { label: '6h', secs: 21600 },
                  { label: '24h', secs: 86400 },
                  { label: '72h', secs: 259200 },
                  { label: '1w', secs: 604800 },
                ].map((p) => {
                  const isActive = lifetime === p.secs.toString();
                  return (
                    <button
                      key={p.secs}
                      type="button"
                      onClick={() => setLifetime(p.secs.toString())}
                      class={`px-2 py-0.5 rounded text-[11px] font-mono transition ${
                        isActive
                          ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 font-semibold border border-emerald-300 dark:border-emerald-700'
                          : 'bg-slate-100 dark:bg-slate-900 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 border border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div class="relative flex items-center">
              <input
                id="send-lifetime-input"
                type="number"
                min="10"
                value={lifetime}
                onInput={(e) => setLifetime((e.target as HTMLInputElement).value)}
                placeholder="259200"
                class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 font-mono text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition"
              />
              <span class="absolute right-4 font-mono text-xs text-slate-400 pointer-events-none">seconds</span>
            </div>
            <p class="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Default 259200 seconds (72 hours store-and-forward retention). Select a preset or enter a custom duration in seconds.
            </p>
          </div>

          {/* Optional Routing Extension Blocks (APRS Path, Hop Limit, Spray-and-Wait) */}
          <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 p-4">
            <button
              type="button"
              onClick={() => setShowRoutingOpts(!showRoutingOpts)}
              aria-expanded={showRoutingOpts}
              class="w-full flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              <span class="inline-flex items-center gap-1.5"><Icon name="route" size={14} /> Routing Extension Blocks (Optional)</span>
              <span class="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                {showRoutingOpts ? 'Hide ▲' : 'Configure ▼'}
              </span>
            </button>

            {showRoutingOpts && (
              <div class="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div class="md:col-span-3">
                  <label for="send-aprs-path-input" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    APRS-like Future Path (Block 200)
                  </label>
                  <input
                    id="send-aprs-path-input"
                    type="text"
                    value={aprsPath}
                    onInput={(e) => setAprsPath((e.target as HTMLInputElement).value)}
                    placeholder="WIDE1-1,WIDE2-2 or dtn://relay1/,WIDE2-2"
                    class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label for="send-hop-limit-input" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Hop Limit (Block 10)
                  </label>
                  <input
                    id="send-hop-limit-input"
                    type="number"
                    min="1"
                    max="255"
                    value={hopLimit}
                    onInput={(e) => setHopLimit((e.target as HTMLInputElement).value)}
                    placeholder="e.g. 16"
                    class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label for="send-spray-quota-input" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Spray-and-Wait Max Copies / Quota (194 &amp; 200)
                  </label>
                  <input
                    id="send-spray-quota-input"
                    type="number"
                    min="1"
                    value={sprayQuota}
                    onInput={(e) => setSprayQuota((e.target as HTMLInputElement).value)}
                    placeholder="e.g. 8"
                    class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div class="md:col-span-3 pt-1">
                  <label class="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      id="send-status-reports-checkbox"
                      type="checkbox"
                      checked={statusReports}
                      onChange={(e) => setStatusReports((e.target as HTMLInputElement).checked)}
                      class="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span class="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Request BPv7 Status Reports (receipt, forward, delivery &amp; deletion, RFC 9171)
                    </span>
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Payload Mode Switcher */}
          <div>
            <label class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Payload Type
            </label>
            <div class="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700" role="group" aria-label="Payload Type">
              <button
                type="button"
                onClick={() => setMode('text')}
                aria-pressed={mode === 'text'}
                class={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
                  mode === 'text'
                    ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                <span class="inline-flex items-center gap-1.5"><Icon name="file-text" size={14} /> Text Message</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('file')}
                aria-pressed={mode === 'file'}
                class={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
                  mode === 'file'
                    ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                <span class="inline-flex items-center gap-1.5"><Icon name="paperclip" size={14} /> Binary / File Attachment</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('voice')}
                aria-pressed={mode === 'voice'}
                class={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
                  mode === 'voice'
                    ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                <span class="inline-flex items-center gap-1.5"><Icon name="mic" size={14} /> Voice Note / Audio</span>
              </button>
            </div>
          </div>

          {/* Payload Content Area */}
          {mode === 'text' ? (
            <div>
              <label for="send-text-payload" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Message Content
              </label>
              <textarea
                id="send-text-payload"
                rows={5}
                value={textPayload}
                onInput={(e) => setTextPayload((e.target as HTMLTextAreaElement).value)}
                placeholder="Type your message to transmit over DTN BPv7..."
                class="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 font-sans text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition"
              />
              <div class="mt-1 text-right text-xs text-slate-400 font-mono">
                {new Blob([textPayload]).size} bytes (UTF-8)
              </div>
            </div>
          ) : mode === 'file' ? (
            <div>
              <label class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Select File
              </label>
              <div class="border-2 border-dashed border-slate-300 dark:border-slate-600 rounded-2xl p-6 text-center hover:border-emerald-500 dark:hover:border-emerald-400 transition bg-slate-50/50 dark:bg-slate-900/40">
                <input
                  type="file"
                  id="file-upload"
                  class="hidden"
                  onChange={(e) => {
                    const files = (e.target as HTMLInputElement).files;
                    if (files && files.length > 0) {
                      setSelectedFile(files[0]);
                    }
                  }}
                />
                <label for="file-upload" class="cursor-pointer flex flex-col items-center">
                  <span class="mb-2"><Icon name="upload" size={28} className="text-slate-400" /></span>
                  <span class="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                    Click to browse file
                  </span>
                  <span class="text-xs text-slate-400 mt-1">
                    Any binary or text file (images, sensor data, bulletins)
                  </span>
                </label>
                {selectedFile && (
                  <div class="mt-4 flex flex-col items-center gap-3">
                    <div class="p-2.5 bg-white dark:bg-slate-800 rounded-xl text-xs font-mono inline-flex items-center gap-2">
                      <span class="font-bold text-slate-800 dark:text-slate-200">{selectedFile.name}</span>
                      <span class="text-slate-400">({(selectedFile.size / 1024).toFixed(1)} KB)</span>
                      <button
                        type="button"
                        onClick={() => setSelectedFile(null)}
                        class="text-red-500 hover:text-red-700 ml-1 font-bold"
                      >
                        <Icon name="x" size={14} />
                      </button>
                    </div>

                    {filePreviewUrl &&
                      (selectedFile.type.startsWith('video/') ||
                        selectedFile.name.match(/\.(mp4|webm|ogv)$/i)) && (
                        <div class="w-full max-w-md p-2 bg-black/90 rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700">
                          <video
                            controls
                            playsinline
                            preload="metadata"
                            src={filePreviewUrl}
                            class="max-h-64 w-full rounded-lg"
                          />
                        </div>
                      )}

                    {filePreviewUrl &&
                      (selectedFile.type.startsWith('image/') ||
                        selectedFile.name.match(/\.(png|jpg|jpeg|gif|webp|svg)$/i)) && (
                        <div class="w-full max-w-md p-2 bg-white dark:bg-slate-900 rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 flex justify-center">
                          <img
                            src={filePreviewUrl}
                            alt="File Preview"
                            class="max-h-64 object-contain rounded-lg"
                          />
                        </div>
                      )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div>
              <label class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                {hasCodecSelector ? 'Voice Note (Audio)' : 'Voice Note (Opus Audio)'}
              </label>

              {hasCodecSelector && (
                <div
                  class="mb-4 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 space-y-3"
                  data-testid="voice-codec-selector"
                >
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-xs font-semibold text-slate-600 dark:text-slate-300 mr-1">
                      Codec:
                    </span>
                    <button
                      type="button"
                      onClick={() => setVoiceCodec('default')}
                      aria-pressed={voiceCodec === 'default'}
                      class={`min-h-[48px] px-4 py-2 rounded-xl text-xs font-semibold border transition ${
                        voiceCodec === 'default'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600 hover:border-emerald-500'
                      }`}
                    >
                      Opus (Standard)
                    </button>
                    {supportsOpusTranscode && (
                      <button
                        type="button"
                        onClick={() => setVoiceCodec('opus')}
                        aria-pressed={voiceCodec === 'opus'}
                        class={`min-h-[48px] px-4 py-2 rounded-xl text-xs font-semibold border transition ${
                          voiceCodec === 'opus'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600 hover:border-emerald-500'
                        }`}
                      >
                        Opus VoIP (Low Bitrate)
                      </button>
                    )}
                    {supportsCodec2 && (
                      <button
                        type="button"
                        onClick={() => setVoiceCodec('codec2')}
                        aria-pressed={voiceCodec === 'codec2'}
                        class={`min-h-[48px] px-4 py-2 rounded-xl text-xs font-semibold border transition ${
                          voiceCodec === 'codec2'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600 hover:border-emerald-500'
                        }`}
                      >
                        Codec 2 (HF / Mercury ARQ)
                      </button>
                    )}
                  </div>

                  {voiceCodec === 'codec2' && supportsCodec2 ? (
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-xs text-slate-500 dark:text-slate-400 mr-1">
                        Bitrate:
                      </span>
                      {codec2Modes.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setCodec2Mode(m)}
                          aria-pressed={codec2Mode === m}
                          class={`min-h-[48px] px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border transition ${
                            codec2Mode === m
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-500'
                              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-emerald-500'
                          }`}
                        >
                          {m} bps
                        </button>
                      ))}
                    </div>
                  ) : (
                    voiceCodec === 'opus' &&
                    supportsOpusTranscode && (
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="text-xs text-slate-500 dark:text-slate-400 mr-1">
                          Bitrate:
                        </span>
                        {opusBitrates.map((kbps) => (
                          <button
                            key={kbps}
                            type="button"
                            onClick={() => setOpusBitrateKbps(kbps)}
                            aria-pressed={opusBitrateKbps === kbps}
                            class={`min-h-[48px] px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border transition ${
                              opusBitrateKbps === kbps
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-500'
                                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-emerald-500'
                            }`}
                          >
                            {kbps} kbps
                          </button>
                        ))}
                      </div>
                    )
                  )}
                </div>
              )}

              {recordingError && (
                <div class="mb-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-700 dark:text-amber-300 flex items-center space-x-2">
                  <Icon name="alert-triangle" size={16} />
                  <span>{recordingError}</span>
                </div>
              )}

              <div class="border-2 border-dashed border-slate-300 dark:border-slate-600 rounded-2xl p-6 text-center hover:border-emerald-500 dark:hover:border-emerald-400 transition bg-slate-50/50 dark:bg-slate-900/40">
                {isRecording ? (
                  /* Active Recording State */
                  <div class="flex flex-col items-center space-y-4">
                    <div class="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 text-xs font-bold animate-pulse">
                      <span class="w-2.5 h-2.5 rounded-full bg-red-600 dark:red-400" />
                      <span>RECORDING LIVE</span>
                    </div>

                    <div class="text-3xl font-mono font-bold text-slate-800 dark:text-slate-100">
                      {formatRecordingTime(recordingDuration)}
                    </div>

                    <p class="text-xs text-slate-500 dark:text-slate-400">
                      Speak clearly into your microphone...
                    </p>

                    <div class="flex items-center space-x-3 pt-2">
                      <button
                        type="button"
                        onClick={stopRecording}
                        class="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs shadow flex items-center space-x-2 transition"
                      >
                        <Icon name="square" size={14} />
                        <span>Stop Recording</span>
                      </button>
                      <button
                        type="button"
                        onClick={cancelRecording}
                        class="px-4 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-semibold text-xs transition"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : recordedBlob ? (
                  /* Recorded Audio Preview State */
                  <div class="flex flex-col items-center space-y-4">
                    <div class="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                      <Icon name="check" size={14} />
                      <span>
                        {previewLoading
                          ? 'Encoding Preview...'
                          : hasCodecSelector && voiceCodec !== 'default' && encodedPreviewSize !== null
                            ? 'Encoded Audio Preview'
                            : 'Audio Captured'}
                      </span>
                    </div>

                    {audioUrl ? (
                      <audio key={audioUrl} controls src={audioUrl} class="w-full max-w-md" />
                    ) : (
                      <div class="text-xs text-slate-500 dark:text-slate-400 py-3">
                        Generating encoded audio preview...
                      </div>
                    )}

                    {previewError && (
                      <div class="text-xs text-amber-600 dark:text-amber-400">
                        {previewError}
                      </div>
                    )}

                    <div class="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {encodedPreviewSize !== null
                        ? `${(encodedPreviewSize / 1024).toFixed(1)} KB encoded`
                        : `${(recordedBlob.size / 1024).toFixed(1)} KB raw`}{' '}
                      · {formatRecordingTime(recordingDuration)} ·{' '}
                      {hasCodecSelector && voiceCodec === 'codec2'
                        ? encodedPreviewSize !== null
                          ? `Codec 2 (${codec2Mode} bps)`
                          : `Codec 2 (${codec2Mode} bps, ~${(((recordingDuration * (parseInt(codec2Mode, 10) || 1200)) / 8 + 7) / 1024).toFixed(1)} KB on dispatch)`
                        : hasCodecSelector && voiceCodec === 'opus'
                          ? `Opus VoIP (${opusBitrateKbps} kbps + DTX)`
                          : recordedBlob.type.includes('ogg')
                            ? 'audio/ogg (Opus Standard)'
                            : 'audio/webm (Remuxed to Ogg on dispatch)'}
                    </div>

                    <button
                      type="button"
                      onClick={resetVoice}
                      class="px-4 py-1.5 rounded-xl border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center space-x-1.5 transition"
                    >
                      <Icon name="refresh-cw" size={14} />
                      <span>Discard & Record Again</span>
                    </button>
                  </div>
                ) : (
                  /* Initial Idle State */
                  <div class="flex flex-col items-center">
                    <span class="mb-3"><Icon name="mic" size={36} className="text-slate-400" /></span>
                    <button
                      type="button"
                      onClick={startRecording}
                      class="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md flex items-center space-x-2 transition"
                    >
                      <span class="w-2.5 h-2.5 rounded-full bg-rose-300" aria-hidden="true" />
                      <span>Start Voice Recording</span>
                    </button>
                    <span class="text-xs text-slate-400 mt-2">
                      {hasCodecSelector && voiceCodec === 'codec2'
                        ? `Codec 2 .c2 (${codec2Mode} bps) encoded on backend`
                        : hasCodecSelector && voiceCodec === 'opus'
                          ? `Opus VoIP (${opusBitrateKbps} kbps, Ogg container)`
                          : 'Opus voice note (Ogg container)'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Submit Button */}
          <div class="pt-2">
            <button
              type="submit"
              disabled={loading}
              class="w-full py-3 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md hover:shadow-lg transition flex items-center justify-center space-x-2 disabled:opacity-50"
            >
              {loading ? (
                <>
                  <div class="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                  <span>Sending bundle...</span>
                </>
              ) : (
                <>
                  <Icon name="send" size={16} />
                  <span>Transmit Bundle</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Feedback Area */}
        {error && (
          <div class="mx-6 mb-6 p-4 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 text-sm flex items-start gap-3">
            <Icon name="x-circle" size={18} className="text-rose-600 dark:text-rose-400" />
            <div>
              <div class="font-bold">Transmission Failed</div>
              <div class="text-xs mt-1 text-red-700 dark:text-red-300">{error}</div>
            </div>
          </div>
        )}

        {result && (
          <div class="mx-6 mb-6 p-5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100 space-y-3">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2 font-bold text-sm text-emerald-700 dark:text-emerald-300">
                <Icon name="check-circle-2" size={18} className="text-emerald-600 dark:text-emerald-400" />
                <span>Bundle Successfully Dispatched</span>
              </div>
              <span class="text-xs px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900 font-semibold text-emerald-800 dark:text-emerald-200">
                {result.status.toUpperCase()}
              </span>
            </div>

            <div class="bg-white dark:bg-slate-900/80 p-3 rounded-xl space-y-2 text-xs font-mono">
              <div class="flex items-center justify-between">
                <span class="text-slate-400">Bundle ID:</span>
                <button
                  type="button"
                  onClick={copyBundleId}
                  class="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-[11px] font-sans font-medium text-slate-700 dark:text-slate-300 transition"
                >
                  {copied ? <span class="inline-flex items-center gap-1">Copied! <Icon name="check" size={13} /></span> : 'Copy Key'}
                </button>
              </div>
              <div class="text-emerald-600 dark:text-emerald-400 break-all select-all font-semibold">
                {result.bundle_id}
              </div>

              <div class="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <div>From (Sender): <span class="text-slate-800 dark:text-slate-200 font-semibold">{result.source}</span></div>
                <div>To (Recipient): <span class="text-slate-800 dark:text-slate-200 font-semibold">{result.destination}</span></div>
                <div>Payload: <span class="text-slate-800 dark:text-slate-200">{result.payload_size} bytes</span></div>
                <div>Lifetime: <span class="text-slate-800 dark:text-slate-200">{result.lifetime_secs}s</span></div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
