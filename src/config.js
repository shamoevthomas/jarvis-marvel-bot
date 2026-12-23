// @ts-check
// Lecture et vérification de serveur.yaml. Rien ici ne parle à Discord :
// ce module transforme le fichier en un modèle propre, ou liste les erreurs.

const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const { PermissionFlagsBits } = require('discord.js');

const RACINE = path.join(__dirname, '..');
const TYPES_SALON = ['texte', 'vocal', 'forum', 'annonce', 'conference'];
const TYPES_TEXTE = ['texte', 'annonce', 'forum'];
const TYPES_VOCAL = ['vocal', 'conference'];
const TYPES_AVEC_MESSAGES = ['texte', 'annonce'];
const NIVEAUX_VERIFICATION = ['faible', 'moyen', 'eleve', 'tres_eleve'];

const PRESETS_PERMISSIONS = {
  admin: ['Administrator'],
  moderation: [
    'ManageMessages', 'ManageThreads', 'KickMembers', 'BanMembers', 'ModerateMembers',
    'ManageNicknames', 'MuteMembers', 'DeafenMembers', 'MoveMembers', 'PrioritySpeaker',
    'ViewAuditLog', 'MentionEveryone', 'CreateEvents', 'ManageEvents',
  ],
  aucune: [],
};

/** Compare deux noms de salon comme Discord les stocke (minuscules, tirets). */
function normaliserNom(nom) {
  return String(nom).trim().toLowerCase().replace(/\s+/g, '-');
}

