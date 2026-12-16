"""The husk: one of the derelict's crew, infected (original design) -> public/assets/models/husk.glb

Run: blender --background --factory-startup --python-exit-code 1 --python tools/blender/husk.py \
       -- --out public/assets/models [--preview tools/out/previews] [--review --clips a,b --yaws 90,-60]

Design goals: reads as a crewman first and as something wrong second. The survivor's build (1.78 m,
the same humanoid rig: lib/chars.py Poser, IK feet and hands) in a torn crew jumpsuit, grey-green
skin, the head hanging to one side with the jaw open, one eye a sick green glow (M_Glow), the
other socket overgrown. The growth: pale fungal lumps up the left shoulder and neck, spines out
of the back, the chest split open on a glowing seam; the right arm has gone long and clawed, the
sleeve torn off it. It lies with the dead (lurk), gets up (rise), shambles (skitter, dragging one
leg), lunges with the clawed arm (attack), climbs a ladder (climb), falls (leap), dies on its back.
Clip names follow the alien's (sim/alien.js sets a.anim), plus 'rise'.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

from mathutils import Vector  # noqa: E402

from lib.chars import V, Poser, curve, limb, review_sheet, rot_x, rot_y, rot_z, sampled_clip, shard, smooth, turnaround, wave  # noqa: E402,E501
from lib.common import box, cyl, material, out_dir, part, reset_scene, script_args, sphere, tri_count  # noqa: E402
from lib.export import bounds, export_glb, write_meta  # noqa: E402
from lib.preview import contact_sheet  # noqa: E402
from lib.rig import build_armature, skin, socket  # noqa: E402

args = script_args()
out = out_dir(args)
reset_scene()

MATS = {
    "base": material("M_Base", roughness=0.8, metallic=0.02),
    "acc": material("M_Accent", roughness=0.85, metallic=0.0),
    "glow": material("M_Glow", emissive=(0.55, 1.0, 0.3), emissive_strength=2.0),
}

SKIN = "#6e7a68"       # grey-green, bloodless (dark enough not to wash out in a flashlight)
SKIN_D = "#596452"
SKIN_L = "#8c9682"
SUIT = "#46535e"       # crew jumpsuit, blue-grey (M_Accent)
SUIT_D = "#353f48"
GROWTH = "#b8ad88"     # the fungus: pale cream
GROWTH_D = "#9d9270"
CLAW = "#b5aa88"
HAIR = "#2a2420"
BOOT = "#2b2622"
DARK = "#17181b"
BLOOD = "#3c1d1d"      # dried
TEETH = "#d9d3c2"
GLOW = "#a8ff66"

# ---------------------------------------------------------------- skeleton (rest pose)
# The survivor's layout; the right arm (-x) grew longer: a longer forearm and hand.
SH = (0.18, 0.0, 1.41)
ARM = {
    "L": dict(el=(0.18, 0.012, 1.12), wr=(0.18, 0.0, 0.87), ht=(0.18, -0.01, 0.78)),
    "R": dict(el=(0.18, 0.02, 1.08), wr=(0.18, 0.0, 0.74), ht=(0.18, -0.02, 0.62)),
}
HP = (0.095, 0.0, 0.93)
KN = (0.095, -0.012, 0.50)
AN = (0.095, 0.0, 0.085)
TO = (0.095, -0.14, 0.025)
HIPS_HEAD = Vector((0, 0, 0.90))
FIST = 0.05


def mx(p, s):
    return (p[0] * s, p[1], p[2])


bones = [
    ("hips", (0, 0, 0.90), (0, 0, 1.02), None),
    ("spine", (0, 0, 1.02), (0, 0, 1.20), "hips"),
    ("chest", (0, 0, 1.20), (0, 0, 1.44), "spine"),
    ("head", (0, 0, 1.46), (0, 0, 1.70), "chest"),
]
for S, s in (("L", 1), ("R", -1)):
    a = ARM[S]
    bones += [
        (f"upper_arm.{S}", mx(SH, s), mx(a["el"], s), "chest"),
        (f"forearm.{S}", mx(a["el"], s), mx(a["wr"], s), f"upper_arm.{S}"),
        (f"hand.{S}", mx(a["wr"], s), mx(a["ht"], s), f"forearm.{S}"),
        (f"thigh.{S}", mx(HP, s), mx(KN, s), "hips"),
        (f"shin.{S}", mx(KN, s), mx(AN, s), f"thigh.{S}"),
        (f"foot.{S}", mx(AN, s), mx(TO, s), f"shin.{S}"),
    ]
arm = build_armature("HuskRig", bones)

# ---------------------------------------------------------------- model
parts = []


def add(name, bm, col, bone, mat="base", jitter=0.05, ao=0.35):
    parts.append(part(name, bm, MATS[mat], col, bone, jitter=jitter, ao=ao))


def lump(name, c, r, bone, col=GROWTH, scale=(1, 1, 1), jitter=0.08, glow=False):
    """A fungal lump: a squashed low sphere; glow=True adds a lit tip."""
    add(name, sphere(r, c, seg=8, rings=5, scale=scale), col, bone, jitter=jitter)
    if glow:
        add(name + "Tip", sphere(r * 0.42, (c[0], c[1] - r * 0.55, c[2] + r * 0.45), seg=6, rings=4), GLOW, bone,
            mat="glow", jitter=0.0, ao=0.0)


# hips: the seat of the jumpsuit, a belt, a torn flap
add("Seat", box((0.30, 0.20, 0.17), (0, 0.0, 0.95), bevel=0.035), SUIT, "hips", mat="acc")
add("Belt", box((0.315, 0.215, 0.05), (0, 0.0, 1.005), bevel=0.012), DARK, "hips")
add("Buckle", box((0.05, 0.02, 0.04), (0, -0.11, 1.005)), "#6b6f73", "hips")
add("Flap", box((0.09, 0.025, 0.13), (0.13, -0.09, 0.90), rot=(0, 0, 18)), SUIT_D, "hips", mat="acc")
add("SeatStain", box((0.12, 0.012, 0.10), (-0.07, -0.105, 0.95)), BLOOD, "hips", jitter=0.1)

# torso: the suit, ripped open on the chest over a split that glows from inside
add("Waist", box((0.25, 0.17, 0.20), (0, 0.005, 1.11), bevel=0.03), SUIT, "spine", mat="acc")
add("WaistRip", box((0.11, 0.02, 0.12), (-0.06, -0.093, 1.12)), SKIN_D, "spine")
add("Torso", box((0.28, 0.18, 0.26), (0, 0.005, 1.31), taper=(1.08, 1.0), bevel=0.035), SUIT, "chest", mat="acc")
add("Collar", box((0.20, 0.15, 0.05), (0, 0.01, 1.43), bevel=0.012), SUIT_D, "chest", mat="acc")
add("ChestSplit", box((0.11, 0.03, 0.21), (0.0, -0.095, 1.30)), DARK, "chest", jitter=0.0)
add("ChestSeam", box((0.03, 0.012, 0.15), (0.0, -0.105, 1.30)), GLOW, "chest", mat="glow", jitter=0.0, ao=0.0)
for i, z in enumerate((1.24, 1.30, 1.36)):
    add(f"Rib{i}", box((0.13, 0.016, 0.018), (0.0, -0.106, z)), SKIN_L, "chest", jitter=0.02)
add("ChestStain", box((0.16, 0.012, 0.14), (0.04, -0.1, 1.20), rot=(0, 0, -8)), BLOOD, "chest", jitter=0.1)
add("Hump", sphere(0.12, (0.0, 0.11, 1.33), seg=8, rings=5, scale=(1.3, 0.75, 1.1)), SUIT_D, "chest", mat="acc")
# the growth: up the left shoulder, spines out of the back
lump("Growth0", (0.17, -0.02, 1.47), 0.07, "chest", glow=True)
lump("Growth1", (0.23, 0.03, 1.41), 0.055, "chest")
lump("Growth2", (0.12, 0.06, 1.52), 0.045, "chest", glow=True)
lump("Growth3", (0.20, -0.07, 1.42), 0.038, "chest", col=GROWTH_D)
lump("Growth4", (0.09, 0.10, 1.44), 0.05, "chest", col=GROWTH_D, scale=(1.2, 0.8, 0.9))
for i, (x, y, z, dz) in enumerate(((0.06, 0.12, 1.40, 0.20), (-0.03, 0.14, 1.33, 0.17), (0.12, 0.11, 1.30, 0.14))):
    add(f"Spine{i}", shard((x, y, z), (x * 1.6, y + 0.14, z + dz), 0.035, 0.03, bend=(0, 0.02, 0.05), tip=0.1), GROWTH,
        "chest", jitter=0.06)

# head: hanging to one side; the jaw open, one eye lit, the other socket overgrown
add("Neck", limb((0, 0.0, 1.42), (0, 0.0, 1.53), 0.045, verts=6), SKIN, "head")
add("Head", sphere(0.1, (0, -0.005, 1.60), seg=10, rings=7, scale=(0.82, 0.98, 1.1)), SKIN, "head", jitter=0.04)
add("Jaw", box((0.11, 0.10, 0.05), (0, -0.045, 1.505), taper=(0.8, 0.8), bevel=0.012, rot=(16, 0, 0)), SKIN_D, "head")
add("Teeth", box((0.07, 0.018, 0.012), (0, -0.088, 1.545)), TEETH, "head", ao=0.0)
add("Nose", limb((0, -0.085, 1.605), (0, -0.112, 1.585), 0.016, 0.01, verts=4, twist=45), SKIN_D, "head")
add("EyeL", box((0.028, 0.012, 0.016), (0.034, -0.089, 1.618)), GLOW, "head", mat="glow", jitter=0.0, ao=0.0)
add("SocketR", box((0.03, 0.012, 0.018), (-0.034, -0.088, 1.618)), DARK, "head", ao=0.0)
lump("EyeGrowth", (-0.05, -0.065, 1.63), 0.035, "head", col=GROWTH_D)
lump("BrowGrowth", (-0.07, -0.03, 1.665), 0.028, "head", glow=True)
for s in (1, -1):
    add(f"Ear{s}", box((0.018, 0.035, 0.05), (s * 0.083, 0.0, 1.60)), SKIN_D, "head")
add("Hair", box((0.13, 0.08, 0.07), (0.02, 0.055, 1.645), bevel=0.015), HAIR, "head")
add("Hair2", box((0.07, 0.06, 0.04), (-0.05, 0.02, 1.68)), HAIR, "head")
add("ChinBlood", box((0.05, 0.012, 0.045), (0.015, -0.098, 1.515)), BLOOD, "head", jitter=0.08)
lump("NeckGrowth0", (0.065, 0.005, 1.55), 0.035, "head")
lump("NeckGrowth1", (0.085, -0.015, 1.595), 0.028, "head", col=GROWTH_D)

# limbs: the left arm and leg still in the suit; the right arm gone long and clawed, the sleeve torn off
for S, s in (("L", 1), ("R", -1)):
    X = lambda x: s * x  # noqa: E731
    a = ARM[S]
    add(f"Shoulder{S}", sphere(0.062, (X(0.172), 0.0, 1.40), seg=8, rings=5), SUIT, f"upper_arm.{S}", mat="acc")
    if S == "L":
        add(f"UpperArm{S}", limb((X(0.18), 0.0, 1.43), (X(0.18), 0.012, 1.12), 0.055, 0.047, verts=7), SUIT,
            f"upper_arm.{S}", mat="acc")
        add(f"Elbow{S}", box((0.07, 0.05, 0.06), (X(0.18), 0.04, 1.12)), SUIT_D, f"forearm.{S}", mat="acc")
        add(f"Forearm{S}", limb((X(0.18), 0.012, 1.14), (X(0.18), 0.0, 0.89), 0.047, 0.039, verts=7), SUIT,
            f"forearm.{S}", mat="acc")
        add(f"Cuff{S}", limb((X(0.18), 0.003, 0.925), (X(0.18), 0.0, 0.885), 0.045, verts=7), SUIT_D, f"forearm.{S}",
            mat="acc")
        add(f"Hand{S}", box((0.05, 0.07, 0.085), (X(0.18), -0.005, 0.83), bevel=0.012), SKIN, f"hand.{S}")
        add(f"Thumb{S}", box((0.02, 0.025, 0.04), (X(0.18) - s * 0.02, -0.04, 0.84)), SKIN_D, f"hand.{S}")
        for i in range(3):
            add(f"Finger{S}{i}", box((0.013, 0.014, 0.05), (X(0.18) + (i - 1) * 0.016, -0.01, 0.775)), SKIN_D, f"hand.{S}")
    else:
        # bare, veined, swollen at the joints; three claws off the fingertips
        add(f"SleeveRip{S}", limb((X(0.18), 0.0, 1.43), (X(0.18), 0.012, 1.28), 0.056, 0.05, verts=7), SUIT,
            f"upper_arm.{S}", mat="acc")
        add(f"UpperArm{S}", limb((X(0.18), 0.0, 1.30), (X(0.18), 0.02, 1.08), 0.05, 0.046, verts=7), SKIN,
            f"upper_arm.{S}", jitter=0.06)
        add(f"Elbow{S}", sphere(0.055, (X(0.18), 0.03, 1.08), seg=8, rings=5), SKIN_D, f"forearm.{S}")
        add(f"Forearm{S}", limb((X(0.18), 0.02, 1.09), (X(0.18), 0.0, 0.76), 0.05, 0.04, verts=7), SKIN,
            f"forearm.{S}", jitter=0.06)
        add(f"Vein{S}", limb((X(0.2), -0.02, 1.07), (X(0.195), -0.035, 0.80), 0.008, 0.006, verts=4), SKIN_D,
            f"forearm.{S}", jitter=0.0)
        lump(f"ArmGrowth{S}", (X(0.16), 0.03, 0.95), 0.035, f"forearm.{S}", col=GROWTH_D)
        add(f"Hand{S}", box((0.055, 0.075, 0.10), (X(0.18), -0.005, 0.69), bevel=0.012, taper=(0.9, 0.9)), SKIN,
            f"hand.{S}", jitter=0.06)
        add(f"Thumb{S}", box((0.022, 0.028, 0.05), (X(0.18) - s * 0.022, -0.045, 0.70)), SKIN_D, f"hand.{S}")
        for i in range(3):
            x0 = X(0.18) + (i - 1) * 0.02
            add(f"Claw{S}{i}", shard((x0, -0.01, 0.645), (x0 + (i - 1) * 0.012, -0.06, 0.47), 0.018, 0.016,
                                     bend=(0, -0.035, -0.02), tip=0.12), CLAW, f"hand.{S}", jitter=0.04)
    add(f"Thigh{S}", limb((X(0.095), 0.0, 0.96), (X(0.095), -0.012, 0.50), 0.088, 0.063, verts=7), SUIT,
        f"thigh.{S}", mat="acc")
    add(f"Pocket{S}", box((0.03, 0.10, 0.11), (X(0.172), -0.01, 0.72)), SUIT_D, f"thigh.{S}", mat="acc")
    add(f"Shin{S}", limb((X(0.095), -0.012, 0.50), (X(0.095), 0.0, 0.13), 0.06, 0.047, verts=7), SUIT,
        f"shin.{S}", mat="acc")
    add(f"Knee{S}", box((0.085, 0.045, 0.09), (X(0.095), -0.055, 0.50), rot=(-5, 0, 0), bevel=0.012), SUIT_D,
        f"shin.{S}", mat="acc")
    if S == "L":
        add(f"BootCuff{S}", limb((X(0.095), 0.0, 0.19), (X(0.095), 0.0, 0.08), 0.05, 0.052, verts=6), BOOT, f"foot.{S}")
        add(f"Boot{S}", box((0.10, 0.25, 0.085), (X(0.095), -0.045, 0.055), taper=(0.95, 0.8), bevel=0.02), BOOT,
            f"foot.{S}")
        add(f"Sole{S}", box((0.105, 0.26, 0.022), (X(0.095), -0.045, 0.011)), DARK, f"foot.{S}")
    else:
        # the right boot is gone: a bare grey foot, the suit leg torn at the shin
        add(f"ShinRip{S}", box((0.07, 0.03, 0.10), (X(0.095), -0.05, 0.30), rot=(0, 0, -10)), SKIN_D, f"shin.{S}")
        add(f"Ankle{S}", limb((X(0.095), 0.0, 0.17), (X(0.095), 0.0, 0.07), 0.042, 0.045, verts=6), SKIN, f"foot.{S}")
        add(f"Foot{S}", box((0.09, 0.23, 0.065), (X(0.095), -0.045, 0.04), taper=(0.9, 0.75), bevel=0.015), SKIN,
            f"foot.{S}", jitter=0.06)
        for i in range(3):
            add(f"Toe{S}{i}", box((0.022, 0.04, 0.03), (X(0.095) + (i - 1) * 0.028, -0.165, 0.025)), SKIN_D, f"foot.{S}")

body = skin(parts, arm, "Husk")
print("STATS husk tris", tri_count(body))
socket("socket_head", arm, "head", (0, 0.0, 2.0))
socket("socket_mouth", arm, "head", (0, -0.1, 1.52))
SOCKETS = ["socket_head", "socket_mouth"]

# ---------------------------------------------------------------- pose building
P = Poser(arm)
T0 = Vector((0, -0.17, 0.0))
H0 = Vector((0, 0.07, 0.0))
A0 = Vector((0, 0, 0.085))
FIST_REST = {S: Vector((s * ARM[S]["wr"][0], ARM[S]["wr"][1], ARM[S]["wr"][2] - FIST)) for S, s in (("L", 1), ("R", -1))}
_err = {"max": 0.0}


def ankle(x, ref, pitch, lift=0.0):
    piv = T0 if pitch >= 0 else H0
    a = Vector((x, ref, 0)) + piv + rot_x(pitch) @ (A0 - piv)
    a.z += lift
    return a


def build(p):
    pose = {}
    pose["hips"] = {"rot": p.get("hip_rot", (0, 0, 0))}
    P.set_world(pose, "hips", P=HIPS_HEAD + Vector(p.get("hip", (0, 0, 0))))
    pose["spine"] = p.get("spine", (0, 0, 0))
    pose["chest"] = p.get("chest", (0, 0, 0))
    if "head" in p:
        pose["head"] = p["head"]
    else:
        lk = p.get("look", (0, 0, 0))
        P.set_world(pose, "head", R=rot_z(lk[1]) @ rot_x(lk[0]) @ rot_y(lk[2] if len(lk) > 2 else 0))
    for S, s in (("L", 1), ("R", -1)):
        f = p.get("foot" + S)
        x, ref, pitch, lift, yaw = (list(f) + [0, 0, 0])[:5]
        knee = Vector(p.get("knee" + S, (s * 0.1, -1.0, 0.1)))
        P.ik(pose, f"thigh.{S}", f"shin.{S}", ankle(x, ref, pitch, lift), knee, hinge=(1, 0, 0))
        P.set_world(pose, f"foot.{S}", R=rot_z(yaw) @ rot_x(pitch))
    for S, s in (("L", 1), ("R", -1)):
        h = p.get("hand" + S)
        if h is None:
            a = p.get("arm" + S, ((0, 0, 0), (0, 0, 0), (0, 0, 0)))
            pose[f"upper_arm.{S}"], pose[f"forearm.{S}"], pose[f"hand.{S}"] = a
            continue
        tgt = Vector(h)
        if p.get("hands_rel"):
            M = P.world_matrix(pose, p["hands_rel"])
            tgt = M @ P.rest[p["hands_rel"]].inverted() @ tgt
        P.ik(pose, f"upper_arm.{S}", f"forearm.{S}", tgt, Vector(p.get("elbow" + S, (s * 0.6, 0.4, -0.6))),
             tip=FIST)
        pose[f"hand.{S}"] = p.get("wrist" + S, (0, 0, 0))
        got = P.world(pose, f"hand.{S}", FIST_REST[S])
        _err["max"] = max(_err["max"], (got - tgt).length)
    return pose


def clip(name, frames, fn, loop=True, step=1, **meta):
    _err["max"] = 0.0
    c = sampled_clip(arm, P, name, frames, lambda t: build(fn(t)), loop=loop, step=step, **meta)
    if _err["max"] > 0.03:
        print(f"WARN husk {name}: hand misses target by {_err['max']:.3f} m")
    return c


def merged(base, **kw):
    d = dict(base)
    d.update(kw)
    return d


def walk_foot(ph, half, duty, lift, y0=0.0, toe=26, heel=-14):
    ph %= 1.0
    if ph < duty:
        s = ph / duty
        return y0 - half + 2 * half * s, curve(s, [(0, heel), (0.18, 0), (0.7, 0), (1.0, toe)]), 0.0
    s = (ph - duty) / (1 - duty)
    ref = y0 + half - 2 * half * smooth(s)
    pitch = curve(s, [(0, toe), (0.35, toe * 0.6), (0.8, heel * 0.7), (1.0, heel)])
    return ref, pitch, lift * math.sin(math.pi * min(1.0, s * 1.1)) ** 0.8


def swing_arm(a, bend=-25, out=6):
    """FK arm swing: a > 0 swings the hand back, a < 0 forward (degrees at the shoulder)."""
    return ((a, 0, out), (bend - max(0.0, -a) * 0.5, 0, 0), (0, 0, 0))


def hang_arm(S, a=-8, out=10, bend=-6):
    """A limp arm, hanging a little out from the side."""
    s = 1 if S == "L" else -1
    return ((a, 0, s * out), (bend, 0, 0), (0, 0, 0))


# The standing hunch: shoulders forward, the head hanging to the right, the right leg trailing,
# the clawed arm held out ahead a little, the left hanging.
HUNCH = dict(hip=(0, 0.05, -0.12), hip_rot=(14, 0, 2), spine=(16, 0, 3), chest=(12, 0, 0), look=(-30, -10, 24),
             footL=(0.13, -0.05, 0, 0, -8), footR=(-0.14, 0.12, 0, 0, 12),
             kneeL=(0.1, -1, 0.2), kneeR=(-0.1, -1, 0.2),
             armL=hang_arm("L"), armR=((-34, 0, -14), (-28, 0, 0), (10, 0, 0)))

# The husk lying with the dead: on its back, head rolled to one side, the clawed arm across the
# chest and the other flung out, one knee up.
LYING = dict(hip=(0, 0.30, -0.76), hip_rot=(-84, 8, 4), spine=(-2, 0, 0), chest=(-4, 0, 0),
             head=(-24, 44, 0),
             footL=(0.16, -0.80, -72, 0.0, -14), footR=(-0.20, -0.58, -50, 0.0, 24),
             kneeL=(0.2, -0.5, 1.0), kneeR=(-0.9, -0.4, 0.5),
             handL=(0.44, 0.78, 0.05), handR=(0.06, 0.24, 0.30),
             elbowL=(0.8, 0.3, 0.6), elbowR=(-0.9, 0.2, 0.3), wristL=(-30, 0, 0), wristR=(-60, 20, 0))


# ---------------------------------------------------------------- clips
def lurk(t):
    """Playing dead: a corpse on the deck, with the smallest of movements - a slow swell of the
    chest, the fingers of the clawed hand curling once a loop, the head's roll settling."""
    b = wave(t, 1)
    curl = curve(t, [(0, 0), (0.52, 0), (0.58, 1), (0.70, 1), (0.78, 0), (1, 0)])
    nod = curve(t, [(0, 0), (0.30, 0), (0.36, 1), (0.46, 0.2), (0.60, 0), (1, 0)])
    return merged(LYING, chest=(-4 + 1.2 * b, 0, 0), head=(-24 - 4 * nod, 44 - 3 * nod, 0),
                  handR=(0.06, 0.24 + 0.02 * curl, 0.30 + 0.03 * curl), wristR=(-60 - 25 * curl, 20, 0))


