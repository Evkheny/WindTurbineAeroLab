"""Generic hub, drivetrain and yaw system, modelled by script.
  blender --background --factory-startup --python tools/blender_src/machine.py -- src/data/machine.json out.glb [preview.png]
Coordinates below are those of the application [m]: x downwind along the shaft, y up, z right looking downwind.
Node names: H_ = hub (origin at the rotor centre), S_ = shaft line (same origin, does not turn), N_ = nacelle (origin at the
tower top, horizontal). A part that is repeated is modelled once. Shapes are illustrative; only teeth, axes and pitch radii matter.
Run audit.py after any change: it finds loose bodies and bodies that go through something that moves differently.
"""
import json, math, sys
import bpy, bmesh
from mathutils import Matrix, Vector

args = sys.argv[sys.argv.index("--") + 1:]
C = json.load(open(args[0], encoding="utf-8"))
G1, G2, G3 = (C["gear"][k] for k in ("stage1", "stage2", "stage3"))
PI = math.pi
bpy.ops.wm.read_factory_settings(use_empty=True)

MATS = {}
def mat(name, rgb, metal, rough):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*rgb, 1); b.inputs["Metallic"].default_value = metal; b.inputs["Roughness"].default_value = rough
    MATS[name] = m
mat("cast", (0.30, 0.36, 0.41), 0.1, 0.55); mat("frame", (0.42, 0.45, 0.47), 0.1, 0.6); mat("steel", (0.62, 0.64, 0.66), 0.95, 0.28)
mat("gear", (0.50, 0.52, 0.55), 1.0, 0.24); mat("gear2", (0.55, 0.47, 0.34), 1.0, 0.28); mat("dark", (0.045, 0.05, 0.06), 0.3, 0.5); mat("red", (0.55, 0.05, 0.03), 0.1, 0.45)
mat("copper", (0.72, 0.32, 0.14), 0.9, 0.35); mat("chrome", (0.85, 0.86, 0.88), 1.0, 0.08); mat("oil", (0.75, 0.42, 0.04), 0.2, 0.4)
mat("blue", (0.05, 0.16, 0.34), 0.15, 0.42); mat("rubber", (0.02, 0.02, 0.02), 0.0, 0.85); mat("white", (0.75, 0.77, 0.79), 0.05, 0.5); mat("green", (0.03, 0.42, 0.12), 0.0, 0.5); mat("resin", (0.42, 0.10, 0.05), 0.0, 0.4); mat("amber", (0.9, 0.25, 0.02), 0.0, 0.3)

class Part:
    """collects closed bodies in application coordinates; each body has one material"""
    def __init__(s, name, origin=(0, 0, 0)):
        s.name, s.o, s.bm, s.slots = name, Vector(origin), bmesh.new(), []
    def slot(s, m):
        if m not in s.slots: s.slots.append(m)
        return s.slots.index(m)
    def add(s, verts, faces, m, M=None, weld=False):
        t = bmesh.new(); vs = [t.verts.new(v) for v in verts]
        for f in faces:
            if len(set(f)) > 2: t.faces.new([vs[i] for i in f])
        s.merge(t, m, M, weld)
    def merge(s, t, m, M=None, weld=False):
        if weld: bmesh.ops.remove_doubles(t, verts=t.verts, dist=1e-5); bmesh.ops.dissolve_degenerate(t, edges=t.edges, dist=1e-6)
        bmesh.ops.recalc_face_normals(t, faces=t.faces)
        if M: t.transform(M)
        k = s.slot(m)
        for f in t.faces: f.material_index = k; f.smooth = True
        me = bpy.data.meshes.new("t"); t.to_mesh(me); t.free(); s.bm.from_mesh(me); bpy.data.meshes.remove(me)
    # ---- bodies
    def lathe(s, prof, m, at=(0, 0, 0), axis="x", n=64):
        """closed profile [(along, radius)] turned around an axis through `at`"""
        v, f, k = [], [], len(prof)
        for i in range(n):
            a = 2 * PI * i / n
            for x, r in prof: v.append(turn(axis, x, r, a, at))
        for i in range(n):
            j = (i + 1) % n
            for q in range(k):
                w = (q + 1) % k
                f.append((i * k + q, i * k + w, j * k + w, j * k + q))
        s.add(v, f, m, weld=True)
    def ring(s, x0, x1, r0, r1, m, at=(0, 0, 0), axis="x", n=64, c=0.012):
        p = [(x0 + c, r1), (x1 - c, r1), (x1, r1 - c)] + ([(x1, r0 + c), (x1 - c, r0), (x0 + c, r0), (x0, r0 + c)] if r0 > 0 else [(x1, 0), (x0, 0)]) + [(x0, r1 - c)]
        s.lathe(p, m, at, axis, n)
    def cyl(s, x0, x1, r, m, at=(0, 0, 0), axis="x", n=32, c=0.008): s.ring(x0, x1, 0, r, m, at, axis, n, min(c, r * 0.3))
    def bolts(s, x0, x1, R, r, count, m="dark", at=(0, 0, 0), axis="x", first=0.0):
        for i in range(count):
            a = first + 2 * PI * i / count
            s.cyl(x0, x1, r, m, turn(axis, 0, R, a, at), axis, 6, 0.003)
    def box(s, c, size, m, bev=0.02, M=None):
        t = bmesh.new(); bmesh.ops.create_cube(t, size=1); t.transform(Matrix.Diagonal((*size, 1)))
        if bev: bmesh.ops.bevel(t, geom=t.edges[:], offset=min(bev, min(size) * 0.3), segments=2, affect="EDGES", profile=0.5)
        s.merge(t, m, Matrix.Translation(c) @ (M or Matrix()))
    def prism(s, poly, z0, z1, m):
        """polygon in x-y, extruded along z"""
        n = len(poly); t = bmesh.new()
        a = [t.verts.new((x, y, z0)) for x, y in poly]; b = [t.verts.new((x, y, z1)) for x, y in poly]
        t.faces.new(a); t.faces.new(b)
        for i in range(n): t.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
        bmesh.ops.recalc_face_normals(t, faces=t.faces)
        bmesh.ops.bevel(t, geom=[e for e in t.edges], offset=0.02, segments=2, affect="EDGES", profile=0.5)
        s.merge(t, m)
    def tube(s, pts, r, m, n=10):
        P = smooth([Vector(p) for p in pts]); v, f = [], []; u = None
        for i, p in enumerate(P):
            d = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized()
            u = (u - d * u.dot(d)).normalized() if u else d.orthogonal().normalized()
            w = d.cross(u)
            v += [p + r * (math.cos(2 * PI * k / n) * u + math.sin(2 * PI * k / n) * w) for k in range(n)]
        for i in range(len(P) - 1):
            for k in range(n): f.append((i * n + k, i * n + (k + 1) % n, (i + 1) * n + (k + 1) % n, (i + 1) * n + k))
        f += [tuple(range(n)), tuple(range((len(P) - 1) * n, len(P) * n))]
        s.add(v, f, m)
    def gear(s, N, rp, width, bore, m, internal=False, helix=0.0, at=(0, 0, 0), axis="x"):
        """tooth 1 centred at angle 0; pitch radius rp; involute flanks, 20 deg pressure angle, small backlash"""
        mod = 2 * rp / N; hp = PI / (2 * N) * 0.965; sg = -1 if internal else 1
        rb = rp * math.cos(math.radians(20)); inv = lambda r: math.tan(math.acos(min(1, rb / r))) - math.acos(min(1, rb / r)); i20 = inv(rp)
        tip, root = rp + sg * mod * (0.9 if internal else 1), rp - sg * 1.25 * mod
        half = lambda r: min(PI / N * 0.97, hp - sg * (inv(max(r, rb)) - i20))
        rr = [root + (tip - root) * q for q in (0, 0.25, 0.5, 0.75, 1)]
        prof = [(-half(r), r) for r in rr] + [(half(r), r) for r in reversed(rr)]
        K = 5 if helix else 1; v, f = [], []; M = N * len(prof)
        for k in range(K + 1):
            x = width * (k / K - 0.5); tw = math.tan(helix) * x / rp
            for i in range(N):
                for a, r in prof: v.append(turn(axis, x, r, 2 * PI * i / N + a + tw, at))
        base = len(v)
        for x in (-width / 2, width / 2):
            tw = math.tan(helix) * x / rp
            for i in range(N):
                for a, r in prof: v.append(turn(axis, x, bore, 2 * PI * i / N + a + tw, at))
        for i in range(M):
            j = (i + 1) % M
            for k in range(K): f.append((k * M + i, k * M + j, (k + 1) * M + j, (k + 1) * M + i))
            f.append((i, j, base + j, base + i)); f.append((K * M + i, K * M + j, base + M + j, base + M + i)); f.append((base + i, base + j, base + M + j, base + M + i))
        s.add(v, f, m)
    def cut(s, make, solver="EXACT"):
        """subtract the bodies added by make(part)"""
        o = s.object(); t = Part("cutter"); make(t); c = t.object()
        d = o.modifiers.new("b", "BOOLEAN"); d.object = c; d.operation = "DIFFERENCE"; d.solver = solver; d.use_self = True
        s.apply(o, c)
    def fuse(s, make):
        o = s.object(); t = Part("fuse"); make(t); c = t.object()
        d = o.modifiers.new("b", "BOOLEAN"); d.object = c; d.operation = "UNION"; d.solver = "EXACT"; d.use_self = True
        s.apply(o, c)
    def apply(s, o, c):
        g = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(g))
        s.bm = bmesh.new(); s.bm.from_mesh(me)
        for x in (o, c): bpy.data.objects.remove(x)
        for f in s.bm.faces: f.smooth = True
    def object(s, final=False):
        me = bpy.data.meshes.new(s.name); s.bm.to_mesh(me); s.bm.free()
        for m in s.slots: me.materials.append(MATS[m])
        o = bpy.data.objects.new(s.name, me); bpy.context.collection.objects.link(o)
        if final: # application axes -> Blender axes; the exporter turns them back
            me.transform(Matrix.Translation(-s.o)); me.transform(Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1))))
            o.location = (s.o.x, -s.o.z, s.o.y); me.set_sharp_from_angle(angle=math.radians(32))
        return o
    def done(s): s.object(True)
    def take(s, q, m):
        """add the finished bodies of another part"""
        o = q.object(); k = s.slot(m)
        for f in o.data.polygons: f.material_index = k
        s.bm.from_mesh(o.data); bpy.data.objects.remove(o)

