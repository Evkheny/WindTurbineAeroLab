"""Blade, tower and drivetrain data of the public 170 m OpenFAST model -> src/data/live170.json (used by the live lab).

Usage: python tools/make_live_model.py
"""
import json, re
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
M = ROOT / "models" / "aerolab170"
PRE = "IEA-10.0-198-RWT"

def lines(name): return (M / name).read_text(encoding="utf-8", errors="replace").splitlines()
def value(ls, key):
    for l in ls:
        p = l.split()
        if len(p) > 1 and p[1] == key: return float(p[0])
    raise KeyError(key)
def table(ls, first, n): return np.array([[float(v) for v in l.split()] for l in ls[first:first + n]])
def after(ls, text): return next(i for i, l in enumerate(ls) if text in l)

ed, ab, eb, et = lines("ElastoDyn.dat"), lines("AeroDyn_blade.dat"), lines("ElastoDyn_blade.dat"), lines("ElastoDyn_tower.dat")
aero = table(ab, after(ab, "BlSpn") + 2, int(value(ab, "NumBlNds")))
blade = table(eb, after(eb, "BlFract") + 2, int(value(eb, "NBlInpSt")))
tower = table(et, after(et, "HtFract") + 2, int(value(et, "NTwInpSt")))
def poly(ls, key): return [value(ls, f"{key}({k})") for k in range(2, 7)]

X = json.loads((ROOT / "src/data/airfoils.json").read_text())["airfoils"][0]["x"]

def polar(i):
    ls = lines(f"Airfoils/{PRE}_AeroDyn15_Polar_{i:02d}.dat")
    n = int(value(ls, "NumAlf"))
    t = table(ls, after(ls, "NumAlf") + 3, n)
    ua = {}
    for k in ("alpha0", "C_nalpha", "Cn1", "Cn2"):
        try: ua[k] = value(ls, k)
        except (KeyError, ValueError): ua[k] = 0.0
    return t, ua

def coords(i):
    rows = []
    for l in lines(f"Airfoils/{PRE}_AF{i:02d}_Coords.txt"):
        if l.strip().startswith("!"): continue
        try: rows.append([float(v) for v in l.split()[:2]])
        except ValueError: pass
    p = np.array([r for r in rows if len(r) == 2])[1:]   # first pair is the reference point
    p[:, 0] = (p[:, 0] - p[:, 0].min()) / np.ptp(p[:, 0])
    le = int(np.argmin(p[:, 0]))
    sides = [p[: le + 1][::-1], p[le:]]
    ys = [np.interp(X, s[np.argsort(s[:, 0], kind="stable"), 0], s[np.argsort(s[:, 0], kind="stable"), 1]) for s in sides]
    up, lo = (ys if ys[0].mean() > ys[1].mean() else ys[::-1])
    return up, lo

grid = polar(19)[0][:, 0]
R4 = lambda a, n=4: [round(float(v), n) for v in a]
stations = []
for k, row in enumerate(aero):
    t, ua = polar(int(row[6]) - 1)
    up, lo = coords(int(row[6]) - 1)
    stations.append(dict(
        span=round(row[0], 4), prebend=round(-row[1], 4), sweep=round(row[2], 4), twist=round(row[4], 4), chord=round(row[5], 4),
        pitchAxis=round(float(np.interp(row[0] / aero[-1, 0], blade[:, 0], blade[:, 1])), 4),
        alpha0=ua["alpha0"], cnAlpha=ua["C_nalpha"], cn1=ua["Cn1"], cn2=ua["Cn2"],
        cl=R4(np.interp(grid, t[:, 0], t[:, 1])), cd=R4(np.interp(grid, t[:, 0], t[:, 2]), 5), cm=R4(np.interp(grid, t[:, 0], t[:, 3])),
        tc=round(float((up - lo).max()), 4), yu=R4(up, 5), yl=R4(lo, 5)))
info = json.loads((M / "model_info.json").read_text())
base = after(ab, "BlSpn")
out = dict(
    _source="Public 170 m model in models/aerolab170, geometrically scaled from the IEA 10 MW reference turbine (Apache-2.0). Not a commercial turbine.",
    tipRad=value(ed, "TipRad"), hubRad=value(ed, "HubRad"), coneDeg=-value(ed, "PreCone(1)"), tiltDeg=-value(ed, "ShftTilt"),
    overhang=-value(ed, "OverHang"), towerHeight=value(ed, "TowerHt"), twr2shft=value(ed, "Twr2Shft"),
    hubMass=value(ed, "HubMass"), nacMass=value(ed, "NacMass"), yawBrMass=value(ed, "YawBrMass"),
    hubIner=value(ed, "HubIner"), genIner=value(ed, "GenIner"), dtSpring=value(ed, "DTTorSpr"), dtDamp=value(ed, "DTTorDmp"),
    rotorInertia=info["rotor_inertia_kgm2"], airDensity=1.225, ratedRpm=8.83, minRpm=6.6, ratedPower=7.0e6, tsrOpt=9.0,
    alpha=R4(grid, 3), stations=stations,
    blade=dict(fract=R4(blade[:, 0], 5), twist=R4(blade[:, 2]), mass=R4(blade[:, 3], 3), eiFlap=R4(blade[:, 4], 0), eiEdge=R4(blade[:, 5], 0),
               flap1=poly(eb, "BldFl1Sh"), flap2=poly(eb, "BldFl2Sh"), edge1=poly(eb, "BldEdgSh"),
               damping=[value(eb, k) / 100 for k in ("BldFlDmp1", "BldFlDmp2", "BldEdDmp1")]),
    tower=dict(fract=R4(tower[:, 0], 5), mass=R4(tower[:, 1], 2), ei=R4(tower[:, 2], 0), fa1=poly(et, "TwFAM1Sh"), ss1=poly(et, "TwSSM1Sh"), damping=0.01),
)
adyn = lines("AeroDyn.dat")
i = after(adyn, "TwrElev") if any("TwrElev" in l for l in adyn) else None
n = int(value(adyn, "NumTwrNds"))
tw = np.array([[float(v) for v in l.split()[:3]] for l in adyn[i + 2:i + 2 + n]])
out["tower"].update(elev=R4(tw[:, 0], 3), diam=R4(tw[:, 1], 4), cd=R4(tw[:, 2]))
(ROOT / "src/data/live170.json").write_text(json.dumps(out, separators=(",", ":")))
print(len(stations), "stations", [(s["span"], s["tc"], s["alpha0"], round(s["cnAlpha"], 2), s["cn1"]) for s in stations[::4]])
print("tower diameters", out["tower"]["diam"][0], out["tower"]["diam"][-1], "size", (ROOT / "src/data/live170.json").stat().st_size)
