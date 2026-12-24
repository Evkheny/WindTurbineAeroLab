"""Build the 170 m / 7 MW public model from the IEA 10 MW reference turbine (Apache-2.0).

Method: GEOMETRIC SIMILARITY with factor k = 85 m / IEA rotor radius. Same airfoils, twist and materials;
all lengths x k, mass per length x k^2, stiffness x k^4, lumped masses x k^3, inertias x k^5.
The tower is NOT similar: cross-sections are scaled by k but the height is set to 111 m (hub 115 m).
Usage: python sim/build_model.py [--reference]   (--reference writes the unscaled IEA 10 MW for checks)
"""
import shutil, sys
import numpy as np
from scipy.linalg import eigh
from of import ROOT, FILES, MODEL, read, write, edit, getv, set_outlist

SRC = ROOT / "data" / "external" / "iea10"
NAME = "IEA-10.0-198-RWT"
RADIUS, HUB_HEIGHT, TOWER_HEIGHT = 85.0, 115.0, 111.0

def src(suffix):
    return read(SRC / "openfast" / f"{NAME}{suffix}")

def num(x):
    return f"{x:.9g}"

def scaled(text, **factors):
    return edit(text, **{n: num(float(getv(text, n)) * f) for n, f in factors.items()})

def table(text, header_word, factors, stop="---"):
    """Multiply the columns of the numeric table that follows the units line under header_word."""
    lines = text.splitlines()
    i = next(n for n, s in enumerate(lines) if s.split()[:1] == [header_word]) + 2
    while i < len(lines) and lines[i].strip() and not lines[i].startswith(stop):
        parts = lines[i].split()
        try:
            vals = [float(v) for v in parts]
        except ValueError:
            break
        for c, f in factors.items():
            vals[c] *= f
        lines[i] = "  ".join(num(v) if (c < 6 or len(vals) != 7) else str(int(v)) for c, v in enumerate(vals))
        i += 1
    return "\n".join(lines) + "\n"

def beamdyn_blade(text, k):
    """Scale the 6x6 matrices: entry (i,j) x k^(2 + [i>=3] + [j>=3]); stiffness-proportional damping mu x k."""
    lines = text.splitlines()
    mu = next(n for n, s in enumerate(lines) if s.split()[:1] == ["mu1"]) + 2
    lines[mu] = " ".join(num(float(v) * k) for v in lines[mu].split())
    start = next(n for n, s in enumerate(lines) if "DISTRIBUTED PROPERTIES" in s) + 1
    row, i_flp, i_edg = 0, 0.0, 0.0
    for n in range(start, len(lines)):
        parts = lines[n].split()
        if len(parts) == 6:
            i = row % 6
            vals = [float(v) * k ** (2 + (i >= 3) + (j >= 3)) for j, v in enumerate(parts)]
            if row % 12 == 9:
                i_edg = float(f"{vals[3]:.6E}")
            if row % 12 == 10:
                i_flp = float(f"{vals[4]:.6E}")
            if row % 12 == 11:  # mass matrix: polar inertia must equal the sum of the two others (BeamDyn check)
                vals[5] = i_edg + i_flp
            lines[n] = "   " + " ".join(f"{v:.9E}" if (row % 12 == 11 and j == 5) else f"{v:.6E}" for j, v in enumerate(vals))
            row += 1
    return "\n".join(lines) + "\n"

def beamdyn_main(text, k):
    lines = text.splitlines()
    i = next(n for n, s in enumerate(lines) if s.split()[:1] == ["kp_xr"]) + 2
    while len(lines[i].split()) == 4 and not lines[i].startswith("---"):
        x, y, z, tw = map(float, lines[i].split())
        lines[i] = f"  {x * k:.6e}  {y * k:.6e}  {z * k:.6e}  {tw:.6e}"
        i += 1
    return "\n".join(lines) + "\n"

