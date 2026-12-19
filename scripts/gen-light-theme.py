#!/usr/bin/env python3
"""Generates src/theme-light.generated.css from the dark stylesheets.

Every colour in style.css and theme-v3.css is converted to its light-theme counterpart and every selector is
prefixed with html[data-theme=light], so the light theme always matches the dark one.
Run:  python3 scripts/gen-light-theme.py
"""
import colorsys, re, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent / 'src'
SRC = ['style.css', 'theme-v3.css']
OUT = ROOT / 'theme-light.generated.css'
P = 'html[data-theme=light]'

def tokenize(css):
    css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)
    i, n, rules = 0, len(css), []
    def block(i):
        out = []
        while i < n:
            while i < n and css[i] in ' \t\r\n;': i += 1
            if i >= n or css[i] == '}': return out, i + 1
            j, depth, q = i, 0, None
            while j < n:
                ch = css[j]
                if q:
                    if ch == q and css[j-1] != '\\': q = None
                elif ch in '"\'': q = ch
                elif ch == '(': depth += 1
                elif ch == ')': depth -= 1
                elif depth == 0 and ch in '{;': break
                j += 1
            head = css[i:j].strip()
            if j >= n: return out, n
            if css[j] == ';':
                out.append((head, None)); i = j + 1; continue
            if head.startswith('@') and re.match(r'@(media|supports|layer)', head):
                inner, i = block(j + 1); out.append((head, inner)); continue
            # plain rule or @keyframes/@font-face: read the body verbatim up to the matching brace
            depth, k = 1, j + 1
            while k < n and depth:
                if css[k] == '{': depth += 1
                elif css[k] == '}': depth -= 1
                k += 1
            if head.startswith('@'): i = k; continue
            out.append((head, css[j+1:k-1])); i = k
        return out, i
    return block(0)[0]

HEX = re.compile(r'#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b')
FN = re.compile(r'rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)')

def convert(r, g, b, keep_dark=False):
    h, l, sl = colorsys.rgb_to_hls(r/255, g/255, b/255)
    hh, sv, v = colorsys.rgb_to_hsv(r/255, g/255, b/255)
    if keep_dark and l < 0.08: return r, g, b          # shadows stay black
    if sv >= 0.3 and l >= 0.5:                          # light accent colours -> deeper, still colourful
        r2, g2, b2 = colorsys.hsv_to_rgb(hh, min(1, sv * 1.45), 0.45 + 0.15 * v)
    elif sv < 0.3:                                      # neutrals (text, borders, panels)
        r2, g2, b2 = colorsys.hls_to_rgb(h, max(0, min(1, 1 - 0.9 * l)), sl * 0.6)
    else:                                               # dark tinted surfaces -> pastel surfaces
        r2, g2, b2 = colorsys.hls_to_rgb(h, max(0, min(1, 1 - 0.9 * l)), sl * 0.8)
    return round(r2*255), round(g2*255), round(b2*255)

def fmt(r, g, b, a):
    return f'rgba({r},{g},{b},{a:g})' if a < 1 else f'#{r:02x}{g:02x}{b:02x}'

def recolor(value, prop):
    shadow = 'shadow' in prop
    def hexsub(m):
        h = m.group(1)
        if len(h) in (3, 4): h = ''.join(c*2 for c in h)
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
        a = int(h[6:8], 16) / 255 if len(h) == 8 else 1
        return fmt(*convert(r, g, b, shadow), round(a, 3))
    def fnsub(m):
        r, g, b = (float(m.group(i)) for i in (1, 2, 3))
        a = m.group(4)
        a = 1 if a is None else (float(a[:-1])/100 if a.endswith('%') else float(a))
        return fmt(*convert(r, g, b, shadow), round(a, 3))
    return FN.sub(fnsub, HEX.sub(hexsub, value))

def decls(body):
    parts, cur, depth, q = [], '', 0, None
    for ch in body:
        if q:
            cur += ch
            if ch == q: q = None
            continue
        if ch in '"\'': q = ch
        elif ch == '(': depth += 1
        elif ch == ')': depth -= 1
        if ch == ';' and depth == 0: parts.append(cur); cur = ''
        else: cur += ch
    if cur.strip(): parts.append(cur)
    out = []
    for d in parts:
        if ':' not in d: continue
        prop, val = d.split(':', 1)
        prop = prop.strip()
        if 'url(' in val and not (HEX.search(val) or FN.search(val)): continue
        if not (HEX.search(val) or FN.search(val)): continue
        if 'url(' in val: continue
        out.append(f'{prop}:{recolor(val.strip(), prop)}')
    return out

def prefix(sel):
    out = []
    depth, cur = 0, ''
    for ch in sel + ',':
        if ch == '(': depth += 1
        if ch == ')': depth -= 1
        if ch == ',' and depth == 0:
            s = cur.strip(); cur = ''
            if not s: continue
            if s.startswith(':root'): s = P + s[5:]
            elif re.match(r'html\b', s): s = P + s[4:]
            else: s = f'{P} {s}'
            out.append(s)
        else: cur += ch
    return ','.join(out)

def emit(rules, ind=''):
    res = []
    for head, body in rules:
        if body is None: continue
        if isinstance(body, list):
            inner = emit(body, ind)
            if inner.strip(): res.append(f'{head}{{\n{inner}}}\n')
            continue
        if head.startswith('@'): continue
        d = decls(body)
        if d: res.append(f'{prefix(head)}{{{";".join(d)}}}\n')
    return ''.join(res)

out = ['/* GENERATED by scripts/gen-light-theme.py — do not edit by hand. */\n', f'{P}{{color-scheme:light}}\n']
for f in SRC:
    out.append(emit(tokenize((ROOT / f).read_text())))
OUT.write_text(''.join(out))
print('wrote', OUT, len(''.join(out)) // 1024, 'KB')
