import math
import struct
import wave
from pathlib import Path
import numpy as np

SR = 48000
OUT_DIR = Path(__file__).resolve().parents[1] / "raw_assets" / "sfx_candidates"


def save_wav24(path: Path, stereo: np.ndarray, peak_db: float = -1.5):
    """Save float64 stereo array (2, N) as 24-bit PCM WAV."""
    arr = np.asarray(stereo, dtype=np.float64)
    if arr.ndim == 1:
        arr = np.stack([arr, arr], axis=0)
    peak = float(np.max(np.abs(arr))) + 1e-12
    target = 10.0 ** (peak_db / 20.0)
    arr = np.clip(arr * (target / peak), -0.9999, 0.9999)
    n = arr.shape[1]
    scaled = np.round(arr * 8388607.0).astype(np.int32)
    interleaved = np.empty(n * 2, dtype=np.int32)
    interleaved[0::2] = scaled[0]
    interleaved[1::2] = scaled[1]
    raw = bytearray(n * 2 * 3)
    b = interleaved.view(np.uint8).reshape(-1, 4)
    raw[0::3] = b[:, 0].tobytes()
    raw[1::3] = b[:, 1].tobytes()
    raw[2::3] = b[:, 2].tobytes()
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(3)
        wf.setframerate(SR)
        wf.writeframes(bytes(raw))


def fft_filter(x: np.ndarray, fn):
    """Apply frequency-domain gain function fn(freqs) to 1D or 2D array."""
    n = x.shape[-1]
    nfft = 1 << (n - 1).bit_length()
    freqs = np.fft.rfftfreq(nfft, 1.0 / SR)
    H = fn(freqs)
    X = np.fft.rfft(x, n=nfft, axis=-1)
    return np.fft.irfft(X * H, n=nfft, axis=-1)[..., :n]


def lp(x, fc, order=2):
    return fft_filter(x, lambda f: 1.0 / np.sqrt(1.0 + (f / max(fc, 1.0)) ** (2 * order)))


def hp(x, fc, order=2):
    return fft_filter(x, lambda f: 1.0 / np.sqrt(1.0 + (max(fc, 1.0) / np.maximum(f, 1e-6)) ** (2 * order)))


def bp(x, fc, q=1.5):
    def resp(f):
        f_safe = np.maximum(f, 1e-6)
        u = q * (f_safe / fc - fc / f_safe)
        return 1.0 / np.sqrt(1.0 + u * u)
    return fft_filter(x, resp)


