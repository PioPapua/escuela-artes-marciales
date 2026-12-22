# Limpia el ruido (puntitos grises de compresión/ampliación) del fondo de los nombres de abajo del certificado de
# faja negra («Shifu Diego M. González» y «Prof. Santiago Assad»), solo en esas dos zonas. Se estima el fondo real
# alrededor del texto (se borran las letras con un filtro de máximo y se suaviza), y cada píxel se mezcla entre ese
# fondo y el original según cuánto más oscuro es que el fondo: el ruido claro desaparece y las letras quedan iguales.
# Se aplica sobre la imagen ya ampliada (electron/certs/faja-negra.jpg, 4961 × 3508).
# Uso: python3 limpiar-ruido-firmas-negra.py ../../electron/certs/faja-negra.jpg ../../electron/certs/faja-negra.jpg
import sys
from PIL import Image, ImageFilter, ImageChops, ImageDraw
src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
W, H = im.size
k = W / 1240
# zonas (en px de una vista de 1240 de ancho): debajo de cada línea de firma, alrededor del nombre
ZONES = [(205, 787, 462, 829), (790, 787, 1052, 829)]
T0, TN, T1 = 40, 8, 110  # diferencia con el fondo: lejos de las letras, por debajo de T0 es ruido; junto a ellas, TN; desde T1 es letra
out = im.copy()
for z in ZONES:
    box = tuple(int(round(v * k)) for v in z)
    reg = im.crop(box)
    # fondo: se quitan las letras (máximo local, más ancho que el trazo) y se suaviza
    bg = reg
    for _ in range(3):
        bg = bg.filter(ImageFilter.MaxFilter(9))
    bg = bg.filter(ImageFilter.GaussianBlur(18))
    d = ImageChops.subtract(bg.convert('L'), reg.convert('L'))  # cuánto más oscuro que el fondo
    # cerca de las letras se conserva el borde suave original (umbral bajo); lejos de ellas, cualquier punto es ruido
    core = d.point(lambda v: 255 if v >= 70 else 0)
    near = core
    for _ in range(3):
        near = near.filter(ImageFilter.MaxFilter(5))
    soft = d.point(lambda v: 0 if v <= TN else 255 if v >= T1 else int((v - TN) * 255 / (T1 - TN)))
    far = d.point(lambda v: 0 if v <= T0 else 255 if v >= T1 else int((v - T0) * 255 / (T1 - T0)))
    mask = Image.composite(soft, far, near.filter(ImageFilter.GaussianBlur(1.5)))
    clean = Image.composite(reg, bg, mask)
    # borde suave para que no se note el recuadro
    feather = Image.new('L', reg.size, 0)
    ImageDraw.Draw(feather).rectangle((24, 24, reg.width - 25, reg.height - 25), fill=255)
    feather = feather.filter(ImageFilter.GaussianBlur(10))
    out.paste(Image.composite(clean, reg, feather), box[:2])
out.save(dst, quality=90, subsampling=0, dpi=(300, 300))
print('listo', dst)
