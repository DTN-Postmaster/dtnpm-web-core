//! Voice codec capability detection and bounded FFmpeg audio transcoding/decoding
//! for HF (Codec 2) and VoIP (low-bitrate Opus) voice notes.

use std::collections::VecDeque;
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// Maximum audio payload size accepted for bounded FFmpeg operations (16 MiB).
pub const MAX_FFMPEG_INPUT_BYTES: usize = 16 * 1024 * 1024;
/// Maximum audio output size accepted from bounded FFmpeg operations (32 MiB).
pub const MAX_FFMPEG_OUTPUT_BYTES: usize = 32 * 1024 * 1024;
const MAX_FFMPEG_PROBE_STDOUT_BYTES: u64 = 1024 * 1024;
const MAX_CODEC2_CACHE_ENTRIES: usize = 4;
const MAX_CODEC2_CACHE_WAV_BYTES: usize = 4 * 1024 * 1024;
const FFMPEG_TIMEOUT_SECS: u64 = 10;
static FFMPEG_SEMAPHORE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
static VOICE_CAPABILITIES_CACHE: OnceLock<VoiceCodecCapabilities> = OnceLock::new();
type Codec2WavCache = Mutex<VecDeque<(u64, Vec<u8>)>>;
static CODEC2_WAV_CACHE: OnceLock<Codec2WavCache> = OnceLock::new();

const CODEC2_MODES: &[&str] = &["700C", "1200", "1300", "1600", "2400", "3200"];
const OPUS_BITRATES_KBPS: &[u32] = &[6, 12, 24];

/// Supported voice-note codec capabilities discovered on the backend host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct VoiceCodecCapabilities {
    pub ffmpeg_available: bool,
    pub opus_transcode: bool,
    pub codec2: bool,
    pub codec2_modes: Vec<String>,
    pub opus_bitrates_kbps: Vec<u32>,
}

