"""Build the README and Marketplace art.

    uv run --with pillow python tools/make_assets.py

Reads docs/vscode-raw.png (tools/capture.ps1) and docs/scenes/*.png
(tools/scenes.ps1) and writes docs/banner.png, docs/hero.png, docs/explorer.png,
docs/statusbar.png, docs/tour.gif and images/icon.png.
"""
import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
SCENES = DOCS / "scenes"
FONTS = Path("C:/Windows/Fonts")

NIGHT = (8, 12, 34)
DUSK = (58, 44, 102)
GLOW = (248, 148, 104)
WHITE = (241, 245, 255)
MUTED = (184, 196, 222)
CONTROL = (30, 40, 74)
SUN = (255, 196, 92)
SKY = (121, 200, 255)
MINT = (95, 237, 171)

# the launcher icon's outline, in -0.5..0.5 units
FRAME = [(-0.42, -0.42), (0.42, -0.42), (0.42, 0.42), (-0.42, 0.42)]
PANES = [
    [(-0.34, -0.34), (-0.04, -0.34), (-0.04, -0.04), (-0.34, -0.04)],
    [(0.04, -0.34), (0.34, -0.34), (0.34, -0.04), (0.04, -0.04)],
    [(-0.34, 0.04), (-0.04, 0.04), (-0.04, 0.34), (-0.34, 0.34)],
    [(0.04, 0.04), (0.34, 0.04), (0.34, 0.34), (0.04, 0.34)],
]
SUN_SHAPE = [(0.19 + 0.085 * math.cos(math.radians(a)), -0.19 + 0.085 * math.sin(math.radians(a))) for a in range(0, 360, 10)]
CLOUD_SHAPE = [(-0.30, -0.15), (-0.28, -0.19), (-0.25, -0.20), (-0.23, -0.24), (-0.21, -0.26), (-0.18, -0.26),
               (-0.16, -0.26), (-0.14, -0.24), (-0.12, -0.20), (-0.09, -0.19), (-0.07, -0.17), (-0.07, -0.10),
               (-0.30, -0.10)]
HILLS = [(x / 100, 0.17 + 0.06 * math.sin(x / 100 * 5 + 1.0)) for x in range(-40, 41, 5)] + [(0.40, 0.40), (-0.40, 0.40)]


def font(name, size):
    for candidate in (name, "segoeuib.ttf", "arialbd.ttf"):
        try:
            return ImageFont.truetype(str(FONTS / candidate), size)
        except OSError:
            continue
    return ImageFont.load_default()


def gradient(w, h, stops):
    """A vertical gradient through (position, colour) stops."""
    img = Image.new("RGBA", (w, h))
    for y in range(h):
        t = y / max(1, h - 1)
        for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
            if p0 <= t <= p1:
                k = (t - p0) / max(1e-6, p1 - p0)
                img.paste(tuple(round(a + (b - a) * k) for a, b in zip(c0, c1)) + (255,), (0, y, w, y + 1))
                break
    return img


def dusk(w, h, stars=True, keep_clear=None):
    img = gradient(w, h, [(0, NIGHT), (0.62, DUSK), (1, GLOW)])
    d = ImageDraw.Draw(img)
    if stars:
        for i in range(90):
            x = (i * 173 + 41) % w
            y = (i * 97 + 23) % int(h * 0.6)
            if keep_clear and keep_clear[0] <= x <= keep_clear[2] and keep_clear[1] <= y <= keep_clear[3]:
                continue
            r = 1.4 if i % 4 else 2.2
            d.ellipse((x - r, y - r, x + r, y + r), fill=(255, 250, 235, 90 + (i * 37) % 140))
    for base, amp, colour, phase in ((0.86, 0.035, (34, 34, 70), 1.2), (0.93, 0.03, (18, 20, 44), 2.6)):
        points = [(x, h * base + math.sin(x * 0.006 + phase) * h * amp) for x in range(0, w + 20, 20)]
        d.polygon(points + [(w, h), (0, h)], fill=colour + (255,))
    return img


def window_mask(size, scale=1.0):
    """The window icon as a mask: frame, panes cut out, sun, cloud and hills inside the panes."""
    s = size * scale
    off = size / 2

    def poly(shape):
        m = Image.new("L", (size, size), 0)
        ImageDraw.Draw(m).polygon([(off + x * s, off + y * s) for x, y in shape], fill=255)
        return m

    frame = poly(FRAME)
    panes = Image.new("L", (size, size), 0)
    for pane in PANES:
        panes = ImageChops.lighter(panes, poly(pane))
    inside = ImageChops.lighter(ImageChops.lighter(poly(SUN_SHAPE), poly(CLOUD_SHAPE)), poly(HILLS))
    return ImageChops.lighter(ImageChops.subtract(frame, panes), ImageChops.multiply(inside, panes))


def icon():
    big = 512
    img = gradient(big, big, [(0, (20, 26, 70)), (0.6, DUSK), (1, GLOW)])
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), radius=big * 0.22, fill=255)
    img.putalpha(mask)
    glyph = window_mask(big, 0.78)
    white = Image.new("RGBA", (big, big), WHITE + (255,))
    shadow = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    shadow.putalpha(glyph.filter(ImageFilter.GaussianBlur(10)).point(lambda v: v * 0.45))
    img.alpha_composite(shadow, (0, 8))
    img.paste(white, (0, 0), glyph)
    out = ROOT / "images" / "icon.png"
    out.parent.mkdir(exist_ok=True)
    img.resize((128, 128), Image.LANCZOS).save(out, optimize=True)
    print("wrote", out)


