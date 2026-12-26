# -*- coding: utf-8 -*-
"""生成「云屿签到」应用图标与启动页：
- 图标：蓝色渐变圆角底 + 白色「签」+ 右下角青色对勾徽章（点名/签到）
- 自适应图标前景：透明底，内容收进安全区
- 启动页：浅色底 + 居中图标 + 应用名
"""
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import os

RES = os.path.join(os.path.dirname(__file__), '..', 'android', 'app', 'src', 'main', 'res')
WEB_IMG = os.path.join(os.path.dirname(__file__), '..', 'web', 'img')
FONT_BOLD = 'C:/Windows/Fonts/msyhbd.ttc'
FONT_REG = 'C:/Windows/Fonts/msyh.ttc'

BLUE_TOP = (59, 130, 246)      # #3B82F6
BLUE_BOTTOM = (29, 64, 175)    # #1D40AF
TEAL = (13, 148, 136)          # #0D9488
WHITE = (255, 255, 255)
SS = 4                         # 超采样倍数，先放大绘制再缩小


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


def gradient(size, top, bottom):
    """竖向渐变（略带斜向光感）；先小图计算再放大，避免大尺寸逐像素耗时"""
    n = min(size, 384)
    small = Image.new('RGB', (n, n))
    px = small.load()
    for y in range(n):
        ty = y / max(1, n - 1)
        row = lerp(top, bottom, ty)
        for x in range(n):
            tx = (x / max(1, n - 1)) * 0.22
            px[x, y] = lerp(row, bottom, tx)
    return small.resize((size, size), Image.BICUBIC) if n != size else small


def glyph_rgba(char, ink_h, color=WHITE):
    """把单个汉字渲染成 RGBA 贴图（按实际墨迹高度缩放）"""
    fsize = int(ink_h * 1.9)
    f = load_font(FONT_BOLD, fsize)
    pad = fsize
    tmp = Image.new('RGBA', (pad * 2 + fsize, pad * 2 + fsize), (0, 0, 0, 0))
    d = ImageDraw.Draw(tmp)
    d.text((pad, pad), char, font=f, fill=color + (255,))
    bbox = tmp.getbbox()
    if not bbox:
        return Image.new('RGBA', (1, 1), color + (255,))
    g = tmp.crop(bbox)
    gw, gh = g.size
    scale = ink_h / gh
    return g.resize((max(1, int(round(gw * scale))), max(1, int(round(ink_h)))), Image.LANCZOS)


def paste_center(canvas, layer, cx, cy):
    canvas.alpha_composite(layer, (int(round(cx - layer.width / 2)), int(round(cy - layer.height / 2))))


def draw_badge(canvas, cx, cy, r):
    """右下角青色圆形对勾徽章（白色描边 + 圆头对勾）"""
    d = ImageDraw.Draw(canvas)
    ring = r * 0.16
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=WHITE + (255,))
    ir = r - ring
    d.ellipse((cx - ir, cy - ir, cx + ir, cy + ir), fill=TEAL + (255,))
    w = max(2, int(round(r * 0.30)))
    pts = [
        (cx - ir * 0.46, cy + ir * 0.02),
        (cx - ir * 0.12, cy + ir * 0.36),
        (cx + ir * 0.48, cy - ir * 0.32),
    ]
    d.line(pts, fill=WHITE + (255,), width=w, joint='curve')
    for px, py in (pts[0], pts[-1]):
        rr = w / 2
        d.ellipse((px - rr, py - rr, px + rr, py + rr), fill=WHITE + (255,))


