#!/usr/bin/env python3
"""Materialverzierungen der Couchdeck-Weboberfläche (Farbwelten Holz, Ziegel, Moos, Messing; Entwurf B4).
Erzeugt je Farbwelt eine SVG-Datei mit <symbol>s für jeden Kachelplatz (hero, w1, w2, s1..s6) und die Wand (wall):
    python3 tools/web-deko.py      → src/web/deko-<farbwelt>.svg
Feste Zufallswerte: gleiche Eingabe ergibt gleiche Dateien. Nur bei Änderungen an den Mustern neu erzeugen.
Die Wand ist abgedunkelt (DIM), jede Kachel hat eine Materialkante (Licht oben links, Schatten unten rechts)."""
import math, pathlib, random, re

OUT = pathlib.Path(__file__).resolve().parent.parent / 'src' / 'web'
SIZES = {'hero': (548, 442), 'w1': (548, 211), 'w2': (548, 211), 's1': (264, 211), 's2': (264, 211), 's3': (264, 211),
         's4': (264, 211), 's5': (264, 211), 's6': (264, 211), 'wall': (1180, 820)}
GRAD = []  # zusätzliche Verläufe für <defs>

def n(v):
    s = f'{v:.1f}'
    return s[:-2] if s.endswith('.0') else s

def poly(pts):
    return 'M' + ' L'.join(f'{n(x)} {n(y)}' for x, y in pts)

def polyi(pts):
    return 'M' + ' '.join(f'{round(x)} {round(y)}' for x, y in pts)

WOODTINT = ['#8a5428', '#a86a30', '#6b3a1c', '#b07a3c', '#5a3018']

def woodtint(W, H, rng, hi=0.13):
    return f'<rect width="{n(W)}" height="{n(H)}" fill="{rng.choice(WOODTINT)}" fill-opacity="{rng.uniform(0.05, hi):.3f}"></rect>'

def tone(W, H, rng, light=None):
    light = rng.random() < 0.5 if light is None else light
    return (f'<rect width="{W}" height="{H}" fill="{"#fff3dd" if light else "#000"}" '
            f'fill-opacity="{rng.uniform(0.02, 0.05) if light else rng.uniform(0.05, 0.13):.3f}"></rect>')

# =====================================================================  HOLZ
DARK, LIGHT = '#120a05', '#f6d7a8'

def knot_svg(kx, ky, rx, ry, rng, rot=0):
    out = [f'<g transform="rotate({rot} {n(kx)} {n(ky)})">',
           f'<ellipse cx="{n(kx)}" cy="{n(ky)}" rx="{n(rx*1.9)}" ry="{n(ry*1.9)}" fill="{LIGHT}" fill-opacity="0.05"></ellipse>']
    for i in range(6, 0, -1):
        f = i / 6
        out.append(f'<ellipse cx="{n(kx + rng.uniform(-1, 1))}" cy="{n(ky + rng.uniform(-1, 1))}" rx="{n(rx*f*1.5)}" ry="{n(ry*f*1.5)}" '
                   f'fill="none" stroke="{DARK}" stroke-opacity="{0.18 + 0.3*(1-f):.2f}" stroke-width="{n(1 + (1-f)*1.6)}"></ellipse>')
    out.append(f'<ellipse cx="{n(kx)}" cy="{n(ky)}" rx="{n(rx*0.62)}" ry="{n(ry*0.62)}" fill="#5a3018" fill-opacity="0.45"></ellipse>')
    out.append(f'<ellipse cx="{n(kx)}" cy="{n(ky)}" rx="{n(rx*0.4)}" ry="{n(ry*0.4)}" fill="{DARK}" fill-opacity="0.75"></ellipse>')
    out.append(f'<path d="M{n(kx - rx*0.2)} {n(ky)} l{n(rx*0.5)} {n(ry*0.15)}" stroke="#000" stroke-opacity="0.5" stroke-width="1"></path></g>')
    return ''.join(out)

def straight_grain(W, H, rng, knots=(), vertical=False, dense=1.0, flecks=False, step=16):
    out, y0 = [], -8
    L, S = (H, W) if vertical else (W, H)  # L = Länge entlang der Faser
    while y0 < S + 8:
        y0 += rng.uniform(4, 15) / dense
        amp, per, ph = rng.uniform(0.5, 3.5), rng.uniform(60, 220), rng.uniform(0, 6.3)
        pts = []
        xs = set(range(0, int(L) + step + 1, step))
        for kx, ky, rx, ry in knots:
            xs |= set(range(max(0, int(kx - rx * 5)), min(int(L) + 1, int(kx + rx * 5)), 10))
        for i in sorted(xs):
            x = float(i); y = y0 + amp * math.sin(x / per + ph)
            for kx, ky, rx, ry in knots:
                kxx, kyy = kx, ky
                d = y0 - kyy
                infl = math.exp(-((x - kxx) / (rx * 2.6)) ** 2) * ry * 2.2 * math.exp(-abs(d) / (ry * 3.5))
                y += infl * (1 if d >= 0 else -1)
            pts.append((y, x) if vertical else (x, y))
        d = polyi(pts)
        if rng.random() < 0.3:
            out.append(f'<path d="{d}" fill="none" stroke="{LIGHT}" stroke-opacity="{rng.uniform(0.03, 0.07):.2f}" stroke-width="{rng.randint(3, 7)}"></path>')
        out.append(f'<path d="{d}" fill="none" stroke="{DARK}" stroke-opacity="{rng.uniform(0.18, 0.4):.2f}" stroke-width="{n(rng.uniform(0.7, 2.2))}"></path>')
    if flecks:  # Spiegel/Markstrahlen bei Riftschnitt: flache, schimmernde Linsen in Gruppen
        for _ in range(9):
            gx, gy = rng.uniform(0, W), rng.uniform(0, H)
            for _ in range(rng.randint(3, 6)):
                x, y, L = gx + rng.uniform(-40, 40), gy + rng.uniform(-14, 14), rng.uniform(10, 30)
                out.append(f'<path d="M{n(x)} {n(y)} q{n(L / 2)} {n(-rng.uniform(1.5, 3))} {n(L)} 0 q{n(-L / 2)} {n(rng.uniform(1.5, 3))} {n(-L)} 0z" '
                           f'fill="{LIGHT}" fill-opacity="{rng.uniform(0.05, 0.1):.3f}"></path>')
    return ''.join(out)

