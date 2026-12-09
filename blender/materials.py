import bpy
import os

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
PUBLIC_TEX_DIR = os.path.join(PROJECT_DIR, "public", "textures")
PH_TEX_DIR = os.path.join(SCRIPT_DIR, "assets", "polyhaven", "textures")


def clear_materials():
    for mat in list(bpy.data.materials):
        bpy.data.materials.remove(mat)


def load_packed_image(path: str, non_color: bool = False):
    if not path or not os.path.exists(path):
        return None
    img = bpy.data.images.load(path, check_existing=True)
    if non_color and hasattr(img, "colorspace_settings"):
        img.colorspace_settings.name = "Non-Color"
    img.pack()
    return img


def find_ph_map(asset_id: str, prefix: str):
    folder = os.path.join(PH_TEX_DIR, asset_id)
    if not os.path.isdir(folder):
        return None
    for fname in os.listdir(folder):
        if f"_{prefix}_" in fname:
            return os.path.join(folder, fname)
    return None


def make_pbr_mat(
    name,
    color,
    roughness=0.5,
    metallic=0.0,
    coat=0.0,
    emission=None,
    emission_strength=0.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def make_textured_pbr_mat(
    name: str,
    albedo_path: str,
    rough_path: str = None,
    normal_path: str = None,
    tint=(1.0, 1.0, 1.0),
    roughness=0.42,
    metallic=0.0,
    coat=0.0,
    normal_strength=0.65,
    bump_from_albedo=0.0,
):
    """glTF-native PBR material: directly connects Image Texture -> Base Color / Roughness / Normal Map so Three.js receives crisp full-resolution tiled textures without Smart-UV blur."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = nodes.get("Principled BSDF")

    bsdf.inputs["Base Color"].default_value = (*tint, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.25

    albedo_img = load_packed_image(albedo_path, non_color=False)
    if albedo_img:
        tex_node = nodes.new("ShaderNodeTexImage")
        tex_node.image = albedo_img
        if tint != (1.0, 1.0, 1.0):
            # Tint image pixel data copy directly so glTF exporter keeps a pure ImageTexture on Base Color!
            tinted = albedo_img.copy()
            tinted.name = f"{name}_tinted_tex"
            px = list(tinted.pixels)
            r_m, g_m, b_m = tint
            for i in range(0, len(px), 4):
                px[i] = min(1.0, px[i] * r_m)
                px[i + 1] = min(1.0, px[i + 1] * g_m)
                px[i + 2] = min(1.0, px[i + 2] * b_m)
            tinted.pixels[:] = px
            tinted.pack()
            tex_node.image = tinted
        links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])

    rough_img = load_packed_image(rough_path, non_color=True)
    if rough_img:
        r_node = nodes.new("ShaderNodeTexImage")
        r_node.image = rough_img
        links.new(r_node.outputs["Color"], bsdf.inputs["Roughness"])

    nor_img = load_packed_image(normal_path, non_color=True)
    if nor_img:
        n_tex = nodes.new("ShaderNodeTexImage")
        n_tex.image = nor_img
        n_map = nodes.new("ShaderNodeNormalMap")
        n_map.inputs["Strength"].default_value = normal_strength
        links.new(n_tex.outputs["Color"], n_map.inputs["Color"])
        links.new(n_map.outputs["Normal"], bsdf.inputs["Normal"])
    elif albedo_img and bump_from_albedo > 0:
        b_tex = nodes.new("ShaderNodeTexImage")
        b_tex.image = albedo_img
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_from_albedo
        bump.inputs["Distance"].default_value = 0.002
        links.new(b_tex.outputs["Color"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def make_glass_mat(name, tint=(0.94, 0.98, 1.0), roughness=0.04, alpha=0.16):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*tint, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = 1.49
    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"
    if hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"
    return mat


def build_material_library():
    clear_materials()
    mats = {}

    # 1. Wood Floor: Poly Haven plank_flooring_04 (if downloaded) or 2048px hardwood_floor.jpg
    ph_floor_diff = find_ph_map("plank_flooring_04", "Diffuse") or find_ph_map("plank_flooring_04", "col_1")
    ph_floor_rough = find_ph_map("plank_flooring_04", "Rough")
    ph_floor_nor = find_ph_map("plank_flooring_04", "nor_gl")
    # User-provided light natural oak plank texture (458x1024, planks run vertically)
    floor_albedo = os.path.join(PUBLIC_TEX_DIR, "light_oak_floor.jpg")
    if not os.path.exists(floor_albedo):
        floor_albedo = os.path.join(PUBLIC_TEX_DIR, "hardwood_floor.jpg")
    mats["floor_wood"] = make_textured_pbr_mat(
        "floor_wood",
        albedo_path=floor_albedo if os.path.exists(floor_albedo) else ph_floor_diff,
        rough_path=None,
        normal_path=None,
        roughness=0.52,
        coat=0.06,
    )

    # 2. Rich Warm Oiled Walnut Wood Furniture (using crisp high-contrast walnut grain +Poly Haven walnut normal/roughness)
    ph_walnut_rough = find_ph_map("american_walnut_veneer", "Rough")
    ph_walnut_nor = find_ph_map("american_walnut_veneer", "nor_gl")
    rich_walnut = os.path.join(PUBLIC_TEX_DIR, "walnut_wood.jpg")

    mats["desk_wood"] = make_textured_pbr_mat(
        "desk_wood",
        albedo_path=rich_walnut,
        rough_path=ph_walnut_rough,
        normal_path=ph_walnut_nor,
        tint=(0.88, 0.66, 0.46),
        roughness=0.28,
        coat=0.26,
        normal_strength=0.45,
        bump_from_albedo=0.04,
    )
    mats["window_wood"] = make_textured_pbr_mat(
        "window_wood",
        albedo_path=rich_walnut,
        rough_path=ph_walnut_rough,
        normal_path=ph_walnut_nor,
        tint=(0.62, 0.43, 0.28),
        roughness=0.36,
        coat=0.14,
        normal_strength=0.45,
    )
    mats["bookcase_wood"] = make_textured_pbr_mat(
        "bookcase_wood",
        albedo_path=rich_walnut,
        rough_path=ph_walnut_rough,
        normal_path=ph_walnut_nor,
        tint=(0.56, 0.37, 0.23),
        roughness=0.38,
        coat=0.14,
        normal_strength=0.48,
    )
    mats["door_wood"] = make_textured_pbr_mat(
        "door_wood",
        albedo_path=rich_walnut,
        rough_path=ph_walnut_rough,
        normal_path=ph_walnut_nor,
        tint=(0.76, 0.52, 0.34),
        roughness=0.32,
        coat=0.20,
        normal_strength=0.45,
    )

    # 3. Warm Apricot-Cream Plaster Wall with subtle real plaster normal map
    ph_plaster_nor = find_ph_map("painted_plaster_wall", "nor_gl")
    ph_plaster_rough = find_ph_map("painted_plaster_wall", "Rough")
    mats["wall_plaster"] = make_textured_pbr_mat(
        "wall_plaster",
        albedo_path=None,
        rough_path=ph_plaster_rough,
        normal_path=ph_plaster_nor,
        tint=(0.85, 0.75, 0.63),
        roughness=0.88,
        normal_strength=0.35,
    )
    mats["ceiling_white"] = make_pbr_mat("ceiling_white", (0.90, 0.86, 0.80), roughness=0.92)
    mats["baseboard_cream"] = make_pbr_mat("baseboard_cream", (0.88, 0.84, 0.77), roughness=0.58)

    # 4. Perforated Pegboard, Corkboard, Persian Rug, Olive Corduroy, Navy Fabric & Throw Blanket
    mats["pegboard_mat"] = make_textured_pbr_mat(
        "pegboard_mat",
        albedo_path=os.path.join(PUBLIC_TEX_DIR, "pegboard_holes.jpg"),
        roughness=0.76,
        bump_from_albedo=0.08,
    )
    mats["cork_board"] = make_pbr_mat("cork_board", (0.58, 0.41, 0.25), roughness=0.88)
    mats["blueprint_paper"] = make_textured_pbr_mat(
        "blueprint_paper",
        albedo_path=os.path.join(PUBLIC_TEX_DIR, "corkboard_blueprint.jpg"),
        roughness=0.82,
    )
    mats["wall_art_mat"] = make_textured_pbr_mat(
        "wall_art_mat",
        albedo_path=os.path.join(PUBLIC_TEX_DIR, "wall_painting.jpg"),
        roughness=0.74,
    )
    mats["window_backdrop_mat"] = make_textured_pbr_mat(
        "window_backdrop_mat",
        albedo_path=os.path.join(PUBLIC_TEX_DIR, "window_landscape_night.jpg"),
        roughness=0.95,
    )
    mats["sticky_yellow"] = make_pbr_mat("sticky_yellow", (0.93, 0.84, 0.44), roughness=0.82)

    mats["rug_mat"] = make_textured_pbr_mat(
        "rug_mat",
        albedo_path=os.path.join(PUBLIC_TEX_DIR, "persian_rug.jpg"),
        roughness=0.94,
        bump_from_albedo=0.06,
    )

    ph_velvet_nor = find_ph_map("velour_velvet", "nor_gl")
    ph_velvet_rough = find_ph_map("velour_velvet", "Rough")
    mats["sofa_olive"] = make_textured_pbr_mat(
        "sofa_olive",
        albedo_path=os.path.join(PUBLIC_TEX_DIR, "olive_corduroy.jpg"),
        rough_path=ph_velvet_rough,
        normal_path=ph_velvet_nor,
        roughness=0.88,
        normal_strength=0.55,
    )

    mats["blanket_mat"] = make_textured_pbr_mat(
        "blanket_mat",
        albedo_path=os.path.join(PUBLIC_TEX_DIR, "throw_blanket.jpg"),
        rough_path=ph_velvet_rough,
        normal_path=ph_velvet_nor,
        roughness=0.90,
        normal_strength=0.45,
    )

    ph_denim_diff = find_ph_map("denim_fabric_03", "Diffuse") or find_ph_map("denim_fabric_03", "col_1")
    ph_denim_nor = find_ph_map("denim_fabric_03", "nor_gl")
    mats["chair_fabric"] = make_textured_pbr_mat(
        "chair_fabric",
        albedo_path=ph_denim_diff,
        rough_path=None,
        normal_path=ph_denim_nor,
        tint=(0.30, 0.33, 0.43),
        roughness=0.93,
        normal_strength=0.75,
    )
    mats["chair_plastic"] = make_pbr_mat("chair_plastic", (0.12, 0.125, 0.135), roughness=0.52)
    mats["chair_metal"] = make_pbr_mat("chair_metal", (0.07, 0.07, 0.078), roughness=0.32, metallic=0.82)

    # 5. Metals, Lamps & Electronics
    mats["lamp_metal"] = make_pbr_mat("lamp_metal", (0.07, 0.07, 0.075), roughness=0.32, metallic=0.86, coat=0.08)
    mats["chrome_metal"] = make_pbr_mat("chrome_metal", (0.78, 0.79, 0.81), roughness=0.16, metallic=0.96)
    mats["brass_metal"] = make_pbr_mat("brass_metal", (0.76, 0.58, 0.28), roughness=0.20, metallic=0.95)
    mats["copper_wire"] = make_pbr_mat("copper_wire", (0.72, 0.34, 0.16), roughness=0.34, metallic=0.65)
    mats["lamp_bulb"] = make_pbr_mat(
        "lamp_bulb", (1.0, 0.94, 0.80), roughness=0.18, emission=(1.0, 0.82, 0.50), emission_strength=14.0
    )
    mats["floor_shade"] = make_pbr_mat(
        "floor_shade", (0.95, 0.85, 0.66), roughness=0.78, emission=(1.0, 0.76, 0.42), emission_strength=2.1
    )

    mats["retro_beige"] = make_pbr_mat("retro_beige", (0.72, 0.68, 0.60), roughness=0.42, coat=0.06)
    mats["retro_beige_dark"] = make_pbr_mat("retro_beige_dark", (0.52, 0.48, 0.41), roughness=0.50)
    mats["mac_cream"] = make_pbr_mat("mac_cream", (0.76, 0.70, 0.56), roughness=0.40, coat=0.06)
    mats["crt_bezel_inner"] = make_pbr_mat("crt_bezel_inner", (0.28, 0.26, 0.23), roughness=0.48)
    mats["crt_glass"] = make_pbr_mat("crt_glass", (0.03, 0.04, 0.045), roughness=0.08, metallic=0.04, coat=0.80)
    mats["cd_silver"] = make_pbr_mat("cd_silver", (0.64, 0.63, 0.61), roughness=0.38, metallic=0.55)
    mats["speaker_mesh"] = make_pbr_mat("speaker_mesh", (0.18, 0.18, 0.19), roughness=0.72, metallic=0.25)
    mats["tape_black"] = make_pbr_mat("tape_black", (0.07, 0.07, 0.075), roughness=0.38)
    mats["leather_black"] = make_pbr_mat("leather_black", (0.06, 0.058, 0.06), roughness=0.44, coat=0.12)
    mats["tape_label"] = make_pbr_mat("tape_label", (0.91, 0.86, 0.76), roughness=0.76)
    mats["phone_lcd"] = make_pbr_mat("phone_lcd", (0.42, 0.50, 0.38), roughness=0.22)
    mats["led_green"] = make_pbr_mat("led_green", (0.18, 0.95, 0.38), roughness=0.2, emission=(0.2, 1.0, 0.4), emission_strength=7.0)
    mats["led_cd_green"] = make_pbr_mat("led_cd_green", (0.25, 0.88, 0.45), roughness=0.2, emission=(0.25, 0.92, 0.45), emission_strength=4.5)

    # 6. Props, Stationery, Plants & Books
    mats["paper_cream"] = make_pbr_mat("paper_cream", (0.94, 0.90, 0.81), roughness=0.80)
    mats["notebook_cover"] = make_pbr_mat("notebook_cover", (0.34, 0.22, 0.14), roughness=0.68)
    mats["pencil_yellow"] = make_pbr_mat("pencil_yellow", (0.86, 0.64, 0.16), roughness=0.42)
    mats["ceramic_cup"] = make_pbr_mat("ceramic_cup", (0.78, 0.71, 0.62), roughness=0.24, coat=0.55)
    mats["coffee_dark"] = make_pbr_mat("coffee_dark", (0.11, 0.06, 0.03), roughness=0.10, coat=0.85)
    mats["storage_charcoal"] = make_pbr_mat("storage_charcoal", (0.20, 0.205, 0.215), roughness=0.68)
    mats["storage_fabric"] = make_pbr_mat("storage_fabric", (0.28, 0.28, 0.29), roughness=0.90)
    mats["car_white"] = make_pbr_mat("car_white", (0.92, 0.93, 0.95), roughness=0.16, coat=0.75)
    mats["car_blue"] = make_pbr_mat("car_blue", (0.07, 0.28, 0.76), roughness=0.18, coat=0.70)
    mats["car_red"] = make_pbr_mat("car_red", (0.80, 0.11, 0.09), roughness=0.18, coat=0.70)
    mats["tire_rubber"] = make_pbr_mat("tire_rubber", (0.05, 0.05, 0.055), roughness=0.78)
    mats["pothos_leaf"] = make_pbr_mat("pothos_leaf", (0.15, 0.34, 0.09), roughness=0.38, coat=0.22)
    mats["pothos_stem"] = make_pbr_mat("pothos_stem", (0.18, 0.30, 0.10), roughness=0.55)
    mats["pot_ceramic"] = make_pbr_mat("pot_ceramic", (0.76, 0.70, 0.60), roughness=0.52, coat=0.25)
    mats["planter_glaze"] = make_pbr_mat("planter_glaze", (0.84, 0.80, 0.72), roughness=0.20, coat=0.68)
    mats["planter_terracotta_rim"] = make_pbr_mat("planter_terracotta_rim", (0.64, 0.39, 0.25), roughness=0.58)
    mats["potting_soil"] = make_pbr_mat("potting_soil", (0.09, 0.06, 0.04), roughness=0.95)
    mats["cd_disc_iridescent"] = make_pbr_mat("cd_disc_iridescent", (0.82, 0.86, 0.90), roughness=0.10, metallic=0.96, coat=0.90)
    mats["cd_amber_glow"] = make_pbr_mat("cd_amber_glow", (0.12, 0.08, 0.04), roughness=0.18, emission=(1.0, 0.58, 0.14), emission_strength=2.2)
    mats["glass_clear"] = make_glass_mat("glass_clear", (0.95, 0.98, 1.0), roughness=0.04, alpha=0.22)
    mats["window_glass"] = make_glass_mat("window_glass", (0.96, 0.99, 1.0), roughness=0.03, alpha=0.07)

    # Rich book palette
    mats["book_1"] = make_pbr_mat("book_1", (0.44, 0.15, 0.12), roughness=0.68)
    mats["book_2"] = make_pbr_mat("book_2", (0.14, 0.25, 0.36), roughness=0.68)
    mats["book_3"] = make_pbr_mat("book_3", (0.62, 0.49, 0.30), roughness=0.70)
    mats["book_4"] = make_pbr_mat("book_4", (0.18, 0.31, 0.22), roughness=0.68)
    mats["book_5"] = make_pbr_mat("book_5", (0.80, 0.76, 0.67), roughness=0.74)
    mats["book_6"] = make_pbr_mat("book_6", (0.24, 0.20, 0.18), roughness=0.66)
    return mats