/// Validated voice encoding target selected by the client.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VoiceEncoding {
    /// Low-bitrate mono Opus VoIP stream in an Ogg container with DTX.
    Opus { bitrate_arg: &'static str },
    /// Codec 2 `.c2` container at an allowlisted HF bitrate mode.
    Codec2 { mode_arg: &'static str },
}

/// Returns cached backend voice codec capabilities, probing `ffmpeg` on first call.
#[must_use]
pub fn detect_voice_capabilities() -> VoiceCodecCapabilities {
    VOICE_CAPABILITIES_CACHE
        .get_or_init(probe_voice_capabilities)
        .clone()
}

fn run_ffmpeg_probe_arg(arg: &str) -> Option<String> {
    let mut child = std::process::Command::new("ffmpeg")
        .args(["-hide_banner", arg])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    let stdout_reader = child.stdout.take().map(|out| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let mut limited = std::io::Read::take(out, MAX_FFMPEG_PROBE_STDOUT_BYTES);
            let _ = std::io::Read::read_to_end(&mut limited, &mut buf);
            buf
        })
    });

    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let bytes = stdout_reader
                    .and_then(|h| h.join().ok())
                    .unwrap_or_default();
                return Some(String::from_utf8_lossy(&bytes).into_owned());
            }
            Ok(None) => {
                if std::time::Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// Probes `ffmpeg` in `PATH` for `libopus` and `libcodec2` encoder/decoder support.
#[must_use]
pub fn probe_voice_capabilities() -> VoiceCodecCapabilities {
    let Some(encoders) = run_ffmpeg_probe_arg("-encoders") else {
        return VoiceCodecCapabilities::default();
    };
    let Some(decoders) = run_ffmpeg_probe_arg("-decoders") else {
        return VoiceCodecCapabilities::default();
    };

    probe_voice_capabilities_from_lists(&encoders, &decoders)
}

fn has_ffmpeg_codec_entry(list_output: &str, codec_name: &str) -> bool {
    list_output.lines().any(|line| {
        let mut parts = line.split_whitespace();
        // Format: "<flags> <codec_name> <description...>"
        matches!((parts.next(), parts.next()), (Some(_), Some(name)) if name == codec_name)
    })
}

/// Parses `ffmpeg -encoders` and `ffmpeg -decoders` output into [`VoiceCodecCapabilities`].
#[must_use]
pub fn probe_voice_capabilities_from_lists(
    encoders: &str,
    decoders: &str,
) -> VoiceCodecCapabilities {
    let opus_transcode = has_ffmpeg_codec_entry(encoders, "libopus");
    let codec2 = has_ffmpeg_codec_entry(encoders, "libcodec2")
        && has_ffmpeg_codec_entry(decoders, "libcodec2");

    VoiceCodecCapabilities {
        ffmpeg_available: true,
        opus_transcode,
        codec2,
        codec2_modes: if codec2 {
            CODEC2_MODES.iter().map(|m| (*m).to_string()).collect()
        } else {
            Vec::new()
        },
        opus_bitrates_kbps: if opus_transcode {
            OPUS_BITRATES_KBPS.to_vec()
        } else {
            Vec::new()
        },
    }
}

/// Validates requested `voice_codec` and `voice_mode` against an allowlist and backend capabilities.
pub fn parse_voice_encoding(
    codec: Option<&str>,
    mode_or_bitrate: Option<&str>,
    caps: &VoiceCodecCapabilities,
) -> Result<Option<VoiceEncoding>, String> {
    let Some(raw_codec) = codec.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };

    let mode = mode_or_bitrate.map(str::trim).filter(|s| !s.is_empty());

    match raw_codec.to_ascii_lowercase().as_str() {
        "opus" => {
            if !caps.opus_transcode {
                return Err(
                    "Opus transcoding is not supported on this backend (ffmpeg libopus unavailable)"
                        .to_string(),
                );
            }
            let bitrate_arg = match mode.unwrap_or("12") {
                "6" | "6k" | "6kbps" => "6k",
                "12" | "12k" | "12kbps" => "12k",
                "24" | "24k" | "24kbps" => "24k",
                other => {
                    return Err(format!(
                        "Unsupported Opus voice bitrate '{other}' (expected 6, 12, or 24 kbps)"
                    ));
                }
            };
            Ok(Some(VoiceEncoding::Opus { bitrate_arg }))
        }
        "codec2" => {
            if !caps.codec2 {
                return Err(
                    "Codec 2 is not supported on this backend (ffmpeg libcodec2 unavailable)"
                        .to_string(),
                );
            }
            let mode_arg = match mode.unwrap_or("1200").to_ascii_uppercase().as_str() {
                "700C" => "700C",
                "1200" => "1200",
                "1300" => "1300",
                "1600" => "1600",
                "2400" => "2400",
                "3200" => "3200",
                other => {
                    return Err(format!(
                        "Unsupported Codec 2 mode '{other}' (expected 700C, 1200, 1300, 1600, 2400, or 3200)"
                    ));
                }
            };
            Ok(Some(VoiceEncoding::Codec2 { mode_arg }))
        }
        other => Err(format!(
            "Unsupported voice_codec '{other}' (expected 'opus' or 'codec2')"
        )),
    }
}

/// Returns `true` when the payload MIME type or leading bytes identify a Codec 2 `.c2` stream.
#[must_use]
pub fn is_codec2_payload(mime: &str, head: &[u8]) -> bool {
    let essence = mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if essence == "audio/codec2" || essence == "audio/x-codec2" {
        return true;
    }
    dtnpm_core::bundle_inspector::is_codec2_magic(head)
}

