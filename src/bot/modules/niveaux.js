// @ts-check
// Niveaux : de l'XP pour chaque message (une fois par minute) et chaque
// minute passée en vocal à plusieurs. Des rôles récompensent les paliers.
// Commandes : /niveau, /classement, /xp (staff).

const { SlashCommandBuilder, PermissionFlagsBits, Events, ChannelType, AttachmentBuilder } = require('discord.js');
const { repondre, non } = require('../contexte');
const { carteLevelUp, carteProfil } = require('../carte');

/** XP pour passer du niveau n au niveau n+1 (courbe classique des bots de niveaux). */
const coutNiveau = (n) => 5 * n * n + 50 * n + 100;
/** XP totale pour atteindre le niveau n. */
function xpPourNiveau(n) {
  let total = 0;
  for (let k = 0; k < n; k++) total += coutNiveau(k);
  return total;
}
function niveauDe(xp) {
  let n = 0;
  while (xp >= xpPourNiveau(n + 1)) n++;
  return n;
}

/** @param {import('../contexte').Contexte} ctx */
const niveauMembre = (ctx, id) => niveauDe(ctx.db.membre(id).xp);

/**
 * Donne le rôle du plus haut palier atteint et retire les autres paliers.
 * @param {import('../contexte').Contexte} ctx
 * @param {import('discord.js').GuildMember} membre
 */
async function synchroniserRoles(ctx, membre, niveau) {
  const paliers = ctx.bot.niveaux.recompenses;
  const vise = [...paliers].reverse().find((p) => p.niveau <= niveau);
  const aRetirer = paliers.filter((p) => p !== vise).map((p) => ctx.role(p.role)).filter((r) => r && membre.roles.cache.has(r.id));
  if (aRetirer.length) await membre.roles.remove(aRetirer, 'Niveaux').catch(() => {});
  const role = vise ? ctx.role(vise.role) : null;
  if (role && !membre.roles.cache.has(role.id)) {
    await membre.roles.add(role, 'Niveaux').catch((e) => console.error('[niveaux] rôle :', e.message));
    return role;
  }
  return null;
}

/** Après un gain d'XP : annonce le passage de niveau et met les rôles à jour. */
async function apresGain(ctx, membre, avant, apres) {
  const nAvant = niveauDe(avant); const nApres = niveauDe(apres);
  if (nApres === nAvant) return;
  const nouveauRole = await synchroniserRoles(ctx, membre, nApres);
  if (nApres < nAvant) return;
  const salon = ctx.salonTexte(ctx.bot.niveaux.salonAnnonces);
  if (!salon) return;
  const lignes = [`🆙 Bravo <@${membre.id}>, tu passes au **niveau ${nApres}** !`];
  if (nouveauRole) lignes.push(`🎖️ Nouveau rôle : **${nouveauRole.name}**`);
  const wp = ctx.bot.watchParties.niveauMinimum;
  const debloque = nAvant < wp && nApres >= wp;
  if (debloque) {
    const panneau = ctx.salon(ctx.bot.watchParties.salonPanneau);
    lignes.push(`🍿 Tu peux maintenant organiser tes **watch parties**${panneau ? ` depuis <#${panneau.id}>` : ''} !`);
  }
  const image = await carteLevelUp({
    pseudo: membre.displayName,
    avatarUrl: membre.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true }),
    niveau: nApres,
    role: nouveauRole ? nouveauRole.name : null,
    debloque: debloque ? 'Watch parties débloquées' : null,
  }).catch((e) => { console.error('[niveaux] image :', e.message); return null; });
  await salon.send({
    content: lignes.join('\n'),
    files: image ? [new AttachmentBuilder(image, { name: `niveau-${nApres}.gif` })] : [],
    allowedMentions: { users: [membre.id] },
  }).catch(() => {});
}

/** @param {import('../contexte').Contexte} ctx */
function donnerXp(ctx, membre, xp, compteurs = {}) {
  const avant = ctx.db.membre(membre.id).xp;
  const ligne = ctx.db.ajouterXp(membre.id, xp, compteurs);
  return apresGain(ctx, membre, avant, Number(ligne.xp));
}

