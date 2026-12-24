"""Frequencies of the 170 m model from OpenFAST linearisation.

1. Isolated rotating blades (BeamDyn and ElastoDyn), no gravity, no aerodynamics: blade Campbell diagram.
2. Parked turbine with tower and blades together, gravity on: coupled frequencies.
3. Scaling check: the same blade linearisation on the unscaled IEA 10 MW must give f170 = f198 / k
   at rotor speed rpm170 = rpm198 / k.
Usage: python sim/campbell.py
"""
import json, re
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from of import ROOT, MODEL, prepare, patch, run, read_lin

OUT = ROOT / "results" / "f2"
WORK = ROOT / "cases" / "campbell"
REF = ROOT / "models" / "_iea10_reference"
K = json.loads((MODEL / "model_info.json").read_text())["k"]

def linearise(tag, model, rpm, beamdyn, parked_coupled=False):
    d = prepare(WORK / tag, model)
    t = 1.0
    patch(d, "fst", TMax=t, DT=0.01, CompElast=2 if beamdyn else 1, CompInflow=0, CompAero=0,
          Gravity=9.81 if parked_coupled else 0, Linearize="True", CalcSteady="False", NLinTimes=1, LinTimes=t,
          LinInputs=0, LinOutputs=0, OutFmt='"ES18.9E3"')
    blade = ["FlapDOF1", "FlapDOF2", "EdgeDOF"]
    tower = ["TwFADOF1", "TwFADOF2", "TwSSDOF1", "TwSSDOF2"]
    patch(d, "ed", RotSpeed=f"{rpm:.5f}", GenDOF="False", YawDOF="False", DrTrDOF="False",
          **{n: str(not beamdyn) for n in blade}, **{n: str(parked_coupled) for n in tower})
    run(d)
    return read_lin(d / "turbine.1.lin")

def modes(A, names):
    """(frequency Hz, damping ratio, eigenvector) for each oscillating mode."""
    w, v = np.linalg.eig(A)
    keep = sorted((i for i in range(len(w)) if w[i].imag > 1e-3), key=lambda i: abs(w[i]))
    return [(abs(w[i]) / (2 * np.pi), -w[i].real / abs(w[i]), v[:, i]) for i in keep]

def family(vec, names):
    """flap / edge / torsion (or tower) from where the eigenvector lives (displacement states only)."""
    score = {}
    for x, n in zip(vec, names):
        if "First time derivative" in n:
            continue
        m = re.search(r"(tower fore-aft|tower side-to-side|flapwise|edgewise)", n)
        if m:
            key = {"tower fore-aft": "tower FA", "tower side-to-side": "tower SS", "flapwise": "flap", "edgewise": "edge"}[m[1]]
            order = re.search(r"(1st|2nd)", n)
            key += f" {order[1]}" if order else ""
            # tower modal mass is two orders of magnitude above the blade one: compare energies, not amplitudes
            score[key] = score.get(key, 0) + abs(x) ** 2 * (100.0 if "tower" in key else 1.0)
            continue
        m = re.search(r"(translational|rotational) displacement in ([XYZ])", n)
        if m:
            kind = {("translational", "X"): "flap", ("translational", "Y"): "edge", ("rotational", "Z"): "torsion"}.get((m[1], m[2]))
            if kind:
                # 3 m is used to compare twist (rad) with deflection (m)
                score[kind] = score.get(kind, 0) + (abs(x) * (3.0 if kind == "torsion" else 1.0)) ** 2
    return max(score, key=score.get) if score else "?"

def unique(found, names, limit):
    """The three identical blades give each frequency three times: keep one."""
    out = []
    for f, z, v in found:
        if not out or abs(f - out[-1]["f_Hz"]) > 2e-3 * f:
            out.append({"f_Hz": float(f), "zeta": float(z), "family": family(v, names)})
        if len(out) == limit:
            break
    return out

def blade_point(job):
    label, model, rpm, beamdyn = job
    A, names = linearise(f"{label}_{'bd' if beamdyn else 'ed'}_{rpm:.3f}", model, rpm, beamdyn)
    return {"label": label, "rpm": rpm, "beamdyn": beamdyn, "modes": unique(modes(A, names), names, 10 if beamdyn else 3)}

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    rpms = [0.001, 3.0, 6.6, 8.83, 10.5, 12.0]
    jobs = [("aerolab170", MODEL, r, bd) for bd in (True, False) for r in rpms]
    jobs += [("iea10", REF, r * K, bd) for bd in (True, False) for r in (0.001, 8.83)]
    with ThreadPoolExecutor(8) as pool:
        points = list(pool.map(blade_point, jobs))
    A, names = linearise("parked_coupled", MODEL, 0.0, False, parked_coupled=True)
    coupled = [{"f_Hz": float(f), "zeta": float(z), "family": family(v, names)} for f, z, v in modes(A, names)]

    check = []
    for bd in (True, False):
        for r in (0.001, 8.83):
            a = next(p for p in points if p["label"] == "aerolab170" and p["beamdyn"] == bd and p["rpm"] == r)
            b = next(p for p in points if p["label"] == "iea10" and p["beamdyn"] == bd and abs(p["rpm"] - r * K) < 1e-6)
            for ma, mb in list(zip(a["modes"], b["modes"]))[:4]:
                check.append({"beamdyn": bd, "rpm": r, "family": ma["family"], "f170": ma["f_Hz"], "f198_over_k": mb["f_Hz"] / K,
                              "error_pct": 100 * (ma["f_Hz"] * K / mb["f_Hz"] - 1)})
    (OUT / "campbell.json").write_text(json.dumps({"points": points, "parked_coupled": coupled, "scaling_check": check}, indent=1))
    for p in points:
        if p["label"] == "aerolab170":
            print(f"{'BD' if p['beamdyn'] else 'ED'} {p['rpm']:6.2f} rpm: " + "  ".join(f"{m['family']} {m['f_Hz']:.3f}" for m in p["modes"]))
    print("parked coupled:", "  ".join(f"{m['family']} {m['f_Hz']:.3f}" for m in coupled[:12]))
    print("scaling check, largest error %:", max(abs(c["error_pct"]) for c in check))
    for c in check:
        if c["rpm"] > 1:
            print(f"  {'BD' if c['beamdyn'] else 'ED'} {c['family']:10s} {c['f170']:.4f} vs {c['f198_over_k']:.4f} ({c['error_pct']:+.3f} %)")
