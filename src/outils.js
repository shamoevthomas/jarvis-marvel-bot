// @ts-check
// Petites fonctions partagées.

const { ChannelType } = require('discord.js');
const { normaliserNom } = require('./config');

// Le bot ajoute parfois un complément au nom d'un vocal (« 🍿 Watch party · Thor »).
const SEPARATEUR = ' · ';
/** Vrai si le nom Discord est ce nom, avec ou sans complément « · … » (vocaux seulement). */
function memeNomVocal(nomDiscord, nom) {
  return normaliserNom(nomDiscord) === normaliserNom(nom) || nomDiscord.startsWith(nom + SEPARATEUR);
}

/**
 * Retrouve sur Discord le salon ou la catégorie décrit dans serveur.yaml.
 * @param {import('discord.js').Guild} guild
 * @param {any} element  salon ou catégorie de la config
 * @returns {import('discord.js').NonThreadGuildBasedChannel | null}
 */
function trouverSalonDiscord(guild, element) {
  if (!element) return null;
  const nom = normaliserNom(element.nom);
  const estCategorie = element.genre === 'categorie';
  const trouve = guild.channels.cache.find((c) => !c.isThread()
    && (c.type === ChannelType.GuildCategory) === estCategorie
    && (normaliserNom(c.name) === nom || (c.type === ChannelType.GuildVoice && memeNomVocal(c.name, element.nom))));
  return /** @type {import('discord.js').NonThreadGuildBasedChannel | undefined} */ (trouve) || null;
}

/**
 * Remplace {#cle}, {@Rôle} et {variable} dans un texte.
 * @param {string} texte
 * @param {{ salon: (ref: string) => string | null | undefined, role: (nom: string) => string | null | undefined, valeurs?: Record<string, string> }} resolveurs
 */
function remplacer(texte, resolveurs) {
  if (!texte) return texte;
  return texte
    .replace(/\{#([^}]+)\}/g, (tout, ref) => {
      const id = resolveurs.salon(ref);
      return id ? `<#${id}>` : `#${ref}`;
    })
    .replace(/\{@([^}]+)\}/g, (tout, nom) => {
      const id = resolveurs.role(nom);
      return id ? `<@&${id}>` : `@${nom}`;
    })
    .replace(/\{(\w+)\}/g, (tout, cle) => (resolveurs.valeurs && cle in resolveurs.valeurs ? resolveurs.valeurs[cle] : tout));
}

/** Explique une erreur Discord en français quand on la connaît. */
function expliquerErreur(e) {
  const code = e && e.code;
  const base = (e && e.message) || String(e);
  const aides = {
    50013: 'Permission manquante : vérifie que le bot a la permission Administrateur et que son rôle est tout en haut de la liste des rôles.',
    50001: 'Accès refusé : le bot ne voit pas ce salon.',
    30005: 'Limite de 250 rôles atteinte.',
    30013: 'Limite de 500 salons atteinte.',
    30018: 'Limite d\'emojis ou de règles atteinte.',
    50024: 'Ce type de salon n\'est pas disponible sur ce serveur (mode Communauté requis ?).',
    50035: 'Données refusées par Discord (un nom, un texte ou une couleur invalide ?).',
    TokenInvalid: 'Token invalide : recopie le token du bot dans le fichier .env (Developer Portal → Bot → Reset Token).',
  };
  return aides[code] ? `${aides[code]}\n    (détail : ${base})` : base;
}

module.exports = { trouverSalonDiscord, remplacer, expliquerErreur, memeNomVocal, SEPARATEUR };
