// @ts-check
// News et leaks automatiques. Toutes les X minutes, le bot lit des flux RSS
// (sites, chaînes YouTube) et des comptes X, gratuitement, via un miroir
// Nitter (site public qui republie les posts X en flux RSS).
// - les titres qui spoilent partent dans le salon des news spoilers ;
// - une même info reprise par plusieurs sites n'est postée qu'une fois ;
// - pas plus de N posts par heure et par salon.

const crypto = require('node:crypto');
const { XMLParser } = require('fast-xml-parser');
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { repondre } = require('../contexte');

const AGENT = 'Mozilla/5.0 (compatible; MarvelFRDiscordBot/1.0; fil d\'actualite communautaire)';
const parseur = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text', htmlEntities: true });

// ── Petits outils de texte ─────────────────────────────────────────
const texte = (v) => {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return texte(v[0]);
  if (typeof v === 'object') return texte(v['#text'] ?? v['@href'] ?? '');
  return String(v);
};
const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', rsquo: '’', lsquo: '‘', hellip: '…', laquo: '«', raquo: '»', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç' };
const nettoyer = (html) => texte(html)
  .replace(/<[^>]*>/g, ' ')
  .replace(/&#(\d+);/g, (t, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (t, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (t, n) => ENTITES[n.toLowerCase()] ?? t)
  .replace(/\s+/g, ' ').trim();
const couper = (t, n) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
const sansAccents = (t) => t.normalize('NFD').replace(/\p{M}/gu, '');

/** Vrai si le texte contient un des mots (mot entier, sans tenir compte de la casse). */
function contientMot(t, mots) {
  return mots.some((mot) => {
    const echappe = sansAccents(mot).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}])${echappe}(?![\\p{L}\\p{N}])`, 'iu').test(sansAccents(t));
  });
}

/** Mots significatifs d'un titre, pour repérer une même info reprise par plusieurs sites. */
const motsCles = (titre) => new Set(sansAccents(titre.toLowerCase()).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((m) => m.length >= 4));
function ressemblance(a, b) {
  const A = motsCles(a); const B = motsCles(b);
  if (!A.size || !B.size) return 0;
  let communs = 0;
  for (const m of A) if (B.has(m)) communs++;
  return communs / Math.min(A.size, B.size);
}

// ── Lecture des sources ────────────────────────────────────────────
/** @returns {Promise<Array<{ id: string, titre: string, lien: string, date: number, resume: string, image: string | null, auteur?: string }>>} */
async function lireRss(url) {
  const rep = await fetch(url, { headers: { 'User-Agent': AGENT, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' }, signal: AbortSignal.timeout(20000) });
  if (!rep.ok) throw new Error(`HTTP ${rep.status}`);
  return lireFlux(await rep.text());
}

/** RSS ou Atom (texte) → articles. */
function lireFlux(xml) {
  const doc = parseur.parse(xml);
  const enTableau = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

  if (doc.rss) {
    return enTableau(doc.rss.channel && doc.rss.channel.item).map((it) => {
      const media = it['media:content'] || it['media:thumbnail'] || it.enclosure;
      const image = enTableau(media).map((m) => m && m['@url']).find(Boolean) || null;
      const lien = texte(it.link);
      return {
        id: texte(it.guid) || lien,
        titre: nettoyer(it.title),
        lien,
        date: Date.parse(texte(it.pubDate)) || Date.now(),
        resume: nettoyer(it.description || it['content:encoded']),
        image,
      };
    });
  }
  if (doc.feed) {
    return enTableau(doc.feed.entry).map((it) => {
      const liens = enTableau(it.link);
      const lien = (liens.find((l) => l['@rel'] === 'alternate') || liens[0] || {})['@href'] || '';
      const groupe = it['media:group'] || {};
      return {
        id: texte(it.id) || lien,
        titre: nettoyer(it.title),
        lien,
        date: Date.parse(texte(it.published || it.updated)) || Date.now(),
        resume: nettoyer(groupe['media:description'] || it.summary || it.content),
        image: (groupe['media:thumbnail'] || {})['@url'] || null,
      };
    });
  }
  throw new Error('format inconnu (ni RSS ni Atom)');
}

// ── X, gratuitement, via Nitter ────────────────────────────────────
// Nitter republie les posts publics de X en flux RSS. Les miroirs ouvrent et
// ferment souvent : le bot essaie ceux de serveur.yaml, puis ceux que la page
// de suivi status.d420.de donne comme en bonne santé (liste rafraîchie chaque jour).

/** Les miroirs à essayer, le dernier qui a marché en premier. */
async function miroirsNitter(ctx) {
  const choisis = ctx.bot.news.nitter;
  let connus = ctx.db.lireEtat('nitter-miroirs');
  if (!connus || Date.now() - connus.quand > 86400000) {
    try {
      const rep = await fetch('https://status.d420.de/api/v1/instances', { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(15000) });
      const j = rep.ok ? await rep.json() : null;
      const sains = j ? j.hosts.filter((h) => h.healthy && h.rss && !h.is_bad_host).sort((a, b) => (b.points || 0) - (a.points || 0)).map((h) => h.domain) : null;
      if (sains && sains.length) connus = { quand: Date.now(), miroirs: sains };
      else if (connus) connus.quand = Date.now() - 23 * 3600000; // on réessaiera dans une heure
    } catch { /* la page de suivi est indisponible : on garde ce qu'on a */ }
    if (connus) ctx.db.ecrireEtat('nitter-miroirs', connus);
  }
  const prefere = ctx.db.lireEtat('nitter-prefere');
  return [...new Set([prefere, ...choisis, ...(connus ? connus.miroirs : [])].filter(Boolean))];
}

/** Image d'un post (les miroirs servent parfois les images par leur propre adresse). */
function imageX(description) {
  const src = (/<img[^>]+src="([^"]+)"/.exec(texte(description)) || [])[1];
  if (!src) return null;
  if (/pbs\.twimg\.com/.test(src)) return src.replace(/^http:/, 'https:');
  const m = /\/pic\/(?:orig\/)?(.+)$/.exec(src);
  if (!m) return null;
  const chemin = decodeURIComponent(m[1]).replace(/^https?:\/\/pbs\.twimg\.com\//, '');
  return `https://pbs.twimg.com/${chemin}`;
}

