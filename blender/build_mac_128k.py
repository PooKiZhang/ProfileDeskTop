"""
Museum-grade 1984 Apple Macintosh 128K (Model M0001) modeled cleanly in Blender
and Cycles-baked with physical Ambient Occlusion + EDM bead-blasted ABS grain.

Coordinate convention:
  - Blender Z-up, centered at X=0, Y=0, bottom feet at Z=0
  - Front bezel faces -Y (exports to Three.js +Z via glTF export_yup=True)
  - Dimensions preserve M0001 proportions (24.4 : 34.5 : 27.7 cm) scaled to W = 0.345m
    W = 0.345m, H = 0.488m, D = 0.391m
"""

import bpy
import bmesh
import math
import mathutils
import os

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
OUT_GLB = os.path.join(PROJECT_DIR, "public", "models", "mac_128k.glb")
BAKE_DIR = os.path.join(SCRIPT_DIR, "bakes_mac")
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
os.makedirs(BAKE_DIR, exist_ok=True)

# Overall chassis dimensions (meters) matching 24.4 : 34.5 : 27.7 cm
W = 0.345
H = 0.440   # shorter & wider silhouette matching c-na.dev reference (H/W ~ 1.28)
D = 0.391

FOOT_H = 0.005
PLINTH_H = 0.056
CHIN_Z = FOOT_H + PLINTH_H  # 0.061m bottom overhang seam of upper fascia (~12.5% plinth height)

FRONT_Y = -D * 0.5          # -0.1955m
SEAM_Y = FRONT_Y + 0.068    # -0.1275m front-to-rear case parting line
BACK_Y = D * 0.5            # +0.1955m

# Screen aperture (exact 4:3 CRT matching 1024x768 canvas & M0001 front proportions)
SCREEN_CX = 0.0
SCREEN_CZ = 0.287
SCREEN_W = 0.266
SCREEN_H = 0.202            # black gasket frame around 0.256 x 0.192m (4:3) active CRT glass


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_smooth(obj):
    if obj.type == "MESH":
        for p in obj.data.polygons:
            p.use_smooth = True


def apply_crisp_auto_smooth(obj, angle_deg=32.0):
    """Smooth curved bevels while keeping coplanar flat plates 100% optically flat (zero diagonal shading artifacts in Cycles & glTF)."""
    if obj.type != "MESH":
        return
    bpy.context.view_layer.objects.active = obj
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.00015)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Identify planar large / cardinal faces (front bezel, sides, top, back, plinth, CRT flat funnel cheeks) -> keep FLAT!
    for f in bm.faces:
        n = f.normal
        is_cardinal = max(abs(n.x), abs(n.y), abs(n.z)) > 0.992
        is_large = f.calc_area() > 0.00035
        f.smooth = not (is_cardinal or is_large)

    # Mark edge sharp whenever adjacent faces have a crease > angle_deg OR border between flat plate and smooth fillet
    ang_rad = math.radians(angle_deg)
    for e in bm.edges:
        if len(e.link_faces) == 2:
            f0, f1 = e.link_faces[0], e.link_faces[1]
            if f0.smooth != f1.smooth or e.calc_face_angle(0.0) > ang_rad:
                e.smooth = False
            else:
                e.smooth = True

    bm.to_mesh(obj.data)
    bm.free()

    # Apply EdgeSplit using our explicit sharp flags so glTF exports deterministic flat plates + silky bevel fillets!
    es = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
    es.use_edge_angle = False
    es.use_edge_sharp = True
    bpy.ops.object.modifier_apply(modifier=es.name)


def rounded_rect_pts(cx, cz, w, h, r, segs=6):
    """Counter-clockwise 2D points in (x, z) plane around (cx, cz)."""
    hw, hh = w * 0.5, h * 0.5
    r = min(r, hw - 1e-4, hh - 1e-4)
    corners = [
        (cx + hw - r, cz - hh + r, -math.pi * 0.5),
        (cx + hw - r, cz + hh - r, 0.0),
        (cx - hw + r, cz + hh - r, math.pi * 0.5),
        (cx - hw + r, cz - hh + r, math.pi),
    ]
    pts = []
    for kx, kz, a0 in corners:
        for i in range(segs + 1):
            a = a0 + (i / segs) * (math.pi * 0.5)
            pts.append((kx + math.cos(a) * r, kz + math.sin(a) * r))
    return pts


