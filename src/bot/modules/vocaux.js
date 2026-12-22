// @ts-check
// Vocaux perso : rejoindre « ➕ Crée ton vocal » crée un vocal à soi.
// Le panneau posté dans le chat du vocal permet de le régler : privé,
// caché, nom, limite, autoriser/bloquer des membres, transférer.
// Le vocal disparaît quand plus personne n'est dedans.

const {
  ButtonBuilder, ButtonStyle, UserSelectMenuBuilder, ModalBuilder, TextInputBuilder,
  TextInputStyle, ChannelType, PermissionFlagsBits, Events, RateLimitError,
} = require('discord.js');
const { repondre, non, rangee } = require('../contexte');

const P = PermissionFlagsBits;
const DROITS_PROPRIO = { ViewChannel: true, Connect: true, Speak: true, Stream: true, MoveMembers: true, PrioritySpeaker: true };
const DROITS_INVITE = { ViewChannel: true, Connect: true, Speak: true, Stream: true };

const ligneDe = (ctx, salonId) => ctx.db.un('SELECT * FROM vocaux WHERE salon_id = ?', salonId);
const humains = (salon) => salon.members.filter((m) => !m.user.bot);

/**
 * Le rôle qui ouvre les salons à tout le monde : le rôle vérifié s'il y en a
 * un (serveur → role_verifie), sinon @everyone. C'est sur lui qu'on cache
 * ou qu'on ferme un vocal.
 * @param {import('../contexte').Contexte} ctx
 */
function roleAcces(ctx) {
  const verifie = ctx.role(ctx.config.serveur.roleVerifie);
  return verifie ? { id: verifie.id, visible: true } : { id: ctx.guild.roles.everyone.id, visible: null };
}

function etat(ctx, salon, ligne) {
  const tous = salon.permissionOverwrites.cache.get(roleAcces(ctx).id);
  return {
    prive: Boolean(ligne.prive),
    cache: Boolean(tous && tous.deny.has(P.ViewChannel)),
    autorises: salon.permissionOverwrites.cache.filter((o) => o.type === 1 && o.id !== ligne.proprio_id && o.allow.has(P.Connect)).map((o) => o.id),
    bloques: salon.permissionOverwrites.cache.filter((o) => o.type === 1 && o.deny.has(P.Connect)).map((o) => o.id),
  };
}

function panneau(ctx, salon, ligne) {
  const e = etat(ctx, salon, ligne);
  const liste = (ids) => (ids.length ? ids.slice(0, 15).map((id) => `<@${id}>`).join(' ') + (ids.length > 15 ? ` +${ids.length - 15}` : '') : '—');
  const embed = ctx.embed().setTitle('🎛️ Réglages du vocal')
    .setDescription(`Propriétaire : <@${ligne.proprio_id}>\nSeul le propriétaire (ou le staff) peut utiliser ces boutons.`)
    .addFields(
      { name: 'Accès', value: e.prive ? '🔒 Privé : seuls les membres autorisés entrent' : '🔓 Public', inline: true },
      { name: 'Visibilité', value: e.cache ? '🙈 Caché' : '👁️ Visible', inline: true },
      { name: 'Places', value: salon.userLimit ? String(salon.userLimit) : 'illimité', inline: true },
      { name: 'Autorisés', value: liste(e.autorises), inline: true },
      { name: 'Bloqués', value: liste(e.bloques), inline: true },
    );
  const btn = (id, label, emoji, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`vocal:${id}`).setLabel(label).setEmoji(emoji).setStyle(style);
  const choix = (id, texte) => rangee(new UserSelectMenuBuilder().setCustomId(`vocal:${id}`).setPlaceholder(texte).setMinValues(1).setMaxValues(10));
  return {
    embeds: [embed],
    components: [
      rangee(
        e.prive ? btn('prive', 'Rendre public', '🔓', ButtonStyle.Success) : btn('prive', 'Rendre privé', '🔒'),
        e.cache ? btn('cacher', 'Afficher', '👁️') : btn('cacher', 'Cacher', '🙈'),
        btn('renommer', 'Renommer', '✏️'),
        btn('limite', 'Places', '👥'),
      ),
      choix('autoriser', '✅ Autoriser des membres à entrer'),
      choix('bloquer', '🚫 Expulser et bloquer des membres'),
      choix('retirer', '♻️ Retirer une autorisation ou un blocage'),
      rangee(
        btn('reclamer', 'Réclamer', '👑'),
        btn('transferer', 'Transférer', '🎁'),
      ),
    ],
  };
}

