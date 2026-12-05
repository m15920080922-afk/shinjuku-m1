import importlib.util
from pathlib import Path
import numpy as np

_dsp_path = Path(__file__).with_name("synth-sukuna-sfx.py")
_spec = importlib.util.spec_from_file_location("sukuna_dsp", _dsp_path)
dsp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dsp)

SR = dsp.SR
OUT_DIR = dsp.OUT_DIR


def build_simple_domain():
    """0.56s Gojo Simple Domain activation: stance-ring anchor + crisp expanding barrier membrane + calm protective aura."""
    dur = 0.56
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(901)

    # 1) Stance-ring anchor thump (firm martial ring lock on the ground, zero cartoon slide)
    lock_f = 54.0 + 112.0 * np.exp(-t / 0.016)
    lock_env = (1.0 - np.exp(-t / 0.002)) * np.exp(-t / 0.068)
    lock = dsp.soft_sat(np.sin(2.0 * np.pi * np.cumsum(lock_f) / SR) * 1.45, 1.8) * lock_env * 0.80

    # 2) Taut expanding barrier-ring air snap (radial membrane unfurling outward 0-220ms)
    ring_env = (1.0 - np.exp(-t / 0.003)) * np.exp(-t / 0.115)
    fc_ring = 520.0 + 2750.0 * (1.0 - np.exp(-t / 0.055)) * np.exp(-t / 0.16)
    ring_l = dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_ring, q=2.0) * ring_env * 0.78
    ring_r = dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_ring * 1.04, q=2.0) * ring_env * 0.78
    # Subtle glass-tension comb sheen (protective barrier snapping taut!)
    ring_l = dsp.comb_sweep(ring_l, 0.58 - 0.24 * np.clip(t / 0.14, 0, 1), feedback=0.46, wet=0.44)
    ring_r = dsp.comb_sweep(ring_r, 0.62 - 0.22 * np.clip(t / 0.14, 0, 1), feedback=0.46, wet=0.44)

    # 3) Crisp boundary ignition click right at 0-6ms
    snap = dsp.bp(rng.standard_normal(n), 2850.0, 1.4) * np.exp(-t / 0.0045) * 0.48

    # 4) Calm, firm protective barrier resonance (clear translucent barrier ring + soft airy veil, cuts cleanly through Shrine slashes)
    hum_env = (1.0 - np.exp(-t / 0.014)) * np.exp(-t / 0.25)
    hum_l = (np.sin(2.0 * np.pi * 293.66 * t) * 0.36
             + np.sin(2.0 * np.pi * 587.33 * t) * 0.28
             + np.sin(2.0 * np.pi * 880.0 * t) * 0.16) * hum_env * 0.34
    hum_r = (np.sin(2.0 * np.pi * 294.8 * t + 0.4) * 0.36
             + np.sin(2.0 * np.pi * 589.2 * t) * 0.28
             + np.sin(2.0 * np.pi * 882.4 * t) * 0.16) * hum_env * 0.34
    veil_l = dsp.bp(rng.standard_normal(n), 3600.0, 3.6) * hum_env * 0.20
    veil_r = dsp.bp(rng.standard_normal(n), 4150.0, 3.6) * hum_env * 0.20

    L = lock + ring_l * 0.85 + snap + hum_l + veil_l
    R = lock + ring_r * 0.85 + snap + hum_r + veil_r
    stereo = dsp.stereo_reverb(np.stack([L, R]), decay_sec=0.36, lp_hz=4600.0, wet=0.24, seed=91)
    return dsp.env_fade(dsp.soft_sat(stereo, 1.28), atk_ms=0.5, rel_ms=40.0)


