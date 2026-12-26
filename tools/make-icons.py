# -*- coding: utf-8 -*-
"""从品牌母版 tools/icon-source.png 生成「云屿签到」图标与启动页：
- ic_launcher / ic_launcher_round：母版按各密度缩放（round 做圆形遮罩）
- 自适应图标（Android 8+）：背景为母版同色系蓝色渐变，前景为母版缩进 108dp 画布中央 76dp
- 启动页：浅色渐变底 + 居中母版图标 + 应用名
"""
from PIL import Image, ImageDraw, ImageFont
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'res')
WEB_IMG = os.path.join(ROOT, 'web', 'img')
SRC = os.path.join(ROOT, 'tools', 'icon-source.png')
FONT_BOLD = 'C:/Windows/Fonts/msyhbd.ttc'
FONT_REG = 'C:/Windows/Fonts/msyh.ttc'

# 母版蓝色底四角采样（左上 -> 右上 / 左下 -> 右下 双线性）
BG_TL = (90, 142, 237)
BG_TR = (52, 108, 216)
BG_BL = (34, 75, 186)
BG_BR = (22, 64, 176)

SIZES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
ADAPTIVE = {'mdpi': 108, 'hdpi': 162, 'xhdpi': 216, 'xxhdpi': 324, 'xxxhdpi': 432}
SPLASH = {
    'drawable': (480, 320),
    'drawable-land-mdpi': (480, 320), 'drawable-land-hdpi': (800, 480),
    'drawable-land-xhdpi': (1280, 720), 'drawable-land-xxhdpi': (1600, 960),
    'drawable-land-xxxhdpi': (1920, 1280),
    'drawable-port-mdpi': (320, 480), 'drawable-port-hdpi': (480, 800),
    'drawable-port-xhdpi': (720, 1280), 'drawable-port-xxhdpi': (960, 1600),
    'drawable-port-xxxhdpi': (1280, 1920),
}


def master():
    return Image.open(SRC).convert('RGBA')


def load_font(path, size):
    try:
        return ImageFont.truetype(path, size)
    except Exception:
        try:
            return ImageFont.truetype(FONT_BOLD, size)
        except Exception:
            return ImageFont.load_default()


def lerp(c1, c2, t):
    t = 0.0 if t < 0 else 1.0 if t > 1 else t
    return tuple(int(round(c1[i] + (c2[i] - c1[i]) * t)) for i in range(3))


def bilinear(tx, ty):
    top = lerp(BG_TL, BG_TR, tx)
    bot = lerp(BG_BL, BG_BR, tx)
    return lerp(top, bot, ty)


def adaptive_background(size):
    """自适应图标背景层：先小图算双线性渐变再放大，避免逐像素耗时"""
    n = min(size, 128)
    small = Image.new('RGB', (n, n))
    px = small.load()
    for y in range(n):
        ty = y / max(1, n - 1)
        for x in range(n):
            px[x, y] = bilinear(x / max(1, n - 1), ty)
    img = small.resize((size, size), Image.BICUBIC) if n != size else small
    return img.convert('RGBA')


def adaptive_foreground(size):
    """自适应图标前景层：母版缩进 108dp 画布中央 76dp，露出的圆角处垫同色渐变背景"""
    canvas = adaptive_background(size)
    tile_px = int(round(size * 76 / 108))
    tile = master().resize((tile_px, tile_px), Image.LANCZOS)
    canvas.alpha_composite(tile, ((size - tile_px) // 2, (size - tile_px) // 2))
    return canvas


def render_splash(w, h):
    """浅色渐变底 + 居中母版图标 + 应用名"""
    img = Image.new('RGB', (w, h), (247, 250, 255))
    d = ImageDraw.Draw(img)
    top, bottom = (255, 255, 255), (232, 240, 255)
    for y in range(h):
        d.line([(0, y), (w, y)], fill=lerp(top, bottom, y / max(1, h - 1)))

    m = min(w, h)
    icon_size = int(m * 0.265)
    icon = master().resize((icon_size, icon_size), Image.LANCZOS)
    cy = h * 0.43
    img.paste(icon, (int((w - icon_size) / 2), int(cy - icon_size / 2)), icon)

    f_name = load_font(FONT_BOLD, int(m * 0.088))
    f_sub = load_font(FONT_REG, int(m * 0.042))
    name = '云屿签到'
    sub = '课堂点名 · 作业统计'

    def text_layer(text, font, color):
        layer = Image.new('RGBA', (w, int(m * 0.25)), (0, 0, 0, 0))
        dl = ImageDraw.Draw(layer)
        dl.text((w // 2, 0), text, font=font, fill=color, anchor='ma')
        bb = layer.getbbox()
        return layer.crop((0, 0, w, bb[3])) if bb else None

    tn = text_layer(name, f_name, (30, 58, 138, 255))
    ts = text_layer(sub, f_sub, (100, 116, 139, 255))
    y = int(cy + icon_size / 2 + m * 0.065)
    if tn:
        img.paste(tn, (0, y), tn)
        y += tn.height + int(m * 0.020)
    if ts:
        img.paste(ts, (0, y), ts)
    return img


def circle_mask(size):
    mask = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def main():
    if not os.path.exists(SRC):
        raise SystemExit('缺少图标母版: ' + SRC)
    src = master()

    for density, s in SIZES.items():
        folder = os.path.join(RES, 'mipmap-' + density)
        os.makedirs(folder, exist_ok=True)
        src.resize((s, s), Image.LANCZOS).save(os.path.join(folder, 'ic_launcher.png'))
        round_img = src.resize((s, s), Image.LANCZOS)
        round_img.putalpha(circle_mask(s))
        round_img.save(os.path.join(folder, 'ic_launcher_round.png'))

    for density, s in ADAPTIVE.items():
        folder = os.path.join(RES, 'mipmap-' + density)
        adaptive_background(s).save(os.path.join(folder, 'ic_launcher_background.png'))
        adaptive_foreground(s).save(os.path.join(folder, 'ic_launcher_foreground.png'))

    # 自适应图标 XML：背景改为位图渐变层
    anydpi = os.path.join(RES, 'mipmap-anydpi-v26')
    os.makedirs(anydpi, exist_ok=True)
    xml = ('<?xml version="1.0" encoding="utf-8"?>\n'
           '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
           '    <background android:drawable="@mipmap/ic_launcher_background"/>\n'
           '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
           '</adaptive-icon>\n')
    for fn in ('ic_launcher.xml', 'ic_launcher_round.xml'):
        with open(os.path.join(anydpi, fn), 'w', encoding='utf-8') as f:
            f.write(xml)

    # 网页端同款图标（顶栏 / 首次引导 / 空状态 / favicon）：直接使用母版
    os.makedirs(WEB_IMG, exist_ok=True)
    src.save(os.path.join(WEB_IMG, 'app-icon.png'))

    for folder, (w, h) in SPLASH.items():
        out_dir = os.path.join(RES, folder)
        os.makedirs(out_dir, exist_ok=True)
        render_splash(w, h).save(os.path.join(out_dir, 'splash.png'))

    with open(os.path.join(RES, 'values', 'ic_launcher_background.xml'), 'w', encoding='utf-8') as f:
        f.write('<resources>\n    <color name="ic_launcher_background">#2F6BE6</color>\n</resources>\n')
    print('icons & splash generated from', os.path.relpath(SRC, ROOT))


if __name__ == '__main__':
    main()
