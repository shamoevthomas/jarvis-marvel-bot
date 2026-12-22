// @ts-check
// Commandes en plus :
//   /annonce (staff)        annonce mise en forme, avec mention du rôle
//   /sondage (staff)        sondage Discord natif
//   /concours (staff)       tirage au sort avec bouton « Participer »
//   /infos membre|serveur   fiche d'un membre (niveau, ancienneté…) ou du serveur
//   /avatar                 photo de profil en grand
//   /role donner|retirer    (staff) donner ou retirer un rôle à un membre

const {
  SlashCommandBuilder, PermissionFlagsBits, ChannelType, ButtonBuilder, ButtonStyle, ModalBuilder,
  TextInputBuilder, TextInputStyle, AttachmentBuilder,
} = require('discord.js');
const { repondre, non, rangee } = require('../contexte');
const { lireDuree, ecrireDuree, horodatage } = require('../temps');
const { niveauMembre } = require('./niveaux');

const P = PermissionFlagsBits;
let minuteur = null;

// ── Concours ───────────────────────────────────────────────────────

function embedConcours(ctx, c, gagnants = null) {
  const participants = JSON.parse(c.participants);
  const fini = c.statut !== 'en_cours';
  const e = ctx.embed().setColor(fini ? 0x7F8C8D : 0xF1C40F).setTitle(`🎉 Concours : ${c.lot}`.slice(0, 256));
  if (!fini) {
    e.setDescription(`Clique sur **Participer** pour tenter ta chance !\n\nFin ${horodatage(c.fin, 'R')} (${horodatage(c.fin)})\n${c.gagnants} gagnant(s) · organisé par <@${c.auteur_id}>`);
  } else {
    e.setDescription(gagnants && gagnants.length
      ? `🏆 **${gagnants.length > 1 ? 'Gagnants' : 'Gagnant'} :** ${gagnants.map((g) => `<@${g}>`).join(', ')}\n\nTerminé ${horodatage(c.fin, 'R')} · organisé par <@${c.auteur_id}>`
      : `Terminé sans participant.\n\nOrganisé par <@${c.auteur_id}>`);
  }
  e.setFooter({ text: `${participants.length} participant(s) · concours n°${c.id}` });
  return e;
}

const boutonConcours = (c, actif = true) => [rangee(new ButtonBuilder().setCustomId(`ex:participer:${c.id}`)
  .setStyle(ButtonStyle.Success).setLabel('Participer').setEmoji('🎉').setDisabled(!actif))];

/** Tire au sort `n` personnes parmi la liste (sans remise). */
function tirer(liste, n) {
  const copie = [...liste];
  for (let k = copie.length - 1; k > 0; k--) {
    const j = Math.floor(Math.random() * (k + 1));
    [copie[k], copie[j]] = [copie[j], copie[k]];
  }
  return copie.slice(0, n);
}

async function messageConcours(ctx, c) {
  const salon = /** @type {any} */ (ctx.guild.channels.cache.get(c.salon_id));
  return salon && c.message_id ? salon.messages.fetch(c.message_id).catch(() => null) : null;
}

/** Termine un concours : tirage, message mis à jour, gagnants annoncés. */
async function terminerConcours(ctx, c) {
  const pris = ctx.db.faire("UPDATE concours SET statut = 'termine', fin = ? WHERE id = ? AND statut = 'en_cours'", Math.min(Date.now(), c.fin), c.id);
  if (!pris.changes) return null;
  const maj = ctx.db.un('SELECT * FROM concours WHERE id = ?', c.id);
  // Seuls les membres encore sur le serveur peuvent gagner
  const presents = JSON.parse(maj.participants).filter((id) => ctx.guild.members.cache.has(id));
  const gagnants = tirer(presents, maj.gagnants);
  const msg = await messageConcours(ctx, maj);
  if (msg) {
    await msg.edit({ embeds: [embedConcours(ctx, maj, gagnants)], components: boutonConcours(maj, false) }).catch(() => {});
    await msg.reply({
      content: gagnants.length
        ? `🎉 Bravo ${gagnants.map((g) => `<@${g}>`).join(', ')} : tu remportes **${maj.lot}** ! Contacte le staff pour récupérer ton lot.`
        : `Personne n'a participé au concours **${maj.lot}**.`,
      allowedMentions: { users: gagnants },
    }).catch(() => {});
  }
  return gagnants;
}

