const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');

const KM = 'https://www.kingmods.net';
const MH = 'https://www.farming-simulator.com';
const FN = 'https://fs25.net';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
};
const DEFAULT_IMG_KM = 'https://images.unsplash.com/photo-1589923188653-ba6fc5ebb4cf?auto=format&fit=crop&w=800&q=80';
const DEFAULT_IMG_MH = 'https://images.unsplash.com/photo-1592982537447-7440770cbfc9?auto=format&fit=crop&w=800&q=80';

const MAX_DETAILS = 250;   // fiches ouvertes au maximum par exécution
const MAX_MODS = 15000;    // taille maximale de mods.json
// Remplissage automatique de fs25.net : tant que mods.json contient moins de FN_BACKFILL_UNTIL mods FS25.net,
// chaque exécution lit en plus FN_BACKFILL_PAGES pages plus anciennes (environ 12 mods par page).
const FN_BACKFILL_UNTIL = 12000;
const FN_BACKFILL_PAGES = 40;
const FN_PER_PAGE = 12;
const FN_LAST_PAGE = 2200;
const PAUSE = 300;         // pause entre deux fiches (ms), pour ménager les sites

const sleep = ms => new Promise(r => setTimeout(r, ms));
const clean = s => String(s || '').replace(/\s+/g, ' ').trim();

async function load(url) {
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const { data } = await axios.get(url, { headers: HEADERS, timeout: 20000 });
      return cheerio.load(data);
    } catch (err) {
      lastErr = err;
      if (err.response && [403, 404].includes(err.response.status)) break;   // inutile de réessayer
      await sleep(1500 * (i + 1));
    }
  }
  throw lastErr;
}

function absUrl(href, base) {
  const h = String(href || '').trim();
  if (!h || /^(data|blob|javascript):/i.test(h)) return '';
  try { return new URL(h, base).href.replace(/^http:/, 'https:'); } catch (_) { return ''; }
}

// On ne garde que les vraies photos de mods (pas les logos, avatars ou icônes de catégorie)
const isKmImage = u => /kingmods\.net\/uploads\/[^?]*\/(mods|packs)\//i.test(u) || /i\.ytimg\.com\/vi\//i.test(u);
const isMhAny = u => /\/modHub\/storage\/[^?]*\.(jpe?g|png|webp)/i.test(u) && !/icon_|logo|avatar/i.test(u);
const isMhImage = (u, id) => new RegExp(`/modHub/storage/0*${id}/[^?]*\\.(jpe?g|png|webp)`, 'i').test(u);

function imageCandidates($, scope, base) {
  const out = [];
  const push = v => { const u = absUrl(v, base); if (u) out.push(u); };
  const fromSrcset = v => String(v || '').split(',').map(p => p.trim().split(/\s+/)[0]).filter(Boolean);
  scope.find('img, source').each((_, el) => {
    for (const attr of ['data-src', 'data-lazy-src', 'data-original', 'src']) push($(el).attr(attr));
    for (const attr of ['data-srcset', 'srcset']) fromSrcset($(el).attr(attr)).forEach(push);
  });
  // Images en CSS : style="background-image:url(...)"
  scope.find('[style*="url("]').each((_, el) => {
    const m = String($(el).attr('style')).match(/url\(['"]?([^'")]+)['"]?\)/i);
    if (m) push(m[1]);
  });
  return out;
}