def stft_sweep_bp(x: np.ndarray, fc_curve: np.ndarray, q: float = 2.0, nfft: int = 512, hop: int = 128):
    """Time-varying resonant bandpass filter via overlap-add STFT."""
    n = len(x)
    pad = nfft
    xp = np.pad(x, (pad, pad))
    win = np.hanning(nfft)
    frames = (len(xp) - nfft) // hop + 1
    idx = np.arange(nfft)[None, :] + np.arange(frames)[:, None] * hop
    segs = xp[idx] * win[None, :]
    spec = np.fft.rfft(segs, axis=1)
    freqs = np.fft.rfftfreq(nfft, 1.0 / SR)[None, :]
    centers = np.clip((np.arange(frames) * hop - pad + nfft // 2), 0, n - 1)
    fc = np.maximum(fc_curve[centers][:, None], 20.0)
    f_safe = np.maximum(freqs, 1.0)
    u = q * (f_safe / fc - fc / f_safe)
    H = 1.0 / np.sqrt(1.0 + u * u)
    out_segs = np.fft.irfft(spec * H, n=nfft, axis=1) * win[None, :]
    out = np.zeros(len(xp), dtype=np.float64)
    wsum = np.zeros(len(xp), dtype=np.float64)
    w2 = win * win
    for i in range(frames):
        s = i * hop
        out[s:s + nfft] += out_segs[i]
        wsum[s:s + nfft] += w2
    out /= np.maximum(wsum, 1e-8)
    return out[pad:pad + n]


def comb_sweep(x: np.ndarray, delay_ms_curve: np.ndarray, feedback: float = 0.55, wet: float = 0.7):
    """Metallic time-varying comb/flanger shimmer (fast feedforward + short feedback)."""
    n = len(x)
    t_idx = np.arange(n, dtype=np.float64)
    d = np.clip(delay_ms_curve * SR / 1000.0, 1.0, 2000.0)
    read1 = np.clip(t_idx - d, 0, n - 1)
    read2 = np.clip(t_idx - 2.0 * d, 0, n - 1)
    read3 = np.clip(t_idx - 3.0 * d, 0, n - 1)
    y1 = np.interp(read1, t_idx, x)
    y2 = np.interp(read2, t_idx, x)
    y3 = np.interp(read3, t_idx, x)
    comb = y1 * feedback + y2 * (feedback ** 2) + y3 * (feedback ** 3)
    return x * (1.0 - wet * 0.4) + comb * wet


def stereo_reverb(stereo: np.ndarray, decay_sec: float = 0.45, lp_hz: float = 4200.0, wet: float = 0.25, seed: int = 7):
    """Short realistic stereo convolution reverb with distinct early reflections."""
    rng = np.random.default_rng(seed)
    ir_len = int(SR * decay_sec)
    t = np.arange(ir_len) / SR
    out = np.zeros_like(stereo)
    for ch in range(2):
        noise = rng.standard_normal(ir_len)
        ir = noise * np.exp(-t * (6.2 / max(decay_sec, 0.05)))
        # Early concrete street reflections (distinct L/R)
        for ms, amp in [(9 + ch * 3, 0.42), (19 - ch * 2, 0.30), (31 + ch * 4, 0.22), (47 - ch * 3, 0.14)]:
            idx = int(ms * SR / 1000)
            if idx < ir_len:
                ir[idx] += amp * (1 if ch == 0 else -1)
        ir = lp(hp(ir, 120.0, 1), lp_hz, 2)
        ir /= (np.sqrt(np.sum(ir * ir)) + 1e-12)
        n = stereo.shape[1]
        nfft = 1 << (n + ir_len - 1).bit_length()
        conv = np.fft.irfft(np.fft.rfft(stereo[ch], nfft) * np.fft.rfft(ir, nfft), nfft)[:n]
        out[ch] = stereo[ch] + conv * wet
    return out


def soft_sat(x: np.ndarray, drive: float = 2.0):
    return np.tanh(x * drive) / math.tanh(drive)


def env_fade(x: np.ndarray, atk_ms: float = 2.0, rel_ms: float = 20.0):
    n = x.shape[-1]
    a = min(int(SR * atk_ms / 1000.0), n // 3)
    r = min(int(SR * rel_ms / 1000.0), n // 2)
    e = np.ones(n, dtype=np.float64)
    if a > 0:
        e[:a] = 0.5 - 0.5 * np.cos(np.pi * np.arange(a) / a)
    if r > 0:
        e[-r:] = 0.5 + 0.5 * np.cos(np.pi * np.arange(r) / r)
    return x * e


def make_pink(rng, n):
    w = rng.standard_normal(n)
    nfft = 1 << (n - 1).bit_length()
    f = np.fft.rfftfreq(nfft, 1.0 / SR)
    H = 1.0 / np.sqrt(np.maximum(f, 20.0))
    H[0] = 0.0
    p = np.fft.irfft(np.fft.rfft(w, nfft) * H, nfft)[:n]
    return p / (np.std(p) + 1e-12)


def build_dismantle_charge():
    """0.43s cold metallic blade-draw & air tightening before Dismantle volley."""
    dur = 0.43
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(101)

    # 1) Reverse-swelling honed steel scrape (inharmonic thin-blade partials excited by friction)
    u = np.clip(t / 0.415, 0.0, 1.0)
    swell = (u ** 2.3) * np.where(t < 0.415, 1.0, np.exp(-(t - 0.415) / 0.004))
    steel_l = np.zeros(n)
    steel_r = np.zeros(n)
    modes = [(1920, 0.32), (2790, 0.28), (3980, 0.25), (5340, 0.20), (6920, 0.14), (8850, 0.09)]
    for i, (f0, amp) in enumerate(modes):
        # Noise-modulated friction around each steel mode (NOT pure clean sine!)
        grain = lp(rng.standard_normal(n), 38.0 + i * 9.0, 2)
        grain = 0.45 + 0.55 * np.tanh(grain * 2.2)
        freq = f0 * (0.94 + 0.14 * (u ** 1.6))
        phase = 2.0 * np.pi * np.cumsum(freq) / SR + rng.uniform(0, 2 * np.pi)
        sig = np.sin(phase) * grain * amp * swell
        pan = 0.5 + 0.28 * ((-1) ** i)
        steel_l += sig * (1.0 - pan * 0.4)
        steel_r += sig * (0.6 + pan * 0.4)

    # 2) Tight cursed-air inhale sweeping up + metallic comb sheen
    air_raw = hp(rng.standard_normal(n), 350.0, 2)
    fc_air = 620.0 * ((4800.0 / 620.0) ** (u ** 1.4))
    air = stft_sweep_bp(air_raw, fc_air, q=2.6) * (u ** 1.8) * np.where(t < 0.415, 1.0, 0.0)
    air = comb_sweep(air, 0.95 - 0.52 * u, feedback=0.58, wet=0.65)

    # 3) Dark low cursed pressure tension
    sub_f = 58.0 + 34.0 * (u ** 2.0)
    sub = np.sin(2.0 * np.pi * np.cumsum(sub_f) / SR) * (u ** 1.5) * np.where(t < 0.41, 1.0, 0.0)
    sub = soft_sat(sub * 1.4, 1.8) * 0.22

    # 4) Micro-sharp steel lock-tick right at 0.412s
    tick_t = t - 0.410
    tick = np.where((tick_t >= 0) & (tick_t < 0.015), np.exp(-tick_t / 0.0025), 0.0) * hp(rng.standard_normal(n), 3200.0, 2) * 0.55

    L = steel_l * 0.48 + air * 0.58 + sub + tick
    R = steel_r * 0.48 + air * 0.56 + sub + tick
    stereo = env_fade(np.stack([L, R]), atk_ms=8.0, rel_ms=6.0)
    return soft_sat(stereo, 1.35)


def build_dismantle():
    """0.42s razor-sharp invisible blade cleave: supersonic whip snap + steel shear + dry air punch."""
    dur = 0.42
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(202)

    # 1) 0-5ms supersonic whip-crack transient (phase-aligned razor edge)
    snap_env = np.exp(-t / 0.0038)
    snap_n = hp(rng.standard_normal(n), 1800.0, 2)
    chirp = np.sin(2.0 * np.pi * np.cumsum(9200.0 * np.exp(-t / 0.0045) + 950.0) / SR)
    snap = soft_sat((snap_n * 1.2 + chirp * 0.65) * snap_env, 2.8) * 0.85

    # 2) Rapid downward Doppler blade air-tear (dual stereo sweeps + comb steel zipper)
    u = np.clip(t / 0.24, 0.0, 1.0)
    tear_env = np.exp(-t / 0.072) * (1.0 - np.exp(-t / 0.0012))
    raw_l = rng.standard_normal(n)
    raw_r = rng.standard_normal(n)
    fc1 = 8400.0 * np.exp(-t / 0.048) + 880.0
    fc2 = 4200.0 * np.exp(-t / 0.065) + 420.0
    tear_l = (stft_sweep_bp(raw_l, fc1, q=2.2) * 0.72 + stft_sweep_bp(raw_l, fc2, q=1.8) * 0.52) * tear_env
    tear_r = (stft_sweep_bp(raw_r, fc1 * 1.04, q=2.2) * 0.72 + stft_sweep_bp(raw_r, fc2 * 0.96, q=1.8) * 0.52) * tear_env
    # Metallic comb glide for razor "SHING-KSHHK"
    tear_l = comb_sweep(tear_l, 0.24 + 0.88 * u, feedback=0.64, wet=0.72)
    tear_r = comb_sweep(tear_r, 0.27 + 0.85 * u, feedback=0.64, wet=0.72)

    # 3) Cold thin-steel blade shear (short gritty FM scrape, zero cartoon bell)
    blade_l = np.zeros(n)
    blade_r = np.zeros(n)
    steel_modes = [
        (1680, 0.16, 0.036), (2590, 0.22, 0.048), (3740, 0.20, 0.052),
        (5180, 0.18, 0.040), (7050, 0.14, 0.028), (9350, 0.10, 0.020),
    ]
    for i, (f0, amp, dec) in enumerate(steel_modes):
        f_inst = f0 * (1.0 - 0.13 * (1.0 - np.exp(-t / 0.028)))
        fm = rng.standard_normal(n) * (420.0 * np.exp(-t / 0.018))
        ph = 2.0 * np.pi * np.cumsum(f_inst + fm) / SR + rng.uniform(0, 2 * np.pi)
        env = np.exp(-t / dec) * (1.0 - np.exp(-t / 0.0006))
        s = soft_sat(np.sin(ph) * 1.4, 2.0) * env * amp
        blade_l += s * (0.95 if i % 2 == 0 else 0.58)
        blade_r += s * (0.58 if i % 2 == 0 else 0.95)

    # 4) Crisp dry air-cleave chest thump (clears fast for 0.17s volleys)
    punch_f = 185.0 * np.exp(-t / 0.022) + 46.0
    punch_env = np.exp(-t / 0.042) * (1.0 - np.exp(-t / 0.0015))
    punch = soft_sat(np.sin(2.0 * np.pi * np.cumsum(punch_f) / SR) * punch_env * 1.6, 2.0) * 0.56

    # 5) Micro tearing grit (shearing air/concrete particles)
    grit_env = np.exp(-t / 0.052) * np.where(t > 0.004, 1.0, 0.0)
    grit_mod = np.maximum(0.0, hp(rng.standard_normal(n), 90.0, 1)) ** 2
    grit = bp(rng.standard_normal(n) * grit_mod, 3400.0, 1.2) * grit_env * 0.45

    L = snap + tear_l * 0.88 + blade_l * 0.54 + punch + grit * 0.85
    R = snap + tear_r * 0.88 + blade_r * 0.54 + punch + grit * 0.78
    stereo = stereo_reverb(np.stack([L, R]), decay_sec=0.26, lp_hz=4800.0, wet=0.18, seed=21)
    return env_fade(soft_sat(stereo, 1.45), atk_ms=0.4, rel_ms=28.0)


def build_space_charge():
    """1.15s ominous reality-buckling charge for World-Cutting Slash (rate-scaled per difficulty)."""
    dur = 1.15
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(303)
    cut_at = 1.085  # 65ms dead-air micro-vacuum before slash fires!
    u = np.clip(t / cut_at, 0.0, 1.0)
    gate = np.where(t < cut_at, 1.0, np.exp(-(t - cut_at) / 0.004))

    # 1) Deep dimensional gravitational groan (detuned beating subs + dark harmonic grit)
    f_sub = 35.0 + 20.0 * (u ** 1.9)
    ph1 = 2.0 * np.pi * np.cumsum(f_sub) / SR
    ph2 = 2.0 * np.pi * np.cumsum(f_sub * 1.068) / SR
    sub_env = (0.18 + 0.82 * (u ** 1.45)) * gate
    sub_l = soft_sat((np.sin(ph1) + 0.72 * np.sin(ph2) + 0.35 * np.sin(2.0 * ph1)) * 1.3, 1.9) * sub_env * 0.46
    sub_r = soft_sat((np.sin(ph1 + 0.35) + 0.72 * np.sin(ph2 - 0.35) + 0.35 * np.sin(2.0 * ph2)) * 1.3, 1.9) * sub_env * 0.46

    # 2) Straining space-glass dissonant harmonics (bowed crystalline metal under infinite shear)
    glass_l = np.zeros(n)
    glass_r = np.zeros(n)
    g_modes = [(620, 0.14), (1185, 0.18), (1940, 0.22), (3120, 0.19), (4890, 0.14), (7240, 0.08)]
    for i, (f0, amp) in enumerate(g_modes):
        wobble = 1.0 + 0.012 * np.sin(2.0 * np.pi * (4.5 + i * 2.1) * t)
        freq = f0 * (0.91 + 0.19 * (u ** 2.1)) * wobble
        ph = 2.0 * np.pi * np.cumsum(freq) / SR + rng.uniform(0, 2 * np.pi)
        g_env = (u ** (1.6 + 0.25 * i)) * gate
        sig = np.sin(ph) * g_env * amp
        glass_l += sig * (1.0 if i % 2 == 0 else 0.45)
        glass_r += sig * (0.45 if i % 2 == 0 else 1.0)

    # 3) Time-reversed fractured metallic shatter suction peaking right at cut_at!
    rev_len = int(SR * 0.56)
    rt = np.arange(rev_len) / SR
    burst_l = hp(rng.standard_normal(rev_len), 1600.0, 2) * np.exp(-rt / 0.12)
    burst_r = hp(rng.standard_normal(rev_len), 1600.0, 2) * np.exp(-rt / 0.12)
    burst_st = stereo_reverb(np.stack([burst_l, burst_r]), decay_sec=0.42, lp_hz=6800.0, wet=0.75, seed=31)
    suction_l = np.zeros(n)
    suction_r = np.zeros(n)
    end_idx = int(cut_at * SR)
    start_idx = max(0, end_idx - rev_len)
    seg_len = end_idx - start_idx
    suction_l[start_idx:end_idx] = burst_st[0, :seg_len][::-1] * 0.72
    suction_r[start_idx:end_idx] = burst_st[1, :seg_len][::-1] * 0.72

    # 4) Razor-cold crystalline focal lock click at 1.112s inside the micro-vacuum
    lt = t - 1.110
    lock_env = np.where((lt >= 0) & (lt < 0.032), np.exp(-lt / 0.0055), 0.0)
    lock = (np.sin(2.0 * np.pi * 4320.0 * np.maximum(lt, 0)) * 0.6
            + np.sin(2.0 * np.pi * 6890.0 * np.maximum(lt, 0)) * 0.4) * lock_env * 0.34

    L = sub_l + glass_l * 0.50 + suction_l + lock
    R = sub_r + glass_r * 0.50 + suction_r + lock
    return env_fade(soft_sat(np.stack([L, R]), 1.35), atk_ms=35.0, rel_ms=5.0)


def build_space_slash():
    """1.42s World-Cutting Slash: reality-severing snap + colossal sub-drop tear + fractured void tail."""
    dur = 1.42
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(404)

    # 1) 0-16ms white-hot spatial snap & dimensional glass-shear crack
    snap_env = np.exp(-t / 0.0065)
    snap_l = soft_sat(hp(rng.standard_normal(n), 2200.0, 2) * snap_env * 2.4, 3.0) * 0.88
    snap_r = soft_sat(hp(rng.standard_normal(n), 2200.0, 2) * snap_env * 2.4, 3.0) * 0.88
    crack_chirp = np.sin(2.0 * np.pi * np.cumsum(11500.0 * np.exp(-t / 0.008) + 640.0) / SR) * np.exp(-t / 0.014) * 0.52

    # 2) Signature anime reality-rending seismic bass drop (142Hz -> 27Hz with wavefolded grit)
    t_drop = np.maximum(t - 0.010, 0.0)
    active_drop = (t >= 0.010).astype(np.float64)
    drop_f = 27.0 + 115.0 * np.exp(-t_drop / 0.078)
    # Subtle 34Hz dimensional vibration tremor during the first 280ms
    tremor = 1.0 + 0.045 * np.sin(2.0 * np.pi * 34.0 * t_drop) * np.exp(-t_drop / 0.18)
    ph_d = 2.0 * np.pi * np.cumsum(drop_f * tremor) / SR
    drop_env = active_drop * (1.0 - np.exp(-t_drop / 0.004)) * np.exp(-t_drop / 0.34)
    # Rich low-mid harmonic distortion so laptop speakers feel the sheer weight too
    raw_drop = np.sin(ph_d) * 1.15 + 0.42 * np.sin(2.0 * ph_d + 0.4) + 0.22 * np.sin(3.0 * ph_d)
    drop = soft_sat(raw_drop * 1.65, 2.4) * drop_env * 0.96

    # 3) Razor-cold reality-rending shear (distorted blade rip + metallic comb, no gong ring)
    cleave_l = np.zeros(n)
    cleave_r = np.zeros(n)
    blade_modes = [
        (920, 0.16, 0.085), (1640, 0.20, 0.095), (2790, 0.22, 0.085),
        (4380, 0.18, 0.068), (6650, 0.14, 0.048), (9420, 0.10, 0.034),
    ]
    for i, (f0, amp, dec) in enumerate(blade_modes):
        f_inst = f0 * (1.0 - 0.28 * (1.0 - np.exp(-t / 0.065)))
        fm = rng.standard_normal(n) * (760.0 * np.exp(-t / 0.040))
        ph = 2.0 * np.pi * np.cumsum(f_inst + fm) / SR + rng.uniform(0, 2 * np.pi)
        env = np.exp(-t / dec) * (1.0 - np.exp(-t / 0.0012))
        s = soft_sat(np.sin(ph) * 1.9, 2.6) * env * amp
        cleave_l += s * (1.0 if i % 2 == 0 else 0.48)
        cleave_r += s * (0.48 if i % 2 == 0 else 1.0)

    # Wide Doppler tearing fabric-of-space noise (brutal high-density rip)
    tear_env = np.exp(-t / 0.18) * (1.0 - np.exp(-t / 0.0018))
    fc_tear = 9200.0 * np.exp(-t / 0.068) + 380.0
    tear_l = soft_sat(comb_sweep(stft_sweep_bp(rng.standard_normal(n), fc_tear, q=1.35) * tear_env,
                      0.26 + 1.65 * np.clip(t / 0.30, 0, 1), feedback=0.62, wet=0.68) * 1.5, 2.2)
    tear_r = soft_sat(comb_sweep(stft_sweep_bp(rng.standard_normal(n), fc_tear * 0.93, q=1.35) * tear_env,
                      0.31 + 1.58 * np.clip(t / 0.30, 0, 1), feedback=0.62, wet=0.68) * 1.5, 2.2)

    # 4) Fractured space-time dry glass crackles in tail (short brittle ticks, zero musical chime)
    shard_l = np.zeros(n)
    shard_r = np.zeros(n)
    for k in range(34):
        pos = int((0.06 + rng.uniform(0.0, 0.90) ** 1.45) * SR)
        d_sh = int(rng.uniform(0.004, 0.016) * SR)
        if pos + d_sh >= n:
            continue
        st = np.arange(d_sh) / SR
        crackle = hp(rng.standard_normal(d_sh), rng.uniform(3200.0, 7500.0), 2)
        crackle *= np.exp(-st / (d_sh / SR / 4.8)) * rng.uniform(0.06, 0.18) * np.exp(-(pos / SR) / 0.48)
        pan = rng.uniform(0.1, 0.9)
        shard_l[pos:pos + d_sh] += crackle * (1.0 - pan)
        shard_r[pos:pos + d_sh] += crackle * pan

    L = snap_l + crack_chirp + drop * 1.05 + cleave_l * 0.56 + tear_l * 0.88 + shard_l
    R = snap_r + crack_chirp + drop * 1.05 + cleave_r * 0.56 + tear_r * 0.88 + shard_r
    stereo = stereo_reverb(np.stack([L, R]), decay_sec=0.88, lp_hz=4600.0, wet=0.34, seed=41)
    return env_fade(soft_sat(stereo, 1.42), atk_ms=0.5, rel_ms=95.0)


def build_blood_charge():
    """0.43s hyper-pressurized blood compression: violent hydraulic nozzle hiss + viscous fluid churn."""
    dur = 0.43
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(505)
    cut_at = 0.415
    u = np.clip(t / cut_at, 0.0, 1.0)
    gate = np.where(t < cut_at, 1.0, np.exp(-(t - cut_at) / 0.004))

    # 1) Viscous compressed-liquid squelch (noise-excited formant sweep, organic wet texture, zero cartoon bloop)
    churn_raw = rng.standard_normal(n)
    chop = np.maximum(0.0, lp(rng.standard_normal(n), 85.0, 2)) ** 1.6
    fc_wet1 = 340.0 * ((1950.0 / 340.0) ** (u ** 1.5))
    fc_wet2 = 980.0 * ((4400.0 / 980.0) ** (u ** 1.7))
    wet = (stft_sweep_bp(churn_raw * (0.35 + 1.4 * chop), fc_wet1, q=3.6) * 0.80
           + stft_sweep_bp(churn_raw * (0.45 + 1.2 * chop), fc_wet2, q=2.8) * 0.58) * (0.18 + 0.82 * (u ** 1.4)) * gate

    # 2) 60,000 PSI pressurized nozzle hiss rising rapidly to boiling tension
    hiss_raw = hp(rng.standard_normal(n), 900.0, 2)
    fc_hiss = 1900.0 * ((9200.0 / 1900.0) ** (u ** 1.55))
    hiss = stft_sweep_bp(hiss_raw, fc_hiss, q=2.4) * (0.10 + 0.90 * (u ** 2.0)) * gate
    hiss *= (0.72 + 0.28 * np.tanh(lp(rng.standard_normal(n), 110.0, 2) * 2.4))

    # 3) Visceral hydraulic chamber squeeze (deep pressurized rumble)
    sq_f = 74.0 + 106.0 * (u ** 1.9)
    sq = soft_sat((np.sin(2.0 * np.pi * np.cumsum(sq_f) / SR)
                   + 0.4 * np.sin(2.0 * np.pi * np.cumsum(sq_f * 1.5) / SR)) * 1.4, 2.1) * (u ** 1.4) * gate * 0.44

    # 4) Crisp pressurized valve-lock snap right at 0.412s
    ct = t - 0.410
    click = np.where((ct >= 0) & (ct < 0.014), np.exp(-ct / 0.0025), 0.0) * bp(rng.standard_normal(n), 4100.0, 1.3) * 0.72

    mono = wet * 0.72 + hiss * 0.88 + sq + click
    stereo = env_fade(np.stack([mono, mono]), atk_ms=10.0, rel_ms=6.0)
    return soft_sat(stereo, 1.48)


def build_blood_fire():
    """0.54s supersonic Piercing Blood: Mach-cone crack + razor pressurized hydro-jet + wet mist hiss."""
    dur = 0.54
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(606)

    # 1) 0-8ms Supersonic Mach-cone whip-crack (sharp shockwave breaking sound barrier)
    mach_env = np.exp(-t / 0.0040)
    mach_chirp = np.sin(2.0 * np.pi * np.cumsum(6800.0 * np.exp(-t / 0.0042) + 480.0) / SR)
    mach_n = hp(rng.standard_normal(n), 1600.0, 2)
    mach = soft_sat((mach_n * 1.45 + mach_chirp * 0.90) * mach_env, 3.4) * 0.95

    # 2) Hydraulic recoil pressure-pop (snappy punchy release)
    pop_f = 245.0 * np.exp(-t / 0.022) + 52.0
    pop = soft_sat(np.sin(2.0 * np.pi * np.cumsum(pop_f) / SR) * np.exp(-t / 0.052) * 1.9, 2.3) * 0.70

    # 3) High-pressure hydro-cutter waterjet lance (dense rushing liquid + sizzling mist, zero cartoon plinks)
    jet_env = (1.0 - np.exp(-t / 0.0020)) * np.exp(-t / 0.155)
    fc_j1 = 5600.0 * np.exp(-t / 0.095) + 1750.0
    fc_j2 = 11200.0 * np.exp(-t / 0.13) + 4800.0
    fc_wet = 1650.0 * np.exp(-t / 0.14) + 580.0
    # Fast stochastic cavitation spray modulation
    turb_l = 0.50 + 0.50 * np.tanh(bp(rng.standard_normal(n), 125.0, 0.8) * 3.2)
    turb_r = 0.50 + 0.50 * np.tanh(bp(rng.standard_normal(n), 125.0, 0.8) * 3.2)
    raw_l = rng.standard_normal(n)
    raw_r = rng.standard_normal(n)
    jet_l = (stft_sweep_bp(raw_l, fc_j1, q=1.9) * 0.82
             + stft_sweep_bp(raw_l, fc_j2, q=1.4) * 0.66
             + stft_sweep_bp(raw_l, fc_wet, q=2.5) * 0.45) * jet_env * turb_l
    jet_r = (stft_sweep_bp(raw_r, fc_j1 * 1.03, q=1.9) * 0.82
             + stft_sweep_bp(raw_r, fc_j2 * 0.97, q=1.4) * 0.66
             + stft_sweep_bp(raw_r, fc_wet * 1.04, q=2.5) * 0.45) * jet_env * turb_r

    # 4) Fine high-pressure atomized spray bursts (broadband wet splatter, no sine tones)
    spray_l = np.zeros(n)
    spray_r = np.zeros(n)
    for k in range(38):
        pos = int((0.008 + (rng.uniform(0.0, 1.0) ** 1.6) * 0.36) * SR)
        dlen = max(24, int(rng.uniform(0.004, 0.015) * SR))
        if pos + dlen >= n:
            continue
        st = np.arange(dlen) / SR
        sp = bp(rng.standard_normal(dlen), rng.uniform(2200.0, 8200.0), 1.4)
        sp *= np.exp(-st / (dlen / SR / 3.8)) * rng.uniform(0.10, 0.28) * np.exp(-(pos / SR) / 0.18)
        pan = rng.uniform(0.15, 0.85)
        spray_l[pos:pos + dlen] += sp * (1.0 - pan)
        spray_r[pos:pos + dlen] += sp * pan

    L = mach + pop + jet_l * 0.92 + spray_l * 0.90
    R = mach + pop + jet_r * 0.92 + spray_r * 0.90
    stereo = stereo_reverb(np.stack([L, R]), decay_sec=0.26, lp_hz=6200.0, wet=0.16, seed=61)
    return env_fade(soft_sat(stereo, 1.50), atk_ms=0.4, rel_ms=35.0)


def build_infinity_block():
    """0.39s Gojo Limitless/Infinity arrest: gravitational vacuum stop + dense air-wall damp + cold refraction."""
    dur = 0.39
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(707)

    # 1) Deep Limitless vacuum-arrest thump (same acoustic family as Gojo Blue, heavy & immovable)
    thump_f = 38.0 + 96.0 * np.exp(-t / 0.014)
    thump_env = (1.0 - np.exp(-t / 0.0018)) * np.exp(-t / 0.068)
    thump = soft_sat(np.sin(2.0 * np.pi * np.cumsum(thump_f) / SR) * 1.45, 1.85) * thump_env * 0.92

    # 2) Frozen space-pressure wall hum (dark, warm, slightly beating low-mid spatial pocket, zero chime)
    pocket_env = (1.0 - np.exp(-t / 0.008)) * np.exp(-t / 0.135)
    p_l = (np.sin(2.0 * np.pi * 88.0 * t) * 0.55 + np.sin(2.0 * np.pi * 131.0 * t) * 0.25) * pocket_env * 0.38
    p_r = (np.sin(2.0 * np.pi * 89.8 * t + 0.6) * 0.55 + np.sin(2.0 * np.pi * 129.6 * t) * 0.25) * pocket_env * 0.38

    # 3) Dense kinetic air-brake hush (incoming slash momentum swallowed instantly into dead space)
    brake_env = (1.0 - np.exp(-t / 0.0015)) * np.exp(-t / 0.062)
    fc_brake = 2900.0 * np.exp(-t / 0.026) + 220.0
    brake_l = stft_sweep_bp(make_pink(rng, n), fc_brake, q=1.55) * brake_env * 0.86
    brake_r = stft_sweep_bp(make_pink(rng, n), fc_brake * 1.04, q=1.55) * brake_env * 0.86
    # Subtle metallic-glass spatial comb ripple (gives "invisible barrier ripple" without musical chime)
    ripple_l = comb_sweep(brake_l, 0.42 + 0.32 * np.clip(t / 0.14, 0, 1), feedback=0.42, wet=0.45)
    ripple_r = comb_sweep(brake_r, 0.46 + 0.30 * np.clip(t / 0.14, 0, 1), feedback=0.42, wet=0.45)

    # 4) Ultra-subtle cold spatial air-refraction tail (filtered crystalline breath, NOT bell tones)
    refract_env = (1.0 - np.exp(-t / 0.012)) * np.exp(-t / 0.11)
    refract_l = bp(rng.standard_normal(n), 3600.0, 4.5) * refract_env * 0.18
    refract_r = bp(rng.standard_normal(n), 4150.0, 4.5) * refract_env * 0.18

    # 5) Dry frozen-boundary contact snap (0-4ms tight crisp stop right when slash hits Infinity)
    snap_env = np.exp(-t / 0.0028)
    snap = soft_sat(bp(rng.standard_normal(n), 2100.0, 1.2) * snap_env * 1.6, 2.0) * 0.54

    L = thump + p_l + ripple_l * 0.90 + refract_l + snap
    R = thump + p_r + ripple_r * 0.90 + refract_r + snap
    stereo = stereo_reverb(np.stack([L, R]), decay_sec=0.28, lp_hz=3600.0, wet=0.20, seed=71)
    return env_fade(soft_sat(stereo, 1.32), atk_ms=0.4, rel_ms=30.0)


def main():
    jobs = [
        ("sukuna_dismantle_charge.wav", build_dismantle_charge),
        ("sukuna_dismantle.wav", build_dismantle),
        ("sukuna_space_charge.wav", build_space_charge),
        ("sukuna_space_slash.wav", build_space_slash),
        ("sukuna_blood_charge.wav", build_blood_charge),
        ("sukuna_blood_fire.wav", build_blood_fire),
        ("gojo_infinity_block.wav", build_infinity_block),
    ]
    for name, fn in jobs:
        out = OUT_DIR / name
        wav = fn()
        save_wav24(out, wav)
        print(f"Generated {out.name}: {wav.shape[1] / SR:.3f}s")


if __name__ == "__main__":
    main()
