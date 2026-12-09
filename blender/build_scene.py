import bpy
import bmesh
import math
import mathutils
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from materials import build_material_library
from sculpted_furniture import (
    assign_mat,
    set_smooth,
    add_bevel,
    add_subsurf,
    apply_box_uv,
    make_curve_tube,
    make_pillow_mesh,
    build_olive_corduroy_armchair,
    build_ergonomic_office_chair,
    build_curved_90s_crt_and_pc,
    build_glazed_mug,
    build_foreground_open_door,
    build_hifi_cd_record_player,
    build_artisan_flower_pot,
)

OUT_GLB = os.path.join(PROJECT_DIR, "public", "models", "desk_scene.glb")
OUT_BLEND = os.path.join(SCRIPT_DIR, "desk_scene.blend")
PH_MODELS_DIR = os.path.join(SCRIPT_DIR, "assets", "polyhaven", "models")
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_box(name, size, loc, rot=(0, 0, 0), mat=None, bevel=0.003, segments=2, uv_scale=1.2, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    apply_box_uv(obj, tex_scale=uv_scale)
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=segments)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def make_cyl(name, radius, depth, loc, rot=(0, 0, 0), mat=None, verts=32, bevel=0.001, parent=None):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    set_smooth(obj)
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=2)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def import_polyhaven_asset(asset_id: str, target_loc, target_height=None, target_width=None, rot_euler=(0, 0, 0), name_prefix=None):
    """Import a real Poly Haven CC0 1k glTF model, pack textures, normalize bottom-center pivot & physical scale."""
    gltf_path = os.path.join(PH_MODELS_DIR, asset_id, f"{asset_id}_1k.gltf")
    if not os.path.exists(gltf_path):
        print(f"[WARN] Poly Haven asset not found: {gltf_path}")
        return []

    before = set(bpy.data.objects)
    try:
        bpy.ops.import_scene.gltf(filepath=gltf_path)
    except Exception as exc:
        print(f"[WARN] Failed importing {asset_id}: {exc}")
        return []

    added = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in added if o.type == "MESH"]
    if not meshes:
        return []

    # Pack all imported textures so final GLB is self-contained
    for img in bpy.data.images:
        if not img.packed_file and img.filepath:
            try:
                img.pack()
            except Exception:
                pass

    # Unparent meshes while preserving world matrices, remove temporary empties
    for m in meshes:
        mw = m.matrix_world.copy()
        m.parent = None
        m.matrix_world = mw

    for o in added:
        if o.type != "MESH" and o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)

    # Compute world bounding box across all meshes
    min_v = mathutils.Vector((1e9, 1e9, 1e9))
    max_v = mathutils.Vector((-1e9, -1e9, -1e9))
    for m in meshes:
        for corner in m.bound_box:
            wc = m.matrix_world @ mathutils.Vector(corner)
            min_v.x = min(min_v.x, wc.x)
            min_v.y = min(min_v.y, wc.y)
            min_v.z = min(min_v.z, wc.z)
            max_v.x = max(max_v.x, wc.x)
            max_v.y = max(max_v.y, wc.y)
            max_v.z = max(max_v.z, wc.z)

    size_v = max_v - min_v
    center_xy = mathutils.Vector(((min_v.x + max_v.x) * 0.5, (min_v.y + max_v.y) * 0.5, min_v.z))

    scale_f = 1.0
    if target_height is not None and size_v.z > 1e-5:
        scale_f = target_height / size_v.z
    elif target_width is not None and max(size_v.x, size_v.y) > 1e-5:
        scale_f = target_width / max(size_v.x, size_v.y)

    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(0, 0, 0))
    pivot = bpy.context.active_object
    pivot.name = name_prefix or f"ph_{asset_id}"

    for idx, m in enumerate(meshes):
        m.location = m.location - center_xy
        m.parent = pivot
        if name_prefix:
            m.name = name_prefix if idx == 0 else f"{name_prefix}_{idx}"

    pivot.scale = (scale_f, scale_f, scale_f)
    pivot.rotation_euler = rot_euler
    pivot.location = target_loc
    return meshes


def import_polyhaven_subset(asset_id: str, picks, prefix="ph_subset"):
    """Import a multi-variant Poly Haven glTF and place only selected variant meshes.
    picks: list of (name_substring, target_loc, max_height, max_width, rot_z)."""
    gltf_path = os.path.join(PH_MODELS_DIR, asset_id, f"{asset_id}_1k.gltf")
    if not os.path.exists(gltf_path):
        print(f"[WARN] Poly Haven asset not found: {gltf_path}")
        return []
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=gltf_path)
    added = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in added if o.type == "MESH"]
    for img in bpy.data.images:
        if not img.packed_file and img.filepath:
            try:
                img.pack()
            except Exception:
                pass
    for m in meshes:
        mw = m.matrix_world.copy()
        m.parent = None
        m.matrix_world = mw
    for o in added:
        if o.type != "MESH" and o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)

    used = set()
    placed = []
    for pi, (key, loc, max_h, max_w, rot_z) in enumerate(picks):
        src = next((m for m in meshes if key in m.name), None)
        if src is None:
            continue
        used.add(src.name)
        obj = src.copy()
        obj.data = src.data
        bpy.context.collection.objects.link(obj)
        obj.name = f"{prefix}_{pi}"
        obj.location = (0, 0, 0)
        obj.rotation_euler = src.rotation_euler
        bpy.context.view_layer.update()
        mn = mathutils.Vector((1e9, 1e9, 1e9))
        mx = mathutils.Vector((-1e9, -1e9, -1e9))
        for c in obj.bound_box:
            wc = obj.matrix_world @ mathutils.Vector(c)
            mn = mathutils.Vector((min(mn.x, wc.x), min(mn.y, wc.y), min(mn.z, wc.z)))
            mx = mathutils.Vector((max(mx.x, wc.x), max(mx.y, wc.y), max(mx.z, wc.z)))
        size = mx - mn
        s = min(max_h / max(size.z, 1e-5), max_w / max(size.x, size.y, 1e-5))
        bpy.ops.object.empty_add(type="PLAIN_AXES", location=(0, 0, 0))
        pivot = bpy.context.active_object
        pivot.name = f"{prefix}_{pi}_pivot"
        obj.location = (-(mn.x + mx.x) * 0.5, -(mn.y + mx.y) * 0.5, -mn.z)
        obj.parent = pivot
        pivot.scale = (s, s, s)
        pivot.rotation_euler = (0, 0, rot_z)
        pivot.location = loc
        placed.append(obj)
    for m in meshes:
        if m.name in bpy.data.objects:
            bpy.data.objects.remove(m, do_unlink=True)
    return placed


def clone_hierarchy(meshes, target_loc, rot_euler=(0, 0, 0), scale_mult=1.0, prefix="clone"):
    if not meshes:
        return []
    parent_orig = meshes[0].parent
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=target_loc, rotation=rot_euler)
    new_root = bpy.context.active_object
    new_root.name = prefix
    if parent_orig:
        new_root.scale = (
            parent_orig.scale.x * scale_mult,
            parent_orig.scale.y * scale_mult,
            parent_orig.scale.z * scale_mult,
        )
    out = []
    for i, m in enumerate(meshes):
        cp = m.copy()
        cp.data = m.data  # Share mesh & materials cleanly (lightweight GLB!)
        cp.name = f"{prefix}_{i}"
        bpy.context.collection.objects.link(cp)
        cp.parent = new_root
        out.append(cp)
    return out