def _hunch_hands():
    pose = build(dict(HUNCH))
    return {S: P.world(pose, f"hand.{S}", FIST_REST[S]) for S in ("L", "R")}


HUNCH_HANDS = _hunch_hands()


def rise(t):
    """Getting up off the deck (config HUSK.RISE): a jerk of the trunk, hands to the deck, the
    legs fold under it and it comes up into the hunch - slow, mechanical, the head last."""
    k1 = curve(t, [(0, 0), (0.30, 1)])           # trunk up
    k2 = curve(t, [(0.22, 0), (0.62, 1)])        # hips under, hands push
    k3 = curve(t, [(0.58, 0), (1.0, 1)])         # standing
    hz = curve(t, [(0, -0.76), (0.30, -0.64), (0.62, -0.36), (1.0, -0.12)])
    hy = curve(t, [(0, 0.30), (0.30, 0.24), (0.62, 0.10), (1.0, 0.05)])
    pitch = curve(t, [(0, -84), (0.30, -40), (0.62, 24), (1.0, 14)])
    spine = curve(t, [(0, -2), (0.30, 18), (0.62, 30), (1.0, 16)])
    chest = curve(t, [(0, -4), (0.30, 16), (0.62, 18), (1.0, 12)])
    footL = (0.16 - 0.03 * k2, curve(t, [(0, -0.80), (0.30, -0.56), (0.62, -0.12), (1, -0.05)]),
             curve(t, [(0, -72), (0.30, -60), (0.62, 14), (1, 0)]), 0.0, -14 + 6 * k3)
    footR = (-0.20 + 0.06 * k2, curve(t, [(0, -0.58), (0.30, -0.36), (0.62, 0.08), (1, 0.12)]),
             curve(t, [(0, -50), (0.30, -30), (0.62, 10), (1, 0)]), 0.0, 24 - 12 * k3)
    p = dict(hip=(0, hy, hz), hip_rot=(pitch, 8 * (1 - k2), 4 * (1 - k2) + 2 * k3), spine=(spine, 0, 3 * k3),
             chest=(chest, 0, 0),
             footL=footL, footR=footR, kneeL=(0.2, -0.5 - 0.5 * k2, 1.0 - 0.7 * k2), kneeR=(-0.9 + 0.7 * k2, -0.4 - 0.5 * k2, 0.5))
    # the head: lolling, then snapping round to look ahead
    if t < 0.62:
        p["head"] = (curve(t, [(0, -24), (0.30, -10), (0.62, 10)]), curve(t, [(0, 44), (0.30, 36), (0.62, 0)]), 0)
    else:
        u = smooth((t - 0.62) / 0.38)
        p["look"] = (10 - 40 * u, -10 * u, 24 * u)
    # hands: flung / across the chest -> on the deck beside the hips -> pushing ahead -> hanging
    ground = {"L": V(0.32, 0.52, 0.03), "R": V(-0.30, 0.46, 0.03)}
    ahead = {"L": V(0.28, -0.26, 0.03), "R": V(-0.28, -0.32, 0.03)}
    for S in ("L", "R"):
        start = Vector(LYING["hand" + S])
        tgt = start.lerp(ground[S], k1).lerp(ahead[S], k2)
        if t >= 0.62:
            u = smooth((t - 0.62) / 0.38)
            tgt = ahead[S].lerp(HUNCH_HANDS[S], u) + V(0, 0, 0.08 * math.sin(math.pi * u))
        p["hand" + S] = tuple(tgt)
        p["elbow" + S] = (0.8 if S == "L" else -0.8, 0.3 - 0.6 * k2, 0.4 * (1 - k2) - 0.6 * k2)
        p["wrist" + S] = (-30 * (1 - k2), 0, 0)
    if t >= 0.99:
        p = merged(p, handL=None, handR=None, armL=HUNCH["armL"], armR=HUNCH["armR"])
        del p["handL"], p["handR"]
    return p


