// @ts-check
// Watch parties organisées par les membres (dès un certain niveau), en
// discutant avec le bot depuis le menu posté dans le salon des watch parties :
//   1. date et heure → le bot vérifie qu'aucune watch party n'occupe le créneau ;
//   2. film ou série dans la liste Marvel (à jour depuis Wikipédia) ;
//      « autre titre » → demande envoyée au staff, qui valide ou refuse ;
//   3. le bot crée le vocal, l'événement du serveur (Discord) et l'annonce.
// À l'heure : l'événement démarre et les intéressés sont prévenus.
// Après la séance : vocal supprimé dès qu'il est vide, événement terminé.

const {
  SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, ChannelType, PermissionFlagsBits, Events, GuildScheduledEventPrivacyLevel,
  GuildScheduledEventEntityType, GuildScheduledEventStatus,
} = require('discord.js');
const { repondre, non, rangee } = require('../contexte');
const { lireDateHeure, horodatage } = require('../temps');
const { niveauMembre, xpPourNiveau } = require('./niveaux');
const { catalogue } = require('../catalogue');
const { SEPARATEUR } = require('../../outils');

const P = PermissionFlagsBits;
const ACTIVES = "statut IN ('prevue', 'en_cours')";
const RESERVEES = "statut IN ('creation', 'prevue', 'en_cours', 'a_valider')"; // occupent un créneau
const ANNULABLES = "statut IN ('prevue', 'en_cours', 'a_valider')";
const DUREE_BROUILLON = 15 * 60000;

/** Ce que chaque membre est en train de préparer : id → { debut, fin, titre, expire } */
const brouillons = new Map();

const dateCourte = (t) => new Date(t).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ── Règles ─────────────────────────────────────────────────────────

/** Renvoie la raison pour laquelle ce membre ne peut pas créer de watch party, ou null. */
function refus(ctx, membre) {
  const w = ctx.bot.watchParties;
  if (ctx.estStaff(membre)) return null;
  const niveau = niveauMembre(ctx, membre.id);
  if (niveau < w.niveauMinimum) {
    const manque = xpPourNiveau(w.niveauMinimum) - ctx.db.membre(membre.id).xp;
    return `Il faut être **niveau ${w.niveauMinimum}** pour organiser une watch party : tu es niveau ${niveau} (encore ${manque} XP). Discute et viens en vocal pour monter ! \`/niveau\``;
  }
  const n = ctx.db.un(`SELECT COUNT(*) AS n FROM watchparties WHERE hote_id = ? AND ${RESERVEES}`, membre.id).n;
  if (n >= w.maxParMembre) return `Tu as déjà ${n} watch party prévue (ou en attente de validation). Attends qu'elle soit passée, ou annule-la depuis le menu.`;
  return null;
}

/** Watch party qui occupe déjà ce créneau, ou null. */
function conflit(ctx, debut, fin, saufId = -1) {
  return ctx.db.un(`SELECT * FROM watchparties WHERE ${RESERVEES} AND debut < ? AND fin > ? AND id != ? ORDER BY debut LIMIT 1`, fin, debut, saufId) || null;
}

function brouillon(i) {
  const b = brouillons.get(i.user.id);
  if (!b || b.expire < Date.now()) { brouillons.delete(i.user.id); return null; }
  return b;
}

// ── Formulaires ────────────────────────────────────────────────────

const champ = (id, label, style, requis, exemple, max) => rangee(
  new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(requis).setPlaceholder(exemple).setMaxLength(max));

const modalQuand = () => new ModalBuilder().setCustomId('wp:quand').setTitle('🍿 Ta watch party : quand ?').addComponents(
  champ('date', 'Date', TextInputStyle.Short, true, 'Ex. : 27/12, demain, aujourd\'hui', 20),
  champ('heure', 'Heure (heure de Paris)', TextInputStyle.Short, true, 'Ex. : 21h, 20h30', 10),
);

const champsFin = () => [
  champ('plateforme', 'Où le regarder (facultatif)', TextInputStyle.Short, false, 'Ex. : Disney+', 50),
  champ('details', 'Un mot pour les participants (facultatif)', TextInputStyle.Paragraph, false, 'Ex. : on enchaîne avec la scène post-générique et on débriefe !', 400),
];

const modalFinal = (titre) => new ModalBuilder().setCustomId('wp:final').setTitle(`🍿 ${titre}`.slice(0, 45)).addComponents(...champsFin());
const modalAutre = () => new ModalBuilder().setCustomId('wp:propose').setTitle('🍿 Proposer un autre titre').addComponents(
  champ('titre', 'Film ou série', TextInputStyle.Short, true, 'Ex. : Spider-Man: New Generation', 80), ...champsFin());

