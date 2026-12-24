"""Figures of the F2 results (power curve and Campbell diagram). Usage: python sim/plots.py"""
import json
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from of import ROOT

OUT = ROOT / "results" / "f2"
pc = json.loads((OUT / "power_curve.json").read_text())["curve"]
cb = json.loads((OUT / "campbell.json").read_text())

fig, ax = plt.subplots(2, 2, figsize=(11, 7), sharex=True)
for a, (key, scale, label) in zip(ax.flat, [("P_el_W", 1e-6, "Electrical power [MW]"), ("thrust_N", 1e-3, "Thrust [kN]"),
                                             ("pitch_deg", 1, "Pitch [deg]"), ("rpm", 1, "Rotor speed [rpm]")]):
    a.plot([c["wind"] for c in pc], [c[key] * scale for c in pc], marker="o", ms=3)
    a.set_ylabel(label)
    a.grid(alpha=0.3)
for a in ax[1]:
    a.set_xlabel("Wind speed at hub [m/s]")
fig.suptitle("170 m / 7 MW public model - steady OpenFAST results (flexible blades, shear 0.2)")
fig.tight_layout()
fig.savefig(OUT / "power_curve.png", dpi=110)

fig, a = plt.subplots(figsize=(11, 7))
pts = sorted((p for p in cb["points"] if p["label"] == "aerolab170" and p["beamdyn"]), key=lambda p: p["rpm"])
colours = {"flap": "tab:blue", "edge": "tab:red", "torsion": "tab:green"}
for i in range(min(len(p["modes"]) for p in pts)):
    fam = pts[0]["modes"][i]["family"]
    a.plot([p["rpm"] for p in pts], [p["modes"][i]["f_Hz"] for p in pts], color=colours.get(fam, "grey"), marker="o", ms=3)
tower = next(m for m in cb["parked_coupled"] if m["family"].startswith("tower"))
a.axhline(tower["f_Hz"], color="black", ls="--")
for n in (1, 3, 6, 9):
    a.plot([0, 12], [0, n * 12 / 60], color="grey", lw=0.8)
    a.text(12.1, n * 12 / 60, f"{n}P")
for rpm in (6.6, 8.83):
    a.axvline(rpm, color="grey", ls=":", lw=0.8)
for fam, col in colours.items():
    a.plot([], [], color=col, label=f"blade {fam} (BeamDyn)")
a.plot([], [], "k--", label="tower 1st (parked, coupled)")
a.legend(loc="upper left", ncol=4, fontsize=8)
a.set(xlim=(0, 13), ylim=(0, 9), xlabel="Rotor speed [rpm]", ylabel="Frequency [Hz]", title="Campbell diagram - no aerodynamics")
a.grid(alpha=0.3)
fig.tight_layout()
fig.savefig(OUT / "campbell.png", dpi=110)
print("ok")
