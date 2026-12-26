"""Checks the modelled machine as an assembly: nothing loose, nothing going through something that moves differently.
  blender --background --factory-startup --python tools/blender_src/audit.py -- raw.glb src/data/machine.json out.json
Every closed body of every part is placed as in the application. Bodies touch when they overlap or are closer than TOUCH.
"""
import json, math, sys
import numpy as np
import bpy, bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
a = sys.argv[sys.argv.index("--") + 1:]
C = json.load(open(a[1], encoding="utf-8")); G = C["gear"]; PI = math.pi; TAU = 2 * PI
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=a[0])
TOUCH = 0.004; TILT = math.radians(6); CONE = math.radians(4)
APP = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))  # Blender axes -> application axes
Rx = lambda t: Matrix.Rotation(t, 4, "X"); Ry = lambda t: Matrix.Rotation(t, 4, "Y"); T = lambda *p: Matrix.Translation(p)
OV, TS = 8.67440354, 3.09327793
LINE = T(-OV * math.cos(TILT), TS + OV * math.sin(TILT), 0) @ Matrix.Rotation(-TILT, 4, "Z")
def islands(o):
    me = o.data; adj = list(range(len(me.vertices)))
    key = {}; rep = []
    for v in me.vertices: k = tuple(round(c, 5) for c in v.co); rep.append(key.setdefault(k, v.index))
    def find(i):
        while adj[i] != i: adj[i] = adj[adj[i]]; i = adj[i]
        return i
    for e in me.edges: adj[find(rep[e.vertices[0]])] = find(rep[e.vertices[1]])
    out = {}
    for p in me.polygons: out.setdefault(find(rep[p.vertices[0]]), []).append(p.index)
    return [[list(me.polygons[i].vertices) for i in f] for f in out.values()]
def phases(th):
    s1, s2, s3 = G["stage1"], G["stage2"], G["stage3"]
    return th
A = json.load(open(a[3])) if len(a) > 3 else None  # angles from machine.ts
MOVE = {}
bodies = []  # (part, instance, island, group, bvh, verts)
def put(o, M, group, inst=0):
    me = o.data; V = [M @ (APP @ v.co) for v in me.vertices]
    for n, f in enumerate(islands(o)):
        ids = sorted({i for p in f for i in p}); m = {i: k for k, i in enumerate(ids)}; vs = [V[i] for i in ids]
        lo = Vector([min(v[k] for v in vs) for k in range(3)]); hi = Vector([max(v[k] for v in vs) for k in range(3)])
        bodies.append(dict(part=o.name, inst=inst, n=n, g=group, t=BVHTree.FromPolygons(vs, [[m[i] for i in p] for p in f]), v=vs, lo=lo, hi=hi))
HIGH = ("S_pinion", "S_brakeDisc", "S_coupling", "S_genRotor", "S_slipRings"); Q = A
for o in list(bpy.data.objects):
    if o.type != "MESH": continue
    n = o.name; at = APP @ o.matrix_world.translation; P = T(*at)
    if n in ("H_bearingOuter", "H_bearingInner", "H_trunnion", "H_cylinder", "H_rod"):
        for k in range(3):
            R = LINE @ Rx(Q["az"]) @ Rx(k * TAU / 3) @ Matrix.Rotation(CONE, 4, "Z"); c = Q["cyl"]
            if n == "H_bearingInner": put(o, R @ Ry(-Q["pitch"]), f"pitch{k}", k)
            elif n == "H_cylinder": put(o, R @ T(*c["pin"]) @ Ry(c["a"]), f"cyl{k}", k)
            elif n == "H_rod": put(o, R @ T(*c["eye"]) @ Ry(c["a"]), f"rod{k}", k)
            else: put(o, R, "hub", k)
    elif n in ("H_accumulator", "H_valves", "H_gauge", "H_needle"):
        c = 0
        for b in range(3):
            for s in ((-1, 1) if n == "H_accumulator" else (0,)):
                an = (b + 0.5) * TAU / 3 + s * C["accumulator"]["halfAngle"]; r = C["accumulator"]["r"] if n == "H_accumulator" else C["valves"]["r"]
                put(o, LINE @ Rx(Q["az"]) @ T(C["accumulator"]["x"] if n == "H_accumulator" else C["valves"]["x"], r * math.cos(an), r * math.sin(an)) @ Rx((b + 0.5) * TAU / 3), f"needle{b}" if n == "H_needle" else "hub", c); c += 1
    elif n.startswith("H_"): put(o, LINE @ Rx(Q["az"]) @ P, "hub")
    elif n in ("S_shaft", "S_lockDisc", "S_carrier1"): put(o, LINE @ P @ Rx(Q["carrier1"]), "hub")
    elif n in ("S_rollers1", "S_rollers2"): put(o, LINE @ P @ Rx(Q["cage"]), n)
    elif n in ("S_sun1", "S_carrier2"): put(o, LINE @ P @ Rx(Q["sun1"]), "mid")
    elif n in ("S_sun2", "S_wheel"): put(o, LINE @ P @ Rx(Q["sun2"]), "fast")
    elif n in HIGH: put(o, LINE @ P @ Rx(Q["high"]), "high")
    elif n in ("S_planet1", "S_planet2"):
        j = n[-1]; g = G["stage" + j]; r = g["ringRadius"] / g["ring"] * (g["sun"] + g["planet"])
        for k in range(3): c = Q["planets" + j][k]; put(o, LINE @ T(g["x"], r * math.cos(c), r * math.sin(c)) @ Rx(Q["spin" + j][k]), f"planet{j}{k}", k)
    elif n == "N_yawPinion" or n == "N_yawMotor":
        Y = C["yaw"]; r = Y["ringRadius"] * (1 - Y["pinion"] / Y["ring"])
        for k in range(Y["motors"]):
            an = math.radians(Y["firstDeg"] + k * 360 / Y["motors"]); pin = n == "N_yawPinion"
            put(o, T(r * math.cos(an), Y["pinionY"] if pin else Y["motorY"], -r * math.sin(an)) @ (Ry(Q["yawPin"][k]) if pin else Matrix()), f"yawPin{k}" if pin else "nac", k)
    elif n == "N_yawRing": put(o, P @ Ry(Q["ring"]), "tower")
    elif n == "N_hpuNeedle": put(o, P, "needle")
    elif n.startswith("S_"): put(o, LINE @ P, "nac")
    else: put(o, P, "nac")