def build_room_architecture(mats):
    """Architectural room shell matching the reference 2-point perspective photograph."""
    wall_y = 1.36
    wall_t = 0.18

    # 1. Staggered Chestnut-Oak Hardwood Plank Floor (4.6m x 5.4m so doorway camera & zoom-out stay 100% indoors)
    floor = make_box("room_floor", (4.60, 5.40, 0.04), (0.0, -1.15, -0.02), mat=mats["floor_wood"], bevel=0.0, uv_scale=0.42)
    # Physically-scaled UVs for the light oak texture: one tile = 6 planks ≈ 1.08m wide x 2.42m long (planks run toward the window)
    uv_f = floor.data.uv_layers.active.data
    for poly in floor.data.polygons:
        for l_i in poly.loop_indices:
            v = floor.data.vertices[floor.data.loops[l_i].vertex_index].co
            uv_f[l_i].uv = (v.x / 1.08, v.y / 2.42)

    # 2. Wide Deep-Set Double Casement Window on Back Wall: x in [-0.30, +1.38], z in [0.86, 2.16]
    win_x0, win_x1 = -0.30, 1.38
    win_z0, win_z1 = 0.86, 2.16
    win_cx = (win_x0 + win_x1) * 0.5
    win_cz = (win_z0 + win_z1) * 0.5
    win_w = win_x1 - win_x0
    win_h = win_z1 - win_z0

    # Back wall segments around recessed window reveal
    make_box("wall_left", (1.90, wall_t, 2.68), (win_x0 - 0.95, wall_y, 1.34), mat=mats["wall_plaster"], bevel=0.002, uv_scale=0.8)
    make_box("wall_right_strip", (0.92, wall_t, 2.68), (win_x1 + 0.46, wall_y, 1.34), mat=mats["wall_plaster"], bevel=0.002, uv_scale=0.8)
    make_box("wall_below_win", (win_w + 0.04, wall_t, win_z0), (win_cx, wall_y, win_z0 * 0.5), mat=mats["wall_plaster"], bevel=0.002, uv_scale=0.8)
    make_box("wall_above_win", (win_w + 0.04, wall_t, 0.54), (win_cx, wall_y, win_z1 + 0.27), mat=mats["wall_plaster"], bevel=0.002, uv_scale=0.8)

    # Left wall, Right wall (x = +2.16), Rear-of-camera wall & Ceiling
    make_box("wall_side_left", (0.16, 5.40, 2.68), (-2.12, -1.15, 1.34), mat=mats["wall_plaster"], bevel=0.0, uv_scale=0.8)
    make_box("wall_side_right", (0.16, 5.40, 2.68), (2.16, -1.15, 1.34), mat=mats["wall_plaster"], bevel=0.0, uv_scale=0.8)
    make_box("wall_behind_camera", (4.50, 0.16, 2.68), (0.02, -3.75, 1.34), mat=mats["wall_plaster"], bevel=0.0, uv_scale=0.8)
    make_box("room_ceiling", (4.50, 5.40, 0.12), (0.02, -1.15, 2.70), mat=mats["ceiling_white"], bevel=0.0)

    # Molded Baseboards
    make_box("baseboard_back", (4.30, 0.024, 0.095), (0.02, wall_y - 0.098, 0.0475), mat=mats["baseboard_cream"], bevel=0.003)
    make_box("baseboard_left", (0.024, 5.10, 0.095), (-2.03, -1.15, 0.0475), mat=mats["baseboard_cream"], bevel=0.003)
    make_box("baseboard_right", (0.024, 5.10, 0.095), (2.07, -1.15, 0.0475), mat=mats["baseboard_cream"], bevel=0.003)

    # 3. Rich Walnut Double Casement Window + Projecting Windowsill + Sash Frames
    make_box("window_sill", (win_w + 0.14, 0.24, 0.036), (win_cx, wall_y - 0.03, win_z0 - 0.012), mat=mats["window_wood"], bevel=0.006, segments=3, uv_scale=1.1)
    ft = 0.058
    fd = 0.15
    make_box("win_outer_l", (ft, fd, win_h), (win_x0 + ft * 0.5, wall_y + 0.02, win_cz), mat=mats["window_wood"], bevel=0.004)
    make_box("win_outer_r", (ft, fd, win_h), (win_x1 - ft * 0.5, wall_y + 0.02, win_cz), mat=mats["window_wood"], bevel=0.004)
    make_box("win_outer_t", (win_w, fd, ft), (win_cx, wall_y + 0.02, win_z1 - ft * 0.5), mat=mats["window_wood"], bevel=0.004)
    make_box("win_outer_b", (win_w, fd, ft * 0.8), (win_cx, wall_y + 0.02, win_z0 + ft * 0.4), mat=mats["window_wood"], bevel=0.004)

    # Center double-casement meeting stiles + inner sash frames + casement handle
    make_box("win_mullion_l", (0.042, 0.09, win_h - ft * 1.4), (win_cx - 0.023, wall_y + 0.02, win_cz), mat=mats["window_wood"], bevel=0.003)
    make_box("win_mullion_r", (0.042, 0.09, win_h - ft * 1.4), (win_cx + 0.023, wall_y + 0.02, win_cz), mat=mats["window_wood"], bevel=0.003)
    make_box("win_latch_base", (0.012, 0.016, 0.055), (win_cx - 0.018, wall_y - 0.030, 1.42), mat=mats["lamp_metal"], bevel=0.002)
    make_cyl("win_latch_lever", 0.0045, 0.068, (win_cx - 0.018, wall_y - 0.045, 1.39), mat=mats["lamp_metal"], verts=16)

    make_box(
        "window_interactive",
        size=(win_w - ft * 1.6, 0.008, win_h - ft * 1.6),
        loc=(win_cx, wall_y + 0.03, win_cz),
        mat=mats["window_glass"],
        bevel=0.0,
    )

    # Real Poly Haven Potted Plant on Windowsill
    import_polyhaven_asset("potted_plant_02", target_loc=(0.82, wall_y - 0.06, win_z0 + 0.006), target_height=0.34, rot_euler=(0, 0, 0.5), name_prefix="win_plant")

    # 4. Foreground Open Wooden Bedroom Door with Brass Knob framing far left
    build_foreground_open_door(mats)
    return floor


