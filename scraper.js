const puppeteer = require('puppeteer');
const fs = require('fs');

async function run() {
  let existingMods = [];
  if (fs.existsSync('mods.json')) {
    try {
      existingMods = JSON.parse(fs.readFileSync('mods.json', 'utf8'));
    } catch {
      existingMods = [];
    }
  }

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  // Désactive le cache du navigateur virtuel
  await page.setCacheEnabled(false);
  await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36');

  const newMods = [];
  const cacheBuster = Date.now();

  // ==========================================
  // 1. MODHUB OFFICIEL (Anti-cache + Top 20)
  // ==========================================
  try {
    const mhUrl = `https://www.farming-simulator.com/mods.php?lang=fr&country=fr&title=fs2025&filter=latest&page=0&_=${cacheBuster}`;
    await page.goto(mhUrl, { waitUntil: 'networkidle2', timeout: 30000 });

    const mhItems = await page.evaluate(() => {
      const results = [];
      document.querySelectorAll('.mod-item').forEach((el, index) => {
        if (index >= 20) return; // Analyse les 20 premiers pour ne rien rater
        const titleEl = el.querySelector('.mod-item__title');
        const authorEl = el.querySelector('.mod-item__author');
        const imgEl = el.querySelector('img');
        const linkEl = el.querySelector('a');

        if (titleEl && linkEl) {
          results.push({
            title: titleEl.innerText.trim(),
            author: authorEl ? authorEl.innerText.replace('Par:', '').trim() : 'Moddeur ModHub',
            image: imgEl ? imgEl.src : '',
            sourceUrl: linkEl.href
          });
        }
      });
      return results;
    });

    for (const item of mhItems) {
      // Vérifie par URL ou par titre pour éviter les doublons
      if (existingMods.some(m => m.sourceUrl === item.sourceUrl || m.title === item.title)) continue;

      let description = `Mod officiel publié sur le ModHub par ${item.author}.`;
      let category = 'ModHub Officiel';

      try {
        await page.goto(item.sourceUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
        const details = await page.evaluate(() => {
          const desc = document.querySelector('.mod-detail__description');
          const cat = document.querySelector('.mod-detail__category');
          return {
            description: desc ? desc.innerText.trim() : '',
            category: cat ? cat.innerText.trim() : ''
          };
        });
        if (details.description) description = details.description;
        if (details.category) category = details.category;
      } catch (e) {}

      newMods.push({
        id: 'mh-' + Date.now() + Math.random().toString(36).substr(2, 5),
        title: item.title,
        author: item.author,
        source: 'ModHub',
        version: 'FS25',
        category: category,
        image: item.image,
        sourceUrl: item.sourceUrl,
        description: description,
        date: new Date().toLocaleDateString('fr-FR'),
        addedAt: Date.now()
      });
    }
  } catch (err) {
    console.error('Erreur ModHub:', err.message);
  }

  // ==========================================
  // 2. KINGMODS (Anti-cache + Top 20)
  // ==========================================
  try {
    const kmUrl = `https://www.kingmods.net/fr/fs25/nouveaux-mods?_=${cacheBuster}`;
    await page.goto(kmUrl, { waitUntil: 'networkidle2', timeout: 30000 });

    const kmItems = await page.evaluate(() => {
      const results = [];
      document.querySelectorAll('a[href*="/fr/fs25/mods/"]').forEach((linkEl) => {
        if (results.length >= 20) return;
        const card = linkEl.closest('article, div');
        const titleEl = card ? card.querySelector('h2, h3, .font-bold') : null;
        const imgEl = card ? card.querySelector('img') : null;

        if (titleEl && titleEl.innerText.trim().length > 2) {
          const title = titleEl.innerText.trim();
          if (!results.some(r => r.sourceUrl === linkEl.href)) {
            results.push({
              title: title,
              image: imgEl ? (imgEl.dataset.src || imgEl.src) : '',
              sourceUrl: linkEl.href
            });
          }
        }
      });
      return results;
    });

    for (const item of kmItems) {
      if (existingMods.some(m => m.sourceUrl === item.sourceUrl || m.title === item.title)) continue;

      let description = 'Nouveau mod disponible sur KingMods.';
      let category = 'Nouveauté KingMods';
      let author = 'Communauté KingMods';

      try {
        await page.goto(item.sourceUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
        const details = await page.evaluate(() => {
          const descMeta = document.querySelector('meta[name="description"]');
          const fullDesc = document.querySelector('.prose, .description, article p');
          return {
            description: (fullDesc && fullDesc.innerText.trim().length > 30) ? fullDesc.innerText.trim() : (descMeta ? descMeta.content : '')
          };
        });
        if (details.description) description = details.description;
      } catch (e) {}

      newMods.push({
        id: 'km-' + Date.now() + Math.random().toString(36).substr(2, 5),
        title: item.title,
        author: author,
        source: 'KingMods',
        version: 'FS25',
        category: category,
        image: item.image,
        sourceUrl: item.sourceUrl,
        description: description,
        date: new Date().toLocaleDateString('fr-FR'),
        addedAt: Date.now()
      });
    }
  } catch (err) {
    console.error('Erreur KingMods:', err.message);
  }

  await browser.close();

  // Place les tout nouveaux mods tout en haut du fichier
  const updatedMods = [...newMods, ...existingMods].slice(0, 200);
  fs.writeFileSync('mods.json', JSON.stringify(updatedMods, null, 2));
  console.log(`Terminé ! ${newMods.length} nouveaux mods importés.`);
}

run();