/** Le choix du film ou de la série : jusqu'à 4 listes + « autre titre ». */
async function messageChoixTitre(ctx, debut) {
  const titres = await catalogue(ctx);
  const menus = [];
  for (const [type, nom, emoji] of [['film', 'Films', '🎬'], ['serie', 'Séries', '📺']]) {
    const liste = titres.filter((t) => t.type === type);
    const paquets = [];
    for (let k = 0; k < liste.length; k += 25) paquets.push(liste.slice(k, k + 25));
    paquets.forEach((p, n) => menus.push({ emoji, nom: `${emoji} ${nom}${paquets.length > 1 ? ` ${n + 1}/${paquets.length}` : ''} : ${p[0].titre} → ${p[p.length - 1].titre}`, titres: p }));
  }
  const rangs = menus.slice(0, 4).map((m, k) => rangee(new StringSelectMenuBuilder().setCustomId(`wp:titre:${k}`).setPlaceholder(m.nom.slice(0, 150))
    .addOptions(m.titres.map((t) => ({
      label: t.titre.slice(0, 100), value: t.titre.slice(0, 100), emoji: m.emoji,
      ...(t.date ? { description: `Sorti en ${new Date(t.date).getFullYear()}` } : {}),
    })))));
  rangs.push(rangee(
    new ButtonBuilder().setCustomId('wp:autre').setStyle(ButtonStyle.Secondary).setLabel('Autre titre (validé par le staff)').setEmoji('✏️'),
    new ButtonBuilder().setCustomId('wp:date').setStyle(ButtonStyle.Secondary).setLabel('Changer la date').setEmoji('📅'),
  ));
  return {
    content: `✅ **Créneau libre** : ${horodatage(debut, 'F')}.\n**Quel film ou quelle série ?** Choisis dans les listes (mises à jour automatiquement), ou propose un autre titre.`,
    components: rangs,
  };
}

// ── Annonce, panneau, validation ───────────────────────────────────

function embedAnnonce(ctx, wp, statut = null) {
  const e = ctx.embed().setColor(statut === 'annulee' ? 0x7F8C8D : 0xE62429)
    .setTitle(`${statut === 'annulee' ? '❌ Annulée · ' : ''}🍿 Watch party : ${wp.titre}`.slice(0, 256))
    .addFields(
      { name: 'Quand', value: `${horodatage(wp.debut)} (${horodatage(wp.debut, 'R')})` },
      { name: 'Où', value: wp.salon_id ? `<#${wp.salon_id}>` : '—', inline: true },
      { name: 'Organisée par', value: `<@${wp.hote_id}>`, inline: true },
    );
  if (wp.plateforme) e.addFields({ name: 'Plateforme', value: wp.plateforme, inline: true });
  if (wp.details) e.setDescription(wp.details);
  e.setFooter({ text: 'Chacun lance le film de son côté (son propre abonnement) et on se synchronise en vocal.' });
  return e;
}

function embedPanneau(ctx) {
  const w = ctx.bot.watchParties;
  const annonces = ctx.salon(w.salonAnnonces);
  const prochaines = ctx.db.tous(`SELECT * FROM watchparties WHERE ${ACTIVES} ORDER BY debut LIMIT 5`);
  return ctx.embed().setTitle('🍿 Watch parties')
    .setDescription([
      'Organise une séance avec la communauté : ouvre le menu ci-dessous → **Créer une watch party**.',
      '',
      '**1.** Choisis la date et l\'heure : je vérifie que le créneau est libre.',
      '**2.** Choisis le film ou la série dans la liste Marvel, ou propose un autre titre (validé par le staff).',
      `**3.** Je crée ton vocal, l'événement du serveur et l'annonce${annonces ? ` dans <#${annonces.id}>` : ''}.`,
      '',
      `🔓 Dès le **niveau ${w.niveauMinimum}** · ${w.maxParMembre} watch party à venir par membre · chacun regarde avec son abonnement, on se synchronise en vocal.`,
    ].join('\n'))
    .addFields({
      name: '📅 Prochaines watch parties',
      value: prochaines.length
        ? prochaines.map((x) => `${x.statut === 'en_cours' ? '🔴 ' : ''}**${x.titre}** · ${horodatage(x.debut)} · <@${x.hote_id}>`).join('\n').slice(0, 1024)
        : 'Aucune pour l\'instant : lance la première !',
    });
}

const composantsPanneau = () => [rangee(new StringSelectMenuBuilder().setCustomId('wp:menu').setPlaceholder('🍿 Que veux-tu faire ?').addOptions(
  { label: 'Créer une watch party', value: 'creer', emoji: '🍿', description: 'Date, heure, film ou série' },
  { label: 'Voir les prochaines', value: 'liste', emoji: '📅' },
  { label: 'Annuler la mienne', value: 'annuler', emoji: '❌' },
))];

