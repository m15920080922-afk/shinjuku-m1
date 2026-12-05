import argparse
from array import array
import json
import math
from pathlib import Path
import shutil
import subprocess
import wave


ASSETS = (
    ("hollow_purple_unlimited.wav", "sfx_purple_unlimited", 2, "112k"),
    ("../sfx_candidates/red_v1_aircannon.wav", "sfx_gojo_red", 1, "96k"),
    ("../sfx_candidates/blue_v2_snappy.wav", "sfx_blue_dash", 1, "96k"),
    ("../sfx_candidates/blue_v3_vortex.wav", "sfx_blue_orb", 1, "96k"),
    ("../sfx_candidates/blue_v1_implosion.wav", "sfx_blue_chant_bed", 1, "80k"),
    ("黑闪-电弧声.flac", "sfx_blackflash_arc", 1, "80k"),
    ("黑闪-雷鸣声.flac", "sfx_blackflash_thunder", 2, "112k"),
    ("领域结界碎裂.flac", "sfx_domain_shatter", 2, "112k"),
    ("拳击.flac", "sfx_punch", 1, "80k"),
    ("../sfx_candidates/sukuna_dismantle_charge.wav", "sfx_sukuna_dismantle_charge", 1, "80k"),
    ("../sfx_candidates/sukuna_dismantle.wav", "sfx_sukuna_dismantle", 2, "96k"),
    ("../sfx_candidates/sukuna_space_charge.wav", "sfx_sukuna_space_charge", 2, "96k"),
    ("../sfx_candidates/sukuna_space_slash.wav", "sfx_sukuna_space_slash", 2, "112k"),
    ("../sfx_candidates/sukuna_blood_charge.wav", "sfx_sukuna_blood_charge", 1, "112k"),
    ("../sfx_candidates/sukuna_blood_fire.wav", "sfx_sukuna_blood_fire", 2, "96k"),
    ("../sfx_candidates/gojo_infinity_block.wav", "sfx_gojo_infinity", 2, "96k"),
    ("../sfx_candidates/melee_swing_gojo.wav", "sfx_gojo_swing", 1, "80k"),
    ("../sfx_candidates/melee_swing_sukuna.wav", "sfx_sukuna_swing", 1, "80k"),
    ("../sfx_candidates/melee_hit_gojo.wav", "sfx_gojo_hit", 2, "112k"),
    ("../sfx_candidates/melee_hit_sukuna.wav", "sfx_sukuna_hit", 2, "96k"),
    ("../sfx_candidates/melee_parry_gojo.wav", "sfx_gojo_parry", 2, "96k"),
    ("../sfx_candidates/melee_guard_sukuna.wav", "sfx_sukuna_guard", 2, "96k"),
    ("../sfx_candidates/melee_guard_break.wav", "sfx_sukuna_guard_break", 2, "96k"),
    ("../sfx_candidates/gojo_simple_domain.wav", "sfx_gojo_simple_domain", 2, "96k"),
    ("../sfx_candidates/mahoraga_wheel.wav", "sfx_mahoraga_wheel", 2, "96k"),
    ("../sfx_candidates/mahoraga_wheel_break.wav", "sfx_mahoraga_wheel_break", 2, "112k"),
    ("../sfx_candidates/sukuna_domain_amp.wav", "sfx_sukuna_amp", 2, "96k"),
    ("../sfx_candidates/sukuna_dash.wav", "sfx_sukuna_dash", 2, "128k"),
)
EXACT_TIMING_KEYS = {
    "sfx_sukuna_dismantle_charge",
    "sfx_sukuna_space_charge",
    "sfx_sukuna_blood_charge",
}
RATE = 44100
WINDOW = round(RATE * .020)
HOP = round(RATE * .001)
EDGE_TRIM = "silenceremove=start_periods=1:start_threshold=-52dB:detection=peak:window=0.001"


def run(*args, data=None):
    return subprocess.run(args, input=data, stdout=subprocess.PIPE, check=True).stdout


def pcm_metrics(pcm, channels):
    samples = array("f")
    samples.frombytes(pcm)
    prefix = [0.0]
    peak = 0.0
    for index in range(0, len(samples), channels):
        frame = samples[index:index + channels]
        peak = max(peak, max(map(abs, frame)))
        prefix.append(prefix[-1] + sum(value ** 2 for value in frame) / channels)
    return prefix, peak


def rms(prefix, start, end):
    return math.sqrt(max(0, prefix[end] - prefix[start]) / (end - start))


