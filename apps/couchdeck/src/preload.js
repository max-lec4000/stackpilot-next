'use strict';
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, arg) {
  const res = await ipcRenderer.invoke(channel, arg);
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

// Die Oberfläche besteht aus mehreren klassischen Skripten (renderer/app-*.js). Ereignisse aus dem
// Hauptprozess, die eintreffen, bevor alle geladen sind, werden bis DOMContentLoaded zurückgehalten –
// sonst könnte ein früh registrierter Empfänger Funktionen aus einem noch nicht geladenen Teil aufrufen.
let pageReady = document.readyState !== 'loading';
const early = [];
if (!pageReady) {
  window.addEventListener('DOMContentLoaded', () => {
    pageReady = true;
    for (const deliver of early.splice(0)) deliver();
  }, { once: true });
}

contextBridge.exposeInMainWorld('cd', {
  call,
  on(channel, fn) {
    const allowed = ['input', 'toast', 'player-state', 'auth', 'socket', 'refresh', 'volume', 'activity', 'raw-input', 'player-loading', 'sound-profiles', 'youtube-bot-check', 'youtube-login', 'jam', 'discovery', 'cast-code', 'pip', 'player-queue', 'nd', 'nd-mixes', 'sleep', 'web', 'web-text', 'sent', 'sent-show', 'web-open', 'later', 'pointer', 'pointer-wheel', 'request-ready', 'update', 'mouse', 'open'];
    if (!allowed.includes(channel)) return;
    ipcRenderer.on(channel, (_e, payload) => {
      if (pageReady) fn(payload);
      else early.push(() => fn(payload));
    });
  },
});
