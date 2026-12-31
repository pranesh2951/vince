"""
VINCE Real-Time Persistent Neural Voice Daemon (faster-whisper base.en INT8 + sounddevice)
- Keeps Whisper warm in RAM (sub-second steady-state transcription on Ryzen 5 7535HS).
- Captures HP AMD Microphone Array natively at 44100 Hz 2ch -> mono -> 16 kHz.
- Streams real-time LEVEL|<0..100> heartbeats so UI shows live mic movement immediately.
- Fast natural endpointing (0.55s end silence, 0.50s pre-roll) for conversational flow.
- Emits HEARD|<conf>|<stt_ms>|<text> on every spoken phrase.
"""

import argparse
import os
import queue
import sys
import time
from pathlib import Path

import numpy as np
import sounddevice as sd
from faster_whisper import WhisperModel

WHISPER_SR = 16000
MIN_SPEECH_SEC = 0.28
MAX_UTTERANCE_SEC = 9.0
END_SILENCE_SEC = 0.55

VINCE_PROMPT = (
    "Vince, hey Vince, OK Vince, Vince stop, quiet, cancel. "
    "Open Chrome, open Edge, open VS Code, open Downloads, open Desktop, open Terminal, "
    "open Settings, open YouTube, open GitHub, volume up, volume down, mute, play, pause, "
    "next track, show desktop, take screenshot, lock screen, check system health, daily briefing."
)


def emit(tag: str, score: float, text: str) -> None:
    clean = str(text).replace("\r", " ").replace("\n", " ").replace("|", " ").strip()
    sys.stdout.write(f"{tag}|{score:.3f}|{clean}\n")
    sys.stdout.flush()


def emit_transcript(tag: str, score: float, ms: int, text: str) -> None:
    clean = str(text).replace("\r", " ").replace("\n", " ").replace("|", " ").strip()
    sys.stdout.write(f"{tag}|{score:.3f}|{int(ms)}|{clean}\n")
    sys.stdout.flush()


def model_cache_dir() -> str:
    local = os.environ.get("LOCALAPPDATA") or str(Path.home())
    d = Path(local) / "VINCE" / "whisper_models"
    d.mkdir(parents=True, exist_ok=True)
    return str(d)


def pick_best_input_device() -> tuple[int | None, int, int, str]:
    devices = sd.query_devices()
    candidates = []
    for idx, d in enumerate(devices):
        if d.get("max_input_channels", 0) <= 0:
            continue
        name = str(d.get("name", ""))
        low = name.lower()
        host = str(sd.query_hostapis(d["hostapi"])["name"])
        if "stereo mix" in low or "pc speaker" in low:
            continue
        score = 0
        if "microphone array" in low:
            score += 40
        elif "microphone" in low:
            score += 20
        if host == "MME":
            score += 25  # Measured strongest RMS/peak on HP AMD Audio Device (0.261 peak)
        elif "WASAPI" in host:
            score += 18
        elif "DirectSound" in host:
            score += 8
        sr = int(d.get("default_samplerate", 44100))
        ch = min(2, int(d.get("max_input_channels", 1)))
        candidates.append((score, idx, sr, ch, f"{name} [{host} {sr}Hz {ch}ch]"))
    if not candidates:
        return None, 44100, 1, "default"
    candidates.sort(key=lambda x: x[0], reverse=True)
    _, idx, sr, ch, label = candidates[0]
    return idx, sr, ch, label


def resample_to_16k(audio: np.ndarray, src_sr: int) -> np.ndarray:
    if src_sr == WHISPER_SR or len(audio) < 2:
        return audio.astype(np.float32)
    target_len = max(1, int(round(len(audio) * (WHISPER_SR / float(src_sr)))))
    x_old = np.linspace(0.0, 1.0, num=len(audio), endpoint=False)
    x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
    return np.interp(x_new, x_old, audio).astype(np.float32)


def load_model(model_size: str) -> WhisperModel:
    t0 = time.time()
    emit("STATUS", 0.0, f"Warming Whisper {model_size} (INT8 local CPU)...")
    model = WhisperModel(
        model_size,
        device="cpu",
        compute_type="int8",
        cpu_threads=6,
        download_root=model_cache_dir(),
    )
    # One-time tiny warm-up pass so the very first spoken sentence is instant!
    dummy = np.zeros(int(WHISPER_SR * 0.4), dtype=np.float32)
    list(model.transcribe(dummy, language="en", beam_size=1, best_of=1, vad_filter=False, temperature=0.0)[0])
    emit("STATUS", time.time() - t0, f"Whisper {model_size} hot in RAM ({(time.time()-t0):.1f}s)")
    return model


def calibrate_noise_floor(q: "queue.Queue[np.ndarray]", seconds: float = 0.55) -> float:
    rms_vals = []
    # Discard the very first 2 hardware buffers (AMD driver stream-open pop).
    for _ in range(2):
        try:
            q.get(timeout=0.25)
        except queue.Empty:
            break
    t_end = time.time() + seconds
    while time.time() < t_end:
        try:
            chunk = q.get(timeout=0.2)
            rms_vals.append(float(np.sqrt(np.mean(chunk ** 2))))
        except queue.Empty:
            pass
    if not rms_vals:
        return 0.025
    floor = float(np.median(rms_vals))
    # Robust floor for AMD Mic Array (idle ~0.005-0.015, normal speech ~0.03-0.25)
    return max(0.024, min(0.065, floor * 2.5 + 0.008))