def idle(t):
    """Standing: swaying on its feet, the chest heaving in wheezes, the head turning slow and the
    clawed hand flexing."""
    sw = wave(t, 1)
    wheeze = wave(t, 3)
    turn = curve(t, [(0, 0), (0.2, 0), (0.3, 18), (0.55, 18), (0.65, -8), (0.85, -8), (1, 0)])
    flex = max(0.0, math.sin(2 * math.pi * 2 * t))
    return merged(HUNCH, hip=(0.02 * sw, 0.05, -0.12 + 0.006 * wheeze), hip_rot=(14, 0, 2 + 2 * sw),
                  spine=(16 + 1.5 * wheeze, turn * 0.1, 3 - 1.5 * sw), chest=(12 + 2.5 * wheeze, turn * 0.15, 0),
                  look=(-30 - 2 * wheeze, -10 + turn, 24 - 4 * sw),
                  armL=hang_arm("L", a=-8 + 3 * sw), armR=((-34 - 4 * flex, 0, -14), (-28 - 10 * flex, 0, 0), (10 + 20 * flex, 0, 0)))


SK_HALF, SK_DUTY, SK_F = 0.40, 0.52, 26


def skitter(t):
    """The shamble (the alien's clip name): a lurching walk, the left leg stepping, the right
    dragged after it toe-down; the trunk rolls with every lurch, the clawed arm reaches ahead."""
    fL = walk_foot(t, SK_HALF, SK_DUTY, 0.12, toe=24, heel=-12)
    fR = walk_foot(t + 0.5, SK_HALF * 0.8, SK_DUTY + 0.1, 0.03, toe=10, heel=-2)
    c = math.cos(2 * math.pi * t)
    sn = math.sin(2 * math.pi * t)
    lurch = -math.cos(4 * math.pi * t)
    hz = -0.15 + 0.03 * lurch
    return dict(hip=(0.025 * sn, 0.05, hz), hip_rot=(16 + 2 * lurch, -7 * c, 5 * sn), spine=(18 + 2 * c, 4 * c, -2 * sn),
                chest=(12, 5 * c, -sn), look=(-30, -8 + 6 * sn, 24 + 3 * sn),
                footL=(0.12, fL[0], fL[1], fL[2], -8), footR=(-0.14, fR[0], fR[1] + 6, fR[2], 12),
                kneeL=(0.1, -1, 0.2), kneeR=(-0.15, -1, 0.1),
                armL=hang_arm("L", a=10 * c, out=12), armR=((-40 - 8 * c, 0, -14), (-24, 0, 0), (10, 0, 0)))