def cathedral(W, H, rng, cy, tip, open_right=True, rings=16):
    """Gefladert: zugespitzte, unregelmäßige Bögen (Parabeln mit Rauschen), Abstände wechselnd eng/weit."""
    out, r = [], rng.uniform(3, 6)
    end = W + 10 if open_right else -10
    for k in range(rings):
        r += rng.uniform(3, 7) if rng.random() < 0.6 else rng.uniform(9, 17)
        t = tip - (k * rng.uniform(9, 16)) * (1 if open_right else -1)
        span = abs(end - t)
        ex = rng.uniform(0.55, 0.8)
        ph, amp = rng.uniform(0, 6.3), rng.uniform(1, 4)
        up, lo = [], []
        sl = rng.uniform(0.9, 1.1)
        for i in range(0, 41):
            f = i / 40
            x = t + (end - t) * f
            w = r * (f ** ex) + amp * math.sin(f * 7 + ph) * f
            up.append((x, cy - w - k * 0.6)); lo.append((x, cy + w * sl + k * 0.4))
        d = poly(list(reversed(up)) + lo[1:])
        if rng.random() < 0.55:
            out.append(f'<path d="{d}" fill="none" stroke="{LIGHT}" stroke-opacity="{rng.uniform(0.035, 0.08):.3f}" stroke-width="{n(rng.uniform(3, 9))}"></path>')
        out.append(f'<path d="{d}" fill="none" stroke="{DARK}" stroke-opacity="{rng.uniform(0.2, 0.45):.2f}" stroke-width="{n(rng.uniform(0.7, 2.6))}" stroke-linejoin="round"></path>')
    return ''.join(out)

def pores(W, H, rng, k):
    return ''.join(f'<path d="M{n(rng.uniform(0, W))} {n(rng.uniform(0, H))} h{n(rng.uniform(2, 6))}" stroke="{DARK}" '
                   f'stroke-opacity="{rng.uniform(0.15, 0.35):.2f}" stroke-width="1.1" stroke-linecap="round"></path>' for _ in range(k))

def crack(x, y, L, rng):
    pts, cx = [], x
    for i in range(10):
        pts.append((cx, y + rng.uniform(-1.5, 1.5))); cx += L / 9
    return (f'<path d="{poly(pts)}" fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="1.6"></path>'
            f'<path d="{poly([(px, py + 1.6) for px, py in pts])}" fill="none" stroke="{LIGHT}" stroke-opacity="0.08" stroke-width="1"></path>')

def light_patch(cx, cy, rx, ry, rng):
    """Heller, ausgeblichener Fleck (Vorlage: Bretterwand mit weißlichen Stellen)."""
    GRAD.append('<radialGradient id="holz-lp"><stop offset="0" stop-color="#f3e6cf" stop-opacity="0.11"></stop>'
                '<stop offset="0.6" stop-color="#f3e6cf" stop-opacity="0.04"></stop><stop offset="1" stop-color="#f3e6cf" stop-opacity="0"></stop></radialGradient>')
    return f'<ellipse cx="{n(cx)}" cy="{n(cy)}" rx="{n(rx)}" ry="{n(ry)}" fill="url(#holz-lp)"></ellipse>'

def pin_knot(x, y, rng):
    r = rng.uniform(1.8, 3.6)
    return (f'<ellipse cx="{n(x)}" cy="{n(y)}" rx="{n(r * 2.4)}" ry="{n(r * 1.5)}" fill="none" stroke="{DARK}" stroke-opacity="0.3" stroke-width="1"></ellipse>'
            f'<ellipse cx="{n(x)}" cy="{n(y)}" rx="{n(r * 1.2)}" ry="{n(r)}" fill="{DARK}" fill-opacity="0.7"></ellipse>')

def knot_rings(kx, ky, rx, ry, rng):
    """Ringe rund um das Astloch, nach außen exzentrisch auslaufend (Vorlage: Kiefer mit zwei Ästen)."""
    out = []
    for i in range(1, 6):
        f = 1.6 + i * 0.55
        out.append(f'<ellipse cx="{n(kx + i * rng.uniform(1, 3))}" cy="{n(ky + rng.uniform(-1, 1))}" rx="{n(rx * f * 1.25)}" ry="{n(ry * f * 0.85)}" '
                   f'fill="none" stroke="{DARK}" stroke-opacity="{0.32 - i * 0.04:.2f}" stroke-width="{n(1.4 - i * 0.12)}"></ellipse>')
    return ''.join(out)

def plank(x, y, L, h, rng, ring_chance=0.22, step=28, dense=(0.9, 1.4)):
    """Ein Brett: eigener Farbton, feine Maserung, ab und zu Astloch mit Ringen, Fladerung, heller Fleck, Punktäste."""
    g = [f'<svg x="{n(x)}" y="{n(y)}" width="{n(L)}" height="{n(h)}" overflow="hidden">',
         woodtint(L, h, rng, 0.2), tone(L, h, rng, light=rng.random() < 0.55)]
    kn = []
    if rng.random() < 0.45:
        kn.append((rng.uniform(50, max(60, L - 50)), h * rng.uniform(0.3, 0.7), rng.uniform(9, 15), rng.uniform(5.5, 9)))
        if L > 520 and rng.random() < 0.35:
            kn.append((rng.uniform(50, L - 50), h * rng.uniform(0.3, 0.7), rng.uniform(7, 11), rng.uniform(4.5, 7)))
    if not kn and rng.random() < ring_chance:
        g.append(cathedral(L, h, rng, cy=h * rng.uniform(0.4, 0.6), tip=L * rng.uniform(0.3, 0.7),
                           open_right=rng.random() < 0.5, rings=rng.randint(7, 10)))
        g.append(straight_grain(L, h, rng, dense=0.45, step=step))
    else:
        g.append(straight_grain(L, h, rng, knots=kn, dense=rng.uniform(*dense), step=step))
    for k in kn:
        g.append(knot_rings(*k, rng)); g.append(knot_svg(*k, rng, rot=rng.uniform(-6, 6)))
    if rng.random() < 0.3:
        g.append(light_patch(rng.uniform(0, L), h * rng.uniform(0.3, 0.7), rng.uniform(50, 120), h * rng.uniform(0.25, 0.4), rng))
    for _ in range(rng.choice([0, 0, 1, 2])):
        g.append(pin_knot(rng.uniform(10, L - 10), rng.uniform(8, h - 8), rng))
    g.append('</svg>')
    return ''.join(g)

