"""Regenerate every DuckDrop icon from support/branding/duck-logo.png.

Run from the repo root: python support/scripts/generate_icons.py
Requires Pillow. The source is the orange/white duck mascot with a transparent
background; app icons put it on a near-black tile so it matches the app theme.
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "support" / "branding" / "duck-logo.png"
BG = (11, 11, 11, 255)
ORANGE = (255, 107, 0)
WHITE = (255, 255, 255)
BLACK = (0, 0, 0)

src = Image.open(SRC).convert("RGBA")
_src_box = src.getbbox()
duck = src.crop(_src_box)


def _duck(size: int, scale: float) -> Image.Image:
    side = max(1, int(size * scale))
    w, h = duck.size
    r = min(side / w, side / h)
    thumb = duck.resize((max(1, int(w * r)), max(1, int(h * r))), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(thumb, ((size - thumb.width) // 2, (size - thumb.height) // 2))
    return canvas


def _rounded(size: int, scale: float = 0.8, radius: float = 0.22, inset: float = 0.0) -> Image.Image:
    ss = 4
    s = size * ss
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    m = int(inset * s)
    d.rounded_rectangle([m, m, s - m - 1, s - m - 1], radius=radius * s, fill=BG)
    im.alpha_composite(_duck(s, scale))
    return im.resize((size, size), Image.LANCZOS)


def _circle(size: int, scale: float = 0.8) -> Image.Image:
    ss = 4
    s = size * ss
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(im).ellipse([0, 0, s - 1, s - 1], fill=BG)
    im.alpha_composite(_duck(s, scale))
    return im.resize((size, size), Image.LANCZOS)


def _full(size: int, scale: float = 0.78, bg=BG) -> Image.Image:
    im = Image.new("RGBA", (size, size), bg)
    im.alpha_composite(_duck(size, scale))
    return im


def _mono(size: int, color, scale: float = 0.8) -> Image.Image:
    alpha = _duck(size, scale).getchannel("A")
    im = Image.new("RGBA", (size, size), color + (255,))
    im.putalpha(alpha)
    return im


def _wide(w: int, h: int, scale: float = 0.8) -> Image.Image:
    im = Image.new("RGBA", (w, h), BG)
    side = int(h * scale)
    im.alpha_composite(_duck(side, 1.0), ((w - side) // 2, (h - side) // 2))
    return im


def _save(im: Image.Image, rel: str) -> None:
    path = ROOT / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path, "PNG", optimize=True)


def _save_opaque(im: Image.Image, rel: str) -> None:
    _save(im.convert("RGB"), rel)


def _font(size: int):
    for candidate in (
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\arialbd.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ):
        if Path(candidate).exists():
            return ImageFont.truetype(candidate, size)
    return ImageFont.load_default()


def _banner(w: int, h: int) -> Image.Image:
    im = Image.new("RGB", (w, h), BG[:3])
    d = _duck(h - 24, 1.0)
    im.paste(d, (18, 12), d)
    draw = ImageDraw.Draw(im)
    draw.text((h + 6, h // 2 - 20), "DuckDrop", fill=ORANGE, font=_font(int(h * 0.28)))
    return im


def _badge(base: Image.Image, color) -> Image.Image:
    im = base.copy()
    d = ImageDraw.Draw(im)
    s = im.width
    r = int(s * 0.19)
    cx, cy = s - r - int(s * 0.06), s - r - int(s * 0.06)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=color, outline=WHITE, width=max(2, s // 64))
    # white check mark
    d.line(
        [(cx - r * 0.42, cy + r * 0.02), (cx - r * 0.12, cy + r * 0.34), (cx + r * 0.48, cy - r * 0.36)],
        fill=WHITE,
        width=max(3, s // 40),
        joint="curve",
    )
    return im


# ---- app assets -----------------------------------------------------------
for name, size in (("logo-512.png", 512), ("logo-256.png", 256), ("logo-128.png", 128), ("logo-32.png", 32)):
    _save(_rounded(size), f"app/assets/img/{name}")
_save(_mono(512, WHITE, 0.78), "app/assets/img/logo-512-white.png")
_save(_mono(32, WHITE, 0.78), "app/assets/img/logo-32-white.png")
_save(_mono(32, BLACK, 0.78), "app/assets/img/logo-32-black.png")

# shared web logo (transparent, used by the app-served pages and the PWA)
_save(_duck(256, 0.96), "packages/core/assets/web/logo.png")
_save(_duck(192, 0.96), "apps/web-pwa/icons/duck.png")

# Windows / tray / installer ICOs
ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
tile = _rounded(256)
for rel in (
    "app/assets/img/logo.ico",
    "app/assets/packaging/logo.ico",
    "app/windows/runner/resources/app_icon.ico",
):
    path = ROOT / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    tile.save(path, "ICO", sizes=ico_sizes)

# ---- iOS ------------------------------------------------------------------
ios = ROOT / "app/ios/Runner/Assets.xcassets/AppIcon.appiconset"
ios_master = _full(1024, 0.8)
for f in ios.glob("Icon-App-*.png"):
    size = Image.open(f).width
    _save_opaque(ios_master.resize((size, size), Image.LANCZOS), str(f.relative_to(ROOT)))

# ---- macOS ----------------------------------------------------------------
mac = ROOT / "app/macos/Runner/Assets.xcassets"
mac_master = _rounded(1024, scale=0.82, radius=0.225, inset=0.1)
for f in (mac / "AppIcon.appiconset").glob("logo-1024-mac-*.png"):
    size = Image.open(f).width
    _save(mac_master.resize((size, size), Image.LANCZOS), str(f.relative_to(ROOT)))
_save(_mono(32, BLACK, 0.9), "app/macos/Runner/Assets.xcassets/StatusBarItemIcon.imageset/logo-32-black.png")
for name, color in (("AppIconWithErrorMark", (217, 45, 32)), ("AppIconWithSuccessMark", (21, 128, 61))):
    _save(_badge(mac_master.resize((256, 256), Image.LANCZOS), color),
          f"app/macos/Runner/Assets.xcassets/{name}.imageset/logo-1024-mac-256.png")
try:
    mac_master.save(mac / "ShareExtension/icon.icns", "ICNS")
except Exception:
    pass

# ---- Android --------------------------------------------------------------
res = ROOT / "app/android/app/src/main/res"
legacy = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
fg = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
for dpi, size in legacy.items():
    _save(_rounded(size, 0.8), f"app/android/app/src/main/res/mipmap-{dpi}/ic_launcher.png")
    _save(_circle(size, 0.8), f"app/android/app/src/main/res/mipmap-{dpi}/ic_launcher_round.png")
for dpi, size in fg.items():
    _save(_duck(size, 0.58), f"app/android/app/src/main/res/mipmap-{dpi}/ic_launcher_foreground.png")
    _save(_mono(size, WHITE, 0.58), f"app/android/app/src/main/res/mipmap-{dpi}/ic_launcher_monochrome.png")
    _save(_duck(size, 0.7), f"app/android/app/src/main/res/mipmap-{dpi}/ic_launcher_quicktile_foreground.png")
_save(_banner(320, 180), "app/android/app/src/main/res/drawable/banner.png")

# ---- Flutter web ----------------------------------------------------------
web = ROOT / "app/web"
_save(_rounded(48), "app/web/favicon.png")
_save(_rounded(192), "app/web/icons/Icon-192.png")
_save(_rounded(512), "app/web/icons/Icon-512.png")
_save(_full(192, 0.62), "app/web/icons/Icon-maskable-192.png")
_save(_full(512, 0.62), "app/web/icons/Icon-maskable-512.png")

# ---- PWA ------------------------------------------------------------------
_save(_rounded(192), "apps/web-pwa/icons/icon-192.png")
_save(_rounded(512), "apps/web-pwa/icons/icon-512.png")
_save(_full(512, 0.62), "apps/web-pwa/icons/icon-maskable-512.png")

# ---- MSIX -----------------------------------------------------------------
msix = ROOT / "support/build/msix/content/Images"
if msix.exists():
    for f in msix.glob("*.png"):
        w, h = Image.open(f).size
        name = f.name
        if "BadgeLogo" in name:
            im = _mono(w, WHITE, 0.9)
        elif "SplashScreen" in name or name.startswith("Wide310x150Logo"):
            im = _wide(w, h, 0.8)
        elif "altform" in name or "targetsize" in name:
            im = _duck(w, 0.9).resize((w, h), Image.LANCZOS) if w == h else _wide(w, h, 0.9)
        else:
            im = _rounded(w, 0.78)
        _save(im, str(f.relative_to(ROOT)))

print("icons regenerated from", SRC.relative_to(ROOT))