CL_F, CL_RISE = 24, 0.46


def climb_track(ph, top, bottom, duty=0.62):
    ph %= 1.0
    if ph < duty:
        return top + (bottom - top) * (ph / duty), 0.0
    s = (ph - duty) / (1 - duty)
    return bottom + (top - bottom) * smooth(s), math.sin(math.pi * s)


def climb(t):
    """A ladder, one rung at a time: the hands reach up in turn, the feet follow."""
    span = CL_RISE * 0.62
    hl, al = climb_track(t, 1.82, 1.82 - span)
    hr, ar = climb_track(t + 0.5, 1.88, 1.88 - span)
    fl, bl = climb_track(t + 0.5, 0.74, 0.74 - span)
    fr, br = climb_track(t, 0.74, 0.74 - span)
    sn = math.sin(2 * math.pi * t)
    return dict(hip=(0.03 * sn, 0.04, -0.06), hip_rot=(8, 0, 3 * sn), spine=(4, 0, -2 * sn), chest=(2, 0, -2 * sn),
                look=(-26, 6 * sn, 16),
                footL=(0.16, -0.22 + 0.10 * bl, 18, fl - 0.14 + 0.04 * bl, 0),
                footR=(-0.16, -0.22 + 0.10 * br, 18, fr - 0.14 + 0.04 * br, 0),
                kneeL=(0.6, -1, 0.1), kneeR=(-0.6, -1, 0.1),
                handL=(0.22, -0.44 + 0.13 * al, hl), handR=(-0.22, -0.44 + 0.13 * ar, hr),
                elbowL=(1, 0.3, -0.4), elbowR=(-1, 0.3, -0.4))