print("bodies", len(bodies))
def near(p, q):
    if any(p["lo"][k] > q["hi"][k] + TOUCH or q["lo"][k] > p["hi"][k] + TOUCH for k in range(3)): return None
    hit = len(p["t"].overlap(q["t"]))
    if hit: return 0.0, hit
    s, l = (p, q) if len(p["v"]) < len(q["v"]) else (q, p); d = 1.0
    for v in s["v"]:
        r = l["t"].find_nearest(v, TOUCH)
        if r[0] is not None: d = min(d, r[3])
    if d > TOUCH:
        if "a" not in l: l["a"] = np.array([tuple(v) for v in l["v"]])
        A = l["a"]
        for k in np.nonzero(np.all((A > np.array(s["lo"]) - TOUCH) & (A < np.array(s["hi"]) + TOUCH), axis=1))[0]:
            r = s["t"].find_nearest(l["v"][int(k)], TOUCH)
            if r[0] is not None: d = min(d, r[3])
    if d <= TOUCH: return d, 0
    # one body wholly inside the other: three rays must agree, because one can graze an edge
    v = s["v"][0]; votes = 0
    for c in (Vector((0.577, 0.577, 0.578)), Vector((-0.31, 0.74, 0.597)), Vector((0.12, -0.55, 0.826))):
        c.normalize(); n = 0; x = v.copy()
        for _ in range(60):
            r = l["t"].ray_cast(x, c)
            if r[0] is None: break
            n += 1; x = r[0] + c * 1e-4
        votes += n % 2
    return (0.0, -1) if votes == 3 else None
link = list(range(len(bodies)))
def find(i):
    while link[i] != i: link[i] = link[link[i]]; i = link[i]
    return i
clash = {}; meet = {}; hits = {}
LO, HI = np.array([tuple(p["lo"]) for p in bodies]), np.array([tuple(p["hi"]) for p in bodies])
for i, p in enumerate(bodies):
    for j in i + 1 + np.nonzero(np.all((LO[i + 1:] <= HI[i] + TOUCH) & (HI[i + 1:] >= LO[i] - TOUCH), axis=1))[0]:
        q = bodies[int(j)]; same = p["g"] == q["g"]
        if same and find(i) == find(int(j)): continue # already joined
        r = near(p, q)
        if not r: continue
        if same: link[find(i)] = find(int(j))
        else:
            k = tuple(sorted((p["part"], q["part"]))); d = clash if r[0] == 0 else meet
            e = d.setdefault(k, [0, 0, []]); e[0] += 1; e[1] = max(e[1], r[1]); e[2] = [round(x, 2) for x in (LINE.inverted() if p["part"][0] != "N" else Matrix()) @ ((p["lo"] + p["hi"]) / 2)]
            if r[0] == 0: hits.setdefault(k, []).append([[b["part"], b["n"], [round(x, 2) for x in b["lo"]], [round(x, 2) for x in b["hi"]]] for b in (p, q)])
groups = {}
ROOF = {"N_cooler", "N_mast", "N_beacons"}  # fixed to the cover, which the application draws: they must reach below the roof line
for i, p in enumerate(bodies): groups.setdefault(p["g"], {}).setdefault(find(i), []).append(p)
loose = []
size = lambda b: sum((b["hi"] - b["lo"]))
for g, comp in groups.items():
    order = sorted(comp.values(), key=lambda c: -sum(size(b) for b in c))
    for c in order[1:]:
      if not (c[0]["part"] in ROOF | {"N_sonic1", "N_sonic2"} and any(b["part"] in ROOF and b["lo"].y < 6.75 for b in c)): loose.append((g, sorted({f'{b["part"]}#{b["inst"]}' for b in c}), len(c), [round(x, 2) for x in sum(((b["lo"] + b["hi"]) / 2 for b in c), Vector()) / len(c)], round(max(size(b) for b in c), 2)))
print("LOOSE", len(loose))
seen = {}
for g, parts, n, c, z in loose: seen.setdefault((g, tuple(sorted({p.split('#')[0] for p in parts}))), []).append((n, c, z))
for k, v in seen.items(): print("  ", k, len(v), "pieces, e.g.", v[0])
for k in clash: print("  DETAIL", k, hits[k][:3])
print("CLASH between bodies that move differently"); [print("  ", k, v) for k, v in sorted(clash.items())]
print("CONTACT without overlap"); [print("  ", k, v[:2]) for k, v in sorted(meet.items())]
json.dump({"loose": [[g, p] for g, p, *_ in loose], "clash": [list(k) for k in clash], "contact": [list(k) for k in meet]}, open(a[2], "w"))