def tower_modes(frac, m, EI, height, top_mass, n_el=60):
    """Euler-Bernoulli cantilever with a tip mass: first two bending frequencies and x^2..x^6 shapes."""
    x = np.linspace(0, 1, n_el + 1)
    le = height / n_el
    K = np.zeros((2 * n_el + 2,) * 2)
    M = np.zeros_like(K)
    for e in range(n_el):
        xm = 0.5 * (x[e] + x[e + 1])
        me, ei = np.interp(xm, frac, m), np.interp(xm, frac, EI)
        ke = ei / le**3 * np.array([[12, 6*le, -12, 6*le], [6*le, 4*le**2, -6*le, 2*le**2],
                                    [-12, -6*le, 12, -6*le], [6*le, 2*le**2, -6*le, 4*le**2]])
        mm = me * le / 420 * np.array([[156, 22*le, 54, -13*le], [22*le, 4*le**2, 13*le, -3*le**2],
                                       [54, 13*le, 156, -22*le], [-13*le, -3*le**2, -22*le, 4*le**2]])
        s = slice(2 * e, 2 * e + 4)
        K[s, s] += ke
        M[s, s] += mm
    M[-2, -2] += top_mass
    w2, v = eigh(K[2:, 2:], M[2:, 2:], subset_by_index=[0, 1])
    shapes = []
    for i in range(2):
        d = np.concatenate([[0.0], v[0::2, i]])
        d /= d[-1]
        A = np.array([x**p for p in range(2, 7)]).T
        # least squares with the ElastoDyn constraint sum(coefficients) = 1
        kkt = np.block([[2 * A.T @ A, np.ones((5, 1))], [np.ones((1, 5)), np.zeros((1, 1))]])
        shapes.append(np.linalg.solve(kkt, np.concatenate([2 * A.T @ d, [1.0]]))[:5])
    return np.sqrt(w2) / (2 * np.pi), shapes

def blade_mass(ed_blade_text, tip, hub):
    lines = ed_blade_text.splitlines()
    i = next(n for n, s in enumerate(lines) if s.split()[:1] == ["BlFract"]) + 2
    rows = []
    while i < len(lines) and len(lines[i].split()) == 6:
        rows.append([float(v) for v in lines[i].split()])
        i += 1
    a = np.array(rows)
    return float(np.trapezoid(a[:, 3], a[:, 0] * (tip - hub)))