async fn run_ffmpeg_with_tempfiles(
    input_bytes: &[u8],
    args_builder: impl FnOnce(&str, &str) -> Vec<String>,
) -> Result<Vec<u8>, String> {
    if input_bytes.is_empty() {
        return Err("Audio payload cannot be empty".to_string());
    }
    if input_bytes.len() > MAX_FFMPEG_INPUT_BYTES {
        return Err(format!(
            "Audio payload exceeds maximum FFmpeg input size ({MAX_FFMPEG_INPUT_BYTES} bytes)"
        ));
    }

    let _permit = tokio::time::timeout(
        Duration::from_secs(FFMPEG_TIMEOUT_SECS),
        FFMPEG_SEMAPHORE.acquire(),
    )
    .await
    .map_err(|_| "Timed out waiting for FFmpeg worker permit".to_string())?
    .map_err(|_| "FFmpeg worker semaphore closed".to_string())?;

    let in_file = tempfile::NamedTempFile::new()
        .map_err(|e| format!("Failed to create temporary input file: {e}"))?;
    let out_file = tempfile::NamedTempFile::new()
        .map_err(|e| format!("Failed to create temporary output file: {e}"))?;

    tokio::fs::write(in_file.path(), input_bytes)
        .await
        .map_err(|e| format!("Failed to write temporary input file: {e}"))?;

    let in_path = in_file.path().to_string_lossy().into_owned();
    let out_path = out_file.path().to_string_lossy().into_owned();
    let args = args_builder(&in_path, &out_path);

    let fut = async {
        let output = tokio::process::Command::new("ffmpeg")
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .output()
            .await
            .map_err(|e| format!("Failed to invoke ffmpeg: {e}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let msg = stderr.trim();
            if msg.is_empty() {
                tracing::warn!("ffmpeg processing failed (exit status {})", output.status);
            } else {
                tracing::warn!("ffmpeg processing failed: {}", msg);
            }
            return Err(
                "Audio transcoding failed (invalid or unsupported audio stream)".to_string(),
            );
        }

        let meta = tokio::fs::metadata(out_file.path())
            .await
            .map_err(|e| format!("Failed to inspect ffmpeg output: {e}"))?;
        if meta.len() > MAX_FFMPEG_OUTPUT_BYTES as u64 {
            return Err("ffmpeg output exceeded maximum allowed size".to_string());
        }

        let data = tokio::fs::read(out_file.path())
            .await
            .map_err(|e| format!("Failed to read ffmpeg output: {e}"))?;
        if data.is_empty() {
            return Err("ffmpeg produced an empty output".to_string());
        }
        Ok(data)
    };

    tokio::time::timeout(Duration::from_secs(FFMPEG_TIMEOUT_SECS), fut)
        .await
        .map_err(|_| "ffmpeg processing timed out".to_string())?
}

/// Transcodes a browser-recorded voice payload (e.g., WebM/Ogg/WAV) to the requested
/// [`VoiceEncoding`] using bounded `ffmpeg`.
pub async fn transcode_voice_payload(
    payload: Vec<u8>,
    encoding: VoiceEncoding,
) -> Result<Vec<u8>, String> {
    run_ffmpeg_with_tempfiles(&payload, |in_path, out_path| match encoding {
        VoiceEncoding::Opus { bitrate_arg } => vec![
            "-y".to_string(),
            "-v".to_string(),
            "error".to_string(),
            "-i".to_string(),
            in_path.to_string(),
            "-vn".to_string(),
            "-ac".to_string(),
            "1".to_string(),
            "-c:a".to_string(),
            "libopus".to_string(),
            "-b:a".to_string(),
            bitrate_arg.to_string(),
            "-vbr".to_string(),
            "on".to_string(),
            "-application".to_string(),
            "voip".to_string(),
            "-dtx".to_string(),
            "1".to_string(),
            "-f".to_string(),
            "ogg".to_string(),
            out_path.to_string(),
        ],
        VoiceEncoding::Codec2 { mode_arg } => vec![
            "-y".to_string(),
            "-v".to_string(),
            "error".to_string(),
            "-i".to_string(),
            in_path.to_string(),
            "-vn".to_string(),
            "-ac".to_string(),
            "1".to_string(),
            "-ar".to_string(),
            "8000".to_string(),
            "-c:a".to_string(),
            "libcodec2".to_string(),
            "-mode".to_string(),
            mode_arg.to_string(),
            "-f".to_string(),
            "codec2".to_string(),
            out_path.to_string(),
        ],
    })
    .await
}

fn fnv1a_64_with_len(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    for b in (bytes.len() as u64).to_le_bytes() {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

/// Decodes a `.c2` payload into an 8 kHz mono WAV buffer for browser `<audio>` playback.
/// Returns `None` if the input is not valid `.c2` or if FFmpeg decoding fails.
/// Caches small decoded WAV buffers in memory to avoid repeated FFmpeg spawns on HTTP `Range` requests.
pub async fn decode_codec2_to_wav(payload: &[u8]) -> Option<Vec<u8>> {
    if !is_codec2_payload("audio/codec2", payload) || payload.len() > MAX_FFMPEG_INPUT_BYTES {
        return None;
    }

    let cache_key = fnv1a_64_with_len(payload);
    let cache = CODEC2_WAV_CACHE
        .get_or_init(|| Mutex::new(VecDeque::with_capacity(MAX_CODEC2_CACHE_ENTRIES)));
    if let Ok(mut guard) = cache.lock()
        && let Some(pos) = guard.iter().position(|(k, _)| *k == cache_key)
        && let Some((k, wav)) = guard.remove(pos)
    {
        let cloned = wav.clone();
        guard.push_back((k, wav));
        return Some(cloned);
    }

    let wav = run_ffmpeg_with_tempfiles(payload, |in_path, out_path| {
        vec![
            "-y".to_string(),
            "-v".to_string(),
            "error".to_string(),
            "-f".to_string(),
            "codec2".to_string(),
            "-i".to_string(),
            in_path.to_string(),
            "-ac".to_string(),
            "1".to_string(),
            "-ar".to_string(),
            "8000".to_string(),
            "-f".to_string(),
            "wav".to_string(),
            out_path.to_string(),
        ]
    })
    .await
    .ok()?;

    if wav.len() <= MAX_CODEC2_CACHE_WAV_BYTES
        && let Ok(mut guard) = cache.lock()
    {
        if guard.len() >= MAX_CODEC2_CACHE_ENTRIES {
            guard.pop_front();
        }
        guard.push_back((cache_key, wav.clone()));
    }

    Some(wav)
}

/// If the payload is a WebM audio stream, attempts to remux it to Ogg Opus using ffmpeg if available.
/// Bounded by concurrency (2 permits), maximum input size (16 MiB), and a 10-second execution timeout.
pub async fn maybe_remux_webm_to_ogg(payload: Vec<u8>) -> Vec<u8> {
    // Matroska / WebM signature: 0x1A 0x45 0xDF 0xA3
    if payload.len() >= 4
        && &payload[0..4] == b"\x1A\x45\xDF\xA3"
        && payload.len() <= MAX_FFMPEG_INPUT_BYTES
    {
        match run_ffmpeg_with_tempfiles(&payload, |in_path, out_path| {
            vec![
                "-y".to_string(),
                "-v".to_string(),
                "error".to_string(),
                "-i".to_string(),
                in_path.to_string(),
                "-c:a".to_string(),
                "copy".to_string(),
                "-f".to_string(),
                "ogg".to_string(),
                out_path.to_string(),
            ]
        })
        .await
        {
            Ok(remuxed) => remuxed,
            Err(_) => payload,
        }
    } else {
        payload
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn synthetic_wav_sine(duration_secs: f32, sample_rate: u32) -> Vec<u8> {
        let num_samples = (duration_secs * sample_rate as f32) as usize;
        let data_len = (num_samples * 2) as u32;
        let riff_len = 36 + data_len;
        let mut wav = Vec::with_capacity(44 + data_len as usize);
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&riff_len.to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes()); // PCM fmt chunk size
        wav.extend_from_slice(&1u16.to_le_bytes()); // PCM format
        wav.extend_from_slice(&1u16.to_le_bytes()); // mono
        wav.extend_from_slice(&sample_rate.to_le_bytes());
        wav.extend_from_slice(&(sample_rate * 2).to_le_bytes()); // byte rate
        wav.extend_from_slice(&2u16.to_le_bytes()); // block align
        wav.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&data_len.to_le_bytes());

        for i in 0..num_samples {
            let t = i as f32 / sample_rate as f32;
            let sample = (2.0 * std::f32::consts::PI * 440.0 * t).sin() * 12000.0;
            wav.extend_from_slice(&(sample as i16).to_le_bytes());
        }
        wav
    }

    #[test]
    fn test_probe_voice_capabilities_from_lists() {
        let enc = " A....D libcodec2            codec2 encoder\n A....D libopus              libopus Opus\n";
        let dec = " A..... libcodec2            codec2 decoder\n";
        let caps = probe_voice_capabilities_from_lists(enc, dec);
        assert!(caps.ffmpeg_available);
        assert!(caps.opus_transcode);
        assert!(caps.codec2);
        assert_eq!(
            caps.codec2_modes,
            vec!["700C", "1200", "1300", "1600", "2400", "3200"]
        );
        assert_eq!(caps.opus_bitrates_kbps, vec![6, 12, 24]);

        // Missing decoder -> codec2 must be false
        let caps_no_dec = probe_voice_capabilities_from_lists(enc, "");
        assert!(caps_no_dec.opus_transcode);
        assert!(!caps_no_dec.codec2);
        assert!(caps_no_dec.codec2_modes.is_empty());
    }

    #[test]
    fn test_parse_voice_encoding_allowlist_and_gating() {
        let full_caps = VoiceCodecCapabilities {
            ffmpeg_available: true,
            opus_transcode: true,
            codec2: true,
            codec2_modes: CODEC2_MODES.iter().map(|s| (*s).to_string()).collect(),
            opus_bitrates_kbps: OPUS_BITRATES_KBPS.to_vec(),
        };

        assert_eq!(parse_voice_encoding(None, None, &full_caps).unwrap(), None);
        assert_eq!(
            parse_voice_encoding(Some("  "), None, &full_caps).unwrap(),
            None
        );

        assert_eq!(
            parse_voice_encoding(Some("opus"), Some("6"), &full_caps).unwrap(),
            Some(VoiceEncoding::Opus { bitrate_arg: "6k" })
        );
        assert_eq!(
            parse_voice_encoding(Some("opus"), Some("12k"), &full_caps).unwrap(),
            Some(VoiceEncoding::Opus { bitrate_arg: "12k" })
        );
        assert_eq!(
            parse_voice_encoding(Some("codec2"), Some("700c"), &full_caps).unwrap(),
            Some(VoiceEncoding::Codec2 { mode_arg: "700C" })
        );
        assert_eq!(
            parse_voice_encoding(Some("codec2"), None, &full_caps).unwrap(),
            Some(VoiceEncoding::Codec2 { mode_arg: "1200" })
        );

        // Reject invalid modes & codecs
        assert!(parse_voice_encoding(Some("codec2"), Some("9999"), &full_caps).is_err());
        assert!(parse_voice_encoding(Some("opus"), Some("999"), &full_caps).is_err());
        assert!(parse_voice_encoding(Some("melpe"), None, &full_caps).is_err());

        // Reject when backend lacks support
        let no_codec2 = VoiceCodecCapabilities {
            codec2: false,
            ..full_caps.clone()
        };
        assert!(parse_voice_encoding(Some("codec2"), Some("1200"), &no_codec2).is_err());

        let no_opus = VoiceCodecCapabilities {
            opus_transcode: false,
            ..full_caps
        };
        assert!(parse_voice_encoding(Some("opus"), Some("12"), &no_opus).is_err());
    }

    #[tokio::test]
    async fn test_ffmpeg_codec2_and_opus_roundtrip() {
        let caps = detect_voice_capabilities();
        if !caps.ffmpeg_available || !caps.codec2 || !caps.opus_transcode {
            return;
        }

        let wav = synthetic_wav_sine(0.5, 8000);

        for mode in ["700C", "1200", "3200"] {
            let c2 = transcode_voice_payload(wav.clone(), VoiceEncoding::Codec2 { mode_arg: mode })
                .await
                .expect("codec2 encode should succeed");
            assert!(c2.len() > 7, "c2 output too small for mode {mode}");
            assert_eq!(&c2[0..3], b"\xC0\xDE\xC2");
            assert!(is_codec2_payload("application/octet-stream", &c2));

            let decoded_wav = decode_codec2_to_wav(&c2)
                .await
                .expect("codec2 decode to WAV should succeed");
            assert!(decoded_wav.len() > 44);
            assert_eq!(&decoded_wav[0..4], b"RIFF");
            assert_eq!(&decoded_wav[8..12], b"WAVE");
        }

        for bitrate in ["6k", "12k"] {
            let ogg = transcode_voice_payload(
                wav.clone(),
                VoiceEncoding::Opus {
                    bitrate_arg: bitrate,
                },
            )
            .await
            .expect("opus voip encode should succeed");
            assert!(ogg.len() > 36);
            assert_eq!(&ogg[0..4], b"OggS");
        }
    }
}