def build_mahoraga_wheel():
    """0.88s iconic Mahoraga Dharma Wheel turn: heavy bronze/wood ratchet click-clunk + ominous temple bronze bell."""
    dur = 0.88
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(902)

    # 1) Mechanical heavy bronze/hardwood ratchet turn: pre-click at 0.004s ("GA-") + heavy locking clunk at 0.068s ("-KON!")
    mech_l = np.zeros(n)
    mech_r = np.zeros(n)
    for onset, weight, f_wood, f_metal in [
        (0.002, 0.52, 460.0, 2150.0),   # initial tooth engagement "GA-"
        (0.068, 1.00, 310.0, 1480.0),   # heavy detent lock "-KON!"
    ]:
        dt_t = np.maximum(t - onset, 0.0)
        act = (t >= onset).astype(np.float64)
        # Dry heavy hardwood/stone clack
        wood = dsp.bp(rng.standard_normal(n), f_wood, 2.4) * act * np.exp(-dt_t / 0.011) * 1.35
        wood_body = np.sin(2.0 * np.pi * (f_wood * 0.55 * np.exp(-dt_t / 0.014) + 115.0) * dt_t) * act * np.exp(-dt_t / 0.024) * 0.65
        # Solid cast-bronze latch impact
        metal = dsp.bp(rng.standard_normal(n), f_metal, 3.2) * act * np.exp(-dt_t / 0.009) * 1.1
        sub = np.sin(2.0 * np.pi * (52.0 + 95.0 * np.exp(-dt_t / 0.018)) * dt_t) * act * np.exp(-dt_t / 0.055) * 0.72
        hit = dsp.soft_sat((wood + wood_body + metal + sub) * 1.35, 2.0) * weight
        mech_l += hit
        mech_r += hit * (0.94 if onset < 0.02 else 1.0)

    # 2) Brief heavy bronze gear friction scrape between 0.008s and 0.072s
    scrape_env = np.where((t >= 0.008) & (t <= 0.074), np.sin(np.pi * (t - 0.008) / 0.066), 0.0)
    scrape = dsp.bp(rng.standard_normal(n), 920.0, 2.2) * scrape_env * 0.34

    # 3) Solemn dark Japanese temple bronze bell / rin-gong ring triggered at the 0.068s lock!
    bt = np.maximum(t - 0.068, 0.0)
    b_act = (t >= 0.068).astype(np.float64)
    bell_l = np.zeros(n)
    bell_r = np.zeros(n)
    # Authentic Japanese temple bronze singing-bowl / bell partial ratios (rich, dark, solemn, NOT cheap triangle beep!)
    bell_modes = [
        (246.9, 0.34, 0.42),   # fundamental deep bronze hum (B3)
        (681.5, 0.26, 0.34),   # 2.76x authentic bell overtone
        (1248.0, 0.16, 0.24),  # 5.05x shimmer
        (1992.0, 0.09, 0.14),  # 8.07x bronze bite
        (2940.0, 0.05, 0.07),  # upper transient glint
    ]
    for i, (f0, amp, dec) in enumerate(bell_modes):
        # Classic temple bell slow stereo beating (wa-wa-wa shimmer)
        beat = 1.0 + 0.003 * np.sin(2.0 * np.pi * (3.4 + i * 1.1) * bt)
        ph_l = 2.0 * np.pi * np.cumsum(np.full(n, f0) * beat) / SR
        ph_r = 2.0 * np.pi * np.cumsum(np.full(n, f0 * (1.0 + 0.0045 * ((-1) ** i))) * beat) / SR
        env = b_act * (1.0 - np.exp(-bt / 0.0035)) * np.exp(-bt / dec)
        bell_l += np.sin(ph_l) * env * amp
        bell_r += np.sin(ph_r) * env * amp

    L = mech_l * 0.90 + scrape + bell_l * 0.85
    R = mech_r * 0.90 + scrape + bell_r * 0.85
    stereo = dsp.stereo_reverb(np.stack([L, R]), decay_sec=0.58, lp_hz=3600.0, wet=0.28, seed=92)
    return dsp.env_fade(dsp.soft_sat(stereo, 1.32), atk_ms=0.5, rel_ms=65.0)


