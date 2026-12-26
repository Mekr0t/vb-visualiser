"""
Generates assets/og.png — the 1200x630 card link previews show (Slack, Discord, X,
Facebook, iMessage).

Drawn in the app's own palette, from css/base.css and the Neon theme in
js/core/config.js, so the preview looks like the thing it links to. Re-run after a
rebrand, from the repo root: python tools/make_og.py
"""
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630                      # the size every scraper expects
BG      = (15, 16, 18)                # --bg
INK     = (236, 235, 231)             # --text
DIM     = (154, 155, 148)             # --dim
LINE    = (255, 255, 255, 26)         # --line
BRASS   = (217, 164, 74)              # --accent
PHONE_BG= (6, 7, 19)                  # Neon theme bg
NEON    = [(0, 231, 255), (255, 46, 210), (138, 92, 255)]

def font(names, size):
    for n in names:
        try: return ImageFont.truetype(f"C:/Windows/Fonts/{n}", size)
        except OSError: pass
    return ImageFont.load_default()

BOLD = ["segoeuib.ttf", "arialbd.ttf"]
REG  = ["segoeui.ttf", "arial.ttf"]

img  = Image.new("RGB", (W, H), BG)

# Brass glow behind the phone. Drawn small and scaled up, which is a cheap blur
# and avoids pulling in a filter dependency for one gradient.
GW, GH = 150, 79
glow = Image.new("RGB", (GW, GH), BG)
gd = ImageDraw.Draw(glow)
cxg, cyg, R = GW * 0.78, GH * 0.5, GH * 0.85
for i in range(48, 0, -1):
    r = R * i / 48
    a = 26 * (1 - i / 48) ** 2                 # squared falloff reads as light
    gd.ellipse([cxg - r, cyg - r, cxg + r, cyg + r],
               fill=tuple(int(min(255, BG[c] + a * BRASS[c] / 255)) for c in range(3)))
img.paste(glow.resize((W, H), Image.BICUBIC), (0, 0))
d = ImageDraw.Draw(img, "RGBA")

# ---- left column ------------------------------------------------------------
X = 76
d.rounded_rectangle([X, 116, X + 21, 137], radius=6, fill=BRASS)
d.text((X + 34, 111), "VB Visualizer", font=font(BOLD, 31), fill=INK)

f_head = font(BOLD, 57)
d.text((X, 176), "9:16 music visuals",  font=f_head, fill=INK)
d.text((X, 244), "with synced lyrics",  font=f_head, fill=BRASS)

f_sub = font(REG, 23)
d.text((X, 336), "Drop a track: beat-reactive visuals, word-level karaoke,",
       font=f_sub, fill=DIM)
d.text((X, 368), "and MP4 export — entirely in the browser.", font=f_sub, fill=DIM)

f_chip = font(BOLD, 16)
cx = X
for label in ["NO BACKEND", "NO BUILD STEP", "128 TESTS"]:
    w = d.textlength(label, font=f_chip)
    d.rounded_rectangle([cx, 440, cx + w + 30, 476], radius=18,
                        fill=(30, 32, 37), outline=(255, 255, 255, 30), width=1)
    d.text((cx + 15, 450), label, font=f_chip, fill=DIM)
    cx += w + 30 + 12

# ---- the 9:16 frame ---------------------------------------------------------
PX, PY, PW = 790, 60, 287
PH = 510                                   # 9:16 to the pixel
d.rounded_rectangle([PX, PY, PX + PW, PY + PH], radius=26, fill=PHONE_BG,
                    outline=(255, 255, 255, 28), width=2)

# spectrum: a plausible frame of Bars, gradient across the Neon accents
BARS = [.30,.52,.74,.46,.88,.62,.38,.70,.94,.58,.34,.66,.82,.44,.28,.56]
bw, gap, x0, cy = 9, 16, PX + 22, PY + 178
for i, v in enumerate(BARS):
    t = i / (len(BARS) - 1)
    a, b = (NEON[0], NEON[1]) if t < .5 else (NEON[1], NEON[2])
    k = t * 2 if t < .5 else (t - .5) * 2
    col = tuple(int(a[c] + (b[c] - a[c]) * k) for c in range(3))
    h = int(v * 92)
    d.rounded_rectangle([x0 + i * gap, cy - h, x0 + i * gap + bw, cy + h],
                        radius=bw // 2, fill=col)

# lyric stack: ghost, active, ghost — the shape the renderer actually draws
d.text((PX + PW / 2, PY + 322), "every word is timed", font=font(REG, 15),
       fill=(255, 255, 255, 70), anchor="mm")
d.text((PX + PW / 2, PY + 356), "SYNCED LYRICS", font=font(BOLD, 27), fill=INK, anchor="mm")
d.text((PX + PW / 2, PY + 390), "down to the syllable", font=font(REG, 15),
       fill=(255, 255, 255, 70), anchor="mm")

# song card
cx0, cy0, cx1, cy1 = PX + 18, PY + 418, PX + PW - 18, PY + 490
d.rounded_rectangle([cx0, cy0, cx1, cy1], radius=12, fill=(12, 14, 20),
                    outline=(255, 255, 255, 26), width=1)
d.rounded_rectangle([cx0 + 10, cy0 + 10, cx0 + 54, cy0 + 54], radius=8, fill=(24, 27, 36))
d.ellipse([cx0 + 26, cy0 + 26, cx0 + 38, cy0 + 38], fill=NEON[1])
d.text((cx0 + 66, cy0 + 12), "Your Track", font=font(BOLD, 15), fill=INK)
d.text((cx0 + 66, cy0 + 33), "Your Name", font=font(REG, 13), fill=DIM)
d.rounded_rectangle([cx0 + 66, cy0 + 58, cx1 - 12, cy0 + 62], radius=2, fill=(255, 255, 255, 36))
d.rounded_rectangle([cx0 + 66, cy0 + 58, cx0 + 150, cy0 + 62], radius=2, fill=BRASS)

img.save("assets/og.png", optimize=True)
print(f"assets/og.png  {W}x{H}")
