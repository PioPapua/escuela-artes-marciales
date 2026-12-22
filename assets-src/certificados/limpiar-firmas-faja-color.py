# Quita el fondo blanco de la franja de las firmas del modelo de faja de color, conservando la tinta (líneas y nombres):
# se reconstruye el fondo interpolando desde los bordes de la franja y se combina con el original en modo «multiplicar».
import sys
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB'); px = im.load()
X0, X1, Y0, Y1 = 309, 1174, 926, 1019   # franja blanca [X0, X1) × [Y0, Y1); debajo empieza el marco
w, h = X1 - X0, Y1 - Y0
lum = lambda c: (c[0] + c[1] + c[2]) / 3
def clean_col(vals):
    # los bordes no deben llevar tinta (por ejemplo, la línea de la firma de la derecha sobresale de la franja):
    # cada muestra oscura se reemplaza por la clara más cercana de la misma columna
    ok = [i for i, c in enumerate(vals) if lum(c) >= 200]
    return [vals[i] if lum(vals[i]) >= 200 else vals[min(ok, key=lambda k: abs(k - i))] for i in range(len(vals))]
def smooth(vals, r):
    out = []
    for i in range(len(vals)):
        win = vals[max(0, i - r): i + r + 1]
        out.append(tuple(sum(c[k] for c in win) / len(win) for k in range(3)))
    return out
L = smooth(clean_col([px[X0 - 2, y] for y in range(Y0, Y1)]), 3)
R = smooth(clean_col([px[X1 + 1, y] for y in range(Y0, Y1)]), 3)
T = smooth(clean_col([px[x, Y0 - 4] for x in range(X0, X1)]), 12)
for j in range(h):
    v = j / (h - 1)
    wt = max(0.0, 1 - v * 1.6)            # el borde superior pesa arriba y se desvanece hacia abajo
    for i in range(w):
        u = (i + 0.5) / w
        hx = [L[j][c] * (1 - u) + R[j][c] * u for c in range(3)]
        fill = [hx[c] * (1 - wt) + T[i][c] * wt for c in range(3)] if wt > 0 else hx
        o = px[X0 + i, Y0 + j]
        # casi blanco = fondo (restos de compresión del borde del recuadro); lo demás es tinta y se multiplica
        k = 1.0 if lum(o) >= 232 else None
        px[X0 + i, Y0 + j] = tuple(max(0, min(255, int(round(fill[c] * (k if k else min(1.0, o[c] / 250)))))) for c in range(3))
im.save(dst, quality=95, subsampling=0)
