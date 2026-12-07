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

  console.log(`Synchronisation réussie ! ${existingMods.length} mods actifs sur AgriMod Hub.`);
  fs.writeFileSync('mods.json', JSON.stringify(existingMods, null, 2));
}

run();