def attack(t):
    """The lunge: the clawed arm drawn back and up, then swept down across the target as the body
    throws itself forward; the left hand grabs; a slow, unsteady recovery."""
    wind = curve(t, [(0, 0), (0.30, 1), (0.42, 0.9)])
    blow = curve(t, [(0.36, 0), (0.50, 1), (0.72, 1), (1.0, 0)])
    lunge = curve(t, [(0.38, 0), (0.52, 1), (0.80, 0.3), (1.0, 0)])
    return merged(HUNCH, hip=(0, 0.05 - 0.14 * lunge + 0.05 * wind, -0.12 - 0.08 * lunge),
                  hip_rot=(14 - 8 * wind + 22 * lunge, 10 * wind - 12 * blow, 2), spine=(16 - 10 * wind + 16 * lunge, 8 * wind - 10 * blow, 3),
                  chest=(12 - 6 * wind + 8 * lunge, 6 * wind - 8 * blow, 0), look=(-30 + 6 * wind - 10 * lunge, -10 + 10 * wind - 16 * blow, 24 - 10 * blow),
                  footL=(0.13, -0.05 - 0.10 * lunge, 0, 0, -8), footR=(-0.14, 0.12 + 0.06 * wind, 10 * lunge, 0.02 * lunge, 12),
                  armL=((-20 - 40 * blow, 0, 14 - 10 * blow), (-30 - 40 * blow, 0, 0), (0, 0, 0)),
                  armR=((-34 + 90 * wind - 150 * blow, 0, -14 - 30 * wind + 20 * blow), (-28 - 70 * wind + 50 * blow, 0, 0), (10 + 30 * wind - 40 * blow, 0, 0)))


