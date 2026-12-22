// Proceso del OCR (tesseract.js). Dentro de Electron, tesseract.js cree estar en un navegador e intenta descargar
// el idioma por internet; acá se le indica que no es Electron, así lee los datos del idioma desde el disco.
const isElectronPath = require.resolve('is-electron');
require.cache[isElectronPath] = { id: isElectronPath, filename: isElectronPath, loaded: true, exports: () => false };
require('tesseract.js/src/worker-script/node/index.js');