/** Les posts d'un compte X (sans les republications ni les réponses). */
async function lireCompteX(ctx, compte, miroirs) {
  let derniereErreur = 'aucun miroir Nitter disponible';
  for (const miroir of miroirs) {
    let rep;
    try {
      rep = await fetch(`https://${miroir}/${encodeURIComponent(compte)}/rss`, { headers: { 'User-Agent': AGENT, Accept: 'application/rss+xml' }, signal: AbortSignal.timeout(20000) });
    } catch (e) {
      derniereErreur = `${miroir} injoignable`;
      continue;
    }
    const corps = await rep.text();
    if (rep.status === 404 && /nitter/i.test(corps)) return { introuvable: true, items: [] };
    if (!rep.ok || !/<rss/.test(corps)) { derniereErreur = `${miroir} a répondu ${rep.status}`; continue; }
    ctx.db.ecrireEtat('nitter-prefere', miroir);
    // Les images sont dans la description brute (lireFlux la nettoie)
    const brut = parseur.parse(corps).rss.channel.item || [];
    const bruts = Array.isArray(brut) ? brut : [brut];
    const items = lireFlux(corps)
      .filter((it) => !/^(RT by @|R to @)/.test(it.titre))
      .map((it) => {
        const id = (/status\/(\d+)/.exec(it.lien) || [])[1] || it.id;
        const source = bruts.find((x) => texte(x.guid) === it.id || texte(x.link) === it.lien);
        return {
          id, date: it.date, auteur: `@${compte}`,
          titre: couper(it.titre, 200), resume: it.resume,
          lien: `https://x.com/${compte}/status/${id}`,
          image: source ? imageX(source.description) : null,
        };
      });
    return { introuvable: false, items };
  }
  throw new Error(derniereErreur);
}

/** Tous les posts récents des comptes d'une source X. */
async function lireX(ctx, source) {
  if (!source.comptes.length) throw new Error('aucun compte dans "comptes"');
  const miroirs = await miroirsNitter(ctx);
  const items = []; const erreurs = []; const introuvables = [];
  for (const compte of source.comptes) {
    try {
      const r = await lireCompteX(ctx, compte, miroirs);
      if (r.introuvable) introuvables.push(compte);
      items.push(...r.items);
    } catch (e) {
      erreurs.push(`@${compte} : ${e.message}`);
    }
    await new Promise((ok) => setTimeout(ok, 1500)); // on reste poli avec le miroir
  }
  if (introuvables.length) {
    const deja = ctx.db.lireEtat('x-introuvables') || [];
    const nouveaux = introuvables.filter((c) => !deja.includes(c));
    if (nouveaux.length) console.error(`  [news] ${source.nom} : compte(s) X introuvable(s) : ${nouveaux.map((c) => '@' + c).join(', ')} (vérifie l'orthographe dans serveur.yaml)`);
    ctx.db.ecrireEtat('x-introuvables', [...new Set([...deja, ...introuvables])]);
  }
  if (erreurs.length === source.comptes.length) throw new Error(`X illisible pour l'instant (${erreurs[0]})`);
  return items;
}

// ── Publication ────────────────────────────────────────────────────
const statuts = new Map(); // nom de source → { quand, ok, nb, erreur }
let minuteur = null; let premierTour = null; let enCours = false;

