"""Run a short land-fixed IEA 15 MW case (no controller, constant speed and pitch) and summarise it.
Usage: python -I tools/openfast_verify.py elastodyn|beamdyn"""
import os, re, subprocess, sys, pathlib

root = pathlib.Path(__file__).resolve().parents[1]
case = root / "cases" / "verify_iea15" / "IEA-15-240-RWT-Monopile"
kind = sys.argv[1]

def setv(text, name, value):
    new, n = re.subn(rf'^(\s*)("[^"]*"|\S+)(\s+{re.escape(name)}\s)', lambda m: f"{m[1]}{value}{m[3]}", text, count=1, flags=re.M)
    if n != 1:
        raise SystemExit(f"parameter not found: {name}")
    return new

def write(src, dst, **kv):
    t = (case / src).read_text(encoding="utf-8", errors="replace")
    for k, v in kv.items():
        t = setv(t, k.replace("__", "(").replace("_1", "(1)") if False else k, v)
    (case / dst).write_text(t, encoding="utf-8")

write("IEA-15-240-RWT-Monopile_ElastoDyn.dat", "verify_ED.dat", GenDOF="False", YawDOF="False", PtfmSgDOF="False", PtfmSwDOF="False", PtfmHvDOF="False", PtfmRDOF="False", PtfmPDOF="False", PtfmYDOF="False", RotSpeed="5.7", **{"BlPitch(1)": "0", "BlPitch(2)": "0", "BlPitch(3)": "0"})
write("IEA-15-240-RWT-Monopile.fst", f"verify_{kind}.fst", TMax="60", CompElast="1" if kind == "elastodyn" else "2",
      CompServo="0", CompSeaSt="0", CompHydro="0", CompSub="0", EDFile='"verify_ED.dat"', OutFileFmt="1")
r = subprocess.run([str(root / "tools" / "openfast" / os.environ.get("OPENFAST_EXE", "OpenFAST.exe")), f"verify_{kind}.fst"], cwd=case, capture_output=True, text=True, errors="replace")
print("exit", r.returncode)
print("\n".join((r.stdout + r.stderr).strip().splitlines()[-25:]))
out = case / f"verify_{kind}.out"
if r.returncode == 0 and out.exists():
    lines = out.read_text(errors="replace").splitlines()
    i = next(n for n, s in enumerate(lines) if s.split() and s.split()[0] == "Time")
    names = lines[i].split("\t")
    units = lines[i + 1].split("\t")
    data = [[float(v) for v in s.split()] for s in lines[i + 2:] if s.strip()]
    tail = data[int(len(data) * 0.75):]
    print(len(names), "channels,", len(data), "samples")
    for want in ["Wind1VelX", "RotSpeed", "BldPitch1", "OoPDefl1", "IPDefl1", "TipDxc1", "TipRDzr", "TipRDzb1", "RootMyc1", "RtAeroPwr", "RtAeroFxh", "TwrClrnc1", "TipClrnc1"]:
        for j, n in enumerate(names):
            if n.strip() == want:
                col = [row[j] for row in tail]
                print(f"  {want:11s} {units[j].strip():9s} mean {sum(col)/len(col):10.4g}  min {min(col):10.4g}  max {max(col):10.4g}")
    print("available:", " ".join(n.strip() for n in names))
