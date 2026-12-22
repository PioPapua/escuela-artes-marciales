# Amplía un modelo de certificado ya limpio a 300 ppp para el tamaño de hoja en que se imprime (apaisada):
# A4 = 3508 × 2480 px, A3 = 4961 × 3508 px. Ampliación clásica (Lanczos) con un enfoque suave: no agrega detalle
# que la imagen no tiene, pero evita que la impresora la amplíe peor. Si se consigue un escaneo del certificado en
# blanco o un ampliador con IA, reemplazar el resultado (las posiciones de los datos no cambian: solo importa la proporción).
# Uso: python3 ampliar-300dpi.py faja-color-limpio.jpg ../../electron/certs/faja-color.jpg A4
#      python3 ampliar-300dpi.py faja-negra-limpio.jpg ../../electron/certs/faja-negra.jpg A3 suave
import sys
from PIL import Image, ImageFilter

src, dst, paper = sys.argv[1], sys.argv[2], sys.argv[3].upper()
# «suave» (4.º argumento): enfoque leve con umbral, que no realza los puntitos de compresión del modelo
# (se usa para faja negra: el enfoque normal hacía visible el ruido alrededor de los textos)
soft = len(sys.argv) > 4 and sys.argv[4].lower() == 'suave'
W, H = {'A4': (3508, 2480), 'A3': (4961, 3508)}[paper]
im = Image.open(src).convert('RGB')
sharpen = ImageFilter.UnsharpMask(radius=1.2, percent=50, threshold=6) if soft else ImageFilter.UnsharpMask(radius=2.2, percent=140, threshold=2)
hd = im.resize((W, H), Image.LANCZOS).filter(sharpen)
hd.save(dst, quality=90, subsampling=0, dpi=(300, 300))
print(f'{src} {im.size} → {dst} {hd.size} ({paper} a 300 ppp)')