async function rafraichirPanneau(ctx, salon) {
  const ligne = ligneDe(ctx, salon.id);
  if (!ligne) return;
  const contenu = panneau(ctx, salon, ligne);
  const msg = ligne.panneau_id ? await salon.messages.fetch(ligne.panneau_id).catch(() => null) : null;
  if (msg) await msg.edit(contenu).catch(() => {});
  else {
    const nouveau = await salon.send({ ...contenu, allowedMentions: { parse: [] } }).catch(() => null);
    if (nouveau) ctx.db.faire('UPDATE vocaux SET panneau_id = ? WHERE salon_id = ?', nouveau.id, salon.id);
  }
}

/** @param {import('../contexte').Contexte} ctx @param {import('discord.js').GuildMember} membre */
async function creerVocal(ctx, membre, createur) {
  // Déjà un vocal à soi ? on y retourne
  const existant = ctx.db.tous('SELECT * FROM vocaux WHERE proprio_id = ?', membre.id).map((l) => ctx.guild.channels.cache.get(l.salon_id)).find(Boolean);
  if (existant) return membre.voice.setChannel(/** @type {any} */ (existant)).catch(() => {});

  const categorie = createur.parent;
  const heritage = categorie ? [...categorie.permissionOverwrites.cache.values()].map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield })) : [];
  const nom = ctx.bot.vocauxPerso.nom.replace(/\{pseudo\}/g, membre.displayName).slice(0, 100);
  const salon = await ctx.guild.channels.create({
    name: nom,
    type: ChannelType.GuildVoice,
    parent: categorie ? categorie.id : null,
    permissionOverwrites: [...heritage, { id: membre.id, allow: [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.MoveMembers, P.PrioritySpeaker] }],
    reason: `Vocal perso de ${membre.user.tag}`,
  });
  ctx.db.faire('INSERT INTO vocaux (salon_id, proprio_id, cree_le) VALUES (?, ?, ?)', salon.id, membre.id, Date.now());
  const deplace = await membre.voice.setChannel(salon).then(() => true).catch(() => false);
  if (!deplace) {
    ctx.db.faire('DELETE FROM vocaux WHERE salon_id = ?', salon.id);
    await salon.delete('Le membre est parti avant la création').catch(() => {});
    return;
  }
  await rafraichirPanneau(ctx, salon);
}

async function supprimerSiVide(ctx, salon) {
  if (!salon || humains(salon).size > 0) return;
  ctx.db.faire('DELETE FROM vocaux WHERE salon_id = ?', salon.id);
  await salon.delete('Vocal perso vide').catch(() => {});
}

const derniereCreation = new Map();

