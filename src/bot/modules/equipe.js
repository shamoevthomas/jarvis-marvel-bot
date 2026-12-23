// @ts-check
// Rôle commun du staff (serveur → role_staff) : le bot le donne à toute
// personne qui a un grade de la liste « staff » (Fondateur, Modérateur…) et le
// retire quand elle n'en a plus aucun. Il s'assure aussi que le staff a le rôle
// de tous les vérifiés (role_verifie), même promu sans être passé par le code.
// Un rôle commun donné à la main, sans grade, n'est jamais retiré.

const { Events } = require('discord.js');

/** Membres à qui le bot a donné le rôle commun (gardé entre deux démarrages). */
const CLE = 'staff-auto';

/** @param {import('../contexte').Contexte} ctx @param {import('discord.js').GuildMember} membre */
async function ajuster(ctx, membre) {
  const { roleStaff, roleVerifie } = ctx.config.serveur;
  const commun = ctx.role(roleStaff);
  if (!commun || membre.user.bot) return;
  const grade = membre.roles.cache.some((r) => r.name !== roleStaff && ctx.config.staff.includes(r.name));
  const aCommun = membre.roles.cache.has(commun.id);
  /** @type {string[]} */
  const auto = ctx.db.lireEtat(CLE) || [];

  if (grade) {
    if (!aCommun) {
      await membre.roles.add(commun, 'Membre du staff');
      if (!auto.includes(membre.id)) ctx.db.ecrireEtat(CLE, [...(ctx.db.lireEtat(CLE) || []), membre.id]);
    }
    const verifie = ctx.role(roleVerifie);
    if (verifie && !membre.roles.cache.has(verifie.id)) await membre.roles.add(verifie, 'Membre du staff');
  } else if (auto.includes(membre.id)) {
    if (aCommun) await membre.roles.remove(commun, 'N\'a plus de grade dans le staff');
    ctx.db.ecrireEtat(CLE, (ctx.db.lireEtat(CLE) || []).filter((id) => id !== membre.id));
  }
}

module.exports = {
  nom: 'equipe',
  ajuster,

  evenements: {
    async [Events.GuildMemberUpdate](ctx, _avant, membre) {
      if (membre.guild.id === ctx.guild.id) await ajuster(ctx, membre);
    },
  },

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    const nom = ctx.config.serveur.roleStaff;
    if (!nom) return;
    if (!ctx.role(nom)) return console.error(`  [equipe] rôle « ${nom} » introuvable : lance npm run construire.`);
    for (const m of ctx.guild.members.cache.values()) {
      await ajuster(ctx, m).catch((e) => console.error(`[equipe] ${m.user.username} :`, e.message));
    }
    console.log(`  Équipe : rôle commun « ${nom} » donné automatiquement au staff.`);
  },
};
