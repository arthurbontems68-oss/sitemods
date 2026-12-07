const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');

const axiosConfig = {
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept-Language': 'fr-FR,fr;q=0.9'
  },
  timeout: 15000
};

async function run() {
  let existingMods = [];
  if (fs.existsSync('mods.json')) {
    existingMods = JSON.parse(fs.readFileSync('mods.json', 'utf8'));
  }

  const newMods = [];

  // 1. Aspiration ModHub Officiel
  try {
    const mhUrl = 'https://www.farming-simulator.com/mods.php?lang=fr&country=fr&title=fs2025&filter=latest&page=0';
    const { data } = await axios.get(mhUrl, axiosConfig);
    const $ = cheerio.load(data);

    $('.mod-item').slice(0, 12).each((i, el) => {
      const title = $(el).find('.mod-item__title').text().trim();
      const author = $(el).find('.mod-item__author').text().replace('Par:', '').trim();
      const img = $(el).find('img').attr('src');
      const link = $(el).find('a').attr('href');

      if (title && !existingMods.some(m => m.title === title)) {
        newMods.push({
          id: 'mh-' + Date.now() + i,
          title,
          author: author || 'Giants / Moddeur',
          source: 'ModHub',
          version: 'FS25',
          category: 'ModHub Officiel',
          image: img && img.startsWith('http') ? img : `https://www.farming-simulator.com/${img}`,
          sourceUrl: link ? `https://www.farming-simulator.com/${link}` : mhUrl,
          description: `Mod officiel publié sur le ModHub par ${author}.`,
          date: new Date().toLocaleDateString('fr-FR')
        });
      }
    });
  } catch (e) {
    console.error('Erreur ModHub:', e.message);
  }

  // 2. Aspiration KingMods
  try {
    const kmUrl = 'https://www.kingmods.net/fr/fs25/nouveaux-mods';
    const { data } = await axios.get(kmUrl, axiosConfig);
    const $ = cheerio.load(data);

    $('article, .mod-card').slice(0, 12).each((i, el) => {
      const title = $(el).find('h2, h3, .title').first().text().trim();
      const img = $(el).find('img').attr('data-src') || $(el).find('img').attr('src');
      const link = $(el).find('a').first().attr('href');
      const category = $(el).find('.category, .badge').first().text().trim() || 'Nouveauté';

      if (title && link && !existingMods.some(m => m.title === title)) {
        newMods.push({
          id: 'km-' + Date.now() + i,
          title,
          author: 'Communauté KingMods',
          source: 'KingMods',
          version: 'FS25',
          category,
          image: img && img.startsWith('http') ? img : `https://www.kingmods.net${img}`,
          sourceUrl: link.startsWith('http') ? link : `https://www.kingmods.net${link}`,
          description: `Nouveau mod ajouté sur KingMods (${category}).`,
          date: new Date().toLocaleDateString('fr-FR')
        });
      }
    });
  } catch (e) {
    console.error('Erreur KingMods:', e.message);
  }

  // Fusionne et sauvegarde les 150 plus récents
  const updatedList = [...newMods, ...existingMods].slice(0, 150);
  fs.writeFileSync('mods.json', JSON.stringify(updatedList, null, 2));
  console.log(`Terminé ! ${newMods.length} nouveaux mods ajoutés.`);
}

run();
