// @ts-check
// Boutons de rôles dans {#roles} : équipe (une seule), accès spoilers,
// leaks (avec confirmation) et notifications.

const { ButtonBuilder, ButtonStyle } = require('discord.js');
const { separerEmoji } = require('../../config');
const { repondre, rangee } = require('../contexte');

/** Construit les messages du panneau (un par groupe de rôles). */
function messagesPanneau(ctx) {
  const r = ctx.bot.rolesAChoisir;
  const lien = (cle) => {
    const s = ctx.salon(cle);
    return s ? `<#${s.id}>` : `#${cle}`;
  };
  const bouton = (nomRole, style) => {
    const role = ctx.role(nomRole);
    if (!role) return null;
    const { emoji, nom } = separerEmoji(nomRole);
    const b = new ButtonBuilder().setCustomId(`roles:r:${role.id}`).setLabel(nom).setStyle(style);
    if (emoji) b.setEmoji(emoji);
    return b;
  };
  const ligne = (boutons) => rangee(...boutons.filter(Boolean));

  const messages = [];
  if (r.equipes.length) {
    messages.push({
      embeds: [ctx.embed()
        .setTitle('🦸 Choisis ton équipe')
        .setDescription(`Une seule équipe à la fois : clique sur une autre pour changer, ou reclique sur la tienne pour la quitter.\n\nTon équipe colore ton pseudo et t'ouvre son **QG privé**.`)],
      components: [ligne(r.equipes.map((n) => bouton(n, ButtonStyle.Primary)))],
    });
  }
  const spoilers = [...r.spoilers.map((n) => bouton(n, ButtonStyle.Secondary)), r.leaks ? bouton(r.leaks, ButtonStyle.Danger) : null].filter(Boolean);
  if (spoilers.length) {
    const lignes = [
      'Prends un rôle **« À jour »** seulement si tu as vu ou lu **tout ce qui est sorti** :',
      ...r.spoilers.map((n) => `• **${n}**`),
      '',
      `Il t'ouvre la ⚠️ **ZONE SPOILERS** : ${lien('discussion-spoilers')}, les théories et le salon de ton sujet. Il veut dire *« je suis à jour : on peut m'en parler librement et me mentionner »*. Il ne t'expose **pas** aux leaks.`,
    ];
    if (r.leaks) {
      lignes.push('', `**${r.leaks}** : les infos non officielles sur ce qui n'est **pas encore sorti** (tournages, fuites, rumeurs). À ne prendre que si tu veux vraiment tout savoir avant tout le monde.`);
    }
    messages.push({
      embeds: [ctx.embed().setColor(0xE67E22).setTitle('⚠️ Spoilers et leaks').setDescription(lignes.join('\n'))],
      components: [ligne(spoilers)],
    });
  }
  if (r.notifications.length) {
    messages.push({
      embeds: [ctx.embed().setColor(0x3498DB).setTitle('🔔 Notifications')
        .setDescription('Choisis ce pour quoi tu veux être mentionné. Reclique pour retirer.')],
      components: [ligne(r.notifications.map((n) => bouton(n, ButtonStyle.Secondary)))],
    });
  }
  return messages;
}

/**
 * Poste ou met à jour une série de messages du bot dans un salon,
 * en réutilisant ceux déjà postés (identifiants gardés dans les données).
 * @param {import('../contexte').Contexte} ctx
 */
async function publierPanneau(ctx, cleEtat, salon, messages) {
  const anciens = (ctx.db.lireEtat(cleEtat) || []);
  const existants = [];
  for (const id of anciens) {
    const m = await salon.messages.fetch(id).catch(() => null);
    if (m) existants.push(m);
  }
  if (existants.length !== messages.length) {
    // Le nombre a changé : on repart de zéro, en nettoyant les messages du bot
    const recents = await salon.messages.fetch({ limit: 50 }).catch(() => null);
    if (recents) for (const m of recents.filter((x) => x.author.id === ctx.client.user.id).values()) await m.delete().catch(() => {});
    const ids = [];
    for (const m of messages) ids.push((await salon.send({ allowedMentions: { parse: [] }, ...m })).id);
    ctx.db.ecrireEtat(cleEtat, ids);
    return 'postés';
  }
  for (let i = 0; i < messages.length; i++) await existants[i].edit(messages[i]);
  return 'à jour';
}

module.exports = {
  nom: 'roles',
  prefixe: 'roles',
  messagesPanneau,
  publierPanneau,

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    const salon = ctx.salonTexte(ctx.bot.rolesAChoisir.salon);
    if (!salon) return console.error('  [roles] salon des rôles introuvable : lance npm run construire.');
    const etat = await publierPanneau(ctx, 'panneau-roles', salon, messagesPanneau(ctx));
    console.log(`  Boutons de rôles ${etat} dans #${salon.name}.`);
  },

  /** @param {any} i @param {import('../contexte').Contexte} ctx */
  async interaction(i, ctx) {
    const [, action, roleId] = i.customId.split(':');
    const r = ctx.bot.rolesAChoisir;
    const membre = /** @type {import('discord.js').GuildMember} */ (i.member);
    const autorises = [...r.equipes, ...r.spoilers, ...r.notifications, r.leaks].filter(Boolean);

    if (action === 'leaksok') {
      const role = ctx.role(r.leaks);
      if (!role) return repondre(i, '❌ Rôle introuvable.');
      await membre.roles.add(role, 'Choix des rôles');
      return i.update({ content: `🕵️ C'est fait : tu as **${role.name}**. Le fil des leaks t'est ouvert. Retire-le quand tu veux en recliquant sur le bouton.`, components: [] });
    }
    if (action !== 'r') return;

    const role = ctx.guild.roles.cache.get(roleId);
    if (!role || !autorises.includes(role.name)) return repondre(i, '❌ Ce rôle n\'est plus proposé.');

    if (membre.roles.cache.has(role.id)) {
      await membre.roles.remove(role, 'Choix des rôles');
      return repondre(i, `➖ Tu n'as plus le rôle **${role.name}**.`);
    }

    // Leaks : on confirme d'abord, c'est le seul rôle qui peut gâcher la surprise
    if (role.name === r.leaks) {
      return repondre(i, {
        content: `🕵️ **Sûr ?** Le fil des leaks montre des infos sur ce qui n'est **pas encore sorti**. Impossible d'oublier ce que tu auras lu !`,
        components: [rangee(
          new ButtonBuilder().setCustomId('roles:leaksok').setLabel('Oui, montre-moi les leaks').setEmoji('🕵️').setStyle(ButtonStyle.Danger),
        )],
      });
    }

    // Équipe : une seule à la fois
    if (r.equipes.includes(role.name)) {
      const autres = membre.roles.cache.filter((x) => r.equipes.includes(x.name) && x.id !== role.id);
      if (autres.size) await membre.roles.remove([...autres.values()], 'Changement d\'équipe');
      await membre.roles.add(role, 'Choix des rôles');
      return repondre(i, `✅ Bienvenue chez les **${role.name}** !${autres.size ? ` (tu as quitté ${[...autres.values()].map((x) => x.name).join(', ')})` : ''}`);
    }

    await membre.roles.add(role, 'Choix des rôles');
    const extra = r.spoilers.includes(role.name) ? ' La zone spoilers t\'est ouverte.' : '';
    return repondre(i, `✅ Tu as maintenant le rôle **${role.name}**.${extra}`);
  },
};
