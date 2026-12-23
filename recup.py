#!/usr/bin/env python3
"""Écrit mods-sources.json : mods FS19 (KingMods + ModHub) et téléchargements KingMods.
Ne modifie jamais mods.json. Installation : pip install requests beautifulsoup4"""
import datetime as dt, json, os, re, time
from urllib.robotparser import RobotFileParser
from urllib.parse import urljoin, urlsplit
import requests
from bs4 import BeautifulSoup

OUT, PAGES, MAX_FICHES = "mods-sources.json", 5, 250
KM, MH = "https://www.kingmods.net", "https://www.farming-simulator.com"
S = requests.Session()
S.headers.update({"User-Agent": "NetModsBot/1.0", "Accept-Language": "fr"})
ROBOTS = {}

def page(url):
    root = "{0.scheme}://{0.netloc}".format(urlsplit(url))
    if root not in ROBOTS:
        rp = RobotFileParser()
        r = S.get(root + "/robots.txt", timeout=30)
        rp.parse(r.text.splitlines() if r.ok else [])
        ROBOTS[root] = rp
    if not ROBOTS[root].can_fetch("NetModsBot", url):
        print("Interdit par robots.txt :", url); return None
    time.sleep(1.5)
    try:
        r = S.get(url, timeout=30); r.raise_for_status()
    except requests.RequestException as e:
        print("Échec :", url, e); return None
    return BeautifulSoup(r.text, "html.parser")

def nombre(t):
    t = t.strip()
    return int(re.sub(r"\D", "", t)) if re.fullmatch(r"\d{1,3}([\s.,]?\d{3})*", t) else None

MOIS = "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split()

def date_fr(t):
    """« il y a 3 jours » ou « 7 décembre 2026 » -> jj/mm/aaaa (vide si inconnu)."""
    jour = dt.date.today()
    r = re.fullmatch(r"il y a (\d+) (\w+)", t)
    if r:
        unite = next((j for debut, j in (("jour", 1), ("semaine", 7), ("mois", 30), ("an", 365)) if r[2].startswith(debut)), 0)
        return (jour - dt.timedelta(days=int(r[1]) * unite)).strftime("%d/%m/%Y")
    r = re.fullmatch(r"(\d{1,2})(?:er)? (\w+) (\d{4})", t)
    return f"{int(r[1]):02}/{MOIS.index(r[2]) + 1:02}/{r[3]}" if r and r[2] in MOIS else ""

def km_liste(url):
    """(id, titre, lien, image, téléchargements) pour chaque mod d'une page de liste."""
    soup = page(url)
    for a in soup.select("a[href*='/mods/']") if soup else []:
        m = re.search(r"/mods/(\d+)/", a["href"])
        if not m: continue
        txt = list(a.stripped_strings)
        n = next((v for v in map(nombre, reversed(txt)) if v is not None), None)
        img = a.find("img")
        titre = a.get("title") or (img and img.get("alt")) or (txt[0] if txt else "")
        src = img and (img.get("data-src") or img.get("src"))
        date = next((d for d in map(date_fr, reversed(txt)) if d), "")
        yield m[1], titre, urljoin(KM, a["href"]), urljoin(KM, src) if src else "", n, date

def km_fiche(url):
    soup = page(url)
    if not soup: return {}
    og = lambda p: (soup.find("meta", property=p) or {}).get("content", "")
    txt, info = list(soup.stripped_strings), {"image": og("og:image")}
    for i, t in enumerate(txt[:-1]):
        if re.fullmatch(r"V\d+(\.\d+){1,3}", t) and nombre(txt[i + 1]) is not None:
            info["downloads"] = nombre(txt[i + 1]); break
    cat = re.search(r"\(([^()]+)\) (?:pour|for) FS", og("og:description"))
    if cat: info["category"] = cat[1]
    return info

def mh_fs19():
    for p in range(PAGES):
        soup = page(f"{MH}/mods.php?lang=fr&country=be&title=fs2019&filter=latest&page={p}")
        for bloc in soup.select(".mod-item") if soup else []:
            a, t, img = bloc.select_one("a[href*='mod_id=']"), bloc.find("h4"), bloc.find("img")
            if not (a and t): continue
            mid = re.search(r"mod_id=(\d+)", a["href"])[1]
            auteur = re.search(r"(?:By|De|Par)\s*:\s*(.+)", bloc.get_text("\n"))
            yield mid, {"title": t.get_text(strip=True), "author": auteur[1].strip() if auteur else "",
                        "source": "ModHub", "version": "FS19", "category": "ModHub Officiel",
                        "sourceUrl": f"{MH}/mod.php?lang=fr&country=be&mod_id={mid}&title=fs2019",
                        "image": urljoin(MH, img["src"]) if img else ""}

def main():
    old = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {}
    mods = {m["sourceUrl"]: m for m in old.get("mods", [])}
    dl = old.get("downloads", {})
    base = json.load(open("mods.json", encoding="utf-8")) if os.path.exists("mods.json") else []

    nouveaux = {}
    for v in ("fs19", "fs22", "fs25"):
        for chemin in ("nouveaux-mods", "mods-tendance"):
            listes = [f"{KM}/fr/{v}/{chemin}?page={p}" for p in range(1, PAGES + 1)]
            for url in listes:
                for mid, titre, lien, img, n, date in km_liste(url):
                    if n is not None: dl["km:" + mid] = n
                    if v == "fs19" and f"/{v}/" in lien:
                        nouveaux[mid] = (titre, lien, img, date or nouveaux.get(mid, ("", "", "", ""))[3])

    fiches = 0
    for mid, (titre, lien, img, date) in nouveaux.items():
        if lien in mods or fiches >= MAX_FICHES: continue
        info = km_fiche(lien); fiches += 1
        if "downloads" in info: dl["km:" + mid] = info.pop("downloads")
        mods[lien] = {"title": titre, "author": "", "source": "KingMods", "version": "FS19",
                      "category": "Autre", "sourceUrl": lien, "date": date, "image": img,
                      **{k: v for k, v in info.items() if v}}

    for mid, mod in mh_fs19():
        mods.setdefault(mod["sourceUrl"], {**mod, "date": ""})

    # mods KingMods de mods.json jamais vus dans les listes : lecture de leur fiche
    for m in base:
        r = re.search(r"kingmods\.net/.*/mods/(\d+)", m.get("sourceUrl", ""))
        if r and "km:" + r[1] not in dl and fiches < MAX_FICHES:
            info = km_fiche(m["sourceUrl"]); fiches += 1
            if "downloads" in info: dl["km:" + r[1]] = info["downloads"]

    nk = sum(m["source"] == "KingMods" for m in mods.values())
    print(f"FS19 : {nk} KingMods, {len(mods) - nk} ModHub ; {len(dl)} compteurs")
    if not mods and not dl:
        raise SystemExit("Rien récupéré : site bloqué ou structure différente. Fichier non modifié.")
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"mods": list(mods.values()), "downloads": dl}, f, ensure_ascii=False, indent=1)

if __name__ == "__main__":
    main()
