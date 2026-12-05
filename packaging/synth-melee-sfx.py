import importlib.util
from pathlib import Path
import numpy as np

# Reuse DSP primitives from synth-sukuna-sfx.py
_dsp_path = Path(__file__).with_name("synth-sukuna-sfx.py")
_spec = importlib.util.spec_from_file_location("sukuna_dsp", _dsp_path)
dsp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dsp)

SR = dsp.SR
OUT_DIR = dsp.OUT_DIR


def build_gojo_swing():
    """0.22s nimble Gojo Blue-infused melee whip-whoosh."""
    dur = 0.22
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(801)

    # Fast crisp cloth/air whip peaking at 0.055s
    peak = 0.055
    env = np.where(t < peak, (t / peak) ** 1.4, np.exp(-(t - peak) / 0.042))
    fc1 = 480.0 + 2600.0 * np.exp(-((t - peak) / 0.048) ** 2)
    fc2 = 1600.0 + 3800.0 * np.exp(-((t - peak) / 0.035) ** 2)
    raw = dsp.make_pink(rng, n)
    whip = (dsp.stft_sweep_bp(raw, fc1, q=1.7) * 0.85
            + dsp.stft_sweep_bp(rng.standard_normal(n), fc2, q=2.1) * 0.45) * env

    # Subtle Blue spatial pull-flick right at apex (tiny vacuum flick)
    pull_f = 140.0 + 180.0 * np.exp(-((t - peak) / 0.025) ** 2)
    pull = np.sin(2.0 * np.pi * np.cumsum(pull_f) / SR) * np.exp(-((t - peak) / 0.024) ** 2) * 0.13

    mono = whip * 0.88 + pull
    return dsp.env_fade(dsp.soft_sat(np.stack([mono, mono]), 1.28), atk_ms=3.0, rel_ms=18.0)


def build_sukuna_swing():
    """0.24s heavy menacing Sukuna heavyweight fist-cleave whoosh."""
    dur = 0.24
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(802)

    # Heavier, lower, brutal air displacement peaking at 0.068s
    peak = 0.068
    env = np.where(t < peak, (t / peak) ** 1.5, np.exp(-(t - peak) / 0.052))
    fc_low = 260.0 + 1250.0 * np.exp(-((t - peak) / 0.058) ** 2)
    fc_edge = 950.0 + 2400.0 * np.exp(-((t - peak) / 0.036) ** 2)
    raw = dsp.make_pink(rng, n)
    whoosh = (dsp.stft_sweep_bp(raw, fc_low, q=1.5) * 0.95
              + dsp.stft_sweep_bp(rng.standard_normal(n), fc_edge, q=1.8) * 0.50) * env

    # Dark heavy Amplification pressure gust
    gust_f = 95.0 + 75.0 * np.exp(-((t - peak) / 0.042) ** 2)
    gust = dsp.soft_sat(np.sin(2.0 * np.pi * np.cumsum(gust_f) / SR) * 1.4, 1.9) * np.exp(-((t - peak) / 0.045) ** 2) * 0.34

    mono = whoosh * 0.86 + gust
    return dsp.env_fade(dsp.soft_sat(np.stack([mono, mono]), 1.38), atk_ms=3.5, rel_ms=22.0)