def planks(W, H, rng, hmin, hmax, Lmin, Lmax, ring_chance=0.22, y=None, step=28, dense=(0.9, 1.4)):
    """Waagrechte Bretter mit versetzten Stößen, jedes anders."""
    out, y = [], (-rng.uniform(0, 30) if y is None else y)
    while y < H:
        h = rng.uniform(hmin, hmax)
        x = -rng.uniform(0, Lmin * 0.8)
        while x < W:
            L = rng.uniform(Lmin, Lmax)
            out.append(plank(x, y, L, h, rng, ring_chance, step, dense))
            out.append(f'<path d="M{n(x + L + 1.5)} {n(y)} v{n(h)}" stroke="#000" stroke-opacity="0.65" stroke-width="3"></path>')
            x += L + 3
        out.append(f'<path d="M0 {n(y + h + 1.5)} H{W}" stroke="#000" stroke-opacity="0.7" stroke-width="3"></path>'
                   f'<path d="M0 {n(y + h + 3.5)} H{W}" stroke="{LIGHT}" stroke-opacity="0.07" stroke-width="1"></path>')
        y += h + 3
    return ''.join(out)

def holz(slot, W, H, rng):
    if slot == 'wall':
        return planks(W, H, rng, 58, 92, 380, 820, step=60, dense=(0.6, 0.95))
    if slot in ('s1', 'w1', 's6'):  # Kacheln aus mehreren Brettern
        return planks(W, H, rng, *{'s1': (62, 78, 300, 520), 'w1': (96, 118, 420, 700), 's6': (98, 112, 300, 420)}[slot], ring_chance=0.35, step=40, dense=(0.8, 1.2))
    out = [tone(W, H, rng, light={'hero': True, 'w1': False, 'w2': True, 's1': False, 's2': True, 's3': False,
                                  's4': True, 's5': False, 's6': True}[slot]), woodtint(W, H, rng)]
    if slot == 'hero':
        out.append(cathedral(W, H, rng, cy=H * 0.46, tip=W * 0.42, open_right=True, rings=22)); out.append(straight_grain(W, H * 0.16, rng, dense=1.2))
        out.append(knot_svg(W * 0.84, H * 0.2, 18, 11, rng, rot=-8))
        out.append(pores(W, H, rng, 60))
    elif slot == 'w1':
        k = (W * 0.8, H * 0.5, 13, 9)
        out.append(straight_grain(W, H, rng, knots=[k])); out.append(knot_svg(*k, rng, rot=4)); out.append(pores(W, H, rng, 30))
    elif slot == 'w2':
        out.append(cathedral(W, H, rng, cy=H * 0.5, tip=W * 0.7, open_right=False, rings=16)); out.append(pores(W, H, rng, 30))
    elif slot == 's1':
        out.append(straight_grain(W, H, rng, dense=1.5)); out.append(pores(W, H, rng, 18))
    elif slot == 's2':
        out.append(cathedral(W, H, rng, cy=H * 0.38, tip=W * 0.3, open_right=True, rings=12))
    elif slot == 's3':
        k = (W * 0.78, H * 0.22, 9, 6)
        out.append(straight_grain(W, H, rng, knots=[k])); out.append(knot_svg(*k, rng, rot=-12))
    elif slot == 's4':
        out.append(straight_grain(W, H, rng, dense=0.7)); out.append(crack(W * 0.45, H * 0.3, W * 0.45, rng))
    elif slot == 's5':
        out.append(cathedral(W, H, rng, cy=H * 0.36, tip=W * 0.82, open_right=False, rings=12)); out.append(pores(W, H, rng, 14))
    elif slot == 's6':
        out.append(straight_grain(W, H, rng, dense=1.1, flecks=True))
    return ''.join(out)

# =====================================================================  ZIEGEL
BRICK = ['#3a221d', '#36201b', '#3e241e', '#33201b', '#42271f', '#3b2420']
BURNT = ['#22110e', '#1b0d0b', '#28150f']

def brick(x, y, w, h, rng, detail=True):
    c = rng.choice(BURNT) if rng.random() < 0.09 else rng.choice(BRICK)
    s = [f'<rect x="{n(x)}" y="{n(y)}" width="{n(w)}" height="{n(h)}" rx="1.5" fill="{c}"></rect>']
    if rng.random() < 0.22:  # geflammtes Ende
        ew = rng.uniform(8, 16); ex = x if rng.random() < 0.5 else x + w - ew
        s.append(f'<rect x="{n(ex)}" y="{n(y)}" width="{n(ew)}" height="{n(h)}" rx="1.5" fill="#000" fill-opacity="0.22"></rect>')
    if not detail:
        return ''.join(s)
    s.append(f'<path d="M{n(x + 1)} {n(y + 1)} h{n(w - 2)}" stroke="#ffe3d3" stroke-opacity="0.08" stroke-width="1"></path>')
    for _ in range(1):
        s.append(f'<circle cx="{n(rng.uniform(x + 3, x + w - 3))}" cy="{n(rng.uniform(y + 3, y + h - 3))}" r="{n(rng.uniform(0.6, 1.4))}" '
                 f'fill="{"#ffe3d3" if rng.random() < 0.5 else "#000"}" fill-opacity="0.18"></circle>')
    return ''.join(s)

def wall_bricks(W, H, rng, y0=0, y1=None, bw=56, bh=20, m=4, flemish=False, detail=True, xr=None):
    out, y, row = [], y0, 0
    y1 = H if y1 is None else y1
    while y < y1:
        off = (row % 2) * (bw + m) / 2
        x = -off
        i = 0
        while x < W:
            w = (bw if not flemish or i % 2 == 0 else bw * 0.45)
            if xr is None or (x + w > xr[0] and x < xr[1]):
                out.append(brick(x, y, w, bh, rng, detail))
            x += w + m; i += 1
        y += bh + m; row += 1
    return ''.join(out)

def soldier(W, y, rng, h=46, bw=20, m=4, detail=True):
    out, x = [], -rng.uniform(0, 10)
    while x < W:
        out.append(brick(x, y, bw, h, rng, detail)); x += bw + m
    return ''.join(out)

def zbase(W, H, op=0.09):
    return f'<rect width="{W}" height="{H}" fill="#cdb5a6" fill-opacity="{op}"></rect>'

