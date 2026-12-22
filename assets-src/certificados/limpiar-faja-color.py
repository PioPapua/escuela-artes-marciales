# Limpia el modelo de faja de color: borra los datos de ejemplo (recuadros blancos con texto), reconstruye el fondo
# por difusión desde los bordes y vuelve a estampar las líneas de puntos.
import sys
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
W, H = im.size
px = im.load()

def inpaint(x0, y0, x1, y1, iters=500):
    # región [x0, x1) × [y0, y1); borde: los píxeles inmediatamente afuera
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

# un punto de muestra (3×3) de la línea «Se otorga al Sr/a.....»
dot = [[px[705 + i, 576 + j] for i in range(3)] for j in range(3)]
def dots(xa, xb, y, phase):
    x = xa + ((phase - xa) % 8)
    while x + 2 <= xb:
        for j in range(3):
            for i in range(3):
                o = px[x + i, y + j]; d = dot[j][i]
                px[x + i, y + j] = tuple(min(o[k], d[k]) for k in range(3))
        x += 8

def phase_near(xa, xb, y):
    for x in range(xa, xb):
        if min(sum(px[x, y + j]) / 3 for j in range(3)) < 140: return x % 8
    return 0

ph_color = phase_near(760, 800, 655)
ph_style = phase_near(1215, 1240, 655)
ph_year = 0
# recuadros con datos de ejemplo
inpaint(797, 525, 1094, 571)        # nombre
inpaint(989, 571, 1001, 583)        # marca suelta sobre la línea del nombre
inpaint(525, 624, 764, 665)         # faja (Rojo)
inpaint(975, 628, 1216, 662)        # estilo (Bak Siu Lam)
inpaint(527, 662, 560, 699)         # día
inpaint(806, 662, 950, 700)         # mes
inpaint(1054, 662, 1163, 699)       # año
# puntos
dots(989, 1001, 576, 1)
dots(526, 764, 655, ph_color)
dots(976, 1216, 655, ph_style)
dots(527, 560, 694, 2)
dots(810, 950, 694, 2)
dots(1056, 1160, 694, ph_year)
im.save(dst, quality=95, subsampling=0)
print('fases', ph_color, ph_style)