/** Poste le menu (ou le met à jour). enBas : le reposte en dernier message du salon. */
async function posterPanneau(ctx, { enBas = false } = {}) {
  const salon = ctx.salonTexte(ctx.bot.watchParties.salonPanneau);
  if (!salon) return;
  const contenu = { embeds: [embedPanneau(ctx)], components: composantsPanneau() };
  const id = ctx.db.lireEtat('wp-panneau');
  const ancien = id ? await salon.messages.fetch(id).catch(() => null) : null;
  if (ancien && !enBas) { await ancien.edit(contenu).catch(() => {}); return; }
  if (ancien) await ancien.delete().catch(() => {});
  const msg = await salon.send(contenu);
  ctx.db.ecrireEtat('wp-panneau', msg.id);
}

/** Prévient l'organisateur en message privé (ou dans le salon s'il les a fermés). */
async function prevenir(ctx, idMembre, texte, { publicSiEchec = false } = {}) {
  const envoye = await ctx.client.users.send(idMembre, { content: texte }).then(() => true).catch(() => false);
  if (!envoye && publicSiEchec) {
    const salon = ctx.salonTexte(ctx.bot.watchParties.salonPanneau);
    if (salon) await salon.send({ content: `<@${idMembre}> ${texte}`, allowedMentions: { users: [idMembre] } }).catch(() => {});
  }
}

/** Met à jour le message de demande dans le salon du staff. */
async function majDemande(ctx, wp, texte, couleur) {
  const salon = ctx.salonTexte(ctx.bot.watchParties.salonValidation);
  const msg = salon && wp.demande_id ? await salon.messages.fetch(wp.demande_id).catch(() => null) : null;
  if (!msg) return;
  const e = msg.embeds[0] ? ctx.embed().setColor(couleur).setTitle(msg.embeds[0].title).setFields(msg.embeds[0].fields) : ctx.embed().setColor(couleur);
  await msg.edit({ content: texte, embeds: [e], components: [], allowedMentions: { parse: [] } }).catch(() => {});
}

// ── Création et fin ────────────────────────────────────────────────

/**
 * Crée le vocal, l'événement du serveur et l'annonce d'une watch party
 * enregistrée avec le statut « creation ». En cas d'échec, rien ne reste.
 */
async function lancer(ctx, id) {
  /** @type {any} */
  let salonCree = null;
  try {
    return await creerTout(ctx, id, (s) => { salonCree = s; });
  } catch (e) {
    if (salonCree) await salonCree.delete('Échec de création de la watch party').catch(() => {});
    ctx.db.faire("UPDATE watchparties SET statut = 'erreur' WHERE id = ?", id);
    throw e;
  }
}

async function creerTout(ctx, id, noterSalon) {
  const w = ctx.bot.watchParties;
  const wp = ctx.db.un('SELECT * FROM watchparties WHERE id = ?', id);
  const hote = await ctx.guild.members.fetch(wp.hote_id).catch(() => null);
  const categorie = /** @type {any} */ (ctx.guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === w.categorie));
  const heritage = categorie ? [...categorie.permissionOverwrites.cache.values()].map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield })) : [];
  const partage = vocalPartage(ctx);
  const salon = partage || await ctx.guild.channels.create({
    name: `🍿 ${wp.titre}`.slice(0, 100),
    type: ChannelType.GuildVoice,
    parent: categorie ? categorie.id : null,
    permissionOverwrites: [...heritage, { id: wp.hote_id, allow: [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.MoveMembers, P.MuteMembers, P.PrioritySpeaker, P.ManageChannels] }],
    reason: `Watch party de ${hote ? hote.user.tag : wp.hote_id}`,
  });
  if (!partage) noterSalon(salon);
  // L'événement apparaît dans la liste « Événements » du serveur, avec le bouton « Intéressé »
  const ev = await ctx.guild.scheduledEvents.create({
    name: `🍿 ${wp.titre}`.slice(0, 100),
    scheduledStartTime: new Date(wp.debut),
    scheduledEndTime: new Date(wp.fin),
    privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
    entityType: GuildScheduledEventEntityType.Voice,
    channel: salon.id,
    description: [`Watch party organisée par ${hote ? hote.displayName : 'un membre'}.`, wp.plateforme && `Plateforme : ${wp.plateforme}.`, wp.details].filter(Boolean).join('\n').slice(0, 1000),
    reason: 'Watch party',
  }).catch((e) => { console.error('[watchparty] événement :', e.message); return null; });
  ctx.db.faire("UPDATE watchparties SET salon_id = ?, event_id = ?, statut = 'prevue' WHERE id = ?", salon.id, ev ? ev.id : null, id);
  const maj = ctx.db.un('SELECT * FROM watchparties WHERE id = ?', id);

  const annonces = ctx.salonTexte(w.salonAnnonces);
  const role = ctx.role(w.roleAMentionner);
  if (annonces) {
    const msg = await annonces.send({
      content: role ? `<@&${role.id}>` : '',
      embeds: [embedAnnonce(ctx, maj)],
      components: ev ? [rangee(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(ev.url).setLabel('Je suis intéressé(e)').setEmoji('🔔'))] : [],
      allowedMentions: { roles: role ? [role.id] : [] },
    }).catch(() => null);
    if (msg) ctx.db.faire('UPDATE watchparties SET message_id = ? WHERE id = ?', msg.id, id);
  }
  await posterPanneau(ctx);
  return { wp: maj, salon, ev };
}

