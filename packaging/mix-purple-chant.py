import argparse
from pathlib import Path
import shutil
import subprocess
import numpy as np

SR = 44100
ROOT = Path(__file__).resolve().parents[1]
CN_SRC = ROOT / "raw_assets" / "vo_purple_chant_clean.wav"
CN_LEAD_TRIM_SEC = 0.040
CN_TAIL_END_SEC = 6.940
JP_DIR = ROOT / "raw_assets" / "vo_chant_jp"
OUT_MP3 = ROOT / "public" / "assets" / "audio" / "vo_purple_chant.mp3"
REALIZE_SRC = ROOT / "raw_assets" / "vo_sukuna_realize_clean.wav"
REALIZE_OUT_MP3 = ROOT / "public" / "assets" / "audio" / "vo_sukuna_realize.mp3"

# Chinese narration leads at 0 dB; Gojo JP echoes +100ms behind for verses 1-3,
# and phrase 4 ('表里之间') tightens its lead/mid-pause so '狭間' lands flush with CN.
# (filename, target_start_sec, atempo, level_rel_cn_db, tail_pad)
JP_OFFSET_SEC = 0.10
JP_LP_HZ = 3100
JP_PHRASES = [
    ("01_九纲.mp3", 3.94, 1.20, -9.0, 0.035),
    ("02_偏光.mp3", 4.46, 1.09, -8.0, 0.035),
    ("03_乌与声明.mp3", 4.96, 1.08, -7.0, 0.055),
]
P4_CONFIG = dict(name="04_表里之间.mp3", start_sec=5.94, tempo=1.36, rel_db=-5.0, cut_pause_ms=145)
TAIL_SEC = 0.32


def decode_f32(ffmpeg, path, channels=2, af=None):
    cmd = [ffmpeg, "-v", "error", "-i", str(path)]
    if af:
        cmd += ["-af", af]
    cmd += ["-ac", str(channels), "-ar", str(SR), "-f", "f32le", "pipe:1"]
    raw = subprocess.run(cmd, stdout=subprocess.PIPE, check=True).stdout
    data = np.frombuffer(raw, dtype=np.float32).astype(np.float64)
    return data.reshape(-1, channels).T if channels > 1 else data