def build_walnut_desk_station(mats):
    """Warm walnut desk, drawer pedestal, open notebook & pencil, ceramic mug, sculpted 90s CRT & PC, and ergonomic office chair."""
    z0 = 0.76
    dt = 0.044

    # 1. Long Solid Walnut Desk (x: -1.26 .. +0.66, y: 0.54 .. 1.30)
    make_box("desk_top", (1.92, 0.76, dt), (-0.30, 0.92, z0 - dt * 0.5), mat=mats["desk_wood"], bevel=0.006, segments=3, uv_scale=0.85)
    # Left slab leg + iron corner bracket bolts
    make_box("desk_leg_slab_l", (0.052, 0.72, z0 - dt), (-1.21, 0.92, (z0 - dt) * 0.5), mat=mats["desk_wood"], bevel=0.004, uv_scale=0.85)
    make_box("desk_Under_apron", (1.42, 0.028, 0.075), (-0.46, 1.22, z0 - dt - 0.038), mat=mats["desk_wood"], bevel=0.002)

    # Right 2-drawer walnut pedestal + overhanging desk wing
    make_box("desk_drawer_pedestal", (0.40, 0.64, 0.64), (0.34, 0.92, 0.32), mat=mats["desk_wood"], bevel=0.005, uv_scale=0.9)
    # Recessed drawer fronts + black recessed pulls
    for dz in (0.48, 0.19):
        make_box(f"drawer_face_{dz:.2f}", (0.35, 0.018, 0.25), (0.34, 0.596, dz), mat=mats["desk_wood"], bevel=0.004, uv_scale=0.95)
        make_box(f"drawer_pull_{dz:.2f}", (0.075, 0.014, 0.012), (0.34, 0.584, dz + 0.05), mat=mats["lamp_metal"], bevel=0.002)

    # 2. Sculpted 90s CRT Monitor, Desktop PC, Tapes, Mechanical Keyboard, Mouse, Business Phone & Hanging Headphones
    build_curved_90s_crt_and_pc(mats, z0=z0)

    # 3. Sculpted Open Cream Notebook + Yellow Wooden Pencil on Left Desk under Warm Industrial Lamp (interactive 'resume_folder')
    nb_x, nb_y = -0.84, 0.75
    nb_rot = math.radians(8)
    make_box("notebook_cover_base", (0.31, 0.21, 0.008), (nb_x, nb_y, z0 + 0.004), rot=(0, 0, nb_rot), mat=mats["notebook_cover"], bevel=0.002)
    # Left & Right gently arched open paper pages!
    for side_s, name_pg in ((-1, "notebook_page_l"), (1, "resume_folder")):
        ox = nb_x + math.cos(nb_rot) * (side_s * 0.074)
        oy = nb_y + math.sin(nb_rot) * (side_s * 0.074)
        make_pillow_mesh(
            name_pg, 0.145, 0.198, 0.012, (ox, oy, z0 + 0.011),
            rot=(0, side_s * math.radians(3), nb_rot), crown=0.14, mat=mats["paper_cream"]
        )
    # Wooden pencil resting across right page
    make_cyl(
        "desk_pencil", 0.0042, 0.155, (nb_x + 0.03, nb_y + 0.02, z0 + 0.020),
        rot=(math.radians(90), 0, math.radians(74)), mat=mats["pencil_yellow"], verts=6, bevel=0.0005
    )

    # 4. Glazed Stoneware Coffee Mug on Wooden Coaster (between mouse & right-side telephone)
    make_cyl("desk_coaster", 0.048, 0.007, (0.16, 0.71, z0 + 0.0035), mat=mats["window_wood"], verts=28, bevel=0.002)
    build_glazed_mug("desk_coffee_mug", (0.16, 0.71, z0 + 0.007), mats, rot_z=math.radians(-35))

    # 5. Sculpted Ergonomic Navy-Charcoal Swivel Office Chair
    build_ergonomic_office_chair(mats, loc=(-0.03, 0.16, 0.0), rot_z_deg=32.0)