def build(reference=False):
    ed = src("_ElastoDyn.dat")
    cone = np.radians(float(getv(ed, "PreCone(1)")))
    k = 1.0 if reference else RADIUS / (float(getv(ed, "TipRad")) * np.cos(cone))
    out = ROOT / "models" / ("_iea10_reference" if reference else "aerolab170")
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(SRC / "openfast" / "Airfoils", out / "Airfoils")
    shutil.copy(SRC / "LICENSE", out / "LICENSE_IEA-10.0-198-RWT.txt")

    ed_blade = table(src("_ElastoDyn_blade.dat"), "BlFract", {3: k**2, 4: k**4, 5: k**4})
    write(out / FILES["ed_blade"], ed_blade)
    write(out / FILES["bd_blade"], beamdyn_blade(src("_BeamDyn_blade.dat"), k))
    write(out / FILES["bd"], edit(beamdyn_main(src("_BeamDyn.dat"), k), BldFile=f'"{FILES["bd_blade"]}"'))
    write(out / FILES["ad_blade"], table(src("_AeroDyn15_blade.dat"), "BlSpn", {0: k, 1: k, 2: k, 5: k}))

    ed = scaled(ed, TipRad=k, HubRad=k, OverHang=k, NacCMxn=k, NacCMyn=k, NacCMzn=k, HubCM=k,
                HubMass=k**3, NacMass=k**3, YawBrMass=k**3, HubIner=k**5, GenIner=k**5, NacYIner=k**5,
                DTTorSpr=k**3, DTTorDmp=k**4)
    ed = edit(ed, BldFile1=f'"{FILES["ed_blade"]}"', BldFile2=f'"{FILES["ed_blade"]}"', BldFile3=f'"{FILES["ed_blade"]}"',
              TwrFile=f'"{FILES["ed_tower"]}"', PtfmSgDOF="False", PtfmSwDOF="False", PtfmHvDOF="False",
              PtfmRDOF="False", PtfmPDOF="False", PtfmYDOF="False")

    # OpenFAST 4.x reads this line (two-bladed rotors only); the IEA 10 MW file predates it
    if "HubIner_Teeter" not in ed:
        ed = "\n".join(l + ("\n0.0                    HubIner_Teeter - Hub inertia about teeter axis (2-blades) (kg m^2)" if l.split()[1:2] == ["HubIner"] else "")
                       for l in ed.splitlines()) + "\n"

    tower = src("_ElastoDyn_tower.dat")
    if not reference:
        tower = table(tower, "HtFract", {1: k**2, 2: k**4, 3: k**4})
        tilt = np.radians(float(getv(ed, "ShftTilt")))
        twr2shft = HUB_HEIGHT - TOWER_HEIGHT - float(getv(ed, "OverHang")) * np.sin(tilt)
        ed = edit(ed, TowerHt=num(TOWER_HEIGHT), TowerBsHt="0.0", PtfmCMzt="0.0", PtfmRefzt="0.0", Twr2Shft=num(twr2shft))
    lines = tower.splitlines()
    i = next(n for n, s in enumerate(lines) if s.split()[:1] == ["HtFract"]) + 2
    rows = []
    while len(lines[i].split()) == 4 and not lines[i].startswith("---"):
        rows.append([float(v) for v in lines[i].split()])
        i += 1
    rows = np.array(rows)
    mblade = blade_mass(ed_blade, float(getv(ed, "TipRad")), float(getv(ed, "HubRad")))
    top = 3 * mblade + sum(float(getv(ed, n)) for n in ("HubMass", "NacMass", "YawBrMass"))
    height = float(getv(ed, "TowerHt")) - float(getv(ed, "TowerBsHt"))
    freqs, shapes = tower_modes(rows[:, 0], rows[:, 1], rows[:, 2], height, top)
    for n, s in zip((1, 2), shapes):
        for p, c in zip(range(2, 7), s):
            tower = edit(tower, **{f"TwFAM{n}Sh({p})": f"{c:.4f}", f"TwSSM{n}Sh({p})": f"{c:.4f}"})
    write(out / FILES["ed_tower"], tower)
    write(out / FILES["ed"], ed)

    ad = src("_AeroDyn15.dat")
    lines = ad.splitlines()
    i = next(n for n, s in enumerate(lines) if s.split()[:1] == ["TwrElev"]) + 2
    n_tw = int(getv(ad, "NumTwrNds"))
    base, topz = float(getv(ed, "TowerBsHt")), float(getv(ed, "TowerHt"))
    elev0 = float(lines[i].split()[0])
    span0 = float(lines[i + n_tw - 1].split()[0]) - elev0
    for j in range(i, i + n_tw):
        v = lines[j].split()
        frac = (float(v[0]) - elev0) / span0
        v[0] = num(base + frac * (topz - base))
        v[1] = num(float(v[1]) * k)
        lines[j] = "  ".join(v)
    ad = "\n".join(lines) + "\n"
    ad = edit(ad, **{"ADBlFile(1)": f'"{FILES["ad_blade"]}"', "ADBlFile(2)": f'"{FILES["ad_blade"]}"',
                     "ADBlFile(3)": f'"{FILES["ad_blade"]}"'})
    write(out / FILES["ad"], ad)

    hub_z = float(getv(ed, "TowerHt")) + float(getv(ed, "Twr2Shft")) + float(getv(ed, "OverHang")) * np.sin(np.radians(float(getv(ed, "ShftTilt"))))
    write(out / FILES["inflow"], edit(src("_InflowFile.dat"), WindVziList=num(hub_z), RefHt=num(hub_z), RefHt_Uni=num(hub_z)))
    fst = src(".fst")
    fst = edit(fst, CompServo="0", CompSeaSt="0", CompHydro="0", CompSub="0", EDFile=f'"{FILES["ed"]}"',
               InflowFile=f'"{FILES["inflow"]}"', AeroFile=f'"{FILES["ad"]}"', OutFileFmt="1",
               **{f"BDBldFile({i})": f'"{FILES["bd"]}"' for i in (1, 2, 3)})
    write(out / FILES["fst"], fst)

    jr = 3 * float(np.trapezoid(*(lambda a: (a[:, 3] * (float(getv(ed, "HubRad")) + a[:, 0] * (float(getv(ed, "TipRad")) - float(getv(ed, "HubRad"))))**2,
                                             a[:, 0] * (float(getv(ed, "TipRad")) - float(getv(ed, "HubRad")))))(
        np.array([[float(v) for v in s.split()] for s in ed_blade.splitlines() if len(s.split()) == 6 and s.split()[0][0].isdigit()]))))
    info = {"k": k, "rotor_diameter_m": 2 * float(getv(ed, "TipRad")) * np.cos(cone), "hub_height_m": hub_z,
            "tower_height_m": float(getv(ed, "TowerHt")), "blade_mass_kg": mblade, "tower_top_mass_kg": top,
            "tower_mass_kg": float(np.trapezoid(rows[:, 1], rows[:, 0] * height)),
            "rotor_inertia_kgm2": jr + float(getv(ed, "HubIner")) + float(getv(ed, "GenIner")),
            "tower_f1_fe_Hz": float(freqs[0]), "tower_f2_fe_Hz": float(freqs[1])}
    return out, info

if __name__ == "__main__":
    import json
    out, info = build("--reference" in sys.argv)
    (out / "model_info.json").write_text(json.dumps(info, indent=2))
    print(out.relative_to(ROOT), json.dumps(info, indent=2))
