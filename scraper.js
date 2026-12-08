const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
};

const DEFAULT_IMG_KM = 'https://images.unsplash.com/photo-1589923188653-ba6fc5ebb4cf?auto=format&fit=crop&w=800&q=80';
const DEFAULT_IMG_MH = 'https://images.unsplash.com/photo-1592982537447-7440770cbfc9?auto=format&fit=crop&w=800&q=80';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function resolveUrl(href, base) {
  if (!href) return '';
  let trimmed = String(href).trim();
  if (!trimmed || trimmed.startsWith('data:image') || trimmed.startsWith('blob:') || trimmed.startsWith('javascript:')) {
    return '';
  }
  if (trimmed.includes(',')) {
    trimmed = trimmed.split(',')[0].trim().split(/\s+/)[0];
  }
  if (trimmed.startsWith('http://')) {
    trimmed = trimmed.replace(/^http:\/\//i, 'https://');
  }
  if (trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('//')) return 'https:' + trimmed;
  return `${base.replace(/\/+$/, '')}/${trimmed.replace(/^\/+/, '')}`;
}

function isJunkImageUrl(url) {
  if (!url) return true;
  return /placeholder|blank\.gif|spacer|avatar|logo|banner|promo|ingm|default[-_]?img|no[-_]?image|icon/i.test(url);
}

function extractImage($, card, baseUrl, fallbackUrl, linkEl = null) {
  const scopes = [];
  if (linkEl && linkEl.length) scopes.push(linkEl);
  if (card && card.length) scopes.push(card);

  for (const scope of scopes) {
    const imgs = scope.find('img').toArray();
    for (const img of imgs) {
      const imgEl = $(img);
      const candidates = [
        imgEl.attr('data-src'),
        imgEl.attr('data-lazy-src'),
        imgEl.attr('data-original'),
        imgEl.attr('data-bg'),
        imgEl.attr('src'),
        imgEl.attr('srcset')
      ];
      for (const raw of candidates) {
        const resolved = resolveUrl(raw, baseUrl);
        if (resolved && !isJunkImageUrl(resolved)) {
          return resolved;
        }
      }
    }
  }

  const ogImg = $('meta[property="og:image"]').attr('content');
  const resolvedOg = resolveUrl(ogImg, baseUrl);
  if (resolvedOg && !isJunkImageUrl(resolvedOg)) return resolvedOg;

  return fallbackUrl;
}

function extractDateFromText(text) {
  if (!text) return '';
  const frMatch = text.match(/\b(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})\b/);
  if (frMatch) return frMatch[1];
  const isoMatch = text.match(/\b(202\d-\d{2}-\d{2})\b/);
  if (isoMatch) {
    const [y, m, d] = isoMatch[1].split('-');
    return `${d}/${m}/${y}`;
  }
  return '';
}

