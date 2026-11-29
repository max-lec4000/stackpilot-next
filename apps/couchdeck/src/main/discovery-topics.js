'use strict';
// Themenpool für den Entdecken-Feed (Topic Exploration). Oberkategorien nach den Hauptbereichen
// von Wikipedia, dazu Video-Essays. Jeder Eintrag: [englisch, deutsch]. Erweitern: einfach Begriffe
// ergänzen – die Auswahl ist geschichtet zufällig, große Kategorien verdrängen kleine nicht.

const CATEGORIES = {
  tech: 'Technik',
  science: 'Wissenschaft',
  nature: 'Natur & Doku',
  history: 'Geschichte',
  culture: 'Kunst & Kultur',
  society: 'Gesellschaft',
  essays: 'Video-Essays',
};

const TOPICS = {
  tech: [
    ['chip design', 'Chipdesign'], ['abandoned infrastructure', 'verlassene Infrastruktur'], ['bridge engineering', 'Brückenbau'],
    ['unusual trains', 'ungewöhnliche Züge'], ['vintage computers', 'historische Computer'], ['power grid', 'Stromnetz'],
    ['nuclear reactor design', 'Kernreaktor Aufbau'], ['mechanical watches', 'mechanische Uhren'], ['3d printing', '3D-Druck'],
    ['robotics', 'Robotik'], ['space engineering', 'Raumfahrttechnik'], ['tunnel boring', 'Tunnelbau'],
    ['water treatment', 'Wasseraufbereitung'], ['retro game hardware', 'Retro-Spielkonsolen Technik'], ['jet engines', 'Strahltriebwerke'],
    ['shipbuilding', 'Schiffbau'], ['mechanical calculators', 'mechanische Rechenmaschinen'], ['radio technology', 'Funktechnik'],
    ['semiconductor factory', 'Halbleiterfabrik'], ['electric motors', 'Elektromotoren'], ['typewriters', 'Schreibmaschinen'],
    ['cryptography', 'Kryptografie'], ['undersea cables', 'Unterseekabel'], ['skyscraper construction', 'Hochhausbau'],
    ['dams', 'Staudämme'], ['clockwork automata', 'Automaten Uhrwerk'], ['machining', 'Zerspanung Drehbank'],
    ['steam engines', 'Dampfmaschinen'], ['satellites', 'Satelliten'], ['operating systems history', 'Geschichte der Betriebssysteme'],
    ['open source hardware', 'offene Hardware'], ['cars engineering', 'Fahrzeugtechnik'], ['aviation', 'Luftfahrt'],
    ['lock picking mechanics', 'Schlosstechnik'], ['wind turbines', 'Windkraftanlagen'], ['batteries', 'Akkutechnik'],
  ],
  science: [
    ['deep sea', 'Tiefsee'], ['mycology', 'Pilzkunde'], ['astronomy', 'Astronomie'], ['materials science', 'Materialforschung'],
    ['animal behavior', 'Tierverhalten'], ['quantum physics', 'Quantenphysik'], ['neuroscience', 'Neurowissenschaft'],
    ['mathematics', 'Mathematik'], ['chemistry experiments', 'Chemie Experimente'], ['geology', 'Geologie'],
    ['volcanoes', 'Vulkane'], ['meteorology', 'Meteorologie'], ['genetics', 'Genetik'], ['microscopy', 'Mikroskopie'],
    ['cosmology', 'Kosmologie'], ['particle physics', 'Teilchenphysik'], ['evolution', 'Evolution'], ['immunology', 'Immunologie'],
    ['sleep science', 'Schlafforschung'], ['optics', 'Optik'], ['crystals', 'Kristalle'], ['fluid dynamics', 'Strömungsmechanik'],
    ['planets', 'Planeten'], ['black holes', 'Schwarze Löcher'], ['paleontology', 'Paläontologie'], ['bacteria', 'Bakterien'],
    ['acoustics', 'Akustik'], ['statistics', 'Statistik'], ['climate science', 'Klimaforschung'], ['glaciers', 'Gletscher'],
    ['human anatomy', 'Anatomie'], ['nutrition science', 'Ernährungswissenschaft'], ['entomology', 'Insektenkunde'],
    ['scientific instruments', 'wissenschaftliche Instrumente'], ['radioactivity', 'Radioaktivität'], ['ocean currents', 'Meeresströmungen'],
  ],
  nature: [
    ['rainforest', 'Regenwald'], ['coral reefs', 'Korallenriffe'], ['birds of prey', 'Greifvögel'], ['wolves', 'Wölfe'],
    ['alpine wildlife', 'Tiere der Alpen'], ['desert ecosystems', 'Wüste Ökosystem'], ['insects macro', 'Insekten Makro'],
    ['whales', 'Wale'], ['forest ecology', 'Waldökologie'], ['bird migration', 'Vogelzug'], ['national parks', 'Nationalparks'],
    ['arctic', 'Arktis'], ['antarctica', 'Antarktis'], ['rivers', 'Flüsse'], ['caves', 'Höhlen'], ['islands', 'Inseln'],
    ['octopus', 'Oktopus'], ['bees', 'Bienen'], ['wetlands', 'Moore Feuchtgebiete'], ['mountains', 'Gebirge'],
    ['savanna', 'Savanne'], ['plants intelligence', 'Pflanzen Kommunikation'], ['seasons time lapse', 'Jahreszeiten Zeitraffer'],
    ['jellyfish', 'Quallen'], ['big cats', 'Großkatzen'], ['primates', 'Primaten'], ['reptiles', 'Reptilien'],
    ['tide pools', 'Gezeitentümpel'], ['night animals', 'Tiere der Nacht'], ['rewilding', 'Renaturierung'],
    ['mushrooms forest', 'Pilze im Wald'], ['owls', 'Eulen'], ['sharks', 'Haie'], ['beavers', 'Biber'], ['butterflies', 'Schmetterlinge'],
  ],
  history: [
    ['experimental archaeology', 'experimentelle Archäologie'], ['everyday life history', 'Alltagsgeschichte'], ['old maps', 'alte Karten'],
    ['medieval life', 'Leben im Mittelalter'], ['ancient rome', 'Antikes Rom'], ['ancient egypt', 'Altes Ägypten'],
    ['bronze age', 'Bronzezeit'], ['industrial revolution', 'Industrielle Revolution'], ['cold war', 'Kalter Krieg'],
    ['history of medicine', 'Geschichte der Medizin'], ['lost cities', 'versunkene Städte'], ['shipwrecks', 'Schiffswracks'],
    ['history of writing', 'Geschichte der Schrift'], ['vikings', 'Wikinger'], ['silk road', 'Seidenstraße'],
    ['habsburg', 'Habsburger'], ['history of money', 'Geschichte des Geldes'], ['castles', 'Burgen'], ['history of food', 'Geschichte des Essens'],
    ['exploration voyages', 'Entdeckungsreisen'], ['ancient technology', 'antike Technik'], ['history of science', 'Wissenschaftsgeschichte'],
    ['prehistoric art', 'prähistorische Kunst'], ['historic disasters', 'historische Katastrophen'], ['history of cities', 'Stadtgeschichte'],
    ['old film footage restored', 'restaurierte historische Aufnahmen'], ['mesopotamia', 'Mesopotamien'], ['byzantium', 'Byzanz'],
    ['history of printing', 'Geschichte des Buchdrucks'], ['monasteries', 'Klöster'], ['railway history', 'Eisenbahngeschichte'],
    ['history of clothing', 'Geschichte der Kleidung'], ['ancient greece', 'Antikes Griechenland'], ['inca', 'Inka'],
  ],
  culture: [
    ['art restoration', 'Restaurierung Gemälde'], ['music history', 'Musikgeschichte'], ['architecture', 'Architektur'],
    ['film techniques', 'Filmtechnik'], ['rare instruments', 'seltene Instrumente'], ['typography', 'Typografie'],
    ['traditional crafts', 'traditionelles Handwerk'], ['woodworking', 'Holzhandwerk'], ['blacksmithing', 'Schmiedehandwerk'],
    ['pottery', 'Töpfern'], ['calligraphy', 'Kalligrafie'], ['animation history', 'Geschichte des Trickfilms'], ['jazz', 'Jazz'],
    ['classical music analysis', 'klassische Musik erklärt'], ['street photography', 'Straßenfotografie'], ['opera', 'Oper'],
    ['museums behind the scenes', 'Museum hinter den Kulissen'], ['bookbinding', 'Buchbinden'], ['glassblowing', 'Glasbläserei'],
    ['folk music', 'Volksmusik weltweit'], ['comics history', 'Geschichte der Comics'], ['brutalist architecture', 'Brutalismus Architektur'],
    ['sound design', 'Sounddesign'], ['stage magic', 'Zauberkunst'], ['cuisine traditions', 'Kochtraditionen'], ['textile weaving', 'Weben'],
    ['art forgery', 'Kunstfälschung'], ['dance traditions', 'Tanztraditionen'], ['poetry', 'Lyrik'], ['theatre', 'Theater'],
    ['video game design', 'Spieledesign'], ['synthesizers', 'Synthesizer'], ['photography history', 'Geschichte der Fotografie'],
    ['garden design', 'Gartenkunst'], ['bauhaus', 'Bauhaus'],
  ],
  society: [
    ['urban planning', 'Stadtplanung'], ['psychology', 'Psychologie'], ['linguistics', 'Sprachwissenschaft'], ['economics explained', 'Wirtschaft erklärt'],
    ['geography', 'Geografie'], ['philosophy', 'Philosophie'], ['public transport', 'öffentlicher Verkehr'], ['borders', 'Grenzen Kuriositäten'],
    ['housing', 'Wohnen und Wohnungsbau'], ['languages', 'Sprachen der Welt'], ['law explained', 'Recht erklärt'], ['democracy', 'Demokratie'],
    ['migration', 'Migration'], ['work culture', 'Arbeitswelt'], ['education systems', 'Bildungssysteme'], ['logistics', 'Logistik'],
    ['supply chains', 'Lieferketten'], ['social experiments', 'Sozialexperimente'], ['ethics', 'Ethik'], ['religion history', 'Religionsgeschichte'],
    ['small villages', 'Dorfleben'], ['night shift jobs', 'Nachtschicht Berufe'], ['farming', 'Landwirtschaft'], ['fishing communities', 'Fischerei'],
    ['cartography', 'Kartografie'], ['media history', 'Mediengeschichte'], ['sports science', 'Sportwissenschaft'], ['chess', 'Schach'],
    ['memory and learning', 'Lernen und Gedächtnis'], ['decision making', 'Entscheidungen Psychologie'], ['minimalism', 'Minimalismus'],
    ['microstates', 'Kleinstaaten'], ['cities at night', 'Städte bei Nacht'],
  ],
  essays: [
    ['video essay film', 'Video-Essay Film'], ['video essay architecture', 'Video-Essay Architektur'], ['video essay internet culture', 'Video-Essay Internetkultur'],
    ['video essay games', 'Video-Essay Videospiele'], ['video essay music', 'Video-Essay Musik'], ['video essay philosophy', 'Video-Essay Philosophie'],
    ['video essay design', 'Video-Essay Design'], ['video essay cities', 'Video-Essay Städte'], ['video essay language', 'Video-Essay Sprache'],
    ['video essay history', 'Video-Essay Geschichte'], ['video essay technology', 'Video-Essay Technik'], ['video essay art', 'Video-Essay Kunst'],
    ['video essay television', 'Video-Essay Fernsehen'], ['video essay books', 'Video-Essay Literatur'], ['video essay food', 'Video-Essay Essen'],
    ['video essay science fiction', 'Video-Essay Science-Fiction'], ['video essay animation', 'Video-Essay Animation'], ['video essay media', 'Video-Essay Medien'],
    ['video essay economics', 'Video-Essay Wirtschaft'], ['video essay nostalgia', 'Video-Essay Nostalgie'],
  ],
};

// Suchphrasen je Sprache: {t} = Thema. Abwechslung statt immer derselben Suchanfrage.
const PHRASES = {
  en: ['{t} documentary', 'history of {t}', 'how {t} works', '{t} explained', '{t}', '{t} lecture'],
  de: ['{t} Doku', '{t} Dokumentation', '{t} erklärt', 'Geschichte {t}', '{t}', '{t} Vortrag'],
};

/** Flache Liste aller Themen: { id, category, en, de }. */
function allTopics() {
  const out = [];
  for (const [category, list] of Object.entries(TOPICS)) {
    list.forEach(([en, de], i) => out.push({ id: `${category}-${i}`, category, en, de }));
  }
  return out;
}

module.exports = { CATEGORIES, TOPICS, PHRASES, allTopics };
