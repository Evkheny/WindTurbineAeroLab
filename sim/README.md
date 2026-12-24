# 170 m / 7 MW public model and OpenFAST scripts (phase F2)

| Script | What it does | Output |
|---|---|---|
| `build_model.py` (`--reference`) | Builds the model from IEA-10.0-198-RWT (`data/external/iea10`, commit 2e4462b, Apache-2.0) | `models/aerolab170` |
| `power_curve.py` | Cp-TSR sweep, speed schedule, pitch solved for rated power | `results/f2/power_curve.json` |
| `campbell.py` | Linearised frequencies, rotating blade and parked turbine, scaling check | `results/f2/campbell.json` |
| `plots.py` | Figures of both | `results/f2/*.png` |
| `run_cases.py matrices/x.json` | Matrix of steady sheared-wind cases (constant speed and pitch) | `results/cases/x.json` |

## Method
Geometric similarity, k = 0.85934: same airfoils, twist and layup; lengths x k, mass/length x k^2, stiffness x k^4,
masses x k^3, inertias x k^5, BeamDyn 6x6 matrices and damping scaled consistently.
**This replaces the WISDEM redesign foreseen in the plan.** It is exact for beam properties and checkable, but it is
not an optimised or manufacturable design.

Not similar (chosen here): tower height 111 m with IEA cross-sections scaled by k (mode shapes recomputed with a beam
model); tower-to-shaft distance set for a 115 m hub; rated speed 8.83 rpm, 7 MW; minimum speed 6.6 rpm.

## Results (OpenFAST 4.2.1)
- D 170.0 m, hub 115.0 m; blade 31.0 t; tower top 550 t; tower 858 t; rotor inertia 1.03e8 kg m^2.
- Best Cp 0.480 at TSR 9; rated power at about 10.8 m/s; pitch 27 deg at 25 m/s.
- Parked coupled: tower 1st 0.28 Hz (3P reaches it at about 5.6 rpm). Blade (BeamDyn, 8.83 rpm): flap 0.52, edge 0.80,
  first torsion 7.3 Hz.
- Scaling check: blade frequencies of this model equal those of the 10 MW divided by k within 0.5 %.

## Limits
- Verification only, **no validation**. Cp is about 5 % above the published IEA 10 MW table (0.455, other code); cause
  not investigated.
- Below 6 m/s the rotor runs at minimum speed, at high tip-speed ratio where BEM is weak (Ct above 1 at 4 m/s).
- Tower strength, buckling and ultimate tip clearance are not checked. Airfoil tables are those of the 10 MW
  (Reynolds number not adjusted).
- No controller, drivetrain or yaw flexibility. Campbell without aerodynamics (no aerodynamic damping yet: F3/F4).
- `InflowWind` steady wind rejects a negative shear exponent; `run_cases.py` uses a uniform wind file instead.
- With BeamDyn blades the ElastoDyn tip-clearance and root-moment channels are not valid.
- Linearisation needs full-precision output (`OutFmt ES18.9E3`); with the default 4 digits the BeamDyn frequencies are wrong.

## F3 experiments (E2-E5)
`experiments.py` (24 cases, about 20 min) -> `verify_f3.py` (17 checks, writes `results/f3/summary.json` and
`src/data/experiments.json`, which the application plays in its "Experiments" screen).

Results at 8.83 rpm (verification, not validation):
- Hub tilt and yaw rebuilt from the three blade roots match OpenFAST within 0.6 % rms (cone terms included).
- Negative shear (-0.2 against +0.2) reduces the tip-to-tower gap: 11.8 -> 9.9 m at 9 m/s, 17.3 -> 14.1 m at 15 m/s.
- Identical blades: shaft tilt has 3P, 6P..., no 1P. A blade 2 % heavier brings back 1P (32 kNm).
- Tower influence: root flapwise dip of 0.27 MNm at azimuth 197 deg; adds 3P to thrust (4.5 kN).
- `TipClrnc` of ElastoDyn is measured to the tower centreline; the tower radius (3.23 m) is subtracted. The F2
  power-curve values were corrected (lowest gap 11.1 m).

Limits: steady wind, no turbulence, controller or drivetrain; ElastoDyn blades (the plan said BeamDyn for E2);
E4 has no turbulence source and E5 shows the sum, not an animated step-by-step transform. The stored results were run
with 4-digit OpenFAST output, so thrust traces show 1 kN steps; the script now writes full precision.
