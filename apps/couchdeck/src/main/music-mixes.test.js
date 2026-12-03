'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MusicMixes, moodGenres, MOODS } = require('./music-mixes');

test('Stimmungen aus vorhandenen Genres abgeleitet', () => {
  const g = ['Alternative Rock', 'Ambient', 'Hip-Hop', 'Jazz', 'Klassik', 'Pop', 'Blues', 'Heavy Metal', 'Hörbuch'];
  assert.deepEqual(moodGenres('energie', g), ['Alternative Rock', 'Heavy Metal']);
  assert.deepEqual(moodGenres('entspannt', g), ['Ambient', 'Jazz']);
  assert.deepEqual(moodGenres('fokus', g), ['Ambient', 'Klassik']);
  assert.deepEqual(moodGenres('party', g), ['Hip-Hop', 'Pop']);
  assert.deepEqual(moodGenres('melancholisch', g), ['Blues']);
  assert.deepEqual(moodGenres('gibtsnicht', g), []);
  assert.ok(MOODS.length >= 6);
});

test('Übersicht und Titel: Stimmung → Genre-Filter, Genre, Playlist in Reihenfolge, Zufall aus allem', async () => {
  const calls = [];
  const jf = {
    userId: 'u',
    get: async (p) => { calls.push(['get', p]); return { Items: [{ Name: 'Rock', SongCount: 50 }, { Name: 'Ambient', SongCount: 10 }] }; },
    items: async (q) => {
      calls.push(['items', q]);
      if (q.includeItemTypes === 'Playlist') return { Items: [{ Id: 'p1', Name: 'Sommer', MediaType: 'Audio', ChildCount: 2 }, { Id: 'v', Name: 'Filme', MediaType: 'Video' }] };
      if (q.parentId === 'p1') return { Items: [{ Id: 'b', Name: 'Zwei', Type: 'Audio' }, { Id: 'a', Name: 'Eins', Type: 'Audio' }] };
      return { Items: [{ Id: 'x', Name: 'Zufall', Type: 'Audio' }] };
    },
  };
  const m = new MusicMixes(jf);
  const ov = await m.overview();
  assert.deepEqual(ov.genres.map((g) => g.name), ['Rock', 'Ambient']);
  assert.deepEqual(ov.moods.map((x) => x.id), ['entspannt', 'energie', 'fokus']);
  assert.deepEqual(ov.playlists.map((p) => p.Name), ['Sommer']);
  await m.tracks({ kind: 'mood', id: 'energie' });
  assert.equal(calls.at(-1)[1].genres, 'Rock'); assert.equal(calls.at(-1)[1].sortBy, 'Random');
  await m.tracks({ kind: 'all' });
  assert.equal(calls.at(-1)[1].genres, undefined);
  assert.deepEqual((await m.tracks({ kind: 'playlist', id: 'p1' })).map((t) => t.Name), ['Zwei', 'Eins']);
  assert.deepEqual(await m.tracks({ kind: 'mood', id: 'party' }), [], 'keine passenden Genres → leer');
  await assert.rejects(m.tracks({ kind: 'quatsch' }));
});