/** Supprime le vocal et clôt l'événement ; met à jour l'annonce et le menu. */
async function terminer(ctx, wp, statut) {
  ctx.db.faire('UPDATE watchparties SET statut = ? WHERE id = ?', statut, wp.id);
  if (wp.statut === 'a_valider') await majDemande(ctx, wp, '↩️ Annulée par l\'organisateur avant validation.', 0x7F8C8D);
  const salon = wp.salon_id ? ctx.guild.channels.cache.get(wp.salon_id) : null;
  if (salon && !estPartage(ctx, salon.id)) await salon.delete(statut === 'annulee' ? 'Watch party annulée' : 'Watch party terminée').catch(() => {});
  const ev = wp.event_id ? await ctx.guild.scheduledEvents.fetch(wp.event_id).catch(() => null) : null;
  if (ev) {
    if (ev.status === GuildScheduledEventStatus.Active) await ev.setStatus(GuildScheduledEventStatus.Completed).catch(() => {});
    else if (ev.status === GuildScheduledEventStatus.Scheduled) await ev.setStatus(GuildScheduledEventStatus.Canceled).catch(() => ev.delete().catch(() => {}));
  }
  if (statut === 'annulee' && wp.message_id) {
    const annonces = ctx.salonTexte(ctx.bot.watchParties.salonAnnonces);
    const msg = annonces ? await annonces.messages.fetch(wp.message_id).catch(() => null) : null;
    if (msg) await msg.edit({ content: '', embeds: [embedAnnonce(ctx, { ...wp, salon_id: null }, statut)], components: [] }).catch(() => {});
  }
  await posterPanneau(ctx);
  await majVocal(ctx);
}

// ── Vocal permanent ────────────────────────────────────────────────

/** Le vocal permanent des watch parties (watch_parties.vocal), ou null. */
function vocalPartage(ctx) {
  const w = ctx.bot.watchParties;
  const s = w.vocal ? ctx.salon(w.vocal) : null;
  return s && s.type === ChannelType.GuildVoice ? /** @type {any} */ (s) : null;
}
const estPartage = (ctx, idSalon) => { const v = vocalPartage(ctx); return Boolean(v && v.id === idSalon); };

/** Le nom que doit porter le vocal maintenant (et la watch party qui l'occupe). */
function nomVoulu(ctx, base, maintenant = Date.now()) {
  const w = ctx.bot.watchParties;
  const v = vocalPartage(ctx);
  const wp = v ? ctx.db.un(`SELECT * FROM watchparties WHERE salon_id = ? AND (statut = 'en_cours' OR (statut = 'prevue' AND debut <= ?)) ORDER BY debut LIMIT 1`, v.id, maintenant + w.renommerAvant * 60000) : null;
  return { wp, nom: wp ? `${base}${SEPARATEUR}${wp.titre}`.slice(0, 100) : base };
}

let renommage = null; let nomDemande = null;
/**
 * Peu avant la séance : « 🍿 Watch party · Titre » et l'organisateur peut gérer le vocal.
 * Après : le nom d'origine. (Discord limite les renommages à 2 par 10 min : un seul à la fois.)
 */
async function majVocal(ctx) {
  const salon = vocalPartage(ctx);
  if (!salon) return;
  const base = ctx.config.trouver(ctx.bot.watchParties.vocal).nom;
  const { wp, nom } = nomVoulu(ctx, base);
  // Droits de l'organisateur pendant sa séance
  const hote = wp ? wp.hote_id : null;
  const avant = ctx.db.lireEtat('wp-vocal-hote') || null;
  if (avant !== hote) {
    if (avant) await salon.permissionOverwrites.delete(avant, 'Fin de la watch party').catch(() => {});
    if (hote) await salon.permissionOverwrites.edit(hote, { MoveMembers: true, MuteMembers: true, PrioritySpeaker: true }, { reason: 'Organisateur de la watch party' }).catch(() => {});
    ctx.db.ecrireEtat('wp-vocal-hote', hote);
  }
  if (salon.name === nom || nomDemande === nom || renommage) return;
  nomDemande = nom;
  renommage = salon.setName(nom, wp ? `Watch party : ${wp.titre}` : 'Fin de la watch party')
    .catch((e) => { nomDemande = null; console.error('[watchparty] renommage du vocal :', e.message); })
    .finally(() => { renommage = null; });
}

const videDepuis = new Map(); // id de watch party → instant où le vocal est devenu vide
let minuteur = null;

