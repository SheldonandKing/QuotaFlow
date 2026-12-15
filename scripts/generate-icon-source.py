"""Generate 1024x1024 RGBA icon source for QuotaFlow based on the brand Q-clock motif."""

from pathlib import Path
import math
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "assets" / "icon-source.png"

SIZE = 1024
SCALE = 4
W = SIZE * SCALE  # 4096x4096 supersampling


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_color(c1, c2, t: float):
    t = max(0.0, min(1.0, t))
    return (
        int(round(lerp(c1[0], c2[0], t))),
        int(round(lerp(c1[1], c2[1], t))),
        int(round(lerp(c1[2], c2[2], t))),
        int(round(lerp(c1[3], c2[3], t))),
    )


def draw_thick_capsule(draw: ImageDraw.ImageDraw, x0: float, y0: float, x1: float, y1: float, width: float, color):
    r = width / 2.0
    steps = max(16, int(math.hypot(x1 - x0, y1 - y0) / (r * 0.18)))
    for i in range(steps + 1):
        t = i / steps
        x = lerp(x0, x1, t)
        y = lerp(y0, y1, t)
        draw.ellipse((x - r, y - r, x + r, y + r), fill=color)


def main():
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))

    # Rounded square container with subtle margin so Windows/macOS icons look balanced
    pad = int(W * 0.06)
    rect = (pad, pad, W - pad, W - pad)
    radius = int(W * 0.225)

    # Background rounded square (#0F121D with subtle top-left to bottom-right gradient)
    bg = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    bg_draw = ImageDraw.Draw(bg)
    bg_draw.rounded_rectangle(rect, radius=radius, fill=(15, 18, 29, 255))

    # Subtle ambient radial glow inside the rounded square
    glow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow)
    glow_draw.ellipse(
        (int(W * 0.10), int(W * 0.06), int(W * 0.72), int(W * 0.68)),
        fill=(167, 139, 250, 42),
    )
    glow_draw.ellipse(
        (int(W * 0.34), int(W * 0.34), int(W * 0.94), int(W * 0.94)),
        fill=(56, 189, 248, 36),
    )
    glow = glow.filter(ImageFilter.GaussianBlur(radius=int(W * 0.11)))

    # Clip glow to rounded square
    mask = Image.new("L", (W, W), 0)
    ImageDraw.Draw(mask).rounded_rectangle(rect, radius=radius, fill=255)
    bg = Image.alpha_composite(bg, Image.composite(glow, Image.new("RGBA", (W, W), (0, 0, 0, 0)), mask))

    # Subtle inner border stroke
    border_layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    border_draw = ImageDraw.Draw(border_layer)
    border_draw.rounded_rectangle(
        rect,
        radius=radius,
        outline=(255, 255, 255, 38),
        width=int(W * 0.012),
    )
    img = Image.alpha_composite(img, bg)
    img = Image.alpha_composite(img, border_layer)

    # Map SVG 32x32 coordinates into canvas with padding inside the rounded square
    # Keep motif centered and bold
    motif_scale = (W - 2 * pad) * 0.80 / 32.0
    motif_offset = (W - 32.0 * motif_scale) / 2.0

    def pt(x: float, y: float):
        return (motif_offset + x * motif_scale, motif_offset + y * motif_scale)

    cx, cy = pt(16.0, 16.0)
    r_ring = 11.2 * motif_scale
    stroke_ring = 4.4 * motif_scale
    cap_r = stroke_ring / 2.0

    # Soft glow behind Q-clock ring and hand
    motif_glow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    mg_draw = ImageDraw.Draw(motif_glow)

    # Colors from index.html SVG
    c_purple = (167, 139, 250, 255)  # #a78bfa
    c_blue = (56, 189, 248, 255)     # #38bdf8
    c_teal = (94, 234, 212, 255)     # #5eead4

    # SVG circle: dasharray 58 14 on r=11.5 (circumference 72.2566) => 289 deg arc, rotated 45 deg
    start_deg = 45.0
    sweep_deg = 289.0
    steps = 1200

    ring_layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    ring_draw = ImageDraw.Draw(ring_layer)

    for i in range(steps + 1):
        frac = i / steps
        deg = start_deg + frac * sweep_deg
        rad = math.radians(deg)
        x = cx + r_ring * math.cos(rad)
        y = cy + r_ring * math.sin(rad)
        # Gradient from #a78bfa (top-left) to #38bdf8 (bottom-right)
        gx = max(0.0, min(1.0, (x - (cx - r_ring)) / (2.0 * r_ring)))
        gy = max(0.0, min(1.0, (y - (cy - r_ring)) / (2.0 * r_ring)))
        t = 0.5 * gx + 0.5 * gy
        col = lerp_color(c_purple, c_blue, t)
        ring_draw.ellipse((x - cap_r, y - cap_r, x + cap_r, y + cap_r), fill=col)
        if i % 6 == 0:
            mg_draw.ellipse(
                (x - cap_r * 1.4, y - cap_r * 1.4, x + cap_r * 1.4, y + cap_r * 1.4),
                fill=(col[0], col[1], col[2], 32),
            )

    # Diagonal clock hand / Q tail: M16 16 l 9.5 9.5
    hx0, hy0 = pt(16.0, 16.0)
    hx1, hy1 = pt(25.3, 25.3)
    hand_width = 4.2 * motif_scale
    hand_layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    hand_draw = ImageDraw.Draw(hand_layer)
    draw_thick_capsule(hand_draw, hx0, hy0, hx1, hy1, hand_width, c_teal)
    draw_thick_capsule(mg_draw, hx0, hy0, hx1, hy1, hand_width * 1.5, (94, 234, 212, 38))

    # Subtle center pivot highlight
    pivot_r = hand_width * 0.26
    hand_draw.ellipse(
        (hx0 - pivot_r, hy0 - pivot_r, hx0 + pivot_r, hy0 + pivot_r),
        fill=(224, 255, 250, 220),
    )

    motif_glow = motif_glow.filter(ImageFilter.GaussianBlur(radius=int(W * 0.025)))
    img = Image.alpha_composite(img, motif_glow)
    img = Image.alpha_composite(img, ring_layer)
    img = Image.alpha_composite(img, hand_layer)

    out = img.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    out.save(OUT_PATH, format="PNG")
    print(f"Generated {OUT_PATH} ({out.size[0]}x{out.size[1]})")


if __name__ == "__main__":
    main()