def build_mahoraga_wheel_break():
    """1.08s colossal Mahoraga shadow-emergence & domain-break wheel slam: bronze bell shockwave + deep sub-drop."""
    dur = 1.08
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(903)

    # 1) Massive metallic wheel lock-slam at 0ms + shadow rupture
    slam_f = 30.0 + 118.0 * np.exp(-t / 0.045)
    slam_env = (1.0 - np.exp(-t / 0.0025)) * np.exp(-t / 0.34)
    ph_s = 2.0 * np.pi * np.cumsum(slam_f) / SR
    slam = dsp.soft_sat((np.sin(ph_s) * 1.15 + 0.40 * np.sin(2.0 * ph_s + 0.3)) * 1.65, 2.2) * slam_env * 0.94

    # 2) Heavy bronze detent snap + shattering shadow crackle
    snap = dsp.soft_sat(dsp.bp(rng.standard_normal(n), 1850.0, 1.3) * np.exp(-t / 0.012) * 2.2, 2.6) * 0.85
    rupture_env = (1.0 - np.exp(-t / 0.004)) * np.exp(-t / 0.17)
    fc_rup = 4200.0 * np.exp(-t / 0.085) + 320.0
    rup_l = dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_rup, q=1.5) * rupture_env * 0.72
    rup_r = dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_rup * 0.94, q=1.5) * rupture_env * 0.72

    # 3) Deep ominous giant temple gong / Dharma Wheel toll (one octave deeper & heavier than normal wheel turn!)
    gong_l = np.zeros(n)
    gong_r = np.zeros(n)
    gong_modes = [
        (138.6, 0.38, 0.56),   # C#3 deep temple bronze boom
        (381.0, 0.28, 0.44),   # 2.75x heavy bronze core
        (712.0, 0.20, 0.32),   # 5.14x dark metallic swell
        (1148.0, 0.14, 0.22),  # 8.28x edge
        (1820.0, 0.09, 0.13),  # impact shimmer
    ]
    for i, (f0, amp, dec) in enumerate(gong_modes):
        wobble = 1.0 + 0.005 * np.sin(2.0 * np.pi * (2.8 + i * 0.9) * t)
        ph_l = 2.0 * np.pi * np.cumsum(np.full(n, f0) * wobble) / SR
        ph_r = 2.0 * np.pi * np.cumsum(np.full(n, f0 * (1.0 + 0.006 * ((-1) ** i))) * wobble) / SR
        env = (1.0 - np.exp(-t / 0.004)) * np.exp(-t / dec)
        gong_l += dsp.soft_sat(np.sin(ph_l) * 1.25, 1.6) * env * amp
        gong_r += dsp.soft_sat(np.sin(ph_r) * 1.25, 1.6) * env * amp

    L = slam + snap + rup_l + gong_l * 0.90
    R = slam + snap + rup_r + gong_r * 0.90
    stereo = dsp.stereo_reverb(np.stack([L, R]), decay_sec=0.72, lp_hz=3800.0, wet=0.32, seed=93)
    return dsp.env_fade(dsp.soft_sat(stereo, 1.38), atk_ms=0.5, rel_ms=80.0)


def build_sukuna_amp():
    """0.62s Sukuna Domain Amplification activation: crimson-black cursed flames igniting + heavy dark field pressure."""
    dur = 0.62
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(904)

    # 1) Dark flame-wrap ignition woof (warm pressurized fire bloom peaking around 0.055s)
    peak = 0.055
    ign_env = np.where(t < peak, (t / peak) ** 1.1, np.exp(-(t - peak) / 0.165))
    fc_fire1 = 150.0 + 780.0 * np.exp(-((t - 0.045) / 0.075) ** 2) + 180.0 * np.exp(-t / 0.25)
    fc_fire2 = 620.0 + 1950.0 * np.exp(-((t - 0.038) / 0.055) ** 2)
    # Organic flickering fire turbulence (18-55Hz flame roar modulation)
    flick_l = 0.52 + 0.48 * np.tanh(dsp.bp(rng.standard_normal(n), 32.0, 0.7) * 2.8)
    flick_r = 0.52 + 0.48 * np.tanh(dsp.bp(rng.standard_normal(n), 34.0, 0.7) * 2.8)
    raw_l = dsp.make_pink(rng, n)
    raw_r = dsp.make_pink(rng, n)
    fire_l = (dsp.stft_sweep_bp(raw_l, fc_fire1, q=1.2) * 0.95
              + dsp.stft_sweep_bp(raw_l, fc_fire2, q=1.5) * 0.52) * ign_env * flick_l
    fire_r = (dsp.stft_sweep_bp(raw_r, fc_fire1 * 0.96, q=1.2) * 0.95
              + dsp.stft_sweep_bp(raw_r, fc_fire2 * 1.04, q=1.5) * 0.52) * ign_env * flick_r

    # 2) Heavy crimson aura ignition thump (replaces sawtooth buzzer with deep cinematic pressure wave!)
    aura_f = 46.0 + 68.0 * np.exp(-t / 0.045) + 14.0 * np.sin(2.0 * np.pi * 6.0 * t) * np.exp(-t / 0.22)
    aura_env = (1.0 - np.exp(-t / 0.012)) * np.exp(-t / 0.24)
    ph = 2.0 * np.pi * np.cumsum(aura_f) / SR
    aura = dsp.soft_sat((np.sin(ph) * 1.1 + 0.36 * np.sin(2.0 * ph + 0.4) + 0.16 * np.sin(3.0 * ph)) * 1.5, 2.0) * aura_env * 0.86

    # 3) Subtle dark cursed-ember crackles licking around the body (0.02s - 0.44s)
    ember_l = np.zeros(n)
    ember_r = np.zeros(n)
    for k in range(26):
        pos = int((0.018 + (rng.uniform(0.0, 1.0) ** 1.35) * 0.42) * SR)
        dlen = max(18, int(rng.uniform(0.003, 0.010) * SR))
        if pos + dlen >= n:
            continue
        st = np.arange(dlen) / SR
        cr = dsp.bp(rng.standard_normal(dlen), rng.uniform(1800.0, 5600.0), 1.6)
        cr *= np.exp(-st / (dlen / SR / 4.2)) * rng.uniform(0.08, 0.22) * np.exp(-(pos / SR) / 0.22)
        pan = rng.uniform(0.15, 0.85)
        ember_l[pos:pos + dlen] += cr * (1.0 - pan)
        ember_r[pos:pos + dlen] += cr * pan

    L = fire_l * 0.88 + aura + ember_l
    R = fire_r * 0.88 + aura + ember_r
    stereo = dsp.stereo_reverb(np.stack([L, R]), decay_sec=0.34, lp_hz=3400.0, wet=0.22, seed=94)
    return dsp.env_fade(dsp.soft_sat(stereo, 1.40), atk_ms=4.0, rel_ms=55.0)