/** Tourne chaque minute : démarre et termine les watch parties, expire les demandes. */
async function verifier(ctx) {
  const maintenant = Date.now();
  for (const wp of ctx.db.tous("SELECT * FROM watchparties WHERE statut = 'a_valider' AND debut <= ?", maintenant + 5 * 60000)) {
    ctx.db.faire("UPDATE watchparties SET statut = 'refusee' WHERE id = ?", wp.id);
    await majDemande(ctx, wp, '⌛ Pas validée à temps : la demande a expiré.', 0x7F8C8D);
    await prevenir(ctx, wp.hote_id, `⌛ Ta watch party **${wp.titre}** n'a pas été validée à temps par le staff. Propose un autre créneau quand tu veux !`);
  }
  for (const wp of ctx.db.tous(`SELECT * FROM watchparties WHERE ${ACTIVES}`)) {
    const salon = wp.salon_id ? ctx.guild.channels.cache.get(wp.salon_id) : null;
    if (!salon) { await terminer(ctx, wp, 'annulee'); continue; }

    if (wp.statut === 'prevue' && maintenant >= wp.debut) {
      ctx.db.faire("UPDATE watchparties SET statut = 'en_cours' WHERE id = ?", wp.id);
      const ev = wp.event_id ? await ctx.guild.scheduledEvents.fetch(wp.event_id).catch(() => null) : null;
      let interesses = [];
      if (ev) {
        await ev.setStatus(GuildScheduledEventStatus.Active).catch((e) => console.error('[watchparty] démarrage :', e.message));
        interesses = [...(await ev.fetchSubscribers({ limit: 100 }).catch(() => new Map())).values()].map((s) => s.user.id);
      }
      const ids = [...new Set([wp.hote_id, ...interesses])];
      const discussion = ctx.salonTexte(ctx.bot.watchParties.salonPanneau);
      if (discussion) {
        await discussion.send({
          content: `🍿 **C'est l'heure !** La watch party **${wp.titre}** commence dans <#${salon.id}>.\n${ids.map((id) => `<@${id}>`).join(' ')}`,
          allowedMentions: { users: ids },
        }).catch(() => {});
      }
      await posterPanneau(ctx);
      continue;
    }

    if (wp.statut === 'en_cours') {
      // Vocal permanent : la séance s'arrête à l'heure de fin, même s'il reste du monde
      if (estPartage(ctx, salon.id) && maintenant >= wp.fin) { videDepuis.delete(wp.id); await terminer(ctx, wp, 'terminee'); continue; }
      const vide = /** @type {any} */ (salon).members.filter((m) => !m.user.bot).size === 0;
      if (!vide) { videDepuis.delete(wp.id); continue; }
      if (!videDepuis.has(wp.id)) videDepuis.set(wp.id, maintenant);
      const depuis = maintenant - videDepuis.get(wp.id);
      // Fini : vide après l'heure de fin, ou vide depuis 20 min après le début
      if ((maintenant >= wp.fin && depuis >= 60000) || (maintenant >= wp.debut + 30 * 60000 && depuis >= 20 * 60000)) {
        videDepuis.delete(wp.id);
        await terminer(ctx, wp, 'terminee');
      }
    }
  }
  await majVocal(ctx);
}

/** Watch parties (et demandes) que cette personne peut annuler. */
function annulables(ctx, membre) {
  const toutes = ctx.db.tous(`SELECT * FROM watchparties WHERE ${ANNULABLES} ORDER BY debut`);
  return ctx.estStaff(membre) ? toutes : toutes.filter((w) => w.hote_id === membre.id);
}

