'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JellyfinMusic } = require('./music-source');
const { Player } = require('./player');

test('Album lädt weitere Seiten und sortiert nach CD und Titelnummer', async () => {
  const items = Array.from({ length: 205 }, (_, i) => ({ Id: String(i), AlbumId: 'album', IndexNumber: i % 100 + 1,
    ParentIndexNumber: Math.floor(i / 100) + 1, Name: 'Titel ' + i })).reverse();
  const pages = [];
  const source = new JellyfinMusic({
    views: async () => ({ Items: ['privat', 'musik'].map(Id => ({ Id, CollectionType: 'music' })) }),
    items: async q => {
      assert.equal(q.parentId, 'musik');
      pages.push(q.startIndex);
      return { Items: items.slice(q.startIndex, q.startIndex + q.limit), TotalRecordCount: items.length };
    },
  }, { libraries: () => ['musik'] });
  const { tracks } = await source.album('album');
  assert.deepEqual(pages, [0, 200]);
  assert.deepEqual(tracks.map(t => t.id), Array.from({ length: 205 }, (_, i) => String(i)));
});

test('Langes Musikstück hat keinen Serien-Countdown', () => {
  const player = Object.create(Player.prototype);
  player.current = { item: { Type: 'Audio' }, segments: [] };
  player.queue = ['a', 'b'];
  player.index = 0;
  player.state = { pos: 299, duration: 300 };
  assert.equal(player.upNextEnabled(), false);
  player.checkUpNext();
  assert.equal(player.current.upNext, undefined);
});

test('Freigabe prüft die tatsächlichen Albumtitel und erhält doppelte Wünsche', async () => {
  const allowed = { Id: 'ok', Name: 'Titel', Type: 'Audio', AlbumId: 'album' };
  const source = new JellyfinMusic({
    views: async () => ({ Items: ['teilen', 'privat'].map(Id => ({ Id, CollectionType: 'music' })) }),
    item: async id => ({ ...allowed, Id: id }),
    items: async q => {
      assert.equal(q.parentId, 'teilen');
      return { TotalRecordCount: 1, Items: [allowed] };
    },
  }, { libraries: () => ['teilen'] });
  assert.deepEqual((await source.allowedTracks(['ok', 'ok'])).map(t => t.id), ['ok', 'ok']);
  await assert.rejects(source.allowedTracks(['privater-titel']), /nicht freigegeben/);
});