def ziegel(slot, W, H, rng):
    if slot == 'wall':
        out = [zbase(W, H, 0.13)]
        GRAD.append('<pattern id="ziegel-wallpat" patternUnits="userSpaceOnUse" width="480" height="96">'
                    + zbase(480, 96) + wall_bricks(480, 96, rng, detail=False) + '</pattern>')
        out.append(f'<rect width="{W}" height="{H}" fill="url(#ziegel-wallpat)"></rect>')
        out.append(soldier(W, 96, rng, detail=False))
        out.append(soldier(W, H - 52, rng, detail=False))
        out.append(f'<rect width="{W}" height="{H}" fill="#000" fill-opacity="0.42"></rect>')
        return ''.join(out)
    out = [putz(W, H, rng)]
    if slot == 'hero':
        cx, cy, r0, r1 = W * 0.78, H * 0.42, 70, 112
        out.append(patch(W, H, rng, cx, cy + 10, 175, 190, 'zp-hero'))
        out.append(f'<path d="M{n(cx - r0)} {n(cy)} A{r0} {r0} 0 0 1 {n(cx + r0)} {n(cy)} V{n(cy + 70)} H{n(cx - r0)} Z" fill="#0d0605" fill-opacity="0.6"></path>')
        out.append(f'<rect x="{n(cx - r0 - 8)}" y="{n(cy + 70)}" width="{n(2 * r0 + 16)}" height="12" fill="#5a3429"></rect>'
                   f'<rect x="{n(cx - r0 - 8)}" y="{n(cy + 82)}" width="{n(2 * r0 + 16)}" height="4" fill="#000" fill-opacity="0.5"></rect>')
        k = 15
        for i in range(k):
            a0, a1 = math.pi + i * math.pi / k + 0.012, math.pi + (i + 1) * math.pi / k - 0.012
            pp = [(cx + r0 * math.cos(a0), cy + r0 * math.sin(a0)), (cx + r1 * math.cos(a0), cy + r1 * math.sin(a0)),
                  (cx + r1 * math.cos(a1), cy + r1 * math.sin(a1)), (cx + r0 * math.cos(a1), cy + r0 * math.sin(a1))]
            col = '#6a3d2f' if i == k // 2 else rng.choice(BRICK_HI)
            out.append(f'<path d="{poly(pp)} Z" fill="{col}"></path>')
        out.append(f'<path d="M{n(cx - r0)} {n(cy)} A{r0} {r0} 0 0 1 {n(cx + r0)} {n(cy)}" fill="none" stroke="#000" stroke-opacity="0.5" stroke-width="3"></path>')
    elif slot == 'w1':
        out.append(patch(W, H, rng, W * 0.8, H * 0.28, 120, 60, 'zp-w1'))
    elif slot == 'w2':
        out.append(patch(W, H, rng, W * 0.95, H * 0.7, 90, 80, 'zp-w2')); out.append(anchor(W * 0.7, 62, rng))
    elif slot == 's1':
        out.append(patch(W, H, rng, W * 0.9, 20, 90, 70, 'zp-s1', flemish=True))
    elif slot == 's2':
        out.append(patch(W, H, rng, W * 0.85, H * 0.45, 60, 75, 'zp-s2'))
        GRAD.append('<radialGradient id="effl"><stop offset="0" stop-color="#f4ece4" stop-opacity="0.22"></stop><stop offset="1" stop-color="#f4ece4" stop-opacity="0"></stop></radialGradient>')
        out.append(f'<ellipse cx="{n(W * 0.8)}" cy="{n(H * 0.25)}" rx="70" ry="40" fill="url(#effl)"></ellipse>')
    elif slot == 's3':
        out.append(patch(W, H, rng, W * 0.78, H * 0.3, 55, 42, 'zp-s3'))
        out.append(f'<path d="M{n(W * 0.68)} {n(H * 0.3 - 6)} h26 l8 10 l-6 10 h-30 z" fill="#0d0605" fill-opacity="0.85"></path>')
    elif slot == 's4':
        out.append(anchor(W * 0.8, 56, rng)); out.append(patch(W, H, rng, W, H * 0.85, 50, 40, 'zp-s4'))
    elif slot == 's5':  # Zahnfries oben, auf dem Putz gut sichtbar
        for x in range(4, W, 28):
            out.append(f'<rect x="{x}" y="0" width="18" height="18" fill="{rng.choice(BRICK_HI)}"></rect>'
                       f'<rect x="{x}" y="18" width="18" height="5" fill="#000" fill-opacity="0.45"></rect>')
        out.append(patch(W, H, rng, W * 0.92, H * 0.6, 45, 55, 'zp-s5'))
    elif slot == 's6':
        out.append(patch(W, H, rng, W * 0.85, H * 0.2, 70, 55, 'zp-s6'))
        GRAD.append('<linearGradient id="soot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.5"></stop><stop offset="1" stop-color="#000" stop-opacity="0"></stop></linearGradient>')
        out.append(f'<path d="M{n(W * 0.55)} 0 h70 l-14 {n(H * 0.7)} h-30 z" fill="url(#soot)"></path>')
    return ''.join(out)

BRICK_HI = ['#5a3328', '#4e2c23', '#62392c', '#55302a', '#4a2a22']

def putz(W, H, rng):
    """Kalkputz: heller Grundton, wolkig, feine Körnung."""
    out = [f'<rect width="{W}" height="{H}" fill="#e6cdb6" fill-opacity="0.085"></rect>']
    for _ in range(int(W * H / 5000)):
        out.append(f'<ellipse cx="{n(rng.uniform(0, W))}" cy="{n(rng.uniform(0, H))}" rx="{n(rng.uniform(14, 50))}" ry="{n(rng.uniform(10, 34))}" '
                   f'fill="{"#f2e2d2" if rng.random() < 0.5 else "#000"}" fill-opacity="{rng.uniform(0.01, 0.025):.3f}"></ellipse>')
    for _ in range(int(W * H / 1400)):
        out.append(f'<circle cx="{n(rng.uniform(0, W))}" cy="{n(rng.uniform(0, H))}" r="{n(rng.uniform(0.5, 1.2))}" '
                   f'fill="{"#f2e2d2" if rng.random() < 0.4 else "#000"}" fill-opacity="{rng.uniform(0.12, 0.25):.2f}"></circle>')
    return ''.join(out)

def patch(W, H, rng, cx, cy, rx, ry, pid, flemish=False):
    """Abgeplatzter Putz: unregelmäßige Öffnung mit Mauerwerk, Schatten- und Lichtkante."""
    pts = []
    for i in range(22):
        a = i * 2 * math.pi / 22
        f = rng.uniform(0.62, 1.0)
        pts.append((cx + math.cos(a) * rx * f, cy + math.sin(a) * ry * f))
    d = poly(pts) + ' Z'
    GRAD.append(f'<clipPath id="{pid}"><path d="{d}"></path></clipPath>')
    y0, y1 = max(-24, cy - ry - 24), min(H, cy + ry + 24)
    y0 = y0 - (y0 % 24)
    bricks = wall_bricks(W, H, rng, y0=y0, y1=y1, flemish=flemish, detail=True, xr=(cx - rx - 60, cx + rx + 4))
    return (f'<path d="{d}" fill="#120807"></path>'
            f'<g clip-path="url(#{pid})">{bricks}<path d="{d}" fill="none" stroke="#000" stroke-opacity="0.6" stroke-width="7"></path></g>'
            f'<path d="{d}" fill="none" stroke="#f2e2d2" stroke-opacity="0.22" stroke-width="1.3" transform="translate(-1 -1)"></path>')

