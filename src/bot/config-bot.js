// @ts-check
// Lecture et vérification de la section « bot: » de serveur.yaml.
// Les rôles et salons cités doivent exister dans le reste du fichier.

const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const { liste, separerEmoji, chargerConfig } = require('../config');

const RACINE = path.join(__dirname, '..', '..');

/**
 * @param {any} config  config du serveur (chargerConfig)
 * @param {string} [fichier]
 */
function chargerConfigBot(config, fichier = path.join(RACINE, 'serveur.yaml')) {
  const erreurs = [];
  const brut = YAML.parse(fs.readFileSync(fichier, 'utf8')) || {};
  const b = brut.bot || {};

  const nomsRoles = new Set([...config.roles.map((r) => r.nom), ...config.rolesExternes]);
  const role = (nom, ou) => {
    if (!nom) return null;
    const n = String(nom);
    if (!nomsRoles.has(n)) erreurs.push(`bot → ${ou} : le rôle « ${n} » n'existe pas dans "roles".`);
    return n;
  };
  const roles = (v, ou) => liste(v).map((n) => role(n, ou)).filter(Boolean);
  const salon = (ref, ou, { obligatoire = true } = {}) => {
    if (!ref) {
      if (obligatoire) erreurs.push(`bot → ${ou} : salon manquant.`);
      return null;
    }
    const x = config.trouver(String(ref));
    if (!x) erreurs.push(`bot → ${ou} : aucun salon avec la clé ou le nom « ${ref} ».`);
    return x ? String(ref) : null;
  };
  const nombre = (v, defaut, min, max, ou) => {
    if (v === undefined || v === null) return defaut;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) {
      erreurs.push(`bot → ${ou} : nombre entre ${min} et ${max} attendu (« ${v} »).`);
      return defaut;
    }
    return n;
  };

  // ── Identité ─────────────────────────────────────────────────────
  const nom = b.nom ? String(b.nom) : null;
  if (nom && (nom.length < 2 || nom.length > 32)) erreurs.push('bot → nom : entre 2 et 32 caractères.');
  if (nom && /discord|clyde|[@#:]|```/i.test(nom)) erreurs.push('bot → nom : Discord refuse « discord », « clyde », @, #, : et ```.');
  const avatar = b.avatar ? path.join(RACINE, String(b.avatar)) : null;
  if (avatar && !fs.existsSync(avatar)) erreurs.push(`bot → avatar : fichier introuvable (${b.avatar}).`);

  // ── Bienvenue ────────────────────────────────────────────────────
  const bv = b.bienvenue || null;
  const bienvenue = bv ? {
    salon: salon(bv.salon, 'bienvenue.salon'),
    ping: bv.ping ? String(bv.ping) : 'Bienvenue {membre} !',
    titre: bv.titre ? String(bv.titre) : 'Un nouveau membre !',
    message: bv.message ? String(bv.message).trim() : 'Bienvenue {membre} sur **{serveur}** !',
    gifs: liste(bv.gifs).map(String).filter((u) => {
      const okUrl = /^https:\/\/\S+$/.test(u);
      if (!okUrl) erreurs.push(`bot → bienvenue.gifs : « ${u} » n'est pas une adresse https.`);
      return okUrl;
    }),
  } : null;

  // ── Rôles à choisir ──────────────────────────────────────────────
  const r = b.roles_a_choisir || {};
  const rolesAChoisir = {
    salon: salon(r.salon, 'roles_a_choisir.salon'),
    equipes: roles(r.equipes, 'roles_a_choisir.equipes'),
    spoilers: roles(r.spoilers, 'roles_a_choisir.spoilers'),
    leaks: role(r.leaks, 'roles_a_choisir.leaks'),
    notifications: roles(r.notifications, 'roles_a_choisir.notifications'),
  };
  for (const [cle, max] of [['equipes', 25], ['spoilers', 5], ['notifications', 5]]) {
    if (rolesAChoisir[cle].length > max) erreurs.push(`bot → roles_a_choisir.${cle} : ${max} rôles maximum.`);
  }
  if (rolesAChoisir.spoilers.length + (rolesAChoisir.leaks ? 1 : 0) > 5) erreurs.push('bot → roles_a_choisir : 5 boutons maximum pour spoilers + leaks.');
  if (rolesAChoisir.equipes.length > 5) erreurs.push('bot → roles_a_choisir.equipes : 5 équipes maximum (une rangée de boutons).');

  // ── Niveaux ──────────────────────────────────────────────────────
  const n = b.niveaux || {};
  const xpMsg = liste(n.xp_par_message).map(Number);
  const recompenses = Object.entries(n.recompenses || {}).map(([niv, nomRole]) => ({
    niveau: Number(niv),
    role: role(nomRole, `niveaux.recompenses.${niv}`),
  }));
  for (const x of recompenses) if (!Number.isInteger(x.niveau) || x.niveau < 1) erreurs.push(`bot → niveaux.recompenses : « ${x.niveau} » n'est pas un niveau valide.`);
  recompenses.sort((a, c) => a.niveau - c.niveau);
  const niveaux = {
    salonAnnonces: salon(n.salon_annonces, 'niveaux.salon_annonces', { obligatoire: false }),
    xpMin: Number.isFinite(xpMsg[0]) ? xpMsg[0] : 15,
    xpMax: Number.isFinite(xpMsg[1]) ? xpMsg[1] : (Number.isFinite(xpMsg[0]) ? xpMsg[0] : 25),
    delai: nombre(n.delai_entre_messages, 60, 0, 3600, 'niveaux.delai_entre_messages'),
    xpVocal: nombre(n.xp_par_minute_vocal, 10, 0, 1000, 'niveaux.xp_par_minute_vocal'),
    salonsSansXp: liste(n.salons_sans_xp).map((x) => salon(x, 'niveaux.salons_sans_xp')).filter(Boolean),
    recompenses,
  };
  if (niveaux.xpMin > niveaux.xpMax || niveaux.xpMin < 0) erreurs.push('bot → niveaux.xp_par_message : [min, max] avec min ≤ max.');

  // ── Watch parties ────────────────────────────────────────────────
  const w = b.watch_parties || {};
  const categorieWp = w.categorie ? config.categories.find((c) => c.nom === String(w.categorie) || c.cle === String(w.categorie)) : null;
  if (w.categorie && !categorieWp) erreurs.push(`bot → watch_parties.categorie : catégorie « ${w.categorie} » introuvable.`);
  if (categorieWp && !categorieWp.garderAjoutes) erreurs.push(`bot → watch_parties.categorie : ajoute "garder_salons_ajoutes: true" à la catégorie « ${categorieWp.nom} », sinon npm run construire supprimerait les vocaux des watch parties.`);
  const watchParties = {
    niveauMinimum: nombre(w.niveau_minimum, 5, 0, 500, 'watch_parties.niveau_minimum'),
    categorie: categorieWp ? categorieWp.nom : null,
    salonAnnonces: salon(w.salon_annonces, 'watch_parties.salon_annonces'),
    roleAMentionner: role(w.role_a_mentionner, 'watch_parties.role_a_mentionner'),
    maxParMembre: nombre(w.max_par_membre, 1, 1, 20, 'watch_parties.max_par_membre'),
    dureeHeures: nombre(w.duree_heures, 4, 1, 24, 'watch_parties.duree_heures'),
    joursMax: nombre(w.jours_max, 30, 1, 365, 'watch_parties.jours_max'),
    salonPanneau: salon(w.salon_panneau, 'watch_parties.salon_panneau'),
    salonValidation: salon(w.salon_validation, 'watch_parties.salon_validation'),
    // Vocal permanent utilisé pour toutes les watch parties (sinon : un vocal créé pour chacune)
    vocal: salon(w.vocal, 'watch_parties.vocal', { obligatoire: false }),
    renommerAvant: nombre(w.renommer_avant_minutes, 10, 0, 120, 'watch_parties.renommer_avant_minutes'),
    catalogue: {
      categories: liste((w.catalogue || {}).categories_wikipedia).map(String),
      exclure: liste((w.catalogue || {}).exclure).map(String),
      ajouter: liste((w.catalogue || {}).ajouter).map(String),
    },
  };
  if (!watchParties.catalogue.categories.length && !watchParties.catalogue.ajouter.length) erreurs.push('bot → watch_parties.catalogue : au moins une catégorie Wikipédia ou un titre dans "ajouter".');
  if (!watchParties.categorie) erreurs.push('bot → watch_parties.categorie : manquante.');

  // ── Vocaux perso ─────────────────────────────────────────────────
  const v = b.vocaux_perso || {};
  const createur = salon(v.salon_createur, 'vocaux_perso.salon_createur');
  const elementCreateur = createur ? config.trouver(createur) : null;
  if (elementCreateur && elementCreateur.type !== 'vocal') erreurs.push('bot → vocaux_perso.salon_createur : doit être un salon vocal.');
  if (elementCreateur && !elementCreateur.categorie.garderAjoutes) erreurs.push(`bot → vocaux_perso : ajoute "garder_salons_ajoutes: true" à la catégorie « ${elementCreateur.categorie.nom} ».`);
  const vocauxPerso = { salonCreateur: createur, nom: v.nom ? String(v.nom) : '🔊 Vocal de {pseudo}' };

  // ── Tickets ──────────────────────────────────────────────────────
  const t = b.tickets || {};
  const salonTickets = salon(t.salon, 'tickets.salon');
  const elementTickets = salonTickets ? config.trouver(salonTickets) : null;
  if (elementTickets && !elementTickets.categorie.garderAjoutes) erreurs.push(`bot → tickets : ajoute "garder_salons_ajoutes: true" à la catégorie « ${elementTickets.categorie.nom} ».`);
  const motifs = liste(t.motifs).map((m) => {
    const [titre, ...desc] = String(m).split('|');
    const { emoji, nom: nomMotif } = separerEmoji(titre.trim());
    return { emoji, nom: nomMotif, description: desc.join('|').trim() || null };
  });
  if (!motifs.length) erreurs.push('bot → tickets.motifs : au moins un motif.');
  if (motifs.length > 25) erreurs.push('bot → tickets.motifs : 25 maximum.');
  const tickets = {
    salon: salonTickets,
    salonArchives: salon(t.salon_archives, 'tickets.salon_archives', { obligatoire: false }),
    maxParMembre: nombre(t.max_par_membre, 2, 1, 10, 'tickets.max_par_membre'),
    motifs,
  };

  // ── Modération ───────────────────────────────────────────────────
  const m = b.moderation || {};
  const moderation = { salonLogs: salon(m.salon_logs, 'moderation.salon_logs', { obligatoire: false }) };

  // ── News ─────────────────────────────────────────────────────────
  const nw = b.news || {};
  const sources = liste(nw.sources).map((s, i) => {
    const ou = `news.sources[${i + 1}]`;
    const type = s.type ? String(s.type) : 'rss';
    if (!['rss', 'x'].includes(type)) erreurs.push(`bot → ${ou} : type « ${type} » inconnu (rss ou x).`);
    if (type === 'rss' && !/^https?:\/\//.test(String(s.url || ''))) erreurs.push(`bot → ${ou} : "url" manquante.`);
    return {
      nom: String(s.nom || `Source ${i + 1}`),
      type,
      url: s.url ? String(s.url) : null,
      comptes: liste(s.comptes).map((c) => String(c).replace(/^@/, '')).filter(Boolean),
      salon: salon(s.salon, `${ou}.salon`),
      marvelSeulement: s.marvel_seulement === true,
      seulementSi: liste(s.seulement_si).map(String),
      mentionner: role(s.mentionner, `${ou}.mentionner`),
      secours: s.seulement_sans_x === true,
    };
  });
  const news = {
    intervalle: nombre(nw.verifier_toutes_les, 10, 2, 1440, 'news.verifier_toutes_les'),
    intervalleX: nombre(nw.verifier_x_toutes_les, 30, 10, 1440, 'news.verifier_x_toutes_les'),
    nitter: liste(nw.nitter).map((d) => String(d).replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean),
    maxParHeure: nombre(nw.max_par_heure, 4, 1, 60, 'news.max_par_heure'),
    salonSpoilers: salon(nw.salon_spoilers, 'news.salon_spoilers', { obligatoire: false }),
    motsSpoilers: liste(nw.mots_spoilers).map(String),
    motsMarvel: liste(nw.mots_marvel).map(String),
    sources,
  };

  // ── Événements (Grand Rex…) ──────────────────────────────────────
  const ev = b.evenements || {};
  const evenements = {
    salon: salon(ev.salon, 'evenements.salon'),
    salonStaff: salon(ev.salon_staff || 'staff', 'evenements.salon_staff', { obligatoire: false }),
    roleAMentionner: role(ev.role_a_mentionner, 'evenements.role_a_mentionner'),
    intervalleHeures: nombre(ev.verifier_toutes_les_heures, 6, 1, 168, 'evenements.verifier_toutes_les_heures'),
    lieuParDefaut: ev.lieu_par_defaut ? String(ev.lieu_par_defaut) : null,
    sources: liste(ev.sources).map((s, i) => {
      const ou = `evenements.sources[${i + 1}]`;
      const type = String(s.type || 'grandrex');
      if (type !== 'grandrex') erreurs.push(`bot → ${ou} : type « ${type} » inconnu (grandrex).`);
      const pages = liste(s.pages).map(String);
      if (!pages.length) erreurs.push(`bot → ${ou} : "pages" manquantes.`);
      return { nom: String(s.nom || `Source ${i + 1}`), type, pages, lieu: s.lieu ? String(s.lieu) : null, mots: liste(s.mots).map(String) };
    }),
  };

  // ── Annonces du staff (/annonce) ─────────────────────────────────
  const an = b.annonces || {};
  const annonces = {
    salon: salon(an.salon, 'annonces.salon', { obligatoire: false }),
    roleAMentionner: role(an.role_a_mentionner, 'annonces.role_a_mentionner'),
  };

  // ── Galerie (📌・pinterest) et image de la semaine ─────────────────
  const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const ga = b.galerie || null;
  let galerie = null;
  if (ga) {
    const sem = ga.image_de_la_semaine;
    let semaine = null;
    if (sem !== false) {
      const s = sem || {};
      const jour = JOURS.indexOf(String(s.jour || 'dimanche').toLowerCase().trim());
      if (jour < 0) erreurs.push(`bot → galerie.image_de_la_semaine.jour : « ${s.jour} » n'est pas un jour (lundi… dimanche).`);
      semaine = {
        jour: Math.max(0, jour),
        heure: nombre(s.heure, 20, 0, 23, 'galerie.image_de_la_semaine.heure'),
        xpBonus: nombre(s.xp_bonus, 200, 0, 100000, 'galerie.image_de_la_semaine.xp_bonus'),
      };
    }
    galerie = {
      salon: salon(ga.salon, 'galerie.salon'),
      imagesSeulement: ga.images_seulement !== false,
      emoji: String(ga.emoji_vote || '⭐'),
      semaine,
    };
  }

  // ── Vérification des nouveaux (code en image) ─────────────────────
  const ve = b.verification || {};
  const verification = config.serveur.roleVerifie ? {
    role: config.serveur.roleVerifie,
    essais: nombre(ve.essais, 3, 1, 10, 'verification.essais'),
    pauseMinutes: nombre(ve.pause_minutes, 5, 1, 1440, 'verification.pause_minutes'),
    salonPing: salon(ve.salon_ping || rolesAChoisir.salon, 'verification.salon_ping', { obligatoire: false }),
    ping: ve.ping === false ? null : String(ve.ping || '{membre} 👋 Commence par choisir tes rôles juste ici !'),
    effacerPingApres: nombre(ve.effacer_ping_apres, 5, 1, 300, 'verification.effacer_ping_apres'),
  } : null;

  // ── Pseudos Doom (rôle vert) ─────────────────────────────────────
  const pd = b.pseudos_doom || null;
  const pseudosDoom = pd ? {
    role: role(pd.role, 'pseudos_doom.role'),
    mots: liste(pd.mots).map(String).filter((mot) => /[a-z0-9]/i.test(mot)),
  } : null;
  if (pseudosDoom && !pseudosDoom.role) erreurs.push('bot → pseudos_doom.role : manquant.');
  if (pseudosDoom && !pseudosDoom.mots.length) erreurs.push('bot → pseudos_doom.mots : au moins un mot.');

  // ── Rappel de bump (DISBOARD) ────────────────────────────────────
  const bu = b.bump || null;
  const bump = bu ? {
    salon: salon(bu.salon, 'bump.salon'),
    role: role(bu.role_a_mentionner, 'bump.role_a_mentionner'),
    delaiMinutes: nombre(bu.delai_minutes, 120, 1, 1440, 'bump.delai_minutes'),
  } : null;
  if (bump && !bump.role) erreurs.push('bot → bump.role_a_mentionner : manquant.');

  return {
    bot: {
      nom, avatar, statut: b.statut ? String(b.statut) : null,
      bienvenue, rolesAChoisir, niveaux, watchParties, vocauxPerso, tickets, moderation, news, evenements, annonces, galerie, verification, pseudosDoom, bump,
    },
    erreurs,
  };
}

/** Charge les deux configs ou arrête le programme en listant les erreurs. */
function chargerToutOuQuitter() {
  const { config, erreurs } = chargerConfig();
  const resultat = config ? chargerConfigBot(config) : { bot: null, erreurs: [] };
  const toutes = [...erreurs, ...resultat.erreurs];
  if (toutes.length || !config || !resultat.bot) {
    console.error(`\n✖ ${toutes.length} erreur(s) dans serveur.yaml :\n`);
    for (const e of toutes) console.error(`  • ${e}`);
    console.error('');
    process.exit(1);
  }
  return { config, bot: resultat.bot };
}

module.exports = { chargerConfigBot, chargerToutOuQuitter, RACINE };
