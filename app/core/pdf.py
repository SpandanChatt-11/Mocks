"""Generic PDF helpers (permissive licences only: pdfplumber + pypdfium2 + Pillow).

Strategy: don't extract question text. Find where each question starts, then crop
that region of the rendered page as an image. Equations and figures survive intact.
"""
import base64
import io

import pdfplumber
import pypdfium2 as pdfium
from PIL import Image


def text_lines(pdf_bytes: bytes) -> list[str]:
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        return [ln for p in pdf.pages for ln in (p.extract_text() or "").splitlines()]


def locate_questions(pdf_bytes, pattern, wanted, skip, top_frac, bottom_frac, max_pages=150):
    """One pass over the paper. Returns (anchors, pages).
    anchors: [(page_idx, y_top, qno)] in reading order, first hit per wanted qno.
    pages:   per-page dict(H, bottom=lowest content y, tops=[y of words inside tables; headings above the first table don't count])."""
    anchors, pages, seen = [], [], set()
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        if len(pdf.pages) > max_pages:
            raise ValueError(f"Paper has {len(pdf.pages)} pages; the limit is {max_pages}.")
        for pi, p in enumerate(pdf.pages):
            H = float(p.height)
            lo, hi = H * top_frac, H * (1 - bottom_frac)
            for ln in p.extract_text_lines(return_chars=False):
                m = pattern.match(ln["text"])
                if not m or skip(ln["text"]):
                    continue
                n = int(m.group(1))
                if n in wanted and n not in seen:
                    seen.add(n)
                    anchors.append((pi, float(ln["top"]), n))
            words = p.extract_words()
            objs = words + p.rects + p.lines
            ys = [o["bottom"] for o in objs if lo < o["bottom"] < hi and o["bottom"] - o["top"] < 0.6 * H]
            rt = min([o["top"] for o in p.rects + p.lines if lo <= o["top"] < hi], default=hi)
            pages.append({"H": H, "bottom": (max(ys) + 6) if ys else lo,
                          "tops": [w["top"] for w in words if rt <= w["top"] < hi]})  # words inside tables
            p.flush_cache()
    return anchors, pages


def build_segments(anchors, pages, top_frac, pad):
    """qno -> [(page, y0, y1)]. A question runs from its marker to the next marker
    (possibly continuing onto following pages)."""
    segs = {}
    for i, (pg, top, q) in enumerate(anchors):
        y0 = max(top - pad, pages[pg]["H"] * top_frac)
        nxt = anchors[i + 1] if i + 1 < len(anchors) else None
        if nxt and nxt[0] == pg:
            segs[q] = [(pg, y0, max(nxt[1] - pad, y0 + 12))]
            continue
        s = [(pg, y0, pages[pg]["bottom"])]
        if nxt:
            for k in range(pg + 1, nxt[0] + 1):
                a = pages[k]["H"] * top_frac
                b = pages[k]["bottom"] if k < nxt[0] else nxt[1] - pad
                if any(a <= t < b for t in pages[k]["tops"]):
                    s.append((k, a, b))
        segs[q] = s
    return segs


def render_questions(pdf_bytes, segs, xfrac, scale=2.0, quality=80):
    """Render each needed page once (keeps RAM low), crop, stitch, encode as WebP."""
    doc = pdfium.PdfDocument(pdf_bytes)
    by_page = {}
    for q, ss in segs.items():
        for i, (pg, y0, y1) in enumerate(ss):
            by_page.setdefault(pg, []).append((q, i, y0, y1))
    crops = {}
    for pg in sorted(by_page):
        page = doc[pg]
        img = page.render(scale=scale).to_pil().convert("RGB")
        for q, i, y0, y1 in by_page[pg]:
            crops[(q, i)] = img.crop((int(img.width * xfrac[0]), int(y0 * scale),
                                      int(img.width * xfrac[1]), int(y1 * scale)))
        page.close()
    out = {}
    for q, ss in segs.items():
        parts = [crops[(q, i)] for i in range(len(ss))]
        if len(parts) == 1:
            im = parts[0]
        else:
            im = Image.new("RGB", (parts[0].width, sum(p.height for p in parts)), "white")
            y = 0
            for p in parts:
                im.paste(p, (0, y))
                y += p.height
        buf = io.BytesIO()
        im.save(buf, "WEBP", quality=quality)
        out[q] = "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode()
    return out