def anchor(x, y, rng):  # Maueranker (S-Form) mit Bolzen
    return (f'<g transform="translate({n(x)} {n(y)}) rotate({rng.uniform(-8, 8):.1f})">'
            f'<path d="M0 -34 C-18 -30 -18 -10 0 -6 C18 -2 18 22 0 30" fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="9" stroke-linecap="round"></path>'
            f'<path d="M0 -34 C-18 -30 -18 -10 0 -6 C18 -2 18 22 0 30" fill="none" stroke="#5b4a42" stroke-width="6" stroke-linecap="round"></path>'
            f'<circle cx="0" cy="-2" r="6" fill="#3a2e28" stroke="#000" stroke-opacity="0.6" stroke-width="2"></circle>'
            f'<circle cx="-1.5" cy="-3.5" r="1.8" fill="#c9b2a2" fill-opacity="0.4"></circle></g>')

# =====================================================================  MOOS
GREENS = ['#5a6a2c', '#6f7d3a', '#83933f', '#97a84c', '#4b5a24', '#a8b85c', '#7c8a30', '#b9c46a']
MOSSTINT = ['#3d4a1a', '#55602a', '#2f3a18', '#6a6a2a']

def clump(cx, cy, rx, ry, rng, k=110):
    out = [f'<ellipse cx="{n(cx)}" cy="{n(cy)}" rx="{n(rx * 0.95)}" ry="{n(ry * 0.8)}" fill="#000" fill-opacity="0.1"></ellipse>']
    for _ in range(k):
        a, rr = rng.uniform(0, 6.283), abs(rng.gauss(0, 0.45))
        x, y = cx + math.cos(a) * rr * rx, cy + math.sin(a) * rr * ry
        rr2 = rng.uniform(1.8, 6.5)
        out.append(f'<circle cx="{n(x)}" cy="{n(y)}" r="{n(rr2)}" fill="{rng.choice(GREENS)}" fill-opacity="{rng.uniform(0.3, 0.7):.2f}"></circle>')
        if rng.random() < 0.25:
            out.append(f'<circle cx="{n(x - rr2 * 0.3)}" cy="{n(y - rr2 * 0.3)}" r="{n(rr2 * 0.35)}" fill="#d6e08a" fill-opacity="0.35"></circle>')
    for _ in range(int(k / 9)):  # Sporenkapseln
        a = rng.uniform(math.pi * 1.1, math.pi * 1.9)
        x, y = cx + math.cos(a) * rx * 0.5, cy + math.sin(a) * ry * 0.5
        L, bend = rng.uniform(14, 34), rng.uniform(-8, 8)
        tx, ty = x + bend, y - L
        out.append(f'<path d="M{n(x)} {n(y)} Q{n(x + bend * 0.2)} {n(y - L * 0.6)} {n(tx)} {n(ty)}" fill="none" stroke="#c2ad62" stroke-opacity="0.45" stroke-width="1"></path>'
                   f'<ellipse cx="{n(tx)}" cy="{n(ty)}" rx="1.6" ry="3.4" transform="rotate({n(bend * 2)} {n(tx)} {n(ty)})" fill="#d2a94e" fill-opacity="0.6"></ellipse>')
    return ''.join(out)

def fern(x, y, L, ang, rng, op=0.3):
    out, pts = [], []
    for i in range(13):
        t = i / 12
        a = math.radians(ang) + t * 0.55
        pts.append((x + math.cos(a) * L * t, y + math.sin(a) * L * t))
    out.append(f'<path d="{poly(pts)}" fill="none" stroke="#9fb35c" stroke-opacity="{op + 0.1:.2f}" stroke-width="1.8"></path>')
    for i in range(1, 12):
        px, py = pts[i]
        t = i / 12; s = (1 - t) * 1.15 + 0.25
        a = math.degrees(math.radians(ang) + t * 0.55)
        for side in (-1, 1):
            out.append(f'<path transform="translate({n(px)} {n(py)}) rotate({n(a + side * 62)}) scale({n(s)})" d="M0 0 C5 -5 14 -5 20 -1 C14 3 5 3 0 0Z" '
                       f'fill="#9fb35c" fill-opacity="{op:.2f}"></path>')
    return ''.join(out)

def ivy(pts, rng, op=0.3):
    out = [f'<path d="{poly(pts)}" fill="none" stroke="#6f6a3a" stroke-opacity="{op + 0.15:.2f}" stroke-width="2"></path>']
    for i, (x, y) in enumerate(pts[1:-1]):
        if i % 2: continue
        a, s = rng.uniform(0, 360), rng.uniform(0.7, 1.2)
        out.append(f'<path transform="translate({n(x)} {n(y)}) rotate({n(a)}) scale({n(s)})" '
                   f'd="M0 0 C-4 -6 -12 -6 -12 -14 C-12 -20 -4 -20 0 -14 C4 -20 12 -20 12 -14 C12 -6 4 -6 0 0Z" '
                   f'fill="{rng.choice(GREENS[1:])}" fill-opacity="{op:.2f}"></path>')
    return ''.join(out)

def vine_path(x0, y0, x1, y1, rng, k=14, amp=24):
    pts = []
    for i in range(k + 1):
        t = i / k
        pts.append((x0 + (x1 - x0) * t + rng.uniform(-6, 6), y0 + (y1 - y0) * t + math.sin(t * 9 + rng.uniform(0, 1)) * amp))
    return pts

def lichen(x, y, rng, k=5):
    out = []
    for _ in range(k):
        cx, cy, r = x + rng.uniform(-30, 30), y + rng.uniform(-20, 20), rng.uniform(5, 14)
        out.append(f'<circle cx="{n(cx)}" cy="{n(cy)}" r="{n(r)}" fill="#c9cfa8" fill-opacity="0.07" stroke="#c9cfa8" stroke-opacity="0.22" stroke-width="1.2"></circle>'
                   f'<circle cx="{n(cx)}" cy="{n(cy)}" r="{n(r * 0.45)}" fill="none" stroke="#c9cfa8" stroke-opacity="0.15"></circle>')
    return ''.join(out)