let minuteur = null;

module.exports = {
  nom: 'niveaux',
  niveauDe, xpPourNiveau, coutNiveau, niveauMembre, donnerXp,

  commandes: [
    new SlashCommandBuilder().setName('niveau').setDescription('Voir ton niveau (ou celui d\'un membre)')
      .addUserOption((o) => o.setName('membre').setDescription('Le membre à regarder')),
    new SlashCommandBuilder().setName('classement').setDescription('Les membres les plus actifs du serveur'),
    new SlashCommandBuilder().setName('xp').setDescription('Modifier l\'XP d\'un membre (staff)')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addSubcommand((s) => s.setName('donner').setDescription('Ajouter de l\'XP')
        .addUserOption((o) => o.setName('membre').setDescription('Le membre').setRequired(true))
        .addIntegerOption((o) => o.setName('xp').setDescription('Quantité').setRequired(true).setMinValue(1).setMaxValue(1000000)))
      .addSubcommand((s) => s.setName('retirer').setDescription('Retirer de l\'XP')
        .addUserOption((o) => o.setName('membre').setDescription('Le membre').setRequired(true))
        .addIntegerOption((o) => o.setName('xp').setDescription('Quantité').setRequired(true).setMinValue(1).setMaxValue(1000000)))
      .addSubcommand((s) => s.setName('niveau').setDescription('Mettre un membre à un niveau précis')
        .addUserOption((o) => o.setName('membre').setDescription('Le membre').setRequired(true))
        .addIntegerOption((o) => o.setName('niveau').setDescription('Niveau').setRequired(true).setMinValue(0).setMaxValue(500))),
  ],

  evenements: {
    /** @param {import('../contexte').Contexte} ctx @param {import('discord.js').Message} message */
    async [Events.MessageCreate](ctx, message) {
      if (!message.inGuild() || message.guildId !== ctx.guild.id || message.author.bot || message.system || !message.member) return;
      const n = ctx.bot.niveaux;
      const salonId = message.channel.isThread() ? message.channel.parentId : message.channelId;
      if (n.salonsSansXp.some((cle) => ctx.salon(cle)?.id === salonId)) return;
      const ligne = ctx.db.membre(message.author.id);
      const maintenant = Date.now();
      const assezLong = message.content.trim().length >= 2 || message.attachments.size > 0;
      if (!assezLong || maintenant - ligne.dernier_xp < n.delai * 1000) {
        ctx.db.ajouterXp(message.author.id, 0, { messages: 1 });
        return;
      }
      const xp = n.xpMin + Math.floor(Math.random() * (n.xpMax - n.xpMin + 1));
      await donnerXp(ctx, message.member, xp, { messages: 1, dernierXp: maintenant });
    },

    /** Un membre qui revient retrouve ses rôles de niveau. */
    async [Events.GuildMemberAdd](ctx, membre) {
      if (membre.guild.id !== ctx.guild.id || membre.user.bot) return;
      const niveau = niveauMembre(ctx, membre.id);
      if (niveau > 0) await synchroniserRoles(ctx, membre, niveau);
    },
  },

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    // XP vocal : chaque minute, pour chaque personne en vocal à 2 ou plus
    clearInterval(minuteur);
    minuteur = setInterval(async () => {
      const xp = ctx.bot.niveaux.xpVocal;
      const afk = ctx.guild.afkChannelId;
      for (const salon of ctx.guild.channels.cache.values()) {
        if ((salon.type !== ChannelType.GuildVoice && salon.type !== ChannelType.GuildStageVoice) || salon.id === afk) continue;
        const humains = salon.members.filter((m) => !m.user.bot);
        if (humains.size < 2) continue;
        for (const m of humains.values()) {
          if (m.voice.deaf) continue; // casque coupé : pas d'XP
          await donnerXp(ctx, m, xp, { minutes: 1 }).catch((e) => console.error('[niveaux] vocal :', e.message));
        }
      }
    }, 60000);
  },
  arreter() { clearInterval(minuteur); },

  /** @param {import('discord.js').ChatInputCommandInteraction} i @param {import('../contexte').Contexte} ctx */
  async commande(i, ctx) {
    if (i.commandName === 'niveau') {
      const cible = i.options.getUser('membre') || i.user;
      if (cible.bot) return non(i, 'Les bots n\'ont pas de niveau.');
      const ligne = ctx.db.membre(cible.id);
      const niveau = niveauDe(ligne.xp);
      const debut = xpPourNiveau(niveau); const fin = xpPourNiveau(niveau + 1);
      const rang = ctx.db.un('SELECT COUNT(*) AS n FROM membres WHERE xp > ?', ligne.xp).n + 1;
      const prochain = ctx.bot.niveaux.recompenses.find((p) => p.niveau > niveau);
      const membre = await ctx.guild.members.fetch(cible.id).catch(() => null);
      const wp = ctx.bot.watchParties.niveauMinimum;
      await i.deferReply();
      const image = await carteProfil({
        pseudo: membre ? membre.displayName : cible.username,
        avatarUrl: (membre || cible).displayAvatarURL({ extension: 'png', size: 256, forceStatic: true }),
        niveau, rang,
        xpDansNiveau: ligne.xp - debut, xpNiveau: fin - debut, xpTotale: ligne.xp,
        messages: ligne.messages, minutesVocal: ligne.minutes_vocal,
        prochain: niveau < wp ? `Watch parties débloquées au niveau ${wp}` : prochain ? `Prochain rôle : ${prochain.role} au niveau ${prochain.niveau}` : null,
      });
      return i.editReply({ files: [new AttachmentBuilder(image, { name: 'niveau.png' })] });
    }

    if (i.commandName === 'classement') {
      const top = ctx.db.tous('SELECT * FROM membres WHERE xp > 0 ORDER BY xp DESC LIMIT 10');
      if (!top.length) return repondre(i, 'Personne n\'a encore d\'XP. Lance la discussion !', { publique: true });
      const medailles = ['🥇', '🥈', '🥉'];
      const lignes = top.map((l, k) => `${medailles[k] || `**${k + 1}.**`} <@${l.id}> · niveau **${niveauDe(l.xp)}** · ${l.xp} XP`);
      const moi = ctx.db.membre(i.user.id);
      const rang = ctx.db.un('SELECT COUNT(*) AS n FROM membres WHERE xp > ?', moi.xp).n + 1;
      return repondre(i, {
        embeds: [ctx.embed().setTitle(`🏆 Classement de ${ctx.guild.name}`).setDescription(lignes.join('\n'))
          .setFooter({ text: `Toi : #${rang} · niveau ${niveauDe(moi.xp)} · ${moi.xp} XP` })],
      }, { publique: true });
    }

    // /xp (staff)
    const cible = i.options.getUser('membre', true);
    const membre = await ctx.guild.members.fetch(cible.id).catch(() => null);
    if (!membre || cible.bot) return non(i, 'Membre introuvable.');
    const avant = ctx.db.membre(cible.id).xp;
    const sous = i.options.getSubcommand();
    let apres;
    if (sous === 'niveau') apres = ctx.db.definirXp(cible.id, xpPourNiveau(i.options.getInteger('niveau', true))).xp;
    else apres = ctx.db.ajouterXp(cible.id, (sous === 'retirer' ? -1 : 1) * i.options.getInteger('xp', true)).xp;
    await apresGain(ctx, membre, avant, Number(apres));
    await ctx.log({ content: `🛠️ <@${i.user.id}> a modifié l'XP de <@${cible.id}> : ${avant} → ${apres} (niveau ${niveauDe(apres)})` });
    return repondre(i, `✅ <@${cible.id}> : ${avant} → **${apres} XP** (niveau ${niveauDe(Number(apres))}).`);
  },
};
