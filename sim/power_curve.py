"""Steady power curve of the 170 m model with OpenFAST (ElastoDyn flexible blades, no controller).

Below rated the rotor speed follows the tip-speed ratio with the best Cp (found by a sweep at pitch 0),
limited to [RPM_MIN, RPM_RATED]. Above rated the pitch is solved (secant) for rated power.
Usage: python sim/power_curve.py
"""
import json
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from of import ROOT, prepare, patch, outputs, run, read_out, tower_radius

RADIUS, RPM_RATED, RPM_MIN, P_RATED, GEN_EFF = 85.0, 8.83, 6.6, 7.0e6, 0.944
OUT = ROOT / "results" / "f2"
WORK = ROOT / "cases" / "power"

def steady(tag, wind, rpm, pitch, shear=0.2, tmax=45.0):
    d = prepare(WORK / tag)
    patch(d, "fst", TMax=tmax, DT=0.01)
    off = ["GenDOF", "YawDOF", "DrTrDOF", "TwFADOF1", "TwFADOF2", "TwSSDOF1", "TwSSDOF2"]
    patch(d, "ed", RotSpeed=f"{rpm:.4f}", **{n: "False" for n in off}, **{f"BlPitch({i})": f"{pitch:.4f}" for i in (1, 2, 3)})
    patch(d, "ad", DBEMT_Mod=0)
    patch(d, "inflow", HWindSpeed=wind, PLexp=shear)
    outputs(d, "ed", ["Azimuth", "RootMyc1", "OoPDefl1", "TipClrnc1"])
    outputs(d, "ad", ["RtFldPwr", "RtFldCp", "RtFldCt", "RtFldFxh"])
    outputs(d, "inflow", ["Wind1VelX"])
    run(d)
    r = read_out(d)
    last = r["Time"] > r["Time"][-1] - 2 * 60.0 / rpm
    mean = {c: float(v[last].mean()) for c, v in r.items()}
    return {"wind": wind, "rpm": rpm, "pitch_deg": pitch, "P_aero_W": mean["RtFldPwr"], "P_el_W": mean["RtFldPwr"] * GEN_EFF,
            "Cp": mean["RtFldCp"], "Ct": mean["RtFldCt"], "thrust_N": mean["RtFldFxh"], "root_flap_Nm": mean["RootMyc1"] * 1e3,
            "tip_defl_m": mean["OoPDefl1"], "tip_clearance_min_m": float(r["TipClrnc1"][last].min()) - tower_radius()}

def rpm_for(wind, tsr):
    return float(np.clip(tsr * wind / RADIUS * 30 / np.pi, RPM_MIN, RPM_RATED))

def above_rated(wind, p0):
    target = P_RATED / GEN_EFF
    a = steady(f"v{wind}_a", wind, RPM_RATED, p0)
    b = steady(f"v{wind}_b", wind, RPM_RATED, p0 + 2.0)
    for it in range(8):
        if abs(b["P_aero_W"] - target) / target < 0.003:
            break
        slope = (b["P_aero_W"] - a["P_aero_W"]) / (b["pitch_deg"] - a["pitch_deg"])
        p = float(np.clip(b["pitch_deg"] - (b["P_aero_W"] - target) / slope, 0.0, 30.0))
        a, b = b, steady(f"v{wind}_{it}", wind, RPM_RATED, p)
    b["pitch_solved"] = bool(abs(b["P_aero_W"] - target) / target < 0.003)
    return b

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(10) as pool:
        tsrs = np.arange(7.0, 12.1, 0.5)
        sweep = list(pool.map(lambda t: (float(t), steady(f"tsr{t:.1f}", 7.0, t * 7.0 / RADIUS * 30 / np.pi, 0.0, shear=0.0)), tsrs))
        tsr_opt = max(sweep, key=lambda s: s[1]["Cp"])[0]
        winds = [float(v) for v in range(4, 26)]
        low = list(pool.map(lambda v: steady(f"v{v}", v, rpm_for(v, tsr_opt), 0.0), winds))
        rated_i = next(i for i, c in enumerate(low) if c["P_el_W"] > P_RATED)
        guess = {v: 3.0 + 1.55 * max(v - winds[rated_i], 0) for v in winds}
        high = list(pool.map(lambda v: above_rated(v, guess[v]), winds[rated_i:]))
    curve = low[:rated_i] + high
    (OUT / "power_curve.json").write_text(json.dumps({"tsr_opt": tsr_opt, "cp_tsr": [[t, c["Cp"]] for t, c in sweep], "curve": curve}, indent=1))
    print("TSR sweep:", " ".join(f"{t:.1f}:{c['Cp']:.4f}" for t, c in sweep), "-> best", tsr_opt)
    print(" V    rpm   pitch   P_el MW   Cp     Ct   thrust kN  tip defl  min clearance")
    for c in curve:
        print(f"{c['wind']:4.0f} {c['rpm']:5.2f} {c['pitch_deg']:6.2f} {c['P_el_W']/1e6:8.3f} {c['Cp']:6.3f} {c['Ct']:6.3f} "
              f"{c['thrust_N']/1e3:8.0f} {c['tip_defl_m']:8.2f} {c['tip_clearance_min_m']:9.2f}" + ("" if c.get("pitch_solved", True) else "  NOT SOLVED"))