def render_icon(size, shape='rounded'):
    """返回 size×size RGBA 图标（参考云屿弈趣：印章式内框 + 留白充足的居中大字）。
    shape: rounded | circle | none(透明底，仅前景，自适应图标安全区)
    """
    R = size * (SS if size <= 220 else 2)
    img = Image.new('RGBA', (R, R), (0, 0, 0, 0))

    if shape == 'none':
        # 前景层：无背景，内容收进安全区（可见区约 72/108）
        ink_h = R * 0.40
        gcx, gcy = R * 0.474, R * 0.456
        br, bcx, bcy = R * 0.08, R * 0.652, R * 0.652
    else:
        bg = gradient(R, BLUE_TOP, BLUE_BOTTOM).convert('RGBA')
        glow = Image.new('RGBA', (R, R), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        gd.ellipse((-R * 0.35, -R * 0.45, R * 0.72, R * 0.62), fill=(255, 255, 255, 46))
        glow = glow.filter(ImageFilter.GaussianBlur(R * 0.10))
        bg = Image.alpha_composite(bg, glow)
        # 印章式内框（细白色圆角描边，呼应云屿弈趣图标）
        bd0 = ImageDraw.Draw(bg)
        if shape == 'circle':
            bd0.ellipse((R * 0.075, R * 0.075, R * 0.925, R * 0.925),
                        outline=(255, 255, 255, 130), width=max(2, int(round(R * 0.013))))
        else:
            bd0.rounded_rectangle((R * 0.13, R * 0.13, R * 0.87, R * 0.87), radius=int(R * 0.115),
                                  outline=(255, 255, 255, 120), width=max(2, int(round(R * 0.012))))

        mask = Image.new('L', (R, R), 0)
        md = ImageDraw.Draw(mask)
        if shape == 'circle':
            md.ellipse((0, 0, R - 1, R - 1), fill=255)
            ink_h = R * 0.455
            gcx, gcy = R * 0.474, R * 0.456
            br, bcx, bcy = R * 0.115, R * 0.735, R * 0.735
        else:
            rad = int(R * 0.225)
            md.rounded_rectangle((0, 0, R - 1, R - 1), radius=rad, fill=255)
            ink_h = R * 0.445
            gcx, gcy = R * 0.472, R * 0.452
            br, bcx, bcy = R * 0.115, R * 0.748, R * 0.748
        img.paste(bg, (0, 0), mask)

    # 「签」字 + 轻投影
    glyph = glyph_rgba('签', ink_h)
    shadow = Image.new('RGBA', (R, R), (0, 0, 0, 0))
    sa = glyph.split()[3].point(lambda v: int(v * 0.38))
    sh = Image.new('RGBA', glyph.size, (15, 23, 42, 0))
    sh.putalpha(sa)
    paste_center(shadow, sh, gcx, gcy + R * 0.022)
    if shape != 'none':
        shadow = shadow.filter(ImageFilter.GaussianBlur(R * 0.014))
    img = Image.alpha_composite(img, shadow)
    paste_center(img, glyph, gcx, gcy)

    # 对勾徽章（带轻投影）
    badge = Image.new('RGBA', (R, R), (0, 0, 0, 0))
    draw_badge(badge, bcx, bcy, br)
    if shape != 'none':
        bsh = Image.new('RGBA', (R, R), (0, 0, 0, 0))
        bd = ImageDraw.Draw(bsh)
        bd.ellipse((bcx - br, bcy - br, bcx + br, bcy + br), fill=(15, 23, 42, 70))
        bsh = bsh.filter(ImageFilter.GaussianBlur(R * 0.012))
        img = Image.alpha_composite(img, bsh)
    img = Image.alpha_composite(img, badge)

    return img.resize((size, size), Image.LANCZOS)


def render_splash(w, h):
    """浅色渐变底 + 居中图标 + 应用名"""
    img = Image.new('RGB', (w, h), (247, 250, 255))
    d = ImageDraw.Draw(img)
    top, bottom = (255, 255, 255), (232, 240, 255)
    for y in range(h):
        d.line([(0, y), (w, y)], fill=lerp(top, bottom, y / max(1, h - 1)))

    m = min(w, h)
    icon_size = int(m * 0.265)
    icon = render_icon(icon_size, 'rounded')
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


# ---------- 应用图标 ----------
SIZES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
for density, s in SIZES.items():
    folder = os.path.join(RES, 'mipmap-' + density)
    render_icon(s, 'rounded').save(os.path.join(folder, 'ic_launcher.png'))
    render_icon(s, 'circle').save(os.path.join(folder, 'ic_launcher_round.png'))
    render_icon(s, 'none').save(os.path.join(folder, 'ic_launcher_foreground.png'))

# 网页端同款图标（顶栏 / 首次引导 / 空状态 / favicon）
os.makedirs(WEB_IMG, exist_ok=True)
render_icon(192, 'rounded').save(os.path.join(WEB_IMG, 'app-icon.png'))

# ---------- 启动页 ----------
SPLASH = {
    'drawable': (480, 320),
    'drawable-land-mdpi': (480, 320), 'drawable-land-hdpi': (800, 480),
    'drawable-land-xhdpi': (1280, 720), 'drawable-land-xxhdpi': (1600, 960),
    'drawable-land-xxxhdpi': (1920, 1280),
    'drawable-port-mdpi': (320, 480), 'drawable-port-hdpi': (480, 800),
    'drawable-port-xhdpi': (720, 1280), 'drawable-port-xxhdpi': (960, 1600),
    'drawable-port-xxxhdpi': (1280, 1920),
}
for folder, (w, h) in SPLASH.items():
    out_dir = os.path.join(RES, folder)
    os.makedirs(out_dir, exist_ok=True)
    render_splash(w, h).save(os.path.join(out_dir, 'splash.png'))

with open(os.path.join(RES, 'values', 'ic_launcher_background.xml'), 'w', encoding='utf-8') as f:
    f.write('<resources>\n    <color name="ic_launcher_background">#2563EB</color>\n</resources>\n')
print('icons & splash generated')