function message(ctx, source, item, { spoiler }) {
  const role = source.mentionner ? ctx.role(source.mentionner) : null;
  const mention = role && !spoiler ? `<@&${role.id}> ` : '';
  const allowedMentions = { roles: role && !spoiler ? [role.id] : [] };
  if (/youtube\.com|youtu\.be/.test(item.lien) && !spoiler) {
    return { content: `${mention}🎬 **${couper(item.titre, 200)}**\n${item.lien}`, allowedMentions };
  }
  const e = ctx.embed().setColor(spoiler ? 0xE67E22 : source.type === 'x' ? 0x14171A : 0xE62429)
    .setAuthor({ name: couper(item.auteur ? `${item.auteur} sur X` : source.nom, 256) })
    .setTitle(couper(`${spoiler ? '⚠️ ' : ''}${item.titre || 'Sans titre'}`, 256))
    .setTimestamp(new Date(item.date));
  if (item.lien) e.setURL(item.lien);
  if (item.resume && item.resume !== item.titre) e.setDescription(couper(item.resume, source.type === 'x' ? 1000 : 300));
  if (item.image) e.setImage(item.image);
  return { content: mention || undefined, embeds: [e], allowedMentions };
}

/** Lit une source et poste ce qui est nouveau. Renvoie le nombre de posts. */
async function traiterSource(ctx, source) {
  const n = ctx.bot.news;
  const items = source.type === 'x' ? await lireX(ctx, source) : await lireRss(source.url);
  const cleInit = `news-init:${source.nom}`;
  const premiereFois = !ctx.db.lireEtat(cleInit);
  const maintenant = Date.now();
  const recents = ctx.db.tous('SELECT titre FROM news_vues WHERE poste = 1 AND vu_le > ?', maintenant - 48 * 3600000).map((l) => l.titre);

  const nouveaux = [];
  for (const it of items) {
    const cle = crypto.createHash('sha1').update(`${source.nom}|${it.id}`).digest('hex');
    if (ctx.db.un('SELECT 1 FROM news_vues WHERE cle = ?', cle)) continue;
    const tout = `${it.titre} ${it.resume}`;
    let garder = maintenant - it.date < 3 * 86400000;
    // Le titre doit parler de Marvel : un article sur un autre film qui cite Marvel en passant ne compte pas
    if (garder && source.marvelSeulement) garder = contientMot(source.type === 'x' ? tout : it.titre, n.motsMarvel);
    if (garder && source.seulementSi.length) garder = contientMot(tout, source.seulementSi);
    if (garder && recents.some((t) => ressemblance(t, it.titre) >= 0.6)) garder = false; // déjà posté par un autre site
    nouveaux.push({ it, cle, garder });
  }
  // Première lecture d'une source : on ne poste que les 2 plus récents, pour ne pas inonder
  let aPoster = nouveaux.filter((x) => x.garder).sort((a, b) => b.it.date - a.it.date);
  if (premiereFois) aPoster = aPoster.slice(0, 2);

  let postes = 0;
  const choisis = new Set();
  for (const x of aPoster) {
    const spoiler = contientMot(`${x.it.titre} ${x.it.resume}`, n.motsSpoilers);
    // Un spoiler ne part jamais dans un salon ouvert à tous : salon spoilers, sinon rien
    const element = ctx.config.trouver(source.salon);
    const salonPublic = !element || element.voir === 'everyone' || element.voir === 'membres';
    const cleSalon = spoiler && salonPublic ? n.salonSpoilers : source.salon;
    if (!cleSalon) continue;
    const dejaCetteHeure = ctx.db.un('SELECT COUNT(*) AS n FROM news_vues WHERE poste = 1 AND salon = ? AND vu_le > ?', cleSalon, maintenant - 3600000).n;
    if (dejaCetteHeure >= n.maxParHeure) continue;
    if (recents.some((t) => ressemblance(t, x.it.titre) >= 0.6)) continue;
    const salon = ctx.salonTexte(cleSalon);
    if (!salon) continue;
    await salon.send(message(ctx, source, x.it, { spoiler: spoiler && cleSalon === n.salonSpoilers }));
    ctx.db.faire('INSERT OR REPLACE INTO news_vues (cle, titre, salon, poste, vu_le) VALUES (?, ?, ?, 1, ?)', x.cle, x.it.titre, cleSalon, Date.now());
    recents.push(x.it.titre);
    choisis.add(x.cle);
    postes++;
  }
  // Tout le reste est marqué « vu » pour ne pas ressortir plus tard
  for (const x of nouveaux) {
    if (!choisis.has(x.cle)) ctx.db.faire('INSERT OR IGNORE INTO news_vues (cle, titre, salon, poste, vu_le) VALUES (?, ?, NULL, 0, ?)', x.cle, x.it.titre, maintenant);
  }
  ctx.db.ecrireEtat(cleInit, true);
  return postes;
}