def build_sukuna_dash():
    """0.34s Sukuna superhuman blink/sidestep/backstep: explosive ground push-off + dark supersonic afterimage wake."""
    dur = 0.34
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(905)

    # 1) 0-22ms explosive superhuman push-off stomp (tight asphalt-cracking kick + dry grit crunch)
    stomp_f = 42.0 + 132.0 * np.exp(-t / 0.015)
    stomp_env = (1.0 - np.exp(-t / 0.0014)) * np.exp(-t / 0.044)
    stomp = dsp.soft_sat(np.sin(2.0 * np.pi * np.cumsum(stomp_f) / SR) * 1.55, 2.0) * stomp_env * 0.88
    grit = dsp.soft_sat(dsp.bp(rng.standard_normal(n), 2150.0, 1.1) * np.exp(-t / 0.011) * 1.9, 2.4) * 0.62

    # 2) Brutal low-slung supersonic air-displacement rush (fast dark Doppler whoosh, ZERO cartoon beep!)
    peak = 0.048
    rush_env = np.where(t < peak, (t / peak) ** 0.85, np.exp(-(t - peak) / 0.072))
    fc_body = 320.0 + 2150.0 * np.exp(-((t - 0.036) / 0.048) ** 2)
    fc_edge = 1100.0 + 3900.0 * np.exp(-((t - 0.024) / 0.030) ** 2)
    raw_l = dsp.make_pink(rng, n)
    raw_r = dsp.make_pink(rng, n)
    rush_l = (dsp.stft_sweep_bp(raw_l, fc_body, q=1.45) * 0.92
              + dsp.stft_sweep_bp(rng.standard_normal(n), fc_edge, q=1.8) * 0.46) * rush_env
    rush_r = (dsp.stft_sweep_bp(raw_r, fc_body * 0.96, q=1.45) * 0.92
              + dsp.stft_sweep_bp(rng.standard_normal(n), fc_edge * 1.05, q=1.8) * 0.46) * rush_env

    # 3) Subtle dark afterimage air-snap wake (short spatial tail)
    wake_env = (1.0 - np.exp(-t / 0.018)) * np.exp(-t / 0.095)
    wake_l = dsp.bp(dsp.make_pink(rng, n), 540.0, 1.4) * wake_env * 0.34
    wake_r = dsp.bp(dsp.make_pink(rng, n), 580.0, 1.4) * wake_env * 0.34

    L = stomp + grit + rush_l * 0.88 + wake_l
    R = stomp + grit + rush_r * 0.88 + wake_r
    stereo = dsp.stereo_reverb(np.stack([L, R]), decay_sec=0.22, lp_hz=3800.0, wet=0.16, seed=95)
    return dsp.env_fade(dsp.soft_sat(stereo, 1.40), atk_ms=0.4, rel_ms=26.0)


def main():
    jobs = [
        ("gojo_simple_domain.wav", build_simple_domain),
        ("mahoraga_wheel.wav", build_mahoraga_wheel),
        ("mahoraga_wheel_break.wav", build_mahoraga_wheel_break),
        ("sukuna_domain_amp.wav", build_sukuna_amp),
        ("sukuna_dash.wav", build_sukuna_dash),
    ]
    for name, fn in jobs:
        out = OUT_DIR / name
        wav = fn()
        dsp.save_wav24(out, wav)
        print(f"Generated {out.name}: {wav.shape[1] / SR:.3f}s")


if __name__ == "__main__":
    main()
