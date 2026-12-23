// @ts-check
// Tickets : un salon privé entre un membre et le staff.
// Panneau dans {#support} → motif → description → salon ticket-0001.
// Fermeture : l'historique part dans le salon des archives, puis le salon est supprimé.

const {
  ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder,
  TextInputStyle, ChannelType, PermissionFlagsBits, SlashCommandBuilder, AttachmentBuilder,
} = require('discord.js');
const { repondre, non, rangee } = require('../contexte');
const { ecrireDuree } = require('../temps');
const { publierPanneau } = require('./roles');

const P = PermissionFlagsBits;
const ACCES_MEMBRE = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];
const ACCES_STAFF = [...ACCES_MEMBRE, P.ManageMessages];

function panneau(ctx) {
  const t = ctx.bot.tickets;
  const menu = new StringSelectMenuBuilder().setCustomId('ticket:motif').setPlaceholder('Choisis le motif de ta demande…')
    .addOptions(t.motifs.map((m, i) => ({
      label: m.nom.slice(0, 100), value: String(i),
      ...(m.description ? { description: m.description.slice(0, 100) } : {}),
      ...(m.emoji ? { emoji: m.emoji } : {}),
    })));
  return [{
    embeds: [ctx.embed().setTitle('🎫 Besoin d\'aide ?')
      .setDescription('Ouvre un **ticket** : un salon privé entre toi et le staff.\n\nChoisis le motif ci-dessous, décris ta demande, et on te répond au plus vite.\n\n*Pas de ticket pour une simple question de spoiler : demande dans le salon concerné.*')],
    components: [rangee(menu)],
  }];
}

const boutonsTicket = (prisPar) => rangee(
  new ButtonBuilder().setCustomId('ticket:prendre').setLabel(prisPar ? 'Pris en charge' : 'Prendre en charge').setEmoji('🙋').setStyle(ButtonStyle.Secondary).setDisabled(Boolean(prisPar)),
  new ButtonBuilder().setCustomId('ticket:fermer').setLabel('Fermer le ticket').setEmoji('🔒').setStyle(ButtonStyle.Danger),
);

/** Tickets encore ouverts d'un membre (en nettoyant ceux dont le salon a disparu). */
function ticketsOuverts(ctx, membreId) {
  const lignes = ctx.db.tous('SELECT * FROM tickets WHERE membre_id = ?', membreId);
  return lignes.filter((l) => {
    if (ctx.guild.channels.cache.has(l.salon_id)) return true;
    ctx.db.faire('DELETE FROM tickets WHERE salon_id = ?', l.salon_id);
    return false;
  });
}

/** Historique complet du salon, en texte. */
async function historique(salon) {
  const tous = [];
  let avant;
  for (let tour = 0; tour < 30; tour++) {
    const lot = await salon.messages.fetch({ limit: 100, ...(avant ? { before: avant } : {}) });
    if (!lot.size) break;
    tous.push(...lot.values());
    avant = lot.last().id;
    if (lot.size < 100) break;
  }
  tous.reverse();
  const date = (t) => new Date(t).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
  return tous.map((m) => {
    const contenu = [m.content, ...m.embeds.map((e) => [e.title, e.description].filter(Boolean).join(' — ')), ...m.attachments.map((a) => `[fichier] ${a.url}`)].filter(Boolean).join('\n    ');
    return `[${date(m.createdTimestamp)}] ${m.author.tag}${m.author.bot ? ' (bot)' : ''} : ${contenu || '(vide)'}`;
  }).join('\n');
}

async function fermer(ctx, salon, ligne, fermePar, raison) {
  const t = ctx.bot.tickets;
  const texte = await historique(salon).catch(() => '(historique indisponible)');
  const fichier = () => new AttachmentBuilder(Buffer.from(`Ticket #${ligne.numero} — ${ligne.motif}\n\n${texte}\n`, 'utf8'), { name: `ticket-${String(ligne.numero).padStart(4, '0')}.txt` });
  const resume = ctx.embed().setTitle(`🔒 Ticket #${ligne.numero} fermé`).addFields(
    { name: 'Membre', value: `<@${ligne.membre_id}>`, inline: true },
    { name: 'Motif', value: ligne.motif || '—', inline: true },
    { name: 'Fermé par', value: `<@${fermePar.id}>`, inline: true },
    { name: 'Pris en charge par', value: ligne.pris_par ? `<@${ligne.pris_par}>` : 'personne', inline: true },
    { name: 'Durée', value: ecrireDuree(Date.now() - ligne.ouvert_le), inline: true },
    { name: 'Raison', value: raison || '—' },
  ).setTimestamp();

  const archives = ctx.salonTexte(t.salonArchives);
  if (archives) await archives.send({ embeds: [resume], files: [fichier()], allowedMentions: { parse: [] } }).catch((e) => console.error('[tickets] archives :', e.message));
  const membre = await ctx.guild.members.fetch(ligne.membre_id).catch(() => null);
  if (membre) await membre.send({ content: `Ton ticket sur **${ctx.guild.name}** est fermé. Voici l'historique, au cas où.`, embeds: [resume], files: [fichier()] }).catch(() => {});

  ctx.db.faire('DELETE FROM tickets WHERE salon_id = ?', salon.id);
  await salon.send({ content: '🔒 Ticket fermé. Ce salon sera supprimé dans 10 secondes.' }).catch(() => {});
  setTimeout(() => salon.delete('Ticket fermé').catch(() => {}), 10000);
}

