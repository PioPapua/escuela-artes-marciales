# Edita el modelo de faja negra:
#  - borra la firma del centro (Shifu Norberto A. Bitar) y su línea: ese espacio queda para un sello a mano;
#  - cambia el maestro de la derecha por «Prof. Santiago Assad»;
#  - corrige el último renglón: «satisfactoria la presentación se le otorga el grado FAJA NEGRA.»
# El fondo se reconstruye por difusión desde los bordes (igual que limpiar-faja-color.py) y el texto nuevo se escribe
# con P052 (clon de Palatino, la tipografía del modelo), al mismo tamaño y color que el original.
# Uso: python3 limpiar-faja-negra.py faja-negra-original.jpg ../../electron/certs/faja-negra.jpg
import sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter
src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
px = im.load()
FONT = '/usr/share/fonts/opentype/urw-base35/P052-Roman.otf'

def inpaint(x0, y0, x1, y1, iters=600):
    w, h = x1 - x0, y1 - y0
    L = [px[x0 - 1, y] for y in range(y0, y1)]
    R = [px[x1, y] for y in range(y0, y1)]
    T = [px[x, y0 - 1] for x in range(x0, x1)]
    B = [px[x, y1] for x in range(x0, x1)]
    g = [[None] * w for _ in range(h)]
    for j in range(h):
        for i in range(w):
            u = (i + 1) / (w + 1); v = (j + 1) / (h + 1)
            hx = [L[j][c] * (1 - u) + R[j][c] * u for c in range(3)]
            vy = [T[i][c] * (1 - v) + B[i][c] * v for c in range(3)]
            g[j][i] = [(hx[c] + vy[c]) / 2 for c in range(3)]
    def get(i, j):
        if i < 0: return L[j]
        if i >= w: return R[j]
        if j < 0: return T[i]
        if j >= h: return B[i]
        return g[j][i]
    for _ in range(iters):
        for j in range(h):
            for i in range(w):
                a, b, c_, d = get(i - 1, j), get(i + 1, j), get(i, j - 1), get(i, j + 1)
                g[j][i] = [(a[k] + b[k] + c_[k] + d[k]) / 4 for k in range(3)]
    for j in range(h):
        for i in range(w):
            px[x0 + i, y0 + j] = tuple(int(round(v)) for v in g[j][i])

def ink_box(x0, y0, x1, y1, thr=110):
    # caja que ocupa el texto oscuro dentro de la región (para medir el original)
    xs, ys = [], []
    for y in range(y0, y1):
        for x in range(x0, x1):
            if sum(px[x, y]) / 3 < thr: xs.append(x); ys.append(y)
    return min(xs), min(ys), max(xs), max(ys)

def write(text, ref_text, ref_box, color=(52, 48, 48)):
    # tamaño: el que hace que ref_text mida lo mismo que en el modelo; se centra en la caja de referencia,
    # con la base de la letra en el mismo lugar. Se dibuja a 4x y se achica (suavizado como el original).
    x0, y0, x1, y1 = ref_box
    S = 4
    size = 10.0
    for _ in range(40):
        f = ImageFont.truetype(FONT, int(round(size * S)))
        w = f.getbbox(ref_text)[2] - f.getbbox(ref_text)[0]
        size *= ((x1 - x0 + 1) * S) / w
    f = ImageFont.truetype(FONT, int(round(size * S)))
    bb = f.getbbox(text)
    ascent, _ = f.getmetrics()
    # base: la del original (abajo de la caja, sin descendentes: se mide la base con la letra «S»/mayúsculas)
    ref_bb = f.getbbox(ref_text)
    base_y = y1 * S - (ref_bb[3] - ascent) if ref_bb[3] > ascent else y1 * S
    cx = (x0 + x1 + 1) / 2 * S
    layer = Image.new('L', (im.width * S, im.height * S), 0)
    ImageDraw.Draw(layer).text((cx - (bb[0] + bb[2]) / 2, base_y - ascent), text, font=f, fill=255)
    # trazo algo más fino (tinta al 90 %) para que pese igual que el texto original del modelo
    mask = layer.resize(im.size, Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.25)).point(lambda v: int(v * 0.9))
    ink = Image.new('RGB', im.size, color)
    im.paste(Image.composite(ink, im, mask), (0, 0))
    return size

# medidas del original (antes de borrar)
last_box = ink_box(225, 505, 735, 532)
right_box = ink_box(625, 610, 795, 636)
print('último renglón', last_box, 'maestro derecha', right_box)
# color del texto: promedio de los píxeles más oscuros del último renglón
dark = sorted((px[x, y] for x in range(last_box[0], last_box[2]) for y in range(last_box[1], last_box[3])), key=sum)[:60]
color = tuple(int(sum(c[k] for c in dark) / len(dark)) for k in range(3))
# tono: gris muy oscuro, como se ve el texto del modelo (elegido por la escuela entre varias pruebas)
color = (12, 11, 11)
print('color', color)

inpaint(380, 599, 592, 635)                      # línea y nombre del maestro del centro
inpaint(right_box[0] - 4, right_box[1] - 3, right_box[2] + 5, right_box[3] + 4)   # nombre del maestro de la derecha
inpaint(last_box[0] - 4, last_box[1] - 3, last_box[2] + 5, last_box[3] + 4)       # último renglón
px = im.load()
s1 = write('satisfactoria la presentación se le otorga el grado FAJA NEGRA.', 'satisfactoria de presentación de le otorga el grado FAJA NEGRA.', last_box, color)
s2 = write('Prof. Santiago Assad', 'Shifu Héctor D. Guzzo', right_box, color)
print('tamaños', round(s1, 2), round(s2, 2))
im.save(dst, quality=95, subsampling=0)