def build_gojo_hit():
    """0.34s Gojo Blue-infused martial-arts strike: crisp kinetic snap + Blue vacuum-compression punch."""
    dur = 0.34
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(803)

    # 1) 0-5ms hyper-snappy flesh/air crack transient
    crack_env = np.exp(-t / 0.0042)
    crack = dsp.soft_sat(dsp.bp(rng.standard_normal(n), 2800.0, 1.1) * crack_env * 2.1, 2.6) * 0.84

    # 2) Tight Blue-infused kinetic punch body (fast inward-pull feel -> snappy bass punch 220->48Hz)
    punch_f = 48.0 + 175.0 * np.exp(-t / 0.018)
    punch_env = (1.0 - np.exp(-t / 0.0012)) * np.exp(-t / 0.068)
    punch = dsp.soft_sat(np.sin(2.0 * np.pi * np.cumsum(punch_f) / SR) * 1.6, 2.0) * punch_env * 0.94

    # 3) Signature Blue-infused air-pocket collapse whoosh (gives Gojo's punches unmistakable Limitless pull-pop!)
    pop_env = (1.0 - np.exp(-t / 0.003)) * np.exp(-t / 0.082)
    fc_pop = 1950.0 * np.exp(-t / 0.042) + 320.0
    pop_l = dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_pop, q=1.8) * pop_env * 0.72
    pop_r = dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_pop * 1.05, q=1.8) * pop_env * 0.72

    # 4) Dry high-velocity cloth/air shock burst
    burst = dsp.hp(rng.standard_normal(n), 3600.0, 2) * np.exp(-t / 0.016) * 0.42

    L = crack + punch + pop_l + burst
    R = crack + punch + pop_r + burst
    stereo = dsp.stereo_reverb(np.stack([L, R]), decay_sec=0.22, lp_hz=4400.0, wet=0.16, seed=83)
    return dsp.env_fade(dsp.soft_sat(stereo, 1.42), atk_ms=0.3, rel_ms=26.0)


def build_sukuna_hit():
    """0.40s brutal Sukuna Domain-Amplification heavyweight punch/slam: bone crunch + dark cursed shock."""
    dur = 0.40
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(804)

    # 1) Visceral meaty bone-crunch impact transient (mid-high crunch + sharp slap)
    crunch_env = np.exp(-t / 0.009)
    crunch_mod = 0.55 + 0.45 * np.tanh(dsp.bp(rng.standard_normal(n), 220.0, 1.0) * 3.0)
    crunch = dsp.soft_sat(dsp.bp(rng.standard_normal(n), 1850.0, 1.0) * crunch_env * crunch_mod * 2.2, 2.8) * 0.88

    # 2) Colossal heavyweight sub-thud (heavier & deeper than Gojo: 165Hz -> 34Hz with aggressive 2nd harmonic)
    thud_f = 34.0 + 132.0 * np.exp(-t / 0.026)
    thud_env = (1.0 - np.exp(-t / 0.0016)) * np.exp(-t / 0.115)
    ph = 2.0 * np.pi * np.cumsum(thud_f) / SR
    thud = dsp.soft_sat((np.sin(ph) * 1.1 + 0.42 * np.sin(2.0 * ph + 0.3)) * 1.65, 2.3) * thud_env * 0.98

    # 3) Dark cursed-amplification pressure burst (gritty low-mid roar sweeping down)
    roar_env = (1.0 - np.exp(-t / 0.004)) * np.exp(-t / 0.095)
    fc_roar = 1350.0 * np.exp(-t / 0.055) + 180.0
    roar_l = dsp.soft_sat(dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_roar, q=1.4) * roar_env * 1.6, 2.1) * 0.68
    roar_r = dsp.soft_sat(dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_roar * 0.95, q=1.4) * roar_env * 1.6, 2.1) * 0.68

    # 4) Short rubble/shock dust burst on heavy blows
    grit = dsp.bp(rng.standard_normal(n), 3200.0, 1.3) * np.exp(-t / 0.028) * 0.34

    L = crunch + thud + roar_l + grit
    R = crunch + thud + roar_r + grit
    stereo = dsp.stereo_reverb(np.stack([L, R]), decay_sec=0.28, lp_hz=3800.0, wet=0.20, seed=84)
    return dsp.env_fade(dsp.soft_sat(stereo, 1.48), atk_ms=0.3, rel_ms=30.0)


