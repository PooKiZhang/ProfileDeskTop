import json
import os
import subprocess

BASE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", "polyhaven")


def curl_get_json(url: str) -> dict:
    out = subprocess.check_output(
        ["curl", "-sL", "--retry", "3", "--max-time", "20", "-A", "DeskPortfolio/1.0", url]
    )
    return json.loads(out.decode("utf-8"))


def download_file(url: str, dest: str) -> None:
    if os.path.exists(dest) and os.path.getsize(dest) > 100:
        return
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    subprocess.check_call(
        ["curl", "-sL", "--retry", "3", "--max-time", "60", "-A", "DeskPortfolio/1.0", "-o", dest, url]
    )


def download_model_gltf(asset_id: str, res: str = "1k") -> str:
    out_dir = os.path.join(BASE_DIR, "models", asset_id)
    gltf_path = os.path.join(out_dir, f"{asset_id}_{res}.gltf")
    if os.path.exists(gltf_path) and os.path.getsize(gltf_path) > 100:
        print(f"[polyhaven] Cached model: {asset_id}")
        return gltf_path

    data = curl_get_json(f"https://api.polyhaven.com/files/{asset_id}")
    entry = data["gltf"][res]["gltf"]
    download_file(entry["url"], gltf_path)
    for rel_path, info in entry.get("include", {}).items():
        download_file(info["url"], os.path.join(out_dir, rel_path))
    print(f"[polyhaven] Downloaded model: {asset_id}")
    return gltf_path


def download_pbr_texture(asset_id: str, res: str = "1k") -> dict:
    out_dir = os.path.join(BASE_DIR, "textures", asset_id)
    os.makedirs(out_dir, exist_ok=True)
    data = curl_get_json(f"https://api.polyhaven.com/files/{asset_id}")

    result = {}
    for map_key in ("Diffuse", "col_1", "Rough", "nor_gl"):
        if map_key not in data:
            continue
        res_block = data[map_key].get(res) or next(iter(data[map_key].values()))
        fmt_info = res_block.get("jpg") or res_block.get("png") or next(iter(res_block.values()))
        ext = "jpg" if "jpg" in res_block else "png"
        dest = os.path.join(out_dir, f"{asset_id}_{map_key}_{res}.{ext}")
        download_file(fmt_info["url"], dest)
        result[map_key] = dest
    print(f"[polyhaven] Downloaded PBR texture: {asset_id} -> {list(result.keys())}")
    return result


if __name__ == "__main__":
    models = [
        "desk_lamp_arm_01",
        "potted_plant_01",
        "potted_plant_02",
        "book_encyclopedia_set_01",
        "decorative_book_set_01",
        "binder_notebook",
        "screwdrivers_02",
        "wooden_crate_01",
    ]
    for m in models:
        try:
            download_model_gltf(m, "1k")
        except Exception as exc:
            print(f"[WARN] model {m}: {exc}")

    textures = [
        "plank_flooring_04",
        "american_walnut_veneer",
        "velour_velvet",
        "denim_fabric_03",
        "painted_plaster_wall",
    ]
    for t in textures:
        try:
            download_pbr_texture(t, "1k")
        except Exception as exc:
            print(f"[WARN] texture {t}: {exc}")
