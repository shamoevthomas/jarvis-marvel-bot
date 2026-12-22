// @ts-check
// Commandes de modération (visibles seulement par ceux qui ont la permission).
// Chaque sanction est gardée dans le casier du membre, notée dans les logs
// et envoyée en message privé à la personne.

const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { repondre, non } = require('../contexte');
const { lireDuree, ecrireDuree, horodatage } = require('../temps');

const P = PermissionFlagsBits;
const MAX_EXCLUSION = 28 * 86400000;
const NOMS = {
  avertissement: '⚠️ Avertissement', exclusion: '🔇 Exclusion temporaire', fin_exclusion: '🔊 Fin d\'exclusion',
  expulsion: '👢 Expulsion', bannissement: '🔨 Bannissement', debannissement: '🕊️ Débannissement',
};
const COULEURS = { avertissement: 0xF1C40F, exclusion: 0xE67E22, fin_exclusion: 0x2ECC71, expulsion: 0xE74C3C, bannissement: 0x992D22, debannissement: 0x2ECC71 };

/** Vérifie qu'on peut sanctionner cette personne. Renvoie un message d'erreur ou null. */
function verifierCible(ctx, i, cible, capacite) {
  if (!cible) return 'Ce membre n\'est pas sur le serveur.';
  if (cible.id === i.user.id) return 'Tu ne peux pas te sanctionner toi-même.';
  if (cible.id === ctx.client.user.id) return 'Je ne vais pas me sanctionner moi-même 😅';
  if (cible.id === ctx.guild.ownerId) return 'Impossible de sanctionner le propriétaire du serveur.';
  const auteur = i.member;
  if (auteur.id !== ctx.guild.ownerId && cible.roles.highest.position >= auteur.roles.highest.position) return 'Ce membre a un rôle égal ou supérieur au tien.';
  if (capacite && !cible[capacite]) return 'Je n\'ai pas le droit de faire ça sur ce membre (son rôle est au-dessus du mien ?).';
  return null;
}

/** Enregistre, prévient la personne et note dans les logs. */
async function sanctionner(ctx, i, { type, cible, raison, duree = null }) {
  const info = ctx.db.faire('INSERT INTO sanctions (membre_id, type, raison, auteur_id, duree, date) VALUES (?, ?, ?, ?, ?, ?)',
    cible.id, type, raison, i.user.id, duree, Date.now());
  /** @type {any[]} */
  const champs = [
    { name: 'Membre', value: `<@${cible.id}> (${cible.tag || cible.user?.tag || cible.id})`, inline: true },
    { name: 'Par', value: `<@${i.user.id}>`, inline: true },
  ];
  if (duree) champs.push({ name: 'Durée', value: ecrireDuree(duree), inline: true });
  champs.push({ name: 'Raison', value: raison || '—' });
  await ctx.log({ embeds: [ctx.embed().setColor(COULEURS[type]).setTitle(`${NOMS[type]} · n°${info.lastInsertRowid}`).addFields(champs).setTimestamp()] });
  return Number(info.lastInsertRowid);
}

async function prevenir(ctx, utilisateur, type, raison, duree) {
  const lignes = [`${NOMS[type]} sur **${ctx.guild.name}**.`];
  if (duree) lignes.push(`Durée : ${ecrireDuree(duree)}`);
  lignes.push(`Raison : ${raison || 'non précisée'}`);
  if (type !== 'bannissement' && type !== 'expulsion') lignes.push('', 'Merci de relire les règles du serveur. Une question ? Ouvre un ticket.');
  await utilisateur.send({ content: lignes.join('\n') }).catch(() => {});
}

let minuteur = null;

const membreOpt = (s, desc = 'Le membre') => s.addUserOption((o) => o.setName('membre').setDescription(desc).setRequired(true));
const raisonOpt = (s, requise = false) => s.addStringOption((o) => o.setName('raison').setDescription('Raison').setRequired(requise).setMaxLength(500));