// Dernier recours : balises og:image / twitter:image de la fiche
function metaImage($, base) {
  return absUrl($('meta[property="og:image"]').attr('content') || $('meta[name="twitter:image"]').attr('content'), base);
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const fmt = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

// Comprend « 07.12.2026 », « 21 décembre 2025 » et « il y a 3 jours »
function parseDateText(text) {
  const t = clean(text).toLowerCase();
  let m = t.match(new RegExp(`(\\d{1,2})(?:er)? (${MONTHS.join('|')}) (20\\d\\d)`));
  if (m) return fmt(new Date(+m[3], MONTHS.indexOf(m[2]), +m[1]));
  m = t.match(/il y a (\d+) (minute|heure|jour|semaine|mois|an)/);
  if (m) {
    const ms = { minute: 6e4, heure: 36e5, jour: 864e5, semaine: 7 * 864e5, mois: 30 * 864e5, an: 365 * 864e5 }[m[2]];
    return fmt(new Date(Date.now() - m[1] * ms));
  }
  m = t.match(/\b(\d{1,2})[./](\d{1,2})[./](20\d\d)\b/);
  if (m) return fmt(new Date(+m[3], +m[2] - 1, +m[1]));
  return '';
}

// Identifiant stable : le même mod n'est jamais ajouté deux fois
function modKey(url) {
  let m = String(url).match(/kingmods\.net\/\w+\/(\w+)\/mods\/(\d+)/);
  if (m) return `km-${m[1]}-${m[2]}`;
  m = String(url).match(/^https?:\/\/fs25\.net\/([^/?#]+)\/?$/);
  if (m) return `fn-${m[1]}`;
  m = String(url).match(/[?&]mod_id=(\d+)/);
  return m ? `mh-${m[1]}` : String(url);
}

// La source se déduit toujours de l'adresse du mod (jamais d'une étiquette enregistrée)
function sourceFromUrl(url) {
  const u = String(url || '');
  if (/^https?:\/\/(www\.)?fs25\.net\//i.test(u)) return 'FS25.net';
  if (/kingmods\.net\//i.test(u)) return 'KingMods';
  if (/farming-simulator\.com\//i.test(u)) return 'ModHub';
  return '';
}

/* ---------- KingMods ---------- */
async function listKingMods(slug, version) {
  const found = new Map();
  for (let page = 1; page <= 3; page++) {
    try {
      const $ = await load(`${KM}/fr/${slug}/nouveaux-mods?page=${page}`);
      const items = [];
      $(`a[href*="/${slug}/mods/"]`).each((_, el) => {
        const a = $(el);
        const url = absUrl(a.attr('href'), KM).split(/[?#]/)[0];
        if (!/\/mods\/\d+\/[^/]+$/.test(url)) return;
        const title = clean(a.attr('title') || a.find('img').first().attr('alt'));
        if (!title) return;
        items.push({
          title, url, version, source: 'KingMods',
          date: parseDateText(a.text()),
          image: imageCandidates($, a, KM).find(isKmImage) || ''
        });
      });
      // Les nouveautés affichent une date ; les encarts « tendance » n'en ont pas
      const dated = items.filter(i => i.date);
      for (const i of dated.length ? dated : items) if (!found.has(i.url)) found.set(i.url, i);
    } catch (err) {
      console.warn(`[KingMods ${version} p.${page}] Erreur : ${err.message}`);
    }
  }
  console.log(`[KingMods ${version}] ${found.size} mods lus`);
  return [...found.values()];
}

async function detailKingMods(url) {
  const $ = await load(url);
  const meta = clean($('meta[name="description"]').attr('content'));
  const og = absUrl($('meta[property="og:image"]').attr('content'), KM);
  const cands = imageCandidates($, $('body'), KM);
  const image = (isKmImage(og) ? og : '') || cands.find(isKmImage)
    || cands.find(u => /kingmods\.net\/uploads\//i.test(u) && !/avatar|logo|categor|flag/i.test(u)) || og || '';
  // La catégorie est écrite entre parenthèses : « … le mod X (Grands tracteurs, …) pour FS25 »
  const category = clean((meta.match(/\(([^()]+(?:\([^()]*\))?)\)\s+(?:pour|for) FS/) || [])[1]).split(',')[0];

  $('script, style, nav, header, footer').remove();
  const text = clean($('body').text());
  const author = clean((text.match(/Publié par (.{2,40}?)\s*(?:Réclamer|\d{1,2} \S+ 20\d\d|il y a|V\d)/) || [])[1]);

  const paragraphs = [];
  $('p').each((_, el) => {
    const t = clean($(el).text());
    if (t.length > 40 && !/cookies|connexion|inscri|signaler|copyright/i.test(t)) paragraphs.push(t);
  });
  return {
    image, category, author,
    date: parseDateText((text.split('Publié par')[1] || '').slice(0, 200)),
    description: (paragraphs.join(' ') || meta).slice(0, 420)
  };
}

/* ---------- ModHub ---------- */
const modHubUrl = (id, title) => `${MH}/mod.php?mod_id=${id}&title=${title}`;

async function listModHub(game, version, pages) {
  const found = new Map();
  for (let page = 0; page < pages; page++) {
    try {
      const $ = await load(`${MH}/mods.php?lang=fr&country=fr&title=${game}&filter=latest&page=${page}`);
      const allImages = imageCandidates($, $('body'), MH);
      $('a[href*="mod_id="]').each((_, el) => {
        const id = (($(el).attr('href') || '').match(/mod_id=(\d+)/) || [])[1];
        if (!id || found.has(id)) return;
        // On remonte depuis le lien jusqu'au bloc qui contient le titre de CE mod
        let box = $(el), title = '';
        for (let i = 0; i < 6 && box.length && !title; i++, box = box.parent()) {
          const ids = new Set();
          box.find('a[href*="mod_id="]').each((_, a) => ids.add((($(a).attr('href') || '').match(/mod_id=(\d+)/) || [])[1]));
          if (ids.size > 1) break;
          title = clean(box.find('h2, h3, h4').first().text());
        }
        if (!title) return;
        found.set(id, {
          title, version, source: 'ModHub',
          url: modHubUrl(id, game),
          date: '',
          image: allImages.find(u => isMhImage(u, id)) || ''
        });
      });
    } catch (err) {
      console.warn(`[ModHub ${version} p.${page}] Erreur : ${err.message}`);
    }
  }
  console.log(`[ModHub ${version}] ${found.size} mods lus`);
  return [...found.values()];
}

const CATEGORIES = {
  'Small Tractors': 'Petits tracteurs', 'Medium Tractors': 'Tracteurs moyens', 'Large Tractors': 'Grands tracteurs',
  'Trucks': 'Camions', 'Cars & Bikes': 'Voitures', 'Trailers': 'Remorques', 'Harvesters': 'Moissonneuses',
  'Plows': 'Charrues', 'Cultivators': 'Cultivateurs', 'Mowers': 'Faucheuses', 'Sheds': 'Hangars',
  'Gameplay': 'Gameplay', 'Package': 'Packs', 'Weights': 'Masses', 'Decoration': 'Décorations',
  'Production Sites': 'Usines', 'European Maps': 'Maps européennes', 'North American Maps': 'Maps nord-américaines'
};

async function detailModHub(url) {
  const id = url.match(/mod_id=(\d+)/)[1];
  const { data: html } = await axios.get(`${url}&lang=en&country=gb`, { headers: HEADERS, timeout: 15000 });
  const $ = cheerio.load(html);   // en anglais : libellés stables
  // Toutes les adresses d'images de CE mod, même cachées dans un script, un lien ou une galerie
  const raw = String(html).replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const rawImgs = [...raw.matchAll(new RegExp(`(?:https?:)?(?://[\\w.-]+)?/modHub/storage/0*${id}/[^"'\\s)<>\\\\?]+\\.(?:jpe?g|png|webp)`, 'gi'))]
    .map(m => absUrl(m[0], MH)).filter(u => u && !/icon_|logo|avatar/i.test(u));
  const images = [...new Set([...imageCandidates($, $('body'), MH).filter(u => isMhImage(u, id)), ...rawImgs])];
  const anyImgs = imageCandidates($, $('body'), MH).filter(isMhAny);
  const og = metaImage($, MH);
  const image = images.find(u => /screenshot/i.test(u)) || images[0]
    || anyImgs.find(u => /screenshot/i.test(u)) || anyImgs[0] || (isMhAny(og) ? og : '');

  $('script, style').remove();
  const text = clean($('body').text());
  const info = text.match(/Category\s*(?!:)([^:]{2,60}?)\s*Author\s*(.{2,80}?)\s*Filename/) || [];
  const rawCat = clean(info[1]).split(' - ').pop();
  const heading = clean($('h2').first().text());
  const start = heading ? text.indexOf(heading) : -1;
  const end = text.search(/Game\s*Farming Simulator \d\d/);
  const description = start >= 0 && end > start ? text.slice(start + heading.length, end).trim().slice(0, 420) : '';

  return {
    image, description,
    category: CATEGORIES[rawCat] || rawCat,
    author: clean(info[2]),
    date: parseDateText((text.match(/Released\s*(\d\d\.\d\d\.\d{4})/) || [])[1])
  };
}

/* ---------- FS25.net ---------- */
// Catégories fs25.net (anglais) -> catégories du site. Les autres gardent leur nom anglais.
const FN_CATEGORIES = {
  'Tractors': 'Tracteurs', 'Trailers': 'Remorques', 'Trucks': 'Camions', 'Cars': 'Voitures',
  'Combines': 'Moissonneuses', 'Maps': 'Maps', 'AutoDrive': 'Maps', 'Implements and Tools': 'Outils',
  'Placeable Objects': 'Bâtiments', 'Scripts and Tools': 'Gameplay', 'Packs': 'Packs'
};
const EN_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const isFnImage = u => /files\.fs25\.net\/mods\//i.test(u);

// « December 12, 2026 » -> « 12/12/2026 »
function parseEnDate(text) {
  const m = clean(text).toLowerCase().match(new RegExp(`(${EN_MONTHS.join('|')}) (\\d{1,2}), (20\\d\\d)`));
  return m ? fmt(new Date(+m[3], EN_MONTHS.indexOf(m[1]), +m[2])) : '';
}

// fs25.net refuse parfois les serveurs de GitHub (erreur 403). On essaie donc plusieurs chemins, dans l'ordre,
// et on retient celui qui marche pour les pages suivantes.
const FN_HEADERS = {
  ...HEADERS, 'Referer': FN + '/', 'Upgrade-Insecure-Requests': '1',
  'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'same-origin'
};
const RAW = { transformResponse: r => r, responseType: 'text' };
const FN_TRANSPORTS = [
  { name: 'direct', get: async u => (await axios.get(u, { headers: FN_HEADERS, timeout: 20000, ...RAW })).data },
  { name: 'allorigins', get: async u => (await axios.get('https://api.allorigins.win/raw?url=' + encodeURIComponent(u), { headers: { 'User-Agent': HEADERS['User-Agent'] }, timeout: 30000, ...RAW })).data },
  { name: 'jina', get: async u => (await axios.get('https://r.jina.ai/' + u, { headers: { 'X-Return-Format': 'html', 'Accept': 'text/html' }, timeout: 45000, ...RAW })).data }
];
let fnFirst = 0;
let fnLastWay = '';

// Essaie chaque chemin ; un chemin est bon seulement si parse() trouve vraiment quelque chose
async function fnFetch(url, parse) {
  const errors = [];
  for (let k = 0; k < FN_TRANSPORTS.length; k++) {
    const idx = (fnFirst + k) % FN_TRANSPORTS.length, t = FN_TRANSPORTS[idx];
    try {
      const out = parse(String(await t.get(url)).replace(/^\uFEFF/, ''));
      if (out && out.length) { fnFirst = idx; fnLastWay = t.name; return out; }
      errors.push(`${t.name}: rien trouvé`);
    } catch (err) {
      errors.push(`${t.name}: ${err.message}`);
    }
  }
  throw new Error(errors.join(' | '));
}

// Lecture via l'API WordPress de fs25.net : 100 mods par requête, avec image, catégorie et date exactes
function parseFnApi(raw) {
  const posts = JSON.parse(raw);
  if (!Array.isArray(posts)) throw new Error('réponse API inattendue');
  const out = [];
  for (const p of posts) {
    const url = absUrl(p.link, FN).split(/[?#]/)[0];
    if (!/^https:\/\/fs25\.net\/[^/]+\/$/.test(url)) continue;
    const title = clean(cheerio.load(`<i>${(p.title && p.title.rendered) || ''}</i>`).text());
    if (!title) continue;
    const emb = p._embedded || {};
    const media = emb['wp:featuredmedia'] && emb['wp:featuredmedia'][0];
    const terms = (emb['wp:term'] && emb['wp:term'][0]) || [];
    const catEn = clean(terms[0] && terms[0].name);
    const src = absUrl(media && media.source_url, FN);
    const image = isFnImage(src) ? src : '';
    let description = clean(cheerio.load(`<i>${(p.excerpt && p.excerpt.rendered) || ''}</i>`).text());
    if (/^download latest farming simulator/i.test(description)) description = '';
    const d = p.date ? new Date(p.date) : null;
    out.push({
      title, url, version: 'FS25', source: 'FS25.net',
      date: d && !isNaN(d) ? fmt(d) : '',
      category: FN_CATEGORIES[catEn] || catEn || 'Autre',
      image, description: description.slice(0, 420),
      complete: !!(image && description)
    });
  }
  return out;
}

// Lecture des pages HTML (solution de secours si l'API est fermée)
function parseFnHtml(raw) {
  const $ = cheerio.load(raw);
  const out = [], seen = new Set();
  $('h2 a[href]').each((_, el) => {
    const a = $(el);
    const url = absUrl(a.attr('href'), FN).split(/[?#]/)[0];
    if (!/^https:\/\/fs25\.net\/[^/]+\/$/.test(url) || seen.has(url)) return;
    const title = clean(a.text());
    if (!title) return;
    seen.add(url);
    const box = a.closest('li, article');
    const scope = box.length ? box : a.parent().parent();
    const catEn = clean(scope.find('a[href*="/category/"]').first().text());
    out.push({
      title, url, version: 'FS25', source: 'FS25.net',
      date: parseEnDate(scope.text()),
      category: FN_CATEGORIES[catEn] || catEn || 'Autre',
      image: imageCandidates($, scope, FN).find(isFnImage) || ''
    });
  });
  return out;
}

async function listFs25Net(fnCount) {
  const found = new Map();
  const add = items => items.forEach(i => { if (!found.has(i.url)) found.set(i.url, i); });
  let way = '';

  // 1) API WordPress : page 1 = les 100 plus récents ; en plus, quelques pages plus anciennes tant que le remplissage n'est pas fini
  const apiPages = [1];
  if (fnCount < FN_BACKFILL_UNTIL) {
    const from = Math.max(2, Math.floor(fnCount / 100));
    for (let p = from; p < from + 3; p++) apiPages.push(p);
  }
  for (const p of apiPages) {
    try {
      add(await fnFetch(`${FN}/wp-json/wp/v2/posts?per_page=100&page=${p}&_embed=1&_fields=link,date,title,excerpt,_links,_embedded`, parseFnApi));
      way = `API via ${fnLastWay}`;
    } catch (err) {
      if (p === 1) console.warn(`[FS25.net] API indisponible : ${err.message}`);
      break;
    }
    await sleep(PAUSE);
  }

  // 2) Secours : pages HTML (on s'arrête après 3 échecs d'affilée au lieu d'insister)
  if (!found.size) {
    const pages = [1, 2, 3];
    if (fnCount < FN_BACKFILL_UNTIL) {
      const from = Math.max(4, Math.floor(fnCount / FN_PER_PAGE) - 2);
      for (let p = from; p < from + FN_BACKFILL_PAGES && p <= FN_LAST_PAGE; p++) pages.push(p);
    }
    let fails = 0;
    for (const page of pages) {
      try {
        add(await fnFetch(page === 1 ? `${FN}/` : `${FN}/page/${page}/`, parseFnHtml));
        way = `pages HTML via ${fnLastWay}`;
        fails = 0;
      } catch (err) {
        console.warn(`[FS25.net p.${page}] Erreur : ${err.message}`);
        if (++fails >= 3) { console.warn('[FS25.net] 3 échecs d\'affilée : lecture arrêtée pour cette exécution'); break; }
      }
      await sleep(PAUSE);
    }
  }

  console.log(`[FS25.net] ${found.size} mods lus${way ? ' (' + way + ')' : ''}`);
  return [...found.values()];
}

async function detailFs25Net(url) {
  const [d] = await fnFetch(url, raw => {
    const $ = cheerio.load(raw);
    if (!$('meta[property="og:title"]').length) throw new Error('page non reconnue');
    const og = absUrl($('meta[property="og:image"]').attr('content'), FN);
    const image = (isFnImage(og) ? og : '') || imageCandidates($, $('body'), FN).find(isFnImage) || '';
    let description = clean($('meta[property="og:description"]').attr('content') || $('meta[name="description"]').attr('content'));
    if (/^download latest farming simulator/i.test(description)) description = '';   // texte générique du site
    return [{ image, description: description.slice(0, 420) }];
  });
  return d;
}

/* ---------- Assemblage ---------- */
function readExistingMods() {
  if (!fs.existsSync('mods.json')) return [];
  // Un fichier abîmé arrête le script au lieu d'être écrasé par une liste vide
  const parsed = JSON.parse(fs.readFileSync('mods.json', 'utf8'));
  if (!Array.isArray(parsed)) throw new Error('mods.json doit contenir une liste');
  return parsed;
}

// Mods enregistrés avec l'ancien script : fausse image, il faut relire leur fiche
const MAX_REPAIRS = 5;     // après 5 essais sans image, on arrête de relire la fiche à chaque exécution
const needsRepair = m => (!m.image || /images\.unsplash\.com|og_base/.test(m.image)) && (m.repairs || 0) < MAX_REPAIRS;
const lacksImage = m => !m.image || /images\.unsplash\.com|og_base/.test(m.image);

function applyDetails(mod, d) {
  for (const k of ['image', 'category', 'author', 'description', 'date']) if (d[k]) mod[k] = d[k];
}

async function run() {
  const existing = readExistingMods();
  // La source se déduit de l'adresse : corrige les mods mal étiquetés (ex. fs25.net marqué KingMods)
  for (const m of existing) { const src = sourceFromUrl(m.sourceUrl); if (src) m.source = src; }
  const fnCount = existing.filter(m => m.source === 'FS25.net').length;

  const parts = {
    'KingMods FS25': await listKingMods('fs25', 'FS25'),
    'KingMods FS22': await listKingMods('fs22', 'FS22'),
    'ModHub FS25': await listModHub('fs2025', 'FS25', 3),
    'ModHub FS22': await listModHub('fs2022', 'FS22', 1),
    'FS25.net': await listFs25Net(fnCount)
  };
  const listed = Object.values(parts).flat();
  // Un site vide = alerte visible dans le journal GitHub (annotation jaune), sans arrêter les autres
  for (const [name, items] of Object.entries(parts)) {
    if (!items.length) console.log(`::warning title=Site vide::${name} : 0 mod lu pendant cette exécution`);
  }
  if (!listed.length) throw new Error('Aucun mod lu sur les sites : mods.json non modifié');

  const known = new Set(existing.map(m => modKey(m.sourceUrl)));
  const added = [];
  const skip = new Set();   // mods dont la fiche est déjà complète : inutile de la relire
  for (const item of listed) {
    const key = modKey(item.url);
    if (known.has(key)) continue;
    known.add(key);
    const isKm = item.source === 'KingMods', isFn = item.source === 'FS25.net';
    added.push({
      id: key,
      title: item.title,
      author: isKm ? 'NetMods' : isFn ? 'FS25.net' : 'GIANTS / ModHub',
      source: item.source,
      version: item.version,
      category: isKm ? 'Nouveauté KingMods' : isFn ? (item.category || 'Autre') : 'ModHub Officiel',
      image: item.image || (isKm ? DEFAULT_IMG_KM : DEFAULT_IMG_MH),
      sourceUrl: item.url,
      description: item.description || `Nouveau mod ${item.title} (${item.version}). Clique sur Télécharger pour accéder à la fiche complète.`,
      date: item.date || fmt(new Date())
    });
    if (item.complete) skip.add(added[added.length - 1]);
  }

  const all = [...added, ...existing].slice(0, MAX_MODS);
  const isNew = new Set(added);
  const todo = all.filter(m => !skip.has(m) && (isNew.has(m) || needsRepair(m))).slice(0, MAX_DETAILS);
  let failed = 0;
  for (const mod of todo) {
    try {
      const detailFn = mod.source === 'KingMods' ? detailKingMods : mod.source === 'FS25.net' ? detailFs25Net : detailModHub;
      const details = await detailFn(mod.sourceUrl);
      // Pour un nouveau mod KingMods, la date de la liste est la plus juste
      if (isNew.has(mod) && mod.source === 'KingMods') details.date = '';
      applyDetails(mod, details);
      if (lacksImage(mod)) mod.repairs = (mod.repairs || 0) + 1; else delete mod.repairs;
    } catch (err) {
      failed++;
      console.warn(`Fiche illisible (${mod.sourceUrl}) : ${err.message}`);
    }
    await sleep(PAUSE);
  }

  fs.writeFileSync('mods.json', JSON.stringify(all, null, 2));
  console.log(`Terminé : ${added.length} nouveaux, ${todo.length} fiches lues (${failed} échecs), `
    + `${all.filter(lacksImage).length} sans image, ${all.length} au total.`);
}

run().catch(err => {
  console.error('Erreur critique du scraper :', err.message);
  process.exit(1);
});
