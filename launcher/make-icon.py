import io
import os
import struct
from PIL import Image, ImageDraw

def draw_icon(size: int) -> Image.Image:
    # Draw at 4x supersampling for crisp anti-aliased edges
    s = max(size * 4, 256)
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded square gradient background (indigo #2563eb -> violet #7c3aed)
    pad = int(s * 0.06)
    radius = int(s * 0.22)
    mask = Image.new("L", (s, s), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.rounded_rectangle([pad, pad, s - pad, s - pad], radius=radius, fill=255)

    grad = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(grad)
    for y in range(s):
        t = y / max(1, s - 1)
        r = int(37 + (124 - 37) * t)
        g = int(99 + (58 - 99) * t)
        b = int(235 + (237 - 235) * t)
        gdraw.line([(0, y), (s, y)], fill=(r, g, b, 255))
    img.paste(grad, (0, 0), mask)

    draw = ImageDraw.Draw(img)
    # Subtle radar dial arc inside
    cx, cy = s // 2, int(s * 0.54)
    r_outer = int(s * 0.33)
    stroke = max(4, int(s * 0.045))
    draw.arc(
        [cx - r_outer, cy - r_outer, cx + r_outer, cy + r_outer],
        start=180, end=360, fill=(255, 255, 255, 220), width=stroke
    )
    # Dial needle pointing right-up (green/cyan healthy gauge)
    nx = cx + int(r_outer * 0.62)
    ny = cy - int(r_outer * 0.52)
    draw.line([(cx, cy), (nx, ny)], fill=(110, 231, 183, 255), width=max(4, int(s * 0.05)))
    dot_r = int(s * 0.065)
    draw.ellipse([cx - dot_r, cy - dot_r, cx + dot_r, cy + dot_r], fill=(255, 255, 255, 255))

    # Bottom clean status bars
    bar_y = int(s * 0.72)
    bar_h = max(4, int(s * 0.055))
    draw.rounded_rectangle(
        [int(s * 0.24), bar_y, int(s * 0.76), bar_y + bar_h],
        radius=bar_h // 2, fill=(255, 255, 255, 230)
    )

    return img.resize((size, size), Image.Resampling.LANCZOS)


def build_icns(out_icns_path: str):
    """Build a standard macOS .icns file containing PNG icon chunks (macOS 10.7+)."""
    specs = [
        (b"ic07", 128),
        (b"ic08", 256),
        (b"ic09", 512),
        (b"ic10", 1024),
    ]
    chunks = []
    for ostype, px in specs:
        buf = io.BytesIO()
        draw_icon(px).save(buf, format="PNG")
        png_bytes = buf.getvalue()
        chunks.append(ostype + struct.pack(">I", 8 + len(png_bytes)) + png_bytes)
    body = b"".join(chunks)
    total = 8 + len(body)
    with open(out_icns_path, "wb") as f:
        f.write(b"icns" + struct.pack(">I", total) + body)


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ico_path = os.path.join(here, "app.ico")
    png_path = os.path.join(here, "app-icon.png")
    icns_path = os.path.join(here, "AppIcon.icns")

    base256 = draw_icon(256)
    base256.save(ico_path, format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    base256.save(png_path, format="PNG")
    build_icns(icns_path)

    print(f"Icons saved: {ico_path} ({os.path.getsize(ico_path)}B), {png_path} ({os.path.getsize(png_path)}B), {icns_path} ({os.path.getsize(icns_path)}B)")


if __name__ == "__main__":
    main()
