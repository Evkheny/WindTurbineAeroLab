"""Extract public IEA-15-240-RWT airfoil coordinates, polars and unsteady parameters into JSON.
Source: github.com/IEAWindTask37/IEA-15-240-RWT (Apache-2.0). Only dimensionless section data are used."""
import json, re, sys
from pathlib import Path
import numpy as np

SRC = Path(__file__).resolve().parents[1] / "data/external/iea15/OpenFAST/IEA-15-240-RWT/Airfoils"
OUT = Path(__file__).resolve().parents[1] / "src/data/airfoils.json"
PICK = [0, 7, 10, 15, 20, 25, 30, 35, 40]
ALPHA = np.concatenate([np.arange(-180, -30, 5.0), np.arange(-30, 40, 0.5), np.arange(40, 181, 5.0)])
N_HALF = 80

def nums(line):
    out = []
    for tok in line.split():
        try: out.append(float(tok))
        except ValueError: break
    return out

def coords(path):
    pts, on = [], False
    for line in path.read_text().splitlines():
        if re.match(r"!\s+x/c\s+y/c", line):
            on, pts = True, []
            continue
        v = nums(line)
        if on and len(v) >= 2: pts.append(v[:2])
    p = np.array(pts)
    le = int(np.argmin(p[:, 0]))
    lower, upper = p[: le + 1][::-1], p[le:]          # both LE -> TE
    x = 0.5 * (1 - np.cos(np.linspace(0, np.pi, N_HALF)))
    def resample(side):
        order = np.argsort(side[:, 0], kind="stable")
        xs, ys = side[order, 0], side[order, 1]
        return np.interp(x, xs, ys)
    return x, resample(upper), resample(lower)

def polar(path):
    params, table = {}, []
    for line in path.read_text().splitlines():
        m = re.match(r"\s*([-+\d.eE]+)\s+(\w+)\s+!", line)
        if m: params[m.group(2)] = float(m.group(1))
        v = nums(line)
        if len(v) == 4 and "!" not in line: table.append(v)
    t = np.array(table)
    cols = [np.interp(ALPHA, t[:, 0], t[:, i]) for i in (1, 2, 3)]
    return params, cols

res = {"source": "IEA-15-240-RWT (Apache-2.0), AeroDyn polars Re=3e6", "alpha": ALPHA.round(3).tolist(), "airfoils": []}
for i in PICK:
    x, yu, yl = coords(SRC / f"IEA-15-240-RWT_AF{i:02d}_Coords.txt")
    params, (cl, cd, cm) = polar(SRC / f"IEA-15-240-RWT_AeroDyn15_Polar_{i:02d}.dat")
    tc = float(np.max(yu - yl))
    res["airfoils"].append({
        "id": f"AF{i:02d}", "tc": round(tc, 4),
        "x": x.round(6).tolist(), "yu": yu.round(6).tolist(), "yl": yl.round(6).tolist(),
        "cl": cl.round(5).tolist(), "cd": cd.round(5).tolist(), "cm": cm.round(5).tolist(),
        "alpha0": params.get("alpha0", 0.0), "alpha1": params.get("alpha1", 0.0), "alpha2": params.get("alpha2", 0.0),
        "cnAlpha": params.get("C_nalpha", 0.0), "cn1": params.get("Cn1", 0.0), "cn2": params.get("Cn2", 0.0),
    })
    a = res["airfoils"][-1]
    print(a["id"], a["tc"], a["alpha0"], a["alpha1"], a["cnAlpha"], a["cn1"], "clmax", round(float(cl[(ALPHA > -5) & (ALPHA < 30)].max()), 3))
OUT.write_text(json.dumps(res, separators=(",", ":")))
print(OUT.stat().st_size)
