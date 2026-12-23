// @ts-check
// Toute personne dont le pseudo contient Doom, Fatalis… reçoit un rôle vert,
// et le perd si elle change de pseudo. (section bot → pseudos_doom)

const { Events } = require('discord.js');
const { roleOuCreer } = require('../creation');

/** « Dr. D00M », « 𝕯𝖔𝖔𝖒 », « Fátalis » → lettres simples, sans espaces ni symboles. @param {string} texte */
function simplifier(texte) {
  return String(texte || '').normalize('NFKD').toLowerCase()
    .replace(/0/g, 'o').replace(/[^a-z0-9]/g, '');
}

/** @param {string} pseudo @param {string[]} mots */
function correspond(pseudo, mots) {
  const p = simplifier(pseudo);
  return mots.some((m) => p.includes(simplifier(m)));
}

/** @param {import('../contexte').Contexte} ctx @param {any} membre @returns {Promise<boolean>} vrai si le rôle a changé */
async function verifier(ctx, membre) {
  const d = ctx.bot.pseudosDoom;
  if (!d || !membre || membre.partial || membre.guild.id !== ctx.guild.id || membre.user.bot) return false;
  const role = ctx.role(d.role);
  if (!role) return false;
  const voulu = correspond(membre.displayName, d.mots);
  if (voulu === membre.roles.cache.has(role.id)) return false;
  if (voulu) await membre.roles.add(role, 'Pseudo Doom');
  else await membre.roles.remove(role, 'N\'a plus de pseudo Doom');
  return true;
}

module.exports = {
  nom: 'doom',
  correspond, verifier, // (pour les tests)

  evenements: {
    async [Events.GuildMemberAdd](ctx, membre) { await verifier(ctx, membre); },
    // Pseudo changé sur ce serveur
    async [Events.GuildMemberUpdate](ctx, _avant, apres) { await verifier(ctx, apres); },
    // Pseudo changé sur tout Discord
    async [Events.UserUpdate](ctx, _avant, apres) { await verifier(ctx, ctx.guild.members.cache.get(apres.id)); },
  },

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    const d = ctx.bot.pseudosDoom;
    if (!d) return;
    await roleOuCreer(ctx, d.role);
    let changes = 0;
    for (const m of ctx.guild.members.cache.values()) {
      try {
        if (await verifier(ctx, m)) changes++;
      } catch (e) {
        console.error(`  [doom] ${m.user.username} : ${e.message}`);
      }
    }
    const total = ctx.guild.members.cache.filter((m) => !m.user.bot && correspond(m.displayName, d.mots)).size;
    console.log(`  Pseudos Doom : ${total} membre(s) en vert${changes ? ` (${changes} changement(s))` : ''}.`);
  },
};
