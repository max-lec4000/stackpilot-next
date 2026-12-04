'use strict';
// PDF-Seiten als Bilder für den „Zeigen“-Baustein am Fernseher (Poppler: pdfinfo, pdftoppm).
// Die PDF wird nie in der Oberfläche geöffnet; Skripte, Formulare und Links in der PDF wirken nicht.
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const run = (cmd, args, opts) => new Promise((resolve, reject) => {
  execFile(cmd, args, { encoding: 'buffer', ...opts }, (err, stdout, stderr) => {
    if (err) { err.stderr = String(stderr || ''); reject(err); } else resolve(stdout);
  });
});

function pdfError(e) {
  if (e.code === 'ENOENT' && /^spawn/.test(e.syscall || '')) return new Error('PDF-Anzeige fehlt (poppler-utils nicht installiert).');
  if (/password|Incorrect/i.test(e.stderr || '')) return new Error('Die PDF ist mit einem Passwort geschützt.');
  if (e.killed) return new Error('Die PDF braucht zu lange.');
  return new Error('Die PDF lässt sich nicht lesen.');
}

/** Seitenzahl (wirft bei kaputter oder geschützter PDF). */
async function pdfInfo(file) {
  let out;
  try { out = await run('pdfinfo', [file], { timeout: 15_000, maxBuffer: 1 << 20 }); } catch (e) { throw pdfError(e); }
  const m = /^Pages:\s+(\d+)/m.exec(out.toString('latin1'));
  if (!m || Number(m[1]) < 1) throw new Error('Die PDF hat keine Seiten.');
  return { pages: Math.min(Number(m[1]), 10_000) };
}

/** Eine Seite als PNG in der gewünschten Breite (Pixel). */
async function renderPage(file, page, width) {
  const root = path.join(os.tmpdir(), 'cdpdf-' + crypto.randomBytes(8).toString('hex'));
  const w = Math.max(100, Math.min(4000, Math.round(width)));
  try {
    await run('pdftoppm', ['-png', '-f', String(page), '-l', String(page), '-scale-to-x', String(w), '-scale-to-y', '-1', '-singlefile', file, root],
      { timeout: 25_000, maxBuffer: 1 << 20 });
    return fs.readFileSync(root + '.png');
  } catch (e) { throw pdfError(e); } finally { fs.rmSync(root + '.png', { force: true }); }
}

module.exports = { pdfInfo, renderPage };