function readExistingMods() {
  if (!fs.existsSync('mods.json')) return [];
  try {
    const raw = fs.readFileSync('mods.json', 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('Lecture mods.json impossible, démarrage avec liste vide :', err.message);
    return [];
  }
}

function isDuplicate(existingMods, newMods, sourceUrl, title) {
  const normTitle = (title || '').toLowerCase().trim();
  return (
    existingMods.some(m => (m.sourceUrl && m.sourceUrl === sourceUrl) || (normTitle && m.title && m.title.toLowerCase().trim() === normTitle)) ||
    newMods.some(m => (m.sourceUrl && m.sourceUrl === sourceUrl) || (normTitle && m.title && m.title.toLowerCase().trim() === normTitle))
  );
}

async function fetchKingModsDetails(url, fallbackTitle, fallbackImage) {
  let description = `Nouveau mod ${fallbackTitle} disponible sur KingMods. Clique sur Télécharger pour accéder à la fiche complète.`;
  let category = 'Nouveauté KingMods';
  let author = 'Communauté KingMods';
  let image = fallbackImage;
  let date = new Date().toLocaleDateString('fr-FR');

  try {
    const { data } = await axios.get(url, { headers: HEADERS, timeout: 9000 });
    const $ = cheerio.load(data);

    const betterImg = extractImage($, $('article, main, .mod-detail, body').first(), 'https://www.kingmods.net', fallbackImage);
    if (betterImg) image = betterImg;

    const metaDesc = $('meta[name="description"]').attr('content')?.trim();
    const texts = [];
    $('article p, main p, .description p, .prose p').each((_, el) => {
      const t = $(el).text().replace(/\s+/g, ' ').trim();
      if (t.length > 25 && !/cookies|connexion|inscription|télécharger|signaler/i.test(t)) {
        texts.push(t);
      }
    });

    if (texts.length) {
      description = texts.join(' ').slice(0, 420);
    } else if (metaDesc && metaDesc.length > 15) {
      description = metaDesc.slice(0, 420);
    }

    const foundDate = extractDateFromText($('time').first().attr('datetime') || $('time').first().text() || $('article, main').first().text());
    if (foundDate) date = foundDate;

    $('a, span, div, li, p, time').each((_, el) => {
      const txt = $(el).text().replace(/\s+/g, ' ').trim();
      if (
        category === 'Nouveauté KingMods' &&
        txt.length > 2 &&
        txt.length < 36 &&
        /tracteur|carte|map|moissonneuse|outil|script|usine|remorque|camion|bâtiment|ensileuse|chargeur|forestier/i.test(txt)
      ) {
        category = txt;
      }
      if (
        author === 'Communauté KingMods' &&
        /^(auteur|moddeur|créateur|by)\s*:?\s*/i.test(txt)
      ) {
        const cleaned = txt.replace(/^(auteur|moddeur|créateur|by)\s*:?\s*/i, '').trim();
        if (cleaned && cleaned.length > 1 && cleaned.length < 45) author = cleaned;
      }
    });
  } catch (_) {}

  return { description, category, author, image, date };
}

async function scrapeKingMods(versionSlug, versionLabel, existingMods, newMods) {
  const candidates = [];
  const pages = [1, 2, 3, 4];

  for (const pageNum of pages) {
    const listUrl = `https://www.kingmods.net/fr/${versionSlug}/nouveaux-mods?page=${pageNum}&_=${Date.now()}`;
    try {
      const { data } = await axios.get(listUrl, { headers: HEADERS, timeout: 15000 });
      const $ = cheerio.load(data);
      let foundOnPage = 0;

      $(`a[href*="/fr/${versionSlug}/mods/"]`).each((_, el) => {
        const href = $(el).attr('href');
        const fullUrl = resolveUrl(href, 'https://www.kingmods.net');
        if (!fullUrl || !/\/mods\/\d+/.test(fullUrl)) return;
        if (/\/(download|comments|edit|report)\b/i.test(fullUrl)) return;

        const card = $(el).closest('article, .card, .mod, li, div');
        const rawTitle =
          card.find('h2, h3, h4, .title, .font-bold').first().text() ||
          card.find('img').first().attr('alt') ||
          $(el).attr('title') ||
          $(el).text();
        const title = rawTitle.replace(/\s+/g, ' ').trim();
        const image = extractImage($, card, 'https://www.kingmods.net', DEFAULT_IMG_KM, $(el));
        const cardDate = extractDateFromText(card.find('time').first().attr('datetime') || card.find('time').first().text() || card.text());

        if (
          title &&
          title.length > 2 &&
          title.length < 140 &&
          !/télécharger|voir le mod|nouveaux mods|tous les mods/i.test(title) &&
          !candidates.some(c => c.sourceUrl === fullUrl)
        ) {
          candidates.push({
            title,
            image,
            sourceUrl: fullUrl,
            date: cardDate || new Date().toLocaleDateString('fr-FR')
          });
          foundOnPage++;
        }
      });

      console.log(`[KingMods ${versionLabel} p.${pageNum}] ${foundOnPage} mods détectés`);
    } catch (err) {
      console.warn(`[KingMods ${versionLabel} p.${pageNum}] Erreur : ${err.message}`);
    }
  }

  let detailedFetched = 0;
  for (const item of candidates.slice(0, 60)) {
    if (isDuplicate(existingMods, newMods, item.sourceUrl, item.title)) continue;

    let details = {
      description: `Nouveau mod ${item.title} (${versionLabel}) sur KingMods. Clique sur Télécharger pour accéder à la fiche complète.`,
      category: 'Nouveauté KingMods',
      author: 'Communauté KingMods',
      image: item.image,
      date: item.date
    };

    if (detailedFetched < 20) {
      detailedFetched++;
      await sleep(220);
      details = await fetchKingModsDetails(item.sourceUrl, item.title, item.image);
    }

    newMods.push({
      id: `km-${versionSlug}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: item.title,
      author: details.author,
      source: 'KingMods',
      version: versionLabel,
      category: details.category,
      image: details.image || DEFAULT_IMG_KM,
      sourceUrl: item.sourceUrl,
      description: details.description,
      date: details.date || new Date().toLocaleDateString('fr-FR')
    });
  }
}

async function scrapeModHub(existingMods, newMods) {
  const targets = [
    { url: 'https://www.farming-simulator.com/mods.php?lang=fr&country=fr&title=fs2025&filter=latest&page=0', ver: 'FS25' },
    { url: 'https://www.farming-simulator.com/mods.php?lang=fr&country=fr&title=fs2025&filter=latest&page=1', ver: 'FS25' },
    { url: 'https://www.farming-simulator.com/mods.php?lang=fr&country=fr&title=fs2022&filter=latest&page=0', ver: 'FS22' }
  ];

  for (const target of targets) {
    try {
      const { data } = await axios.get(target.url, { headers: HEADERS, timeout: 15000 });
      const $ = cheerio.load(data);
      let found = 0;

      const containers = $('.mod-item, .mods_item, .mod-box, .mod_tile');
      const itemsToScan = containers.length ? containers.toArray() : $('a[href*="mod_id="]').toArray();

      for (const el of itemsToScan) {
        const node = $(el);
        const linkEl = node.is('a') ? node : node.find('a[href*="mod_id="]').first();
        const href = linkEl.attr('href');
        const fullUrl = resolveUrl(href, 'https://www.farming-simulator.com');
        if (!fullUrl) continue;

        const imgEl = node.find('img').first();
        const title = (
          node.find('.mod-item__title, .mods_item_title, .mod-title, h2, h3, h4').first().text() ||
          imgEl.attr('alt') ||
          linkEl.attr('title') ||
          linkEl.text()
        ).replace(/\s+/g, ' ').trim();

        const author = (
          node.find('.mod-item__author, .mods_item_author, .mod-author').first().text().replace(/^par\s*:?\s*/i, '').trim() ||
          'GIANTS / ModHub'
        );

        const image = extractImage($, node, 'https://www.farming-simulator.com', DEFAULT_IMG_MH, linkEl);
        const pubDate = extractDateFromText(node.find('time, .mod-item__date, .date').first().text() || node.text()) || new Date().toLocaleDateString('fr-FR');

        if (!title || title.length < 2 || title.length > 140) continue;
        if (isDuplicate(existingMods, newMods, fullUrl, title)) continue;

        found++;
        newMods.push({
          id: `mh-${target.ver}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title,
          author,
          source: 'ModHub',
          version: target.ver,
          category: 'ModHub Officiel',
          image,
          sourceUrl: fullUrl,
          description: `Mod officiel publié sur le ModHub (${target.ver}) par ${author}. Clique sur Télécharger pour accéder à la fiche complète.`,
          date: pubDate
        });
      }

      console.log(`[ModHub ${target.ver}] ${found} nouveaux mods détectés`);
    } catch (err) {
      console.warn(`[ModHub ${target.ver}] Erreur : ${err.message}`);
    }
  }
}

async function run() {
  const existingMods = readExistingMods();
  const newMods = [];

  await scrapeKingMods('fs25', 'FS25', existingMods, newMods);
  await scrapeKingMods('fs22', 'FS22', existingMods, newMods);
  await scrapeModHub(existingMods, newMods);

  const updatedMods = [...newMods, ...existingMods].slice(0, 400);
  fs.writeFileSync('mods.json', JSON.stringify(updatedMods, null, 2));
  console.log(`Terminé : ${newMods.length} nouveaux mods ajoutés. Total dans mods.json : ${updatedMods.length}`);
}

run().catch(err => {
  console.error('Erreur critique du scraper :', err);
  process.exit(1);
});
