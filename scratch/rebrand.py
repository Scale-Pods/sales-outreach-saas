"""One-time rebrand: ScalePods Sales OS / ScalePods -> ScalePods Sales OS."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKIP_DIRS = {"node_modules", ".next", "tmp", ".git"}
EXTS = {".ts", ".tsx", ".css", ".js", ".json", ".md", ".sql", ".py"}

# Longest / most specific first.
REPLACEMENTS = [
    ("ScalePods Sales OS", "ScalePods Sales OS"),
    ("ScalePods Sales OS", "ScalePods Sales OS"),
    ("scalepods sales os", "scalepods sales os"),
    ("scalepods.co", "scalepods.co"),
    ("scalepods-sales-os", "scalepods-sales-os"),
    ("by ScalePods", "by ScalePods"),
    ("by ScalePods", "by ScalePods"),
    ("scalepods_support_2026", "scalepods_support_2026"),
    ("vapi-maqsam-bridge-scalepods", "vapi-maqsam-bridge-scalepods"),
    ("scalepods-sales-os", "scalepods-sales-os"),
    ("scalepods-commercial", "scalepods-commercial"),
    ("scalepods residential", "scalepods residential"),
    ("scalepods business", "scalepods business"),
    ("@scalepods.co", "@scalepods.co"),
    ("Sales OS · Commercial", "Sales OS · Commercial"),
    ("Sales OS · Residential", "Sales OS · Residential"),
    ("Sales OS · Business", "Sales OS · Business"),
    ("ScalePods", "ScalePods"),
    ("scalepods", "scalepods"),
    ("SalesOSLoaderProps", "SalesOSLoaderProps"),
    ("SalesOSLoader", "SalesOSLoader"),
    ("sales-os-loader", "sales-os-loader"),
    ("sales-os", "sales-os"),
    ("the AI Sales Agent", "the AI Sales Agent"),
    ("ScalePods AI", "ScalePods AI"),
    ("across your workspace", "across your workspace"),
]

changed = []
for path in ROOT.rglob("*"):
    if not path.is_file() or path.suffix not in EXTS:
        continue
    if any(part in SKIP_DIRS for part in path.relative_to(ROOT).parts):
        continue
    if path.name == "package-lock.json":
        continue
    try:
        text = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        continue
    out = text
    for old, new in REPLACEMENTS:
        out = out.replace(old, new)
    if out != text:
        path.write_text(out, encoding="utf-8", newline="")
        changed.append(str(path.relative_to(ROOT)))

print(f"updated {len(changed)} files")
for c in changed:
    print(" ", c)