def turn(axis, x, r, a, at):
    """x axis: angle 0 up, growing towards +z. y axis: angle 0 at +x, growing towards -z. z axis: angle 0 at +x, towards +y (right-hand rule)"""
    c, q = r * math.cos(a), r * math.sin(a)
    p = {"x": (x, c, q), "y": (c, x, -q), "z": (c, q, x)}[axis]
    return Vector(p) + Vector(at)
def smooth(P, n=6):
    if len(P) < 3: return P
    out = []
    for i in range(len(P) - 1):
        a, b, c, d = P[max(i - 1, 0)], P[i], P[i + 1], P[min(i + 2, len(P) - 1)]
        for k in range(n):
            t = k / n; out.append(0.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return out + [P[-1]]
def rot3(p, k):
    a = 2 * PI * k / 3; c, s = math.cos(a), math.sin(a)
    return (p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c)

# ================================================================ hub
P = C["pitchCylinder"]; YB = P["trunnion"][1]; TR = P["trunnion"]
h = Part("H_casting")
BLADE = lambda k: Matrix.Rotation(2 * PI * k / 3, 4, "X") @ Matrix.Rotation(math.radians(4), 4, "Z") # blades lean forward by the cone angle
def tubeb(p, k, r0, r1, y0, y1): # blade tube k, as a solid
    t = Part("x"); t.cyl(y0, y1, r1, "cast", axis="y", n=72)
    t.bm.transform(BLADE(k)); me = bpy.data.meshes.new("t"); t.bm.to_mesh(me); p.slot("cast"); p.bm.from_mesh(me)
h.lathe([(-2.0, 0), (-2.0, 1.5), (-1.7, 1.95), (0, 2.2), (1.5, 1.75), (2.0, 1.45), (2.2, 1.42), (2.2, 0)], "cast", n=72)
def hole(t, k):
    t.cyl(-3, -1.0, 0.235, "cast", (0, TR[1], TR[2]), n=32); t.bm.transform(BLADE(k))
for k in range(3): h.fuse(lambda t, k=k: tubeb(t, k, 0, 2.16, 0, 1.84))
def inner(t):
    t.lathe([(-1.8, 0), (-1.8, 1.35), (-1.5, 1.7), (0, 1.95), (1.4, 1.5), (1.85, 1.1), (1.85, 0)], "cast", n=64)
h.cut(inner)
for k in range(3): h.cut(lambda t, k=k: tubeb(t, k, 0, 1.88, 0.3, 2.5))
h.cut(lambda t: t.cyl(-3, -1, 0.75, "cast", n=48)); h.cut(lambda t: t.cyl(1, 3, 0.62, "cast", n=48))
for k in range(3):
    h.cut(lambda t, k=k: hole(t, k))
    def pocket(t): t.cyl(TR[1] - 0.31, TR[1] + 0.31, 0.075, "cast", (TR[0], 0, TR[2]), "y", 24); t.bm.transform(BLADE(k)) # room for the pivot pins
    h.cut(pocket)
h.bolts(2.08, 2.26, 1.33, 0.032, 48, "dark"); h.done()

b = Part("H_bearingOuter"); b.ring(1.84, 2.06, 1.954, 2.24, "steel", axis="y", n=96); b.bolts(2.04, 2.1, 2.17, 0.026, 60, axis="y"); b.done()
b = Part("H_bearingInner"); b.ring(1.848, 2.06, 1.74, 1.95, "gear", axis="y", n=96); b.bolts(1.67, 1.705, 1.79, 0.024, 60, axis="y")
# crank plate carrying the rod eye
e = math.radians(P["eyeDeg"]); ex, ez = P["crank"] * math.cos(e), P["crank"] * math.sin(e)
b.ring(1.70, 1.852, 0.42, 1.84, "cast", axis="y", n=72)
b.cyl(YB - 0.12, 1.72, 0.075, "chrome", (ex, 0, ez), "y", 24); b.box((ex, 1.68, ez), (0.36, 0.08, 0.36), "cast", 0.03); b.done()
# cylinder along +x, origin at the trunnion
c = Part("H_cylinder"); c.ring(-0.48, 0.88, 0.095, 0.135, "blue", n=32); c.cyl(-0.56, -0.475, 0.15, "steel", n=32); c.ring(0.86, 0.945, 0.053, 0.155, "steel", n=32)
for q in (-1, 1): c.cyl(*sorted((q * 0.12, q * 0.285)), 0.05, "chrome", axis="y", n=20) # two stub pins, clear of the bore
c.ring(-0.075, 0.075, 0.13, 0.185, "steel", n=32); c.bolts(0.94, 0.955, 0.125, 0.012, 8); c.bolts(-0.58, -0.55, 0.12, 0.012, 8)
c.box((0.42, 0.15, 0), (0.8, 0.05, 0.07), "steel", 0.01); c.done()
c = Part("H_rod"); c.cyl(-1.58, -0.10, 0.05, "chrome", n=24); c.ring(-0.05, 0.05, 0.078, 0.13, "steel", axis="y", n=28); c.cyl(-0.155, -0.10, 0.07, "steel", n=20)
c.ring(-1.58, -1.50, 0.0, 0.092, "steel", n=28); c.done()
c = Part("H_trunnion") # bracket on the front wall
for y in (-0.24, 0.24):
    q = Part("x"); q.box((TR[0] - 0.02, TR[1] + y, TR[2]), (0.24, 0.07, 0.28), "steel", 0.015); q.cut(lambda t: t.cyl(TR[1] + y - 0.1, TR[1] + y + 0.1, 0.0535, "steel", (TR[0], 0, TR[2]), "y", 28)); c.take(q, "steel")
    c.box((TR[0] - 0.13, TR[1] + y, TR[2]), (0.05, 0.14, 0.42), "steel", 0.01)
c.done()
# accumulators and valve block, between blades, on a front frame
c = Part("H_accumulator")
c.lathe([(-0.50, 0), (-0.49, 0.07), (-0.44, 0.13), (-0.36, 0.155), (0.36, 0.155), (0.44, 0.13), (0.49, 0.07), (0.50, 0)], "oil", n=32); c.cyl(0.49, 0.60, 0.04, "steel", n=16); c.cyl(-0.56, -0.49, 0.03, "steel", n=16)
for x in (-0.25, 0.25): c.ring(x - 0.03, x + 0.03, 0.15, 0.17, "dark", n=32)
c.done()
c = Part("H_valves"); c.box((0, 0, 0), (0.34, 0.20, 0.30), "steel", 0.015)
for i, x in enumerate((-0.1, 0.0, 0.1)): c.cyl(0.10, 0.27, 0.036, "blue" if i else "red", (x, 0, -0.06), "y", 18); c.cyl(0.10, 0.20, 0.03, "dark", (x, 0, 0.08), "y", 18)
c.done()
def spot(axis, d, r, a, at): # angle zero points up and grows clockwise for who looks at the dial
    return Vector((at[0] + d, at[1] + r * math.cos(a), at[2] + r * math.sin(a)) if axis == "x" else (at[0] - r * math.sin(a), at[1] + r * math.cos(a), at[2] + d))
def dial(t, n, axis, at, R, side):
    """pressure gauge 0 to 400 bar over 270 degrees, facing `side` of the axis; green: working band"""
    q = lambda a, r, d: spot(axis, d * side, r, a, at); cyl = lambda d0, d1, r, m: t.cyl(*sorted((d0 * side, d1 * side)), r, m, at, axis, 40, 0.004)
    cyl(0, 0.035, R, "dark"); cyl(0.034, 0.038, R * 0.93, "white")
    ang = lambda bar: math.radians(-135 + 270 * bar / 400)
    rot = {"x": "X", "z": "Z"}[axis]
    for b in range(0, 401, 25): t.box(q(ang(b), R * 0.80, 0.040), (0.004, R * (0.20 if b % 100 == 0 else 0.12), 0.006) if axis == "x" else (0.006, R * (0.20 if b % 100 == 0 else 0.12), 0.004), "dark", 0, Matrix.Rotation(ang(b) * (1 if axis == "x" else 1), 4, rot))
    for b in range(C["hydraulics"]["onBar"], C["hydraulics"]["offBar"] + 1, 5): t.box(q(ang(b), R * 0.64, 0.040), (0.004, R * 0.08, R * 0.07) if axis == "x" else (R * 0.07, R * 0.08, 0.004), "green", 0, Matrix.Rotation(ang(b), 4, rot))
def needle(t, axis, at, R, side):
    d = 0.052 * side
    t.cyl(*sorted((0.041 * side, 0.060 * side)), R * 0.12, "dark", at, axis, 20, 0.002)
    t.box(spot(axis, d, R * 0.33, 0, at), (0.006, R * 0.88, R * 0.055) if axis == "x" else (R * 0.055, R * 0.88, 0.006), "red", 0)
c = Part("H_gauge"); c.cyl(-0.20, -0.165, 0.03, "steel", n=16); dial(c, "g", "x", (-0.195, 0, 0), 0.105, -1); c.done()
c = Part("H_needle"); needle(c, "x", (-0.195, 0, 0), 0.105, -1); c.done()
c = Part("H_frontFrame"); c.ring(-2.10, -1.99, 0.76, 1.08, "frame", n=72); c.bolts(-2.12, -2.08, 0.92, 0.018, 24)
for k in range(3):
    for s in (-1, 1): c.box(rot3((-2.62, -0.80, 0.19 * s), k), (1.10, 0.03, 0.12), "frame", 0.008, Matrix.Rotation(2 * PI * k / 3, 4, "X")) # rails under the accumulators
    c.box(rot3((-2.33, -0.775, 0), k), (0.34, 0.03, 0.42), "frame", 0.008, Matrix.Rotation(2 * PI * k / 3, 4, "X")) # plate of the valve block
c.done()
c = Part("H_rotaryUnion"); c.cyl(-0.35, 0.0, 0.16, "steel", n=32); c.cyl(0.0, 0.5, 0.11, "dark", n=28); c.cyl(0.49, 11.42, 0.030, "steel", n=14) # through the hollow shafts to the back of the gearbox
for k in range(3):
    c.tube([rot3(p, k) for p in ((-0.25, -0.15, 0.03), (-0.6, -0.45, 0.05), (-1.6, -0.60, 0.05), (-2.0, -0.64, 0.05), (-2.25, -0.66, 0.05))], 0.022, "rubber")
    c.tube([rot3(p, k) for p in ((-0.25, -0.15, -0.05), (-0.65, -0.45, -0.05), (-1.6, -0.6, -0.06), (-2.0, -0.64, -0.06), (-2.25, -0.66, -0.06))], 0.022, "rubber")
c.done()

# ================================================================ shaft line
b1, b2 = C["bearing1X"], C["bearing2X"]
s = Part("S_shaft")
s.lathe([(2.2, 0.32), (2.2, 1.42), (2.42, 1.42), (2.5, 1.30), (2.75, 0.98), (b1 - 0.45, 0.80), (b1 + 0.45, 0.80), (b1 + 0.6, 0.76), (b2 - 0.5, 0.60), (b2 + 0.4, 0.60), (b2 + 0.5, 0.56), (7.95, 0.56), (7.95, 0.32)], "steel", n=80)
s.bolts(2.40, 2.50, 1.36, 0.032, 48)
for x, ri, w in ((b1, 0.80, 0.24), (b2, 0.60, 0.22)): s.ring(x - w, x + w, ri - 0.01, ri + 0.05, "gear", n=80) # inner rings, pressed on the shaft
s.done()
s = Part("S_lockDisc") # disc with holes for the locking pins
s.ring(2.86, 2.98, 0.9, 1.40, "gear", n=80); s.cut(lambda t: t.bolts(2.8, 3.05, 1.25, 0.06, 24)); s.done()
s = Part("S_lockPins")
for a in (PI - 0.5, PI + 0.5): p = turn("x", 0, 1.25, a, (0, 0, 0)); s.cyl(3.02, 3.36, 0.055, "chrome", p, n=20); s.cyl(3.10, 3.62, 0.10, "red", p, n=24)
s.done()
def bearing(k, x, ri, w):
    ro = ri + 0.30
    t = Part(f"S_bearing{k}"); t.ring(x - w, x + w, ro - 0.05, ro, "steel", n=80); t.done()
    t = Part(f"S_housing{k}"); t.ring(x - w - 0.10, x + w + 0.10, ro + 0.001, ro + 0.16, "cast", n=80)
    for q in (-1, 1): t.ring(x + q * (w + 0.12) - 0.03, x + q * (w + 0.12) + 0.03, ri + 0.03, ro + 0.12, "cast", n=80); t.bolts(x + q * (w + 0.165) - 0.02, x + q * (w + 0.165) + 0.02, ro + 0.06, 0.018, 24)
    for z in (-1, 1): t.box((x, -0.35, z * (ro + 0.22)), (2 * w + 0.2, 0.5, 0.42), "cast", 0.04)
    t.done()
    t = Part(f"S_rollers{k}"); n = 26 if k == 1 else 22; rr = 0.096
    rm = ri + 0.05 + rr + 0.004
    for q in (-0.5, 0.5):
        for i in range(n): t.lathe([(-w * 0.42, 0), (-w * 0.42, rr * 0.88), (0, rr), (w * 0.42, rr * 0.88), (w * 0.42, 0)], "chrome", turn("x", x + q * w, rm, 2 * PI * (i + (q > 0) / 2) / n, (0, 0, 0)), n=14)
    t.ring(x - 0.02, x + 0.02, ri + 0.09, ri + 0.2, "gear2", n=64); t.done()
bearing(1, b1, 0.80, 0.24); bearing(2, b2, 0.60, 0.22)

def planetary(k, G, shaft_r, sun_bore):
    x, w, R = G["x"], G["width"], G["ringRadius"]; m = R / G["ring"]; rs, rp = G["sun"] * m, G["planet"] * m; cd = rs + rp
    t = Part(f"S_ring{k}"); t.gear(G["ring"], R, w, R + 0.13, "gear", True, at=(x, 0, 0)); t.bolts(x - w / 2 - 0.02, x + w / 2 + 0.02, R + 0.09, 0.018, 36); t.done()
    t = Part(f"S_sun{k}", (x, 0, 0)); t.gear(G["sun"], rs, w * 1.06, sun_bore, "gear", at=(x, 0, 0)); t.done()
    t = Part(f"S_planet{k}", (0, 0, 0)); t.gear(G["planet"], rp, w, rp * 0.52, "gear2"); t.ring(-w / 2, w / 2, rp * 0.36, rp * 0.52, "steel", n=40)
    for i in range(6): t.cyl(w / 2 - 0.001, w / 2 + 0.012, rp * 0.05, "dark", turn("x", 0, rp * 0.75, i * PI / 3 + 0.2, (0, 0, 0)), n=16)
    t.done()
    t = Part(f"S_carrier{k}")
    for q, r0 in ((-1, 0.0), (1, rs * 1.25)): # plates in the shape of three lobes
        x0 = x + q * (w / 2 + 0.09)
        t.ring(x0 - 0.05, x0 + 0.05, r0 if r0 else 0.036, cd * 0.86 + 0.02, "cast", n=64)
        for i in range(3): t.cyl(x0 - 0.055, x0 + 0.055, rp * 0.52, "cast", turn("x", 0, cd, 2 * PI * i / 3, (0, 0, 0)), n=36)
    for i in range(3):
        t.cyl(x - w / 2 - 0.18, x + w / 2 + 0.18, rp * 0.355, "steel", turn("x", 0, cd, 2 * PI * i / 3, (0, 0, 0)), n=32)
        t.cyl(x - w / 2 - 0.1, x + w / 2 + 0.1, rp * 0.16, "cast", turn("x", 0, cd * 0.98, 2 * PI * (i + 0.5) / 3, (0, 0, 0)), n=20)
    t.ring(x - w / 2 - shaft_r[1], x - w / 2 - 0.13, 0.036, shaft_r[0], "steel", n=48)
    return t
t = planetary(1, G1, (0.62, 0.42), 0.036); t.bolts(7.92, 7.965, 0.59, 0.02, 20); t.done()
planetary(2, G2, (0.17, 0.78), 0.036).done()
x3, w3, a3 = G3["x"], G3["width"], G3["centre"]; rw = a3 * G3["wheel"] / (G3["wheel"] + G3["pinion"]); rq = a3 - rw; hx = math.radians(G3["helixDeg"])
t = Part("S_wheel", (x3, 0, 0)); t.gear(G3["wheel"], rw, w3, rw * 0.84, "gear", helix=hx, at=(x3, 0, 0)); t.ring(x3 - 0.05, x3 + 0.05, 0.14, rw * 0.85, "gear2", n=56); t.ring(x3 - w3 / 2, x3 + w3 / 2, 0.04, 0.19, "steel", n=36)
for i in range(6): t.cyl(x3 - 0.052, x3 + 0.052, 0.07, "dark", turn("x", 0, rw * 0.55, i * PI / 3, (0, 0, 0)), n=20)
t.ring(G2["x"] + G2["width"] / 2 - 0.02, x3 + 0.40, 0.036, 0.10, "steel", n=40); t.done()
t = Part("S_pinion", (x3, 0, a3)); t.gear(G3["pinion"], rq, w3 * 1.0, 0.07, "gear", helix=-hx, at=(x3, 0, a3)); t.cyl(x3 - 0.47, 12.03, 0.085, "steel", (0, 0, a3), n=28); t.done()
# casing
t = Part("S_casing"); r1, r2 = G1["ringRadius"] + 0.15, G2["ringRadius"] + 0.15; xa, xb = G1["x"] - G1["width"] / 2, G1["x"] + G1["width"] / 2; xc, xd = G2["x"] - G2["width"] / 2, G2["x"] + G2["width"] / 2
t.lathe([(7.86, 0.624), (7.86, 0.95), (xa - 0.12, r1 + 0.02), (xb + 0.10, r1 + 0.02), (xb + 0.24, r2 + 0.05), (xd + 0.10, r2 + 0.05), (xd + 0.10, r2 - 0.02), (xb + 0.27, r2 - 0.02), (xb + 0.08, r1 - 0.05), (xa - 0.08, r1 - 0.05), (7.93, 0.9), (7.93, 0.624)], "blue", n=80)
for x in (xa - 0.1, xb + 0.08): t.ring(x - 0.03, x + 0.03, r1 + 0.021, r1 + 0.09, "blue", n=80); t.bolts(x - 0.06, x + 0.06, r1 + 0.055, 0.02, 40)
# rear box around the parallel stage: outline of two circles and their common tangents
def hull(R1, R2, n=36):
    be = math.acos((R1 - R2) / a3); arc = lambda R, z, a, b: [(R * math.sin(a + (b - a) * i / n), z + R * math.cos(a + (b - a) * i / n)) for i in range(n + 1)]
    return arc(R1, 0, be, 2 * PI - be) + arc(R2, a3, -be, be)
o1, o2 = hull(r2 + 0.05, rq + 0.28), hull(r2 - 0.01, rq + 0.22); n = len(o1); X0, X1 = xd + 0.09, x3 + 0.34
def tubewall(p, oa, ob, xa, xb):
    v = [(x, y, z) for x in (xa, xb) for o in (oa, ob) for y, z in o]; f = []
    for i in range(n):
        j = (i + 1) % n; f += [(i, j, 2 * n + j, 2 * n + i), (n + i, n + j, 3 * n + j, 3 * n + i), (i, j, n + j, n + i), (2 * n + i, 2 * n + j, 3 * n + j, 3 * n + i)]
    p.add(v, f, "blue")
tubewall(t, o1, o2, X0, X1)
ci = [((r2 - 0.015) * y / math.hypot(y, z), (r2 - 0.015) * z / math.hypot(y, z)) for y, z in o1]
tubewall(t, o1, ci, X0 - 0.02, X0 + 0.04) # front cover, open where the second stage enters
for x in (x3 - 0.45, X1): # wall between the stages and back cover, bored for both shafts
    q = Part("x"); v = [(u, y, z) for u in (x, x + 0.05) for y, z in o1]; q.add(v, [tuple(range(n)), tuple(range(n, 2 * n))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], "blue")
    q.cut(lambda k: (k.cyl(x - 0.2, x + 0.2, 0.1035, "blue", n=40), k.cyl(x - 0.2, x + 0.2, 0.0885, "blue", (0, 0, a3), n=40))); t.take(q, "blue")
    t.ring(x + 0.04, x + 0.10, 0.0885, 0.20, "blue", (0, 0, a3), n=40); t.ring(x + 0.04, x + 0.10, 0.1035, 0.24, "blue", n=40)
t.bolts(X1 + 0.09, X1 + 0.12, 0.17, 0.014, 10, at=(0, 0, a3)); t.bolts(X1 + 0.09, X1 + 0.12, 0.22, 0.014, 12)
t.ring(9.33, 9.39, 0.1735, r2 - 0.01, "blue", n=80) # diaphragm between the planetary stages
t.ring(X1 + 0.09, X1 + 0.24, 0.0335, 0.14, "steel", n=36) # fixed side of the oil union
t.done()
# torque arms and their elastic supports
S = C["torqueArmSpan"] / 2; xm = xa - 0.18
t = Part("S_torqueArms")
for q in (-1, 1): t.prism([(xm - 0.13, -0.24), (xm + 0.13, -0.24), (xm + 0.13, 0.24), (xm - 0.13, 0.24)], *sorted((q * (r1 - 0.12), q * (S + 0.22))), "blue"); t.cyl(-0.38, 0.38, 0.05, "chrome", (xm, 0, q * S), "y", 20)
t.ring(xm - 0.12, xm + 0.12, 1.24, r1 + 0.10, "blue", n=72); t.done()
t = Part("S_armSupports")
for q in (-1, 1):
    for y in (-1, 1):
        for i in range(3): t.cyl(y * (0.27 + 0.035 * i) - 0.014, y * (0.27 + 0.035 * i) + 0.014, 0.16, "rubber" if i % 2 == 0 else "steel", (xm, 0, q * S), "y", 28)
        t.box((xm, y * 0.41, q * S), (0.46, 0.08, 0.42), "frame", 0.015)
    for x in (-0.19, 0.19): t.box((xm + x, 0, q * S), (0.05, 0.8, 0.36), "frame", 0.01)
t.done()
# high-speed line
A = (0, 0, a3)
t = Part("S_brakeDisc", (11.75, 0, a3)); t.ring(11.72, 11.78, 0.085, 0.46, "steel", A, n=64); t.cyl(11.64, 11.9, 0.13, "steel", A, n=28); t.done()
t = Part("S_brakeCaliper")
for x in (11.655, 11.845): t.box((x, 0.36, a3), (0.10, 0.30, 0.36), "red", 0.02)
t.box((11.75, 0.545, a3), (0.29, 0.09, 0.36), "red", 0.02); t.box((11.44, 0.42, a3), (0.50, 0.09, 0.30), "red", 0.015); t.done() # with its arm to the gearbox
t = Part("S_coupling", (12.5, 0, a3))
for x in (12.05, 12.95): t.ring(x - 0.03, x + 0.03, 0.05, 0.25, "steel", A, n=40); t.bolts(x - 0.05, x + 0.05, 0.205, 0.016, 12, at=A); t.ring(x + (0.05 if x < 12.5 else -0.05) - 0.018, x + (0.05 if x < 12.5 else -0.05) + 0.018, 0.12, 0.24, "amber", A, n=40)
t.ring(12.1, 12.9, 0.12, 0.155, "dark", A, n=36); t.done()
t = Part("S_genRotor", (14.5, 0, a3)); t.cyl(12.94, 16.75, 0.085, "steel", A, n=28); t.ring(13.75, 15.25, 0.075, 0.47, "dark", A, n=72)
for i in range(48): t.box(Vector((14.5, 0, 0)) + turn("x", 0, 0.476, 2 * PI * i / 48, A), (1.62, 0.030, 0.034), "copper", 0, Matrix.Rotation(2 * PI * i / 48, 4, "X"))
for x in (13.62, 15.38): t.ring(x - 0.10, x + 0.10, 0.40, 0.475, "copper", A, n=60)
for x in (13.45,): # fan
    for i in range(12): t.box(Vector((x, 0, 0)) + turn("x", 0, 0.27, 2 * PI * i / 12, A), (0.10, 0.40, 0.012), "steel", 0, Matrix.Rotation(2 * PI * i / 12, 4, "X"))
t.done()
t = Part("S_genStator"); t.ring(13.75, 15.25, 0.545, 0.823, "steel", A, n=72)
for i in range(60): t.box(Vector((14.5, 0, 0)) + turn("x", 0, 0.533, 2 * PI * i / 60, A), (1.66, 0.034, 0.030), "copper", 0, Matrix.Rotation(2 * PI * i / 60, 4, "X"))
for x in (13.60, 15.40): t.ring(x - 0.12, x + 0.12, 0.52, 0.66, "copper", A, n=60)
t.done()
t = Part("S_genCase"); t.lathe([(13.25, 0.12), (13.25, 0.80), (13.33, 0.88), (15.67, 0.88), (15.75, 0.80), (15.75, 0.12), (15.69, 0.12), (15.69, 0.78), (15.65, 0.82), (13.35, 0.82), (13.31, 0.78), (13.31, 0.12)], "blue", A, n=72)
for i in range(36):
    if 5 < i < 31 or 1: t.box(Vector((14.5, 0, 0)) + turn("x", 0, 0.90, 2 * PI * i / 36, A), (2.1, 0.06, 0.018), "blue", 0, Matrix.Rotation(2 * PI * i / 36, 4, "X"))
t.box((14.5, 1.18, a3), (1.9, 0.52, 1.2), "blue", 0.05)
for x in (13.8, 15.2):
    for z in (-0.62, 0.62): t.box((x, -0.76, a3 + z), (0.34, 0.42, 0.30), "blue", 0.03)
for x in (13.28, 15.72): t.ring(x - 0.05, x + 0.05, 0.0885, 0.20, "steel", A, n=40) # bearings
t.done()
t = Part("S_slipRings", (16.2, 0, a3))
for i in range(3): t.ring(16.02 + 0.14 * i, 16.10 + 0.14 * i, 0.08, 0.21, "copper", A, n=48)
t.cyl(15.98, 16.5, 0.12, "rubber", A, n=36); t.done()
t = Part("S_brushes")
for i in range(3):
    for q in (-1, 1): t.box((16.06 + 0.14 * i, q * 0.27, a3), (0.06, 0.12, 0.08), "dark", 0.008); t.box((16.06 + 0.14 * i, q * 0.36, a3), (0.09, 0.08, 0.12), "steel", 0.008)
for q in (-1, 1): t.box((16.11, q * 0.42, a3), (0.70, 0.05, 0.14), "frame", 0.01)
t.ring(15.745, 15.80, 0.21, 0.46, "steel", A, n=48); t.done()

# ================================================================ nacelle: origin at the tower top
TILT = math.radians(6); OV, TS = 8.67440354, 3.09327793
def S2N(p): # shaft line -> nacelle
    x, y, z = p; c, q = math.cos(TILT), math.sin(TILT)
    return (-OV * c + x * c + y * q, TS + OV * q - x * q + y * c, z)
Y = C["yaw"]; RR = Y["ringRadius"]; rpY = RR * Y["pinion"] / Y["ring"]; RC = RR - rpY
# the inner ring of the yaw bearing carries the teeth and stands on the tower; the outer ring hangs from the bedplate
t = Part("N_yawRing"); t.gear(Y["ring"], RR, 0.20, RR + 0.16, "gear", True, at=(0, 0.02, 0), axis="y")
t.ring(-0.12, -0.075, RR + 0.03, 2.20, "steel", axis="y", n=96) # tower flange
t.ring(-0.16, -0.115, 1.43, 2.20, "steel", axis="y", n=96); t.bolts(0.11, 0.145, RR + 0.10, 0.022, 72, axis="y"); t.done() # brake disc below the teeth
t = Part("N_yawBearing"); t.ring(-0.04, 0.37, RR + 0.1635, RR + 0.36, "steel", axis="y", n=96); t.done()
t = Part("N_yawPinion"); t.gear(Y["pinion"], rpY, 0.18, 0.04, "gear2", axis="y"); t.cyl(-0.10, Y["motorY"] - Y["pinionY"] + 0.048, 0.07, "steel", axis="y", n=28); t.done()
t = Part("N_yawMotor") # origin on the pinion axis, on top of the bedplate; the nose goes through the bore of the bedplate
t.ring(-0.24, 0.02, 0.0735, 0.17, "cast", axis="y", n=40)
t.ring(0.0, 0.055, 0.0735, 0.27, "cast", axis="y", n=40); t.bolts(0.05, 0.08, 0.243, 0.014, 12, axis="y")
for i, r in enumerate((0.215, 0.20, 0.18, 0.16)): t.cyl(0.05 + 0.13 * i, 0.182 + 0.13 * i, r, "cast", axis="y", n=36)
t.cyl(0.565, 0.625, 0.17, "steel", axis="y", n=32); t.cyl(0.62, 0.935, 0.125, "blue", axis="y", n=32)
for i in range(18): t.box(turn("y", 0.775, 0.132, 2 * PI * i / 18, (0, 0, 0)), (0.026, 0.27, 0.008), "blue", 0, Matrix.Rotation(2 * PI * i / 18, 4, "Y"))
t.cyl(0.93, 1.02, 0.135, "dark", axis="y", n=32); t.box((0.15, 0.78, 0), (0.08, 0.14, 0.12), "dark", 0.01); t.done()
t = Part("N_yawBrakes") # calipers between the motors: they hang from the bedplate and grip the disc from inside
for i in range(8):
    a = math.radians(45 * i); M = Matrix.Rotation(a, 4, "Y"); at = lambda r, y: (lambda p: (p.x, y, p.z))(turn("y", 0, r, a, (0, 0, 0)))
    t.box(at(1.32, 0.05), (0.13, 0.66, 0.30), "red", 0.015, M)
    t.box(at(1.42, -0.0635), (0.29, 0.097, 0.30), "red", 0.012, M); t.box(at(1.42, -0.212), (0.29, 0.097, 0.30), "red", 0.012, M)
t.done()
t = Part("N_bedplate"); q = Part("x"); q.ring(0.36, 0.52, 1.25, 2.62, "frame", axis="y", n=80)
for k in range(Y["motors"]): q.cut(lambda c, k=k: c.cyl(0.2, 0.7, 0.172, "frame", turn("y", 0, RC, math.radians(Y["firstDeg"] + k * 360 / Y["motors"]), (0, 0, 0)), "y", 40))
t.take(q, "frame")
ZC = 1.19 # the cheeks run between the yaw motors
for q in (-1, 1):
    B = lambda x, y: S2N((x, y, 0))[:2]
    z0, z1 = sorted((q * (ZC - 0.09), q * (ZC + 0.09)))
    t.prism([B(3.35, -0.60), B(7.15, -0.60), B(7.35, -1.35), (1.9, 0.52), (1.9, 0.40), (-1.6, 0.40), B(3.35, -1.75)], z0, z1, "frame")
    for x, zf in ((b1, 1.32), (b2, 1.12)): t.box(S2N((x, -0.64, q * zf)), (0.66, 0.12, 0.46), "frame", 0.02, Matrix.Rotation(-TILT, 4, "Z"))
    t.box((5.3, 0.45, q * 1.35), (7.2, 0.30, 0.24), "frame", 0.02)
    t.box(S2N((xm, -0.72, q * S)), (0.7, 0.55, 0.5), "frame", 0.03); t.box((S2N((xm, 0, 0))[0], 1.32, q * S), (0.5, 1.90, 0.34), "frame", 0.03)
t.prism([(S2N((3.5, 0, 0))[0], 1.6), (S2N((3.9, 0, 0))[0], 1.6), (S2N((3.9, 0, 0))[0], 2.05), (S2N((3.5, 0, 0))[0], 2.05)], -1.45, 1.45, "frame")
for x in (3.6, 5.2, 7.4): t.box((x, 0.42, 0), (0.24, 0.30, 2.6), "frame", 0.02)
for x in (13.8, 15.2):
    for z in (-0.62, 0.62): p = S2N((x, -0.94, a3 + z)); t.box((p[0], (p[1] + 0.58) / 2, p[2]), (0.34, p[1] - 0.58, 0.28), "frame", 0.02)
t.box((S2N((14.5, 0, 0))[0], 0.62, a3 - 0.1), (2.0, 0.10, 1.9), "frame", 0.02); t.done()

# ---------------------------------------------------------------- hydraulic power unit, converter and transformer, on side beams of the frame
def beam(t, x, z1): t.box((x, 0.45, (1.40 * (1 if z1 > 0 else -1) + z1) / 2), (0.20, 0.18, abs(z1) - 1.40), "frame", 0.015)
E = C["electric"]; HX, HZ = C["hydraulics"]["x"], C["hydraulics"]["z"]
t = Part("N_hpu") # tank, two motors with their pumps, filter, valve block, buffer accumulator
for x in (HX - 0.55, HX + 0.55): beam(t, x, HZ - 0.40)
t.box((HX, 0.83, HZ), (1.50, 0.58, 0.72), "blue", 0.04); t.box((HX, 1.135, HZ), (1.56, 0.05, 0.78), "steel", 0.01)
for x in (-0.48, -0.08):
    t.cyl(1.15, 1.27, 0.11, "steel", (HX + x, 0, HZ + 0.08), "y", 28); t.cyl(1.265, 1.62, 0.14, "dark", (HX + x, 0, HZ + 0.08), "y", 32)
    for i in range(14): t.box(turn("y", 1.45, 0.146, 2 * PI * i / 14, (HX + x, 0, HZ + 0.08)), (0.022, 0.28, 0.008), "dark", 0, Matrix.Rotation(2 * PI * i / 14, 4, "Y"))
t.box((HX + 0.42, 1.27, HZ), (0.46, 0.24, 0.40), "steel", 0.015); t.cyl(1.38, 1.60, 0.07, "red", (HX + 0.30, 0, HZ + 0.08), "y", 24)
t.lathe([(1.38, 0), (1.38, 0.05), (1.43, 0.085), (1.85, 0.085), (1.91, 0.04), (1.91, 0)], "oil", (HX + 0.52, 0, HZ + 0.08), "y", 28)
for x in (-0.48, -0.08): t.tube([(HX + x, 1.21, HZ - 0.08), (HX + x, 1.24, HZ - 0.24), (HX + 0.22, 1.24, HZ - 0.16)], 0.018, "steel")
u = S2N((X1 + 0.165, 0, 0)); t.tube([(HX + 0.62, 1.27, HZ + 0.06), (HX + 0.85, 1.35, HZ + 0.25), (HX + 0.80, 2.1, -1.55), (u[0], u[1] - 0.12, -0.60), (u[0], u[1], -0.125)], 0.026, "rubber")
t.cyl(*sorted((HZ - 0.23, HZ - 0.195)), 0.03, "steel", (HX + 0.42, 1.27, 0), "z", 16); dial(t, "g", "z", (HX + 0.42, 1.27, HZ - 0.225), 0.11, -1); t.done()
t = Part("N_hpuNeedle", (HX + 0.42, 1.27, HZ - 0.225)); needle(t, "z", (HX + 0.42, 1.27, HZ - 0.225), 0.11, -1); t.done()
TX, TZ = E["transformerX"], E["transformerZ"]
t = Part("N_transformer") # dry type: three columns with cast coils, core of steel sheets, clamping frames
for x in (TX - 1.0, TX + 1.0): beam(t, x, TZ - 0.45)
for z in (-0.30, 0.30): t.box((TX, 0.60, TZ + z), (2.75, 0.13, 0.10), "frame", 0.01)
for y in (0.80, 2.62): t.box((TX, y, TZ), (2.36, 0.30, 0.36), "dark", 0.006)
for i in (-1, 0, 1):
    x = TX + 0.86 * i; t.box((x, 1.71, TZ), (0.30, 1.54, 0.36), "dark", 0.006)
    t.ring(1.06, 2.36, 0.255, 0.31, "copper", (x, 0, TZ), "y", 44); t.ring(1.04, 2.38, 0.345, 0.420, "resin", (x, 0, TZ), "y", 48, 0.02)
    for a in range(8): # spacers between core, low-voltage and high-voltage coils: the gaps are the cooling ducts
        for y in (1.03, 2.38): t.box(turn("y", y, 0.33, a * PI / 4, (x, 0, TZ)), (0.05, 0.10, 0.22), "white", 0.004, Matrix.Rotation(a * PI / 4 + PI / 2, 4, "Y"))
    t.box((x, 1.72, TZ - 0.435), (0.10, 0.75, 0.05), "resin", 0.01)
    for y in (1.45, 1.99): t.cyl(TZ - 0.53, TZ - 0.45, 0.022, "copper", (x, y, 0), "z", 14)
    t.box((x, 2.42, TZ + 0.29), (0.09, 0.62, 0.02), "copper", 0.003); t.tube([(x, 2.70, TZ + 0.29), (x, 2.98, TZ + 0.20), (TX + 0.05 * i, 3.14, TZ + 0.12)], 0.028, "rubber")
for z in (-0.226, 0.226):
    for y in (0.80, 2.62): t.box((TX, y, TZ + z), (2.55, 0.20, 0.10), "frame", 0.01)
    for x in (-1.24, 1.24): t.box((TX + x, 0.72, TZ + z), (0.12, 0.20, 0.10), "frame", 0.005)
for i in (-1, 0, 1): t.tube([(TX + 0.86 * i, 1.45, TZ - 0.52), (TX + 0.86 * i + 0.05, 1.0, TZ - 0.60), (TX + 0.86 * i + 0.10, 0.62, TZ - 0.40)], 0.022, "red")
t.done()
t = Part("N_converter"); KX, KZ = E["converterX"], E["converterZ"]; f = 1 if KZ > 0 else -1 # cabinets of the converter
for x in (KX - 0.75, KX + 0.75): beam(t, x, KZ + 0.35 * f)
t.box((KX, 1.61, KZ), (2.10, 2.16, 0.66), "white", 0.02)
for i in (-1, 0, 1):
    t.box((KX + 0.69 * i, 1.64, KZ + 0.335 * f), (0.66, 2.0, 0.03), "white", 0.01); t.box((KX + 0.69 * i + 0.25, 1.65, KZ + 0.36 * f), (0.03, 0.20, 0.03), "dark", 0.005)
    for j in range(6): t.box((KX + 0.69 * i, 2.35 + 0.05 * j, KZ + 0.352 * f), (0.40, 0.014, 0.012), "dark", 0)
t.done()
# outside, at the back of the roof
RY = 3.95 + 3.31 # roof height above the tower top (matches the housing drawn by the application)
t = Part("N_cooler"); t.box((8.0, RY + 0.95, 0), (0.42, 1.7, 5.0), "white", 0.05)
for i in range(5): t.box((7.80, RY + 0.95, -1.95 + 0.975 * i), (0.10, 1.4, 0.86), "dark", 0.02)
for i in range(5):
    for j in range(14): t.box((7.74, RY + 0.35 + 0.092 * j, -1.95 + 0.975 * i), (0.03, 0.014, 0.82), "steel", 0)
for z in (-2.2, 2.2): t.box((8.0, RY - 0.05, z), (0.3, 1.3, 0.2), "frame", 0.02)
t.done()
t = Part("N_mast")
for z in (-1.5, 1.5): t.cyl(RY - 1.0, RY + 2.55, 0.045, "steel", (9.1, 0, z), "y", 16)
t.tube([(9.1, RY + 2.1, -1.5), (9.1, RY + 2.1, 1.5)], 0.035, "steel"); t.done()
for k, z in ((1, -1.5), (2, 1.5)): # ultrasonic anemometer: base, two arms, four heads
    t = Part(f"N_sonic{k}", (9.1, RY + 2.55, z)); q = (9.1, RY + 2.55, z)
    t.cyl(0, 0.16, 0.075, "dark", q, "y", 28); t.cyl(0.155, 0.20, 0.13, "steel", q, "y", 28)
    for i in range(4):
        a = i * PI / 2; p = turn("y", 0, 0.13, a, q); t.tube([(p.x, p.y + 0.18, p.z), turn("y", 0.30, 0.15, a, q), turn("y", 0.42, 0.13, a, q)], 0.012, "steel", 8); t.cyl(0.40, 0.45, 0.022, "dark", turn("y", 0, 0.12, a, q), "y", 14)
    t.cyl(0.515, 0.56, 0.13, "steel", q, "y", 28)
    for i in range(4): p = turn("y", 0, 0.115, i * PI / 2 + PI / 4, q); t.cyl(0.20, 0.52, 0.008, "steel", p, "y", 8)
    t.done()
t = Part("N_beacons")
for z in (-2.6, 2.6): t.cyl(RY - 0.7, RY + 0.122, 0.12, "dark", (6.4, 0, z), "y", 24); t.lathe([(RY + 0.12, 0), (RY + 0.12, 0.10), (RY + 0.30, 0.10), (RY + 0.36, 0.06), (RY + 0.37, 0)], "amber", (6.4, 0, z), "y", 24)
t.done()

bpy.ops.export_scene.gltf(filepath=args[1], export_format="GLB", export_yup=True, export_apply=True, export_texcoords=False, export_animations=False)
tri = 0
for o in bpy.data.objects:
    n = sum(len(p.vertices) - 2 for p in o.data.polygons); tri += n; print(f"PART {o.name:18s} {n:7d}")
print("TRIANGLES", tri)