def hit(t):
    """Barely a flinch: the head snaps, the trunk rocks, it keeps coming."""
    k = curve(t, [(0, 0), (0.2, 1), (0.5, 0.6), (1, 0)])
    return merged(HUNCH, hip=(0, 0.05 + 0.04 * k, -0.12 - 0.02 * k), hip_rot=(14 - 10 * k, 5 * k, 2),
                  spine=(16 - 8 * k, 0, 3 + 4 * k), chest=(12 - 10 * k, 6 * k, 0), look=(-30 - 16 * k, -10 + 12 * k, 24 + 8 * k),
                  armR=((-34 - 20 * k, 0, -14 - 10 * k), (-28 - 30 * k, 0, 0), (10, 0, 0)))


def die(t):
    """The spores take it: arms flung out, the back arches, then the knees go and it drops on its
    back, the clawed arm last to settle (the burst itself is the fx)."""
    fall = curve(t, [(0, 14), (0.18, -6), (0.40, 8), (0.62, -46), (0.80, -84), (0.88, -80), (1, -84)])
    hz = curve(t, [(0, -0.12), (0.18, -0.08), (0.40, -0.40), (0.62, -0.62), (0.80, -0.77), (0.88, -0.73), (1, -0.76)])
    hy = curve(t, [(0, 0.05), (0.18, 0.02), (0.40, -0.04), (0.62, 0.12), (0.80, 0.28), (1, 0.30)])
    twist = curve(t, [(0, 0), (0.40, 18), (0.80, 8), (1, 8)])
    pitch = curve(t, [(0, 0), (0.18, 0), (0.40, 36), (0.62, 10), (0.80, -60), (1, -70)])
    refL = curve(t, [(0, -0.05), (0.40, -0.02), (0.62, -0.22), (0.80, -0.70), (1, -0.78)])
    refR = curve(t, [(0, 0.12), (0.40, 0.10), (0.62, -0.08), (0.80, -0.48), (1, -0.56)])
    liftR = curve(t, [(0, 0), (0.80, 0.0), (0.88, 0.05), (1, 0.0)])
    p = dict(hip=(0, hy, hz), hip_rot=(fall, twist, 2 + 4 * smooth(t)),
             spine=(curve(t, [(0, 16), (0.18, -8), (0.40, 20), (0.80, -4), (1, -2)]), 0, 0),
             chest=(curve(t, [(0, 12), (0.18, -12), (0.40, 16), (0.80, -6), (1, -4)]), 0, 0),
             head=(curve(t, [(0, -30), (0.18, -44), (0.5, 0), (0.80, -24), (0.88, -14), (1, -24)]),
                   curve(t, [(0, -10), (0.6, -4), (0.9, 40), (1, 44)]), curve(t, [(0, 24), (0.5, 10), (1, 0)])),
             footL=(0.14, refL, pitch, 0, -10), footR=(-0.14 - 0.06 * smooth(t), refR, pitch * 0.8, liftR, 14 + 10 * smooth(t)),
             kneeL=(0.2, -1 + 0.5 * smooth(t), 0.4 + 0.6 * smooth(t)), kneeR=(-0.3 - 0.6 * smooth(t), -0.7 + 0.3 * smooth(t), 0.6))
    fling = curve(t, [(0, 0), (0.18, 1), (0.45, 1)])
    down = curve(t, [(0.45, 0), (0.82, 1)])
    Mc = P.world_matrix(build(dict(p)), "chest")
    Rc = P.rest["chest"].inverted()
    ground = {"L": V(0.44, 0.78, 0.05), "R": V(-0.40, 0.50, 0.05)}
    for S, s in (("L", 1), ("R", -1)):
        rest = Mc @ Rc @ V(s * 0.19, -0.05, 0.82)
        out = Mc @ Rc @ V(s * 0.62, -0.10, 1.46)
        tgt = rest.lerp(out, fling).lerp(ground[S], down) + V(0, 0, 0.16 * math.sin(math.pi * down))
        p["hand" + S] = tuple(tgt)
        p["elbow" + S] = tuple(V(s * 0.8, 0.2, -0.2).lerp(V(s * 0.6, 0.0, 1.0), down))
        p["wrist" + S] = (-40 * fling * (1 - down), 0, 0)
    return p


