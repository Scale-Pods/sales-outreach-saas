"""Generate ScalePods icons from the official logo (public/scalepods-logo.avif).

The icon is the dotted "o" from the "Pods" wordmark. Its dots are detected in
the logo, then redrawn as vectors at high resolution so the icon stays crisp
at every size, on a ScalePods-blue rounded tile.

Writes: public/scalepods-mark.png, app/icon.png, app/apple-icon.png, app/favicon.ico
(Next.js serves files in app/ with content-hashed URLs, which bypasses stale
browser favicon caches.)
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
BLUE = (0, 102, 255, 255)
WHITE = (255, 255, 255, 255)

logo = Image.open(ROOT / "public" / "scalepods-logo.avif").convert("RGBA")
alpha = logo.split()[3]
W, H = logo.size

# 1. Locate the wordmark band and the dotted "o" (6th glyph column-run).
bx0, by0, bx1, by1 = alpha.point(lambda a: 255 if a > 40 else 0).getbbox()
cols = [any(alpha.getpixel((x, y)) > 40 for y in range(by0, by1)) for x in range(bx0, bx1)]
runs, start = [], None
for i, on in enumerate(cols + [False]):
    if on and start is None:
        start = i
    elif not on and start is not None:
        runs.append((bx0 + start, bx0 + i))
        start = None
ox0, ox1 = runs[5]  # S, ca, l, e, P, o, d, s

# 2. Connected components (dots) inside the "o".
seen = set()
dots = []
for y in range(by0, by1):
    for x in range(ox0, ox1):
        if (x, y) in seen or alpha.getpixel((x, y)) <= 40:
            continue
        stack, pts = [(x, y)], []
        seen.add((x, y))
        while stack:
            px, py = stack.pop()
            pts.append((px, py, alpha.getpixel((px, py)) / 255))
            for nx, ny in ((px + 1, py), (px - 1, py), (px, py + 1), (px, py - 1)):
                if ox0 <= nx < ox1 and by0 <= ny < by1 and (nx, ny) not in seen and alpha.getpixel((nx, ny)) > 40:
                    seen.add((nx, ny))
                    stack.append((nx, ny))
        mass = sum(w for _, _, w in pts)
        cx = sum(px * w for px, _, w in pts) / mass
        cy = sum(py * w for _, py, w in pts) / mass
        r = (mass / 3.14159) ** 0.5
        dots.append((cx, cy, r))

# 3. Normalise to the pod's own bounding circle.
minx = min(cx - r for cx, _, r in dots)
maxx = max(cx + r for cx, _, r in dots)
miny = min(cy - r for _, cy, r in dots)
maxy = max(cy + r for _, cy, r in dots)
pcx, pcy = (minx + maxx) / 2, (miny + maxy) / 2
pr = max(maxx - minx, maxy - miny) / 2
print(f"pod: {len(dots)} dots")


def render(size: int, pad_ratio: float = 0.17) -> Image.Image:
    ss = 4  # supersample for smooth edges
    S = size * ss
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, S - 1, S - 1), radius=int(S * 0.22), fill=BLUE)
    scale = (S / 2 - S * pad_ratio) / pr
    for cx, cy, r in dots:
        x = S / 2 + (cx - pcx) * scale
        y = S / 2 + (cy - pcy) * scale
        rr = r * scale * 1.04
        d.ellipse((x - rr, y - rr, x + rr, y + rr), fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


mark = render(512)
mark.save(ROOT / "public" / "scalepods-mark.png")
render(512).save(ROOT / "app" / "icon.png")
render(180, 0.15).save(ROOT / "app" / "apple-icon.png")
ico = render(256, 0.12)
ico.save(ROOT / "app" / "favicon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
for name, size in (("favicon.png", 256), ("apple-icon.png", 180)):
    render(size, 0.15).save(ROOT / "public" / name)
ico.save(ROOT / "public" / "favicon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
print("icons written")
