"""Export manual edits made in blender/desk_scene.blend directly to public/models/desk_scene.glb without overwriting desk_scene.blend."""
import bpy
import os

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
OUT_GLB = os.path.join(PROJECT_DIR, "public", "models", "desk_scene.glb")


def main():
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
    print(f"[export_blend] Synced desk_scene.blend -> {OUT_GLB}")


if __name__ == "__main__":
    main()
