// @ts-check
// Message d'arrivée : chaque nouveau membre est accueilli dans le salon
// des arrivées avec un GIF Marvel tiré au hasard (section bot → bienvenue).
// Si la vérification est activée, l'accueil arrive une fois le code bon.

const { Events, SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { repondre } = require('../contexte');

/** @param {import('../contexte').Contexte} ctx @param {import('discord.js').GuildMember} membre */
function messageBienvenue(ctx, membre) {
  const b = ctx.bot.bienvenue;
  const vars = { membre: `<@${membre.id}>`, pseudo: membre.displayName, serveur: ctx.guild.name, numero: ctx.guild.memberCount };
  const e = ctx.embed()
    .setTitle(ctx.remplir(b.titre, vars).slice(0, 256))
    .setDescription(ctx.remplir(b.message, vars).slice(0, 4000))
    .setThumbnail(membre.displayAvatarURL({ size: 256 }))
    .setFooter({ text: `Membre n°${ctx.guild.memberCount}` })
    .setTimestamp();
  if (b.gifs.length) e.setImage(b.gifs[Math.floor(Math.random() * b.gifs.length)]);
  return {
    content: ctx.remplir(b.ping, vars),
    embeds: [e],
    allowedMentions: { users: [membre.id] },
  };
}

/**
 * Poste l'accueil dans le salon des arrivées.
 * @param {import('../contexte').Contexte} ctx @param {import('discord.js').GuildMember} membre
 */
async function accueillir(ctx, membre) {
  if (!ctx.bot.bienvenue) return;
  const salon = ctx.salonTexte(ctx.bot.bienvenue.salon);
  if (salon) await salon.send(messageBienvenue(ctx, membre));
}

module.exports = {
  nom: 'bienvenue',
  accueillir,

  commandes: [
    new SlashCommandBuilder().setName('bienvenue').setDescription('Voir le message d\'arrivée (visible par toi seul)')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  ],

  evenements: {
    async [Events.GuildMemberAdd](ctx, membre) {
      if (membre.guild.id !== ctx.guild.id || membre.user.bot) return;
      // Avec la vérification, l'accueil attend que le code soit bon
      // (pas de « bienvenue » pour un robot qui ne passera jamais)
      if (ctx.bot.verification) return;
      await accueillir(ctx, membre);
    },
  },

  /** @param {any} i @param {import('../contexte').Contexte} ctx */
  async commande(i, ctx) {
    if (!ctx.bot.bienvenue) return repondre(i, 'Aucun message d\'arrivée : ajoute la section `bienvenue` dans serveur.yaml.');
    const apercu = messageBienvenue(ctx, i.member);
    return repondre(i, { ...apercu, content: `*Aperçu (un GIF différent à chaque arrivée) :*\n${apercu.content}` });
  },
};
