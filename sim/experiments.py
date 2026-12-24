"""F3 experiments (E2 shear, E3 tower, E4 harmonics, E5 rotating-to-fixed) on the 170 m model.

Constant rotor speed 8.83 rpm, flexible blades (ElastoDyn), steady sheared wind. After TRANSIENT seconds the last
REVS revolutions are resampled to SPR samples per revolution, so the harmonic nP falls exactly on FFT bin n*REVS.
Usage: python sim/experiments.py
"""
import json
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from of import ROOT, FILES, prepare, patch, outputs, run, read_out, read, write, edit
from run_cases import set_wind

RPM, REVS, SPR, TRANSIENT, DT = 8.83, 8, 128, 260.0, 0.01
PERIOD = 60.0 / RPM
OUT = ROOT / "results" / "f3"
WORK = ROOT / "cases" / "f3"
POINTS = {"9": {"wind": 9.0, "pitch": 0.0}, "15": {"wind": 15.0, "pitch": 13.27}}
BASE = {"point": "9", "shear": 0.2, "tower": True, "gravity": True, "imbalance": False, "flex_tower": False}
ED_OUT = ["Azimuth", "RotSpeed", "TipClrnc1", "OoPDefl1", "OoPDefl2", "OoPDefl3", "IPDefl1", "TTDspFA", "TTDspSS",
          "LSSTipMys", "LSSTipMzs", "TwrBsMyt", "TwrBsMxt", "YawBrMyp", "YawBrMzp", "RotThrust"]
ED_OUT += [f"Root{q}{i}" for q in ("Myc", "Mxc", "Mzc", "Fxc", "Fyc") for i in (1, 2, 3)]

def key(c):
    return (f"v{c['point']}_s{c['shear']:+.1f}_t{int(c['tower'])}_g{int(c['gravity'])}_m{int(c['imbalance'])}_f{int(c['flex_tower'])}")

def matrix():
    cases = []
    for p in POINTS:
        cases += [dict(BASE, point=p, shear=s) for s in (-0.2, 0.0, 0.2, 0.4)]                       # E2
    cases += [dict(BASE, shear=0.0, tower=t, flex_tower=f) for t in (True, False) for f in (False, True)]  # E3
    cases += [dict(BASE, shear=s, tower=t, gravity=g, imbalance=m)                                     # E4, E5
              for s in (0.0, 0.2) for t in (True, False) for g in (True, False) for m in (False, True)]
    return list({key(c): c for c in cases}.values())

def simulate(c):
    d = prepare(WORK / key(c))
    op = POINTS[c["point"]]
    total = TRANSIENT + 2 * REVS * PERIOD + 1.0
    patch(d, "fst", OutFmt='"ES18.9E3"', TMax=f"{total:.2f}", DT=DT, DT_Out=0.05, TStart=f"{TRANSIENT - 1:.1f}", Gravity=9.80665 if c["gravity"] else 0)
    flex = str(bool(c["flex_tower"]))
    patch(d, "ed", RotSpeed=RPM, GenDOF="False", YawDOF="False", DrTrDOF="False",
          TwFADOF1=flex, TwFADOF2=flex, TwSSDOF1=flex, TwSSDOF2=flex, **{f"BlPitch({i})": op["pitch"] for i in (1, 2, 3)})
    if c["imbalance"]:   # blade 1 is 2 % heavier
        write(d / "heavy_blade.dat", edit(read(d / FILES["ed_blade"]), AdjBlMs=1.02))
        patch(d, "ed", BldFile1='"heavy_blade.dat"')
    patch(d, "ad", TwrPotent=int(c["tower"]), TwrShadow=int(c["tower"]))
    set_wind(d, op["wind"], c["shear"])
    outputs(d, "ed", ED_OUT)
    outputs(d, "ad", ["RtFldPwr"])
    outputs(d, "inflow", ["Wind1VelX"])
    run(d)
    return d

def periodic(d):
    """Last REVS revolutions on a uniform grid, and the relative change from the REVS before."""
    r = read_out(d)
    t = r.pop("Time")
    r["Azimuth"] = np.degrees(np.unwrap(np.radians(r["Azimuth"])))
    end = t[-1] - 0.1
    grid = np.arange(REVS * SPR) * PERIOD / SPR + end - REVS * PERIOD
    last = {n: np.interp(grid, t, v) for n, v in r.items()}
    drift = 0.0
    for n in ("RootMyc1", "RootMxc1", "OoPDefl1", "LSSTipMys"):
        before = np.interp(grid - REVS * PERIOD, t, r[n])
        drift = max(drift, float(np.std(last[n] - before) / max(np.std(last[n]), 0.01 * abs(last[n].mean()), 1e-9)))
    return last, drift

if __name__ == "__main__":
    cases = matrix()
    print(len(cases), "cases")
    with ThreadPoolExecutor(16) as pool:
        dirs = list(pool.map(simulate, cases))
    OUT.mkdir(parents=True, exist_ok=True)
    index = []
    for c, d in zip(cases, dirs):
        data, drift = periodic(d)
        np.savez_compressed(OUT / f"{key(c)}.npz", **data)
        index.append(dict(c, key=key(c), drift=drift, **POINTS[c["point"]]))
        print(key(c), f"change between last two windows {100 * drift:.1f} %")
    (OUT / "index.json").write_text(json.dumps({"rpm": RPM, "revs": REVS, "samples_per_rev": SPR, "cases": index}, indent=1))