def crossfade_loop(pcm):
    mono = array("f")
    mono.frombytes(pcm)
    overlap = round(RATE * .09)
    loop = mono[overlap:-overlap]
    for i in range(overlap):
        mix = (i + 1) / overlap
        loop.append(mono[-overlap + i] * (1 - mix) + mono[i] * mix)
    return loop.tobytes()


def probe_source(ffprobe, source):
    if shutil.which(ffprobe) or Path(ffprobe).is_file():
        return json.loads(run(ffprobe, "-v", "error", "-select_streams", "a:0",
                              "-show_entries", "stream=sample_rate,channels,duration", "-of", "json", str(source)))["streams"][0]
    if source.suffix.lower() == ".wav":
        with wave.open(str(source), "rb") as wf:
            return {"sample_rate": str(wf.getframerate()), "channels": wf.getnchannels(),
                    "duration": f"{wf.getnframes() / wf.getframerate():.6f}"}
    return {}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--ffprobe", default="ffprobe")
    parser.add_argument("--only", nargs="*", help="Only encode matching asset keys")
    args = parser.parse_args()
    raw = Path(__file__).resolve().parents[1] / "raw_assets" / "sfx"
    encoded = raw / "encoded"
    encoded.mkdir(exist_ok=True)
    selected = set(args.only) if args.only else None
    report = []
    for name, key, channels, bitrate in ASSETS:
        if selected and key not in selected:
            continue
        source = (raw / name).resolve()
        probe = probe_source(args.ffprobe, source)
        filters = "anull" if key in EXACT_TIMING_KEYS else EDGE_TRIM
        if key == "sfx_blue_dash":
            filters += ",atrim=duration=0.34,afade=t=out:st=0.295:d=0.045"
        elif key in ("sfx_purple_unlimited", "sfx_blackflash_arc", "sfx_blackflash_thunder", "sfx_domain_shatter", "sfx_punch"):
            filters += f",areverse,{EDGE_TRIM},areverse"
        pcm = run(args.ffmpeg, "-v", "error", "-i", str(source), "-map", "0:a:0",
                  "-af", filters, "-ac", str(channels),
                  "-ar", str(RATE), "-c:a", "pcm_f32le", "-f", "f32le", "pipe:1")
        if key == "sfx_blue_chant_bed":
            pcm = crossfade_loop(pcm)
        energy, peak = pcm_metrics(pcm, channels)
        samples = len(energy) - 1
        windows = [rms(energy, start, start + WINDOW) for start in range(0, samples - WINDOW + 1, WINDOW)]
        threshold = max(windows) * .1
        active = sorted(value for value in windows if value >= threshold)
        level = active[round((len(active) - 1) * .8)]
        gain = min(10 ** (-18 / 20) / level, 10 ** (-3 / 20) / peak)
        target = encoded / f"{key}.mp3"
        pending = target.with_suffix(".mp3.tmp")
        with pending.open("wb") as output:
            subprocess.run((args.ffmpeg, "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", str(channels),
                            "-i", "pipe:0", "-af", f"volume={gain:.9f}", "-c:a", "libmp3lame",
                            "-b:a", bitrate, "-f", "mp3", "-fd", "1", "fd:"),
                           input=pcm, stdout=output, check=True)
        pending.replace(target)
        decoded = run(args.ffmpeg, "-v", "error", "-i", str(target), "-f", "f32le", "pipe:1")
        decoded_energy, decoded_peak = pcm_metrics(decoded, channels)
        row = {"file": source.name, "source": probe, "trimmedSeconds": samples / RATE, "channels": channels,
               "bitrate": bitrate, "bytes": target.stat().st_size, "peakDbfs": round(20 * math.log10(decoded_peak), 2)}
        if key == "sfx_purple_unlimited":
            # Compare adjacent 20 ms RMS windows at 1 ms steps, outside the opening and ending 10%.
            search = range(max(WINDOW, round(samples * .1)), min(samples - WINDOW, round(samples * .9)), HOP)
            def rise(center, prefix):
                return rms(prefix, center, center + WINDOW) - rms(prefix, center - WINDOW, center)

            center = max(search, key=lambda frame: rise(frame, energy))
            decoded_center = max(search, key=lambda frame: rise(frame, decoded_energy))
            timing = {"peakSec": round(center / RATE, 6), "durationSec": round(samples / RATE, 6)}
            (encoded / "purple-timing.json").write_text(json.dumps(timing, indent=2) + "\n", encoding="utf-8")
            row.update(timing, decodedPeakSec=round(decoded_center / RATE, 6), rmsRise=round(rise(center, energy), 6))
        report.append(row)
    print(json.dumps(report, indent=2, ensure_ascii=True))


if __name__ == "__main__":
    main()
