// @ts-check
// Liste des films et séries Marvel proposés pour les watch parties.
// Tirée des catégories de Wikipédia en français (titres français), avec les
// dates de sortie de Wikidata pour trier et écarter ce qui n'est pas sorti.
// Mise à jour une fois par jour, gardée en mémoire dans la base du bot.

const AGENT = 'kit-serveur-discord/1.0 (Discord community bot)'; // ASCII seulement, sinon Wikimedia refuse
const UN_JOUR = 86400000;

/** @param {string} url @param {string} [corps]  envoyé en POST s'il est fourni */
async function lireJson(url, corps) {
  const rep = await fetch(url, {
    method: corps ? 'POST' : 'GET',
    headers: { 'User-Agent': AGENT, Accept: 'application/json', ...(corps ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: corps,
    signal: AbortSignal.timeout(30000),
  });
  if (!rep.ok) throw new Error(`${new URL(url).host} a répondu ${rep.status}`);
  return rep.json();
}

/** « Iron Man (film, 2008) » → « Iron Man » */
const nettoyerTitre = (t) => t.replace(/\s*\((film|série|mini-série|téléfilm|série télévisée)[^)]*\)\s*$/i, '').trim();
const aIgnorer = (t) => /^(Liste |Phase \d|Épisodes de |Saison \d|Catégorie:)/i.test(t);

/** Pages d'une catégorie avec leur identifiant Wikidata. */
async function pagesDeCategorie(categorie) {
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', generator: 'categorymembers',
    gcmtitle: `Catégorie:${categorie}`, gcmnamespace: '0', gcmlimit: '500', prop: 'pageprops', ppprop: 'wikibase_item',
  });
  const r = await lireJson(`https://fr.wikipedia.org/w/api.php?${params}`);
  return (r.query?.pages || []).map((p) => ({ titre: p.title, qid: p.pageprops?.wikibase_item || null }));
}

/** Date de sortie (ou de début de diffusion) la plus ancienne, par identifiant Wikidata. */
async function datesDeSortie(qids) {
  const dates = new Map();
  for (let k = 0; k < qids.length; k += 150) {
    const paquet = qids.slice(k, k + 150);
    const requete = `SELECT ?item (MIN(?d) AS ?date) WHERE { VALUES ?item { ${paquet.map((q) => `wd:${q}`).join(' ')} }
      { ?item wdt:P577 ?d } UNION { ?item wdt:P580 ?d } } GROUP BY ?item`;
    // En POST : Wikidata refuse les requêtes GET venant de Node
    const r = await lireJson('https://query.wikidata.org/sparql?format=json', `query=${encodeURIComponent(requete)}`);
    for (const b of r.results?.bindings || []) {
      const t = Date.parse(b.date?.value);
      if (Number.isFinite(t)) dates.set(b.item.value.split('/').pop(), t);
    }
  }
  return dates;
}

/** Construit la liste depuis Wikipédia. */
async function construireCatalogue(reglages) {
  const exclure = new Set(reglages.exclure.map((t) => t.toLowerCase()));
  const vus = new Set();
  const titres = [];
  for (const categorie of reglages.categories) {
    const type = /s[ée]rie/i.test(categorie) ? 'serie' : 'film';
    for (const p of await pagesDeCategorie(categorie)) {
      if (aIgnorer(p.titre)) continue;
      const titre = nettoyerTitre(p.titre);
      if (!titre || exclure.has(titre.toLowerCase()) || vus.has(titre.toLowerCase())) continue;
      vus.add(titre.toLowerCase());
      titres.push({ titre, type, qid: p.qid, date: null });
    }
  }
  const dates = await datesDeSortie(titres.map((t) => t.qid).filter(Boolean)).catch(() => new Map());
  for (const t of titres) t.date = (t.qid && dates.get(t.qid)) || null;
  for (const titre of reglages.ajouter) {
    if (!vus.has(titre.toLowerCase())) titres.push({ titre, type: 'film', qid: null, date: null });
  }
  // Seulement ce qui est sorti (ou sans date connue), du plus ancien au plus récent
  return titres
    .filter((t) => !t.date || t.date <= Date.now())
    .sort((a, b) => (a.date || Infinity) - (b.date || Infinity) || a.titre.localeCompare(b.titre, 'fr'))
    .map(({ titre, type, date }) => ({ titre, type, date }));
}

/**
 * Le catalogue à jour (au plus un jour d'ancienneté). En cas de panne réseau,
 * on garde la dernière liste connue.
 * @param {import('./contexte').Contexte} ctx
 * @returns {Promise<{ titre: string, type: 'film' | 'serie', date: number | null }[]>}
 */
async function catalogue(ctx, { forcer = false } = {}) {
  const cache = ctx.db.lireEtat('catalogue');
  if (!forcer && cache && Date.now() - cache.quand < UN_JOUR && cache.titres.length) return cache.titres;
  try {
    const titres = /** @type {any[]} */ (await construireCatalogue(ctx.bot.watchParties.catalogue));
    if (titres.length) ctx.db.ecrireEtat('catalogue', { quand: Date.now(), titres });
    return titres.length ? titres : (cache ? cache.titres : []);
  } catch (e) {
    console.error('[watchparty] catalogue :', e.message);
    return cache ? cache.titres : [];
  }
}

module.exports = { catalogue, construireCatalogue, nettoyerTitre };