module.exports = {
  nom: 'moderation',

  commandes: [
    raisonOpt(membreOpt(new SlashCommandBuilder().setName('avertir').setDescription('Avertir un membre').setDefaultMemberPermissions(P.ModerateMembers)), true),
    membreOpt(new SlashCommandBuilder().setName('casier').setDescription('Sanctions d\'un membre').setDefaultMemberPermissions(P.ModerateMembers)),
    new SlashCommandBuilder().setName('retirer-sanction').setDescription('Retirer une sanction du casier (son numéro)').setDefaultMemberPermissions(P.ModerateMembers)
      .addIntegerOption((o) => o.setName('numero').setDescription('Numéro de la sanction (voir /casier)').setRequired(true).setMinValue(1)),
    raisonOpt(membreOpt(new SlashCommandBuilder().setName('exclure').setDescription('Exclure temporairement (le membre ne peut plus écrire ni parler)').setDefaultMemberPermissions(P.ModerateMembers))
      .addStringOption((o) => o.setName('duree').setDescription('Ex. : 10m, 2h, 3j (28j max)').setRequired(true))),
    membreOpt(new SlashCommandBuilder().setName('fin-exclusion').setDescription('Lever une exclusion temporaire').setDefaultMemberPermissions(P.ModerateMembers)),
    raisonOpt(membreOpt(new SlashCommandBuilder().setName('expulser').setDescription('Expulser du serveur (il peut revenir)').setDefaultMemberPermissions(P.KickMembers))),
    raisonOpt(membreOpt(new SlashCommandBuilder().setName('bannir').setDescription('Bannir du serveur').setDefaultMemberPermissions(P.BanMembers), 'La personne à bannir'))
      .addStringOption((o) => o.setName('duree').setDescription('Ex. : 7j (vide = définitif)'))
      .addBooleanOption((o) => o.setName('effacer_messages').setDescription('Effacer ses messages des 7 derniers jours')),
    raisonOpt(new SlashCommandBuilder().setName('debannir').setDescription('Lever un bannissement').setDefaultMemberPermissions(P.BanMembers)
      .addStringOption((o) => o.setName('id').setDescription('Identifiant de la personne').setRequired(true))),
    new SlashCommandBuilder().setName('purge').setDescription('Supprimer des messages récents').setDefaultMemberPermissions(P.ManageMessages)
      .addIntegerOption((o) => o.setName('nombre').setDescription('Combien (100 max)').setRequired(true).setMinValue(1).setMaxValue(100))
      .addUserOption((o) => o.setName('membre').setDescription('Seulement les messages de ce membre')),
    raisonOpt(new SlashCommandBuilder().setName('verrouiller').setDescription('Empêcher les membres d\'écrire dans un salon').setDefaultMemberPermissions(P.ManageChannels)
      .addChannelOption((o) => o.setName('salon').setDescription('Le salon (par défaut : celui-ci)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))),
    new SlashCommandBuilder().setName('deverrouiller').setDescription('Rouvrir un salon verrouillé').setDefaultMemberPermissions(P.ManageChannels)
      .addChannelOption((o) => o.setName('salon').setDescription('Le salon (par défaut : celui-ci)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    new SlashCommandBuilder().setName('lent').setDescription('Mode lent : délai entre deux messages').setDefaultMemberPermissions(P.ManageChannels)
      .addIntegerOption((o) => o.setName('secondes').setDescription('0 pour désactiver, 21600 max').setRequired(true).setMinValue(0).setMaxValue(21600))
      .addChannelOption((o) => o.setName('salon').setDescription('Le salon (par défaut : celui-ci)').addChannelTypes(ChannelType.GuildText)),
  ],

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    // Fin des bannissements temporaires
    clearInterval(minuteur);
    const verifier = async () => {
      for (const b of ctx.db.tous('SELECT * FROM bans_temporaires WHERE fin <= ?', Date.now())) {
        await ctx.guild.bans.remove(b.membre_id, 'Fin du bannissement temporaire').catch(() => {});
        ctx.db.faire('DELETE FROM bans_temporaires WHERE membre_id = ?', b.membre_id);
        await ctx.log({ content: `🕊️ Fin du bannissement temporaire de <@${b.membre_id}>.` });
      }
    };
    minuteur = setInterval(() => verifier().catch((e) => console.error('[moderation]', e.message)), 60000);
    await verifier();
  },
  arreter() { clearInterval(minuteur); },

  /** @param {any} i @param {import('../contexte').Contexte} ctx */
  async commande(i, ctx) {
    const nom = i.commandName;
    const raison = i.options.getString('raison') || null;
    const utilisateur = i.options.getUser('membre');
    const cible = utilisateur ? await ctx.guild.members.fetch(utilisateur.id).catch(() => null) : null;

    if (nom === 'avertir') {
      const err = verifierCible(ctx, i, cible, null);
      if (err) return non(i, err);
      const numero = await sanctionner(ctx, i, { type: 'avertissement', cible: utilisateur, raison });
      await prevenir(ctx, utilisateur, 'avertissement', raison);
      const total = ctx.db.un("SELECT COUNT(*) AS n FROM sanctions WHERE membre_id = ? AND type = 'avertissement' AND actif = 1", utilisateur.id).n;
      return repondre(i, `⚠️ <@${utilisateur.id}> a reçu un avertissement (n°${numero}). C'est son **${total}e** avertissement.${total >= 3 ? ' Pense à `/exclure` si ça continue.' : ''}`);
    }

    if (nom === 'casier') {
      const lignes = ctx.db.tous('SELECT * FROM sanctions WHERE membre_id = ? AND actif = 1 ORDER BY date DESC LIMIT 20', utilisateur.id);
      if (!lignes.length) return repondre(i, `✨ <@${utilisateur.id}> n'a aucune sanction.`);
      return repondre(i, {
        embeds: [ctx.embed().setTitle(`📁 Casier de ${utilisateur.tag}`).setDescription(lignes.map((l) =>
          `**n°${l.id}** · ${NOMS[l.type] || l.type}${l.duree ? ` (${ecrireDuree(l.duree)})` : ''} · ${horodatage(l.date, 'd')} · par <@${l.auteur_id}>\n   ${l.raison || '—'}`).join('\n'))],
      });
    }

    if (nom === 'retirer-sanction') {
      const n = i.options.getInteger('numero', true);
      const l = ctx.db.un('SELECT * FROM sanctions WHERE id = ? AND actif = 1', n);
      if (!l) return non(i, `Aucune sanction n°${n}.`);
      ctx.db.faire('UPDATE sanctions SET actif = 0 WHERE id = ?', n);
      await ctx.log({ content: `🧹 <@${i.user.id}> a retiré la sanction n°${n} (${NOMS[l.type] || l.type}) de <@${l.membre_id}>.` });
      return repondre(i, `✅ Sanction n°${n} retirée du casier de <@${l.membre_id}>.`);
    }

    if (nom === 'exclure') {
      const err = verifierCible(ctx, i, cible, 'moderatable');
      if (err) return non(i, err);
      const duree = lireDuree(i.options.getString('duree', true));
      if (!duree || duree > MAX_EXCLUSION) return non(i, 'Durée illisible ou trop longue. Exemples : 10m, 2h, 3j (28j maximum).');
      await cible.timeout(duree, raison || undefined);
      await sanctionner(ctx, i, { type: 'exclusion', cible: utilisateur, raison, duree });
      await prevenir(ctx, utilisateur, 'exclusion', raison, duree);
      return repondre(i, `🔇 <@${utilisateur.id}> est exclu(e) pour ${ecrireDuree(duree)}.`);
    }

    if (nom === 'fin-exclusion') {
      if (!cible) return non(i, 'Ce membre n\'est pas sur le serveur.');
      if (!cible.isCommunicationDisabled()) return non(i, 'Ce membre n\'est pas exclu.');
      await cible.timeout(null, `Levée par ${i.user.tag}`);
      await sanctionner(ctx, i, { type: 'fin_exclusion', cible: utilisateur, raison });
      return repondre(i, `🔊 Exclusion de <@${utilisateur.id}> levée.`);
    }

    if (nom === 'expulser') {
      const err = verifierCible(ctx, i, cible, 'kickable');
      if (err) return non(i, err);
      await prevenir(ctx, utilisateur, 'expulsion', raison);
      await cible.kick(raison || undefined);
      await sanctionner(ctx, i, { type: 'expulsion', cible: utilisateur, raison });
      return repondre(i, `👢 <@${utilisateur.id}> a été expulsé(e).`);
    }

    if (nom === 'bannir') {
      if (cible) {
        const err = verifierCible(ctx, i, cible, 'bannable');
        if (err) return non(i, err);
      }
      const texteDuree = i.options.getString('duree');
      const duree = texteDuree ? lireDuree(texteDuree) : null;
      if (texteDuree && !duree) return non(i, 'Durée illisible. Exemples : 12h, 7j, 2sem. Laisse vide pour un bannissement définitif.');
      await prevenir(ctx, utilisateur, 'bannissement', raison, duree);
      await ctx.guild.bans.create(utilisateur.id, { reason: raison || undefined, deleteMessageSeconds: i.options.getBoolean('effacer_messages') ? 7 * 86400 : 0 });
      if (duree) ctx.db.faire('INSERT OR REPLACE INTO bans_temporaires (membre_id, fin, raison) VALUES (?, ?, ?)', utilisateur.id, Date.now() + duree, raison);
      await sanctionner(ctx, i, { type: 'bannissement', cible: utilisateur, raison, duree });
      return repondre(i, `🔨 <@${utilisateur.id}> est banni(e)${duree ? ` pour ${ecrireDuree(duree)}` : ' définitivement'}.`);
    }

    if (nom === 'debannir') {
      const id = i.options.getString('id', true).replace(/\D/g, '');
      const ban = await ctx.guild.bans.fetch(id).catch(() => null);
      if (!ban) return non(i, 'Cette personne n\'est pas bannie.');
      await ctx.guild.bans.remove(id, raison || `Par ${i.user.tag}`);
      ctx.db.faire('DELETE FROM bans_temporaires WHERE membre_id = ?', id);
      await sanctionner(ctx, i, { type: 'debannissement', cible: ban.user, raison });
      return repondre(i, `🕊️ ${ban.user.tag} n'est plus banni(e).`);
    }

    if (nom === 'purge') {
      const nombre = i.options.getInteger('nombre', true);
      await i.deferReply({ flags: 64 });
      const recents = await i.channel.messages.fetch({ limit: 100 });
      const quatorzeJours = Date.now() - 14 * 86400000 + 60000;
      const cibles = [...recents.values()].filter((m) => (!utilisateur || m.author.id === utilisateur.id) && m.createdTimestamp > quatorzeJours).slice(0, nombre);
      const supprimes = await i.channel.bulkDelete(cibles, true);
      await ctx.log({ content: `🧹 <@${i.user.id}> a supprimé ${supprimes.size} message(s) dans <#${i.channelId}>${utilisateur ? ` (de <@${utilisateur.id}>)` : ''}.` });
      return repondre(i, `🧹 ${supprimes.size} message(s) supprimé(s).${supprimes.size < nombre ? ' (Discord ne permet pas d\'effacer en masse les messages de plus de 14 jours.)' : ''}`);
    }

    if (nom === 'verrouiller' || nom === 'deverrouiller') {
      const salon = i.options.getChannel('salon') || i.channel;
      const tous = ctx.guild.roles.everyone.id;
      const verrous = ctx.db.lireEtat('verrous') || {};
      if (nom === 'verrouiller') {
        if (verrous[salon.id]) return non(i, 'Ce salon est déjà verrouillé.');
        const actuel = salon.permissionOverwrites.cache.get(tous);
        if (actuel && actuel.deny.has(P.SendMessages)) return non(i, 'Ce salon est déjà en lecture seule.');
        // Le staff garde la parole pendant le verrouillage
        const ajoutes = [];
        for (const r of ctx.rolesStaff()) {
          const o = salon.permissionOverwrites.cache.get(r.id);
          if (!o || !o.allow.has(P.SendMessages)) { await salon.permissionOverwrites.edit(r.id, { SendMessages: true }); ajoutes.push(r.id); }
        }
        await salon.permissionOverwrites.edit(tous, { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false });
        verrous[salon.id] = ajoutes;
        ctx.db.ecrireEtat('verrous', verrous);
        await salon.send({ content: `🔒 Salon verrouillé par le staff.${raison ? ` Raison : ${raison}` : ''}` }).catch(() => {});
        await ctx.log({ content: `🔒 <@${i.user.id}> a verrouillé <#${salon.id}>.${raison ? ` Raison : ${raison}` : ''}` });
        return repondre(i, `🔒 <#${salon.id}> verrouillé. \`/deverrouiller\` pour le rouvrir.`);
      }
      if (!verrous[salon.id]) return non(i, 'Ce salon n\'a pas été verrouillé avec /verrouiller.');
      await salon.permissionOverwrites.edit(tous, { SendMessages: null, SendMessagesInThreads: null, CreatePublicThreads: null });
      for (const id of verrous[salon.id]) await salon.permissionOverwrites.edit(id, { SendMessages: null }).catch(() => {});
      delete verrous[salon.id];
      ctx.db.ecrireEtat('verrous', verrous);
      await salon.send({ content: '🔓 Salon rouvert.' }).catch(() => {});
      await ctx.log({ content: `🔓 <@${i.user.id}> a rouvert <#${salon.id}>.` });
      return repondre(i, `🔓 <#${salon.id}> rouvert.`);
    }

    if (nom === 'lent') {
      const salon = i.options.getChannel('salon') || i.channel;
      const s = i.options.getInteger('secondes', true);
      await salon.setRateLimitPerUser(s, `Par ${i.user.tag}`);
      return repondre(i, s ? `🐢 Mode lent dans <#${salon.id}> : un message toutes les ${ecrireDuree(s * 1000)}.` : `🐇 Mode lent désactivé dans <#${salon.id}>.`);
    }
  },
};