def trim_lead_tail(mono, lead_pad=0.012, tail_pad=0.08):
    peak = float(np.max(np.abs(mono))) + 1e-12
    hop = int(SR * 0.01)
    nframes = len(mono) // hop
    rms = np.array([np.sqrt(np.mean(mono[i * hop:(i + 1) * hop] ** 2)) for i in range(nframes)])
    active = np.where(rms > peak * 0.035)[0]
    if not len(active):
        return mono
    s = max(0, int(active[0] * hop - lead_pad * SR))
    e = min(len(mono), int((active[-1] + 1) * hop + tail_pad * SR))
    seg = mono[s:e].copy()
    # Gentle micro-fades to avoid clicks
    fi = min(int(SR * 0.008), len(seg) // 4)
    fo = min(int(SR * 0.035), len(seg) // 3)
    seg[:fi] *= np.linspace(0.0, 1.0, fi)
    seg[-fo:] *= np.linspace(1.0, 0.0, fo)
    return seg


def active_rms(x):
    hop = int(SR * 0.02)
    frames = [np.sqrt(np.mean(x[i:i + hop] ** 2)) for i in range(0, len(x) - hop, hop)]
    if not frames:
        return float(np.sqrt(np.mean(x ** 2))) + 1e-12
    m = max(frames)
    act = [v for v in frames if v >= m * 0.15]
    return float(np.mean(act)) if act else m + 1e-12


def open_air_reverb(stereo, decay_sec=0.48, wet=0.22):
    rng = np.random.default_rng(236)
    ir_len = int(SR * decay_sec)
    t = np.arange(ir_len) / SR
    out = np.zeros_like(stereo)
    n = stereo.shape[1]
    nfft = 1 << (n + ir_len - 1).bit_length()
    freqs = np.fft.rfftfreq(nfft, 1.0 / SR)
    band = (1.0 / np.sqrt(1.0 + (260.0 / np.maximum(freqs, 1.0)) ** 4)) * (1.0 / np.sqrt(1.0 + (freqs / 4600.0) ** 4))
    for ch in range(2):
        ir = rng.standard_normal(ir_len) * np.exp(-t * (6.5 / decay_sec))
        for ms, amp in [(14 + ch * 5, 0.36), (29 - ch * 4, 0.24), (48 + ch * 6, 0.16)]:
            idx = int(ms * SR / 1000)
            if idx < ir_len:
                ir[idx] += amp
        ir /= (np.sqrt(np.sum(ir * ir)) + 1e-12)
        conv = np.fft.irfft(np.fft.rfft(stereo[ch], nfft) * np.fft.rfft(ir, nfft) * band, nfft)[:n]
        out[ch] = stereo[ch] + conv * wet
    return out


def encode_mp3(ffmpeg, stereo, out_path):
    total = stereo.shape[1]
    interleaved = np.empty(total * 2, dtype=np.float32)
    interleaved[0::2] = stereo[0].astype(np.float32)
    interleaved[1::2] = stereo[1].astype(np.float32)
    pending = out_path.with_suffix(".mp3.tmp")
    with pending.open("wb") as out:
        subprocess.run(
            [ffmpeg, "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "pipe:0",
             "-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3", "pipe:1"],
            input=interleaved.tobytes(), stdout=out, check=True,
        )
    pending.replace(out_path)
    print(f"Wrote {out_path.name}: {total / SR:.3f}s, {out_path.stat().st_size} bytes")


def soft_limit(stereo, ceiling_db=-1.0):
    peak = float(np.max(np.abs(stereo))) + 1e-12
    target_peak = 10.0 ** (ceiling_db / 20.0)
    if peak > target_peak:
        stereo = np.tanh(stereo / (peak * 0.92)) / np.tanh(1.0 / 0.92) * target_peak
    return stereo


def atempo_mono(ffmpeg, mono, tempo, lp_hz=JP_LP_HZ):
    proc = subprocess.run(
        [ffmpeg, "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "pipe:0",
         "-af", f"highpass=f=110,lowpass=f={lp_hz},atempo={tempo:.4f}",
         "-ac", "1", "-ar", str(SR), "-f", "f32le", "pipe:1"],
        input=mono.astype(np.float32).tobytes(), stdout=subprocess.PIPE, check=True,
    )
    return np.frombuffer(proc.stdout, dtype=np.float32).astype(np.float64)


def prepare_p4(ffmpeg, name, tempo, cut_pause_ms=145):
    raw = decode_f32(ffmpeg, JP_DIR / name, channels=1)
    # Trim leading quiet breath before 'hyo' (0.20s) and crossfade out the mid-phrase gap
    seg = raw[int(0.20 * SR):int(1.65 * SR)].copy()
    if cut_pause_ms > 0:
        cut_s = int(0.75 * SR)
        cut_len = int(cut_pause_ms * SR / 1000)
        xfade = int(0.025 * SR)
        a = seg[:cut_s + xfade].copy()
        b = seg[cut_s + cut_len:].copy()
        w = np.linspace(0.0, 1.0, xfade)
        out = np.empty(len(a) + len(b) - xfade, dtype=np.float64)
        out[:cut_s] = a[:cut_s]
        out[cut_s:cut_s + xfade] = a[cut_s:] * np.cos(w * np.pi / 2) + b[:xfade] * np.sin(w * np.pi / 2)
        out[cut_s + xfade:] = b[xfade:]
        seg = out
    seg = atempo_mono(ffmpeg, seg, tempo)
    fi = min(int(0.012 * SR), len(seg) // 6)
    fo = min(int(0.045 * SR), len(seg) // 4)
    seg[:fi] *= np.linspace(0.0, 1.0, fi)
    seg[-fo:] *= np.linspace(1.0, 0.0, fo)
    return seg


def build_realize(ffmpeg):
    sig = decode_f32(ffmpeg, REALIZE_SRC, channels=2, af="highpass=f=80")
    fi = min(int(0.005 * SR), sig.shape[1] // 8)
    fo = min(int(0.035 * SR), sig.shape[1] // 8)
    sig[:, :fi] *= np.linspace(0.0, 1.0, fi)[None, :]
    sig[:, -fo:] *= np.linspace(1.0, 0.0, fo)[None, :]
    sig = soft_limit(sig, ceiling_db=-1.0)
    encode_mp3(ffmpeg, sig, REALIZE_OUT_MP3)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--ffmpeg", default="ffmpeg")
    args = parser.parse_args()

    # 1) Decode clean Chinese narration (highpass 80Hz, align timing & clean lead/tail)
    cn = decode_f32(args.ffmpeg, CN_SRC, channels=2, af="highpass=f=80")
    lead_cut = int(round(CN_LEAD_TRIM_SEC * SR))
    tail_end = min(cn.shape[1], int(round((CN_LEAD_TRIM_SEC + CN_TAIL_END_SEC) * SR)))
    cn = cn[:, lead_cut:tail_end].copy()
    mute_end = min(cn.shape[1], int(0.14 * SR))
    fi_end = min(cn.shape[1], int(0.17 * SR))
    cn[:, :mute_end] = 0.0
    if fi_end > mute_end:
        cn[:, mute_end:fi_end] *= np.linspace(0.0, 1.0, fi_end - mute_end)[None, :]
    cn_fo = min(int(0.025 * SR), cn.shape[1] // 4)
    cn[:, -cn_fo:] *= np.linspace(1.0, 0.0, cn_fo)[None, :]
    cn_mono = 0.5 * (cn[0] + cn[1])
    cn_rms = active_rms(cn_mono)

    # 2) Prepare Gojo Japanese phrases with pitch-preserving tempo and matched loudness
    placed = []
    max_end = cn.shape[1] + int(TAIL_SEC * SR)
    for name, start_sec, tempo, rel_db, tail_pad in JP_PHRASES:
        af = f"highpass=f=110,lowpass=f={JP_LP_HZ},atempo={tempo:.4f}"
        jp_m = trim_lead_tail(decode_f32(args.ffmpeg, JP_DIR / name, channels=1, af=af), lead_pad=0.012, tail_pad=tail_pad)
        target_rms = cn_rms * (10.0 ** (rel_db / 20.0))
        jp_m *= target_rms / (active_rms(jp_m) + 1e-12)
        start_idx = int(round((start_sec + JP_OFFSET_SEC) * SR))
        placed.append((name, start_idx, jp_m))
        max_end = max(max_end, start_idx + len(jp_m) + int(TAIL_SEC * SR))

    p4 = prepare_p4(args.ffmpeg, P4_CONFIG["name"], P4_CONFIG["tempo"], P4_CONFIG["cut_pause_ms"])
    p4 *= (cn_rms * (10.0 ** (P4_CONFIG["rel_db"] / 20.0))) / (active_rms(p4) + 1e-12)
    p4_start = int(round(P4_CONFIG["start_sec"] * SR))
    placed.append((P4_CONFIG["name"], p4_start, p4))
    max_end = max(max_end, p4_start + len(p4) + int(TAIL_SEC * SR))

    total = max_end
    cn_pad = np.zeros((2, total), dtype=np.float64)
    cn_pad[:, :cn.shape[1]] = cn

    # Place JP voices on a wide distant stereo bus (8ms Haas + open-air Shinjuku reverb)
    jp_bus = np.zeros((2, total), dtype=np.float64)
    haas = int(0.008 * SR)
    for name, start_idx, seg in placed:
        end_idx = start_idx + len(seg)
        jp_bus[0, start_idx:end_idx] += seg
        s_r = min(total - len(seg), start_idx + haas)
        jp_bus[1, s_r:s_r + len(seg)] += seg
        print(f"Placed {name}: {start_idx / SR:.3f}s -> {end_idx / SR:.3f}s ({len(seg) / SR:.3f}s)")

    jp_bus = open_air_reverb(jp_bus, decay_sec=0.68, wet=0.42)

    # Combine CN (0 dB foreground) + JP (distant atmospheric echo) and soft-limit cleanly to -1.0 dBFS
    mix = soft_limit(cn_pad + jp_bus, ceiling_db=-1.0)
    fo = int(0.08 * SR)
    mix[:, -fo:] *= np.linspace(1.0, 0.0, fo)[None, :]
    encode_mp3(args.ffmpeg, mix, OUT_MP3)

    # 3) Clean finale Sukuna realization voiceover
    build_realize(args.ffmpeg)


if __name__ == "__main__":
    main()