def build_left_workbench_and_pegboard(mats):
    """Left 3-tier wood & black-iron shelf, Poly Haven articulated industrial lamp, potted plant, open Mini-4WD organizer + racer, wooden chest, perforated pegboard & corkboard."""
    sx, sy = -1.56, 0.90

    # 1. Three-tier Industrial Black-Iron & Walnut Shelf Unit (flush beside left desk leg)
    for dx in (-0.27, 0.27):
        for dy in (-0.23, 0.23):
            make_box(f"rack_post_{dx:.2f}_{dy:.2f}", (0.024, 0.024, 0.85), (sx + dx, sy + dy, 0.425), mat=mats["lamp_metal"], bevel=0.002)
            # Rivet bolts along front posts
            if dy < 0:
                for bz in (0.14, 0.48, 0.82):
                    make_cyl(f"rivet_{dx:.2f}_{bz:.2f}", 0.004, 0.006, (sx + dx, sy + dy - 0.013, bz), rot=(math.radians(90), 0, 0), mat=mats["chrome_metal"], verts=12)

    for idx, sz in enumerate((0.10, 0.47, 0.835)):
        make_box(f"rack_shelf_{idx}", (0.56, 0.48, 0.028), (sx, sy, sz), mat=mats["desk_wood"], bevel=0.004, uv_scale=0.95)

    # Top Shelf (z = 0.849): Vintage Hi-Fi CD Record Player (replaces the potted plant, per user's mark ①)
    build_hifi_cd_record_player(mats, loc=(sx + 0.02, sy - 0.02, 0.849), rot_z_deg=-18.0)

    # Desk (between lamp & monitor, per user's mark ②): Glazed fluted ceramic pot with blooming flowers
    fp_x, fp_y, fp_z = -0.80, 1.10, 0.760
    build_artisan_flower_pot(mats, loc=(fp_x, fp_y, fp_z))
    soil_z = fp_z + 0.118
    import_polyhaven_subset("flower_gazania", [
        ("_a_", (fp_x - 0.020, fp_y + 0.014, soil_z), 0.30, 0.24, 0.3),
        ("_c_", (fp_x + 0.026, fp_y - 0.006, soil_z), 0.27, 0.22, 2.4),
        ("_e_", (fp_x - 0.004, fp_y - 0.028, soil_z), 0.25, 0.21, 4.1),
        ("_g_", (fp_x + 0.006, fp_y + 0.030, soil_z), 0.28, 0.22, 5.6),
    ], prefix="desk_flower_gazania")
    import_polyhaven_subset("flower_ursinia", [
        ("_b_", (fp_x + 0.014, fp_y + 0.022, soil_z), 0.34, 0.20, 1.2),
        ("_d_", (fp_x - 0.030, fp_y - 0.010, soil_z), 0.31, 0.19, 5.0),
        ("_c_", (fp_x + 0.030, fp_y - 0.024, soil_z), 0.29, 0.18, 3.3),
    ], prefix="desk_flower_ursinia")

    # Desk Left Surface (z = 0.760): Real Poly Haven Articulated Architect Lamp oriented per user's blue sketch!
    lx_base, ly_base, lz_surf = -1.04, 0.98, 0.760
    lamp_meshes = import_polyhaven_asset(
        "desk_lamp_arm_01",
        target_loc=(lx_base - 0.025, ly_base + 0.015, lz_surf + 0.002),
        target_height=0.54,
        rot_euler=(0, 0, math.radians(-132)),
        name_prefix="lamp_head",
    )
    if lamp_meshes:
        # Separate 'desk_lamp_arm_01_light' (material slot 1) into a dedicated 'lamp_bulb' mesh so the metal shade is opaque & bulb glows independently!
        main_lm = lamp_meshes[0]
        bulb_mat_indices = set()
        for slot_idx, m_mat in enumerate(main_lm.data.materials):
            if not m_mat:
                continue
            mname = m_mat.name.lower()
            if "light" in mname or "bulb" in mname or "emit" in mname:
                main_lm.data.materials[slot_idx] = mats["lamp_bulb"]
                bulb_mat_indices.add(slot_idx)
            elif "chrome" in mname or "spring" in mname or "silver" in mname:
                main_lm.data.materials[slot_idx] = mats["chrome_metal"]
            else:
                main_lm.data.materials[slot_idx] = mats["lamp_metal"]

        if bulb_mat_indices:
            # Duplicate mesh object and split faces cleanly by material index via bmesh (100% deterministic in background mode)
            bulb_obj = main_lm.copy()
            bulb_obj.data = main_lm.data.copy()
            bulb_obj.name = "lamp_bulb"
            bpy.context.collection.objects.link(bulb_obj)
            bulb_obj.parent = main_lm.parent

            # Keep ONLY non-bulb faces in lamp_head
            bm_body = bmesh.new()
            bm_body.from_mesh(main_lm.data)
            to_del_body = [f for f in bm_body.faces if f.material_index in bulb_mat_indices]
            bmesh.ops.delete(bm_body, geom=to_del_body, context="FACES")
            bm_body.to_mesh(main_lm.data)
            bm_body.free()

            # Keep ONLY bulb faces in lamp_bulb and assign single material lamp_bulb
            bm_bulb = bmesh.new()
            bm_bulb.from_mesh(bulb_obj.data)
            to_del_bulb = [f for f in bm_bulb.faces if f.material_index not in bulb_mat_indices]
            bmesh.ops.delete(bm_bulb, geom=to_del_bulb, context="FACES")
            for f in bm_bulb.faces:
                f.material_index = 0
            bm_bulb.to_mesh(bulb_obj.data)
            bm_bulb.free()
            bulb_obj.data.materials.clear()
            bulb_obj.data.materials.append(mats["lamp_bulb"])

        # Heavy round desk-top base plate & brass toggle switch sitting flush on walnut desktop (z = 0.760)
        make_cyl("lamp_base", 0.088, 0.022, (lx_base, ly_base, lz_surf + 0.011), mat=mats["lamp_metal"], verts=36, bevel=0.004)
        make_cyl("lamp_switch", 0.006, 0.020, (lx_base + 0.032, ly_base - 0.042, lz_surf + 0.027), mat=mats["brass_metal"], verts=16)

    # Middle Shelf (z = 0.484): Open Multi-Compartment Parts Organizer + Detailed Mini-4WD Racer
    ox, oy, oz = sx - 0.10, sy - 0.04, 0.484
    # Tray outer walls & internal dividers (not a solid grey brick!)
    make_box("org_bottom", (0.25, 0.165, 0.008), (ox, oy, oz + 0.004), mat=mats["storage_charcoal"], bevel=0.002)
    make_box("org_wall_f", (0.25, 0.010, 0.048), (ox, oy - 0.078, oz + 0.024), mat=mats["storage_charcoal"], bevel=0.002)
    make_box("org_wall_b", (0.25, 0.010, 0.048), (ox, oy + 0.078, oz + 0.024), mat=mats["storage_charcoal"], bevel=0.002)
    make_box("org_wall_l", (0.010, 0.165, 0.048), (ox - 0.120, oy, oz + 0.024), mat=mats["storage_charcoal"], bevel=0.002)
    make_box("org_wall_r", (0.010, 0.165, 0.048), (ox + 0.120, oy, oz + 0.024), mat=mats["storage_charcoal"], bevel=0.002)
    make_box("org_div_h", (0.23, 0.006, 0.040), (ox, oy, oz + 0.022), mat=mats["storage_charcoal"], bevel=0.001)
    make_box("org_div_v", (0.006, 0.15, 0.040), (ox - 0.02, oy, oz + 0.022), mat=mats["storage_charcoal"], bevel=0.001)
    # Spare black rubber tires & chrome gears inside compartments + mini blue screwdriver in front
    for ti, (tx_o, ty_o) in enumerate(((-0.08, 0.038), (-0.08, -0.038), (-0.045, 0.038), (-0.045, -0.038))):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.014, minor_radius=0.0055, major_segments=20, minor_segments=10, location=(ox + tx_o, oy + ty_o, oz + 0.016)
        )
        assign_mat(bpy.context.active_object, mats["tire_rubber"])
    for gi in range(3):
        make_cyl(f"org_gear_{gi}", 0.011, 0.005, (ox + 0.03 + gi * 0.03, oy + 0.036, oz + 0.012), mat=mats["chrome_metal"], verts=16)
    make_cyl("org_mini_driver", 0.006, 0.08, (ox + 0.01, oy - 0.105, oz + 0.008), rot=(0, math.radians(90), math.radians(6)), mat=mats["car_blue"], verts=14)
    # Clear hinged acrylic lid propped open
    make_box("org_clear_lid", (0.25, 0.165, 0.006), (ox, oy + 0.095, oz + 0.125), rot=(math.radians(-76), 0, 0), mat=mats["glass_clear"], bevel=0.002)

    # Detailed Mini-4WD Racer next to organizer
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(sx + 0.15, sy - 0.05, oz))
    car = bpy.context.active_object
    car.name = "mini4wd_root"
    car.rotation_euler = (0, 0, math.radians(-26))
    make_box("car_chassis", (0.082, 0.152, 0.010), (0, 0, 0.014), mat=mats["lamp_metal"], bevel=0.002, parent=car)
    make_box("car_bumper_f", (0.106, 0.016, 0.005), (0, -0.074, 0.014), mat=mats["lamp_metal"], bevel=0.002, parent=car)
    make_pillow_mesh("car_cowl", 0.072, 0.132, 0.024, (0, 0.004, 0.026), crown=0.22, mat=mats["car_white"], parent=car)
    make_pillow_mesh("car_canopy", 0.044, 0.066, 0.022, (0, 0.010, 0.040), crown=0.28, mat=mats["car_blue"], parent=car)
    make_box("car_red_flash", (0.020, 0.105, 0.006), (0, -0.012, 0.038), mat=mats["car_red"], bevel=0.002, parent=car)
    make_box("car_spoiler", (0.084, 0.024, 0.005), (0, 0.064, 0.054), rot=(math.radians(14), 0, 0), mat=mats["car_blue"], bevel=0.0015, parent=car)
    for wx in (-0.044, 0.044):
        for wy in (-0.046, 0.046):
            make_cyl(f"car_tire_{wx:.2f}_{wy:.2f}", 0.016, 0.014, (wx, wy, 0.016), rot=(0, math.radians(90), 0), mat=mats["tire_rubber"], verts=24, bevel=0.002, parent=car)
            make_cyl(f"car_rim_{wx:.2f}_{wy:.2f}", 0.010, 0.015, (wx, wy, 0.016), rot=(0, math.radians(90), 0), mat=mats["car_white"], verts=18, parent=car)
    for rx in (-0.052, 0.052):
        make_cyl(f"car_roller_{rx:.2f}", 0.008, 0.004, (rx, -0.074, 0.018), mat=mats["chrome_metal"], verts=16, parent=car)

    # Bottom Shelf (z = 0.114): Fabric Storage Bin + Real Poly Haven Rustic Wooden Chest ('wooden_crate_01')
    make_box("bottom_fabric_bin", (0.22, 0.32, 0.19), (sx - 0.14, sy - 0.01, 0.114 + 0.095), mat=mats["storage_fabric"], bevel=0.006)
    import_polyhaven_asset(
        "wooden_crate_01",
        target_loc=(sx + 0.12, sy - 0.01, 0.114),
        target_width=0.27,
        rot_euler=(0, 0, 0),
        name_prefix="rustic_wood_box",
    )

    # 2. Perforated Wooden Pegboard Tool Wall (x = -1.58, y = 1.26, z = 1.56)
    px, py, pz = -1.58, 1.26, 1.56
    make_box("pegboard", (0.60, 0.018, 0.72), (px, py, pz), mat=mats["pegboard_mat"], bevel=0.003, uv_scale=1.5)

    # Multi-strand Coiled Wire Bundles on Peg Hooks (NO FLAT CIRCLES — true open Torus wire coils!)
    for bundle_name, bz_off, w_mat in (("wire_coil_black", 0.14, mats["leather_black"]), ("wire_coil_copper", -0.08, mats["copper_wire"])):
        make_curve_tube(f"{bundle_name}_hook", [(px + 0.14, py - 0.01, pz + bz_off + 0.08), (px + 0.14, py - 0.05, pz + bz_off + 0.08), (px + 0.14, py - 0.055, pz + bz_off + 0.095)], bevel_depth=0.003, mat=mats["chrome_metal"])
        for loop_i in range(5):
            bpy.ops.mesh.primitive_torus_add(
                major_radius=0.076 + (loop_i - 2) * 0.004,
                minor_radius=0.0045,
                major_segments=36,
                minor_segments=12,
                location=(px + 0.14 + (loop_i % 2 - 0.5) * 0.006, py - 0.024 - loop_i * 0.005, pz + bz_off),
                rotation=(math.radians(88 + loop_i * 2), math.radians((loop_i - 2) * 3), 0),
            )
            ring = bpy.context.active_object
            set_smooth(ring)
            assign_mat(ring, w_mat)

    # Real Poly Haven Vintage Screwdrivers + Sculpted Colored-Handle Tool Rack on Pegboard Left
    make_box("peg_tool_bar", (0.28, 0.032, 0.018), (px - 0.13, py - 0.024, pz + 0.06), mat=mats["lamp_metal"], bevel=0.002)
    sd_meshes = import_polyhaven_asset(
        "screwdrivers_02",
        target_loc=(px - 0.22, py - 0.032, pz - 0.05),
        target_width=0.22,
        rot_euler=(math.radians(90), 0, 0),
        name_prefix="peg_screwdrivers",
    )
    # Complement with 4 vertical workshop screwdrivers in the holder rack
    handle_mats = [mats["car_red"], mats["pencil_yellow"], mats["pothos_leaf"], mats["car_blue"]]
    for ti in range(4):
        hx = px - 0.23 + ti * 0.052
        make_cyl(f"rack_driver_h_{ti}", 0.011, 0.082, (hx, py - 0.026, pz + 0.11), mat=handle_mats[ti], verts=16, bevel=0.004)
        make_cyl(f"rack_driver_s_{ti}", 0.0032, 0.115, (hx, py - 0.026, pz + 0.015), mat=mats["chrome_metal"], verts=12, bevel=0.0)

    # Small framed picture above Pegboard (top-left detail from reference photo, with real wall_painting.jpg!)
    make_box("top_left_frame", (0.24, 0.016, 0.19), (px - 0.14, py, 2.09), mat=mats["lamp_metal"], bevel=0.002)
    make_box("top_left_matboard", (0.21, 0.018, 0.16), (px - 0.14, py - 0.002, 2.09), mat=mats["paper_cream"], bevel=0.0)
    art_canvas = make_box("top_left_art_canvas", (0.165, 0.004, 0.125), (px - 0.14, py - 0.012, 2.09), mat=mats["wall_art_mat"], bevel=0.0)
    if art_canvas.type == "MESH":
        uv_a = art_canvas.data.uv_layers.active.data
        for poly in art_canvas.data.polygons:
            for l_i in poly.loop_indices:
                v = art_canvas.data.vertices[art_canvas.data.loops[l_i].vertex_index].co
                uv_a[l_i].uv = ((v.x / 0.165) + 0.5, (v.z / 0.125) + 0.5)

    # 3. Walnut-Framed Corkboard above Elevated Monitor (x = -0.78, y = 1.26, z = 1.72) + Real 3D Mini-4WD Blueprint & Pushpins!
    cb_x, cb_y, cb_z = -0.78, 1.26, 1.72
    cb_w, cb_h = 0.88, 0.64
    make_box("corkboard_surface", (cb_w - 0.05, 0.016, cb_h - 0.05), (cb_x, cb_y, cb_z), mat=mats["cork_board"], bevel=0.0)
    bp_w, bp_h = 0.78, 0.54
    bp_sheet = make_box("corkboard_blueprint_sheet", (bp_w, 0.004, bp_h), (cb_x - 0.01, cb_y - 0.010, cb_z), mat=mats["blueprint_paper"], bevel=0.0005)
    if bp_sheet.type == "MESH":
        uv_bp = bp_sheet.data.uv_layers.active.data
        for poly in bp_sheet.data.polygons:
            for l_i in poly.loop_indices:
                v = bp_sheet.data.vertices[bp_sheet.data.loops[l_i].vertex_index].co
                uv_bp[l_i].uv = ((v.x / bp_w) + 0.5, (v.z / bp_h) + 0.5)
    # 4 Brass Pushpins pinning the blueprint corners + top-right yellow sticky note
    for px_o in (-bp_w * 0.46, bp_w * 0.46):
        for pz_o in (-bp_h * 0.45, bp_h * 0.45):
            make_cyl(f"cb_pin_{px_o:.2f}_{pz_o:.2f}", 0.0055, 0.008, (cb_x - 0.01 + px_o, cb_y - 0.014, cb_z + pz_o), rot=(math.radians(90), 0, 0), mat=mats["brass_metal"], verts=14)
    make_box("cb_sticky_note", (0.068, 0.003, 0.068), (cb_x + 0.365, cb_y - 0.014, cb_z + 0.235), rot=(0, math.radians(-5), 0), mat=mats["sticky_yellow"], bevel=0.0005)

    # Mitered 4-bar solid walnut frame around corkboard
    make_box("cb_frame_t", (cb_w, 0.030, 0.032), (cb_x, cb_y - 0.004, cb_z + cb_h * 0.5 - 0.016), mat=mats["window_wood"], bevel=0.003)
    make_box("cb_frame_b", (cb_w, 0.030, 0.032), (cb_x, cb_y - 0.004, cb_z - cb_h * 0.5 + 0.016), mat=mats["window_wood"], bevel=0.003)
    make_box("cb_frame_l", (0.032, 0.030, cb_h - 0.064), (cb_x - cb_w * 0.5 + 0.016, cb_y - 0.004, cb_z), mat=mats["window_wood"], bevel=0.003)
    make_box("cb_frame_r", (0.032, 0.030, cb_h - 0.064), (cb_x + cb_w * 0.5 - 0.016, cb_y - 0.004, cb_z), mat=mats["window_wood"], bevel=0.003)


