"""Checks on the F3 results before they are shown in the application, and export of the data it plays.

Writes results/f3/summary.json (numbers), app data src/data/experiments.json. Usage: python sim/verify_f3.py
"""
import json
import numpy as np
from of import ROOT, tower_radius

OUT = ROOT / "results" / "f3"
index = json.loads((OUT / "index.json").read_text())
REVS, SPR, RPM = index["revs"], index["samples_per_rev"], index["rpm"]
HUB_RADIUS = 2.06240883
cases = {c["key"]: c for c in index["cases"]}
data = {k: dict(np.load(OUT / f"{k}.npz")) for k in cases}
checks = []

def key(point="9", shear=0.2, tower=True, gravity=True, imbalance=False, flex=False):
    return f"v{point}_s{shear:+.1f}_t{int(tower)}_g{int(gravity)}_m{int(imbalance)}_f{int(flex)}"

def check(name, ok, detail):
    checks.append({"check": name, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + " - " + detail)

def harmonics(x, n=12):
    """Amplitude of 0P..nP."""
    s = np.abs(np.fft.rfft(x)) / len(x)
    s[1:] *= 2
    return s[::REVS][:n + 1]

def per_rev(d, x):
    """One revolution of x as a function of blade-1 azimuth (0 = blade 1 up)."""
    az = d["Azimuth"] % 360
    order = np.argsort(az)
    return np.interp(np.arange(SPR) * 360 / SPR, az[order], x[order], period=360)

CONE = np.radians(-4.0)   # PreCone of the model

def fixed_frame(d):
    """Hub tilt (y) and yaw (z) moments in the non-rotating shaft frame, from the three blade roots.
    Coned blade axes i1 (near downwind), i2 (tangential), i3 (pitch axis); root at HubRad along i3:
    M = (Mxc - R Fyc) i1 + (Myc + R Fxc) i2 + Mzc i3, then projected for each blade azimuth."""
    tilt = yaw = 0
    for i in (1, 2, 3):
        a = np.radians(d["Azimuth"]) + (i - 1) * 2 * np.pi / 3
        m1 = d[f"RootMxc{i}"] - HUB_RADIUS * d[f"RootFyc{i}"]
        m2 = d[f"RootMyc{i}"] + HUB_RADIUS * d[f"RootFxc{i}"]
        cross = m1 * np.sin(CONE) - d[f"RootMzc{i}"] * np.cos(CONE)
        tilt = tilt + m2 * np.cos(a) + cross * np.sin(a)
        yaw = yaw + m2 * np.sin(a) - cross * np.cos(a)
    return tilt, yaw

worst = max(c["drift"] for c in cases.values())
check("periodic steady state", worst < 0.05, f"largest change between the last two windows {100 * worst:.1f} %")

# E5: Coleman reconstruction against the moment OpenFAST computes on the non-rotating shaft
for k in (key(shear=0.2), key(shear=-0.2), key(point="15", shear=0.4)):
    d = data[k]
    tilt, yaw = fixed_frame(d)
    for name, own, ref in (("tilt", tilt, d["LSSTipMys"]), ("yaw", yaw, d["LSSTipMzs"])):
        rms = float(np.sqrt(np.mean((own - ref) ** 2)))
        scale = max(float(np.sqrt(np.mean(ref ** 2))), 500.0)
        check(f"{name} from blade roots ({k})", rms < 0.1 * scale,
              f"mean {own.mean():.0f} vs OpenFAST {ref.mean():.0f} kNm, rms difference {100 * rms / scale:.1f} %")

# E4: what survives in the fixed frame
d = data[key(shear=0.2)]
blade, fixed = harmonics(d["RootMyc1"]), harmonics(d["LSSTipMys"])
check("blade root has 1P", blade[1] > 5 * blade[3], f"1P {blade[1]:.0f}, 3P {blade[3]:.0f} kNm")
check("shaft tilt has 3P, not 1P, with identical blades", fixed[3] > 5 * max(fixed[1], fixed[2]), f"1P {fixed[1]:.0f}, 2P {fixed[2]:.0f}, 3P {fixed[3]:.0f} kNm")
m = harmonics(data[key(shear=0.2, imbalance=True)]["LSSTipMys"])
check("heavier blade brings 1P to the shaft", m[1] > 3 * fixed[1], f"1P {fixed[1]:.0f} -> {m[1]:.0f} kNm")
edge_g, edge_0 = harmonics(d["RootMxc1"])[1], harmonics(data[key(shear=0.2, gravity=False)]["RootMxc1"])[1]
check("edgewise 1P comes from gravity", edge_g > 5 * edge_0, f"{edge_g:.0f} kNm with gravity, {edge_0:.0f} without")

# E2: shear and negative shear
radius = tower_radius()
shear = {}
for p in ("9", "15"):
    for s in (-0.2, 0.0, 0.2, 0.4):
        d = data[key(point=p, shear=s)]
        clr = per_rev(d, d["TipClrnc1"])
        root = per_rev(d, d["RootMyc1"])
        near = clr[SPR // 3: 2 * SPR // 3]
        shear[f"{p}_{s:+.1f}"] = {"min_clearance_m": float(near.min() - radius), "root_1P_kNm": float(harmonics(d["RootMyc1"])[1]),
                                  "root_at_bottom_kNm": float(root[SPR // 2]), "root_at_top_kNm": float(root[0]),
                                  "tilt_mean_kNm": float(d["LSSTipMys"].mean())}
    a, b = shear[f"{p}_-0.2"], shear[f"{p}_+0.2"]
    check(f"negative shear loads the blade more at the bottom ({p} m/s)", a["root_at_bottom_kNm"] > b["root_at_bottom_kNm"],
          f"{a['root_at_bottom_kNm']:.0f} vs {b['root_at_bottom_kNm']:.0f} kNm")
    check(f"negative shear reduces clearance ({p} m/s)", a["min_clearance_m"] < b["min_clearance_m"],
          f"{a['min_clearance_m']:.2f} vs {b['min_clearance_m']:.2f} m")

# E3: tower
tower = {}
for f in (False, True):
    on, off = data[key(shear=0.0, tower=True, flex=f)], data[key(shear=0.0, tower=False, flex=f)]
    a, b = per_rev(on, on["RootMyc1"]), per_rev(off, off["RootMyc1"])
    psi = int(np.argmax(np.abs(a - b))) * 360 / SPR
    tower[f"flex{int(f)}"] = {"root_dip_kNm": float((a - b).min()), "azimuth_deg": psi,
                              "thrust_3P_on_kN": float(harmonics(on["RotThrust"])[3]), "thrust_3P_off_kN": float(harmonics(off["RotThrust"])[3])}
    if f:
        tower["tower_base_3P_kNm"] = [float(harmonics(x["TwrBsMyt"])[3]) for x in (on, off)]
check("tower effect is a dip when the blade passes the tower", 160 < tower["flex0"]["azimuth_deg"] < 230 and tower["flex0"]["root_dip_kNm"] < 0,
      f"{tower['flex0']['root_dip_kNm']:.0f} kNm at {tower['flex0']['azimuth_deg']:.0f} deg")
check("tower effect raises 3P thrust", tower["flex0"]["thrust_3P_on_kN"] > tower["flex0"]["thrust_3P_off_kN"],
      f"{tower['flex0']['thrust_3P_off_kN']:.1f} -> {tower['flex0']['thrust_3P_on_kN']:.1f} kN")

# export for the application
def r(x):
    return [float(f"{v:.5g}") for v in x]

CHANNELS = ["RootMyc1", "RootMyc2", "RootMyc3", "RootMxc1", "OoPDefl1", "OoPDefl2", "OoPDefl3", "TipClrnc1",
            "LSSTipMys", "LSSTipMzs", "TwrBsMyt", "RotThrust", "RtFldPwr", "TTDspFA"]
app = {"rpm": RPM, "samples": SPR, "towerRadius": radius, "hubRadius": HUB_RADIUS, "cases": {}}
for k, c in cases.items():
    d = data[k]
    tilt, yaw = fixed_frame(d)
    series = {n: d[n] for n in CHANNELS if n in d}
    series["RootFxc1"], series["RootFxc2"], series["RootFxc3"] = (d[f"RootFxc{i}"] for i in (1, 2, 3))
    series["tiltFromBlades"], series["yawFromBlades"] = tilt, yaw
    app["cases"][k] = {"wind": c["wind"], "series": {n: r(per_rev(d, x)) for n, x in series.items()},
                       "harm": {n: r(harmonics(x)) for n, x in series.items()}}
(ROOT / "src" / "data").mkdir(exist_ok=True)
(ROOT / "src" / "data" / "experiments.json").write_text(json.dumps(app, separators=(",", ":")))
(OUT / "summary.json").write_text(json.dumps({"checks": checks, "shear": shear, "tower": tower, "tower_radius_m": radius}, indent=1))
print(f"{sum(c['ok'] for c in checks)}/{len(checks)} checks passed")
