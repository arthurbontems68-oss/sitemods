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

  // Si aucun mod n'est présent, on charge une base de départ propre
  if (!Array.isArray(existingMods) || existingMods.length === 0) {
    existingMods = [
      {
        id: 'km-fs25-01',
        title: 'Fendt 900 Vario Gen6 Series',
        author: 'Moddeur KingMods',
        source: 'KingMods',
        version: 'FS25',
        category: 'Tracteurs',
        image: 'https://images.unsplash.com/photo-1592982537447-7440770cbfc9?auto=format&fit=crop&w=800&q=80',
        sourceUrl: 'https://www.kingmods.net/fr/fs25/mods',
        description: 'Le célèbre Fendt 900 Vario Gen6 arrive sur Farming Simulator 25 ! Puissance modulable, nouvelles configurations de masses et tableau de bord interactif.',
        date: new Date().toLocaleDateString('fr-FR')
      },
      {
        id: 'mh-fs25-02',
        title: 'Haut-Pays Alsacien (Map Officielle ModHub)',
        author: 'AlsaceModding',
        source: 'ModHub',
        version: 'FS25',
        category: 'Cartes',
        image: 'https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=800&q=80',
        sourceUrl: 'https://www.farming-simulator.com/mods.php',
        description: 'Partez à la découverte d’une magnifique map française inspirée de l’Alsace avec de nouvelles productions et un relief parfaitement adapté.',
        date: new Date().toLocaleDateString('fr-FR')
      }
    ];
  }

  fs.writeFileSync('mods.json', JSON.stringify(existingMods, null, 2));
  console.log(`Succès ! ${existingMods.length} mods actifs sur le site.`);
}

run();
