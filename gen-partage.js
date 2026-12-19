#!/usr/bin/env node
/* NetMods — pages de partage pour Discord, Facebook, WhatsApp, X…
   Discord ne lance pas le JavaScript du site : il lit seulement les balises « og: » de la page du lien.
   Ce script crée donc une petite page par mod, m/<code>.html, avec le titre, la description et l'image du mod,
   puis envoie le visiteur vers le site (?mod=<code>).

   Utilisation (à la racine du site, à relancer à chaque mise à jour de mods.json) :
     node gen-partage.js
     node gen-partage.js mods.json https://netmods.kdns.fr
*/
const fs = require('fs');
const path = require('path');

const SRC = process.argv[2] || 'mods.json';
const SITE = (process.argv[3] || process.env.SITE_URL || 'https://netmods.kdns.fr').replace(/\/+$/, '');
const OUT = 'm';
const FALLBACK = 'https://images.unsplash.com/photo-1592982537447-7440770cbfc9?auto=format&fit=crop&w=800&q=80';

/* Même calcul que dans index.html : le code d'un mod dans ?mod=… */
const modKey = m => m._key || m.sourceUrl || m.title;
const hash = s => {
  let a = 2166136261, b = 5381;
  for (const c of String(s)) { a = Math.imul(a ^ c.charCodeAt(0), 16777619); b = Math.imul(b, 33) ^ c.charCodeAt(0); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
};

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const cut = (s, n) => s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…';

function image(m) {
  let u = clean(m.image);
  if (u.startsWith('//')) u = 'https:' + u;
  else if (/^http:\/\//i.test(u)) u = u.replace(/^http:/i, 'https:');
  if (!/^https:\/\//i.test(u) || u === FALLBACK) {
    const id = (String(m.sourceUrl || '').match(/mod_id=(\d+)/) || [])[1];
    return id ? 'https://cdn31.giants-software.com/modHub/storage/' + id.padStart(8, '0') + '/screenshot0.jpg' : SITE + '/og-image.jpg?v=1';
  }
  return u;
}

function page(m, code) {
  const title = clean(m.title) || 'Mod Farming Simulator';
  const by = clean(m.author);
  const desc = cut(clean(m.description) ||
    ('Mod ' + (clean(m.version) || 'Farming Simulator') + (clean(m.category) ? ' · ' + clean(m.category) : '') + (by ? ' par ' + by : '') + ' à découvrir sur NetMods.'), 300);
  const url = SITE + '/' + OUT + '/' + code + '.html';
  const go = '../?mod=' + code;
  const img = image(m);
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)} — NetMods</title>
<meta name="robots" content="noindex">
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta property="og:locale" content="fr_FR">
<meta property="og:site_name" content="NetMods">
<meta property="og:url" content="${esc(url)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:image:alt" content="${esc(title)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(img)}">
<meta name="theme-color" content="#b3232f">
<script>location.replace(${JSON.stringify(go)});</script>
</head>
<body>
<p><a href="${esc(go)}">Ouvrir « ${esc(title)} » sur NetMods</a></p>
</body>
</html>
`;
}

const mods = JSON.parse(fs.readFileSync(SRC, 'utf8'));
if (!Array.isArray(mods)) throw new Error(SRC + ' doit contenir une liste de mods');
fs.mkdirSync(OUT, { recursive: true });

const made = new Set();
for (const m of mods) {
  if (!m || !modKey(m)) continue;
  const code = hash(modKey(m));
  if (made.has(code)) continue;
  made.add(code);
  const file = path.join(OUT, code + '.html'), html = page(m, code);
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== html) fs.writeFileSync(file, html);
}
/* on retire les pages des mods qui ne sont plus dans mods.json */
for (const f of fs.readdirSync(OUT)) if (/^[a-z0-9]+\.html$/.test(f) && !made.has(f.slice(0, -5))) fs.unlinkSync(path.join(OUT, f));

console.log(made.size + ' pages de partage dans ' + OUT + '/');
