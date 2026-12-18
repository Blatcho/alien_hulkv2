"""The praetorian: the queen's guard, the guard ship's boss (original design) -> public/assets/models/praetorian.glb

Run: blender --background --factory-startup --python-exit-code 1 --python tools/blender/praetorian.py \
       -- --out public/assets/models [--preview tools/out/previews]

Design: the alien's heavy cousin, built at the drone's size (the engine draws it at 1.9, core/config.js
ALIEN_TYPES.praetorian.modelScale) - the same family as alien.py, bone chitin over dark flesh - but
a bull's build: a knuckle-walker on long, thick forelimbs that end in hooked claws, a shield skull with
a fan of frill plates and a pair of forward horns, and three burnished armour plates (M_Base, PLATE)
over its front - a breastplate and two shoulder plates - the plates the sim cracks off it (config
PRAETORIAN). Its eyes and gill slits burn orange. Deck-bound: it never climbs or leaps. Clips: idle
(knuckles planted, pawing), lurk (down low, dormant), skitter (a four-limbed walk), charge (a bounding
gallop, head down), roar (rears up before the charge), stun (dazed against the bulkhead, swaying),
attack (two overhand claw slams), hit and die.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

from mathutils import Vector  # noqa: E402

from lib.chars import (V, Poser, curve, limb, plate, review_sheet, rot_x, rot_y, rot_z, sampled_clip,  # noqa: E402
                       shard, shell, smooth, turnaround, wave)
from lib.common import box, material, out_dir, part, reset_scene, script_args, sphere, tri_count  # noqa: E402
from lib.export import bounds, export_glb, write_meta  # noqa: E402
from lib.preview import contact_sheet  # noqa: E402
from lib.rig import build_armature, skin, socket  # noqa: E402

args = script_args()
out = out_dir(args)
reset_scene()

M_BASE = material("M_Base", roughness=0.42, metallic=0.08)
M_GLOW = material("M_Glow", emissive=(1.0, 0.46, 0.12), emissive_strength=2.6)

BONE = "#b4a98e"
BONE_D = "#948a70"
PLATE = "#d8cdb2"     # the armour plates: burnished, a shade lighter than the chitin
PLATE_D = "#bdb296"
CLAW = "#e2d9c0"
FLESH = "#3b1a1f"
FLESH_D = "#28101a"
FLESH_L = "#55262e"
GUM = "#6a2030"
GLOW = "#ff8a3a"

# ---------------------------------------------------------------- skeleton (rest pose: hunched, knuckles down)
bones = [
    ("hips", (0, 0.30, 0.98), (0, 0.12, 1.12), None),
    ("spine", (0, 0.12, 1.12), (0, -0.08, 1.28), "hips"),
    ("chest", (0, -0.08, 1.28), (0, -0.30, 1.34), "spine"),
    ("neck", (0, -0.30, 1.34), (0, -0.48, 1.26), "chest"),
    ("head", (0, -0.48, 1.26), (0, -0.90, 1.10), "neck"),
    ("jaw", (0, -0.52, 1.15), (0, -0.84, 1.05), "head"),
    ("tail1", (0, 0.34, 0.96), (0, 0.50, 0.90), "hips"),
    ("tail2", (0, 0.50, 0.90), (0, 0.64, 0.84), "tail1"),
    ("tail3", (0, 0.64, 0.84), (0, 0.76, 0.79), "tail2"),
]
HIP = (0.22, 0.28, 0.95)
KNEE = (0.24, 0.00, 0.62)
HOCK = (0.24, 0.30, 0.25)
BALL = (0.24, 0.20, 0.05)
TOE = (0.24, 0.04, 0.03)
SC_SH = (0.32, -0.24, 1.32)
SC_EL = (0.36, -0.42, 0.80)
SC_WR = (0.36, -0.56, 0.34)
SC_TIP = (0.36, -0.64, 0.0)
LO_SH = (0.16, -0.16, 1.12)
LO_EL = (0.16, -0.22, 0.92)
LO_WR = (0.16, -0.28, 0.74)
LO_TIP = (0.16, -0.31, 0.64)


def mx(p, s):
    return (p[0] * s, p[1], p[2])


for S, s in (("L", 1), ("R", -1)):
    bones += [
        (f"thigh.{S}", mx(HIP, s), mx(KNEE, s), "hips"),
        (f"shin.{S}", mx(KNEE, s), mx(HOCK, s), f"thigh.{S}"),
        (f"tarsus.{S}", mx(HOCK, s), mx(BALL, s), f"shin.{S}"),
        (f"toe.{S}", mx(BALL, s), mx(TOE, s), f"tarsus.{S}"),
        (f"sc_up.{S}", mx(SC_SH, s), mx(SC_EL, s), "chest"),
        (f"sc_lo.{S}", mx(SC_EL, s), mx(SC_WR, s), f"sc_up.{S}"),
        (f"blade.{S}", mx(SC_WR, s), mx(SC_TIP, s), f"sc_lo.{S}"),
        (f"lo_up.{S}", mx(LO_SH, s), mx(LO_EL, s), "chest"),
        (f"lo_lo.{S}", mx(LO_EL, s), mx(LO_WR, s), f"lo_up.{S}"),
        (f"hand.{S}", mx(LO_WR, s), mx(LO_TIP, s), f"lo_lo.{S}"),
    ]
arm = build_armature("PraetorianRig", bones)

# ---------------------------------------------------------------- model
parts = []


def add(name, bm, col, bone, mat=M_BASE, jitter=0.06, ao=0.4):
    parts.append(part(name, bm, mat, col, bone, jitter=jitter, ao=ao))


def glow(name, bm, bone):
    add(name, bm, GLOW, bone, mat=M_GLOW, jitter=0.0, ao=0.0)


# body core: a bull's barrel, deep through the chest
add("Pelvis", sphere(0.18, (0, 0.26, 1.00), seg=8, rings=6, scale=(1.3, 1.1, 0.95)), FLESH, "hips")
add("Waist", limb((0, 0.20, 1.04), (0, -0.06, 1.26), 0.15, 0.20, verts=7, scale=(1.15, 0.95)), FLESH_D, "spine")
add("Thorax", sphere(0.27, (0, -0.16, 1.24), seg=10, rings=7, scale=(1.35, 1.1, 1.0)), FLESH, "chest")
add("Neck", limb((0, -0.26, 1.33), (0, -0.52, 1.24), 0.14, 0.11, verts=6), FLESH_D, "neck")
for i, (y, z) in enumerate(((0.10, 0.92), (-0.02, 1.00), (-0.14, 1.03))):
    add(f"Belly{i}", box((0.20, 0.05, 0.03), (0, y, z), rot=(-40, 0, 0), bevel=0.008), FLESH_L, "spine" if y > 0 else "chest")

# dorsal chitin bands, a hump of them over the shoulders
for i, (y, pitch, rx, rz) in enumerate(((-0.30, 14, 0.32, 0.26), (-0.16, 2, 0.36, 0.28), (-0.02, -12, 0.34, 0.27))):
    add(f"ChestBand{i}", shell((0, y, 1.26), rx, rz, 0.16, arc=212, thick=0.035, taper=1.08, rot=(pitch, 0, 0)), BONE, "chest")
add("WaistBand0", shell((0, 0.08, 1.14), 0.21, 0.19, 0.14, arc=190, thick=0.03, taper=1.08, rot=(-30, 0, 0)), BONE_D, "spine")
add("WaistBand1", shell((0, 0.19, 1.05), 0.21, 0.18, 0.13, arc=190, thick=0.03, taper=1.08, rot=(-36, 0, 0)), BONE, "spine")
add("PelvisBand", shell((0, 0.30, 0.99), 0.24, 0.17, 0.20, arc=200, thick=0.032, taper=0.9, rot=(-16, 0, 0)), BONE, "hips")
# a ridge of blunt spines down the back
for i, (y, z, h, b) in enumerate(((-0.30, 1.52, 0.09, "chest"), (-0.16, 1.55, 0.10, "chest"), (-0.02, 1.52, 0.09, "chest"),
                                  (0.10, 1.34, 0.07, "spine"), (0.22, 1.24, 0.06, "spine"))):
    add(f"Spine{i}", shard((0, y, z - 0.03), (0, y + 0.08, z + h), 0.04, 0.06, n=2, tip=0.15), BONE_D, b)

# the armour (config PRAETORIAN.PLATES): a breastplate low across the chest and a heavy plate over each shoulder
add("PlateChest", shell((0, -0.40, 1.12), 0.30, 0.20, 0.22, arc=170, thick=0.05, taper=0.9, rot=(-70, 0, 0)), PLATE, "chest")
add("PlateChestRim", shell((0, -0.46, 1.00), 0.26, 0.14, 0.12, arc=160, thick=0.04, taper=0.85, rot=(-80, 0, 0)), PLATE_D, "chest")
for s in (1, -1):
    add(f"PlateShoulder{s}", shell((s * 0.33, -0.26, 1.38), 0.20, 0.18, 0.30, arc=220, thick=0.05, taper=0.7, rot=(90, 0, s * -22)), PLATE, f"sc_up.{'L' if s > 0 else 'R'}")
    add(f"PlateShoulderRim{s}", shell((s * 0.36, -0.30, 1.30), 0.16, 0.14, 0.14, arc=200, thick=0.04, taper=0.8, rot=(90, 0, s * -22)), PLATE_D, f"sc_up.{'L' if s > 0 else 'R'}")
    add(f"PlateSpike{s}", shard((s * 0.38, -0.24, 1.50), (s * 0.50, -0.16, 1.68), 0.05, 0.06, n=2, tip=0.1), PLATE_D, f"sc_up.{'L' if s > 0 else 'R'}")
# gill slits (glow) down the neck
for s in (1, -1):
    for i, y in enumerate((-0.34, -0.40, -0.46)):
        glow(f"Gill{s}{i}", box((0.016, 0.016, 0.075), (s * 0.135, y, 1.27), rot=(15, 0, 0)), "neck")

# head: a low ram's skull behind a fan of frill plates, two forward horns, the eyes under the brow
add("Skull", limb((0, -0.46, 1.27), (0, -0.92, 1.11), 0.115, 0.03, verts=6, scale=(1.15, 0.9)), FLESH_D, "head")
for i, (y, rx, rz, L) in enumerate(((-0.54, 0.14, 0.12, 0.15), (-0.66, 0.115, 0.10, 0.14), (-0.78, 0.085, 0.075, 0.12))):
    z = 1.27 + (y + 0.46) * 0.33
    add(f"Ridge{i}", shell((0, y, z), rx, rz, L, arc=168, thick=0.025, taper=1.16, rot=(16, 0, 0)), BONE, "head")
# the frill: plates fanned up and back from the brow, the centre tallest
for i, (x, h, back) in enumerate(((0.0, 0.34, 0.14), (0.10, 0.30, 0.12), (-0.10, 0.30, 0.12), (0.19, 0.24, 0.10), (-0.19, 0.24, 0.10),
                                   (0.26, 0.16, 0.08), (-0.26, 0.16, 0.08))):
    add(f"Frill{i}", plate((x, -0.50, 1.33), (x * 1.5, -0.50 + back, 1.33 + h), 0.075, 0.025, taper=(1.0, 0.55), bevel=0.006),
        PLATE if i % 2 == 0 else PLATE_D, "head")
add("FrillBase", shell((0, -0.50, 1.33), 0.27, 0.12, 0.10, arc=200, thick=0.03, taper=1.0, rot=(40, 0, 0)), BONE_D, "head")
for s in (1, -1):
    add(f"Horn{s}", shard((s * 0.11, -0.58, 1.33), (s * 0.20, -1.00, 1.30), 0.06, 0.06, bend=(s * 0.03, 0, 0.10), n=4, tip=0.06), CLAW, "head")
    for i, (y, x, z) in enumerate(((-0.62, 0.105, 1.235), (-0.70, 0.095, 1.22))):
        glow(f"Eye{s}{i}", sphere(0.03 - 0.005 * i, (s * x, y, z), seg=6, rings=4), "head")
    for i in range(4):
        y = -0.64 - 0.07 * i
        x = s * (0.075 - 0.01 * i)
        z = 1.15 - 0.018 * i
        add(f"Fang{s}{i}", shard((x, y, z), (x * 0.9, y - 0.01, z - 0.06 + 0.006 * i), 0.02, 0.022, n=1, tip=0.1), CLAW, "head")
add("Palate", box((0.11, 0.30, 0.03), (0, -0.70, 1.15), rot=(12, 0, 0)), GUM, "head")

# jaw: short and heavy, with a pair of tusks
add("Jaw", limb((0, -0.50, 1.14), (0, -0.86, 1.04), 0.085, 0.035, verts=5, scale=(1.25, 0.6)), FLESH, "jaw")
add("Tongue", box((0.07, 0.24, 0.025), (0, -0.68, 1.11), rot=(12, 0, 0)), GUM, "jaw")
for s in (1, -1):
    add(f"Mandible{s}", plate((s * 0.07, -0.51, 1.115), (s * 0.035, -0.85, 1.04), 0.035, 0.07), BONE, "jaw")
    add(f"Tusk{s}", shard((s * 0.075, -0.76, 1.06), (s * 0.07, -0.96, 1.08), 0.03, 0.028, bend=(s * 0.02, -0.02, 0.0), n=2, tip=0.1), CLAW, "jaw")
    for i in range(3):
        y = -0.60 - 0.07 * i
        x = s * (0.062 - 0.009 * i)
        z = 1.12 - 0.016 * i
        add(f"LowFang{s}{i}", shard((x, y, z), (x * 0.9, y - 0.01, z + 0.045), 0.017, 0.018, n=1, tip=0.1), CLAW, "jaw")

# tail: short, banded, a club of spines at the end
TAIL = [((0, 0.34, 0.96), (0, 0.52, 0.89), 0.10, 0.08), ((0, 0.50, 0.90), (0, 0.66, 0.83), 0.08, 0.06), ((0, 0.64, 0.84), (0, 0.78, 0.78), 0.06, 0.045)]
for i, (a, b, r0, r1) in enumerate(TAIL):
    add(f"Tail{i}", limb(a, b, r0, r1, verts=6), FLESH_D, f"tail{i + 1}")
    mid = (Vector(a) + Vector(b)) / 2
    add(f"TailBand{i}", shell(tuple(mid + V(0, 0.01, 0.005)), r0 * 1.2, r0 * 1.12, (Vector(b) - Vector(a)).length * 0.95,
                              arc=200, thick=0.022, n=5, taper=0.92, rot=(-20, 0, 0)), BONE if i % 2 == 0 else BONE_D, f"tail{i + 1}")
for i, (dx, dz) in enumerate(((0, 0.06), (0.06, -0.01), (-0.06, -0.01))):
    add(f"TailSpike{i}", shard((0, 0.76, 0.78), (dx, 0.90, 0.80 + dz), 0.035, 0.035, n=2, tip=0.1), CLAW, "tail3")

# limbs
for S, s in (("L", 1), ("R", -1)):
    X = lambda x: s * x  # noqa: E731
    # legs: digitigrade, thick
    th, sh_, ta, to = f"thigh.{S}", f"shin.{S}", f"tarsus.{S}", f"toe.{S}"
    add(f"Thigh{S}", limb((X(0.22), 0.29, 0.97), (X(0.24), 0.00, 0.62), 0.17, 0.10, verts=7, scale=(0.85, 1.1)), FLESH, th)
    add(f"ThighPlate{S}", plate((X(0.29), 0.25, 0.92), (X(0.29), 0.05, 0.68), 0.05, 0.20, taper=(1.0, 0.55), bevel=0.012), BONE, th)
    add(f"Knee{S}", sphere(0.085, (X(0.24), 0.00, 0.62), seg=6, rings=4), FLESH_D, sh_)
    add(f"KneeSpur{S}", shard((X(0.24), -0.04, 0.64), (X(0.24), -0.16, 0.74), 0.04, 0.05, n=2, tip=0.1), BONE, sh_)
    add(f"Shin{S}", limb((X(0.24), 0.00, 0.62), (X(0.24), 0.30, 0.25), 0.095, 0.06, verts=6), FLESH, sh_)
    add(f"Greave{S}", plate((X(0.24), 0.04, 0.60), (X(0.24), 0.31, 0.27), 0.10, 0.06, taper=(0.7, 1.0), offset=(0, -0.06)), BONE, sh_)
    add(f"HockSpur{S}", shard((X(0.24), 0.31, 0.27), (X(0.24), 0.45, 0.34), 0.04, 0.045, n=2, tip=0.1), BONE_D, ta)
    add(f"Tarsus{S}", limb((X(0.24), 0.30, 0.25), (X(0.24), 0.20, 0.05), 0.06, 0.05, verts=5), FLESH_D, ta)
    add(f"Pad{S}", sphere(0.06, (X(0.24), 0.19, 0.045), seg=6, rings=4, scale=(1.1, 1.3, 0.7)), FLESH_D, to)
    for i, dx in enumerate((-0.05, 0.0, 0.05)):
        add(f"Toe{S}{i}", shard((X(0.24 + dx), 0.16, 0.05), (X(0.24 + dx * 1.7), 0.0, 0.012), 0.034, 0.04, bend=(0, 0, 0.03), n=3, tip=0.1), CLAW, to)
    add(f"DewClaw{S}", shard((X(0.24), 0.23, 0.06), (X(0.24), 0.33, 0.015), 0.028, 0.034, n=2, tip=0.1), CLAW, to)
    # forelimbs: long and heavy, banded, ending in a knuckle pad and a hooked claw
    su, sl, bl = f"sc_up.{S}", f"sc_lo.{S}", f"blade.{S}"
    sh, el, wr, tip = (Vector(mx(p, s)) for p in (SC_SH, SC_EL, SC_WR, SC_TIP))
    add(f"ScUpper{S}", limb(tuple(sh + V(0, 0, 0.02)), tuple(el), 0.13, 0.09, verts=6), FLESH, su)
    add(f"ScUpperBand{S}", shell(tuple((sh + el) / 2 + V(X(0.02), -0.02, 0.0)), 0.12, 0.11, 0.26, arc=180, thick=0.03, taper=0.85, rot=(70, 0, s * -10)), BONE_D, su)
    add(f"ScElbow{S}", sphere(0.095, tuple(el), seg=6, rings=4), FLESH_D, sl)
    add(f"ElbowSpur{S}", shard(tuple(el + V(0, 0.06, 0.0)), tuple(el + V(X(0.03), 0.22, 0.08)), 0.045, 0.05, n=2, tip=0.1), BONE, sl)
    add(f"ScFore{S}", limb(tuple(el), tuple(wr), 0.085, 0.07, verts=6), FLESH, sl)
    add(f"ScForePlate{S}", plate(tuple(el + V(0, -0.03, -0.02)), tuple(wr + V(0, -0.03, 0.02)), 0.13, 0.11, taper=(0.8, 0.9), bevel=0.014), BONE, sl)
    add(f"Knuckle{S}", sphere(0.085, tuple(wr), seg=6, rings=4, scale=(1.1, 1.15, 0.9)), FLESH_D, bl)
    add(f"KnucklePlate{S}", shell(tuple(wr + V(0, -0.02, 0.03)), 0.10, 0.09, 0.12, arc=190, thick=0.03, taper=0.9, rot=(0, 0, 0)), BONE_D, bl)
    add(f"Claw{S}", shard(tuple(wr + V(0, -0.04, -0.02)), tuple(tip), 0.055, 0.075, bend=(0, -0.08, 0.0), n=4, tip=0.06), CLAW, bl)
    for i, dx in enumerate((-0.06, 0.06)):
        add(f"SideClaw{S}{i}", shard(tuple(wr + V(dx, -0.02, -0.04)), tuple(wr + V(dx * 1.4, -0.14, -0.30)), 0.035, 0.04, bend=(0, -0.04, 0), n=3, tip=0.1), CLAW, bl)
    # lower grasping arms, small, tucked under the chest
    lu, ll, hd = f"lo_up.{S}", f"lo_lo.{S}", f"hand.{S}"
    add(f"LoUpper{S}", limb((X(0.16), -0.16, 1.12), (X(0.16), -0.22, 0.92), 0.05, 0.04, verts=5), FLESH, lu)
    add(f"LoFore{S}", limb((X(0.16), -0.22, 0.92), (X(0.16), -0.28, 0.74), 0.038, 0.032, verts=5), FLESH_D, ll)
    add(f"LoPlate{S}", plate((X(0.165), -0.235, 0.90), (X(0.165), -0.275, 0.77), 0.055, 0.06), BONE_D, ll)
    add(f"Palm{S}", box((0.065, 0.055, 0.055), (X(0.16), -0.29, 0.71), bevel=0.01), FLESH, hd)
    for i, dx in enumerate((-0.024, 0.0, 0.024)):
        add(f"Finger{S}{i}", shard((X(0.16 + dx), -0.295, 0.695), (X(0.16 + dx * 1.6), -0.34, 0.61), 0.017, 0.019, bend=(0, -0.015, 0), n=2, tip=0.15), CLAW, hd)

body = skin(parts, arm, "Praetorian")
print("STATS praetorian tris", tri_count(body))

socket("socket_head", arm, "head", (0, -0.60, 1.75))
socket("socket_mouth", arm, "head", (0, -0.88, 1.08))
SOCKETS = ["socket_head", "socket_mouth"]

# ---------------------------------------------------------------- pose building
P = Poser(arm)
HIPS_HEAD = Vector((0, 0.30, 0.98))
TARSUS_VEC = Vector(BALL) - Vector(HOCK)
BLADE_TIP_OFF = Vector(SC_TIP) - Vector(SC_WR)      # knuckle -> claw tip (rest)
_err = {"max": 0.0}
TAIL_BONES = ["tail1", "tail2", "tail3"]


def chest_rel(pose):
    M = P.world_matrix(pose, "chest")
    return M, M.to_3x3() @ P.rest["chest"].to_3x3().inverted()


def build(p):
    pose = {}
    pose["hips"] = {"rot": p.get("hip_rot", (0, 0, 0))}
    P.set_world(pose, "hips", P=HIPS_HEAD + Vector(p.get("hip", (0, 0, 0))))
    pose["spine"] = p.get("spine", (0, 0, 0))
    pose["chest"] = p.get("chest", (0, 0, 0))
    pose["neck"] = p.get("neck", (0, 0, 0))
    lk = p.get("look")
    if lk is None:
        pose["head"] = p.get("head", (0, 0, 0))
    else:
        P.set_world(pose, "head", R=rot_z(lk[1]) @ rot_x(lk[0]) @ rot_y(lk[2] if len(lk) > 2 else 0))
    pose["jaw"] = (p.get("jaw", 0), 0, 0)
    for b, r in zip(TAIL_BONES, p.get("tail", [(0, 0, 0)] * 3)):
        pose[b] = r
    # digitigrade legs: the ball of the foot placed, the tarsus pitched, thigh and shin solved to the hock
    for S, s in (("L", 1), ("R", -1)):
        f = p.get("foot" + S)
        if f is None:
            for b in ("thigh", "shin", "tarsus", "toe"):
                pose[f"{b}.{S}"] = p.get("legs", {}).get(f"{b}.{S}", (0, 0, 0))
            continue
        x, y, lift, tp, toe = (list(f) + [0, 0, 0])[:5]
        ball = Vector((x, y, BALL[2] + lift))
        Rt = rot_x(tp)
        hock = ball - Rt @ TARSUS_VEC
        P.ik(pose, f"thigh.{S}", f"shin.{S}", hock, Vector(p.get("knee" + S, (s * 0.15, -1, 0.1))), hinge=(1, 0, 0))
        P.set_world(pose, f"tarsus.{S}", R=Rt)
        P.set_world(pose, f"toe.{S}", R=rot_x(toe))
    M, CR = chest_rel(pose)
    Rc = P.rest["chest"].inverted()
    # forelimbs: ("rel", knuckle in chest-rest space, claw pitch, pole[, yaw]) or ("tip" | "wrist", world point, pitch, pole)
    for S, s in (("L", 1), ("R", -1)):
        spec = p.get("sc" + S)
        if spec is None:
            for b in ("sc_up", "sc_lo", "blade"):
                pose[f"{b}.{S}"] = p.get("arms", {}).get(f"{b}.{S}", (0, 0, 0))
            continue
        mode, pt, pitch, pole = spec[:4]
        yaw = spec[4] if len(spec) > 4 else 0.0
        if mode == "rel":
            wrist = M @ Rc @ Vector(pt)
            Rb = CR @ rot_z(yaw) @ rot_x(pitch)
            polew = CR @ Vector(pole)
        elif mode == "wrist":
            wrist = Vector(pt)
            Rb = rot_z(yaw) @ rot_x(pitch)
            polew = Vector(pole)
        else:
            Rb = rot_z(yaw) @ rot_x(pitch)
            wrist = Vector(pt) - Rb @ BLADE_TIP_OFF
            polew = Vector(pole)
        P.ik(pose, f"sc_up.{S}", f"sc_lo.{S}", wrist, polew)
        P.set_world(pose, f"blade.{S}", R=Rb)
        got = P.world(pose, f"blade.{S}", Vector(mx(SC_WR, s)))
        _err["max"] = max(_err["max"], (got - wrist).length)
    # lower hands: target in chest-rest space, pole, finger curl
    for S, s in (("L", 1), ("R", -1)):
        spec = p.get("lo" + S, ((s * 0.15, -0.38, 0.98), (s * 0.6, 0.4, -1), 0))
        pt, pole, curl = spec
        tgt = M @ Rc @ Vector(pt)
        P.ik(pose, f"lo_up.{S}", f"lo_lo.{S}", tgt, CR @ Vector(pole))
        pose[f"hand.{S}"] = (curl, 0, 0)
    return pose


def clip(name, frames, fn, loop=True, step=2, **meta):
    _err["max"] = 0.0
    c = sampled_clip(arm, P, name, frames, lambda t: build(fn(t)), loop=loop, step=step, **meta)
    if _err["max"] > 0.05:
        print(f"WARN praetorian {name}: knuckle misses target by {_err['max']:.3f} m")
    return c


def merged(base, **kw):
    d = dict(base)
    d.update(kw)
    return d


# reference poses ---------------------------------------------------------------
POLE_L, POLE_R = (0.5, 0.7, 0.4), (-0.5, 0.7, 0.4)        # elbows out and back, a knuckle-walker's
PLANT_L = ("tip", (0.38, -0.62, 0.0), -14, POLE_L)         # claw tips on the deck
PLANT_R = ("tip", (-0.38, -0.62, 0.0), -14, POLE_R)
STAND = dict(hip=(0, 0.02, -0.06), hip_rot=(-4, 0, 0), spine=(-6, 0, 0), chest=(-6, 0, 0), neck=(14, 0, 0), look=(4, 0, 0),
             footL=(0.24, 0.16, 0, -20, 0), footR=(-0.24, 0.30, 0, -20, 0), scL=PLANT_L, scR=PLANT_R,
             tail=[(-6, 0, 0), (-4, 0, 0), (0, 0, 0)])


def tail_wave(t, amp=8, lift=0, cycles=1, phase=0.0):
    return [(lift * (0.6 + 0.2 * i), 0, amp * (0.5 + 0.35 * i) * wave(t, cycles, phase - 0.1 * i)) for i in range(3)]


# ---------------------------------------------------------------- clips
def idle(t):
    """Knuckles planted, breathing heavily; the head sweeps; a forelimb lifts and paws the deck once."""
    b = wave(t, 2)
    sway = wave(t, 1)
    turn = curve(t, [(0, 0), (0.28, 0), (0.32, 16), (0.52, 16), (0.56, -10), (0.78, -10), (0.82, 0), (1, 0)])
    paw = curve(t, [(0, 0), (0.56, 0), (0.64, 1), (0.72, 0.2), (0.78, 0.9), (0.86, 0), (1, 0)])
    jaw = curve(t, [(0, 2), (0.40, 2), (0.46, 14), (0.54, 3), (1, 2)])
    return merged(STAND, hip=(0.01 * sway, 0.02, -0.06 + 0.015 * b), chest=(-6 - 2 * b, 2 * sway, 0), spine=(-6 - 1.5 * b, 0, 0),
                  look=(4 - 2 * b, turn, 0), jaw=jaw, tail=tail_wave(t, 7, -5),
                  scL=("tip", (0.38, -0.62 - 0.10 * paw, 0.0 + 0.16 * paw), -14 - 30 * paw, POLE_L),
                  scR=PLANT_R,
                  loL=((0.15, -0.40, 0.98), (0.6, 0.4, -1), 20 + 20 * max(0, wave(t, 3))),
                  loR=((-0.15, -0.40, 0.98), (-0.6, 0.4, -1), 20 + 20 * max(0, wave(t, 3, 0.4))))


def lurk(t):
    """Dormant: down on its belly, the forelimbs folded wide, the head low between them, breathing."""
    b = wave(t, 1)
    return dict(hip=(0, 0.06, -0.40 + 0.012 * b), hip_rot=(8, 0, 0), spine=(6 - 2 * b, 0, 0), chest=(8 - 3 * b, 0, 0),
                neck=(18, 0, 0), look=(26, 5 * wave(t, 1, 0.3), 0), jaw=1 + 2 * max(0, b),
                tail=[(-4, 0, 16), (-2, 0, 20), (2, 0, 22)],
                footL=(0.28, 0.12, 0, -48, 0), footR=(-0.28, 0.22, 0, -52, 0),
                kneeL=(0.7, -1, 0.3), kneeR=(-0.7, -1, 0.3),
                scL=("tip", (0.52, -0.56, 0.0), -8, (0.8, 0.5, 0.3)), scR=("tip", (-0.52, -0.56, 0.0), -8, (-0.8, 0.5, 0.3)),
                loL=((0.13, -0.34, 1.02), (0.6, 0.5, -1), 40), loR=((-0.13, -0.34, 1.02), (-0.6, 0.5, -1), 40))


SK_F, SK_DUTY, SK_HALF = 12, 0.36, 0.30


def sk_track(ph, half, duty, lift, y0):
    ph %= 1.0
    if ph < duty:
        s = ph / duty
        return y0 - half + 2 * half * s, 0.0, s, True
    s = (ph - duty) / (1 - duty)
    return y0 + half - 2 * half * smooth(s), lift * math.sin(math.pi * s), s, False


def skitter(t):
    """A heavy four-limbed walk: diagonal pairs, the shoulders rolling, the head low and swinging."""
    a = 2 * math.pi * t
    flex = math.sin(a)
    yl, ul, sl, stl = sk_track(t, SK_HALF, SK_DUTY, 0.22, 0.22)
    yr, ur, sr, str_ = sk_track(t + 0.5, SK_HALF, SK_DUTY, 0.22, 0.22)
    bl_, vl, _, _ = sk_track(t + 0.5, SK_HALF, SK_DUTY, 0.24, -0.62)
    br_, vr, _, _ = sk_track(t, SK_HALF, SK_DUTY, 0.24, -0.62)
    bob = math.cos(2 * a)
    tpl = -10 if stl else -10 - 40 * math.sin(math.pi * sl)
    tpr = -10 if str_ else -10 - 40 * math.sin(math.pi * sr)
    return dict(
        hip=(0.015 * flex, 0.04, -0.10 + 0.03 * bob), hip_rot=(8 + 4 * flex, 0, 3 * flex), spine=(4 - 4 * flex, 0, -2 * flex),
        chest=(6 - 3 * flex, 0, -3 * flex), neck=(6, 0, 0), look=(8, 6 * flex, 0), jaw=4,
        tail=[(-6 + 3 * flex, 0, 6 * math.sin(a + 1)), (-2, 0, 8 * math.sin(a + 0.6)), (2, 0, 10 * math.sin(a + 0.2))],
        footL=(0.24, yl, ul, tpl, 0), footR=(-0.24, yr, ur, tpr, 0),
        scL=("tip", (0.40, bl_, vl), -14 - 40 * vl / 0.24, POLE_L), scR=("tip", (-0.40, br_, vr), -14 - 40 * vr / 0.24, POLE_R),
        loL=((0.13, -0.32, 1.04), (0.6, 0.6, -1), 50), loR=((-0.13, -0.32, 1.04), (-0.6, 0.6, -1), 50),
    )


CH_F, CH_DUTY, CH_HALF = 8, 0.42, 0.42


def charge(t):
    """The bounding gallop of the charge (sim/alien.js 'charge'): both forelimbs together, then both
    hind legs, the back flexing hard, the head down and the horns forward."""
    a = 2 * math.pi * t
    flex = math.sin(a)                       # back extends on the forelimb reach, coils on the hind push
    bf, vf, sf, stf = sk_track(t, CH_HALF, CH_DUTY, 0.30, -0.62)
    bh, vh, sh, sth = sk_track(t + 0.5, CH_HALF, CH_DUTY, 0.30, 0.26)
    bob = math.sin(a + 0.6)
    tp = -8 if sth else -8 - 50 * math.sin(math.pi * sh)
    return dict(
        hip=(0, 0.02, -0.02 + 0.07 * bob), hip_rot=(14 + 10 * flex, 0, 0), spine=(8 - 8 * flex, 0, 0), chest=(10 - 8 * flex, 0, 0),
        neck=(10, 0, 0), look=(18 + 4 * flex, 0, 0), jaw=18,
        tail=[(-14 + 8 * flex, 0, 0), (-6, 0, 0), (0, 0, 0)],
        footL=(0.26, bh, vh, tp, 0), footR=(-0.26, bh + 0.08, vh, tp, 0),
        scL=("tip", (0.40, bf, vf), -14 - 50 * vf / 0.30, POLE_L), scR=("tip", (-0.40, bf + 0.06, vf), -14 - 50 * vf / 0.30, POLE_R),
        loL=((0.13, -0.36, 1.02), (0.6, 0.6, -1), 60), loR=((-0.13, -0.36, 1.02), (-0.6, 0.6, -1), 60),
    )


def roar(t):
    """The windup before a charge (sim/alien.js 'windup', PRAETORIAN.WINDUP): rears up on its hind
    legs, forelimbs flung wide, the head back and the jaws wide, shaking - and stays reared."""
    k = curve(t, [(0, 0), (0.35, 1), (1, 1)])
    shake = 5 * math.sin(2 * math.pi * 7 * t) * k
    return merged(STAND, hip=(0, 0.10 * k, -0.06 + 0.22 * k), hip_rot=(-30 * k, 0, 0), spine=(-14 * k, 0, 0), chest=(-16 * k, 0, 0),
                  neck=(-4 * k, 0, 0), look=(-28 * k + shake, 0, shake * 0.4), jaw=4 + 40 * k, tail=tail_wave(t, 8, 10 * k, 3),
                  footL=(0.26, 0.10, 0, -12 + 8 * k, 0), footR=(-0.26, 0.26, 0, -12 + 8 * k, 0),
                  scL=("rel", (0.38 + 0.28 * k, -0.48 - 0.20 * k, 0.32 + 1.28 * k), -14 - 60 * k, (0.8, 0.3, -1)),
                  scR=("rel", (-0.38 - 0.28 * k, -0.48 - 0.20 * k, 0.32 + 1.28 * k), -14 - 60 * k, (-0.8, 0.3, -1)),
                  loL=((0.15, -0.44, 1.02), (0.6, 0.4, -1), 10), loR=((-0.15, -0.44, 1.02), (-0.6, 0.4, -1), 10))


def stun(t):
    """Dazed against the bulkhead (sim/alien.js 'stun'): down low, forelimbs planted wide, the head
    hanging and swaying, the jaw slack - its plates open."""
    sway = wave(t, 2)
    nod = wave(t, 4, 0.2)
    return dict(hip=(0.03 * sway, 0.04, -0.26 + 0.015 * nod), hip_rot=(16, 0, 6 * sway), spine=(12, 0, 4 * sway), chest=(14, 0, 4 * sway),
                neck=(20, 0, 0), look=(34 + 6 * nod, 22 * sway, 10 * sway), jaw=22 + 6 * nod,
                tail=[(-8, 0, 10 * sway), (-4, 0, 14 * sway), (0, 0, 16 * sway)],
                footL=(0.30, 0.14, 0, -34, 0), footR=(-0.30, 0.28, 0, -34, 0),
                kneeL=(0.5, -1, 0.3), kneeR=(-0.5, -1, 0.3),
                scL=("tip", (0.56 + 0.03 * sway, -0.60, 0.0), -10, (0.8, 0.5, 0.3)), scR=("tip", (-0.56 + 0.03 * sway, -0.60, 0.0), -10, (-0.8, 0.5, 0.3)),
                loL=((0.14, -0.36, 1.00), (0.6, 0.5, -1), 30), loR=((-0.14, -0.36, 1.00), (-0.6, 0.5, -1), 30))


SLAM = [  # (u, knuckle in chest-rest space (x sign applied), claw pitch, yaw): wound up high, slammed down and forward
    (0.00, (0.38, -0.48, 0.32), -14, 0),
    (0.28, (0.46, -0.30, 1.56), -150, -8),
    (0.46, (0.34, -0.80, 0.72), -50, 10),
    (0.58, (0.34, -0.66, 0.40), -10, 12),
    (0.80, (0.36, -0.60, 0.36), -12, 4),
    (1.00, (0.38, -0.48, 0.32), -14, 0),
]


def slam(u, s):
    w = curve(u, [(k, (s * p[0], p[1], p[2])) for k, p, _, _ in SLAM])
    pitch = curve(u, [(k, b) for k, _, b, _ in SLAM])
    yaw = curve(u, [(k, -s * y) for k, _, _, y in SLAM])
    return ("rel", w, pitch, (s * 0.8, 0.3, -0.4), yaw)


def attack(t):
    """Two overhand claw slams, left then right (1.2 s each), the whole body thrown down into them."""
    uL = t * 2 if t < 0.5 else 1.0
    uR = (t - 0.5) * 2 if t >= 0.5 else 1.0
    strikeL = curve(uL, [(0, 0), (0.28, -0.5), (0.5, 1), (0.7, 0.3), (1, 0)])
    strikeR = curve(uR, [(0, 0), (0.28, -0.5), (0.5, 1), (0.7, 0.3), (1, 0)])
    k = strikeL + strikeR
    twist = 10 * (strikeL - strikeR)
    jaw = curve(t, [(0, 4), (0.2, 30), (0.3, 8), (0.5, 4), (0.7, 30), (0.8, 8), (1, 4)])
    return merged(STAND, hip=(0, -0.06 * k, -0.04 - 0.06 * k), hip_rot=(6 * k, twist * 0.4, 0),
                  spine=(8 * k, twist * 0.3, 0), chest=(10 * k, twist * 0.5, 0), neck=(4 * k, 0, 0),
                  look=(8 * k, -twist * 0.5, 0), jaw=jaw, tail=tail_wave(t, 12, 6, 2),
                  footL=(0.26, 0.10, 0, -10, 0), footR=(-0.26, 0.34, 0, -10, 0),
                  scL=slam(uL, 1), scR=slam(uR, -1),
                  loL=((0.15, -0.44 - 0.10 * strikeL, 0.98), (0.6, 0.4, -1), 10 + 40 * strikeL),
                  loR=((-0.15, -0.44 - 0.10 * strikeR, 0.98), (-0.6, 0.4, -1), 10 + 40 * strikeR))


def hit(t):
    k = curve(t, [(0, 0), (0.15, 1), (0.4, 0.7), (1, 0)])
    return merged(STAND, hip=(0, 0.06 * k, -0.06 - 0.02 * k), hip_rot=(-6 * k, 4 * k, 0), spine=(-6 * k, 0, 3 * k),
                  chest=(-8 * k, 0, 4 * k), look=(-18 * k, 12 * k, 8 * k), jaw=2 + 24 * k,
                  tail=[(8 * k, 0, 8 * k)] * 3,
                  scL=("tip", (0.40, -0.62 + 0.06 * k, 0.0), -14, POLE_L), scR=("tip", (-0.40, -0.62 + 0.06 * k, 0.0), -14, POLE_R))


def die(t):
    """.0-.15 rears up bellowing, forelimbs wide; .15-.45 the legs buckle; .45-.6 it crashes down on its
    chest; .6-.8 a spasm; .8-1 still."""
    hz = curve(t, [(0, -0.06), (0.15, 0.14), (0.45, -0.40), (0.58, -0.72), (0.64, -0.66), (0.72, -0.72), (1, -0.72)])
    hy = curve(t, [(0, 0.02), (0.15, 0.08), (0.45, 0.0), (0.6, -0.06), (1, -0.06)])
    pitch = curve(t, [(0, -4), (0.15, -34), (0.45, 12), (0.58, 26), (1, 26)])
    roll = curve(t, [(0, 0), (0.45, 4), (0.6, 10), (0.7, 14), (1, 15)])
    tp = curve(t, [(0, -20), (0.15, -8), (0.45, -45), (0.6, -70), (0.7, -62), (0.76, -72), (1, -72)])
    kick = curve(t, [(0, 0), (0.6, 0), (0.68, 0.22), (0.76, 0), (1, 0)])
    jaw = curve(t, [(0, 2), (0.12, 40), (0.45, 30), (0.6, 12), (0.7, 30), (0.85, 20), (1, 22)])
    look = curve(t, [(0, 0), (0.15, -40), (0.45, 10), (0.58, 10), (0.66, 0), (1, 6)])
    spread = curve(t, [(0, 0), (0.15, 1), (0.42, 0.4), (0.6, 0), (1, 0)])
    down = smooth(max(0.0, (t - 0.4) / 0.25))
    sc = {}
    for S, s in (("L", 1), ("R", -1)):
        up = ("rel", (s * (0.40 + 0.28 * spread), -0.50 - 0.14 * spread, 0.32 + 1.0 * spread), -14 - 70 * spread, (s * 0.8, 0.3, -1))
        ground = ("tip", (s * 0.70, -0.80 if s > 0 else -0.62, 0.0 + 0.04 * kick), -6 + 4 * kick, (s * 0.9, 0.3, 0.4))
        sc["sc" + S] = ground if down >= 0.5 else up
    return dict(hip=(0, hy, hz), hip_rot=(pitch, 0, roll), spine=(-6 + 14 * down, 0, roll * 0.3),
                chest=(-6 + 8 * down, 0, roll * 0.2), neck=(14 - 24 * down, 0, 0),
                look=(look, 25 * down, 35 * down), jaw=jaw,
                tail=[(-10 * down + 25 * kick, 0, (14 + 20 * down) * (1 if i % 2 else 0.6)) for i in range(3)],
                footL=(0.28, 0.14 + 0.14 * down + kick * 0.8, kick * 0.6, tp, 0),
                footR=(-0.30, 0.30 + 0.16 * down, 0, tp, 0),
                kneeL=(0.5, -1, 0.3), kneeR=(-0.5, -1, 0.3),
                loL=((0.17, -0.42, 0.98 - 0.1 * down), (0.6, 0.4, -1), 60 * down),
                loR=((-0.17, -0.42, 0.98 - 0.1 * down), (-0.6, 0.4, -1), 60 * down), **sc)


# ---------------------------------------------------------------- assemble
fps = 30
clips = [
    clip("idle", 72, idle),
    clip("lurk", 90, lurk),
    clip("skitter", SK_F, skitter, step=1, speed=round(2 * SK_HALF / (SK_DUTY * SK_F / fps), 3)),
    clip("charge", CH_F, charge, step=1, speed=round(2 * CH_HALF / (CH_DUTY * CH_F / fps), 3)),
    clip("roar", 21, roar, loop=False, step=1),
    clip("stun", 36, stun),
    clip("attack", 72, attack, step=1, swing=1.2),
    clip("hit", 11, hit, loop=False, step=1),
    clip("die", 36, die, loop=False, step=1),
]

export_glb(os.path.join(out, "praetorian.glb"), [arm])
write_meta(out, "praetorian", {"clips": clips, "sockets": SOCKETS, "bounds": bounds([body])})
print("STATS praetorian clips", ", ".join(f"{c['name']}:{c['duration']:.2f}s" + (f"@{c['speed']}" if 'speed' in c else "")
                                          for c in clips))

if args.get("preview"):
    pdir = out_dir(args, "preview", "tools/out/previews")
    if not args.get("nosheet"):
        contact_sheet(arm, clips, os.path.join(pdir, "praetorian.png"), target=(0, -0.1, 0.85), height=2.6, cols=5, tile=240)
    if args.get("hero"):
        clip_name, _, tt = str(args["hero"]).partition("@")
        turnaround(arm, clip_name, float(tt or 0), os.path.join(pdir, f"praetorian_{clip_name}.png"), target=(0, -0.05, 0.85), height=2.3)
    if args.get("review"):
        names = args.get("clips")
        names = names.split(",") if isinstance(names, str) else None
        yaws = tuple(float(y) for y in str(args.get("yaws", "90,-60")).split(","))
        tag = names[0] if names else "all"
        review_sheet(arm, clips, os.path.join(pdir, f"praetorian_review_{tag}.png"), target=(0, -0.1, 0.9), height=2.4,
                     yaws=yaws, cols=5, tile=240, names=names)
