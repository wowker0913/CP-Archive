from __future__ import annotations

import re
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
DATA_FILE = ROOT / "data" / "site-data.js"
HOME_SOURCE = ROOT / "images" / "couple.jpg"
THUMB_SIZE = (320, 416)
WEBP_QUALITY = 80


def save_webp(source: Path, destination: Path, *, width: int | None = None, height: int | None = None, quality: int = WEBP_QUALITY) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as original:
        image = ImageOps.exif_transpose(original)
        if image.mode not in ("RGB", "RGBA"):
            image = image.convert("RGB")
        bounds = (width or image.width, height or image.height)
        image.thumbnail(bounds, Image.Resampling.LANCZOS)
        options = {"format": "WEBP", "quality": quality, "method": 6}
        if image.info.get("icc_profile"):
            options["icc_profile"] = image.info["icc_profile"]
        image.save(destination, **options)


def main() -> None:
    data_bytes = DATA_FILE.read_bytes()
    data_text = data_bytes.decode("utf-8")
    source_pattern = re.compile(r'(?P<before>\{\s*src:\s*["\'](?P<src>images/timeline/[^"\']+)["\'])(?P<tail>[^{}\n]*\})')
    written = 0
    updated_text = data_text

    def add_thumb(match: re.Match[str]) -> str:
        nonlocal written
        source_rel = match.group("src")
        source = ROOT / Path(source_rel)
        if not source.is_file():
            return match.group(0)
        relative = Path(source_rel).relative_to("images/timeline")
        thumb_rel = (Path("images/timeline/thumbs") / relative).with_suffix(".webp").as_posix()
        thumb = ROOT / Path(thumb_rel)
        save_webp(source, thumb, width=THUMB_SIZE[0], height=THUMB_SIZE[1])
        written += 1
        before, tail = match.group("before"), match.group("tail")
        if re.search(r"\bthumb\s*:", tail):
            return match.group(0)
        return before + ", thumb: \"" + thumb_rel + "\"" + tail

    updated_text = source_pattern.sub(add_thumb, updated_text)
    if updated_text != data_text:
        DATA_FILE.write_bytes(updated_text.encode("utf-8"))

    for width in (640, 1280):
        destination = ROOT / "images" / f"couple-{width}.webp"
        save_webp(HOME_SOURCE, destination, width=width, quality=90)

    home_original = HOME_SOURCE.stat().st_size
    home_outputs = [(ROOT / "images" / f"couple-{width}.webp").stat().st_size for width in (640, 1280)]
    print(f"Generated/updated {written} timeline thumbnails.")
    print(f"Home source: {home_original / 1024:.0f} KiB; WebP 640: {home_outputs[0] / 1024:.0f} KiB; WebP 1280: {home_outputs[1] / 1024:.0f} KiB.")
    print("Original images are left untouched.")


if __name__ == "__main__":
    main()