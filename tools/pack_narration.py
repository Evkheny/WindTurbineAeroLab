"""Collect the recorded narration into public/narration/ (copied into dist/ by the build).

Converts to Ogg/Opus with a 0.4 s lead-in (so the first syllable is not clipped) when FFmpeg is found
(FFMPEG variable); otherwise copies the recorded files. Usage: python tools/pack_narration.py
"""
import json, os, pathlib, shutil, subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "narration"
TITLES = {"L00_welcome": "Welcome to the laboratory", "E01_stall": "1 · Airfoil and dynamic stall", "E02_shear": "2 · Shear and tip clearance",
          "E03_tower": "3 · Tower shadow and blade passing", "E04_harmonics": "4 · 1P, 3P and 6P", "E05_coleman": "5 · From blades to tilt and yaw",
          "E06_campbell": "6 · Campbell diagram and resonance", "E07_asymmetry": "7 · Imbalance, yaw error and veer",
          "E08_turbulence": "8 · Turbulence and wake", "E09_flutter": "9 · Classical flutter", "E10_edge": "10 · Edgewise vibration",
          "E11_standstill": "11 · Standstill vibration", "E12_handles": "12 · Control handles", "E13_stops": "13 · Overspeed and stops",
          "E14_nacelle": "14 · Wind at the nacelle sensor", "L99_close": "Closing"}

scenes = json.loads((ROOT / "narration" / "narration_lab.json").read_text(encoding="utf-8"))["scenes"]
ffmpeg = os.environ.get("FFMPEG") or shutil.which("ffmpeg")
if OUT.exists():
    shutil.rmtree(OUT)
OUT.mkdir(parents=True)
manifest, missing = [], []
for key, segments in scenes.items():
    meta_file = ROOT / "assets" / "audio" / key / "durations.json"
    meta = json.loads(meta_file.read_text(encoding="utf-8")) if meta_file.exists() else {}
    items = []
    for s in segments:
        m = meta.get(s["id"])
        if not m or m["text"] != s.get("say", s["text"]) or not pathlib.Path(m["file"]).exists():
            missing.append(f"{key}/{s['id']}")
            continue
        name = f"{key}_{s['id']}{'.ogg' if ffmpeg else pathlib.Path(m['file']).suffix}"
        if ffmpeg:
            subprocess.run([ffmpeg, "-v", "error", "-y", "-i", m["file"], "-af", "adelay=400:all=1", "-c:a", "libopus", "-b:a", "48k", str(OUT / name)], check=True)
        else:
            shutil.copy(m["file"], OUT / name)
        items.append({"text": s["text"], "file": name})
    manifest.append({"key": key, "title": TITLES.get(key, key), "segments": items})
(OUT / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False), encoding="utf-8")
total = sum(f.stat().st_size for f in OUT.iterdir())
print(f"{sum(len(t['segments']) for t in manifest)} segments, {total / 1e6:.1f} MB; missing: {missing or 'none'}")