function embedListe(ctx) {
  const prochaines = ctx.db.tous(`SELECT * FROM watchparties WHERE ${ACTIVES} ORDER BY debut LIMIT 15`);
  if (!prochaines.length) return null;
  return ctx.embed().setTitle('🍿 Prochaines watch parties').setDescription(prochaines.map((x) =>
    `${x.statut === 'en_cours' ? '🔴 **En cours** · ' : ''}**${x.titre}** · ${horodatage(x.debut)} · par <@${x.hote_id}>${x.salon_id ? ` · <#${x.salon_id}>` : ''}`).join('\n'));
}

async function annuler(ctx, i, wp) {
  await terminer(ctx, wp, 'annulee');
  if (wp.hote_id !== i.user.id) {
    await ctx.log({ content: `🍿 <@${i.user.id}> a annulé la watch party « ${wp.titre} » de <@${wp.hote_id}>.` });
    await prevenir(ctx, wp.hote_id, `❌ Ta watch party **${wp.titre}** (${dateCourte(wp.debut)}) a été annulée par le staff.`);
  }
  return repondre(i, `✅ Watch party **${wp.titre}** annulée.`);
}

/** Ouvre le formulaire de date si le membre en a le droit. */
async function commencer(ctx, i) {
  const raison = refus(ctx, i.member);
  if (raison) return non(i, raison);
  return i.showModal(modalQuand());
}

// Le menu reste en bas du salon : on le reposte après quelques messages
let messagesDepuisPanneau = 0; let repost = null;

module.exports = {
  nom: 'watchparty',
  conflit, nomVoulu, // (pour les tests)
  prefixe: 'wp',

  commandes: [
    new SlashCommandBuilder().setName('watchparty').setDescription('Organiser une watch party')
      .addSubcommand((s) => s.setName('créer').setDescription('Organiser une watch party (film, série…)'))
      .addSubcommand((s) => s.setName('liste').setDescription('Les prochaines watch parties'))
      .addSubcommand((s) => s.setName('annuler').setDescription('Annuler une de tes watch parties')
        .addStringOption((o) => o.setName('laquelle').setDescription('La watch party').setRequired(true).setAutocomplete(true))),
  ],

  evenements: {
    /** Si quelqu'un supprime ou annule l'événement à la main dans Discord */
    async [Events.GuildScheduledEventDelete](ctx, ev) {
      const wp = ctx.db.un(`SELECT * FROM watchparties WHERE event_id = ? AND ${ACTIVES}`, ev.id);
      if (wp) await terminer(ctx, { ...wp, event_id: null }, 'annulee');
    },
    async [Events.GuildScheduledEventUpdate](ctx, avant, ev) {
      if (ev.status !== GuildScheduledEventStatus.Canceled && ev.status !== GuildScheduledEventStatus.Completed) return;
      const wp = ctx.db.un(`SELECT * FROM watchparties WHERE event_id = ? AND ${ACTIVES}`, ev.id);
      if (wp) await terminer(ctx, { ...wp, event_id: null }, ev.status === GuildScheduledEventStatus.Canceled ? 'annulee' : 'terminee');
    },
    async [Events.MessageCreate](ctx, message) {
      const salon = ctx.salon(ctx.bot.watchParties.salonPanneau);
      if (!salon || message.channelId !== salon.id || message.author.bot) return;
      if (++messagesDepuisPanneau < 6 || repost) return;
      repost = setTimeout(() => {
        repost = null; messagesDepuisPanneau = 0;
        posterPanneau(ctx, { enBas: true }).catch((e) => console.error('[watchparty] menu :', e.message));
      }, 20000);
    },
  },

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    clearInterval(minuteur);
    // Une création interrompue par un arrêt du bot ne doit pas bloquer le créneau
    ctx.db.faire("UPDATE watchparties SET statut = 'erreur' WHERE statut = 'creation'");
    minuteur = setInterval(() => verifier(ctx).catch((e) => console.error('[watchparty]', e)), 60000);
    await verifier(ctx);
    // Menu en bas du salon, catalogue prêt
    const salon = ctx.salonTexte(ctx.bot.watchParties.salonPanneau);
    const id = ctx.db.lireEtat('wp-panneau');
    await posterPanneau(ctx, { enBas: Boolean(salon && id && salon.lastMessageId !== id) });
    const titres = await catalogue(ctx);
    console.log(`  Watch parties : menu dans #${salon ? salon.name : '?'}, ${titres.length} films et séries au catalogue.`);
  },
  arreter() { clearInterval(minuteur); clearTimeout(repost); },

  /** @param {import('discord.js').AutocompleteInteraction} i @param {import('../contexte').Contexte} ctx */
  async autocompletion(i, ctx) {
    const tape = i.options.getFocused().toLowerCase();
    const choix = annulables(ctx, i.member).filter((w) => w.titre.toLowerCase().includes(tape)).slice(0, 25)
      .map((w) => ({ name: `${w.titre} · ${dateCourte(w.debut)}${w.statut === 'a_valider' ? ' (en attente)' : ''}`.slice(0, 100), value: String(w.id) }));
    await i.respond(choix);
  },

  /** @param {import('discord.js').ChatInputCommandInteraction} i @param {import('../contexte').Contexte} ctx */
  async commande(i, ctx) {
    const sous = i.options.getSubcommand();
    if (sous === 'liste') {
      const e = embedListe(ctx);
      return repondre(i, e ? { embeds: [e] } : `Aucune watch party prévue. Lance la tienne (dès le niveau ${ctx.bot.watchParties.niveauMinimum}) !`);
    }
    if (sous === 'annuler') {
      const wp = annulables(ctx, i.member).find((x) => String(x.id) === i.options.getString('laquelle', true));
      if (!wp) return non(i, 'Watch party introuvable (ou ce n\'est pas la tienne).');
      return annuler(ctx, i, wp);
    }
    return commencer(ctx, i);
  },

  /** @param {any} i @param {import('../contexte').Contexte} ctx */
  async interaction(i, ctx) {
    const [, action, arg] = i.customId.split(':');
    const w = ctx.bot.watchParties;

    // ── Menu du salon ──
    if (action === 'menu') {
      // Le menu se remet à zéro pour pouvoir rechoisir la même option
      setTimeout(() => i.message.edit({ components: composantsPanneau() }).catch(() => {}), 1000);
      const choix = i.values[0];
      if (choix === 'creer') return commencer(ctx, i);
      if (choix === 'liste') {
        const e = embedListe(ctx);
        return repondre(i, e ? { embeds: [e] } : 'Aucune watch party prévue pour l\'instant : lance la première !');
      }
      const miennes = annulables(ctx, i.member);
      if (!miennes.length) return repondre(i, 'Tu n\'as aucune watch party prévue.');
      return repondre(i, {
        content: 'Laquelle veux-tu annuler ?',
        components: [rangee(new StringSelectMenuBuilder().setCustomId('wp:annuler').setPlaceholder('Choisis la watch party')
          .addOptions(miennes.slice(0, 25).map((x) => ({ label: x.titre.slice(0, 100), value: String(x.id), description: `${dateCourte(x.debut)}${x.statut === 'a_valider' ? ' · en attente de validation' : ''}`.slice(0, 100) }))))],
      });
    }

    if (action === 'annuler') {
      const wp = annulables(ctx, i.member).find((x) => String(x.id) === i.values[0]);
      if (!wp) return non(i, 'Watch party introuvable (déjà annulée ?).');
      return annuler(ctx, i, wp);
    }

    if (action === 'date') return commencer(ctx, i);

    // ── 1. Quand ? ──
    if (action === 'quand') {
      const lu = lireDateHeure(i.fields.getTextInputValue('date'), i.fields.getTextInputValue('heure'));
      if (!lu.ok) return non(i, /** @type {any} */ (lu).erreur);
      const debut = lu.t;
      if (debut < Date.now() + 30 * 60000) return non(i, 'Choisis une heure dans au moins 30 minutes, pour laisser aux autres le temps de s\'organiser.');
      if (debut > Date.now() + w.joursMax * 86400000) return non(i, `Pas plus de ${w.joursMax} jours à l'avance.`);
      const fin = debut + w.dureeHeures * 3600000;
      const occupe = conflit(ctx, debut, fin);
      if (occupe) {
        return repondre(i, {
          content: `⛔ Ce créneau est déjà pris : **${occupe.titre}** ${occupe.statut === 'a_valider' ? '(en attente de validation) ' : ''}de ${horodatage(occupe.debut, 't')} à ${horodatage(occupe.fin, 't')}, le ${horodatage(occupe.debut, 'D')}.\nUne watch party dure ${w.dureeHeures} h : choisis un autre moment.`,
          components: [rangee(new ButtonBuilder().setCustomId('wp:date').setStyle(ButtonStyle.Primary).setLabel('Choisir un autre créneau').setEmoji('📅'))],
        });
      }
      brouillons.set(i.user.id, { debut, fin, titre: null, expire: Date.now() + DUREE_BROUILLON });
      await i.deferReply({ flags: 64 });
      return repondre(i, await messageChoixTitre(ctx, debut));
    }

    // ── 2. Quel titre ? ──
    if (action === 'titre' || action === 'autre') {
      const b = brouillon(i);
      if (!b) return non(i, 'Ta demande a expiré (15 min). Recommence depuis le menu.');
      if (action === 'autre') return i.showModal(modalAutre());
      b.titre = i.values[0];
      return i.showModal(modalFinal(b.titre));
    }

    // ── 3. Création (titre de la liste) ou demande au staff (autre titre) ──
    if (action === 'final' || action === 'propose') {
      const b = brouillon(i);
      if (!b || (action === 'final' && !b.titre)) return non(i, 'Ta demande a expiré (15 min). Recommence depuis le menu.');
      const raison = refus(ctx, i.member);
      if (raison) return non(i, raison);
      const occupe = conflit(ctx, b.debut, b.fin);
      if (occupe) return non(i, `Quelqu'un vient de réserver ce créneau (**${occupe.titre}**). Recommence avec un autre horaire.`);
      const titre = action === 'final' ? b.titre : i.fields.getTextInputValue('titre').trim();
      const plateforme = i.fields.getTextInputValue('plateforme').trim() || null;
      const details = i.fields.getTextInputValue('details').trim() || null;
      // Un titre « autre » qui est en fait dans la liste ne passe pas par le staff
      const connu = (await catalogue(ctx)).find((t) => t.titre.toLowerCase() === titre.toLowerCase());
      const aValider = action === 'propose' && !connu && !ctx.estStaff(i.member);
      await i.deferReply({ flags: 64 });
      const info = ctx.db.faire('INSERT INTO watchparties (hote_id, titre, debut, fin, statut, plateforme, details, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        i.user.id, connu ? connu.titre : titre, b.debut, b.fin, aValider ? 'a_valider' : 'creation', plateforme, details, Date.now());
      const id = Number(info.lastInsertRowid);
      brouillons.delete(i.user.id);

      if (!aValider) {
        const { salon, ev } = await lancer(ctx, id);
        return repondre(i, `✅ Ta watch party **${connu ? connu.titre : titre}** est programmée le ${horodatage(b.debut)} dans <#${salon.id}>.${ev ? ' Elle apparaît dans les **événements du serveur** : les membres peuvent cliquer sur « Intéressé » pour être prévenus.' : ''}\nTu peux gérer ce vocal (nom, limite, déplacer des membres).`);
      }

      const salonStaff = ctx.salonTexte(w.salonValidation);
      const staff = ctx.rolesStaffAPrevenir();
      const demande = salonStaff ? await salonStaff.send({
        content: `${staff.map((r) => `<@&${r.id}>`).join(' ')} Nouvelle watch party à valider (titre hors de la liste Marvel).`,
        embeds: [ctx.embed().setColor(0xF1C40F).setTitle(`🍿 À valider : ${titre}`.slice(0, 256)).addFields(
          { name: 'Quand', value: `${horodatage(b.debut)} (${horodatage(b.debut, 'R')})` },
          { name: 'Organisée par', value: `<@${i.user.id}> · niveau ${niveauMembre(ctx, i.user.id)}`, inline: true },
          { name: 'Plateforme', value: plateforme || '—', inline: true },
          { name: 'Message', value: details || '—' },
        )],
        components: [rangee(
          new ButtonBuilder().setCustomId(`wp:valider:${id}`).setStyle(ButtonStyle.Success).setLabel('Valider').setEmoji('✅'),
          new ButtonBuilder().setCustomId(`wp:refuser:${id}`).setStyle(ButtonStyle.Danger).setLabel('Refuser').setEmoji('✖️'),
        )],
        allowedMentions: { roles: staff.map((r) => r.id) },
      }).catch(() => null) : null;
      if (demande) ctx.db.faire('UPDATE watchparties SET demande_id = ? WHERE id = ?', demande.id, id);
      return repondre(i, `📨 Ta demande pour **${titre}** le ${horodatage(b.debut)} est envoyée au staff, car ce titre n'est pas dans la liste Marvel.\nLe créneau t'est réservé en attendant. **Tu recevras la réponse en message privé** : si c'est validé, je crée le vocal, l'événement et l'annonce automatiquement.`);
    }

    // ── Validation par le staff ──
    if (action === 'valider' || action === 'refuser' || action === 'motif') {
      if (!ctx.estStaff(i.member)) return non(i, 'Seul le staff peut valider ou refuser une watch party.');
      const wp = ctx.db.un("SELECT * FROM watchparties WHERE id = ? AND statut = 'a_valider'", Number(arg));
      if (!wp) return non(i, 'Cette demande a déjà été traitée (ou annulée).');

      if (action === 'refuser') {
        return i.showModal(new ModalBuilder().setCustomId(`wp:motif:${wp.id}`).setTitle('Refuser la watch party').addComponents(
          champ('raison', 'Raison (envoyée à l\'organisateur)', TextInputStyle.Paragraph, false, 'Ex. : hors sujet Marvel, créneau gênant…', 300)));
      }
      if (action === 'motif') {
        const raison = i.fields.getTextInputValue('raison').trim();
        ctx.db.faire("UPDATE watchparties SET statut = 'refusee', valide_par = ? WHERE id = ?", i.user.id, wp.id);
        await majDemande(ctx, wp, `✖️ Refusée par <@${i.user.id}>${raison ? ` : ${raison}` : '.'}`, 0x7F8C8D);
        await prevenir(ctx, wp.hote_id, `✖️ Ta watch party **${wp.titre}** (${dateCourte(wp.debut)}) n'a pas été validée par le staff.${raison ? `\nRaison : ${raison}` : ''}`);
        return repondre(i, `Refusée. <@${wp.hote_id}> est prévenu(e).`);
      }
      // valider
      if (wp.debut < Date.now() + 5 * 60000) {
        ctx.db.faire("UPDATE watchparties SET statut = 'refusee' WHERE id = ?", wp.id);
        await majDemande(ctx, wp, '⌛ Trop tard : l\'heure est passée.', 0x7F8C8D);
        return non(i, 'Trop tard : l\'heure de la watch party est (presque) passée.');
      }
      // Un seul membre du staff peut valider (si deux cliquent en même temps)
      const pris = ctx.db.faire("UPDATE watchparties SET statut = 'creation', valide_par = ? WHERE id = ? AND statut = 'a_valider'", i.user.id, wp.id);
      if (!pris.changes) return non(i, 'Cette demande vient d\'être traitée par quelqu\'un d\'autre.');
      await i.deferUpdate();
      const { salon } = await lancer(ctx, wp.id);
      await majDemande(ctx, wp, `✅ Validée par <@${i.user.id}> · <#${salon.id}>`, 0x2ECC71);
      await prevenir(ctx, wp.hote_id, `✅ Ta watch party **${wp.titre}** est validée ! Rendez-vous le ${dateCourte(wp.debut)} dans <#${salon.id}> : elle est dans les événements du serveur et annoncée à la communauté.`, { publicSiEchec: true });
    }
  },
};