def build_gojo_parry():
    """0.26s crisp barehanded Gojo forearm parry: taut bone/wrist deflect clack + clean kinetic air-slip."""
    dur = 0.26
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(805)

    # 1) Crisp, dry, hard barehanded wrist-to-forearm deflect CLACK (2 rapid micro-contacts 7ms apart!)
    clack = np.zeros(n)
    for offset_s, amp, f_c in [(0.0, 1.0, 2350.0), (0.007, 0.58, 3150.0)]:
        dt_t = np.maximum(t - offset_s, 0.0)
        act = (t >= offset_s).astype(np.float64)
        env = act * np.exp(-dt_t / 0.0055)
        body = dsp.bp(rng.standard_normal(n), f_c, 2.2) * env
        # Tight woody/hard-tendon short damped knock (NOT metallic sword chime, NOT fleshy thud)
        knock = np.sin(2.0 * np.pi * (680.0 * np.exp(-dt_t / 0.008) + 290.0) * dt_t) * act * np.exp(-dt_t / 0.014) * 0.45
        clack += (body * 1.45 + knock) * amp
    clack = dsp.soft_sat(clack * 1.4, 2.2) * 0.92

    # 2) Clean high-speed deflection slip / force-redirection whip (light, agile, immediately says "parried!")
    slip_env = (1.0 - np.exp(-t / 0.004)) * np.exp(-t / 0.068)
    fc_slip = 1400.0 + 3400.0 * np.exp(-t / 0.032)
    slip_l = dsp.stft_sweep_bp(rng.standard_normal(n), fc_slip, q=2.2) * slip_env * 0.52
    slip_r = dsp.stft_sweep_bp(rng.standard_normal(n), fc_slip * 1.08, q=2.2) * slip_env * 0.52
    # Subtle crisp blue-spark air sheen on deflect
    sheen_l = dsp.comb_sweep(slip_l, 0.28 + 0.22 * np.clip(t / 0.10, 0, 1), feedback=0.45, wet=0.42)
    sheen_r = dsp.comb_sweep(slip_r, 0.32 + 0.20 * np.clip(t / 0.10, 0, 1), feedback=0.45, wet=0.42)

    # 3) Tight dry chest-clear thump (much tighter & lighter than taking a real hit!)
    dry_f = 95.0 + 115.0 * np.exp(-t / 0.011)
    dry = np.sin(2.0 * np.pi * np.cumsum(dry_f) / SR) * np.exp(-t / 0.026) * 0.42

    L = clack + sheen_l * 0.78 + dry
    R = clack + sheen_r * 0.78 + dry
    stereo = dsp.stereo_reverb(np.stack([L, R]), decay_sec=0.18, lp_hz=5000.0, wet=0.14, seed=85)
    return dsp.env_fade(dsp.soft_sat(stereo, 1.35), atk_ms=0.3, rel_ms=22.0)


def build_sukuna_guard():
    """0.28s rigid iron-forearm Sukuna block: dense braced double-thock + solid shock absorption."""
    dur = 0.28
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(806)

    # 1) Dense, solid braced-forearm double-thock (firm & unyielding, NOT soft/muffled pillow!)
    thock = np.zeros(n)
    for offset_s, amp, f_mid in [(0.0, 1.0, 1050.0), (0.011, 0.52, 740.0)]:
        dt_t = np.maximum(t - offset_s, 0.0)
        act = (t >= offset_s).astype(np.float64)
        snap = dsp.bp(rng.standard_normal(n), f_mid, 1.8) * act * np.exp(-dt_t / 0.0085) * 1.4
        # Tight muscular/bone braced knock around 260->145Hz
        bone_f = 145.0 + 185.0 * np.exp(-dt_t / 0.012)
        bone = np.sin(2.0 * np.pi * np.cumsum(bone_f) / SR) * act * np.exp(-dt_t / 0.028) * 0.75
        thock += (snap + bone) * amp
    thock = dsp.soft_sat(thock * 1.45, 2.1) * 0.90

    # 2) Heavy grounded stance-absorb low thud (stops cleanly, solid anchor)
    stance_f = 54.0 + 82.0 * np.exp(-t / 0.018)
    stance = dsp.soft_sat(np.sin(2.0 * np.pi * np.cumsum(stance_f) / SR) * 1.35, 1.8) * np.exp(-t / 0.056) * 0.72

    # 3) Brief gritty cursed-aura forearm friction scuff
    scuff_env = (1.0 - np.exp(-t / 0.003)) * np.exp(-t / 0.048)
    fc_scuff = 1750.0 * np.exp(-t / 0.032) + 380.0
    scuff_l = dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_scuff, q=1.5) * scuff_env * 0.48
    scuff_r = dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_scuff * 0.94, q=1.5) * scuff_env * 0.48

    L = thock + stance + scuff_l
    R = thock + stance + scuff_r
    stereo = dsp.stereo_reverb(np.stack([L, R]), decay_sec=0.19, lp_hz=3200.0, wet=0.14, seed=86)
    return dsp.env_fade(dsp.soft_sat(stereo, 1.38), atk_ms=0.3, rel_ms=24.0)