def leap(t):
    """Falling (through a hole in the deck): arms up and out, the legs trailing."""
    k = curve(t, [(0, 0), (0.4, 1)])
    return merged(HUNCH, hip=(0, 0.02, -0.08), hip_rot=(4 - 10 * k, 0, 2), spine=(6 - 10 * k, 0, 3), chest=(4 - 8 * k, 0, 0),
                  look=(-20 - 20 * k, -10, 20),
                  footL=(0.14, -0.10, 30 * k, 0.05 * k, -8), footR=(-0.15, 0.08, 36 * k, 0.03 * k, 12),
                  armL=((-70 * k, 0, 30 * k + 10), (-20 * k, 0, 0), (0, 0, 0)),
                  armR=((-34 - 60 * k, 0, -14 - 30 * k), (-28, 0, 0), (10, 0, 0)))


fps = 30
clips = [
    clip("lurk", 120, lurk, step=2),
    clip("rise", 36, rise, loop=False),
    clip("idle", 90, idle, step=2),
    clip("skitter", SK_F, skitter, speed=round(2 * SK_HALF / (SK_DUTY * SK_F / fps), 3)),
    clip("climb", CL_F, climb, speed=round(CL_RISE / (CL_F / fps), 3)),
    clip("attack", 36, attack, swing=0.5),
    clip("hit", 12, hit, loop=False),
    clip("die", 40, die, loop=False),
    clip("leap", 14, leap, loop=False),
]