def drops(W, H, rng, k):
    out = []
    for _ in range(k):
        x, y, r = rng.uniform(W * 0.5, W - 10), rng.uniform(10, H * 0.5), rng.uniform(2, 3.6)
        out.append(f'<circle cx="{n(x)}" cy="{n(y)}" r="{n(r)}" fill="#e8f0d0" fill-opacity="0.16"></circle>'
                   f'<circle cx="{n(x - r * 0.35)}" cy="{n(y - r * 0.35)}" r="{n(r * 0.3)}" fill="#ffffff" fill-opacity="0.5"></circle>')
    return ''.join(out)

def grass(x0, x1, H, rng, k=22):
    out = []
    for _ in range(k):
        x, L, b = rng.uniform(x0, x1), rng.uniform(18, 46), rng.uniform(-14, 14)
        out.append(f'<path d="M{n(x)} {H} Q{n(x + b * 0.3)} {n(H - L * 0.6)} {n(x + b)} {n(H - L)}" fill="none" stroke="{rng.choice(GREENS)}" '
                   f'stroke-opacity="{rng.uniform(0.3, 0.55):.2f}" stroke-width="{n(rng.uniform(1, 2.2))}" stroke-linecap="round"></path>')
    return ''.join(out)

def litter(W, H, rng, k):
    out = []
    for _ in range(k):
        x, y, a, sc = rng.uniform(W * 0.35, W), rng.uniform(0, H), rng.uniform(0, 360), rng.uniform(0.5, 1)
        out.append(f'<path transform="translate({n(x)} {n(y)}) rotate({n(a)}) scale({n(sc)})" d="M0 0 C5 -6 14 -6 20 -1 C14 3 5 3 0 0Z" '
                   f'fill="{rng.choice(["#8a7a3a", "#9a8a40", "#6f7d3a", "#a07a3a"])}" fill-opacity="{rng.uniform(0.15, 0.3):.2f}"></path>')
    return ''.join(out)

def moos(slot, W, H, rng):
    out = [tone(W, H, rng), f'<rect width="{W}" height="{H}" fill="{rng.choice(MOSSTINT)}" fill-opacity="{rng.uniform(0.12, 0.25):.2f}"></rect>']
    if slot == 'wall':
        out.append(ivy(vine_path(-20, 140, W * 0.55, 40, rng, k=22, amp=30), rng, 0.22))
        out.append(ivy(vine_path(W + 20, 300, W * 0.6, H + 20, rng, k=18, amp=26), rng, 0.2))
        out.append(clump(60, H, 140, 40, rng, 160)); out.append(clump(W - 80, 0, 160, 46, rng, 160))
        out.append(lichen(W * 0.3, H * 0.6, rng, 6)); out.append(lichen(W * 0.85, H * 0.45, rng, 5))
        out.append(ivy(vine_path(W * 0.3, -10, W * 0.75, 110, rng, k=16, amp=14), rng, 0.26))
        out.append(ivy(vine_path(-10, H * 0.5, 40, H + 10, rng, k=12, amp=10), rng, 0.24))
        for x in range(0, W + 120, 150):
            out.append(clump(x + rng.uniform(-30, 30), H + 4, rng.uniform(80, 130), 26, rng, 70))
        out.append(fern(W * 0.48, -10, 150, 80, rng, 0.2)); out.append(fern(W + 6, H * 0.35, 160, 160, rng, 0.2))
        out.append(grass(0, W, H, rng, 40))
        return ''.join(out)
    if slot == 'hero':
        out.append(fern(W - 20, -10, 260, 118, rng, 0.32)); out.append(fern(W + 10, 70, 190, 150, rng, 0.24)); out.append(fern(W * 0.62, -14, 150, 95, rng, 0.18))
        out.append(clump(W - 60, H - 2, 200, 58, rng, 260)); out.append(clump(W * 0.45, H + 6, 130, 30, rng, 120))
        out.append(ivy(vine_path(W + 8, H * 0.2, W * 0.78, H * 0.95, rng, k=10, amp=12), rng, 0.32))
        out.append(lichen(W * 0.7, H * 0.5, rng, 4)); out.append(litter(W, H, rng, 10)); out.append(drops(W, H, rng, 7))
    elif slot == 'w1':
        out.append(clump(W * 0.72, H + 4, 220, 40, rng, 220)); out.append(lichen(W * 0.85, 40, rng, 5)); out.append(fern(W + 6, H * 0.15, 120, 170, rng, 0.22))
    elif slot == 'w2':
        out.append(ivy(vine_path(W * 0.35, -6, W + 10, 70, rng, k=12, amp=18), rng, 0.34)); out.append(clump(W, H, 110, 50, rng, 150)); out.append(drops(W, H, rng, 4))
    elif slot == 's1':
        out.append(clump(W, 0, 120, 74, rng, 180)); out.append(litter(W, H, rng, 5))
    elif slot == 's2':
        out.append(lichen(W * 0.75, 50, rng, 6)); out.append(fern(W + 6, 120, 130, 200, rng, 0.3)); out.append(clump(W, H, 70, 40, rng, 90))
    elif slot == 's3':
        out.append(grass(W * 0.5, W, H, rng, 30)); out.append(clump(W * 0.85, H, 90, 28, rng, 120)); out.append(fern(W + 4, 10, 100, 150, rng, 0.22))
    elif slot == 's4':
        out.append(ivy(vine_path(W + 10, -10, W * 0.55, H * 0.7, rng, k=10, amp=14), rng, 0.34)); out.append(clump(W, 0, 60, 34, rng, 80))
    elif slot == 's5':
        out.append(clump(W - 10, 20, 110, 56, rng, 170)); out.append(litter(W, H, rng, 6)); out.append(drops(W, H, rng, 5))
    elif slot == 's6':
        out.append(fern(W - 10, -6, 150, 125, rng, 0.34)); out.append(lichen(W * 0.6, 30, rng, 3)); out.append(clump(W, H, 80, 36, rng, 110))
    return ''.join(out)

# =====================================================================  MESSING
GOLD = '#f0c987'

def brushed(W, H, rng, vertical=False):
    out, p = [], 0.0
    L, S = (H, W) if vertical else (W, H)
    while p < S:
        p += rng.uniform(1.6, 3.6)
        a = rng.uniform(-20, L * 0.4); b = rng.uniform(L * 0.5, L + 20)
        col = GOLD if rng.random() < 0.7 else '#000'
        op = rng.uniform(0.015, 0.06) if col == GOLD else rng.uniform(0.05, 0.12)
        d = f'M{n(p)} {n(a)} V{n(b)}' if vertical else f'M{n(a)} {n(p)} H{n(b)}'
        out.append(f'<path d="{d}" stroke="{col}" stroke-opacity="{op:.3f}" stroke-width="0.7"></path>')
    return ''.join(out)