def boolean_carve(target, cutter, solver="EXACT"):
    mod = target.modifiers.new(name=f"Bool_{cutter.name}", type="BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.solver = solver
    mod.object = cutter
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


def make_cutter_box(name, size, loc, rot=(0, 0, 0), bevel=0.0, segments=2):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        b = obj.modifiers.new("Bevel", "BEVEL")
        b.width = bevel
        b.segments = segments
        b.limit_method = "ANGLE"
        b.angle_limit = math.radians(30)
        bpy.ops.object.modifier_apply(modifier=b.name)
    return obj


def build_front_bezel_shell():
    """
    Build the monolithic front bezel with sculpted 4-sided concave CRT bevel dish,
    signature L-stepped 3.5" Sony floppy pocket, emergency pinhole, recessed Apple badge recess,
    and recessed chin overhang. Built cleanly via bmesh + boolean carvings in Blender.
    """
    # 1. Base front bezel block from SEAM_Y to FRONT_Y, Z from CHIN_Z to H
    bezel_d = SEAM_Y - FRONT_Y - 0.0012  # leaves crisp 1.2mm parting groove
    bezel_cy = (FRONT_Y + SEAM_Y - 0.0012) * 0.5
    bezel_h = H - CHIN_Z
    bezel_cz = CHIN_Z + bezel_h * 0.5

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, bezel_cy, bezel_cz))
    front = bpy.context.active_object
    front.name = "mac_front_bezel"
    front.scale = (W, bezel_d, bezel_h)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    # Signature crisp 10.5mm 45-degree front bezel chamfer around perimeter
    outer_bev = front.modifiers.new("OuterBevel", "BEVEL")
    outer_bev.width = 0.0105
    outer_bev.segments = 2
    outer_bev.limit_method = "ANGLE"
    outer_bev.angle_limit = math.radians(35)
    bpy.ops.object.modifier_apply(modifier=outer_bev.name)

    # 2. Carve crisp shallow 4-sided 4:3 CRT bezel dish (matching c-na.dev/explore M0001 reference)
    bm = bmesh.new()
    segs = 8
    y_outer = FRONT_Y - 0.005
    y_lip = FRONT_Y + 0.0145
    y_deep = FRONT_Y + 0.025

    r_outer = rounded_rect_pts(SCREEN_CX, SCREEN_CZ, 0.298, 0.228, 0.015, segs=segs)
    r_mid1 = rounded_rect_pts(SCREEN_CX, SCREEN_CZ, 0.287, 0.218, 0.014, segs=segs)
    r_mid2 = rounded_rect_pts(SCREEN_CX, SCREEN_CZ, 0.276, 0.210, 0.012, segs=segs)
    r_inner = rounded_rect_pts(SCREEN_CX, SCREEN_CZ, SCREEN_W, SCREEN_H, 0.011, segs=segs)

    rings = []
    for y_val, pts in (
        (y_outer, r_outer),
        (FRONT_Y + 0.002, r_mid1),
        (FRONT_Y + 0.009, r_mid2),
        (y_lip, r_inner),
        (y_deep, r_inner),
    ):
        rings.append([bm.verts.new((px, y_val, pz)) for (px, pz) in pts])

    n_p = len(rings[0])
    for ri in range(len(rings) - 1):
        a, b = rings[ri], rings[ri + 1]
        for i in range(n_p):
            inext = (i + 1) % n_p
            bm.faces.new((a[i], a[inext], b[inext], b[i]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    crt_cut_mesh = bpy.data.meshes.new("crt_funnel_cutter")
    bm.to_mesh(crt_cut_mesh)
    bm.free()
    crt_cutter = bpy.data.objects.new("crt_funnel_cutter", crt_cut_mesh)
    bpy.context.collection.objects.link(crt_cutter)
    boolean_carve(front, crt_cutter)

    # 3. Carve signature L-stepped 3.5" Sony Floppy Pocket on lower-right (x = +0.056, z = 0.146)
    slot_x, slot_z = 0.058, 0.130
    # Outer beveled L-stepped recessed pocket (wider slot + taller right thumb notch cut cleanly as one unified bmesh shape!)
    bm_fp = bmesh.new()
    # 2D L-stepped silhouette in (X, Z): left narrow slot wing -> right taller finger notch
    fp_pts = [
        (slot_x - 0.058, slot_z - 0.0072),
        (slot_x + 0.030, slot_z - 0.0072),
        (slot_x + 0.030, slot_z - 0.0115),
        (slot_x + 0.060, slot_z - 0.0115),
        (slot_x + 0.060, slot_z + 0.0115),
        (slot_x + 0.030, slot_z + 0.0115),
        (slot_x + 0.030, slot_z + 0.0072),
        (slot_x - 0.058, slot_z + 0.0072),
    ]
    v_f = [bm_fp.verts.new((px, FRONT_Y - 0.004, pz)) for px, pz in fp_pts]
    v_b = [bm_fp.verts.new((px * 0.996 + slot_x * 0.004, FRONT_Y + 0.0065, pz * 0.994 + slot_z * 0.006)) for px, pz in fp_pts]
    n_fp = len(fp_pts)
    for i in range(n_fp):
        inext = (i + 1) % n_fp
        bm_fp.faces.new((v_f[i], v_f[inext], v_b[inext], v_b[i]))
    bm_fp.faces.new(v_f[::-1])
    bm_fp.faces.new(v_b)
    bmesh.ops.recalc_face_normals(bm_fp, faces=bm_fp.faces)
    fp_mesh = bpy.data.meshes.new("floppy_unified_pocket")
    bm_fp.to_mesh(fp_mesh)
    bm_fp.free()
    fp_cutter = bpy.data.objects.new("floppy_unified_pocket", fp_mesh)
    bpy.context.collection.objects.link(fp_cutter)
    boolean_carve(front, fp_cutter)

    # 3b. Deeper black disc insertion slit inside the pocket
    slot_deep = make_cutter_box(
        "floppy_slot_deep",
        (0.104, 0.028, 0.0052),
        (slot_x - 0.004, FRONT_Y + 0.012, slot_z),
    )
    boolean_carve(front, slot_deep)

    # 3c. Tiny paperclip emergency eject pinhole cleanly spaced right of the pocket
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=14,
        radius=0.0012,
        depth=0.008,
        location=(slot_x + 0.070, FRONT_Y + 0.002, slot_z),
        rotation=(math.radians(90), 0, 0),
    )
    pinhole = bpy.context.active_object
    pinhole.name = "floppy_pinhole"
    boolean_carve(front, pinhole)

    return front


def build_rear_bucket_shell():
    """
    Build the rear bucket housing with top-rear 45° chamfer, sculpted carrying handle recess,
    recessed top/side cooling louvers, rear grille pocket, and rear port bays.
    """
    bm = bmesh.new()
    # Side profile in (Y, Z): front at SEAM_Y, back at BACK_Y, Z from CHIN_Z to H
    chamfer_y = 0.042
    chamfer_z = 0.036
    # Subtle 1° slope on top crown like M0001
    profile = [
        (SEAM_Y, CHIN_Z),
        (SEAM_Y, H),
        (BACK_Y - chamfer_y, H - 0.004),
        (BACK_Y, H - chamfer_z),
        (BACK_Y, CHIN_Z),
    ]
    v_left = [bm.verts.new((-W * 0.5, py, pz)) for py, pz in profile]
    v_right = [bm.verts.new((W * 0.5, py, pz)) for py, pz in profile]
    n = len(profile)
    for i in range(n):
        inext = (i + 1) % n
        bm.faces.new((v_left[i], v_right[i], v_right[inext], v_left[inext]))
    bm.faces.new(v_left[::-1])
    bm.faces.new(v_right)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new("mac_rear_bucket")
    bm.to_mesh(mesh)
    bm.free()

    rear = bpy.data.objects.new("mac_rear_bucket", mesh)
    bpy.context.collection.objects.link(rear)

    # Bevel vertical & top-rear bucket edges smoothly
    bev = rear.modifiers.new("BucketBevel", "BEVEL")
    bev.width = 0.0065
    bev.segments = 4
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(32)
    bpy.ops.object.modifier_apply(modifier=bev.name)

    # 1. Sculpted Carrying Handle Pocket on top rear edge behind front brow
    handle_cut = make_cutter_box(
        "carry_handle_cutter",
        (0.115, 0.056, 0.034),
        (0.0, SEAM_Y + 0.055, H - 0.010),
        bevel=0.008,
        segments=3,
    )
    boolean_carve(rear, handle_cut)

    # 2. Recessed Top Cooling Louvers (two raised/recessed cooling bays, 10 slots per side!)
    for sx in (-1, 1):
        bay_x = sx * 0.106
        for i in range(10):
            lx = bay_x + (i - 4.5) * 0.0086
            slot = make_cutter_box(
                f"top_vent_{sx}_{i}",
                (0.0038, 0.140, 0.014),
                (lx, SEAM_Y + 0.145, H - 0.004),
                bevel=0.0008,
                segments=1,
            )
            boolean_carve(rear, slot, solver="FAST")

    # 3. Carved Side Intake Louvers (lower-left & lower-right)
    for row in range(6):
        lz = CHIN_Z + 0.020 + row * 0.0095
        sl_l = make_cutter_box(
            f"left_vent_{row}",
            (0.014, 0.170, 0.0038),
            (-W * 0.5 + 0.003, SEAM_Y + 0.165, lz),
        )
        boolean_carve(rear, sl_l, solver="EXACT")
    for row in range(4):
        lz = CHIN_Z + 0.022 + row * 0.0095
        sl_r = make_cutter_box(
            f"right_vent_{row}",
            (0.014, 0.095, 0.0038),
            (W * 0.5 - 0.003, SEAM_Y + 0.195, lz),
        )
        boolean_carve(rear, sl_r, solver="EXACT")

    # 4. Rear top recessed grille pocket + lower port bay + power plug recess
    rear_pocket = make_cutter_box(
        "rear_top_pocket",
        (0.096, 0.014, 0.048),
        (0.0, BACK_Y - 0.003, H - 0.048),
        bevel=0.004,
        segments=2,
    )
    boolean_carve(rear, rear_pocket)
    return rear


def build_recessed_plinth():
    """
    Signature M0001 RECESSED plinth base: inset inward ~6mm beneath the front bezel & side walls,
    producing the crisp horizontal shadow undercut chin line + front vertical louvers + power switch housing.
    """
    pw = W - 0.014
    pd = D - 0.014
    plinth = make_cutter_box(
        "mac_plinth",
        (pw, pd, PLINTH_H),
        (0.0, 0.003, FOOT_H + PLINTH_H * 0.5),
        bevel=0.004,
        segments=3,
    )
    # Recessed neck groove right under CHIN_Z to sharpen the overhang shadow seam
    neck = make_cutter_box(
        "mac_chin_neck",
        (pw - 0.006, pd - 0.006, 0.010),
        (0.0, 0.003, CHIN_Z + 0.002),
        bevel=0.001,
        segments=2,
    )
    # Carve crisp micro front plinth intake vents along upper-right edge below chin shadow line
    plinth_front_y = 0.003 - pd * 0.5
    for i in range(18):
        sl = make_cutter_box(
            f"plinth_vent_{i}",
            (0.0028, 0.012, 0.006),
            (-0.015 + i * 0.0072, plinth_front_y + 0.002, CHIN_Z - 0.011),
        )
        boolean_carve(plinth, sl, solver="FAST")

    # Carve right-side recessed power rocker switch bay in plinth front
    sw_rec = make_cutter_box(
        "plinth_switch_recess",
        (0.044, 0.010, 0.024),
        (0.092, plinth_front_y + 0.002, FOOT_H + PLINTH_H * 0.45),
        bevel=0.002,
        segments=2,
    )
    boolean_carve(plinth, sw_rec, solver="FAST")

    return plinth, neck


def make_paint_grain_material(name, base_col=(0.82, 0.785, 0.70), roughness=0.52):
    """Temporary shader used to bake Cycles AO + EDM micro-grain into clean UV textures."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.02
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Fine injection-molded ABS grain noise
    tex_coord = nodes.new("ShaderNodeTexCoord")
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 340.0
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.65
    links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])

    # Cycles Ambient Occlusion node (crevice shadowing!)
    ao = nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples = 16
    ao.inputs["Distance"].default_value = 0.036

    # Subtle micro-variation from grain + base color
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.25
    ramp.color_ramp.elements[0].color = (base_col[0] * 0.96, base_col[1] * 0.96, base_col[2] * 0.96, 1.0)
    ramp.color_ramp.elements[1].position = 0.78
    ramp.color_ramp.elements[1].color = (min(1.0, base_col[0] * 1.03), min(1.0, base_col[1] * 1.03), min(1.0, base_col[2] * 1.03), 1.0)
    links.new(noise.outputs["Fac"], ramp.inputs["Fac"])

    # Darken cavities strongly with AO (real physical crease darkening in bezel dish, chin, floppy pocket, vents)
    ao_pow = nodes.new("ShaderNodeMath")
    ao_pow.operation = "POWER"
    ao_pow.inputs[1].default_value = 1.75
    links.new(ao.outputs["AO"], ao_pow.inputs[0])

    ao_mix = nodes.new("ShaderNodeMix")
    ao_mix.data_type = "RGBA"
    ao_mix.blend_type = "MULTIPLY"
    ao_mix.inputs["Factor"].default_value = 0.78
    links.new(ramp.outputs["Color"], ao_mix.inputs["A"])

    # Tint AO gray toward warm dark taupe rather than sterile neutral black
    ao_col = nodes.new("ShaderNodeMix")
    ao_col.data_type = "RGBA"
    ao_col.inputs["A"].default_value = (0.34, 0.30, 0.24, 1.0)
    ao_col.inputs["B"].default_value = (1.0, 1.0, 1.0, 1.0)
    links.new(ao_pow.outputs["Value"], ao_col.inputs["Factor"])
    links.new(ao_col.outputs["Result"], ao_mix.inputs["B"])

    links.new(ao_mix.outputs["Result"], bsdf.inputs["Base Color"])

    # Roughness variation from grain
    r_map = nodes.new("ShaderNodeMapRange")
    r_map.inputs["To Min"].default_value = roughness - 0.08
    r_map.inputs["To Max"].default_value = roughness + 0.09
    links.new(noise.outputs["Fac"], r_map.inputs["Value"])
    links.new(r_map.outputs["Result"], bsdf.inputs["Roughness"])

    # Fine EDM surface bump
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.045
    bump.inputs["Distance"].default_value = 0.0008
    links.new(noise.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def make_rainbow_apple_texture():
    """Generate crisp high-res retro 6-color Macintosh Rainbow Apple badge texture on warm brushed metallic plate."""
    size = 256
    img = bpy.data.images.new("mac_apple_badge_tex", width=size, height=size)
    px = [0.0] * (size * size * 4)

    # 6 classic Apple stripes top-to-bottom (y=1 at top in Blender image buffer)
    stripes = [
        (0.39, 0.72, 0.25),  # Green (top/leaf + upper apple)
        (0.96, 0.75, 0.14),  # Yellow
        (0.95, 0.50, 0.14),  # Orange
        (0.86, 0.21, 0.22),  # Red
        (0.60, 0.24, 0.58),  # Purple
        (0.14, 0.54, 0.85),  # Blue (bottom)
    ]

    for iy in range(size):
        v = 1.0 - (iy / (size - 1))  # 0 top .. 1 bottom
        for ix in range(size):
            u = ix / (size - 1)
            idx = (iy * size + ix) * 4

            # Default brushed warm-silver inset plate
            grain = 0.96 + 0.04 * math.sin(ix * 1.9 + iy * 0.7)
            r, g, b = 0.76 * grain, 0.72 * grain, 0.63 * grain

            # Border bevel shadow
            if u < 0.06 or u > 0.94 or v < 0.05 or v > 0.95:
                r, g, b = 0.52, 0.48, 0.41

            # Parametric classic bitten apple silhouette centered around (0.50, 0.54)
            ax = (u - 0.50) / 0.29
            ay = (v - 0.56) / 0.28
            # Asymmetric two-lobe apple profile
            in_body = False
            if -1.05 <= ax <= 1.05 and -1.0 <= ay <= 1.05:
                top_dip = 0.16 * math.exp(-ax * ax * 14.0) - 0.88
                bot_dip = 0.92 - 0.12 * math.exp(-ax * ax * 14.0)
                w_env = 1.0 - 0.18 * max(0.0, ay) ** 2
                if abs(ax) <= w_env and top_dip <= ay <= bot_dip:
                    in_body = True

            # Right-side bite cutout
            bite_d = math.hypot((u - 0.80) / 0.16, (v - 0.52) / 0.16)
            if bite_d < 1.0:
                in_body = False

            # Leaf tilted at top right
            lx = (u - 0.53) * 0.7 - (v - 0.23) * 0.7
            ly = (u - 0.53) * 0.7 + (v - 0.23) * 0.7
            in_leaf = (lx * lx) / (0.055 ** 2) + (ly * ly) / (0.115 ** 2) < 1.0 and v < 0.34

            alpha = 0.0
            if in_leaf:
                r, g, b = stripes[0]
                alpha = 1.0
            elif in_body:
                # 6 stripes across apple height v in [0.32..0.84]
                st = int(((v - 0.32) / 0.52) * 6.0)
                st = max(0, min(5, st))
                r, g, b = stripes[st]
                alpha = 1.0
            else:
                r, g, b = 0.64, 0.58, 0.46

            px[idx] = r
            px[idx + 1] = g
            px[idx + 2] = b
            px[idx + 3] = alpha

    img.pixels[:] = px
    img.pack()
    img_path = os.path.join(BAKE_DIR, "mac_apple_badge.png")
    img.filepath_raw = img_path
    img.file_format = "PNG"
    img.save()
    return img


def bake_shell_textures(shell_objs, size=1024):
    """
    Join/UV-unwrap shell parts onto one clean atlas, bake Cycles Diffuse (with AO + mold grain),
    Roughness, and Normal maps into PNG/JPG, then replace procedural shader nodes with pure glTF-native PBR Image Textures!
    """
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        has_gpu = any(d.type == "METAL" for d in prefs.devices)
        for d in prefs.devices:
            if d.type == "METAL":
                d.use = True
        scene.cycles.device = "GPU" if has_gpu else "CPU"
    except Exception:
        scene.cycles.device = "CPU"

    scene.cycles.samples = 32
    scene.cycles.use_denoising = True

    # Smart UV Project across all shell pieces together so UV islands never overlap
    bpy.ops.object.select_all(action="DESELECT")
    for obj in shell_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = shell_objs[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(52), island_margin=0.018, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")

    albedo_img = bpy.data.images.new("mac_shell_albedo", width=size, height=size)
    rough_img = bpy.data.images.new("mac_shell_rough", width=size, height=size)
    rough_img.colorspace_settings.name = "Non-Color"
    nor_img = bpy.data.images.new("mac_shell_normal", width=size, height=size)
    nor_img.colorspace_settings.name = "Non-Color"

    # Point every shell material's active unlinked Image Texture node to target bake image
    def prep_target_node(img):
        for obj in shell_objs:
            for mat in obj.data.materials:
                if not mat or not mat.use_nodes:
                    continue
                nodes = mat.node_tree.nodes
                for n in list(nodes):
                    if n.name == "_BAKE_TARGET":
                        nodes.remove(n)
                t = nodes.new("ShaderNodeTexImage")
                t.name = "_BAKE_TARGET"
                t.image = img
                nodes.active = t

    # Bake Base Color (Diffuse Color pass: captures Putty ABS + Cycles AO cavity darkening + grain!)
    prep_target_node(albedo_img)
    scene.render.bake.use_pass_direct = False
    scene.render.bake.use_pass_indirect = False
    scene.render.bake.use_pass_color = True
    scene.render.bake.margin = 6
    bpy.ops.object.bake(type="DIFFUSE")

    # Bake Roughness pass
    prep_target_node(rough_img)
    bpy.ops.object.bake(type="ROUGHNESS")

    # Bake Tangent Normal pass (EDM bead-blast micro-texture)
    prep_target_node(nor_img)
    bpy.ops.object.bake(type="NORMAL")

    albedo_path = os.path.join(BAKE_DIR, "mac_shell_albedo.jpg")
    rough_path = os.path.join(BAKE_DIR, "mac_shell_rough.jpg")
    nor_path = os.path.join(BAKE_DIR, "mac_shell_normal.png")

    albedo_img.filepath_raw = albedo_path
    albedo_img.file_format = "JPEG"
    albedo_img.save()

    rough_img.filepath_raw = rough_path
    rough_img.file_format = "JPEG"
    rough_img.save()

    nor_img.filepath_raw = nor_path
    nor_img.file_format = "PNG"
    nor_img.save()

    # Reload cleanly and assign a single pure glTF-native PBR ImageTexture material across all baked shell parts
    a_loaded = bpy.data.images.load(albedo_path, check_existing=True)
    r_loaded = bpy.data.images.load(rough_path, check_existing=True)
    r_loaded.colorspace_settings.name = "Non-Color"
    n_loaded = bpy.data.images.load(nor_path, check_existing=True)
    n_loaded.colorspace_settings.name = "Non-Color"
    for im in (a_loaded, r_loaded, n_loaded):
        im.pack()

    final_mat = bpy.data.materials.new("mac_baked_abs_shell")
    final_mat.use_nodes = True
    nt = final_mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Metallic"].default_value = 0.02

    tex_a = nodes.new("ShaderNodeTexImage")
    tex_a.image = a_loaded
    links.new(tex_a.outputs["Color"], bsdf.inputs["Base Color"])

    tex_r = nodes.new("ShaderNodeTexImage")
    tex_r.image = r_loaded
    links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    tex_n = nodes.new("ShaderNodeTexImage")
    tex_n.image = n_loaded
    nmap = nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.55
    links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    for obj in shell_objs:
        obj.data.materials.clear()
        obj.data.materials.append(final_mat)


def make_simple_mat(name, col, roughness=0.5, metallic=0.0, coat=0.0, emission=None, emission_strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*col, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return m


def build_mac_128k():
    reset_scene()

    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(0, 0, 0))
    root = bpy.context.active_object
    root.name = "mac_128k_root"

    # Build main sculpted shell components
    front = build_front_bezel_shell()
    rear = build_rear_bucket_shell()
    plinth, chin_neck = build_recessed_plinth()

    # Warm Pantone 453 Macintosh Putty ABS shader for Cycles AO + grain baking (rich authentic retro taupe-beige!)
    front_mat = make_paint_grain_material("mac_front_bake", (0.64, 0.58, 0.46), roughness=0.52)
    rear_mat = make_paint_grain_material("mac_rear_bake", (0.61, 0.55, 0.435), roughness=0.56)
    plinth_mat = make_paint_grain_material("mac_plinth_bake", (0.58, 0.52, 0.405), roughness=0.58)

    front.data.materials.append(front_mat)
    rear.data.materials.append(rear_mat)
    plinth.data.materials.append(plinth_mat)
    chin_neck.data.materials.append(plinth_mat)

    shell_parts = [front, rear, plinth, chin_neck]
    for obj in shell_parts:
        apply_crisp_auto_smooth(obj, angle_deg=32.0)

    # Bake physical Cycles Ambient Occlusion + mold grain directly into packed glTF PBR textures!
    bake_shell_textures(shell_parts, size=1024)

    # Join baked front + rear + plinth + chin_neck into a clean single chassis mesh named 'mac_classic_body'
    bpy.ops.object.select_all(action="DESELECT")
    for obj in shell_parts:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = front
    bpy.ops.object.join()
    chassis = bpy.context.active_object
    chassis.name = "mac_classic_body"
    chassis.parent = root

    # Add interior CRT dark gasket collar + inner shadow box + floppy dark interior
    dark_rubber = make_simple_mat("mac_dark_cavity", (0.035, 0.032, 0.030), roughness=0.72)
    metal_port = make_simple_mat("mac_metal_port", (0.64, 0.62, 0.58), roughness=0.38, metallic=0.65)
    crt_glass_mat = make_simple_mat("mac_crt_glass", (0.03, 0.05, 0.045), roughness=0.14, coat=0.75)

    # Rubber feet under recessed plinth
    pd_plinth = D - 0.014
    pw_plinth = W - 0.014
    for fx in (-1, 1):
        for fy in (-1, 1):
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=16,
                radius=0.013,
                depth=FOOT_H,
                location=(fx * (pw_plinth * 0.5 - 0.028), 0.003 + fy * (pd_plinth * 0.5 - 0.032), FOOT_H * 0.5),
            )
            ft = bpy.context.active_object
            ft.name = f"mac_foot_{fx}_{fy}"
            set_smooth(ft)
            ft.data.materials.append(dark_rubber)
            ft.parent = root

    # Sculpted dark CRT bezel inner gasket & shadow mask framing the active display (strictly behind r_inner!)
    throat = make_cutter_box(
        "mac_crt_throat",
        (0.264, 0.014, 0.200),
        (SCREEN_CX, FRONT_Y + 0.025, SCREEN_CZ),
        bevel=0.004,
        segments=2,
    )
    throat.data.materials.append(dark_rubber)
    throat.parent = root

    # Deeply recessed, gently domed 4:3 CRT display glass ('crt_screen') with rounded corners & exact [0,1]x[0,1] UVs
    # Framed neatly inside the black CRT gasket border (0.232 x 0.174m = exact 4:3 inside 0.242 x 0.184m aperture)
    glass_w = 0.256
    glass_h = 0.192
    corner_r = 0.010
    bm = bmesh.new()
    nx, nz = 28, 22
    grid_v = []
    for iz in range(nz + 1):
        row = []
        v_coord = iz / nz  # 0 bottom .. 1 top
        raw_z = (v_coord - 0.5) * glass_h
        for ix in range(nx + 1):
            u_coord = ix / nx  # 0 left (-X) .. 1 right (+X)
            raw_x = (u_coord - 0.5) * glass_w
            # Squircle/rounded-rect clamping for crisp rounded CRT glass corners
            hx = glass_w * 0.5 - corner_r
            hz = glass_h * 0.5 - corner_r
            dx = max(0.0, abs(raw_x) - hx)
            dz = max(0.0, abs(raw_z) - hz)
            if dx > 0.0 and dz > 0.0:
                d = math.hypot(dx, dz)
                if d > corner_r:
                    scale_c = corner_r / d
                    px = math.copysign(hx + dx * scale_c, raw_x)
                    pz = math.copysign(hz + dz * scale_c, raw_z)
                else:
                    px, pz = raw_x, raw_z
            else:
                px, pz = raw_x, raw_z

            xn = (px / (glass_w * 0.5))
            yn = (pz / (glass_h * 0.5))
            dome = max(0.0, (1.0 - xn * xn) * (1.0 - yn * yn)) * 0.0042
            py = FRONT_Y + 0.0140 - dome
            row.append(bm.verts.new((SCREEN_CX + px, py, SCREEN_CZ + pz)))
        grid_v.append(row)

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for iz in range(nz):
        for ix in range(nx):
            v00 = grid_v[iz][ix]
            v10 = grid_v[iz][ix + 1]
            v11 = grid_v[iz + 1][ix + 1]
            v01 = grid_v[iz + 1][ix]
            # Face normal pointing -Y (into camera)
            f = bm.faces.new((v00, v01, v11, v10))
            for loop in f.loops:
                co = loop.vert.co
                u_val = (co.x - SCREEN_CX) / glass_w + 0.5
                v_val = (co.z - SCREEN_CZ) / glass_h + 0.5
                loop[uv_layer].uv = (u_val, v_val)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    scr_mesh = bpy.data.meshes.new("crt_screen")
    bm.to_mesh(scr_mesh)
    bm.free()

    scr = bpy.data.objects.new("crt_screen", scr_mesh)
    bpy.context.collection.objects.link(scr)
    set_smooth(scr)
    scr.data.materials.append(crt_glass_mat)
    scr.parent = root

    # Dark floppy bay backing & slot anchor 'pc_slot_frame'
    slot_back = make_cutter_box(
        "mac_floppy_backing",
        (0.122, 0.012, 0.022),
        (0.064, FRONT_Y + 0.018, 0.130),
    )
    slot_back.data.materials.append(dark_rubber)
    slot_back.parent = root

    slot_anchor = make_cutter_box(
        "pc_slot_frame",
        (0.104, 0.002, 0.014),
        (0.054, FRONT_Y + 0.002, 0.130),
    )
    invis_mat = bpy.data.materials.new("slot_anchor_invis")
    invis_mat.use_nodes = True
    bsdf_inv = invis_mat.node_tree.nodes.get("Principled BSDF")
    bsdf_inv.inputs["Alpha"].default_value = 0.0
    if hasattr(invis_mat, "blend_method"):
        invis_mat.blend_method = "BLEND"
    slot_anchor.data.materials.append(invis_mat)
    slot_anchor.parent = root

    # Flush 6-color Rainbow Apple decal on lower-left front bezel (no rectangular border)
    badge_img = make_rainbow_apple_texture()
    badge_mat = bpy.data.materials.new("mac_badge_mat")
    badge_mat.use_nodes = True
    if hasattr(badge_mat, "blend_method"):
        badge_mat.blend_method = "CLIP"
    nt_b = badge_mat.node_tree
    bsdf_b = nt_b.nodes.get("Principled BSDF")
    bsdf_b.inputs["Roughness"].default_value = 0.36
    bsdf_b.inputs["Metallic"].default_value = 0.15
    b_tex = nt_b.nodes.new("ShaderNodeTexImage")
    b_tex.image = badge_img
    nt_b.links.new(b_tex.outputs["Color"], bsdf_b.inputs["Base Color"])
    nt_b.links.new(b_tex.outputs["Alpha"], bsdf_b.inputs["Alpha"])

    bpy.ops.mesh.primitive_plane_add(
        size=1.0,
        location=(-0.122, FRONT_Y - 0.0006, 0.094),
        rotation=(math.radians(90), 0, 0),
    )
    badge = bpy.context.active_object
    badge.name = "mac_apple_badge"
    badge.scale = (0.033, 0.037, 1.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    badge.data.materials.append(badge_mat)
    badge.parent = root

    # Plinth Power/Contrast Rocker Switch ('crt_power_btn') & Power LED ('crt_power_led')
    plinth_front_y = 0.003 - pd_plinth * 0.5
    pwr_btn = make_cutter_box(
        "crt_power_btn",
        (0.015, 0.006, 0.020),
        (0.104, plinth_front_y - 0.001, FOOT_H + PLINTH_H * 0.45),
        bevel=0.0015,
        segments=2,
    )
    pwr_btn.data.materials.append(dark_rubber)
    pwr_btn.parent = root

    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=14,
        ring_count=10,
        radius=0.0030,
        location=(0.124, plinth_front_y - 0.0005, FOOT_H + PLINTH_H * 0.45 + 0.006),
    )
    led = bpy.context.active_object
    led.name = "crt_power_led"
    set_smooth(led)
    led.data.materials.append(
        make_simple_mat("mac_led_green", (0.18, 0.92, 0.36), roughness=0.25, emission=(0.2, 1.0, 0.45), emission_strength=6.0)
    )
    led.parent = root

    # Rear recessed cooling grille slats, two Phillips screws & rear I/O ports
    for i in range(12):
        rsl = make_cutter_box(
            f"rear_grille_slat_{i}",
            (0.0028, 0.004, 0.032),
            (-0.033 + i * 0.0060, BACK_Y - 0.008, H - 0.048),
        )
        rsl.data.materials.append(dark_rubber)
        rsl.parent = root

    for sx in (-0.068, 0.068):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=14,
            radius=0.0042,
            depth=0.004,
            location=(sx, BACK_Y - 0.002, H - 0.048),
            rotation=(math.radians(90), 0, 0),
        )
        sc = bpy.context.active_object
        sc.data.materials.append(metal_port)
        sc.parent = root

    # Rear DB-9 / DB-19 / serial ports & IEC power inlet
    for px, pw in ((-0.090, 0.018), (-0.032, 0.028), (0.030, 0.028), (0.082, 0.014)):
        pt = make_cutter_box(f"rear_port_{px:.2f}", (pw, 0.008, 0.014), (px, BACK_Y + 0.001, CHIN_Z + 0.018), bevel=0.0015)
        pt.data.materials.append(metal_port)
        pt.parent = root

    iec = make_cutter_box("rear_iec_power", (0.034, 0.008, 0.026), (0.118, BACK_Y + 0.001, CHIN_Z + 0.086), bevel=0.002)
    iec.data.materials.append(dark_rubber)
    iec.parent = root

    # Export deterministic binary glTF
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
    )
    print(f"[build_mac_128k] Exported sculpted & baked Macintosh 128K -> {OUT_GLB}")

    # Render clean studio verification image for side-by-side comparison
    if "--render" in os.sys.argv:
        render_verification_shot(root, crt_glass_mat)


def render_verification_shot(root, crt_glass_mat):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True

    # Draw a subtle Macintosh OS desktop on the screen JUST for the verification render
    crt_glass_mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.06, 0.25, 0.27, 1.0)
    crt_glass_mat.node_tree.nodes["Principled BSDF"].inputs["Emission Color"].default_value = (0.10, 0.44, 0.46, 1.0)
    crt_glass_mat.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 0.85

    # Studio desk sweep plane beneath feet
    bpy.ops.mesh.primitive_plane_add(size=2.4, location=(0, 0, 0))
    floor = bpy.context.active_object
    floor.data.materials.append(make_simple_mat("studio_desk_walnut", (0.32, 0.17, 0.08), roughness=0.45))

    # 3/4 Hero perspective camera framing the entire Macintosh 128K from feet to top vents
    cam_pos = mathutils.Vector((-0.10, -1.10, 0.30))
    target = mathutils.Vector((0.0, -0.02, 0.215))
    bpy.ops.object.camera_add(location=cam_pos)
    cam = bpy.context.active_object
    cam.rotation_euler = (target - cam_pos).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 45
    scene.camera = cam

    # Warm key from top-left + cool fill from right
    bpy.ops.object.light_add(type="AREA", location=(-0.65, -0.65, 0.95))
    key = bpy.context.active_object
    key.rotation_euler = (target - key.location).to_track_quat("-Z", "Y").to_euler()
    key.data.size = 0.75
    key.data.energy = 38.0
    key.data.color = (1.0, 0.88, 0.72)

    bpy.ops.object.light_add(type="AREA", location=(0.85, -0.45, 0.55))
    fill = bpy.context.active_object
    fill.rotation_euler = (target - fill.location).to_track_quat("-Z", "Y").to_euler()
    fill.data.size = 0.9
    fill.data.energy = 14.0
    fill.data.color = (0.78, 0.86, 1.0)

    world = bpy.data.worlds.new("MacStudioVerify")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.18, 0.15, 0.13, 1.0)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.5

    scene.render.resolution_x = 1200
    scene.render.resolution_y = 900
    scene.render.filepath = "/tmp/mac_128k_verify.png"
    bpy.ops.render.render(write_still=True)
    print("[build_mac_128k] Rendered verification image -> /tmp/mac_128k_verify.png")


if __name__ == "__main__":
    build_mac_128k()