export_glb(os.path.join(out, "husk.glb"), [arm])
write_meta(out, "husk", {"clips": clips, "sockets": SOCKETS, "bounds": bounds([body])})
print("STATS husk clips", ", ".join(f"{c['name']}:{c['duration']:.2f}s" + (f"@{c['speed']}" if 'speed' in c else "")
                                    for c in clips))

if args.get("preview"):
    pdir = out_dir(args, "preview", "tools/out/previews")
    if not args.get("nosheet"):
        contact_sheet(arm, clips, os.path.join(pdir, "husk.png"), target=(0, -0.1, 0.9), height=2.3, cols=6, tile=220)
    if args.get("hero"):
        clip_name, _, tt = str(args["hero"]).partition("@")
        turnaround(arm, clip_name, float(tt or 0), os.path.join(pdir, f"husk_{clip_name}.png"),
                   target=(0, -0.05, 0.9), height=2.0)
    if args.get("review"):
        names = args.get("clips")
        names = names.split(",") if isinstance(names, str) else None
        yaws = tuple(float(y) for y in str(args.get("yaws", "90,-60")).split(","))
        review_sheet(arm, clips, os.path.join(pdir, f"husk_review_{(names or ['all'])[0]}.png"),
                     target=(0, -0.1, 0.9), height=2.3, yaws=yaws, cols=6, tile=240, names=names)