def build_sukuna_guard_break():
    """0.48s visceral posture-shatter guard break: crisp stance fracture crack + heavy stagger boom."""
    dur = 0.48
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(807)

    # 1) 0-18ms Sharp posture-shattering CRACK (layered dry fracture snap + bright splinter bursts)
    crack_env = np.exp(-t / 0.0075)
    crack = dsp.soft_sat(dsp.bp(rng.standard_normal(n), 2950.0, 1.0) * crack_env * 2.5, 3.0) * 0.94
    splinter_l = np.zeros(n)
    splinter_r = np.zeros(n)
    for k in range(18):
        pos = int((0.004 + (rng.uniform(0.0, 1.0) ** 1.5) * 0.16) * SR)
        dlen = max(20, int(rng.uniform(0.004, 0.015) * SR))
        if pos + dlen >= n:
            continue
        st = np.arange(dlen) / SR
        sp = dsp.bp(rng.standard_normal(dlen), rng.uniform(2200.0, 6800.0), 1.6)
        sp *= np.exp(-st / (dlen / SR / 4.2)) * rng.uniform(0.18, 0.42) * np.exp(-(pos / SR) / 0.11)
        pan = rng.uniform(0.15, 0.85)
        splinter_l[pos:pos + dlen] += sp * (1.0 - pan)
        splinter_r[pos:pos + dlen] += sp * pan

    # 2) Heavy blowing-open stagger shockwave punch (deep 148->36Hz drop)
    boom_f = 36.0 + 114.0 * np.exp(-t / 0.032)
    boom_env = (1.0 - np.exp(-t / 0.002)) * np.exp(-t / 0.145)
    ph = 2.0 * np.pi * np.cumsum(boom_f) / SR
    boom = dsp.soft_sat((np.sin(ph) * 1.1 + 0.38 * np.sin(2.0 * ph)) * 1.65, 2.3) * boom_env * 0.94

    # 3) Blown-apart air/aura scatter sweep
    blow_env = (1.0 - np.exp(-t / 0.004)) * np.exp(-t / 0.125)
    fc_blow = 3600.0 * np.exp(-t / 0.065) + 320.0
    blow_l = dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_blow, q=1.4) * blow_env * 0.72
    blow_r = dsp.stft_sweep_bp(dsp.make_pink(rng, n), fc_blow * 0.94, q=1.4) * blow_env * 0.72

    L = crack + splinter_l + boom + blow_l
    R = crack + splinter_r + boom + blow_r
    stereo = dsp.stereo_reverb(np.stack([L, R]), decay_sec=0.34, lp_hz=4400.0, wet=0.22, seed=87)
    return dsp.env_fade(dsp.soft_sat(stereo, 1.44), atk_ms=0.3, rel_ms=36.0)


def main():
    jobs = [
        ("melee_swing_gojo.wav", build_gojo_swing),
        ("melee_swing_sukuna.wav", build_sukuna_swing),
        ("melee_hit_gojo.wav", build_gojo_hit),
        ("melee_hit_sukuna.wav", build_sukuna_hit),
        ("melee_parry_gojo.wav", build_gojo_parry),
        ("melee_guard_sukuna.wav", build_sukuna_guard),
        ("melee_guard_break.wav", build_sukuna_guard_break),
    ]
    for name, fn in jobs:
        out = OUT_DIR / name
        wav = fn()
        dsp.save_wav24(out, wav)
        print(f"Generated {out.name}: {wav.shape[1] / SR:.3f}s")


if __name__ == "__main__":
    main()
