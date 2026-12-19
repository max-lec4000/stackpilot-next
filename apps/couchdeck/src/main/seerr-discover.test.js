'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Seerr } = require('./seerr');

function fake(pages) {
  const s = new Seerr({});
  s.calls = [];
  s.titles = new Map(); s.saveTitles = () => {}; // kein Zwischenspeicher auf der Platte
  s.request = async (method, p, { query } = {}) => {
    s.calls.push([p, query]);
    if (p.startsWith('/genres/')) return [{ id: 35, name: 'Komödie' }, { id: 10767, name: 'Talk' }, { id: 10770, name: 'TV-Film' }];
    return pages[p] || { page: 1, totalPages: 1, results: [] };
  };
  return s;
}
const m = (id, extra = {}) => ({ id, title: `Film ${id}`, releaseDate: '2015-02-01', ...extra });
const t = (id, extra = {}) => ({ id, name: `Serie ${id}`, firstAirDate: '2019-05-01', ...extra });

test('Entdecken: Beliebt mischt Filme und Serien, ohne Sprachfilter, ohne Talkshows', async () => {
  const s = fake({
    '/discover/movies': { page: 1, totalPages: 3, results: [m(1), m(2)] },
    '/discover/tv': { page: 1, totalPages: 9, results: [t(10, { genreIds: [10767] }), t(11, { genreIds: [18] })] },
  });
  const r = await s.discover({ type: 'all', sort: 'popular' });
  assert.deepEqual(r.results.map((x) => `${x.mediaType}${x.id}`), ['movie1', 'tv11', 'movie2']);
  assert.equal(r.totalPages, 9);
  const disc = s.calls.filter(([p]) => p.startsWith('/discover'));
  for (const [, q] of disc) assert.equal(q.language, undefined, 'language=de filtert in Seerr auf deutsche Originalsprache');
  assert.equal(disc[0][1].sortBy, 'popularity.desc');
});

test('Entdecken: Bestbewertet, Genre und Zeitraum je Art; Demnächst ohne Sortierung', async () => {
  const s = fake({ '/discover/tv': { page: 2, totalPages: 4, results: [t(5)] } });
  const disc = () => s.calls.filter(([p]) => p.startsWith('/discover'));
  await s.discover({ type: 'tv', sort: 'top', genre: '35', decade: '2010', page: 2 });
  assert.deepEqual(disc()[0], ['/discover/tv', { page: 2, sortBy: 'vote_average.desc', voteCountGte: 500, genre: 35, firstAirDateGte: '2010-01-01', firstAirDateLte: '2019-12-31' }]);
  await s.discover({ type: 'movie', sort: 'upcoming', decade: '1990' });
  assert.deepEqual(disc()[1], ['/discover/movies/upcoming', { page: 1 }]);
  await s.discover({ type: 'all', sort: 'popular', genre: 35 });
  assert.equal(disc()[2][1].genre, undefined, 'Genre nur mit Art (IDs unterscheiden sich)');
});

test('Entdecken: Trends filtert nach Art; Genres ohne Talk und TV-Film', async () => {
  const s = fake({ '/discover/trending': { page: 1, totalPages: 500, results: [{ mediaType: 'movie', ...m(1) }, { mediaType: 'tv', ...t(2) }, { mediaType: 'person', id: 3, name: 'X' }] } });
  assert.deepEqual((await s.discover({ type: 'tv' })).results.map((x) => x.id), [2]);
  assert.equal((await s.discover({})).results.length, 3);
  assert.deepEqual(await s.genres('tv'), [{ id: 35, name: 'Komödie' }]);
  await s.genres('tv');
  assert.equal(s.calls.filter(([p]) => p === '/genres/tv').length, 1, 'gemerkt');
});

test('Entdecken: schon Vorhandenes fällt raus, deutsche Titel werden nachgeholt und gemerkt', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const config = require('./config');
  const s = fake({ '/discover/movies': { page: 1, totalPages: 1, results: [
    m(1, { originalLanguage: 'fr', originalTitle: 'Intouchables', title: 'The Intouchables' }),
    m(2, { originalLanguage: 'en', originalTitle: 'Pay It Forward', title: 'Pay It Forward' }),
    m(3, { mediaInfo: { status: 5 } })] } });
  const req = s.request;
  s.request = async (method, p, o) => (p === '/movie/1' ? { title: 'Ziemlich beste Freunde' } : req(method, p, o));
  const before = config.get().kino;
  const r = await s.discover({ type: 'movie', sort: 'popular' });
  assert.deepEqual(r.results.map((x) => x.title), ['Ziemlich beste Freunde', 'Pay It Forward']);
  assert.equal(s.titles.get('movie:1'), 'Ziemlich beste Freunde');
  assert.equal(before?.titleLang ?? 'original', 'original');
  void fs; void os; void path;
});
