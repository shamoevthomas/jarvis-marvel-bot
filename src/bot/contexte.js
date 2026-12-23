// @ts-check
// Ce que chaque module du bot reçoit : le serveur, les configs, les données
// et quelques raccourcis (trouver un salon par sa clé, un rôle par son nom…).

const { EmbedBuilder, MessageFlags, PermissionFlagsBits, ActionRowBuilder } = require('discord.js');
const { trouverSalonDiscord } = require('../outils');

const COULEUR = 0xE62429;

/**
 * @param {{ client: import('discord.js').Client<true>, guild: import('discord.js').Guild, config: any, bot: any, db: import('./donnees').Donnees }} p
 */
function creerContexte({ client, guild, config, bot, db }) {
  const ctx = {
    client, guild, config, bot, db,
    couleur: COULEUR,
    /** Messages que le bot retire lui-même (le journal ne les note pas). @type {Set<string>} */
    retiresParLeBot: new Set(),

    /** Salon (ou catégorie) de serveur.yaml par sa clé ou son nom. */
    salon(ref) {
      if (!ref) return null;
      const element = config.trouver(ref);
      return element ? trouverSalonDiscord(guild, element) : null;
    },
    /** Salon où l'on peut poster (texte, annonce, vocal), ou null. */
    salonTexte(ref) {
      const s = ctx.salon(ref);
      return s && 'send' in s && typeof s.send === 'function' ? /** @type {any} */ (s) : null;
    },
    /** Rôle du serveur par son nom exact. */
    role(nom) {
      return nom ? guild.roles.cache.find((r) => r.name === nom) || null : null;
    },
    rolesStaff() {
      return config.staff.map((n) => ctx.role(n)).filter(Boolean);
    },
    /** Rôles à @mentionner pour prévenir le staff : le rôle commun s'il existe. */
    rolesStaffAPrevenir() {
      const commun = ctx.role(config.serveur.roleStaff);
      return commun ? [commun] : ctx.rolesStaff();
    },
    /** @param {import('discord.js').GuildMember | null | undefined} membre */
    estStaff(membre) {
      if (!membre) return false;
      if (membre.permissions.has(PermissionFlagsBits.Administrator)) return true;
      return membre.roles.cache.some((r) => config.staff.includes(r.name));
    },
    embed() {
      return new EmbedBuilder().setColor(COULEUR);
    },
    /**
     * Remplace {#cle} par un lien vers le salon et {nom} par vars.nom.
     * @param {string} texte @param {Record<string, string | number>} [vars]
     */
    remplir(texte, vars = {}) {
      return String(texte || '')
        .replace(/\{#([^}]+)\}/g, (tout, cle) => {
          const s = ctx.salon(cle);
          return s ? `<#${s.id}>` : cle;
        })
        .replace(/\{(\w+)\}/g, (tout, nom) => (nom in vars ? String(vars[nom]) : tout));
    },
    /** Envoie un message dans le salon des logs (sans jamais planter). */
    async log(contenu) {
      const s = ctx.salonTexte(bot.moderation.salonLogs);
      if (s) await s.send({ allowedMentions: { parse: [] }, ...contenu }).catch((e) => console.error('[logs]', e.message));
    },
  };
  return ctx;
}

/** @typedef {ReturnType<typeof creerContexte>} Contexte */

/**
 * Répond à une interaction, qu'on ait déjà répondu ou non.
 * Par défaut la réponse n'est visible que par la personne (éphémère).
 * @param {any} interaction
 * @param {string | object} contenu
 * @param {{ publique?: boolean }} [options]
 */
async function repondre(interaction, contenu, { publique = false } = {}) {
  const base = typeof contenu === 'string' ? { content: contenu } : contenu;
  const donnees = { allowedMentions: { parse: [] }, ...base, ...(publique ? {} : { flags: MessageFlags.Ephemeral }) };
  if (interaction.deferred && !interaction.replied) return interaction.editReply(base);
  if (interaction.replied || interaction.deferred) return interaction.followUp(donnees);
  return interaction.reply(donnees);
}

/** Réponse éphémère « ✅ … » ou « ❌ … » en une ligne. */
const ok = (interaction, texte) => repondre(interaction, `✅ ${texte}`);
const non = (interaction, texte) => repondre(interaction, `❌ ${texte}`);

/** Une barre de progression en texte : ▰▰▰▱▱▱ */
function barre(fraction, longueur = 14) {
  const plein = Math.max(0, Math.min(longueur, Math.round(fraction * longueur)));
  return '▰'.repeat(plein) + '▱'.repeat(longueur - plein);
}

/** Une rangée de composants (boutons, menus, champs de formulaire). @returns {any} */
const rangee = (...composants) => new ActionRowBuilder().addComponents(...composants);

module.exports = { creerContexte, repondre, ok, non, barre, rangee, COULEUR };
