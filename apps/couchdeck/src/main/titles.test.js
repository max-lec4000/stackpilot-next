'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { modeOf, langOfCountries, localizeJf, seerrTitle, needsGerman } = require('./titles');

const movie = (name, orig, country) => ({ Type: 'Movie', Id: name, Name: name, OriginalTitle: orig, ProductionLocations: country ? [country] : [] });

test('Einstellung: Vorgabe Original, Unsinn zählt als Original', () => {
  assert.equal(modeOf({}), 'original');
  assert.equal(modeOf({ kino: { titleLang: 'de' } }), 'de');
  assert.equal(modeOf({ kino: { titleLang: 'fr' } }), 'original');
  assert.deepEqual(['United States', 'Germany', 'France'].map((c) => langOfCountries([c])), ['en', 'de', 'other']);
  assert.equal(langOfCountries([]), null);
});

test('Jellyfin: Original nur bei englischem/deutschem Produktionsland, sonst deutscher Name', () => {
  const list = () => ({ Items: [movie('Das Glücksprinzip', 'Pay It Forward', 'United States'), movie('Ziemlich beste Freunde', 'Intouchables', 'France'),
    movie('SpongeBob Schwammkopf', 'SpongeBob SquarePants', null), movie('Das Boot', 'Das Boot', 'Germany')] });
  const names = (mode) => localizeJf(list(), mode, new Map()).Items.map((i) => i.Name);
  assert.deepEqual(names('original'), ['Pay It Forward', 'Ziemlich beste Freunde', 'SpongeBob Schwammkopf', 'Das Boot']);
  assert.deepEqual(names('de'), ['Das Glücksprinzip', 'Ziemlich beste Freunde', 'SpongeBob Schwammkopf', 'Das Boot']);
  assert.deepEqual(names('en'), ['Pay It Forward', 'Ziemlich beste Freunde', 'SpongeBob Schwammkopf', 'Das Boot']);
  const one = localizeJf(movie('Das Glücksprinzip', 'Pay It Forward', 'United States'), 'original', new Map());
  assert.equal(one.LocalName, 'Das Glücksprinzip', 'deutscher Name bleibt erhalten');
});

test('Jellyfin: Folgen übernehmen den Serientitel, unbekannte Serien werden nachgeladen', () => {
  const series = new Map(); const unknown = [];
  const ep = () => ({ Type: 'Episode', Id: 'e1', Name: 'Pilot', SeriesId: 's1', SeriesName: 'Die Simpsons' });
  localizeJf({ Items: [ep()] }, 'original', series, (id) => unknown.push(id));
  assert.deepEqual(unknown, ['s1']);
  localizeJf({ Type: 'Series', Id: 's1', Name: 'Die Simpsons', OriginalTitle: 'The Simpsons', ProductionLocations: ['United States'] }, 'original', series);
  assert.equal(localizeJf({ Items: [ep()] }, 'original', series).Items[0].SeriesName, 'The Simpsons');
  assert.equal(localizeJf({ Items: [ep()] }, 'de', series).Items[0].SeriesName, 'Die Simpsons');
});

test('Seerr: Original bei en/de, sonst deutsch; Englisch nimmt den englischen Titel', () => {
  const fr = { mediaType: 'movie', title: 'The Intouchables', origTitle: 'Intouchables', origLang: 'fr', deTitle: 'Ziemlich beste Freunde' };
  const en = { mediaType: 'movie', title: 'Pay It Forward', origTitle: 'Pay It Forward', origLang: 'en', deTitle: 'Das Glücksprinzip' };
  assert.deepEqual(['original', 'de', 'en'].map((m) => seerrTitle(fr, m)), ['Ziemlich beste Freunde', 'Ziemlich beste Freunde', 'The Intouchables']);
  assert.deepEqual(['original', 'de', 'en'].map((m) => seerrTitle(en, m)), ['Pay It Forward', 'Das Glücksprinzip', 'Pay It Forward']);
  assert.equal(seerrTitle({ ...fr, deTitle: null }, 'original'), 'The Intouchables', 'ohne deutschen Titel bleibt der englische');
  assert.deepEqual([needsGerman(fr, 'original'), needsGerman(en, 'original'), needsGerman(en, 'de'), needsGerman(fr, 'en')], [true, false, true, false]);
  assert.equal(needsGerman({ mediaType: 'person' }, 'de'), false);
});
