import bpy
import bmesh
import math
import mathutils


def assign_mat(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def set_smooth(obj):
    if obj.type == "MESH":
        for poly in obj.data.polygons:
            poly.use_smooth = True


def add_subsurf(obj, levels=2):
    mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    set_smooth(obj)
    return mod


def add_bevel(obj, width=0.004, segments=3):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(28)
    return mod


def apply_box_uv(obj, tex_scale=1.0):
    """Assign clean directional cubic UVs in world meters so wood/fabric textures tile crisply along natural axes."""
    if obj.type != "MESH":
        return
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data

    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            if az >= ax and az >= ay:
                u, w = v.x * tex_scale, v.y * tex_scale
            elif ay >= ax and ay >= az:
                u, w = v.x * tex_scale, v.z * tex_scale
            else:
                u, w = v.y * tex_scale, v.z * tex_scale
            uv_layer[loop_idx].uv = (u, w)


def make_curve_tube(name, points, bevel_depth=0.006, mat=None, cyclic=False, resolution=12, parent=None):
    curve_data = bpy.data.curves.new(name=f"{name}_curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.resolution_u = resolution
    curve_data.bevel_depth = bevel_depth
    curve_data.bevel_resolution = 6

    spline = curve_data.splines.new("NURBS")
    spline.points.add(len(points) - 1)
    for i, pt in enumerate(points):
        spline.points[i].co = (pt[0], pt[1], pt[2], 1.0)
    spline.use_cyclic_u = cyclic
    spline.use_endpoint_u = not cyclic
    spline.order_u = min(4, len(points))

    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.collection.objects.link(obj)
    # Convert to mesh so glTF export is 100% deterministic
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.active_object
    set_smooth(obj)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def make_pillow_mesh(name, sx, sy, sz, loc, rot=(0, 0, 0), crown=0.16, mat=None, parent=None, uv_scale=2.4):
    """Create a realistic subdivided upholstered pillow/cushion with domed crown, soft edge creases, and UV weave."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    # Subdivide grid before shaping so control loops produce plush upholstery rather than spheres
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=3, use_grid_fill=True)

    for v in bm.verts:
        x, y, z = v.co.x * 2.0, v.co.y * 2.0, v.co.z * 2.0  # [-1, 1]
        r2 = min(1.0, (x * x + y * y) * 0.55)
        bulge_z = (1.0 - r2) * crown
        bulge_xy = 1.0 + (1.0 - z * z) * 0.06
        v.co.x = (x * 0.5 * sx) * bulge_xy
        v.co.y = (y * 0.5 * sy) * bulge_xy
        v.co.z = (z * 0.5 * sz) + (bulge_z * sz if z > 0 else -bulge_z * sz * 0.45)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.collection.objects.link(obj)
    add_subsurf(obj, levels=2)
    apply_box_uv(obj, tex_scale=uv_scale)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def build_olive_corduroy_armchair(mats, loc=(1.54, -0.52, 0.0), rot_z_deg=62.0):
    """Sculpted plush olive-green corduroy armchair with piped seams, wooden legs & draped patterned throw blanket."""
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=loc)
    root = bpy.context.active_object
    root.name = "armchair"
    root.rotation_euler = (0, 0, math.radians(rot_z_deg))

    olive = mats["sofa_olive"]
    wood = mats["bookcase_wood"]

    # 1. Four tapered dark walnut mid-century legs
    for lx in (-0.31, 0.31):
        for ly in (-0.28, 0.28):
            bpy.ops.mesh.primitive_cone_add(
                vertices=20, radius1=0.018, radius2=0.032, depth=0.14, location=(lx, ly, 0.07)
            )
            leg = bpy.context.active_object
            leg.name = f"sofa_leg_{lx:.2f}_{ly:.2f}"
            leg.rotation_euler = (math.copysign(0.08, -ly), math.copysign(0.08, lx), 0)
            set_smooth(leg)
            assign_mat(leg, wood)
            leg.parent = root

    # 2. Upholstered lower chassis base
    make_pillow_mesh("sofa_chassis", 0.78, 0.78, 0.17, (0, 0, 0.21), crown=0.08, mat=olive, parent=root)

    # 3. Thick removable plush seat cushion + piped welt cord
    make_pillow_mesh("sofa_seat_cushion", 0.60, 0.66, 0.16, (0, 0.05, 0.37), crown=0.22, mat=olive, parent=root)
    welt_pts = [
        (-0.29, -0.26, 0.44),
        (0.29, -0.26, 0.44),
        (0.30, 0.36, 0.44),
        (-0.30, 0.36, 0.44),
    ]
    make_curve_tube("sofa_seat_welt", welt_pts, bevel_depth=0.0055, mat=olive, cyclic=True, parent=root)

    # 4. Reclined club-chair pillow backrest (broad rectangular shoulders, not dome-rounded)
    make_pillow_mesh(
        "sofa_back_outer",
        0.78,
        0.15,
        0.54,
        (0, -0.32, 0.55),
        rot=(math.radians(-11), 0, 0),
        crown=0.06,
        mat=olive,
        parent=root,
    )
    make_pillow_mesh(
        "sofa_back_pillow",
        0.62,
        0.17,
        0.46,
        (0, -0.22, 0.61),
        rot=(math.radians(-13), 0, 0),
        crown=0.13,
        mat=olive,
        parent=root,
    )

    # 5. Rolled plush flared armrests (left & right)
    for side, sx_pos in (("l", -0.35), ("r", 0.35)):
        tilt = math.radians(-5 if side == "l" else 5)
        make_pillow_mesh(
            f"sofa_arm_wall_{side}",
            0.14,
            0.76,
            0.36,
            (sx_pos, 0.01, 0.38),
            rot=(0, tilt, 0),
            crown=0.10,
            mat=olive,
            parent=root,
        )
        make_pillow_mesh(
            f"sofa_arm_roll_{side}",
            0.18,
            0.78,
            0.12,
            (sx_pos * 1.02, 0.02, 0.55),
            rot=(0, tilt * 1.5, 0),
            crown=0.20,
            mat=olive,
            parent=root,
        )

    # 6. Organically draped patterned throw blanket over the bookcase-side armrest (+X in local chair space!)
    bm = bmesh.new()
    nx, ny = 22, 22
    verts_grid = []
    for iy in range(ny):
        row = []
        v = iy / (ny - 1)
        for ix in range(nx):
            u = ix / (nx - 1)  # 0 (inner seat) -> 1 (outer drape over +0.36 armrest)
            x = 0.04 + u * 0.44
            y = -0.22 + v * 0.44
            hump = math.exp(-((x - 0.35) ** 2) / 0.015) * 0.175
            outer_drop = max(0.0, (x - 0.39) * 1.25)
            inner_seat = 0.495
            pleat = math.sin(v * 14.0 + u * 5.0) * 0.009 + math.cos(u * 16.0) * 0.005
            z = inner_seat + hump - outer_drop + pleat
            vert = bm.verts.new((x, y, z))
            row.append(vert)
        verts_grid.append(row)

    for iy in range(ny - 1):
        for ix in range(nx - 1):
            bm.faces.new((verts_grid[iy][ix], verts_grid[iy][ix + 1], verts_grid[iy + 1][ix + 1], verts_grid[iy + 1][ix]))

    bmesh_data = bpy.data.meshes.new("sofa_blanket")
    bm.to_mesh(bmesh_data)
    bm.free()

    blanket = bpy.data.objects.new("sofa_blanket", bmesh_data)
    bpy.context.collection.objects.link(blanket)
    solid = blanket.modifiers.new("Solidify", "SOLIDIFY")
    solid.thickness = 0.012
    add_subsurf(blanket, levels=1)
    apply_box_uv(blanket, tex_scale=2.2)
    assign_mat(blanket, mats["blanket_mat"])
    blanket.parent = root
    return root


def build_ergonomic_office_chair(mats, loc=(-0.02, 0.18, 0.0), rot_z_deg=32.0):
    """Sculpted ergonomic swivel office chair with arched 5-star base, twin-wheel hooded casters, waterfall seat & C-loop armrests."""
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=loc)
    root = bpy.context.active_object
    root.name = "office_chair"
    root.rotation_euler = (0, 0, math.radians(rot_z_deg))

    plastic = mats["chair_plastic"]
    metal = mats["chair_metal"]
    fabric = mats["chair_fabric"]

    # 1. Center hub + telescoping gas lift cylinder
    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.036, depth=0.075, location=(0, 0, 0.115))
    hub = bpy.context.active_object
    set_smooth(hub)
    assign_mat(hub, plastic)
    hub.parent = root

    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.024, depth=0.25, location=(0, 0, 0.26))
    cyl = bpy.context.active_object
    set_smooth(cyl)
    assign_mat(cyl, metal)
    cyl.parent = root

    # 2. Five arched 5-star legs + twin-wheel hooded casters
    for i in range(5):
        ang = math.radians(i * 72 + 14)
        ca, sa = math.cos(ang), math.sin(ang)
        leg_pts = [
            (sa * 0.03, ca * 0.03, 0.125),
            (sa * 0.13, ca * 0.13, 0.112),
            (sa * 0.24, ca * 0.24, 0.078),
            (sa * 0.285, ca * 0.285, 0.056),
        ]
        make_curve_tube(f"chair_star_leg_{i}", leg_pts, bevel_depth=0.017, mat=plastic, parent=root)

        # Twin-wheel caster assembly at tip
        cx, cy = sa * 0.285, ca * 0.285
        # Caster hood
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=24, radius=0.027, depth=0.038, location=(cx, cy, 0.032), rotation=(0, math.radians(90), -ang)
        )
        hood = bpy.context.active_object
        set_smooth(hood)
        assign_mat(hood, plastic)
        hood.parent = root
        # Twin wheels
        for side in (-0.014, 0.014):
            wx = cx + math.cos(ang) * side
            wy = cy - math.sin(ang) * side
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=24, radius=0.025, depth=0.010, location=(wx, wy, 0.025), rotation=(0, math.radians(90), -ang)
            )
            wh = bpy.context.active_object
            set_smooth(wh)
            assign_mat(wh, metal)
            wh.parent = root

    # 3. Under-seat tilt control box & adjustment lever
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.01, 0.39))
    mech = bpy.context.active_object
    mech.scale = (0.16, 0.18, 0.045)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(mech, 0.006, 2)
    assign_mat(mech, metal)
    mech.parent = root

    make_curve_tube("chair_lever", [(0.06, 0.02, 0.39), (0.18, 0.05, 0.38), (0.22, 0.07, 0.375)], bevel_depth=0.005, mat=plastic, parent=root)

    # 4. Contoured waterfall-front ergonomic seat cushion + dark molded under-pan
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=4, use_grid_fill=True)
    for v in bm.verts:
        x, y, z = v.co.x * 2.0, v.co.y * 2.0, v.co.z * 2.0
        # Round planform corners
        r_plan = math.hypot(x * 0.85, y * 0.85)
        round_scale = 1.0 - 0.12 * (x * x * y * y)
        px = x * 0.245 * round_scale
        py = y * 0.235 * round_scale
        # Waterfall front droop (y > 0.4 curves gently downward) & subtle side thigh bolsters
        waterfall = -0.022 * max(0.0, y - 0.3) ** 2
        bolster = 0.010 * (x * x) if z > 0 else 0.0
        crown = (1.0 - min(1.0, r_plan * r_plan * 0.5)) * 0.014
        pz = 0.445 + z * 0.038 + waterfall + bolster + (crown if z > 0 else 0.0)
        v.co = (px, py + 0.03, pz)
    seat_mesh = bpy.data.meshes.new("chair_seat_ergo")
    bm.to_mesh(seat_mesh)
    bm.free()
    seat = bpy.data.objects.new("chair_seat_ergo", seat_mesh)
    bpy.context.collection.objects.link(seat)
    add_subsurf(seat, levels=2)
    apply_box_uv(seat, tex_scale=3.2)
    assign_mat(seat, fabric)
    seat.parent = root

    # 5. Curved ergonomic oval backrest (wraps gently around spine + outer plastic shell + J-spine bar)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=4, use_grid_fill=True)
    for v in bm.verts:
        x, y, z = v.co.x * 2.0, v.co.y * 2.0, v.co.z * 2.0
        # Narrow slightly toward rounded oval top
        taper = 1.0 - 0.14 * max(0.0, z) - 0.10 * (z * z * x * x)
        px = x * 0.22 * taper
        # Horizontal lumbar wrap (curves forward at sides x = ±1) + vertical lumbar S-curve
        wrap_y = (x * x) * 0.038 + math.sin(z * 1.2) * 0.012
        py = -0.195 + y * 0.034 + wrap_y
        pz = 0.695 + z * 0.215 * (1.0 - 0.08 * x * x)
        v.co = (px, py, pz)
    back_mesh = bpy.data.meshes.new("chair_back_ergo")
    bm.to_mesh(back_mesh)
    bm.free()
    back = bpy.data.objects.new("chair_back_ergo", back_mesh)
    bpy.context.collection.objects.link(back)
    add_subsurf(back, levels=2)
    apply_box_uv(back, tex_scale=3.2)
    assign_mat(back, fabric)
    back.parent = root

    # Rear J-bar spine support connecting under-seat mechanism to backrest
    spine_pts = [
        (0, -0.04, 0.39),
        (0, -0.19, 0.40),
        (0, -0.245, 0.48),
        (0, -0.238, 0.66),
    ]
    make_curve_tube("chair_spine_bar", spine_pts, bevel_depth=0.019, mat=plastic, parent=root)

    # 6. Continuous molded C-loop armrests (left & right, matching the reference photo!)
    for side, sx in (("l", -0.245), ("r", 0.245)):
        loop_pts = [
            (sx * 0.72, 0.05, 0.42),
            (sx, 0.15, 0.45),
            (sx * 1.03, 0.17, 0.59),
            (sx * 1.02, -0.02, 0.615),
            (sx * 0.98, -0.17, 0.59),
            (sx * 0.84, -0.16, 0.44),
            (sx * 0.70, -0.05, 0.415),
        ]
        make_curve_tube(f"chair_arm_loop_{side}", loop_pts, bevel_depth=0.017, mat=plastic, cyclic=False, parent=root)

    return root


def crt_outline(half_width, half_height, corner_radius):
    """Sample the arcs and straight edges of a rounded rectangle counterclockwise."""
    corners = [
        (half_width - corner_radius, -half_height + corner_radius, -90),
        (half_width - corner_radius, half_height - corner_radius, 0),
        (-half_width + corner_radius, half_height - corner_radius, 90),
        (-half_width + corner_radius, -half_height + corner_radius, 180),
    ]
    arcs = [
        [
            (x + corner_radius * math.cos(math.radians(angle + step * 15)),
             z + corner_radius * math.sin(math.radians(angle + step * 15)))
            for step in range(7)
        ]
        for x, z, angle in corners
    ]
    points = []
    for i, arc in enumerate(arcs):
        points.extend(arc)
        x, z = arc[-1]
        nx, nz = arcs[(i + 1) % len(arcs)][0]
        points.extend(
            (x + (nx - x) * step / 12, z + (nz - z) * step / 12)
            for step in range(1, 12)
        )
    return points


def build_crt_monitor_face(mats, location, glass_location=None):
    """Build a rounded bezel and its matching, outward-curved 4:3 picture tube."""
    half_width = 0.190
    half_height = half_width * 0.75
    screen_center = 0.021

    def glass_depth(x, z):
        # The middle of the tube sits about 27 mm ahead of its corners.
        return -0.154 + 0.015 * ((x / half_width) ** 2 + (z / half_height) ** 2)

    outline = crt_outline(half_width, half_height, 0.021)
    ring_size = len(outline)

    def connect_rings(first, second):
        return [
            (first + i, first + (i + 1) % ring_size,
             second + (i + 1) % ring_size, second + i)
            for i in range(ring_size)
        ]

    def create_mesh(name, vertices, faces, position, materials):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(vertices, [], faces)
        mesh.update()
        for material in materials:
            mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.location = position
        return obj

    # Glass edge, dark gasket, front shell, and taper toward the back.
    rings = [
        [(x, glass_depth(x, z), z + screen_center) for x, z in outline],
        [(x, -0.146, z + screen_center) for x, z in crt_outline(0.196, 0.1485, 0.025)],
    ]
    for y, width, height, radius in [
        (-0.148, 0.220, 0.178, 0.015),
        (-0.118, 0.230, 0.186, 0.020),
        (-0.005, 0.224, 0.182, 0.023),
        (0.105, 0.182, 0.148, 0.027),
        (0.205, 0.132, 0.110, 0.025),
        (0.255, 0.090, 0.078, 0.018),
    ]:
        rings.append([(x, y, z) for x, z in crt_outline(width, height, radius)])

    shell_vertices = [point for ring in rings for point in ring]
    shell_faces = []
    shell_styles = []

    def add_shell_face(face, material, smooth=False):
        shell_faces.append(tuple(face))
        shell_styles.append((material, smooth))

    def add_vent(face, corners):
        """Replace one side panel with a flush rim and a shallow recessed slot."""
        back_low, back_high, front_high, front_low = corners
        opening = []
        for depth, height in [(0.89, 0.38), (0.89, 0.62), (0.11, 0.62), (0.11, 0.38)]:
            front = front_low.lerp(front_high, height)
            back = back_low.lerp(back_high, height)
            opening.append(front.lerp(back, depth))

        mouth = len(shell_vertices)
        floor = mouth + 4
        shell_vertices.extend(tuple(point) for point in opening)
        shell_vertices.extend((x - math.copysign(0.005, x), y, z) for x, y, z in opening)
        for i in range(4):
            j = (i + 1) % 4
            add_shell_face((face[i], face[j], mouth + j, mouth + i), 0)
            add_shell_face((mouth + i, mouth + j, floor + j, floor + i), 1)
        add_shell_face(range(floor, floor + 4), 2)

    for i in range(len(rings) - 1):
        for face in connect_rings((i + 1) * ring_size, i * ring_size):
            if i == 4:
                corners = [mathutils.Vector(shell_vertices[index]) for index in face]
                on_side = math.isclose(corners[0].x, corners[1].x) and abs(corners[0].x) > 0.17
                if on_side and abs(sum(point.z for point in corners) / 4) < 0.095:
                    add_vent(face, corners)
                    continue
            add_shell_face(face, 1 if i == 0 else 0, smooth=i != 1)

    add_shell_face(reversed(range((len(rings) - 1) * ring_size, len(rings) * ring_size)), 0)
    monitor = create_mesh(
        "crt_monitor", shell_vertices, shell_faces,
        location, [mats["retro_beige"], mats["crt_bezel_inner"], mats["crt_glass"]],
    )
    for polygon, (material, smooth) in zip(monitor.data.polygons, shell_styles):
        polygon.material_index = material
        polygon.use_smooth = smooth

    if glass_location is None:
        glass_location = (location[0], location[1] - 0.122, location[2] + 0.009)
    radial_steps = 12
    glass_vertices = [(0.0, glass_depth(0, 0) + 0.122, screen_center - 0.009)]
    for step in range(1, radial_steps + 1):
        for edge_x, edge_z in outline:
            x, z = edge_x * step / radial_steps, edge_z * step / radial_steps
            glass_vertices.append((x, glass_depth(x, z) + 0.122, z + screen_center - 0.009))
    glass_faces = [(0, 1 + i, 1 + (i + 1) % ring_size) for i in range(ring_size)]
    for step in range(1, radial_steps):
        glass_faces.extend(connect_rings(1 + step * ring_size, 1 + (step - 1) * ring_size))

    glass = create_mesh("crt_screen", glass_vertices, glass_faces, glass_location, [mats["crt_glass"]])
    set_smooth(glass)
    uv = glass.data.uv_layers.new(name="UVMap")
    for loop in glass.data.loops:
        x, _, z = glass.data.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = (0.5 + x / (2 * half_width), 0.5 + (z - screen_center + 0.009) / (2 * half_height))
    return monitor, glass


def build_curved_90s_crt_and_pc(mats, z0=0.76):
    """Sculpted 90s curved CRT monitor stacked directly on top of the horizontal desktop PC base, with keyboard, mouse, coiled-cord phone & hanging headphones."""
    cx, cy = -0.45, 1.02
    beige = mats["retro_beige"]
    beige_dark = mats["retro_beige_dark"]

    # --- A. Horizontal 90s Desktop PC Base directly underneath the CRT Monitor at (-0.45, 1.02) ---
    pc_x, pc_y = cx, cy - 0.01
    pc_h = 0.126
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(pc_x, pc_y, z0 + pc_h * 0.5))
    pc = bpy.context.active_object
    pc.name = "pc_case"
    pc.scale = (0.456, 0.380, pc_h)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(pc, 0.007, 3)
    assign_mat(pc, beige)

    # Molded front faceplate louvers, 3.5" floppy bay & 5.25" project tape slot on front of PC base (y = pc_y - 0.19)
    pc_front_y = pc_y - 0.190
    for vi in range(7):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(pc_x - 0.142, pc_front_y - 0.001, z0 + 0.024 + vi * 0.0095))
        lv = bpy.context.active_object
        lv.scale = (0.105, 0.005, 0.004)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        assign_mat(lv, beige_dark)

    # Interactive tape slot on right half of PC front panel
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(pc_x + 0.092, pc_front_y + 0.002, z0 + 0.076))
    sf = bpy.context.active_object
    sf.name = "pc_slot_frame"
    sf.scale = (0.178, 0.012, 0.042)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(sf, 0.003, 2)
    assign_mat(sf, beige_dark)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(pc_x + 0.092, pc_front_y - 0.002, z0 + 0.076))
    slot = bpy.context.active_object
    slot.name = "pc_tape_slot"
    slot.scale = (0.156, 0.014, 0.025)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    assign_mat(slot, mats["tape_black"])

    # Lower 3.5" floppy bay detail + power switch accent on PC front
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(pc_x + 0.092, pc_front_y, z0 + 0.035))
    flp = bpy.context.active_object
    flp.scale = (0.115, 0.008, 0.018)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(flp, 0.002, 2)
    assign_mat(flp, beige_dark)

    # --- B. 90s Curved CRT Monitor elevated on top of the Desktop PC Base (z_mon_base = z0 + pc_h) ---
    z_mon_base = z0 + pc_h

    # Swivel saucer pedestal + ball neck resting on top of pc_case
    bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=0.145, depth=0.022, location=(cx, cy + 0.01, z_mon_base + 0.011))
    ped = bpy.context.active_object
    ped.name = "crt_base_stand"
    ped.scale = (1.08, 0.92, 1.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(ped, 0.008, 3)
    set_smooth(ped)
    assign_mat(ped, beige)

    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.088, location=(cx, cy + 0.01, z_mon_base + 0.035))
    neck = bpy.context.active_object
    neck.name = "crt_neck"
    neck.scale = (1.0, 1.0, 0.55)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    set_smooth(neck)
    assign_mat(neck, beige_dark)

    mon_z = z_mon_base + 0.235
    build_crt_monitor_face(mats, (cx, cy, mon_z))

    # Tactile front control buttons + power button ('crt_power_btn') + green LED ('crt_power_led')
    for bi in range(4):
        bx = cx - 0.055 + bi * 0.028
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=18, radius=0.0065, depth=0.010, location=(bx, cy - 0.147, mon_z - 0.144), rotation=(math.radians(90), 0, 0)
        )
        b_obj = bpy.context.active_object
        b_obj.scale = (1.35, 0.85, 1.0)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        set_smooth(b_obj)
        assign_mat(b_obj, beige_dark)

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=24, radius=0.011, depth=0.012, location=(cx + 0.146, cy - 0.146, mon_z - 0.144), rotation=(math.radians(90), 0, 0)
    )
    pwr = bpy.context.active_object
    pwr.name = "crt_power_btn"
    set_smooth(pwr)
    assign_mat(pwr, beige_dark)

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=16, radius=0.0045, depth=0.008, location=(cx + 0.118, cy - 0.147, mon_z - 0.144), rotation=(math.radians(90), 0, 0)
    )
    led = bpy.context.active_object
    led.name = "crt_power_led"
    set_smooth(led)
    assign_mat(led, mats["led_green"])

    # --- C. 3 Project Tapes Stacked Neat & Reachable right beside the PC/Monitor Stack at (0.04, 0.96) ---
    tx, ty = 0.04, 0.96
    for idx in range(3):
        tz = z0 + 0.013 + idx * 0.026
        rot_t = (0, 0, math.radians(-7 + idx * 4))
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(tx, ty, tz), rotation=rot_t)
        tp = bpy.context.active_object
        tp.name = f"project_tape_{idx + 1}"
        tp.scale = (0.146, 0.094, 0.024)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        add_bevel(tp, 0.003, 2)
        assign_mat(tp, mats["tape_black"])

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(tx, ty - 0.0475, tz), rotation=rot_t)
        lb = bpy.context.active_object
        lb.name = f"project_tape_label_{idx + 1}"
        lb.scale = (0.106, 0.003, 0.014)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        assign_mat(lb, mats["tape_label"])

    # --- D. Mechanical Keyboard & Sculpted Ergonomic Mouse placed comfortably in front of the PC Base ---
    kb_x, kb_y = -0.43, 0.69
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(kb_x, kb_y, z0 + 0.012), rotation=(math.radians(6.5), 0, math.radians(-2)))
    kb = bpy.context.active_object
    kb.name = "keyboard_base"
    kb.scale = (0.44, 0.155, 0.022)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(kb, 0.005, 3)
    assign_mat(kb, beige)

    ang_kb = math.radians(-2)
    for r in range(5):
        for c in range(15):
            if r == 4 and 3 <= c <= 9:
                continue
            lx = -0.195 + c * 0.0265
            ly = 0.052 - r * 0.024
            wx = kb_x + lx * math.cos(ang_kb) - ly * math.sin(ang_kb)
            wy = kb_y + lx * math.sin(ang_kb) + ly * math.cos(ang_kb)
            wz = z0 + 0.024 + ly * math.sin(math.radians(6.5))
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(wx, wy, wz), rotation=(math.radians(6.5), 0, ang_kb))
            k_obj = bpy.context.active_object
            k_obj.scale = (0.021, 0.019, 0.010)
            bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
            add_bevel(k_obj, 0.002, 2)
            assign_mat(k_obj, beige_dark if (r == 0 or c in (0, 13, 14)) else mats["paper_cream"])

    # Spacebar
    bpy.ops.mesh.primitive_cube_add(
        size=1.0, location=(kb_x - 0.032, kb_y - 0.044, z0 + 0.019), rotation=(math.radians(6.5), 0, ang_kb)
    )
    sp = bpy.context.active_object
    sp.scale = (0.165, 0.019, 0.010)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(sp, 0.002, 2)
    assign_mat(sp, mats["paper_cream"])

    # Sculpted curved 2-button retro mouse
    make_pillow_mesh(
        "retro_mouse", 0.062, 0.105, 0.032, (-0.09, 0.69, z0 + 0.014), rot=(0, 0, math.radians(-8)), crown=0.25, mat=beige
    )

    # --- E. Sculpted Retro Office Push-Button Telephone + Helical Coiled Cord on Right Side of Desk ---
    ph_x, ph_y = 0.43, 0.96
    ph_ang = math.radians(-15)
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(ph_x, ph_y, z0))
    ph_root = bpy.context.active_object
    ph_root.name = "desk_phone"
    ph_root.rotation_euler = (0, 0, ph_ang)

    # Sloped wedge phone body
    bm = bmesh.new()
    v_pts = [
        (-0.095, -0.105, 0.0),
        (0.095, -0.105, 0.0),
        (0.095, 0.105, 0.0),
        (-0.095, 0.105, 0.0),
        (-0.092, -0.100, 0.028),
        (0.092, -0.100, 0.028),
        (0.090, 0.098, 0.072),
        (-0.090, 0.098, 0.072),
    ]
    bv = [bm.verts.new(p) for p in v_pts]
    for f in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
        bm.faces.new([bv[i] for i in f])
    pm = bpy.data.meshes.new("phone_body")
    bm.to_mesh(pm)
    bm.free()
    pbody = bpy.data.objects.new("phone_body", pm)
    bpy.context.collection.objects.link(pbody)
    add_bevel(pbody, 0.008, 3)
    set_smooth(pbody)
    assign_mat(pbody, beige)
    pbody.parent = ph_root

    # Angled LCD caller-ID screen
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.025, 0.058, 0.064), rotation=(math.radians(13), 0, 0))
    plcd = bpy.context.active_object
    plcd.scale = (0.092, 0.042, 0.005)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    assign_mat(plcd, mats["phone_lcd"])
    plcd.parent = ph_root

    # 4x3 numerical keypad buttons
    for kr in range(4):
        for kc in range(3):
            kx = 0.00 + kc * 0.024
            ky = 0.012 - kr * 0.024
            kz = 0.053 - kr * 0.0055
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(kx, ky, kz), rotation=(math.radians(13), 0, 0))
            kb_btn = bpy.context.active_object
            kb_btn.scale = (0.016, 0.015, 0.008)
            bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
            add_bevel(kb_btn, 0.002, 2)
            assign_mat(kb_btn, beige_dark)
            kb_btn.parent = ph_root

    # Sculpted curved handset in left cradle
    handset_pts = [
        (-0.058, -0.088, 0.052),
        (-0.058, -0.045, 0.068),
        (-0.058, 0.015, 0.078),
        (-0.058, 0.075, 0.082),
    ]
    make_curve_tube("phone_handset_grip", handset_pts, bevel_depth=0.016, mat=beige, parent=ph_root)
    for hy, hz in ((-0.085, 0.046), (0.075, 0.076)):
        make_pillow_mesh(f"phone_ear_{hy:.2f}", 0.052, 0.055, 0.026, (-0.058, hy, hz), crown=0.2, mat=beige, parent=ph_root)

    # Helical coiled phone cord draping slightly over front desk edge!
    coil_pts = []
    steps = 52
    for si in range(steps):
        t = si / (steps - 1)
        # Path from handset (-0.06, -0.09, 0.04) curving forward-right to desk edge (0.03, -0.26, -0.02) and back to base (-0.01, -0.10, 0.02)
        cx_p = -0.055 + math.sin(t * math.pi) * 0.075
        cy_p = -0.095 - math.sin(t * math.pi) * 0.14
        cz_p = 0.038 - math.sin(t * math.pi) * 0.052
        helix_a = t * 14.0 * math.pi * 2.0
        coil_pts.append((cx_p + math.cos(helix_a) * 0.009, cy_p, cz_p + math.sin(helix_a) * 0.009))
    make_curve_tube("phone_coiled_cord", coil_pts, bevel_depth=0.0028, mat=beige, resolution=6, parent=ph_root)

    # --- F. Hanging Over-Ear Studio Headphones on Front-Left Desk Leg ---
    hp_x, hp_y, hp_z = -1.19, 0.545, z0 - 0.038
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(hp_x, hp_y, hp_z))
    hp_root = bpy.context.active_object
    hp_root.name = "desk_headphones"

    # Metal L-hook mounted to desk fascia
    make_curve_tube("hp_hook", [(0, 0.025, 0.005), (0, -0.035, 0.005), (0, -0.040, 0.020)], bevel_depth=0.005, mat=mats["lamp_metal"], parent=hp_root)
    # Curved spring headband arch hanging from hook
    arch_pts = [
        (-0.065, -0.022, -0.095),
        (-0.072, -0.022, -0.035),
        (-0.042, -0.022, 0.002),
        (0.0, -0.022, 0.010),
        (0.042, -0.022, 0.002),
        (0.072, -0.022, -0.035),
        (0.065, -0.022, -0.095),
    ]
    make_curve_tube("hp_headband", arch_pts, bevel_depth=0.010, mat=mats["leather_black"], parent=hp_root)
    # Left & Right Oval Earcups + Plush Torus Earpads
    for side, sx in (("l", -0.048), ("r", 0.048)):
        tilt = math.radians(10 if side == "l" else -10)
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=32, radius=0.044, depth=0.026, location=(sx, -0.022, -0.145), rotation=(0, math.radians(90) + tilt, 0)
        )
        cup = bpy.context.active_object
        cup.scale = (1.18, 0.92, 1.0)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        add_bevel(cup, 0.006, 3)
        set_smooth(cup)
        assign_mat(cup, mats["lamp_metal"])
        cup.parent = hp_root

        # Plush leatherette earpad cushion facing inward
        pad_x = sx + (0.016 if side == "l" else -0.016)
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.035, minor_radius=0.012, major_segments=28, minor_segments=14,
            location=(pad_x, -0.022, -0.145), rotation=(0, math.radians(90) + tilt, 0)
        )
        pad = bpy.context.active_object
        pad.scale = (1.18, 0.92, 1.0)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        set_smooth(pad)
        assign_mat(pad, mats["leather_black"])
        pad.parent = hp_root


def build_glazed_mug(name, loc, mats, rot_z=0.0):
    mx, my, mz = loc
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.038, depth=0.084, location=(mx, my, mz + 0.042))
    mug = bpy.context.active_object
    mug.name = name
    set_smooth(mug)
    add_bevel(mug, 0.004, 3)
    assign_mat(mug, mats["ceramic_cup"])

    # Dark coffee surface inside rim
    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.033, depth=0.004, location=(mx, my, mz + 0.076))
    cf = bpy.context.active_object
    assign_mat(cf, mats["coffee_dark"])

    # Curved ear handle
    ca, sa = math.cos(rot_z), math.sin(rot_z)
    h_pts = [
        (mx + ca * 0.035, my + sa * 0.035, mz + 0.066),
        (mx + ca * 0.060, my + sa * 0.060, mz + 0.058),
        (mx + ca * 0.060, my + sa * 0.060, mz + 0.028),
        (mx + ca * 0.035, my + sa * 0.035, mz + 0.020),
    ]
    make_curve_tube(f"{name}_handle", h_pts, bevel_depth=0.0055, mat=mats["ceramic_cup"])


def build_foreground_open_door(mats):
    """Left foreground open wooden bedroom door + lathed polished brass round doorknob framing the left camera edge."""
    dx, dy = -1.98, -2.28
    ang = math.radians(15)
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(dx, dy, 0.0))
    door_root = bpy.context.active_object
    door_root.name = "door_foreground"
    door_root.rotation_euler = (0, 0, ang)

    # Door slab (width along Y: 0.78m, thickness 0.046m, height 2.15m)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0.36, 1.075))
    slab = bpy.context.active_object
    slab.name = "door_slab"
    slab.scale = (0.046, 0.78, 2.15)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(slab, 0.003, 2)
    apply_box_uv(slab, tex_scale=0.9)
    assign_mat(slab, mats["door_wood"])
    slab.parent = door_root

    # Molded raised panels on room-facing side (+X)
    for pz, ph in ((0.48, 0.62), (1.38, 0.82)):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.024, 0.36, pz))
        pnl = bpy.context.active_object
        pnl.scale = (0.012, 0.54, ph)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        add_bevel(pnl, 0.008, 3)
        apply_box_uv(pnl, tex_scale=0.9)
        assign_mat(pnl, mats["door_wood"])
        pnl.parent = door_root

    # Lathed polished brass doorknob & escutcheon plate on leading edge (y = 0.66, z = 0.92)
    ky, kz = 0.65, 0.91
    for side_s in (-1, 1):
        # Escutcheon rose plate
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=32, radius=0.032, depth=0.010, location=(side_s * 0.027, ky, kz), rotation=(0, math.radians(90), 0)
        )
        rose = bpy.context.active_object
        add_bevel(rose, 0.003, 2)
        set_smooth(rose)
        assign_mat(rose, mats["brass_metal"])
        rose.parent = door_root

        # Neck spindle
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=24, radius=0.012, depth=0.032, location=(side_s * 0.042, ky, kz), rotation=(0, math.radians(90), 0)
        )
        spn = bpy.context.active_object
        set_smooth(spn)
        assign_mat(spn, mats["brass_metal"])
        spn.parent = door_root

        # Round flattened brass bulb knob
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=32, ring_count=20, radius=0.030, location=(side_s * 0.066, ky, kz)
        )
        knob = bpy.context.active_object
        knob.scale = (0.82, 1.0, 1.0)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        set_smooth(knob)
        assign_mat(knob, mats["brass_metal"])
        knob.parent = door_root


def build_hifi_cd_record_player(mats, loc=(-1.52, 0.89, 0.849), rot_z_deg=-24.0):
    """High-craft vintage Hi-Fi top-loading CD & Record Player with walnut/aluminum plinth, optical disc platter, S-tonearm, glowing amber OLED track display ('cd_display_glow'), tactile buttons, knurled volume knob & propped clear acrylic dust cover."""
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=loc)
    root = bpy.context.active_object
    root.name = "cd_record_player_root"
    root.rotation_euler = (0, 0, math.radians(rot_z_deg))

    walnut = mats["bookcase_wood"]
    silver = mats["cd_silver"]
    chrome = mats["chrome_metal"]
    dark = mats["tape_black"]

    # 1. Four Chrome & Rubber Isolation Feet
    for fx in (-0.145, 0.145):
        for fy in (-0.110, 0.110):
            bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.018, depth=0.012, location=(fx, fy, 0.006))
            ft = bpy.context.active_object
            set_smooth(ft)
            assign_mat(ft, chrome)
            ft.parent = root

    # 2. Solid Oiled Walnut Wood Plinth + Brushed Champagne-Silver Top Deck Plate
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.036))
    plinth = bpy.context.active_object
    plinth.name = "cd_player_body"
    plinth.scale = (0.355, 0.280, 0.050)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(plinth, 0.006, 3)
    apply_box_uv(plinth, tex_scale=1.1)
    assign_mat(plinth, walnut)
    plinth.parent = root

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.063))
    deck = bpy.context.active_object
    deck.name = "cd_player_deck"
    deck.scale = (0.338, 0.264, 0.007)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(deck, 0.003, 2)
    assign_mat(deck, silver)
    deck.parent = root

    # 3. Machined Aluminum Platter + Velvet Mat + Gleaming Optical CD Disc ('cd_disc') + Chrome Spindle
    px_d, py_d = -0.035, 0.005
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.102, depth=0.010, location=(px_d, py_d, 0.070))
    plat = bpy.context.active_object
    set_smooth(plat)
    add_bevel(plat, 0.002, 2)
    assign_mat(plat, silver)
    plat.parent = root

    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.094, depth=0.003, location=(px_d, py_d, 0.076))
    pmat = bpy.context.active_object
    set_smooth(pmat)
    assign_mat(pmat, dark)
    pmat.parent = root

    # Optical iridescent CD / mini-vinyl disc on spindle
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.064, depth=0.002, location=(px_d, py_d, 0.0785))
    disc = bpy.context.active_object
    disc.name = "cd_disc"
    set_smooth(disc)
    assign_mat(disc, mats["cd_disc_iridescent"])
    disc.parent = root

    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.020, depth=0.0026, location=(px_d, py_d, 0.079))
    lbl = bpy.context.active_object
    set_smooth(lbl)
    assign_mat(lbl, mats["car_red"])
    lbl.parent = root

    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.005, depth=0.014, location=(px_d, py_d, 0.083))
    spn = bpy.context.active_object
    set_smooth(spn)
    assign_mat(spn, chrome)
    spn.parent = root

    # 4. Precision S-Curved Chrome Tonearm / Optical Pickup Arm
    ax, ay = 0.112, 0.078
    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.020, depth=0.022, location=(ax, ay, 0.076))
    gimbal = bpy.context.active_object
    set_smooth(gimbal)
    add_bevel(gimbal, 0.003, 2)
    assign_mat(gimbal, dark)
    gimbal.parent = root

    # Counterweight
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=24, radius=0.011, depth=0.022, location=(ax + 0.010, ay + 0.028, 0.088), rotation=(math.radians(90), 0, math.radians(-18))
    )
    cw = bpy.context.active_object
    set_smooth(cw)
    assign_mat(cw, chrome)
    cw.parent = root

    # S-curved tonearm tube poised over disc track
    arm_pts = [
        (ax + 0.006, ay + 0.018, 0.088),
        (ax, ay, 0.089),
        (ax - 0.012, ay - 0.055, 0.089),
        (ax - 0.004, ay - 0.105, 0.087),
        (ax - 0.048, ay - 0.132, 0.084),
    ]
    make_curve_tube("cd_tonearm", arm_pts, bevel_depth=0.0032, mat=chrome, parent=root)

    # Headshell cartridge
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(ax - 0.056, ay - 0.136, 0.083), rotation=(0, 0, math.radians(38)))
    hs = bpy.context.active_object
    hs.scale = (0.024, 0.013, 0.008)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(hs, 0.0015, 2)
    assign_mat(hs, dark)
    hs.parent = root

    # Top-right tactile rotary speed/volume knob & power button
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.016, depth=0.015, location=(0.128, -0.085, 0.074))
    vknob = bpy.context.active_object
    set_smooth(vknob)
    add_bevel(vknob, 0.002, 2)
    assign_mat(vknob, chrome)
    vknob.parent = root

    # 5. Front Fascia: Recessed OLED Track Display ('cd_display_glow'), Tactile Transport Buttons & Power LED
    fy_front = -0.141
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-0.055, fy_front, 0.038))
    dbezel = bpy.context.active_object
    dbezel.scale = (0.102, 0.006, 0.024)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_bevel(dbezel, 0.002, 2)
    assign_mat(dbezel, dark)
    dbezel.parent = root

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-0.055, fy_front - 0.002, 0.038))
    dglow = bpy.context.active_object
    dglow.name = "cd_display_glow"
    dglow.scale = (0.090, 0.004, 0.017)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    assign_mat(dglow, mats["cd_amber_glow"])
    dglow.parent = root

    for bi in range(4):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=20, radius=0.0065, depth=0.008, location=(0.032 + bi * 0.022, fy_front - 0.002, 0.038), rotation=(math.radians(90), 0, 0)
        )
        tbtn = bpy.context.active_object
        set_smooth(tbtn)
        assign_mat(tbtn, chrome)
        tbtn.parent = root

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=16, radius=0.0035, depth=0.006, location=(-0.132, fy_front - 0.002, 0.038), rotation=(math.radians(90), 0, 0)
    )
    cled = bpy.context.active_object
    set_smooth(cled)
    assign_mat(cled, mats["led_green"])
    cled.parent = root

    # 6. Hinged Smoked-Clear Acrylic Dust Cover propped open at 26° ('cd_dust_cover')
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(0, 0.132, 0.067))
    hinge_pivot = bpy.context.active_object
    hinge_pivot.name = "cd_lid_hinge"
    hinge_pivot.rotation_euler = (math.radians(26), 0, 0)
    hinge_pivot.parent = root

    # Build open-bottom clear acrylic hood box via bmesh (top + 4 thin side skirts)
    bm = bmesh.new()
    hw, hd, lh = 0.170, 0.264, 0.042
    # y goes from 0 (rear hinge) to -hd (front lip)
    top_v = [
        bm.verts.new((-hw, 0.0, lh)),
        bm.verts.new((hw, 0.0, lh)),
        bm.verts.new((hw, -hd, lh)),
        bm.verts.new((-hw, -hd, lh)),
    ]
    bot_v = [
        bm.verts.new((-hw, 0.0, 0.0)),
        bm.verts.new((hw, 0.0, 0.0)),
        bm.verts.new((hw, -hd, 0.0)),
        bm.verts.new((-hw, -hd, 0.0)),
    ]
    bm.faces.new(top_v)
    for k in range(4):
        kn = (k + 1) % 4
        bm.faces.new((top_v[kn], top_v[k], bot_v[k], bot_v[kn]))
    lid_mesh = bpy.data.meshes.new("cd_dust_cover")
    bm.to_mesh(lid_mesh)
    bm.free()

    lid = bpy.data.objects.new("cd_dust_cover", lid_mesh)
    bpy.context.collection.objects.link(lid)
    lid.modifiers.new("Solidify", "SOLIDIFY").thickness = 0.003
    add_bevel(lid, 0.003, 2)
    set_smooth(lid)
    assign_mat(lid, mats["glass_clear"])
    lid.parent = hinge_pivot
    return root


def build_artisan_flower_pot(mats, loc=(-0.79, 1.07, 0.76)):
    """Lathed fluted glazed ceramic flower pot + matching terracotta/ceramic drip saucer + dark potting soil mound ready for blooming flowers."""
    px, py, pz = loc

    # 1. Glazed Ceramic Drip Saucer
    bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=0.082, depth=0.014, location=(px, py, pz + 0.007))
    saucer = bpy.context.active_object
    saucer.name = "flower_pot_saucer"
    set_smooth(saucer)
    add_bevel(saucer, 0.004, 3)
    assign_mat(saucer, mats["planter_terracotta_rim"])

    # 2. Lathed Fluted Glazed Ceramic Flower Pot (curved belly + rolled rim + subtle vertical fluting ribs)
    bm = bmesh.new()
    rings_spec = [
        (0.010, 0.056),
        (0.035, 0.068),
        (0.075, 0.078),
        (0.115, 0.076),
        (0.138, 0.073),
        (0.146, 0.078),  # Rolled lip
        (0.146, 0.068),  # Inner rim
        (0.122, 0.066),  # Inner throat down to soil
    ]
    n_seg = 48
    ring_verts = []
    for rz, r_base in rings_spec:
        ring = []
        for si in range(n_seg):
            ang = (si / n_seg) * math.pi * 2.0
            # Gentle 24-rib artisan ceramic fluting on outer belly
            flute = math.cos(si * 24 * math.pi * 2.0 / n_seg) * (0.0016 if 0.02 < rz < 0.135 else 0.0004)
            rr = r_base + flute
            ring.append(bm.verts.new((math.cos(ang) * rr, math.sin(ang) * rr, rz)))
        ring_verts.append(ring)

    for ri in range(len(ring_verts) - 1):
        r0, r1 = ring_verts[ri], ring_verts[ri + 1]
        for si in range(n_seg):
            sn = (si + 1) % n_seg
            bm.faces.new((r0[si], r0[sn], r1[sn], r1[si]))
    bm.faces.new(ring_verts[0][::-1])

    pot_mesh = bpy.data.meshes.new("desk_flower_pot")
    bm.to_mesh(pot_mesh)
    bm.free()

    pot = bpy.data.objects.new("desk_flower_pot", pot_mesh)
    pot.location = (px, py, pz)
    bpy.context.collection.objects.link(pot)
    set_smooth(pot)
    assign_mat(pot, mats["planter_glaze"])

    # 3. Domed Dark Organic Potting Soil Mound inside Pot
    bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=14, radius=0.067, location=(px, py, pz + 0.126))
    soil = bpy.context.active_object
    soil.name = "flower_pot_soil"
    soil.scale = (1.0, 1.0, 0.24)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    set_smooth(soil)
    assign_mat(soil, mats["potting_soil"])
    return pot