def build_right_wall_library_and_lounge(mats):
    """2-Point Perspective Fix: Floor-to-ceiling walnut bookcase flush against RIGHT WALL (x=+1.90, facing -X into room!), lush trailing pothos vine, 1984 Macintosh, silver CD player, Persian rug, olive armchair, 3-legged walnut table & warm linen floor lamp."""
    # 1. Floor-to-Ceiling Dark Walnut Bookcase against Right Wall (x = 1.90, spanning y = 0.08 .. 1.26, facing -X!)
    bc_x = 1.90
    bc_y = 0.67
    bc_len = 1.16  # along Y
    bc_d = 0.38    # along X (back at x = 2.09, front open edge at x = 1.71)
    bc_h = 2.38
    bwood = mats["bookcase_wood"]

    # Back panel, Front/Back vertical side panels, Top crown & Lower 2-door cabinet
    make_box("bc_back_panel", (0.022, bc_len, bc_h), (bc_x + bc_d * 0.5 - 0.011, bc_y, bc_h * 0.5), mat=bwood, bevel=0.002, uv_scale=0.8)
    make_box("bc_side_rear", (bc_d, 0.034, bc_h), (bc_x, bc_y + bc_len * 0.5 - 0.017, bc_h * 0.5), mat=bwood, bevel=0.003, uv_scale=0.8)
    make_box("bc_side_front", (bc_d, 0.034, bc_h), (bc_x, bc_y - bc_len * 0.5 + 0.017, bc_h * 0.5), mat=bwood, bevel=0.003, uv_scale=0.8)
    make_box("bc_top_crown", (bc_d + 0.03, bc_len + 0.04, 0.042), (bc_x - 0.01, bc_y, bc_h + 0.021), mat=bwood, bevel=0.005, uv_scale=0.8)

    # Lower closed 2-door cabinet (z: 0 .. 0.84) with vertical door split & brass knobs
    make_box("bc_lower_door_l", (bc_d - 0.02, bc_len * 0.48, 0.82), (bc_x, bc_y + bc_len * 0.242, 0.42), mat=bwood, bevel=0.005, uv_scale=0.85)
    make_box("bc_lower_door_r", (bc_d - 0.02, bc_len * 0.48, 0.82), (bc_x, bc_y - bc_len * 0.242, 0.42), mat=bwood, bevel=0.005, uv_scale=0.85)
    make_cyl("bc_knob_1", 0.009, 0.018, (bc_x - bc_d * 0.5, bc_y + 0.04, 0.72), rot=(0, math.radians(90), 0), mat=mats["brass_metal"], verts=16)
    make_cyl("bc_knob_2", 0.009, 0.018, (bc_x - bc_d * 0.5, bc_y - 0.04, 0.72), rot=(0, math.radians(90), 0), mat=mats["brass_metal"], verts=16)

    # 4 Open Upper Shelves at z = 0.84, 1.22, 1.60, 1.98
    shelf_zs = (0.84, 1.22, 1.60, 1.98)
    for si, sz in enumerate(shelf_zs):
        make_box(f"bc_shelf_{si}", (bc_d - 0.015, bc_len - 0.05, 0.028), (bc_x - 0.005, bc_y, sz), mat=bwood, bevel=0.003, uv_scale=0.9)

    # Import real Poly Haven Encyclopedia Book Set once & populate shelves + varied books!
    enc_meshes = import_polyhaven_asset(
        "book_encyclopedia_set_01",
        target_loc=(bc_x - 0.03, bc_y + 0.24, 0.855),
        target_height=0.27,
        rot_euler=(0, 0, math.radians(-90)),
        name_prefix="bc_encyclopedia_s0",
    )
    if enc_meshes:
        # Clone onto front half of bottom shelf, rear half of middle shelves, and front half of top shelf
        clone_hierarchy(enc_meshes, (bc_x - 0.03, bc_y - 0.25, 0.855), rot_euler=(0, 0, math.radians(-90)), scale_mult=0.96, prefix="bc_enc_s0_b")
        clone_hierarchy(enc_meshes, (bc_x - 0.03, bc_y + 0.26, 1.235), rot_euler=(0, 0, math.radians(-90)), scale_mult=0.94, prefix="bc_enc_s1")
        clone_hierarchy(enc_meshes, (bc_x - 0.03, bc_y + 0.26, 1.615), rot_euler=(0, 0, math.radians(-90)), scale_mult=0.98, prefix="bc_enc_s2")
        clone_hierarchy(enc_meshes, (bc_x - 0.03, bc_y - 0.24, 1.995), rot_euler=(0, 0, math.radians(-90)), scale_mult=1.02, prefix="bc_enc_s3")
    else:
        # High-detail multi-color books with page blocks if asset missing
        b_mats = [mats["book_1"], mats["book_2"], mats["book_3"], mats["book_4"], mats["book_5"], mats["book_6"]]
        for si, sz in enumerate(shelf_zs):
            y_cur = bc_y + 0.50
            y_end = bc_y + 0.02 if si in (1, 2) else bc_y - 0.50
            bi = 0
            while y_cur > y_end:
                bt = 0.028 + (bi % 3) * 0.008
                bh = 0.23 + ((bi + si) % 4) * 0.024
                make_box(f"book_{si}_{bi}", (0.19, bt, bh), (bc_x - 0.04, y_cur - bt * 0.5, sz + 0.014 + bh * 0.5), mat=b_mats[(bi + si) % 6], bevel=0.003)
                y_cur -= bt + 0.004
                bi += 1

    # Add colorful jacketed hardcovers across top, middle & bottom shelves for authentic lived-in variety
    accent_mats = [mats["book_2"], mats["book_5"], mats["book_1"], mats["book_4"], mats["book_3"], mats["book_6"]]
    for shelf_z_acc, y_start_acc, count_acc in ((1.995, bc_y + 0.05, 5), (1.235, bc_y + 0.01, 6), (0.855, bc_y + 0.02, 5)):
        for ai in range(count_acc):
            bt = 0.026 + (ai % 2) * 0.006
            bh = 0.235 + ((ai + int(shelf_z_acc * 10)) % 3) * 0.022
            make_box(
                f"accent_book_{shelf_z_acc:.2f}_{ai}",
                (0.19, bt, bh),
                (bc_x - 0.04, y_start_acc - ai * 0.032, shelf_z_acc + bh * 0.5),
                mat=accent_mats[(ai + int(shelf_z_acc * 5)) % 6],
                bevel=0.003,
            )

    # Shelf 2 (z = 1.615, front bay y = 0.34): Sculpted 1984 Classic Compact Macintosh (angled slightly toward room!)
    mx, my, mz = bc_x - 0.03, bc_y - 0.33, 1.615
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(mx, my, mz))
    mac_root = bpy.context.active_object
    mac_root.name = "mac_classic_root"
    mac_root.rotation_euler = (0, 0, math.radians(14))
    make_box("mac_classic_body", (0.23, 0.235, 0.31), (0, 0, 0.155), mat=mats["mac_cream"], bevel=0.014, segments=3, parent=mac_root)
    make_box("mac_base_plinth", (0.21, 0.22, 0.032), (0.005, 0, 0.016), mat=mats["retro_beige_dark"], bevel=0.004, parent=mac_root)
    make_box("mac_screen_recess", (0.016, 0.178, 0.142), (-0.110, 0, 0.205), mat=mats["retro_beige_dark"], bevel=0.006, parent=mac_root)
    make_box("mac_crt_glass", (0.010, 0.162, 0.128), (-0.115, 0, 0.205), mat=mats["crt_glass"], bevel=0.005, parent=mac_root)
    make_box("mac_floppy_slot", (0.010, 0.088, 0.008), (-0.116, 0.032, 0.092), mat=mats["tape_black"], bevel=0.0, parent=mac_root)
    make_box("mac_badge_dot", (0.008, 0.014, 0.014), (-0.116, -0.068, 0.068), mat=mats["car_red"], bevel=0.002, parent=mac_root)

    # Shelf 1 (z = 1.235, front bay y = 0.35): Sculpted Brushed-Silver Portable CD Stereo Boombox (speaker grilles + green digital LCD!)
    cdx, cdy, cdz = bc_x - 0.04, bc_y - 0.34, 1.235
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(cdx, cdy, cdz))
    cd_root = bpy.context.active_object
    cd_root.name = "cd_boombox_root"
    cd_root.rotation_euler = (0, 0, math.radians(12))
    make_box("shelf_cd_body", (0.185, 0.295, 0.105), (0, 0, 0.054), mat=mats["cd_silver"], bevel=0.022, segments=4, parent=cd_root)
    make_cyl("shelf_cd_top_lid", 0.072, 0.008, (-0.008, 0, 0.108), mat=mats["cd_silver"], verts=32, bevel=0.002, parent=cd_root)
    # Left & right round dark speaker grilles
    for spk_y in (-0.095, 0.095):
        make_cyl(f"shelf_cd_spk_{spk_y:.2f}", 0.036, 0.008, (-0.091, spk_y, 0.054), rot=(0, math.radians(90), 0), mat=mats["speaker_mesh"], verts=28, bevel=0.002, parent=cd_root)
    # Recessed black LCD bezel + glowing green track/clock display + tactile buttons
    make_box("shelf_cd_lcd_bezel", (0.010, 0.076, 0.028), (-0.090, 0, 0.044), mat=mats["tape_black"], bevel=0.002, parent=cd_root)
    make_box("shelf_cd_lcd_glow", (0.006, 0.058, 0.017), (-0.094, 0, 0.044), mat=mats["led_cd_green"], bevel=0.0, parent=cd_root)
    for bi in range(5):
        make_box(f"shelf_cd_btn_{bi}", (0.008, 0.012, 0.007), (-0.092, -0.032 + bi * 0.016, 0.074), mat=mats["retro_beige_dark"], bevel=0.0015, parent=cd_root)

    # Top Shelf Left (z = 1.995, y = 1.00): Ceramic Planter Bowl + Lush Cascading Pothos Vine draping down 3 shelves!
    pot_x, pot_y, pot_z = bc_x - 0.05, bc_y + 0.22, 1.995
    make_cyl("pothos_bowl", 0.092, 0.105, (pot_x, pot_y, pot_z + 0.052), mat=mats["pot_ceramic"], verts=28, bevel=0.008)

    # 4 Sinuous Hanging Vine Stems + 38 Sculpted Heart-Shaped Curved Pothos Leaves cascading over bookcase front!
    vine_seeds = [
        (0.0, 0.95),
        (0.08, 1.15),
        (-0.07, 0.78),
        (0.15, 0.62),
    ]
    leaf_idx = 0
    for vi, (y_shift, drop_len) in enumerate(vine_seeds):
        vy0 = pot_y + 0.14 + y_shift
        stem_pts = [
            (pot_x, pot_y, pot_z + 0.10),
            (bc_x - 0.18, vy0, pot_z + 0.14),
            (bc_x - 0.22, vy0 + 0.03, pot_z - drop_len * 0.35),
            (bc_x - 0.21, vy0 - 0.02, pot_z - drop_len * 0.70),
            (bc_x - 0.20, vy0 + 0.02, pot_z - drop_len),
        ]
        make_curve_tube(f"pothos_stem_{vi}", stem_pts, bevel_depth=0.0032, mat=mats["pothos_stem"])

        n_leaves = int(drop_len * 10)
        for li in range(n_leaves):
            t = li / max(1, n_leaves - 1)
            lx = bc_x - 0.215 - math.sin(li * 1.7 + vi) * 0.028
            ly = vy0 + math.cos(li * 1.4 + vi * 2.1) * 0.065
            lz = (pot_z + 0.15) - t * (drop_len + 0.12)
            # Heart/teardrop curved leaf
            bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.042, location=(lx, ly, lz))
            lf = bpy.context.active_object
            lf.name = f"pothos_leaf_{leaf_idx}"
            leaf_idx += 1
            lf.scale = (0.14, 0.82, 1.25)
            lf.rotation_euler = (math.sin(li) * 0.35, math.radians(-22) + math.cos(li) * 0.25, (li % 2 - 0.5) * 0.6)
            bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
            set_smooth(lf)
            assign_mat(lf, mats["pothos_leaf"])

    # 2. Woven Persian Medallion Rug on Floor under Reading Corner (directly textured in GLB!)
    rug = make_box(
        "persian_rug",
        size=(1.55, 1.75, 0.007),
        loc=(1.22, -0.78, 0.0035),
        rot=(0, 0, math.radians(2)),
        mat=mats["rug_mat"],
        bevel=0.002,
        uv_scale=1.0,
    )
    # Map full [0,1]x[0,1] Persian carpet UV cleanly across top face of rug
    if rug.type == "MESH":
        uv_l = rug.data.uv_layers.active.data
        for poly in rug.data.polygons:
            for l_idx in poly.loop_indices:
                v = rug.data.vertices[rug.data.loops[l_idx].vertex_index].co
                uv_l[l_idx].uv = ((v.x / 1.55) + 0.5, (v.y / 1.75) + 0.5)

    # 3. Sculpted Olive-Green Corduroy Armchair + Draped Patterned Throw Blanket
    build_olive_corduroy_armchair(mats, loc=(1.52, -0.46, 0.0), rot_z_deg=60.0)

    # 4. Three-Legged Round Walnut Side Table + Open Book + Stoneware Mug (beside right armrest!)
    tb_x, tb_y, tb_h = 1.38, -1.10, 0.51
    make_cyl("side_table_top", 0.245, 0.026, (tb_x, tb_y, tb_h), mat=mats["desk_wood"], verts=48, bevel=0.006)
    apply_box_uv(bpy.context.active_object, tex_scale=1.2)
    for i in range(3):
        a = math.radians(i * 120 + 25)
        bpy.ops.mesh.primitive_cone_add(
            vertices=20,
            radius1=0.013,
            radius2=0.021,
            depth=tb_h,
            location=(tb_x + math.sin(a) * 0.145, tb_y + math.cos(a) * 0.145, tb_h * 0.5),
            rotation=(math.cos(a) * 0.11, -math.sin(a) * 0.11, 0),
        )
        tleg = bpy.context.active_object
        set_smooth(tleg)
        assign_mat(tleg, mats["desk_wood"])

    # Open book on side table (arched left & right creamy pages!)
    bk_x, bk_y = tb_x - 0.05, tb_y + 0.04
    bk_rot = math.radians(-22)
    make_box("st_book_cover", (0.23, 0.16, 0.008), (bk_x, bk_y, tb_h + 0.017), rot=(0, 0, bk_rot), mat=mats["book_1"], bevel=0.002)
    for s_dir in (-1, 1):
        px_b = bk_x + math.cos(bk_rot) * (s_dir * 0.055)
        py_b = bk_y + math.sin(bk_rot) * (s_dir * 0.055)
        make_pillow_mesh(
            f"st_book_pg_{s_dir}", 0.108, 0.150, 0.014, (px_b, py_b, tb_h + 0.025),
            rot=(0, s_dir * math.radians(5), bk_rot), crown=0.18, mat=mats["paper_cream"]
        )

    # Ceramic mug on coaster on side table
    make_cyl("st_coaster", 0.046, 0.006, (tb_x + 0.11, tb_y - 0.07, tb_h + 0.016), mat=mats["window_wood"], verts=24, bevel=0.002)
    build_glazed_mug("st_mug", (tb_x + 0.11, tb_y - 0.07, tb_h + 0.019), mats, rot_z=math.radians(20))

    # 5. Turned Brass & Warm Linen Floor Lamp behind Side Table / Right Armrest
    fl_x, fl_y = 1.84, -0.96
    make_cyl("floor_lamp_base", 0.145, 0.024, (fl_x, fl_y, 0.012), mat=mats["brass_metal"], verts=36, bevel=0.005)
    make_cyl("floor_lamp_pole", 0.011, 1.38, (fl_x, fl_y, 0.70), mat=mats["brass_metal"], verts=24, bevel=0.0)
    for ring_z in (0.92, 1.05):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.016, minor_radius=0.004, location=(fl_x, fl_y, ring_z))
        set_smooth(bpy.context.active_object)
        assign_mat(bpy.context.active_object, mats["brass_metal"])

    bpy.ops.mesh.primitive_cone_add(vertices=48, radius1=0.225, radius2=0.115, depth=0.31, location=(fl_x, fl_y, 1.46))
    fshade = bpy.context.active_object
    fshade.name = "floor_lamp_shade"
    set_smooth(fshade)
    fshade.modifiers.new("Solidify", "SOLIDIFY").thickness = 0.004
    assign_mat(fshade, mats["floor_shade"])