module.exports = {
  nom: 'tickets',
  prefixe: 'ticket',

  commandes: [
    new SlashCommandBuilder().setName('ticket').setDescription('Gérer le ticket ouvert dans ce salon')
      .setDefaultMemberPermissions(P.ManageMessages)
      .addSubcommand((s) => s.setName('ajouter').setDescription('Ajouter quelqu\'un au ticket')
        .addUserOption((o) => o.setName('membre').setDescription('La personne à ajouter').setRequired(true)))
      .addSubcommand((s) => s.setName('retirer').setDescription('Retirer quelqu\'un du ticket')
        .addUserOption((o) => o.setName('membre').setDescription('La personne à retirer').setRequired(true)))
      .addSubcommand((s) => s.setName('fermer').setDescription('Fermer ce ticket')
        .addStringOption((o) => o.setName('raison').setDescription('Raison (facultatif)'))),
  ],

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    const salon = ctx.salonTexte(ctx.bot.tickets.salon);
    if (!salon) return console.error('  [tickets] salon des tickets introuvable : lance npm run construire.');
    const etat = await publierPanneau(ctx, 'panneau-tickets', salon, panneau(ctx));
    // Oublie les tickets dont le salon a été supprimé pendant que le bot dormait
    for (const l of ctx.db.tous('SELECT salon_id FROM tickets')) {
      if (!ctx.guild.channels.cache.has(l.salon_id)) ctx.db.faire('DELETE FROM tickets WHERE salon_id = ?', l.salon_id);
    }
    console.log(`  Panneau des tickets ${etat} dans #${salon.name}.`);
  },

  /** @param {import('discord.js').ChatInputCommandInteraction} i @param {import('../contexte').Contexte} ctx */
  async commande(i, ctx) {
    const ligne = ctx.db.un('SELECT * FROM tickets WHERE salon_id = ?', i.channelId);
    if (!ligne) return non(i, 'Cette commande s\'utilise dans un salon de ticket.');
    const salon = /** @type {import('discord.js').TextChannel} */ (i.channel);
    const sous = i.options.getSubcommand();
    if (sous === 'fermer') {
      await repondre(i, '🔒 Fermeture du ticket…', { publique: true });
      return fermer(ctx, salon, ligne, i.user, i.options.getString('raison'));
    }
    const cible = i.options.getUser('membre', true);
    if (sous === 'ajouter') {
      await salon.permissionOverwrites.edit(cible.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true });
      return repondre(i, `➕ <@${cible.id}> a été ajouté au ticket.`, { publique: true });
    }
    if (cible.id === ligne.membre_id) return non(i, 'Impossible de retirer la personne qui a ouvert le ticket.');
    await salon.permissionOverwrites.delete(cible.id);
    return repondre(i, `➖ <@${cible.id}> a été retiré du ticket.`, { publique: true });
  },

  /** @param {any} i @param {import('../contexte').Contexte} ctx */
  async interaction(i, ctx) {
    const t = ctx.bot.tickets;
    const [, action, arg] = i.customId.split(':');

    if (action === 'motif') {
      const index = Number(i.values[0]);
      const motif = t.motifs[index];
      if (!motif) return non(i, 'Ce motif n\'existe plus.');
      const ouverts = ticketsOuverts(ctx, i.user.id);
      if (ouverts.length >= t.maxParMembre) {
        return non(i, `Tu as déjà ${ouverts.length} ticket(s) ouvert(s) : ${ouverts.map((o) => `<#${o.salon_id}>`).join(', ')}. Termine-les avant d'en ouvrir un autre.`);
      }
      const modal = new ModalBuilder().setCustomId(`ticket:ouvrir:${index}`).setTitle(`${motif.emoji || '🎫'} ${motif.nom}`.slice(0, 45))
        .addComponents(rangee(
          new TextInputBuilder().setCustomId('texte').setLabel('Décris ta demande').setStyle(TextInputStyle.Paragraph)
            .setMinLength(10).setMaxLength(1000).setRequired(true),
        ));
      await i.showModal(modal);
      // Remet le menu à zéro pour pouvoir rechoisir le même motif plus tard
      await i.message.edit(panneau(ctx)[0]).catch(() => {});
      return;
    }

    if (action === 'ouvrir') {
      const motif = t.motifs[Number(arg)];
      if (!motif) return non(i, 'Ce motif n\'existe plus.');
      if (ticketsOuverts(ctx, i.user.id).length >= t.maxParMembre) return non(i, 'Tu as déjà trop de tickets ouverts.');
      await i.deferReply({ flags: 64 });
      const panneauSalon = ctx.salon(t.salon);
      const numero = (ctx.db.lireEtat('ticket-compteur') || 0) + 1;
      ctx.db.ecrireEtat('ticket-compteur', numero);
      const staff = ctx.rolesStaff();
      const aPrevenir = ctx.rolesStaffAPrevenir();
      const salon = await ctx.guild.channels.create({
        name: `ticket-${String(numero).padStart(4, '0')}`,
        type: ChannelType.GuildText,
        parent: panneauSalon ? panneauSalon.parentId : null,
        topic: `Ticket #${numero} · ${motif.nom} · ${i.user.tag} (${i.user.id})`,
        permissionOverwrites: [
          { id: ctx.guild.roles.everyone.id, deny: [P.ViewChannel] },
          { id: ctx.client.user.id, allow: [...ACCES_STAFF, P.ManageChannels] },
          { id: i.user.id, allow: ACCES_MEMBRE },
          ...staff.map((r) => ({ id: r.id, allow: ACCES_STAFF })),
        ],
        reason: `Ticket ouvert par ${i.user.tag}`,
      });
      ctx.db.faire('INSERT INTO tickets (salon_id, numero, membre_id, motif, ouvert_le) VALUES (?, ?, ?, ?, ?)',
        salon.id, numero, i.user.id, `${motif.emoji ? `${motif.emoji} ` : ''}${motif.nom}`, Date.now());
      const description = i.fields.getTextInputValue('texte');
      const accueil = await salon.send({
        content: `<@${i.user.id}> ${aPrevenir.map((r) => `<@&${r.id}>`).join(' ')}`,
        embeds: [ctx.embed().setTitle(`${motif.emoji || '🎫'} Ticket #${numero} · ${motif.nom}`)
          .setDescription(`${description}\n\n*Un membre du staff va te répondre ici. Tu peux ajouter des captures d'écran.*`)
          .setFooter({ text: `Ouvert par ${i.user.tag}` }).setTimestamp()],
        components: [boutonsTicket(null)],
        allowedMentions: { users: [i.user.id], roles: aPrevenir.map((r) => r.id) },
      });
      await accueil.pin().catch(() => {});
      return repondre(i, `✅ Ton ticket est ouvert : <#${salon.id}>`);
    }

    const ligne = ctx.db.un('SELECT * FROM tickets WHERE salon_id = ?', i.channelId);
    if (!ligne) return non(i, 'Ce ticket n\'existe plus.');

    if (action === 'prendre') {
      if (!ctx.estStaff(i.member)) return non(i, 'Réservé au staff.');
      ctx.db.faire('UPDATE tickets SET pris_par = ? WHERE salon_id = ?', i.user.id, i.channelId);
      await i.update({ components: [boutonsTicket(i.user.id)] });
      return i.channel.send({ content: `🙋 <@${i.user.id}> prend en charge ce ticket.`, allowedMentions: { parse: [] } });
    }

    if (action === 'fermer') {
      return i.showModal(new ModalBuilder().setCustomId('ticket:confirmer').setTitle('Fermer le ticket')
        .addComponents(rangee(
          new TextInputBuilder().setCustomId('raison').setLabel('Raison (facultatif)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(200),
        )));
    }

    if (action === 'confirmer') {
      await i.reply({ content: '🔒 Fermeture du ticket…', allowedMentions: { parse: [] } });
      return fermer(ctx, i.channel, ligne, i.user, i.fields.getTextInputValue('raison'));
    }
  },
};