async function verifierConcours(ctx) {
  for (const c of ctx.db.tous("SELECT * FROM concours WHERE statut = 'en_cours' AND fin <= ?", Date.now())) {
    await terminerConcours(ctx, c).catch((e) => console.error('[concours]', e.message));
  }
}

// ── Fiches ─────────────────────────────────────────────────────────

const jours = (t) => Math.floor((Date.now() - t) / 86400000);

module.exports = {
  nom: 'extras',
  prefixe: 'ex',

  commandes: [
    new SlashCommandBuilder().setName('annonce').setDescription('Publier une annonce mise en forme (staff)')
      .setDefaultMemberPermissions(P.ManageMessages)
      .addChannelOption((o) => o.setName('salon').setDescription('Où la publier (le salon des annonces par défaut)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addBooleanOption((o) => o.setName('mentionner').setDescription('Mentionner le rôle des annonces (oui par défaut)'))
      .addAttachmentOption((o) => o.setName('image').setDescription('Une image à afficher sous l\'annonce')),
    new SlashCommandBuilder().setName('sondage').setDescription('Lancer un sondage (staff)')
      .setDefaultMemberPermissions(P.ManageMessages)
      .addStringOption((o) => o.setName('question').setDescription('Ex. : Meilleur film de la phase 3 ?').setRequired(true).setMaxLength(300))
      .addStringOption((o) => o.setName('choix').setDescription('Les réponses séparées par ; (2 à 10). Ex. : Endgame ; Infinity War ; Civil War').setRequired(true))
      .addIntegerOption((o) => o.setName('heures').setDescription('Durée en heures (24 par défaut, 768 au plus)').setMinValue(1).setMaxValue(768))
      .addBooleanOption((o) => o.setName('plusieurs').setDescription('Autoriser plusieurs réponses')),
    new SlashCommandBuilder().setName('concours').setDescription('Concours et tirages au sort (staff)')
      .setDefaultMemberPermissions(P.ManageGuild)
      .addSubcommand((s) => s.setName('lancer').setDescription('Lancer un concours')
        .addStringOption((o) => o.setName('lot').setDescription('Ce qu\'on gagne. Ex. : Funko Pop Wanda').setRequired(true).setMaxLength(200))
        .addStringOption((o) => o.setName('duree').setDescription('Ex. : 2h, 3j, 1sem').setRequired(true))
        .addIntegerOption((o) => o.setName('gagnants').setDescription('Nombre de gagnants (1 par défaut)').setMinValue(1).setMaxValue(20))
        .addChannelOption((o) => o.setName('salon').setDescription('Où le publier (ici par défaut)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
      .addSubcommand((s) => s.setName('terminer').setDescription('Terminer un concours maintenant')
        .addIntegerOption((o) => o.setName('numero').setDescription('Numéro du concours (en bas du message)').setRequired(true)))
      .addSubcommand((s) => s.setName('retirer').setDescription('Tirer de nouveaux gagnants pour un concours terminé')
        .addIntegerOption((o) => o.setName('numero').setDescription('Numéro du concours').setRequired(true))),
    new SlashCommandBuilder().setName('infos').setDescription('Fiche d\'un membre ou du serveur')
      .addSubcommand((s) => s.setName('membre').setDescription('Fiche d\'un membre')
        .addUserOption((o) => o.setName('membre').setDescription('Toi par défaut')))
      .addSubcommand((s) => s.setName('serveur').setDescription('Fiche du serveur')),
    new SlashCommandBuilder().setName('avatar').setDescription('Voir une photo de profil en grand')
      .addUserOption((o) => o.setName('membre').setDescription('Toi par défaut')),
    new SlashCommandBuilder().setName('role').setDescription('Donner ou retirer un rôle (staff)')
      .setDefaultMemberPermissions(P.ManageRoles)
      .addSubcommand((s) => s.setName('donner').setDescription('Donner un rôle')
        .addUserOption((o) => o.setName('membre').setDescription('Le membre').setRequired(true))
        .addRoleOption((o) => o.setName('role').setDescription('Le rôle').setRequired(true)))
      .addSubcommand((s) => s.setName('retirer').setDescription('Retirer un rôle')
        .addUserOption((o) => o.setName('membre').setDescription('Le membre').setRequired(true))
        .addRoleOption((o) => o.setName('role').setDescription('Le rôle').setRequired(true))),
  ],

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    clearInterval(minuteur);
    minuteur = setInterval(() => verifierConcours(ctx).catch((e) => console.error('[concours]', e)), 30000);
    await verifierConcours(ctx);
  },
  arreter() { clearInterval(minuteur); },

  /** @param {import('discord.js').ChatInputCommandInteraction} i @param {import('../contexte').Contexte} ctx */
  async commande(i, ctx) {
    const nom = i.commandName;

    if (nom === 'annonce') {
      const salon = i.options.getChannel('salon') || ctx.salon(ctx.bot.annonces.salon);
      if (!salon) return non(i, 'Aucun salon d\'annonces trouvé : choisis un `salon`.');
      const image = i.options.getAttachment('image');
      const mentionner = i.options.getBoolean('mentionner') !== false ? 1 : 0;
      // Le texte se tape dans un formulaire (plusieurs lignes possibles)
      ctx.db.ecrireEtat(`annonce:${i.user.id}`, { salon: salon.id, mentionner, image: image ? image.url : null });
      return i.showModal(new ModalBuilder().setCustomId('ex:annonce').setTitle('📢 Nouvelle annonce').addComponents(
        rangee(new TextInputBuilder().setCustomId('titre').setLabel('Titre').setStyle(TextInputStyle.Short).setMaxLength(256).setRequired(true)),
        rangee(new TextInputBuilder().setCustomId('texte').setLabel('Message').setStyle(TextInputStyle.Paragraph).setMaxLength(4000).setRequired(true)
          .setPlaceholder('Le texte de l\'annonce (gras **comme ça**, liens, emojis…)')),
      ));
    }

    if (nom === 'sondage') {
      const choix = i.options.getString('choix', true).split(/[;\n]/).map((c) => c.trim()).filter(Boolean);
      if (choix.length < 2 || choix.length > 10) return non(i, 'Il faut entre 2 et 10 réponses, séparées par des points-virgules.');
      if (choix.some((c) => c.length > 55)) return non(i, 'Chaque réponse doit faire 55 caractères au plus.');
      await /** @type {any} */ (i.channel).send({
        poll: {
          question: { text: i.options.getString('question', true) },
          answers: choix.map((text) => ({ text })),
          duration: i.options.getInteger('heures') || 24,
          allowMultiselect: Boolean(i.options.getBoolean('plusieurs')),
        },
      });
      return repondre(i, '✅ Sondage lancé.');
    }

    if (nom === 'concours') {
      const sous = i.options.getSubcommand();
      if (sous === 'lancer') {
        const duree = lireDuree(i.options.getString('duree', true));
        if (!duree || duree < 60000 || duree > 60 * 86400000) return non(i, 'Durée illisible ou hors limites (de 1 minute à 60 jours). Ex. : 2h, 3j, 1sem.');
        const salon = /** @type {any} */ (i.options.getChannel('salon') || i.channel);
        const info = ctx.db.faire('INSERT INTO concours (salon_id, lot, gagnants, fin, auteur_id) VALUES (?, ?, ?, ?, ?)',
          salon.id, i.options.getString('lot', true), i.options.getInteger('gagnants') || 1, Date.now() + duree, i.user.id);
        const c = ctx.db.un('SELECT * FROM concours WHERE id = ?', Number(info.lastInsertRowid));
        const msg = await salon.send({ embeds: [embedConcours(ctx, c)], components: boutonConcours(c) });
        ctx.db.faire('UPDATE concours SET message_id = ? WHERE id = ?', msg.id, c.id);
        return repondre(i, `✅ Concours n°${c.id} lancé dans <#${salon.id}> pour ${ecrireDuree(duree)}.`);
      }
      const c = ctx.db.un('SELECT * FROM concours WHERE id = ?', i.options.getInteger('numero', true));
      if (!c) return non(i, 'Aucun concours avec ce numéro.');
      if (sous === 'terminer') {
        if (c.statut !== 'en_cours') return non(i, 'Ce concours est déjà terminé.');
        await i.deferReply({ flags: 64 });
        const g = await terminerConcours(ctx, c);
        return repondre(i, g && g.length ? `✅ Terminé. Gagnant(s) : ${g.map((x) => `<@${x}>`).join(', ')}` : '✅ Terminé (aucun participant).');
      }
      // retirer : nouveau tirage parmi les participants
      if (c.statut === 'en_cours') return non(i, 'Ce concours n\'est pas encore terminé.');
      const presents = JSON.parse(c.participants).filter((id) => ctx.guild.members.cache.has(id));
      const g = tirer(presents, c.gagnants);
      if (!g.length) return non(i, 'Personne à tirer au sort.');
      const msg = await messageConcours(ctx, c);
      const texte = `🔁 Nouveau tirage pour **${c.lot}** : bravo ${g.map((x) => `<@${x}>`).join(', ')} !`;
      if (msg) await msg.reply({ content: texte, allowedMentions: { users: g } });
      return repondre(i, msg ? '✅ Nouveau tirage annoncé.' : texte);
    }

    if (nom === 'infos') {
      if (i.options.getSubcommand() === 'serveur') {
        const g = ctx.guild;
        const salons = g.channels.cache;
        const humains = g.members.cache.filter((m) => !m.user.bot).size;
        const e = ctx.embed().setTitle(g.name).setThumbnail(g.iconURL({ size: 256 }))
          .addFields(
            { name: 'Membres', value: `${humains} (+ ${g.memberCount - humains} bot)`, inline: true },
            { name: 'Créé', value: horodatage(g.createdTimestamp, 'D'), inline: true },
            { name: 'Propriétaire', value: `<@${g.ownerId}>`, inline: true },
            { name: 'Salons', value: `${salons.filter((s) => s.type === ChannelType.GuildText || s.type === ChannelType.GuildAnnouncement).size} écrits · ${salons.filter((s) => s.type === ChannelType.GuildVoice).size} vocaux`, inline: true },
            { name: 'Rôles', value: String(g.roles.cache.size - 1), inline: true },
            { name: 'Boosts', value: `${g.premiumSubscriptionCount || 0} (niveau ${g.premiumTier})`, inline: true },
          );
        return repondre(i, { embeds: [e] });
      }
      const u = i.options.getUser('membre') || i.user;
      const m = await ctx.guild.members.fetch(u.id).catch(() => null);
      const ligne = ctx.db.membre(u.id);
      const e = ctx.embed().setAuthor({ name: u.tag, iconURL: u.displayAvatarURL() }).setThumbnail(u.displayAvatarURL({ size: 256 }))
        .addFields(
          { name: 'Compte créé', value: `${horodatage(u.createdTimestamp, 'D')} (${jours(u.createdTimestamp)} j)`, inline: true },
          { name: 'Arrivé ici', value: m && m.joinedTimestamp ? `${horodatage(m.joinedTimestamp, 'D')} (${jours(m.joinedTimestamp)} j)` : '—', inline: true },
          { name: 'Niveau', value: `${niveauMembre(ctx, u.id)} · ${ligne.xp} XP`, inline: true },
          { name: 'Messages', value: String(ligne.messages), inline: true },
          { name: 'Vocal', value: ecrireDuree(ligne.minutes_vocal * 60000), inline: true },
        );
      if (m) {
        const roles = m.roles.cache.filter((r) => r.id !== ctx.guild.id).sort((a, b) => b.position - a.position).map((r) => `<@&${r.id}>`);
        e.addFields({ name: `Rôles (${roles.length})`, value: roles.join(' ').slice(0, 1024) || '—' });
        if (m.displayColor) e.setColor(m.displayColor);
      }
      if (ctx.estStaff(/** @type {any} */ (i.member))) {
        const n = ctx.db.un('SELECT COUNT(*) AS n FROM sanctions WHERE membre_id = ?', u.id).n;
        e.setFooter({ text: `🛡️ ${n} sanction(s) au casier · /casier pour le détail` });
      }
      return repondre(i, { embeds: [e] });
    }

    if (nom === 'avatar') {
      const u = i.options.getUser('membre') || i.user;
      const m = await ctx.guild.members.fetch(u.id).catch(() => null);
      const url = (m || u).displayAvatarURL({ size: 1024 });
      return repondre(i, {
        embeds: [ctx.embed().setTitle(`Photo de ${m ? m.displayName : u.username}`).setImage(url)],
        components: [rangee(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel('Ouvrir en grand'))],
      }, { publique: true });
    }

    if (nom === 'role') {
      const role = /** @type {any} */ (i.options.getRole('role', true));
      const m = await ctx.guild.members.fetch(i.options.getUser('membre', true).id).catch(() => null);
      if (!m) return non(i, 'Ce membre n\'est pas sur le serveur.');
      const moi = /** @type {any} */ (i.member);
      if (role.managed || role.id === ctx.guild.id) return non(i, 'Ce rôle est géré automatiquement par Discord.');
      if (!ctx.guild.members.me || role.position >= ctx.guild.members.me.roles.highest.position) return non(i, 'Ce rôle est au-dessus du mien : je ne peux pas le gérer.');
      if (moi.id !== ctx.guild.ownerId && role.position >= moi.roles.highest.position) return non(i, 'Ce rôle est au-dessus du tien.');
      const donner = i.options.getSubcommand() === 'donner';
      if (donner === m.roles.cache.has(role.id)) return non(i, `${m.displayName} ${donner ? 'a déjà' : 'n\'a pas'} ce rôle.`);
      await (donner ? m.roles.add(role, `Par ${i.user.tag}`) : m.roles.remove(role, `Par ${i.user.tag}`));
      await ctx.log({ content: `🎭 <@${i.user.id}> a ${donner ? 'donné' : 'retiré'} <@&${role.id}> ${donner ? 'à' : 'à'} <@${m.id}>.` });
      return repondre(i, `✅ Rôle <@&${role.id}> ${donner ? 'donné à' : 'retiré à'} <@${m.id}>.`);
    }
  },

  /** @param {any} i @param {import('../contexte').Contexte} ctx */
  async interaction(i, ctx) {
    const [, action, arg] = i.customId.split(':');

    if (action === 'participer') {
      const c = ctx.db.un('SELECT * FROM concours WHERE id = ?', Number(arg));
      if (!c || c.statut !== 'en_cours' || c.fin <= Date.now()) return non(i, 'Ce concours est terminé.');
      const participants = JSON.parse(c.participants);
      const deja = participants.includes(i.user.id);
      const liste = deja ? participants.filter((x) => x !== i.user.id) : [...participants, i.user.id];
      ctx.db.faire('UPDATE concours SET participants = ? WHERE id = ?', JSON.stringify(liste), c.id);
      await i.message.edit({ embeds: [embedConcours(ctx, { ...c, participants: JSON.stringify(liste) })] }).catch(() => {});
      return repondre(i, deja ? 'Tu ne participes plus. (Reclique pour revenir.)' : `🎉 C'est noté, tu participes ! Tirage ${horodatage(c.fin, 'R')}. (Reclique pour te retirer.)`);
    }

    if (action === 'annonce') {
      const brouillon = ctx.db.lireEtat(`annonce:${i.user.id}`);
      const salon = brouillon ? ctx.salonTexte(brouillon.salon) || /** @type {any} */ (ctx.guild.channels.cache.get(brouillon.salon)) : null;
      if (!salon) return non(i, 'Salon introuvable, relance `/annonce`.');
      const role = brouillon.mentionner ? ctx.role(ctx.bot.annonces.roleAMentionner) : null;
      const e = ctx.embed().setTitle(i.fields.getTextInputValue('titre')).setDescription(i.fields.getTextInputValue('texte'))
        .setFooter({ text: `Annonce de ${i.member.displayName}`, iconURL: i.user.displayAvatarURL() }).setTimestamp();
      // L'image est renvoyée avec le message (les liens de pièces jointes Discord expirent)
      const fichiers = [];
      if (brouillon.image) {
        const rep = await fetch(brouillon.image).catch(() => null);
        if (rep && rep.ok) {
          const nomImage = `annonce.${(new URL(brouillon.image).pathname.split('.').pop() || 'png').toLowerCase()}`;
          fichiers.push(new AttachmentBuilder(Buffer.from(await rep.arrayBuffer()), { name: nomImage }));
          e.setImage(`attachment://${nomImage}`);
        }
      }
      const msg = await salon.send({ content: role ? `<@&${role.id}>` : '', embeds: [e], files: fichiers, allowedMentions: { roles: role ? [role.id] : [] } });
      ctx.db.ecrireEtat(`annonce:${i.user.id}`, null);
      if (salon.type === ChannelType.GuildAnnouncement) await msg.crosspost().catch(() => {});
      return repondre(i, `✅ Annonce publiée : ${msg.url}`);
    }
  },
};