def export_glb():
    for obj in list(bpy.data.objects):
        if obj.type in ("CAMERA", "LIGHT") or obj.name == "_cycles_outdoor_backdrop":
            bpy.data.objects.remove(obj, do_unlink=True)

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
    )
    print(f"[build_scene] Exported studio-grade GLB -> {OUT_GLB}")


def setup_preview_lighting_and_camera(mats):
    """Set up cozy night study lighting, outdoor backdrop, and monitor-centered camera so the saved .blend file looks great when opened in Blender."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        has_gpu = False
        for d in prefs.devices:
            if d.type == "METAL":
                d.use = True
                has_gpu = True
        scene.cycles.device = "GPU" if has_gpu else "CPU"
    except Exception:
        scene.cycles.device = "CPU"

    scene.cycles.samples = 48
    scene.cycles.use_denoising = True

    # Outdoor night backdrop plane behind window (kept in .blend for preview, excluded on GLB export)
    bd = make_box("_cycles_outdoor_backdrop", (5.6, 0.02, 3.4), (0.75, 4.20, 1.55), mat=mats["window_backdrop_mat"], bevel=0.0)
    bd.visible_shadow = False
    if bd.type == "MESH":
        uv_bd = bd.data.uv_layers.active.data
        for poly in bd.data.polygons:
            for l_i in poly.loop_indices:
                v = bd.data.vertices[bd.data.loops[l_i].vertex_index].co
                uv_bd[l_i].uv = ((v.x / 5.6) + 0.5, (v.z / 3.4) + 0.5)

    # Monitor-centered camera matching Three.js deskPosition [-1.05, 1.32, 1.05] -> Blender [-1.05, -1.05, 1.32] looking at elevated CRT [-0.45, 0.90, 1.130]
    cam_pos = mathutils.Vector((-1.05, -1.05, 1.32))
    target = mathutils.Vector((-0.45, 0.90, 1.130))
    bpy.ops.object.camera_add(location=cam_pos)
    cam = bpy.context.active_object
    cam.name = "Desk_Main_Camera"
    cam.rotation_euler = (target - cam_pos).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens_unit = "FOV"
    cam.data.angle_y = math.radians(45)
    scene.camera = cam

    # Cool silver-blue moonlight + warm golden desk lamp + warm reading-corner floor lamp
    bpy.ops.object.light_add(type="SUN", location=(2.2, 3.0, 3.2), rotation=(math.radians(52), math.radians(-18), math.radians(155)))
    moon = bpy.context.active_object
    moon.name = "Night_Moonlight"
    moon.data.energy = 0.85
    moon.data.color = (0.55, 0.70, 0.95)
    moon.data.angle = math.radians(5.0)

    bpy.ops.object.light_add(type="AREA", location=(0.54, 1.30, 1.50), rotation=(math.radians(90), 0, math.radians(180)))
    win_l = bpy.context.active_object
    win_l.name = "Night_Window_SkyFill"
    win_l.data.shape = "RECTANGLE"
    win_l.data.size = 1.55
    win_l.data.size_y = 1.20
    win_l.data.energy = 14.0
    win_l.data.color = (0.50, 0.66, 0.92)
    win_l.visible_camera = False
    win_l.visible_glossy = False

    bpy.ops.object.light_add(type="SPOT", location=(-0.98, 0.92, 1.19))
    dl = bpy.context.active_object
    dl.name = "Warm_Desk_Lamp_Light"
    dl.rotation_euler = (mathutils.Vector((-0.74, 0.86, 0.76)) - mathutils.Vector((-0.98, 0.92, 1.19))).to_track_quat("-Z", "Y").to_euler()
    dl.data.energy = 65.0
    dl.data.spot_size = math.radians(102)
    dl.data.spot_blend = 0.48
    dl.data.color = (1.0, 0.70, 0.36)

    bpy.ops.object.light_add(type="POINT", location=(1.84, -0.96, 1.44))
    fl = bpy.context.active_object
    fl.name = "Warm_Floor_Lamp_Light"
    fl.data.energy = 85.0
    fl.data.color = (1.0, 0.68, 0.34)

    world = bpy.data.worlds.new("CozyNightStudyWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.06, 0.09, 0.16, 1.0)
    bg.inputs["Strength"].default_value = 0.35

    scene.render.resolution_x = 1440
    scene.render.resolution_y = 900


def save_editable_blend():
    try:
        bpy.ops.file.pack_all()
    except Exception:
        pass
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    print(f"[build_scene] Saved editable Blender project -> {OUT_BLEND}")


def main():
    reset_scene()
    mats = build_material_library()

    build_room_architecture(mats)
    build_walnut_desk_station(mats)
    build_left_workbench_and_pegboard(mats)
    build_right_wall_library_and_lounge(mats)

    setup_preview_lighting_and_camera(mats)
    save_editable_blend()

    if "--render" in sys.argv:
        bpy.context.scene.render.filepath = "/tmp/studio_verify.png"
        bpy.ops.render.render(write_still=True)
        print("[build_scene] Rendered verification image -> /tmp/studio_verify.png")

    export_glb()


if __name__ == "__main__":
    main()
