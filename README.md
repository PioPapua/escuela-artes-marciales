# Mei Hua — gestión de la escuela

Aplicación de escritorio para gestionar la escuela de artes marciales Mei Hua: alumnos, pagos (solo registro), asistencia, clases y horarios, exámenes y graduaciones, seminarios (con inscripción de externos, lista impresa y certificados de asistencia) y reportes.

Hecha con Electron + React. Los datos se guardan en un archivo SQLite local (sql.js, sin módulos nativos).

## Uso en Windows

Requisitos: Windows 10 u 11 de 64 bits. No hace falta instalar nada más.

1. Copiá el instalador (`release/Mei Hua - Instalador <versión>.exe`) a la computadora (por ejemplo, con un pendrive).
2. Hacé doble clic. Si Windows muestra «Windows protegió tu PC», elegí «Más información» → «Ejecutar de todas formas» (pasa porque el programa no está firmado digitalmente).
3. Se instala solo (sin pedir permisos de administrador), crea los accesos directos en el escritorio y en el menú Inicio, y abre la app.

Los datos quedan en `%APPDATA%\mei-hua\escuela.sqlite` y los comprobantes de pago en `%APPDATA%\mei-hua\comprobantes` (si hay carpeta de Google Drive elegida, se copian también en «Mei Hua - comprobantes» dentro de ella). Desde **Configuración** se guardan y restauran copias de seguridad. Para desinstalar: Configuración de Windows › Aplicaciones › Mei Hua (los datos no se borran).

## Desarrollo

```bash
npm install
npm run dev        # Vite + Electron con recarga en vivo
npm test           # pruebas de la capa de datos
npm run dist:win     # instalador .exe para Windows (release/); en Linux necesita Wine en el PATH
npm run dist:win-zip # versión portable en .zip (no necesita Wine)
```

`scripts/electron.js` quita `ELECTRON_RUN_AS_NODE`, que la terminal de VS Code define y hace que Electron arranque como Node.

## Archivos privados (no incluidos en el repositorio)

La firma y el sello del maestro y las plantillas de los certificados no se publican, para que no puedan usarse para falsificar documentos. Están en el Drive privado de la escuela. Sin ellos la app funciona, pero no puede generar el carnet, la libreta, la ficha ni los certificados de examen.

Después de clonar el repositorio, copiá estos archivos a su lugar:

| Archivo | Para qué se usa |
|---|---|
| `electron/sello.png` | Sello del carnet |
| `electron/firma.png` | Firma del maestro en la libreta y la ficha |
| `electron/certs/faja-color.jpg` | Plantilla del certificado de examen de faja de color (A4) |
| `electron/certs/faja-negra.jpg` | Plantilla del certificado de examen de faja negra (A3) |

Opcionales (solo para volver a generar las plantillas con los scripts de `assets-src/certificados/`): `faja-color-original.jpg`, `faja-color-limpio.jpg`, `faja-negra-original.jpg` y `faja-negra-limpio.jpg`, en esa misma carpeta.

## Estructura

- `electron/db.js`: esquema y operaciones de datos (todas las reglas de negocio).
- `electron/main.js`: ventana, canal IPC y copias de seguridad.
- `electron/carnet.js` y `electron/seminar-docs.js`: documentos imprimibles (ficha, carnet, lista de inscriptos y certificados).
- `src/pages/`: una pantalla por sección.
- `src/components/`: ventanas, formularios de pago y graduación, utilidades de UI.
