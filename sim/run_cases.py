"""Run a matrix of OpenFAST cases on the 170 m model (constant speed and pitch, steady sheared wind).

Matrix file (JSON): {"name": ..., "base": {...}, "vary": {"parameter": [values], ...}}
Parameters: wind [m/s], shear (power-law exponent), rpm, pitch [deg], tower_influence (bool),
blades ("elastodyn" | "beamdyn"), tmax [s].
Usage: python sim/run_cases.py sim/matrices/smoke.json
"""
import itertools, json, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from of import ROOT, prepare, patch, outputs, run, read_out, write, read, getv, FILES

DEFAULTS = {"wind": 10.0, "shear": 0.2, "rpm": 8.83, "pitch": 0.0, "tower_influence": True, "blades": "elastodyn", "tmax": 60.0}
ED_OUT = ["Azimuth", "RotSpeed", "BldPitch1", "OoPDefl1", "OoPDefl2", "OoPDefl3", "IPDefl1", "IPDefl2", "IPDefl3",
          "TipClrnc1", "TipClrnc2", "TipClrnc3", "RootMyc1", "RootMyc2", "RootMyc3", "RootMxc1", "RootMxc2", "RootMxc3",
          "LSSTipMys", "LSSTipMzs", "LSSTipMya", "LSSTipMza", "YawBrMyp", "YawBrMzp", "TwrBsMyt", "TwrBsMxt", "TTDspFA", "TTDspSS"]
AD_OUT = ["RtFldPwr", "RtFldCt", "RtFldFxh", "RtFldMyh", "RtFldMzh"]

def set_wind(d, speed, shear):
    """Steady sheared wind from a uniform-wind file (the only route that may take a negative exponent)."""
    rows = [f"{t:.1f} {speed} 0 0 0 {shear} 0 0" for t in (0.0, 9999.0)]
    write(d / "shear.wnd", "! time speed direction w h_shear v_powerlaw v_linear gust\n" + "\n".join(rows) + "\n")
    patch(d, "inflow", WindType=2, Filename_Uni='"shear.wnd"', RefLength=170)

def run_one(work, tag, p):
    d = prepare(work / tag)
    bd = p["blades"] == "beamdyn"
    patch(d, "fst", TMax=p["tmax"], DT=0.005 if bd else 0.01, CompElast=2 if bd else 1)
    patch(d, "ed", RotSpeed=f"{p['rpm']:.4f}", GenDOF="False", DrTrDOF="False", YawDOF="False",
          **{n: str(not bd) for n in ("FlapDOF1", "FlapDOF2", "EdgeDOF")}, **{f"BlPitch({i})": p["pitch"] for i in (1, 2, 3)})
    patch(d, "ad", TwrPotent=1 if p["tower_influence"] else 0, TwrShadow=1 if p["tower_influence"] else 0)
    set_wind(d, p["wind"], p["shear"])
    outputs(d, "ed", ED_OUT)
    outputs(d, "ad", AD_OUT)
    outputs(d, "inflow", ["Wind1VelX", "Wind2VelX", "Wind3VelX"])
    hub = float(getv(read(d / FILES["inflow"]), "RefHt_Uni"))
    patch(d, "inflow", NWindVel=3, WindVxiList="0,0,0", WindVyiList="0,0,0", WindVziList=f"{hub - 80:.1f},{hub:.1f},{hub + 80:.1f}")
    if bd:
        outputs(d, "bd", ["TipTDxr", "TipTDyr", "TipRDzr", "RootMxr", "RootMyr", "RootMzr"])
    run(d)
    return d

def main(matrix_file):
    m = json.loads(open(matrix_file, encoding="utf-8").read())
    unknown = (set(m.get("base", {})) | set(m.get("vary", {}))) - set(DEFAULTS)
    if unknown:
        raise SystemExit(f"unknown parameters: {sorted(unknown)}")
    keys = list(m.get("vary", {}))
    cases = [dict(DEFAULTS, **m.get("base", {}), **dict(zip(keys, v))) for v in itertools.product(*(m["vary"][k] for k in keys))]
    work = ROOT / "cases" / m["name"]
    with ThreadPoolExecutor(8) as pool:
        dirs = list(pool.map(lambda i: run_one(work, f"c{i:03d}", cases[i]), range(len(cases))))
    index = []
    for p, d in zip(cases, dirs):
        r = read_out(d)
        last = r["Time"] > r["Time"][-1] - 2 * 60.0 / p["rpm"]
        stats = {c: [float(v[last].min()), float(v[last].mean()), float(v[last].max())] for c, v in r.items() if c != "Time"}
        index.append({"case": str(d.relative_to(ROOT)), "parameters": p, "min_mean_max_last_two_revs": stats})
    out = ROOT / "results" / "cases"
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{m['name']}.json").write_text(json.dumps(index, indent=1))
    for c in index:
        s = c["min_mean_max_last_two_revs"]
        print(c["case"], {k: c["parameters"][k] for k in keys},
              " ".join(f"{n}={s[n][0]:.3g}..{s[n][2]:.3g}" for n in ("Wind1VelX", "Wind3VelX", "TipClrnc1", "RootMyc1", "RtFldPwr") if n in s))

if __name__ == "__main__":
    main(sys.argv[1])