def bevel(W, H):
    return (f'<path d="M2 {H - 2} V2 H{W - 2}" fill="none" stroke="{GOLD}" stroke-opacity="0.35" stroke-width="2"></path>'
            f'<path d="M2 {H - 1.5} H{W - 1.5} V2" fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="2.5"></path>')

def screw(x, y, rng, r=6):
    a = rng.uniform(0, 180)
    return (f'<circle cx="{n(x)}" cy="{n(y)}" r="{r + 1.5}" fill="#000" fill-opacity="0.35"></circle>'
            f'<circle cx="{n(x)}" cy="{n(y)}" r="{r}" fill="#8a7148"></circle>'
            f'<circle cx="{n(x - 1.5)}" cy="{n(y - 1.5)}" r="{r * 0.7}" fill="{GOLD}" fill-opacity="0.35"></circle>'
            f'<path d="M{n(x - r * 0.8)} {n(y)} H{n(x + r * 0.8)}" transform="rotate({n(a)} {n(x)} {n(y)})" stroke="#1a140c" stroke-width="1.8" stroke-linecap="round"></path>')

def screws(W, H, rng, inset=16):
    return ''.join(screw(x, y, rng) for x, y in [(inset, inset), (W - inset, inset), (inset, H - inset), (W - inset, H - inset)])

def stepped_corner(x, y, sx, sy, k=3, s=10, op=0.4):
    out = []
    for i in range(k):
        o = 6 + i * 7
        d = f'M{n(x + sx * o)} {n(y + sy * (o + s * (k - i) + 18))} V{n(y + sy * o)} H{n(x + sx * (o + s * (k - i) + 18))}'
        out.append(f'<path d="{d}" fill="none" stroke="{GOLD}" stroke-opacity="{op - i * 0.08:.2f}" stroke-width="1.4"></path>')
    return ''.join(out)

def sunburst(cx, cy, R, a0, a1, rng, rays=13, op=0.3):
    out = []
    for i in range(rays):
        a = math.radians(a0 + (a1 - a0) * i / (rays - 1))
        r0 = R * 0.28
        out.append(f'<path d="M{n(cx + r0 * math.cos(a))} {n(cy + r0 * math.sin(a))} L{n(cx + R * math.cos(a))} {n(cy + R * math.sin(a))}" '
                   f'stroke="{GOLD}" stroke-opacity="{op * (0.6 if i % 2 else 1):.2f}" stroke-width="{1.6 if i % 2 == 0 else 0.9}"></path>')
    for f in (0.28, 0.33, 0.62, 0.66, 1.0):
        r = R * f
        x0, y0 = cx + r * math.cos(math.radians(a0)), cy + r * math.sin(math.radians(a0))
        x1, y1 = cx + r * math.cos(math.radians(a1)), cy + r * math.sin(math.radians(a1))
        out.append(f'<path d="M{n(x0)} {n(y0)} A{n(r)} {n(r)} 0 0 1 {n(x1)} {n(y1)}" fill="none" stroke="{GOLD}" stroke-opacity="{op:.2f}" stroke-width="1.3"></path>')
    out.append(f'<circle cx="{n(cx)}" cy="{n(cy)}" r="{n(R * 0.12)}" fill="{GOLD}" fill-opacity="{op * 0.6:.2f}"></circle>')
    return ''.join(out)

def guilloche(cx, cy, R, k=28, op=0.07):
    return ''.join(f'<circle cx="{n(cx + R * 0.35 * math.cos(i * 2 * math.pi / k))}" cy="{n(cy + R * 0.35 * math.sin(i * 2 * math.pi / k))}" r="{n(R * 0.65)}" '
                   f'fill="none" stroke="{GOLD}" stroke-opacity="{op}" stroke-width="0.8"></circle>' for i in range(k))

def chevrons(x, y, w, k=3, h=16, op=0.3):
    out = []
    for i in range(k):
        yy = y + i * 9
        pts, xx, up = [], x, True
        while xx <= x + w:
            pts.append((xx, yy + (0 if up else h))); xx += h; up = not up
        out.append(f'<path d="{poly(pts)}" fill="none" stroke="{GOLD}" stroke-opacity="{op - i * 0.07:.2f}" stroke-width="1.3"></path>')
    return ''.join(out)

def fluting(x, y, w, h, k):
    out = []
    for i in range(k):
        xx, ww = x + i * w / k + 2, w / k - 4
        out.append(f'<rect x="{n(xx)}" y="{n(y)}" width="{n(ww)}" height="{n(h)}" rx="{n(ww / 2)}" fill="{GOLD}" fill-opacity="0.05"></rect>'
                   f'<path d="M{n(xx + 1)} {n(y + ww / 2)} V{n(y + h - ww / 2)}" stroke="#000" stroke-opacity="0.45" stroke-width="2"></path>'
                   f'<path d="M{n(xx + ww - 1)} {n(y + ww / 2)} V{n(y + h - ww / 2)}" stroke="{GOLD}" stroke-opacity="0.35" stroke-width="1.2"></path>')
    return ''.join(out)

def lattice(x, y, w, h, s=18, op=0.16):
    out = []
    for i in range(-int(h / s), int(w / s) + 1):
        out.append(f'<path d="M{n(x + i * s)} {n(y)} l{n(h)} {n(h)}M{n(x + i * s + h)} {n(y)} l{n(-h)} {n(h)}" stroke="{GOLD}" stroke-opacity="{op}" stroke-width="1"></path>')
    return f'<svg x="{n(x)}" y="{n(y)}" width="{n(w)}" height="{n(h)}" overflow="hidden"><g transform="translate({n(-x)} {n(-y)})">' + ''.join(out) + '</g></svg>'

