// @ts-check
// Journal du serveur dans le salon des logs : messages supprimés ou
// modifiés, arrivées et départs.

const { Events } = require('discord.js');
const { horodatage } = require('../temps');

const couper = (t, n) => (t && t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** @param {import('../contexte').Contexte} ctx */
function ignorer(ctx, message) {
  if (!message.guild || message.guild.id !== ctx.guild.id) return true;
  if (message.author && message.author.bot) return true;
  if (ctx.retiresParLeBot.delete(message.id)) return true;
  const logs = ctx.salon(ctx.bot.moderation.salonLogs);
  return Boolean(logs && message.channelId === logs.id);
}

module.exports = {
  nom: 'journal',

  evenements: {
    async [Events.MessageDelete](ctx, message) {
      if (ignorer(ctx, message)) return;
      const contenu = message.partial ? '*(contenu inconnu : message envoyé avant le démarrage du bot)*' : (message.content || '*(sans texte)*');
      const e = ctx.embed().setColor(0xE74C3C).setTitle('🗑️ Message supprimé')
        .setDescription(`**Salon :** <#${message.channelId}>${message.author ? `\n**Auteur :** <@${message.author.id}> (${message.author.tag})` : ''}\n\n${couper(contenu, 3500)}`)
        .setTimestamp();
      if (message.attachments && message.attachments.size) e.addFields({ name: 'Pièces jointes', value: couper(message.attachments.map((a) => a.name).join(', '), 1000) });
      await ctx.log({ embeds: [e] });
    },

    async [Events.MessageBulkDelete](ctx, messages, salon) {
      if (!salon.guild || salon.guild.id !== ctx.guild.id) return;
      await ctx.log({ content: `🧹 ${messages.size} message(s) supprimé(s) d'un coup dans <#${salon.id}>.` });
    },

    async [Events.MessageUpdate](ctx, avant, apres) {
      if (ignorer(ctx, apres) || avant.partial || !apres.content || avant.content === apres.content) return;
      await ctx.log({
        embeds: [ctx.embed().setColor(0x3498DB).setTitle('✏️ Message modifié')
          .setDescription(`**Salon :** <#${apres.channelId}> · [voir le message](${apres.url})\n**Auteur :** <@${apres.author.id}> (${apres.author.tag})`)
          .addFields({ name: 'Avant', value: couper(avant.content || '—', 1024) }, { name: 'Après', value: couper(apres.content, 1024) })
          .setTimestamp()],
      });
    },

    async [Events.GuildMemberAdd](ctx, membre) {
      if (membre.guild.id !== ctx.guild.id) return;
      const age = Date.now() - membre.user.createdTimestamp;
      await ctx.log({
        embeds: [ctx.embed().setColor(0x2ECC71).setTitle('📥 Arrivée')
          .setThumbnail(membre.displayAvatarURL())
          .setDescription(`<@${membre.id}> (${membre.user.tag})\nCompte créé ${horodatage(membre.user.createdTimestamp, 'R')}${age < 7 * 86400000 ? ' · ⚠️ **compte récent**' : ''}\nMembre n°${ctx.guild.memberCount}`)
          .setTimestamp()],
      });
    },

    async [Events.GuildMemberRemove](ctx, membre) {
      if (membre.guild.id !== ctx.guild.id) return;
      const roles = membre.roles ? membre.roles.cache.filter((r) => r.id !== ctx.guild.id).map((r) => r.name) : [];
      await ctx.log({
        embeds: [ctx.embed().setColor(0x95A5A6).setTitle('📤 Départ')
          .setDescription(`<@${membre.id}> (${membre.user ? membre.user.tag : membre.id})${membre.joinedTimestamp ? `\nArrivé(e) ${horodatage(membre.joinedTimestamp, 'R')}` : ''}${roles.length ? `\nRôles : ${couper(roles.join(', '), 900)}` : ''}`)
          .setTimestamp()],
      });
    },
  },
};
