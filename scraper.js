const Parser = require('rss-parser');
const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');

const parser = new Parser({
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept': 'application/rss+xml, application/xml, text/xml, */*'
  }
});

async function run() {
  let existingMods = [];
  if (fs.existsSync('mods.json')) {
    try {
      existingMods = JSON.parse(fs.readFileSync('mods.json', 'utf8'));
    } catch {
      existingMods = [];
    }
  }

  const newMods = [];

  // 1. FLUX RSS OFFICIEL DU MODHUB (FS25)
  try {
    console.log('Lecture du flux RSS ModHub...');
    const feed = await parser.parseURL('https://www.farming-simulator.com/mods.php?lang=fr&country=fr&title=fs2025&filter=latest&rss=true');
    
    for (const item of feed.items.slice(0, 15)) {
      if (!item.title || existingMods.some(m => m.sourceUrl === item.link || m.title === item.title)) continue;

      // Extraction de l'image depuis la description RSS
      let image = 'https://images.unsplash.com/photo-1592982537447-7440770cbfc9?auto=format&fit=crop&w=800&q=80';
      if (item.content) {
        const $ = cheerio.load(item.content);
        const imgSrc = $('img').attr('src');
        if (imgSrc) image = imgSrc.startsWith('http') ? imgSrc : `https://www.farming-simulator.com/${imgSrc}`;
      }

      const cleanDesc = (item.contentSnippet || item.content || 'Mod officiel publié sur le ModHub.')
        .replace(/<[^>]*>?/gm, '')
        .trim();

      newMods.push({
        id: 'mh-' + Date.now() + Math.random().toString(36).slice(2, 6),
        title: item.title.trim(),
        author: item.creator || item.author || 'Giants / Moddeur',
        source: 'ModHub',
        version: 'FS25',
        category: (item.categories && item.categories[0]) ? item.categories[0] : 'ModHub Officiel',
        image: image,
        sourceUrl: item.link,
        description: cleanDesc.substring(0, 320),
        date: item.pubDate ? new Date(item.pubDate).toLocaleDateString('fr-FR') : new Date().toLocaleDateString('fr-FR')
      });
    }
  } catch (err) {
    console.error('Info ModHub RSS:', err.message);
  }

  // 2. FLUX / NOUVEAUTÉS KINGMODS
  try {
    console.log('Lecture des nouveautés KingMods...');
    const { data } = await axios.get('https://www.kingmods.net/fr/fs25/nouveaux-mods', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'fr-FR,fr;q=0.9'
      },
      timeout: 15000
    });

    const $ = cheerio.load(data);
    $('a[href*="/fr/fs25/mods/"]').slice(0, 15).each((i, el) => {
      const link = $(el).attr('href');
      const fullUrl = link.startsWith('http') ? link : `https://www.kingmods.net${link}`;
      const card = $(el).closest('article, div');
      const title = card.find('h2, h3, .font-bold').first().text().trim();
      const img = card.find('img').attr('data-src') || card.find('img').attr('src');

      if (title && title.length > 2 && !existingMods.some(m => m.sourceUrl === fullUrl || m.title === title) && !newMods.some(m => m.sourceUrl === fullUrl)) {
        newMods.push({
          id: 'km-' + Date.now() + i,
          title: title,
          author: 'Communauté KingMods',
          source: 'KingMods',
          version: 'FS25',
          category: 'Nouveauté KingMods',
          image: img ? (img.startsWith('http') ? img : `https://www.kingmods.net${img}`) : 'https://images.unsplash.com/photo-1589923188653-ba6fc5ebb4cf?auto=format&fit=crop&w=800&q=80',
          sourceUrl: fullUrl,
          description: `Nouveau mod publié sur KingMods (${title}). Cliquez sur Télécharger pour accéder à la fiche complète et aux fichiers.`,
          date: new Date().toLocaleDateString('fr-FR')
        });
      }
    });
  } catch (err) {
    console.error('Info KingMods:', err.message);
  }

  // Fusionne les nouveautés tout en haut et sauvegarde
  const updatedMods = [...newMods, ...existingMods].slice(0, 200);
  fs.writeFileSync('mods.json', JSON.stringify(updatedMods, null, 2));
  console.log(`Synchronisation terminée : ${newMods.length} nouveaux mods ajoutés. Total : ${updatedMods.length}`);
}

run();
