const { app, BrowserWindow } = require('electron');
const fs = require('fs');
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadFile(process.argv[process.argv.length - 2]);
  const pdf = await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true,
    displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: '<div style="width:100%;font-size:9pt;color:#888;text-align:center;font-family:sans-serif">Instalar Google Drive para Mei Hua · página <span class="pageNumber"></span> de <span class="totalPages"></span></div>' });
  fs.writeFileSync(process.argv[process.argv.length - 1], pdf);
  app.quit();
});