def messing(slot, W, H, rng):
    out = [tone(W, H, rng)]
    if slot == 'wall':
        cell = ['<pattern id="messing-fan" patternUnits="userSpaceOnUse" width="72" height="72">']
        for cx, cy in [(36, 36), (0, 72), (72, 72)]:
            for f, op in [(36, 0.2), (28, 0.1), (20, 0.1), (12, 0.08)]:
                cell.append(f'<path d="M{cx - f} {cy} A{f} {f} 0 0 1 {cx + f} {cy}" fill="none" stroke="{GOLD}" stroke-opacity="{op}" stroke-width="{1.4 if f == 36 else 0.9}"></path>')
            for a in range(15, 180, 30):
                r = math.radians(180 + a)
                cell.append(f'<path d="M{cx} {cy} L{n(cx + 12 * math.cos(r))} {n(cy + 12 * math.sin(r))}" stroke="{GOLD}" stroke-opacity="0.09" stroke-width="0.8"></path>')
        cell.append('</pattern>')
        GRAD.append(''.join(cell))
        out.append(f'<rect width="{W}" height="{H}" fill="url(#messing-fan)"></rect>')
        for x in range(0, W, 4):
            out.append(f'<path d="M{x} 0 V{H}" stroke="{GOLD}" stroke-opacity="{rng.uniform(0.015, 0.04):.3f}" stroke-width="0.8"></path>')
        # Friese: oben unter der Kopfzeile und unten, als Messingleiste mit Kerben
        for y in (96, H - 26):
            out.append(f'<rect x="0" y="{y}" width="{W}" height="12" fill="#8a7148" fill-opacity="0.35"></rect>'
                       f'<path d="M0 {y + 0.5} H{W}" stroke="{GOLD}" stroke-opacity="0.5" stroke-width="1"></path>'
                       f'<path d="M0 {y + 11.5} H{W}" stroke="#000" stroke-opacity="0.6" stroke-width="1.5"></path>')
            out.append(chevrons(0, y + 2, W, k=1, h=8, op=0.35))
        out.append(f'<rect x="8" y="8" width="{W - 16}" height="{H - 16}" fill="none" stroke="{GOLD}" stroke-opacity="0.4" stroke-width="2"></rect>'
                   f'<rect x="15" y="15" width="{W - 30}" height="{H - 30}" fill="none" stroke="{GOLD}" stroke-opacity="0.2" stroke-width="1"></rect>')
        for x, y, sx, sy in [(8, 8, 1, 1), (W - 8, 8, -1, 1), (8, H - 8, 1, -1), (W - 8, H - 8, -1, -1)]:
            out.append(stepped_corner(x, y, sx, sy, k=3, s=14, op=0.5))
        out.append(sunburst(W * 0.62, 0, 110, 15, 165, rng, rays=17, op=0.38))
        return ''.join(out)
    out.append(brushed(W, H, rng, vertical=slot in ('s4', 'w2')))
    if slot == 'hero':
        out.append(guilloche(W * 0.86, H * 0.18, 150))
        out.append(sunburst(W, 0, 190, 90, 180, rng, rays=15, op=0.32))
        for x, y, sx, sy in [(0, 0, 1, 1), (W, 0, -1, 1), (0, H, 1, -1), (W, H, -1, -1)]:
            out.append(stepped_corner(x, y, sx, sy, k=3, s=12, op=0.42))
    elif slot == 'w1':
        out.append(chevrons(W * 0.62, H * 0.42, W * 0.34, k=3, op=0.32)); out.append(screws(W, H, rng))
    elif slot == 'w2':
        out.append(fluting(W * 0.74, 18, W * 0.22, H - 36, 6)); out.append(screws(W, H, rng))
    elif slot == 's1':
        out.append(stepped_corner(W, 0, -1, 1, k=4, s=12, op=0.45)); out.append(screws(W, H, rng, 14))
    elif slot == 's2':
        out.append(sunburst(W, 0, 120, 90, 180, rng, rays=9, op=0.3))
    elif slot == 's3':
        out.append(guilloche(W * 0.82, H * 0.22, 90, k=22, op=0.09)); out.append(screws(W, H, rng, 14))
    elif slot == 's4':
        out.append(fluting(W * 0.6, 16, W * 0.34, H * 0.55, 5))
    elif slot == 's5':
        out.append(lattice(W * 0.45, 16, W * 0.5, 34, op=0.2)); out.append(screws(W, H, rng, 14))
    elif slot == 's6':
        out.append(chevrons(W * 0.5, 22, W * 0.44, k=3, op=0.3))
    return ''.join(out)

# =====================================================================  Zusammenbau
MATS = {'holz': holz, 'ziegel': ziegel, 'moos': moos, 'messing': messing}
DIM = {'holz': 0.28, 'ziegel': 0.3, 'moos': 0.38, 'messing': 0.4}
EDGE = {'holz': ('#f6d7a8', 0.5), 'ziegel': ('#f0dccb', 0.4), 'moos': ('#cfe08e', 0.38), 'messing': ('#f6d79c', 0.7)}
for _k, (_c, _o) in EDGE.items():
    GRAD.append(f'<linearGradient id="edge-{_k}" x1="0" y1="0" x2="1" y2="1">'
                f'<stop offset="0" stop-color="{_c}" stop-opacity="{_o}"></stop><stop offset="0.35" stop-color="{_c}" stop-opacity="{_o * 0.25:.2f}"></stop>'
                f'<stop offset="0.6" stop-color="#000" stop-opacity="0.12"></stop><stop offset="1" stop-color="#000" stop-opacity="0.65"></stop></linearGradient>')

def edge(key, W, H, r):
    """Materialkante: Licht oben links, Schatten unten rechts; Holz mit zusätzlicher Fase, Messing poliert."""
    out = f'<rect x="1.5" y="1.5" width="{W - 3}" height="{H - 3}" rx="{r - 1.5}" fill="none" stroke="url(#edge-{key})" stroke-width="3"></rect>'
    if key == 'holz':
        out += f'<rect x="6" y="6" width="{W - 12}" height="{H - 12}" rx="{r - 6}" fill="none" stroke="#120a05" stroke-opacity="0.45" stroke-width="1.2"></rect>'
    if key == 'messing':
        out += f'<rect x="4.5" y="4.5" width="{W - 9}" height="{H - 9}" rx="{r - 4.5}" fill="none" stroke="#f0c987" stroke-opacity="0.16" stroke-width="1"></rect>'
    return out
# ---------------------------------------------------------------- Ausgabe je Farbwelt
for key, fn in MATS.items():
    GRAD[:] = [g for g in GRAD if g.startswith('<linearGradient id="edge-')]  # Kanten-Verläufe bleiben, der Rest je Farbwelt neu
    syms = []
    for slot, (W, H) in SIZES.items():
        rng = random.Random(f'{key}-{slot}-7')
        body = fn(slot, W, H, rng)
        if slot == 'wall':
            body += f'<rect width="{W}" height="{H}" fill="#000" fill-opacity="{DIM[key]}"></rect>'
        else:
            body += edge(key, W, H, 32 if slot == 'hero' else 28)
        syms.append(f'<symbol id="{key}-{slot}" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice">{body}</symbol>')
    svg = ('<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs>' + ''.join(dict.fromkeys(GRAD)) + ''.join(syms) + '</defs></svg>\n')
    assert 'style=' not in svg  # CSP der Weboberfläche: keine Inline-Stile
    (OUT / f'deko-{key}.svg').write_text(svg, encoding='utf-8')
    print(f'deko-{key}.svg', len(svg) // 1024, 'KB')
