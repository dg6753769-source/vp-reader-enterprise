/* ============================================================================
   VP Reader Enterprise — Electron Preload Bridge (electron/preload.js)
============================================================================ */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vpDesktop', {
  platform: process.platform,
  onOpenPdfBuffer(cb) {
    ipcRenderer.on('vp:open-pdf-buffer', (_ev, payload) => cb(payload));
  },
  onMenuCommand(cb) {
    ipcRenderer.on('vp:menu-cmd', (_ev, cmd) => cb(cmd));
  }
});