let dernierTourX = 0;
let xEnPanne = false;

async function tour(ctx, { forcer = false } = {}) {
  if (enCours) return;
  enCours = true;
  try {
    const n = ctx.bot.news;
    // Les comptes X sont lus moins souvent (les miroirs Nitter sont des services bénévoles)
    const tourX = forcer || Date.now() - dernierTourX >= n.intervalleX * 60000;
    if (tourX) dernierTourX = Date.now();
    const sourcesX = n.sources.filter((s) => s.type === 'x');
    const ordre = [...sourcesX, ...n.sources.filter((s) => s.type !== 'x')];
    let xLues = 0;
    for (const s of ordre) {
      if (s.type === 'x' && !tourX) continue;
      // Les sources de secours ne tournent que si X est illisible
      if (s.secours && !xEnPanne) continue;
      try {
        const nb = await traiterSource(ctx, s);
        if (s.type === 'x') xLues++;
        statuts.set(s.nom, { quand: Date.now(), ok: true, nb: (statuts.get(s.nom)?.nb || 0) + nb });
      } catch (e) {
        const avant = statuts.get(s.nom);
        if (!avant || avant.ok || avant.erreur !== e.message) console.error(`  [news] ${s.nom} : ${e.message}`);
        statuts.set(s.nom, { quand: Date.now(), ok: false, nb: avant?.nb || 0, erreur: e.message });
      }
    }
    if (tourX && sourcesX.length) {
      const avant = xEnPanne;
      xEnPanne = xLues === 0;
      if (xEnPanne !== avant) console.log(xEnPanne ? '  [news] X est illisible : les sources de secours prennent le relais.' : '  [news] X est de nouveau lisible.');
    }
    // Les vieilles entrées ne servent plus
    ctx.db.faire('DELETE FROM news_vues WHERE vu_le < ?', Date.now() - 30 * 86400000);
  } finally {
    enCours = false;
  }
}

module.exports = {
  nom: 'news',
  contientMot, ressemblance, lireRss, lireFlux, imageX, traiterSource,

  commandes: [
    new SlashCommandBuilder().setName('news').setDescription('Fil de news et de leaks (staff)')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addSubcommand((s) => s.setName('sources').setDescription('État de chaque source'))
      .addSubcommand((s) => s.setName('verifier').setDescription('Vérifier toutes les sources maintenant')),
  ],

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    clearInterval(minuteur); clearTimeout(premierTour);
    if (!ctx.bot.news.sources.length) return;
    premierTour = setTimeout(() => tour(ctx), 15000);
    minuteur = setInterval(() => tour(ctx), ctx.bot.news.intervalle * 60000);
    const n = ctx.bot.news;
    const comptes = n.sources.filter((s) => s.type === 'x').reduce((t, s) => t + s.comptes.length, 0);
    console.log(`  News : ${comptes} compte(s) X lus via Nitter toutes les ${n.intervalleX} min, ${n.sources.filter((s) => s.type !== 'x' && !s.secours).length} autre(s) source(s) toutes les ${n.intervalle} min.`);
  },
  arreter() { clearInterval(minuteur); clearTimeout(premierTour); },

  /** @param {import('discord.js').ChatInputCommandInteraction} i @param {import('../contexte').Contexte} ctx */
  async commande(i, ctx) {
    if (i.options.getSubcommand() === 'verifier') {
      await i.deferReply({ flags: 64 });
      await tour(ctx, { forcer: true });
    }
    const lignes = ctx.bot.news.sources.map((s) => {
      const st = statuts.get(s.nom);
      const ou = ctx.salon(s.salon);
      if (s.secours && !xEnPanne) return `⏸️ **${s.nom}** → ${ou ? `<#${ou.id}>` : s.salon} · en réserve (ne sert que si X est illisible)`;
      if (!st) return `⏳ **${s.nom}** → ${ou ? `<#${ou.id}>` : s.salon} · pas encore vérifiée`;
      return `${st.ok ? '✅' : '⚠️'} **${s.nom}** → ${ou ? `<#${ou.id}>` : s.salon} · ${st.nb} posté(s) depuis le démarrage · vérifiée <t:${Math.floor(st.quand / 1000)}:R>${st.ok ? '' : `\n    ${st.erreur}`}`;
    });
    const miroir = ctx.db.lireEtat('nitter-prefere');
    return repondre(i, { embeds: [ctx.embed().setTitle('📰 Sources de news').setDescription(lignes.join('\n') || 'Aucune source.')
      .setFooter({ text: `X lu via Nitter${miroir ? ` (${miroir})` : ''}` })] });
  },
};
