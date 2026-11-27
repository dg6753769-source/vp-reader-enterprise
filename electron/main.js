/* ============================================================================
   VP Reader Enterprise — Electron Desktop Main Process (electron/main.js)
   Wraps the zero-build web suite in a native desktop window with OS .pdf
   file association, single-instance lock, and native application menus.
============================================================================ */
'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

let mainWindow = null;
let pendingPdfPath = process.argv.find(a => /\.pdf$/i.test(a)) || null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'VP Reader Enterprise',
    backgroundColor: '#0f1116',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'index.html'));

  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingPdfPath) {
      sendPdfFileToRenderer(pendingPdfPath);
      pendingPdfPath = null;
    }
  });

  buildAppMenu();
}

function sendPdfFileToRenderer(filePath) {
  if (!mainWindow || !filePath || !fs.existsSync(filePath)) return;
  try {
    const bytes = fs.readFileSync(filePath);
    mainWindow.webContents.send('vp:open-pdf-buffer', {
      fileName: path.basename(filePath),
      bytes: new Uint8Array(bytes)
    });
  } catch (_) {}
}

function buildAppMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Open PDF…',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const res = await dialog.showOpenDialog(mainWindow, {
              filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
              properties: ['openFile']
            });
            if (!res.canceled && res.filePaths[0]) sendPdfFileToRenderer(res.filePaths[0]);
          }
        },
        { label: 'Save Annotated PDF', accelerator: 'CmdOrCtrl+S', click: () => mainWindow && mainWindow.webContents.send('vp:menu-cmd', 'save') },
        { label: 'Print…', accelerator: 'CmdOrCtrl+P', click: () => mainWindow && mainWindow.webContents.send('vp:menu-cmd', 'print') },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_ev, argv) => {
    const pdfArg = argv.find(a => /\.pdf$/i.test(a));
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (pdfArg) sendPdfFileToRenderer(pdfArg);
    }
  });

  app.on('open-file', (ev, filePath) => {
    ev.preventDefault();
    if (mainWindow) sendPdfFileToRenderer(filePath);
    else pendingPdfPath = filePath;
  });

  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