module.exports = {
  nom: 'vocaux',
  prefixe: 'vocal',

  evenements: {
    /** @param {import('../contexte').Contexte} ctx @param {import('discord.js').VoiceState} avant @param {import('discord.js').VoiceState} apres */
    async [Events.VoiceStateUpdate](ctx, avant, apres) {
      if (apres.guild.id !== ctx.guild.id) return;
      const createur = ctx.salon(ctx.bot.vocauxPerso.salonCreateur);
      // Départ d'un vocal perso : on le supprime s'il est vide
      if (avant.channelId && avant.channelId !== apres.channelId && ligneDe(ctx, avant.channelId)) {
        await supprimerSiVide(ctx, avant.channel);
      }
      if (!createur || apres.channelId !== createur.id || !apres.member || apres.member.user.bot) return;
      // Anti-spam : une création toutes les 10 secondes par personne
      const derniere = derniereCreation.get(apres.member.id) || 0;
      if (Date.now() - derniere < 10000) return apres.member.voice.disconnect().catch(() => {});
      derniereCreation.set(apres.member.id, Date.now());
      await creerVocal(ctx, apres.member, createur);
    },

    async [Events.ChannelDelete](ctx, salon) {
      ctx.db.faire('DELETE FROM vocaux WHERE salon_id = ?', salon.id);
    },
  },

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    // Ménage après un redémarrage : vocaux disparus ou vides
    for (const l of ctx.db.tous('SELECT * FROM vocaux')) {
      const salon = ctx.guild.channels.cache.get(l.salon_id);
      if (!salon) ctx.db.faire('DELETE FROM vocaux WHERE salon_id = ?', l.salon_id);
      else await supprimerSiVide(ctx, salon);
    }
    // Ceux qui attendent dans le créateur pendant que le bot était éteint
    const createur = ctx.salon(ctx.bot.vocauxPerso.salonCreateur);
    if (createur) for (const m of /** @type {any} */ (createur).members.values()) if (!m.user.bot) await creerVocal(ctx, m, createur).catch(() => {});
  },

  /** @param {any} i @param {import('../contexte').Contexte} ctx */
  async interaction(i, ctx) {
    const [, action] = i.customId.split(':');
    const ligne = ligneDe(ctx, i.channelId);
    const salon = /** @type {import('discord.js').VoiceChannel} */ (ctx.guild.channels.cache.get(i.channelId));
    if (!ligne || !salon) return non(i, 'Ce vocal n\'existe plus.');
    const estProprio = i.user.id === ligne.proprio_id;
    const membre = /** @type {import('discord.js').GuildMember} */ (i.member);

    if (action === 'reclamer') {
      if (estProprio) return non(i, 'Ce vocal est déjà à toi.');
      if (salon.members.has(ligne.proprio_id)) return non(i, 'Le propriétaire est encore là : demande-lui de te le transférer.');
      if (!salon.members.has(i.user.id)) return non(i, 'Il faut être dans le vocal pour le réclamer.');
      return transferer(i, ctx, salon, ligne, i.user.id);
    }
    if (!estProprio && !ctx.estStaff(membre)) return non(i, `Seul <@${ligne.proprio_id}> peut régler ce vocal. S'il est parti, clique sur 👑 Réclamer.`);

    const acces = roleAcces(ctx);
    const tous = acces.id;
    const e = etat(ctx, salon, ligne);
    const maj = async (message) => {
      await rafraichirPanneau(ctx, salon);
      if (message) return i.replied || i.deferred ? i.followUp({ content: message, flags: 64 }) : repondre(i, message);
    };

    switch (action) {
      case 'prive': {
        if (e.prive) {
          await salon.permissionOverwrites.edit(tous, { Connect: null });
          ctx.db.faire('UPDATE vocaux SET prive = 0 WHERE salon_id = ?', salon.id);
          return maj('🔓 Vocal public : tout le monde peut entrer.');
        }
        // Les personnes déjà présentes gardent l'accès
        for (const m of humains(salon).values()) if (m.id !== ligne.proprio_id) await salon.permissionOverwrites.edit(m.id, DROITS_INVITE);
        await salon.permissionOverwrites.edit(tous, { Connect: false });
        ctx.db.faire('UPDATE vocaux SET prive = 1 WHERE salon_id = ?', salon.id);
        return maj('🔒 Vocal privé : seuls les membres autorisés peuvent entrer. Ajoute-les avec « ✅ Autoriser ».');
      }
      case 'cacher':
        await salon.permissionOverwrites.edit(tous, { ViewChannel: e.cache ? acces.visible : false });
        return maj(e.cache ? '👁️ Le vocal est de nouveau visible.' : '🙈 Vocal caché : seuls les membres autorisés le voient.');

      case 'renommer':
        return i.showModal(new ModalBuilder().setCustomId('vocal:nom').setTitle('Renommer le vocal').addComponents(
          rangee(new TextInputBuilder().setCustomId('nom').setLabel('Nouveau nom').setStyle(TextInputStyle.Short)
            .setMaxLength(100).setRequired(true).setValue(salon.name))));
      case 'nom': {
        const nom = i.fields.getTextInputValue('nom').trim();
        try {
          await salon.setName(nom);
        } catch (err) {
          if (err instanceof RateLimitError) return non(i, `Discord n'autorise que 2 renommages toutes les 10 minutes. Réessaie dans ${Math.ceil(err.timeToReset / 60000)} min.`);
          throw err;
        }
        return maj(`✏️ Vocal renommé en **${nom}**.`);
      }

      case 'limite':
        return i.showModal(new ModalBuilder().setCustomId('vocal:places').setTitle('Nombre de places').addComponents(
          rangee(new TextInputBuilder().setCustomId('places').setLabel('Places (0 = illimité, max 99)').setStyle(TextInputStyle.Short)
            .setMaxLength(2).setRequired(true).setValue(String(salon.userLimit || 0)))));
      case 'places': {
        const n = Number(i.fields.getTextInputValue('places'));
        if (!Number.isInteger(n) || n < 0 || n > 99) return non(i, 'Un nombre entre 0 et 99.');
        await salon.setUserLimit(n);
        return maj(n ? `👥 ${n} places maximum.` : '👥 Places illimitées.');
      }

      case 'autoriser': {
        const ids = i.values.filter((id) => id !== ligne.proprio_id);
        for (const id of ids) await salon.permissionOverwrites.edit(id, DROITS_INVITE);
        await i.deferUpdate();
        return maj(ids.length ? `✅ Autorisé(s) : ${ids.map((id) => `<@${id}>`).join(' ')}` : null);
      }
      case 'bloquer': {
        const ids = i.values.filter((id) => id !== ligne.proprio_id && id !== ctx.client.user.id);
        for (const id of ids) {
          await salon.permissionOverwrites.edit(id, { Connect: false, ViewChannel: false });
          const present = salon.members.get(id);
          if (present) await present.voice.disconnect('Bloqué du vocal perso').catch(() => {});
        }
        await i.deferUpdate();
        return maj(ids.length ? `🚫 Bloqué(s) : ${ids.map((id) => `<@${id}>`).join(' ')}` : null);
      }
      case 'retirer': {
        const ids = i.values.filter((id) => id !== ligne.proprio_id);
        for (const id of ids) await salon.permissionOverwrites.delete(id).catch(() => {});
        await i.deferUpdate();
        return maj(ids.length ? `♻️ Plus d'autorisation ni de blocage pour : ${ids.map((id) => `<@${id}>`).join(' ')}` : null);
      }

      case 'transferer': {
        const presents = humains(salon).filter((m) => m.id !== ligne.proprio_id);
        if (!presents.size) return non(i, 'Personne d\'autre n\'est dans le vocal.');
        return repondre(i, {
          content: 'À qui donner le vocal ? (la personne doit être dedans)',
          components: [rangee(new UserSelectMenuBuilder().setCustomId('vocal:transfert').setPlaceholder('Nouveau propriétaire').setMaxValues(1))],
        });
      }
      case 'transfert': {
        const id = i.values[0];
        if (!salon.members.has(id)) return non(i, 'Cette personne n\'est pas dans le vocal.');
        return transferer(i, ctx, salon, ligne, id);
      }
      default:
    }
  },
};

async function transferer(i, ctx, salon, ligne, nouveauId) {
  const ancien = ligne.proprio_id;
  if (salon.permissionOverwrites.cache.has(ancien)) await salon.permissionOverwrites.edit(ancien, { MoveMembers: null, PrioritySpeaker: null });
  await salon.permissionOverwrites.edit(nouveauId, DROITS_PROPRIO);
  ctx.db.faire('UPDATE vocaux SET proprio_id = ? WHERE salon_id = ?', nouveauId, salon.id);
  await rafraichirPanneau(ctx, salon);
  await salon.send({ content: `👑 <@${nouveauId}> est maintenant propriétaire du vocal.`, allowedMentions: { users: [nouveauId] } }).catch(() => {});
  return i.isMessageComponent() && i.message.flags.has(64) ? i.update({ content: '✅ Vocal transféré.', components: [] }) : repondre(i, '✅ Vocal transféré.');
}
