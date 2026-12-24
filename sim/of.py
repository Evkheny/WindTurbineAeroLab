"""Small helpers to write OpenFAST 4.2.1 input files, run cases and read results."""
import pathlib, re, shutil, subprocess
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
EXE = ROOT / "tools" / "openfast" / "openfast_4.2.1.exe"
MODEL = ROOT / "models" / "aerolab170"
FILES = {"fst": "turbine.fst", "ed": "ElastoDyn.dat", "ed_blade": "ElastoDyn_blade.dat", "ed_tower": "ElastoDyn_tower.dat",
         "bd": "BeamDyn.dat", "bd_blade": "BeamDyn_blade.dat", "ad": "AeroDyn.dat", "ad_blade": "AeroDyn_blade.dat",
         "inflow": "InflowWind.dat"}

def read(p):
    return pathlib.Path(p).read_text(encoding="utf-8", errors="replace")

def write(p, text):
    pathlib.Path(p).write_text(text, encoding="utf-8", newline="\n")

def setv(text, name, value):
    """Replace the value in an OpenFAST 'value  Name  - comment' line."""
    pat = rf'^([ \t]*)("[^"\n]*"|[^\s"]+(?:(?<=,)[ \t]+[^\s"]+)*)([ \t]+{re.escape(name)}(?=[\s]))'
    new, n = re.subn(pat, lambda m: f"{m[1]}{value}{m[3]}", text, count=1, flags=re.M)
    if n != 1:
        raise KeyError(f"parameter not found: {name}")
    return new

def getv(text, name):
    m = re.search(rf'^[ \t]*("[^"\n]*"|[^\s"]+)[ \t]+{re.escape(name)}(?=[\s])', text, flags=re.M)
    if not m:
        raise KeyError(f"parameter not found: {name}")
    return m[1].strip('"')

def edit(text, **values):
    for k, v in values.items():
        text = setv(text, k, v)
    return text

def set_outlist(text, channels):
    lines = text.splitlines()
    i = next(n for n, s in enumerate(lines) if s.split()[:1] == ["OutList"])
    j = next(n for n in range(i + 1, len(lines)) if lines[n].startswith("END"))
    return "\n".join(lines[: i + 1] + [f'"{c}"' for c in channels] + lines[j:]) + "\n"

def prepare(case_dir, model=MODEL):
    case_dir = pathlib.Path(case_dir)
    if case_dir.exists():
        shutil.rmtree(case_dir)
    shutil.copytree(model, case_dir)
    return case_dir

def patch(case_dir, key, **values):
    p = pathlib.Path(case_dir) / FILES[key]
    write(p, edit(read(p), **values))

def outputs(case_dir, key, channels):
    p = pathlib.Path(case_dir) / FILES[key]
    write(p, set_outlist(read(p), channels))

def run(case_dir, timeout=3600):
    r = subprocess.run([str(EXE), FILES["fst"]], cwd=case_dir, capture_output=True, text=True, errors="replace", timeout=timeout)
    write(pathlib.Path(case_dir) / "openfast.log", r.stdout + r.stderr)
    if r.returncode != 0:
        raise RuntimeError(f"OpenFAST failed in {case_dir}:\n" + (r.stdout + r.stderr)[-1500:])

def read_out(case_dir):
    """Return {channel: array} from the text output file."""
    with open(pathlib.Path(case_dir) / "turbine.out", errors="replace") as f:
        for line in f:
            if line.split()[:1] == ["Time"]:
                break
        names = [n.strip() for n in line.split("\t")]
        next(f)
        data = np.loadtxt(f, ndmin=2)
    return {n: data[:, i] for i, n in enumerate(names)}

def read_lin(path):
    """State matrix A and state descriptions of an OpenFAST linearisation file."""
    lines = read(path).splitlines()
    n = int(next(s for s in lines if s.strip().startswith("Number of continuous states:")).split(":")[1])
    i = next(k for k, s in enumerate(lines) if s.startswith("Order of continuous states:")) + 3
    names = [re.split(r"\s{2,}", lines[i + k].strip())[-1] for k in range(n)]
    a = next(k for k, s in enumerate(lines) if s.startswith("A:")) + 1
    A = np.array([[float(v) for v in lines[a + k].split()] for k in range(n)])
    return A, names


TIP_HEIGHT_DOWN = 31.0   # m, approximate height of the tip at the bottom of the rotor

def tower_radius(z=TIP_HEIGHT_DOWN):
    """Outer radius of the tower at height z, from the AeroDyn tower table. ElastoDyn TipClrnc is the distance from
    the tip to the tower CENTRELINE, so subtract this to get the gap to the tower surface."""
    rows = []
    lines = read(MODEL / FILES["ad"]).splitlines()
    i = next(n for n, s in enumerate(lines) if "TwrElev" in s and "TwrDiam" in s) + 2
    while not lines[i].startswith("="):
        rows.append([float(x) for x in lines[i].split()[:2]])
        i += 1
    z_, d_ = np.array(rows).T
    return float(np.interp(z, z_, d_) / 2)