def record_utterance(
    q: "queue.Queue[np.ndarray]",
    src_sr: int,
    threshold: float,
    timeout_sec: float,
) -> np.ndarray | None:
    pre_roll: list[np.ndarray] = []
    frames: list[np.ndarray] = []
    speaking = False
    silence_start = 0.0
    wait_start = time.time()
    rec_start = 0.0
    last_lvl_emit = 0.0

    while True:
        try:
            chunk = q.get(timeout=0.15)
        except queue.Empty:
            if not speaking and timeout_sec > 0 and (time.time() - wait_start) >= timeout_sec:
                return None
            continue

        rms = float(np.sqrt(np.mean(chunk ** 2)))
        now = time.time()
        if now - last_lvl_emit >= 0.18:
            last_lvl_emit = now
            lvl = min(100, int(rms * 420))
            emit("LEVEL", lvl / 100.0, str(lvl))

        if not speaking:
            pre_roll.append(chunk)
            if len(pre_roll) > 6:  # ~480 ms pre-roll catches first syllable cleanly
                pre_roll.pop(0)
            if rms >= threshold:
                speaking = True
                rec_start = now
                silence_start = 0.0
                emit("SPEECH_START", rms, "listening")
                frames.extend(pre_roll)
                frames.append(chunk)
            elif timeout_sec > 0 and (now - wait_start) >= timeout_sec:
                return None
        else:
            frames.append(chunk)
            if rms < threshold * 0.68:
                if silence_start == 0.0:
                    silence_start = now
                elif (now - silence_start) >= END_SILENCE_SEC:
                    break
            else:
                silence_start = 0.0
            if (now - rec_start) >= MAX_UTTERANCE_SEC:
                break

    raw = np.concatenate(frames).flatten().astype(np.float32)
    if len(raw) < int(src_sr * MIN_SPEECH_SEC):
        return None
    return resample_to_16k(raw, src_sr)


def transcribe_fast(model: WhisperModel, audio_16k: np.ndarray, prompt: str) -> tuple[str, float, int]:
    t0 = time.time()
    peak = float(np.max(np.abs(audio_16k)))
    if peak < 0.008:
        return "", 0.0, 0
    # Boost quieter speech cleanly
    audio_16k = np.clip(audio_16k * min(10.0, 0.85 / peak), -1.0, 1.0)

    segments, _ = model.transcribe(
        audio_16k,
        language="en",
        beam_size=1,
        best_of=1,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 220, "threshold": 0.35},
        condition_on_previous_text=False,
        initial_prompt=prompt,
        temperature=0.0,
    )
    texts = []
    probs = []
    for seg in segments:
        t = seg.text.strip()
        if t:
            texts.append(t)
            probs.append(float(np.exp(max(-3.0, min(0.0, seg.avg_logprob)))))
    ms = int((time.time() - t0) * 1000)
    joined = " ".join(texts).strip()
    conf = float(np.mean(probs)) if probs else 0.0
    if joined.lower().strip(".!? ") in {"you", "thank you", "thanks for watching", "bye", "okay"} and conf < 0.62:
        return "", 0.0, ms
    return joined, conf, ms


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["listen", "calibrate", "check"], default="listen")
    parser.add_argument("--model", default="base.en")
    parser.add_argument("--phrase", default="")
    parser.add_argument("--timeout", type=float, default=8.0)
    args = parser.parse_args()

    if args.mode == "check":
        load_model(args.model)
        emit("READY", 1.0, f"Whisper {args.model} ready")
        return 0

    model = load_model(args.model)
    dev_idx, src_sr, ch, dev_label = pick_best_input_device()
    block_samples = max(512, int(src_sr * 0.08))  # crisp 80 ms frames
    audio_q: "queue.Queue[np.ndarray]" = queue.Queue()

    def callback(indata, frames, time_info, status):
        mono = indata.mean(axis=1) if indata.ndim > 1 and indata.shape[1] > 1 else indata[:, 0]
        audio_q.put(mono.copy())

    with sd.InputStream(
        device=dev_idx,
        samplerate=src_sr,
        channels=ch,
        dtype="float32",
        blocksize=block_samples,
        callback=callback,
    ):
        threshold = calibrate_noise_floor(audio_q, 0.45)
        prompt = f"{VINCE_PROMPT} {args.phrase}".strip() if args.phrase else VINCE_PROMPT
        emit("READY", 1.0, f"{args.model} live on {dev_label} (thr={threshold:.3f})")

        if args.mode == "calibrate":
            audio = record_utterance(audio_q, src_sr, threshold, args.timeout)
            if audio is None:
                emit("TIMEOUT", 0.0, f"No speech detected above threshold ({threshold:.3f}) on {dev_label}.")
                return 0
            text, conf, ms = transcribe_fast(model, audio, prompt)
            if not text:
                emit("TIMEOUT", 0.0, f"Audio heard on {dev_label} but no clear words parsed.")
                return 0
            emit_transcript("OK", conf, ms, text)
            return 0

        # Persistent ultra-low-latency loop (zero cold start!)
        while True:
            audio = record_utterance(audio_q, src_sr, threshold, timeout_sec=0.0)
            if audio is None:
                continue
            text, conf, ms = transcribe_fast(model, audio, prompt)
            if text:
                emit_transcript("HEARD", conf, ms, text)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(0)
    except Exception as exc:
        emit("ERR", 0.0, str(exc))
        sys.exit(1)
