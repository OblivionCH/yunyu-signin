from PIL import Image, ImageDraw, ImageFont
import os

RES = os.path.join(os.path.dirname(__file__), '..', 'android', 'app', 'src', 'main', 'res')
FONT = 'C:/Windows/Fonts/msyhbd.ttc'
BLUE = (37, 99, 235, 255)
TEAL = (13, 148, 136, 255)
WHITE = (255, 255, 255, 255)


def font(size):
    try:
        return ImageFont.truetype(FONT, size)
    except Exception:
        return ImageFont.load_default()


def glyph(canvas, size, center=True):
    """在画布上绘制白色「云」+ 右下角青色对勾徽章"""
    d = ImageDraw.Draw(canvas)
    f = font(int(size * (0.46 if center else 0.62)))
    text = '云'
    box = d.textbbox((0, 0), text, font=f)
    tw, th = box[2] - box[0], box[3] - box[1]
    cx = (size - tw) / 2 - box[0]
    cy = (size - th) / 2 - box[1] - (size * 0.03 if center else 0)
    d.text((cx, cy), text, font=f, fill=WHITE)
    # 对勾徽章
    r = size * (0.13 if center else 0.17)
    bx, by = size * 0.78, size * 0.78
    d.ellipse((bx - r, by - r, bx + r, by + r), fill=TEAL, outline=WHITE, width=max(2, int(size * 0.02)))
    d.line([(bx - r * 0.45, by), (bx - r * 0.1, by + r * 0.35), (bx + r * 0.48, by - r * 0.38)],
           fill=WHITE, width=max(3, int(size * 0.055)), joint='curve')


def legacy(size, round_mask):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if round_mask:
        d.ellipse((0, 0, size - 1, size - 1), fill=BLUE)
    else:
        d.rounded_rectangle((0, 0, size - 1, size - 1), radius=int(size * 0.22), fill=BLUE)
    glyph(img, size, center=False)
    return img


def foreground(size):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    glyph(img, size, center=True)
    return img


SIZES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
for density, s in SIZES.items():
    folder = os.path.join(RES, 'mipmap-' + density)
    legacy(s, False).save(os.path.join(folder, 'ic_launcher.png'))
    legacy(s, True).save(os.path.join(folder, 'ic_launcher_round.png'))
    foreground(s).save(os.path.join(folder, 'ic_launcher_foreground.png'))

# 网页端同款图标（首次引导 / 顶栏 / 空状态）
WEB_IMG = os.path.join(os.path.dirname(__file__), '..', 'web', 'img')
os.makedirs(WEB_IMG, exist_ok=True)
legacy(192, False).save(os.path.join(WEB_IMG, 'app-icon.png'))

with open(os.path.join(RES, 'values', 'ic_launcher_background.xml'), 'w', encoding='utf-8') as f:
    f.write('<resources>\n    <color name="ic_launcher_background">#2563EB</color>\n</resources>\n')
print('icons generated')
