'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Inbox, SendError, sniff, classifyLink, KEEP_MS } = require('./web-inbox');
const webPdf = require('./web-pdf');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 2)]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(40)]);

/** Kleine, gültige PDF mit n Seiten (für Poppler). */
function makePdf(n = 2) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>'];
  const kids = Array.from({ length: n }, (_, i) => `${3 + i * 2} 0 R`).join(' ');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  for (let i = 0; i < n; i++) {
    const stream = `BT /F1 48 Tf 72 700 Td (Seite ${i + 1}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 ${3 + n * 2} 0 R >> >> >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let out = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cd-inbox-')); }

function make(over = {}) {
  const dir = path.join(tmpDir(), 'geschickt');
  let t = 1_000_000;
  let n = 0;
  const events = [];
  const inbox = new Inbox({
    dir,
    now: () => t,
    random: (k) => { n += 1; return Buffer.from(String(n).padStart(k * 2, '0').slice(-k * 2), 'hex'); },
    thumb: (buf) => (buf[0] === 0xff || buf[0] === 0x89 ? { data: Buffer.from('jpg'), width: 4000, height: 3000 } : null),
    pdf: { info: async () => ({ pages: 3 }), render: async (file, page, width) => Buffer.from(`png ${page} ${width}`) },
    onChange: (what, it) => events.push([what, it?.id]),
    ...over,
  });
  return { inbox, dir, events, tick: (ms) => { t += ms; } };
}

test('Typ am Inhalt, nicht an Name oder Angabe', () => {
  assert.equal(sniff(Buffer.from('%PDF-1.7\n...')), 'pdf');
  assert.equal(sniff(Buffer.concat([Buffer.from('junk\n'), Buffer.from('%PDF-1.4')])), 'pdf');
  assert.equal(sniff(JPEG), 'jpeg');
  assert.equal(sniff(PNG), 'png');
  assert.equal(sniff(HEIC), 'heic');
  assert.equal(sniff(Buffer.from('<html><script>')), null);
  assert.equal(sniff(Buffer.from('GIF89a......')), null);
});

test('Links: YouTube, Jellyfin, sonstige; nichts Gefährliches', () => {
  assert.deepEqual(classifyLink('https://youtu.be/dQw4w9WgXcQ?si=x'), { type: 'youtube', id: 'dQw4w9WgXcQ', url: 'https://youtu.be/dQw4w9WgXcQ?si=x' });
  assert.equal(classifyLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10').id, 'dQw4w9WgXcQ');
  assert.equal(classifyLink('https://m.youtube.com/shorts/dQw4w9WgXcQ').id, 'dQw4w9WgXcQ');
  assert.equal(classifyLink('https://music.youtube.com/watch?v=dQw4w9WgXcQ').type, 'youtube');
  const jf = classifyLink('http://192.168.1.20:30013/web/#/details?id=0123456789ABCDEF0123456789abcdef&serverId=x');
  assert.deepEqual([jf.type, jf.id], ['jellyfin', '0123456789abcdef0123456789abcdef']);
  assert.equal(classifyLink('https://example.org/a').type, 'web');
  assert.equal(classifyLink('javascript:alert(1)'), null);
  assert.equal(classifyLink('file:///etc/passwd'), null);
  assert.equal(classifyLink('https://user:pw@example.org/'), null);
  assert.equal(classifyLink('keine url'), null);
  assert.deepEqual(classifyLink('https://www.themoviedb.org/movie/603-matrix?language=de'), { type: 'tmdb', mediaType: 'movie', id: 603, url: 'https://www.themoviedb.org/movie/603-matrix?language=de' });
  assert.equal(classifyLink('https://www.themoviedb.org/de/tv/1399').mediaType, 'tv');
  assert.equal(classifyLink('https://www.themoviedb.org/person/287').type, 'web');
  assert.deepEqual(classifyLink('https://m.imdb.com/title/tt0133093/?ref_=x'), { type: 'imdb', id: 'tt0133093', url: 'https://m.imdb.com/title/tt0133093/?ref_=x' });
  assert.equal(classifyLink('https://www.imdb.com/de/title/tt0944947').id, 'tt0944947');
  assert.equal(classifyLink('https://imdb.com.boese.example/title/tt0133093').type, 'web');
});

test('Dateien: PDF mit Seiten und Vorschau, Fotos, Rechte 600/700, HEIC und Unlesbares abgelehnt', async () => {
  const { inbox, dir, events } = make();
  assert.equal((fs.statSync(dir).mode & 0o777).toString(8), '700');
  const pdf = await inbox.add({ data: Buffer.from('%PDF-1.4 x'), name: 'Rechnung <März>.pdf', from: 'iPad' });
  assert.deepEqual([pdf.kind, pdf.name, pdf.from, pdf.pages, pdf.page, pdf.thumb], ['pdf', 'Rechnung März.pdf', 'iPad', 3, 1, true]);
  assert.equal(pdf.expires - pdf.at, KEEP_MS);
  const it = inbox.get(pdf.id);
  assert.equal((fs.statSync(inbox.filePath(it)).mode & 0o777).toString(8), '600');
  assert.match(it.file, /^[0-9a-f]{16}\.pdf$/, 'zufälliger Name statt Originalname');
  const foto = await inbox.add({ data: JPEG, name: '', from: 'iPhone' });
  assert.deepEqual([foto.kind, foto.name, foto.width, foto.height], ['image', 'Foto.jpg', 4000, 3000]);
  assert.equal((await inbox.add({ data: PNG, name: 'a.png', from: 'x' })).kind, 'image');

  await assert.rejects(inbox.add({ data: HEIC, name: 'IMG.HEIC', from: 'iPad' }), (e) => e instanceof SendError && e.code === 'heic' && e.status === 415);
  await assert.rejects(inbox.add({ data: Buffer.alloc(0), from: 'x' }), { code: 'empty' });
  await assert.rejects(inbox.add({ data: Buffer.alloc(300, 0xfe), from: 'x' }), { code: 'type' });
  const before = fs.readdirSync(dir).length;
  const bad = make({ thumb: () => null });
  await assert.rejects(bad.inbox.add({ data: JPEG, from: 'x' }), { code: 'image' });
  assert.deepEqual(fs.readdirSync(bad.dir).filter((f) => f !== 'index.json'), [], 'abgelehntes Bild wieder gelöscht');
  const badPdf = make({ pdf: { info: async () => { throw new Error('Die PDF ist mit einem Passwort geschützt.'); }, render: async () => null } });
  await assert.rejects(badPdf.inbox.add({ data: Buffer.from('%PDF-1.4'), from: 'x' }), { code: 'pdf', message: /Passwort/ });
  assert.equal(fs.readdirSync(dir).length, before);
  assert.deepEqual(events.map((e) => e[0]), ['added', 'added', 'added']);
});

test('Text und Links; Liste neueste zuerst', async () => {
  const { inbox, tick } = make();
  const link = await inbox.add({ data: Buffer.from(' https://youtu.be/dQw4w9WgXcQ \n'), from: 'Kurzbefehl' });
  assert.deepEqual([link.kind, link.link, link.name], ['link', { type: 'youtube', id: 'dQw4w9WgXcQ' }, 'YouTube-Video']);
  tick(1000);
  const text = await inbox.add({ data: Buffer.from('Einkauf:\nMilch\r\nBrot'), from: 'iPad' });
  assert.deepEqual([text.kind, text.name, text.text], ['text', 'Einkauf:', 'Einkauf:\nMilch\nBrot']);
  tick(1000);
  const web = await inbox.add({ data: Buffer.from('https://example.org/rezept'), from: 'iPad' });
  assert.deepEqual([web.kind, web.name, web.link.type], ['link', 'example.org', 'web']);
  assert.deepEqual(inbox.list().map((x) => x.kind), ['link', 'text', 'link']);
  await assert.rejects(inbox.add({ data: Buffer.from('x'.repeat(4001)), from: 'iPad' }), { code: 'too-long' });
  await assert.rejects(inbox.add({ data: Buffer.from('a\u0000b'), from: 'iPad' }), { code: 'type' });
});

test('Nach 30 Tagen weg, Verwaistes aufgeräumt, Seite gemerkt, Löschen', async () => {
  const { inbox, dir, tick, events } = make();
  const a = await inbox.add({ data: Buffer.from('%PDF-1.4'), from: 'iPad' });
  tick(10 * 86_400_000);
  const b = await inbox.add({ data: JPEG, from: 'iPad' });
  fs.writeFileSync(path.join(dir, 'ffffffffffffffff.pdf'), 'alt');
  fs.writeFileSync(path.join(dir, 'notiz.txt'), 'fremd');
  assert.equal(inbox.setPage(a.id, 2), true);
  assert.equal(inbox.setPage(a.id, 9), false, 'Seite außerhalb');
  assert.equal(inbox.setPage(b.id, 1), false, 'nur PDFs');
  tick(21 * 86_400_000);
  assert.equal(inbox.cleanup(), 1);
  assert.deepEqual(inbox.list().map((x) => x.id), [b.id]);
  assert.ok(!fs.existsSync(path.join(dir, 'ffffffffffffffff.pdf')), 'verwaiste Datei weg');
  assert.ok(fs.existsSync(path.join(dir, 'notiz.txt')), 'Fremdes bleibt');
  // Neu laden: Zustand bleibt
  const again = new Inbox({ dir, now: () => 1_000_000 + 31 * 86_400_000 });
  assert.deepEqual(again.list().map((x) => x.id), [b.id]);
  assert.equal(inbox.remove(b.id), true);
  assert.equal(inbox.remove(b.id), false);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['index.json', 'notiz.txt']);
  assert.ok(events.some((e) => e[0] === 'removed'));
});

test('PDF-Seitenbilder: Seite begrenzt, Breite gerundet, zwischengespeichert', async () => {
  let renders = 0;
  const { inbox } = make({ pdf: { info: async () => ({ pages: 3 }), render: async (f, p, w) => { renders += 1; return Buffer.from(`${p}/${w}`); } } });
  const a = await inbox.add({ data: Buffer.from('%PDF-1.4'), from: 'iPad' });
  renders = 0;
  assert.equal(String(await inbox.pageImage(a.id, 2, 1919)), '2/1900');
  assert.equal(String(await inbox.pageImage(a.id, 2, 1920)), '2/1900');
  assert.equal(renders, 1);
  assert.equal(String(await inbox.pageImage(a.id, 99, 99999)), '3/4000');
  assert.equal(await inbox.pageImage('ffffffffffffffff', 1, 100), null);
});

let havePoppler = true;
try { execFileSync('pdfinfo', ['-v'], { stdio: 'ignore' }); } catch (e) { havePoppler = e.code !== 'ENOENT'; }

test('Poppler: echte PDF lesen und Seite als PNG', { skip: havePoppler ? false : 'poppler-utils fehlt (läuft in der Containerprüfung)' }, async () => {
  const dir = tmpDir();
  const f = path.join(dir, 'a.pdf');
  fs.writeFileSync(f, makePdf(3));
  assert.deepEqual(await webPdf.pdfInfo(f), { pages: 3 });
  const png = await webPdf.renderPage(f, 2, 400);
  assert.equal(sniff(png), 'png');
  assert.equal(png.readUInt32BE(16), 400, 'Breite 400 px');
  fs.writeFileSync(path.join(dir, 'kaputt.pdf'), '%PDF-1.4 kaputt');
  await assert.rejects(webPdf.pdfInfo(path.join(dir, 'kaputt.pdf')), /nicht lesen|keine Seiten/);
});