def rounded(img, radius):
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, img.width - 1, img.height - 1), radius=radius, fill=255)
    out = img.convert("RGBA")
    out.putalpha(mask)
    return out


def with_shadow(img, margin=40, radius=12):
    card = rounded(img, radius)
    canvas = Image.new("RGBA", (card.width + margin * 2, card.height + margin * 2), (0, 0, 0, 0))
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle((margin, margin + 14, margin + card.width, margin + card.height + 10),
                                             radius=radius, fill=(0, 0, 0, 150))
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(margin * 0.45)))
    canvas.alpha_composite(card, (margin, margin))
    return canvas


def crops():
    raw = Image.open(DOCS / "vscode-raw.png").convert("RGB")
    with_shadow(raw, 36, 10).save(DOCS / "hero.png", optimize=True)
    print("wrote hero.png")
    # the Explorer with the Sky Window section, at twice the size
    explorer = raw.crop((56, 36, 358, 610))
    with_shadow(explorer.resize((explorer.width * 2, explorer.height * 2), Image.LANCZOS), 30, 12).save(DOCS / "explorer.png", optimize=True)
    print("wrote explorer.png")
    status = raw.crop((1020, 884, 1490, 912))
    status.resize((status.width * 2, status.height * 2), Image.LANCZOS).save(DOCS / "statusbar.png", optimize=True)
    print("wrote statusbar.png")


def chip(d, x, y, label, dot, f):
    tw = d.textlength(label, font=f)
    d.rounded_rectangle((x, y, x + tw + 56, y + 46), 14, fill=CONTROL + (235,))
    d.ellipse((x + 18, y + 17, x + 30, y + 29), fill=dot)
    d.text((x + 40, y + 8), label, font=f, fill=WHITE)
    return x + tw + 68


def banner():
    w, h = 1280, 640
    img = dusk(w, h, keep_clear=(60, 100, 700, 560))
    d = ImageDraw.Draw(img)
    d.text((80, 120), "VISUAL STUDIO CODE EXTENSION", font=font("seguisb.ttf", 21), fill=SKY)
    d.text((74, 152), "Sky Window", font=font("seguibl.ttf", 100), fill=WHITE)
    body = font("seguisb.ttf", 30)
    d.text((80, 292), "The sky outside, live in your Explorer.", font=body, fill=MUTED)
    d.text((80, 333), "Weather in the status bar, no API keys.", font=body, fill=MUTED)
    f = font("seguisb.ttf", 22)
    x = 80
    for label, dot in (("Live weather", SKY), ("Sun & moon", SUN), ("12-hour forecast", MINT)):
        x = chip(d, x, 416, label, dot, f)
    d.text((80, 512), "github.com/kasuken/vscode-skywindow", font=font("seguisb.ttf", 21), fill=(170, 160, 200))

    # an Explorer section with the sunset scene in it, the way it sits in VS Code
    scene = Image.open(SCENES / "04_sunset.png").convert("RGB").resize((420, 315), Image.LANCZOS)
    panel = Image.new("RGB", (452, 84 + 315 + 16), (24, 24, 24))
    pd = ImageDraw.Draw(panel)
    small = font("segoeui.ttf", 15)
    grey = (204, 204, 204)
    for i, label in enumerate(("Outline", "Timeline")):
        y = 8 + i * 26
        pd.text((30, y), label, font=small, fill=grey)
        pd.line((14, y + 6, 18, y + 10, 14, y + 14), fill=grey, width=2)     # a closed section's chevron
        pd.line((0, y + 22, 452, y + 22), fill=(43, 43, 43))
    pd.line((12, 64, 16, 68, 20, 64), fill=grey, width=2)                      # and an open one
    pd.text((30, 58), "Sky Window", font=font("segoeuib.ttf", 15), fill=(230, 230, 230))
    panel.paste(scene, (16, 84))
    card = with_shadow(panel, 34, 10)
    img.alpha_composite(card, (w - card.width - 28, (h - card.height) // 2 + 8))
    img.convert("RGB").save(DOCS / "banner.png", optimize=True)
    print("wrote banner.png")


def tour():
    order = ("01_clear_day", "04_sunset", "05_night", "06_rain", "07_snow", "08_storm", "09_fog", "02_today", "03_tomorrow")
    frames = []
    for name in order:
        shot = rounded(Image.open(SCENES / (name + ".png")).convert("RGB").resize((480, 360), Image.LANCZOS), 10)
        bg = Image.new("RGBA", (500, 380), (24, 24, 24, 255))
        bg.alpha_composite(shot, (10, 10))
        frames.append(bg.convert("RGB").quantize(colors=160, method=Image.MEDIANCUT, dither=Image.NONE))
    out = DOCS / "tour.gif"
    frames[0].save(out, save_all=True, append_images=frames[1:], duration=2200, loop=0, optimize=True)
    print("wrote", out, out.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    icon()
    crops()
    banner()
    tour()