/** "ticket-*" → expression régulière qui accepte "ticket-1234" */
function motifVersRegex(motif) {
  const echappe = normaliserNom(motif).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${echappe}$`);
}

function couleurVersEntier(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  return m ? parseInt(m[1], 16) : null;
}

/** "❓ Question" → { emoji: "❓", nom: "Question" } */
function separerEmoji(texte) {
  const m = /^(\p{Extended_Pictographic}[\uFE0F\u200D\p{Extended_Pictographic}]*)\s+(.+)$/u.exec(String(texte).trim());
  return m ? { emoji: m[1], nom: m[2] } : { emoji: null, nom: String(texte).trim() };
}

function liste(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

/**
 * Charge serveur.yaml et renvoie { config, erreurs }.
 * @param {string} [fichier]
 */
function chargerConfig(fichier = path.join(RACINE, 'serveur.yaml')) {
  const erreurs = [];
  let brut;
  try {
    brut = YAML.parse(fs.readFileSync(fichier, 'utf8'));
  } catch (e) {
    return { config: null, erreurs: [`Impossible de lire ${path.basename(fichier)} : ${e.message}`] };
  }
  if (!brut || typeof brut !== 'object') {
    return { config: null, erreurs: [`${path.basename(fichier)} est vide.`] };
  }

  // ── Serveur ──────────────────────────────────────────────────────
  const s = brut.serveur || {};
  const serveur = {
    nom: s.nom ? String(s.nom) : null,
    description: s.description ? String(s.description) : null,
    icone: s.icone ? path.resolve(path.dirname(fichier), String(s.icone)) : null,
    verification: s.verification || 'moyen',
    communaute: s.communaute !== false,
    salonRegles: s.salon_regles || null,
    salonMisesAJour: s.salon_mises_a_jour || null,
    salonSysteme: s.salon_systeme || null,
    masquerArriveesDiscord: s.masquer_arrivees_discord === true,
    roleProprietaire: s.role_proprietaire || null,
    roleVerifie: s.role_verifie ? String(s.role_verifie) : null,
    roleStaff: s.role_staff ? String(s.role_staff) : null,
    supprimerSalonsAbsents: s.supprimer_salons_absents === true,
    salonsProteges: liste(s.salons_proteges).map(String),
    modele: s.modele && s.modele.nom ? { nom: String(s.modele.nom), description: s.modele.description ? String(s.modele.description) : '' } : null,
  };
  if (serveur.nom && (serveur.nom.length < 2 || serveur.nom.length > 100)) erreurs.push('serveur.nom : entre 2 et 100 caractères.');
  if (serveur.icone && !fs.existsSync(serveur.icone)) erreurs.push(`serveur.icone : fichier introuvable (${serveur.icone}).`);
  if (!NIVEAUX_VERIFICATION.includes(serveur.verification)) {
    erreurs.push(`serveur.verification : « ${serveur.verification} » inconnu (choix : ${NIVEAUX_VERIFICATION.join(', ')}).`);
  }
  if (serveur.modele && serveur.modele.nom.length > 100) erreurs.push('serveur.modele.nom : 100 caractères maximum.');
  if (serveur.modele && serveur.modele.description.length > 120) erreurs.push('serveur.modele.description : 120 caractères maximum.');
  const motifsProteges = serveur.salonsProteges.map(motifVersRegex);

  // ── Rôles ────────────────────────────────────────────────────────
  const roles = [];
  const nomsRoles = new Set();
  for (const [i, r] of liste(brut.roles).entries()) {
    const ou = `roles[${i + 1}]`;
    if (!r || !r.nom) { erreurs.push(`${ou} : il manque "nom".`); continue; }
    const nom = String(r.nom);
    if (nomsRoles.has(nom)) erreurs.push(`Rôle « ${nom} » en double.`);
    if (nom.length > 100) erreurs.push(`Rôle « ${nom} » : 100 caractères maximum.`);
    if (nom.toLowerCase() === 'everyone' || nom === '@everyone') erreurs.push(`« ${nom} » est réservé par Discord.`);
    nomsRoles.add(nom);

    let couleur = null;
    if (r.couleur !== undefined) {
      couleur = couleurVersEntier(r.couleur);
      if (couleur === null) erreurs.push(`Rôle « ${nom} » : couleur « ${r.couleur} » invalide (format #RRGGBB).`);
    }

    let nomsPerms;
    const p = r.permissions === undefined ? 'aucune' : r.permissions;
    if (typeof p === 'string') {
      if (!(p in PRESETS_PERMISSIONS)) {
        erreurs.push(`Rôle « ${nom} » : permissions « ${p} » inconnues (admin, moderation, aucune, ou une liste).`);
        nomsPerms = [];
      } else nomsPerms = PRESETS_PERMISSIONS[p];
    } else {
      nomsPerms = liste(p).map(String);
      for (const n of nomsPerms) {
        if (!(n in PermissionFlagsBits)) erreurs.push(`Rôle « ${nom} » : permission « ${n} » inconnue.`);
      }
    }

    roles.push({
      nom,
      anciensNoms: liste(r.ancien_nom).map(String),
      couleur,
      couleurTexte: r.couleur ? String(r.couleur) : null,
      preset: typeof p === 'string' ? p : 'personnalisé',
      permissions: nomsPerms.filter((n) => n in PermissionFlagsBits).map((n) => PermissionFlagsBits[n]),
      separe: r.separe === true,
      mentionnable: r.mentionnable === true,
    });
  }
  if (roles.length > 250) erreurs.push('Discord limite un serveur à 250 rôles.');

  const staff = liste(brut.staff).map(String);

  // Rôles créés par d'autres bots : utilisables dans voir/ecrire, jamais modifiés
  const rolesExternes = liste(brut.roles_externes).map(String);
  for (const n of rolesExternes) {
    if (nomsRoles.has(n)) erreurs.push(`roles_externes : « ${n} » est déjà dans "roles", retire-le d'une des deux listes.`);
  }
  const nomsRolesExternes = new Set(rolesExternes);

  /** Vérifie un nom de rôle utilisé ailleurs dans le fichier. */
  const verifierRole = (nom, ou) => {
    if (!nomsRoles.has(String(nom)) && !nomsRolesExternes.has(String(nom))) {
      erreurs.push(`${ou} : le rôle « ${nom} » n'existe ni dans "roles" ni dans "roles_externes".`);
    }
  };
  for (const n of staff) verifierRole(n, 'staff');
  if (serveur.roleProprietaire) verifierRole(serveur.roleProprietaire, 'serveur.role_proprietaire');
  if (serveur.roleStaff) {
    verifierRole(serveur.roleStaff, 'serveur.role_staff');
    if (!staff.includes(serveur.roleStaff)) erreurs.push(`serveur.role_staff : ajoute « ${serveur.roleStaff} » à la liste "staff".`);
  }
  if (serveur.roleVerifie) {
    verifierRole(serveur.roleVerifie, 'serveur.role_verifie');
    if (!serveur.salonRegles) erreurs.push('serveur.role_verifie : il faut aussi "salon_regles" (le bouton de vérification y est posté).');
  }

  /** "everyone" (même avant la vérification) | "membres" (vérifiés) | "staff" | [rôles] */
  const lireVoir = (v, ou) => {
    if (v === undefined || v === null) return undefined;
    if (v === 'everyone' || v === 'membres' || v === 'staff') return v;
    const rolesVoir = liste(v).map(String);
    for (const n of rolesVoir) verifierRole(n, `${ou} → voir`);
    return rolesVoir;
  };

  // ── Catégories et salons ─────────────────────────────────────────
  const categories = [];
  const cles = new Map(); // cle → salon/catégorie
  const ajouterCle = (cle, obj, ou) => {
    if (cles.has(cle)) erreurs.push(`${ou} : la clé « ${cle} » est déjà utilisée.`);
    cles.set(cle, obj);
  };
  const nomsVus = new Set();

  for (const [ci, c] of liste(brut.categories).entries()) {
    const ouC = `categories[${ci + 1}]`;
    if (!c || !c.nom) { erreurs.push(`${ouC} : il manque "nom".`); continue; }
    const categorie = {
      genre: 'categorie',
      nom: String(c.nom),
      anciensNoms: liste(c.ancien_nom).map(String),
      cle: c.cle ? String(c.cle) : null,
      voir: lireVoir(c.voir, `Catégorie « ${c.nom} »`) || 'membres',
      garderAjoutes: c.garder_salons_ajoutes === true,
      salons: [],
    };
    if (categorie.nom.length > 100) erreurs.push(`Catégorie « ${categorie.nom} » : 100 caractères maximum.`);
    if (categorie.cle) ajouterCle(categorie.cle, categorie, `Catégorie « ${categorie.nom} »`);

    for (const [si, x] of liste(c.salons).entries()) {
      const ou = `${ouC}.salons[${si + 1}]`;
      if (!x || !x.nom) { erreurs.push(`${ou} : il manque "nom".`); continue; }
      const nom = String(x.nom);
      const ouS = `Salon « ${nom} »`;
      const type = x.type || 'texte';
      const typeConnu = TYPES_SALON.includes(type);
      if (!typeConnu) erreurs.push(`${ouS} : type « ${type} » inconnu (${TYPES_SALON.join(', ')}).`);
      if (nom.length > 100) erreurs.push(`${ouS} : 100 caractères maximum.`);
      if (nomsVus.has(normaliserNom(nom))) erreurs.push(`${ouS} : un autre salon porte déjà ce nom.`);
      if (motifsProteges.some((m) => m.test(normaliserNom(nom)))) erreurs.push(`${ouS} : ce nom correspond à "salons_proteges", choisis-en un autre.`);
      nomsVus.add(normaliserNom(nom));

      const salon = {
        genre: 'salon',
        nom,
        anciensNoms: liste(x.ancien_nom).map(String),
        cle: x.cle ? String(x.cle) : null,
        type,
        categorie,
        voir: lireVoir(x.voir, ouS) || categorie.voir,
        lectureSeule: x.lecture_seule === true,
        ecrire: liste(x.ecrire).map(String),
        lent: x.lent ? Number(x.lent) : 0,
        limite: x.limite ? Number(x.limite) : 0,
        sujet: x.sujet ? String(x.sujet) : null,
        tags: liste(x.tags).map((t) => separerEmoji(t)),
        messages: [],
      };
      for (const n of salon.ecrire) verifierRole(n, `${ouS} → ecrire`);
      if (salon.sujet && salon.sujet.length > 1024) erreurs.push(`${ouS} : le sujet dépasse 1024 caractères.`);
      if (typeConnu && salon.sujet && !TYPES_TEXTE.includes(type)) erreurs.push(`${ouS} : un salon ${type} ne peut pas avoir de sujet.`);
      if (typeConnu && salon.lectureSeule && !TYPES_TEXTE.includes(type)) erreurs.push(`${ouS} : "lecture_seule" ne s'applique qu'aux salons texte, annonce et forum.`);
      if (!Number.isInteger(salon.lent) || salon.lent < 0 || salon.lent > 21600) erreurs.push(`${ouS} : "lent" doit être entre 0 et 21600 secondes.`);
      if (typeConnu && salon.limite && type !== 'vocal') erreurs.push(`${ouS} : "limite" ne s'applique qu'aux salons vocaux.`);
      if (!Number.isInteger(salon.limite) || salon.limite < 0 || salon.limite > 99) erreurs.push(`${ouS} : "limite" doit être entre 0 (illimité) et 99.`);
      if (typeConnu && salon.tags.length && type !== 'forum') erreurs.push(`${ouS} : seuls les forums ont des "tags".`);
      if (salon.tags.length > 20) erreurs.push(`${ouS} : 20 tags maximum.`);
      for (const t of salon.tags) if (t.nom.length > 20) erreurs.push(`${ouS} : le tag « ${t.nom} » dépasse 20 caractères.`);

      for (const [mi, m] of liste(x.messages).entries()) {
        const ouM = `${ouS} → message ${mi + 1}`;
        if (typeConnu && !TYPES_AVEC_MESSAGES.includes(type)) { erreurs.push(`${ouM} : on ne peut poster des messages que dans un salon texte ou annonce.`); break; }
        const message = {
          titre: m && m.titre ? String(m.titre) : null,
          texte: m && m.texte ? String(m.texte).trim() : null,
          couleur: m && m.couleur ? couleurVersEntier(m.couleur) : null,
          epingle: !!m && m.epingle === true,
        };
        if (!message.titre && !message.texte) erreurs.push(`${ouM} : il faut un "titre" ou un "texte".`);
        if (m && m.couleur && message.couleur === null) erreurs.push(`${ouM} : couleur « ${m.couleur} » invalide.`);
        if (message.titre && message.titre.length > 256) erreurs.push(`${ouM} : le titre dépasse 256 caractères.`);
        if (message.texte && message.texte.length > 4096) erreurs.push(`${ouM} : le texte dépasse 4096 caractères.`);
        salon.messages.push(message);
      }

      if (salon.cle) ajouterCle(salon.cle, salon, ouS);
      categorie.salons.push(salon);
    }
    if (categorie.salons.length > 50) erreurs.push(`Catégorie « ${categorie.nom} » : 50 salons maximum.`);
    categories.push(categorie);
  }

  const tousSalons = categories.flatMap((c) => c.salons);
  if (tousSalons.length + categories.length > 500) erreurs.push('Discord limite un serveur à 500 salons et catégories.');

  /** Trouve un salon ou une catégorie par clé, ou à défaut par nom. */
  const trouver = (ref) => cles.get(String(ref))
    || tousSalons.find((x) => normaliserNom(x.nom) === normaliserNom(ref))
    || categories.find((x) => x.nom === String(ref))
    || null;

  const verifierSalon = (ref, ou) => {
    if (!ref) return null;
    const x = trouver(ref);
    if (!x) erreurs.push(`${ou} : aucun salon avec la clé ou le nom « ${ref} ».`);
    else if (x.genre !== 'salon') erreurs.push(`${ou} : « ${ref} » est une catégorie, il faut un salon.`);
    return x && x.genre === 'salon' ? x : null;
  };

  if (serveur.communaute) {
    if (!serveur.salonRegles) erreurs.push('serveur.salon_regles : obligatoire avec le mode Communauté.');
    if (!serveur.salonMisesAJour) erreurs.push('serveur.salon_mises_a_jour : obligatoire avec le mode Communauté.');
  }
  for (const [ref, ou] of [
    [serveur.salonRegles, 'serveur.salon_regles'],
    [serveur.salonMisesAJour, 'serveur.salon_mises_a_jour'],
    [serveur.salonSysteme, 'serveur.salon_systeme'],
  ]) {
    const x = verifierSalon(ref, ou);
    if (x && x.type !== 'texte') erreurs.push(`${ou} : « ${ref} » doit être un salon texte.`);
  }
  if (serveur.roleVerifie && serveur.salonRegles) {
    const regles = trouver(serveur.salonRegles);
    if (regles && regles.genre === 'salon') {
      if (regles.voir !== 'everyone') erreurs.push(`serveur.role_verifie : le salon des règles (« ${regles.nom} ») doit avoir "voir: everyone", sinon les nouveaux ne voient rien.`);
      if (!regles.messages.length) erreurs.push(`serveur.role_verifie : le salon des règles (« ${regles.nom} ») doit contenir au moins un message (le bouton de vérification s'y accroche).`);
    }
  }

  // ── AutoMod ──────────────────────────────────────────────────────
  const a = brut.automod || null;
  const automod = a ? {
    salonAlertes: a.salon_alertes ? String(a.salon_alertes) : null,
    bloquerInvitations: a.bloquer_invitations === true,
    antiSpam: a.anti_spam === true,
    mentionsMax: a.mentions_max ? Number(a.mentions_max) : null,
    motsInterdits: liste(a.mots_interdits).map(String).filter(Boolean),
  } : null;
  if (automod) {
    verifierSalon(automod.salonAlertes, 'automod.salon_alertes');
    if (automod.mentionsMax !== null && (!Number.isInteger(automod.mentionsMax) || automod.mentionsMax < 1 || automod.mentionsMax > 50)) {
      erreurs.push('automod.mentions_max : entre 1 et 50.');
    }
    if (automod.motsInterdits.length > 1000) erreurs.push('automod.mots_interdits : 1000 mots maximum.');
  }

  // ── Références dans les textes : {#cle} et {@Rôle} ───────────────
  const textes = tousSalons.flatMap((x) => [
    [x.sujet, `Sujet de « ${x.nom} »`],
    ...x.messages.flatMap((m, i) => [[m.titre, `« ${x.nom} » → message ${i + 1}`], [m.texte, `« ${x.nom} » → message ${i + 1}`]]),
  ]);
  for (const [texte, ou] of textes) {
    if (!texte) continue;
    for (const [, ref] of texte.matchAll(/\{#([^}]+)\}/g)) verifierSalon(ref, ou);
    for (const [, ref] of texte.matchAll(/\{@([^}]+)\}/g)) verifierRole(ref, ou);
  }

  return {
    config: { serveur, roles, rolesExternes, staff, categories, tousSalons, automod, trouver, motifsProteges },
    erreurs,
  };
}

/** Charge la config ou arrête le programme en listant les erreurs. */
function chargerConfigOuQuitter(fichier) {
  const { config, erreurs } = chargerConfig(fichier);
  if (erreurs.length || !config) {
    console.error(`\n✖ ${erreurs.length} erreur(s) dans serveur.yaml :\n`);
    for (const e of erreurs) console.error(`  • ${e}`);
    console.error('');
    process.exit(1);
  }
  return config;
}

module.exports = { chargerConfig, chargerConfigOuQuitter, normaliserNom, couleurVersEntier, separerEmoji, liste, TYPES_TEXTE, TYPES_VOCAL };
