// @ts-check
// Événements Marvel :
//  - le bot surveille la programmation du Grand Rex (avant-premières, séances
//    spéciales, films à l'affiche ou bientôt) et annonce ce qui parle de Marvel ;
//    le staff reçoit une copie avec un bouton « Créer l'événement Discord » ;
//  - /evenement créer : le staff crée un événement (en vocal ou dans un lieu réel) ;
//  - un événement créé directement dans Discord est annoncé lui aussi.

const {
  SlashCommandBuilder, PermissionFlagsBits, Events, ChannelType, ButtonBuilder, ButtonStyle, ModalBuilder,
  TextInputBuilder, TextInputStyle, GuildScheduledEventPrivacyLevel, GuildScheduledEventEntityType, GuildScheduledEventStatus,
} = require('discord.js');
const { repondre, non, rangee } = require('../contexte');
const { lireDateHeure, lireDuree, horodatage, instantParis, aujourdhuiParis } = require('../temps');
const { contientMot } = require('./news');

const AGENT = 'Mozilla/5.0 (compatible; MarvelFRDiscordBot/1.0)';
const SITE = 'https://www.legrandrex.com';
const MAX_PAR_TOUR = 5;
const DUREE_PAR_DEFAUT = 3 * 3600000;

// ── Lecture du site du Grand Rex ───────────────────────────────────

const entites = (t) => String(t || '')
  .replace(/&#(\d+);/g, (x, n) => String.fromCharCode(Number(n)))
  .replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&');
const sansBalises = (t) => entites(String(t || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const extraire = (re, bloc) => sansBalises((re.exec(bloc) || [])[1]);

const PETITS_MOTS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'et', 'à', 'au', 'aux', 'en', 'of', 'the', 'and', 'd', 'l']);
/** « SPIDER-MAN: BRAND NEW DAY » → « Spider-Man: Brand New Day » */
function titreJoli(t) {
  if (t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/[\p{L}\p{N}]+/gu, (mot, pos) => (pos > 0 && PETITS_MOTS.has(mot) ? mot : mot[0].toUpperCase() + mot.slice(1)));
}

/** « 25/11/2026 », « du 09 au 10/01/2027 », « du 30/12 au 02/01/2027 » → premier jour */
function lireDateRex(texte) {
  const t = String(texte || '');
  let m = /du\s+(\d{1,2})(?:\/(\d{1,2}))?(?:\/(\d{4}))?\s+au\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(t);
  if (m) {
    const mois = Number(m[2] || m[5]);
    let annee = Number(m[3] || m[6]);
    if (!m[3] && m[2] && Number(m[2]) > Number(m[5])) annee -= 1; // à cheval sur deux années
    return { jour: Number(m[1]), mois, annee };
  }
  m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  return m ? { jour: Number(m[1]), mois: Number(m[2]), annee: Number(m[3]) } : null;
}

/** « Le Grand Rex » → « au Grand Rex », « La Cigale » → « à la Cigale » */
const au = (nom) => String(nom).replace(/^Le /, 'au ').replace(/^La /, 'à la ').replace(/^Les /, 'aux ').replace(/^(?!au |à la |aux )/, 'à ');

const RUBRIQUES = { affiche: 'À l\'affiche', 'avant-premieres': 'Avant-premières et séances spéciales', prochainement: 'Prochainement', 'jeune-public': 'Jeune public', evenement: 'Événement' };

/** Les cartes (films, événements) d'une page du Grand Rex. */
function lireCartesRex(html, page) {
  // Rubriques de la page cinéma ; sur la page des événements, les rails sont des mois
  const rails = [...html.matchAll(/id="rail-([\w-]+)"/g)].filter((m) => m[1] in RUBRIQUES).map((m) => ({ pos: m.index, nom: m[1] }));
  const parDefaut = /\/evenement/.test(page) ? 'evenement' : 'affiche';
  const cartes = [];
  for (const m of html.matchAll(/<article class="carte[^"]*"[^>]*>([\s\S]*?)<\/article>/g)) {
    const bloc = m[1];
    const lien = /href="([^"]+)"/.exec(bloc);
    if (!lien) continue;
    const chemin = lien[1].split('?')[0];
    const rail = rails.filter((r) => r.pos < m.index).pop();
    const dateTexte = extraire(/<span class="carte__date">([\s\S]*?)<\/span>/, bloc);
    const img = /<img[^>]+src="([^"]+)"/.exec(bloc);
    cartes.push({
      id: chemin.replace(/^\/+|\/+$/g, '').replace(/\//g, '-'),
      url: new URL(chemin, SITE).href,
      titre: titreJoli(extraire(/<span class="carte__libelle">([\s\S]*?)<\/span>/, bloc)),
      categorie: extraire(/<span class="carte__categorie">([\s\S]*?)<\/span>/, bloc),
      dateTexte,
      date: lireDateRex(dateTexte),
      image: img ? new URL(img[1], SITE).href : null,
      seances: [...bloc.matchAll(/<span class="carte__seances"[^>]*>([\s\S]*?)<\/span>/g)].map((s) => sansBalises(s[1])),
      rubrique: rail ? rail.nom : parDefaut,
    });
  }
  return cartes;
}

/** Les cartes Marvel de toutes les pages d'une source (une seule fois chacune). */
async function lireGrandRex(source) {
  const parId = new Map();
  for (const page of source.pages) {
    const rep = await fetch(page, { headers: { 'User-Agent': AGENT, Accept: 'text/html' }, signal: AbortSignal.timeout(30000) });
    if (!rep.ok) throw new Error(`${page} a répondu ${rep.status}`);
    for (const c of lireCartesRex(await rep.text(), page)) {
      if (!c.titre || !contientMot(c.titre, source.mots)) continue;
      const deja = parId.get(c.id);
      // Une avant-première ou un événement passe avant « à l'affiche »
      if (!deja || deja.rubrique === 'affiche') parId.set(c.id, c);
    }
  }
  return [...parId.values()];
}

const debutCarte = (c, heure = 20, minute = 0) => (c.date ? instantParis(c.date.annee, c.date.mois, c.date.jour, heure, minute) : null);
const estAVenir = (c) => {
  if (!c.date) return false;
  const auj = aujourdhuiParis();
  return debutCarte(c, 23, 59) >= instantParis(auj.annee, auj.mois, auj.jour, 0, 0);
};
/** Une carte vaut la peine d'être annoncée : à l'affiche, ou datée dans le futur. */
const interessante = (c) => c.rubrique === 'affiche' || estAVenir(c);

// ── Annonces ───────────────────────────────────────────────────────

function embedRex(ctx, c, source) {
  const e = ctx.embed().setTitle(`🎟️ ${c.titre}`.slice(0, 256)).setURL(c.url).setFooter({ text: `Source : ${source.nom} · legrandrex.com` });
  const lignes = [];
  if (c.rubrique === 'affiche') {
    lignes.push(`🎬 **À l'affiche ${au(source.nom)}**${c.dateTexte ? ` depuis le ${c.dateTexte}` : ''}.`);
    if (c.seances.length) lignes.push('', '**Séances du jour**', ...c.seances.map((s) => `• ${s}`));
  } else if (c.rubrique === 'prochainement') {
    lignes.push(`📅 **Bientôt ${au(source.nom)}** : sortie le ${c.dateTexte}.`);
  } else {
    lignes.push(`✨ **${c.categorie || RUBRIQUES[c.rubrique] || 'Événement'}** ${au(source.nom)}`, `📅 ${c.dateTexte}`);
  }
  e.setDescription(lignes.join('\n'));
  if (source.lieu) e.addFields({ name: 'Où', value: source.lieu });
  if (c.image) e.setThumbnail(c.image);
  return e;
}

/** Annonce les nouveautés Marvel des sources ; renvoie le nombre de messages postés. */
async function tour(ctx) {
  const ev = ctx.bot.evenements;
  const salon = ctx.salonTexte(ev.salon);
  if (!salon) return 0;
  const role = ctx.role(ev.roleAMentionner);
  const staff = ctx.salonTexte(ev.salonStaff || ctx.bot.watchParties.salonValidation);
  let postes = 0;
  for (const source of ev.sources) {
    let cartes;
    try {
      cartes = await lireGrandRex(source);
    } catch (e) {
      console.error(`[evenements] ${source.nom} :`, e.message);
      continue;
    }
    for (const c of cartes) {
      const cle = `rex:${c.id}`;
      if (!interessante(c) || ctx.db.un('SELECT 1 FROM news_vues WHERE cle = ?', cle)) continue;
      if (postes >= MAX_PAR_TOUR) break;
      const msg = await salon.send({
        content: role ? `<@&${role.id}>` : '',
        embeds: [embedRex(ctx, c, source)],
        components: [rangee(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(c.url).setLabel('Voir et réserver').setEmoji('🎟️'))],
        allowedMentions: { roles: role ? [role.id] : [] },
      }).catch((e) => { console.error('[evenements] envoi :', e.message); return null; });
      if (!msg) continue;
      ctx.db.faire('INSERT OR REPLACE INTO news_vues (cle, titre, salon, poste, vu_le) VALUES (?, ?, ?, 1, ?)', cle, c.titre, 'evenements', Date.now());
      postes++;
      // Copie au staff : un clic pour en faire un événement du serveur
      if (staff && estAVenir(c) && c.rubrique !== 'affiche') {
        ctx.db.ecrireEtat(`rex:${c.id}`, { ...c, lieu: source.lieu, source: source.nom });
        await staff.send({
          content: `🎟️ Repéré ${au(source.nom)} et annoncé dans ${msg.url}`,
          embeds: [ctx.embed().setTitle(c.titre.slice(0, 256)).setURL(c.url).setDescription(`${c.categorie || RUBRIQUES[c.rubrique] || ''} · ${c.dateTexte}`)],
          components: [rangee(
            new ButtonBuilder().setCustomId(`ev:rex:${c.id}`).setStyle(ButtonStyle.Primary).setLabel('Créer l\'événement Discord').setEmoji('📅'),
          )],
        }).catch(() => {});
      }
    }
  }
  return postes;
}

/** Annonce d'un événement du serveur (créé par le bot ou par quelqu'un dans Discord). */
async function annoncer(ctx, ev) {
  const salon = ctx.salonTexte(ctx.bot.evenements.salon);
  if (!salon) return;
  const role = ctx.role(ctx.bot.evenements.roleAMentionner);
  const ou = ev.channelId ? `<#${ev.channelId}>` : (ev.entityMetadata && ev.entityMetadata.location) || '—';
  const e = ctx.embed().setTitle(`📅 ${ev.name}`.slice(0, 256)).setURL(ev.url)
    .addFields(
      { name: 'Quand', value: `${horodatage(ev.scheduledStartTimestamp)} (${horodatage(ev.scheduledStartTimestamp, 'R')})` },
      { name: 'Où', value: ou },
    );
  if (ev.description) e.setDescription(ev.description.slice(0, 4000));
  const image = ev.coverImageURL({ size: 1024 });
  if (image) e.setImage(image);
  await salon.send({
    content: role ? `<@&${role.id}>` : '',
    embeds: [e],
    components: [rangee(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(ev.url).setLabel('Je suis intéressé(e)').setEmoji('🔔'))],
    allowedMentions: { roles: role ? [role.id] : [] },
  });
}

/**
 * Crée l'événement dans la liste « Événements » du serveur.
 * @param {import('../contexte').Contexte} ctx
 * @param {{ titre: string, debut: number, fin: number, lieu?: string | null, vocal?: any, description?: string | null, image?: string | null, auteur: string }} d
 */
async function creerEvenement(ctx, d) {
  const commun = {
    name: d.titre.slice(0, 100),
    scheduledStartTime: new Date(d.debut),
    scheduledEndTime: new Date(d.fin),
    privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
    description: (d.description || '').slice(0, 1000) || undefined,
    image: d.image || undefined,
    reason: `Événement créé par ${d.auteur}`,
  };
  if (d.vocal) {
    return ctx.guild.scheduledEvents.create({
      ...commun,
      entityType: d.vocal.type === ChannelType.GuildStageVoice ? GuildScheduledEventEntityType.StageInstance : GuildScheduledEventEntityType.Voice,
      channel: d.vocal.id,
    });
  }
  return ctx.guild.scheduledEvents.create({
    ...commun,
    entityType: GuildScheduledEventEntityType.External,
    entityMetadata: { location: String(d.lieu).slice(0, 100) },
  });
}

const champ = (id, label, valeur, style = TextInputStyle.Short, requis = true, max = 100) => rangee(
  new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(requis).setMaxLength(max).setValue(String(valeur || '').slice(0, max)));

let minuteur = null; let premier = null;

module.exports = {
  nom: 'evenements',
  prefixe: 'ev',
  lireCartesRex, lireDateRex, titreJoli, tour,

  commandes: [
    new SlashCommandBuilder().setName('evenement').setDescription('Événements du serveur')
      .addSubcommand((s) => s.setName('liste').setDescription('Les prochains événements du serveur'))
      .addSubcommand((s) => s.setName('créer').setDescription('Créer un événement (staff)')
        .addStringOption((o) => o.setName('titre').setDescription('Ex. : Marathon Avengers').setRequired(true).setMaxLength(100))
        .addStringOption((o) => o.setName('date').setDescription('Ex. : 27/12 ou demain').setRequired(true))
        .addStringOption((o) => o.setName('heure').setDescription('Heure de Paris, ex. : 20h30').setRequired(true))
        .addChannelOption((o) => o.setName('vocal').setDescription('Si ça se passe en vocal sur le serveur').addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice))
        .addStringOption((o) => o.setName('lieu').setDescription('Sinon, le lieu réel (ex. : Le Grand Rex, Paris)').setMaxLength(100))
        .addStringOption((o) => o.setName('description').setDescription('Ce qui est prévu').setMaxLength(1000))
        .addAttachmentOption((o) => o.setName('image').setDescription('Image de couverture'))
        .addStringOption((o) => o.setName('duree').setDescription('Durée, ex. : 3h (3h par défaut)'))
        .addBooleanOption((o) => o.setName('annoncer').setDescription('Annoncer dans le salon des événements (oui par défaut)')))
      .addSubcommand((s) => s.setName('vérifier').setDescription('Regarder tout de suite la programmation du Grand Rex (staff)')),
  ],

  evenements: {
    /** Un événement créé à la main dans Discord est annoncé aussi. */
    async [Events.GuildScheduledEventCreate](ctx, ev) {
      if (ev.guildId !== ctx.guild.id || ev.creatorId === ctx.client.user.id) return;
      await annoncer(ctx, ev);
    },
  },

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    clearInterval(minuteur); clearTimeout(premier);
    const ev = ctx.bot.evenements;
    const lancer = () => tour(ctx).then((n) => { if (n) console.log(`[evenements] ${n} annonce(s) postée(s).`); })
      .catch((e) => console.error('[evenements]', e));
    premier = setTimeout(lancer, 60000); // juste après le démarrage, sans le ralentir
    minuteur = setInterval(lancer, ev.intervalleHeures * 3600000);
    console.log(`  Événements : ${ev.sources.map((s) => s.nom).join(', ') || 'aucune source'} vérifié(s) toutes les ${ev.intervalleHeures} h.`);
  },
  arreter() { clearInterval(minuteur); clearTimeout(premier); },

  /** @param {import('discord.js').ChatInputCommandInteraction} i @param {import('../contexte').Contexte} ctx */
  async commande(i, ctx) {
    const sous = i.options.getSubcommand();
    if (sous === 'liste') {
      const tous = [...(await ctx.guild.scheduledEvents.fetch()).values()]
        .filter((e) => e.status === GuildScheduledEventStatus.Scheduled || e.status === GuildScheduledEventStatus.Active)
        .sort((a, b) => a.scheduledStartTimestamp - b.scheduledStartTimestamp).slice(0, 15);
      if (!tous.length) return repondre(i, 'Aucun événement prévu pour l\'instant.');
      return repondre(i, {
        embeds: [ctx.embed().setTitle('📅 Prochains événements').setDescription(tous.map((e) =>
          `${e.status === GuildScheduledEventStatus.Active ? '🔴 **En cours** · ' : ''}[${e.name}](${e.url}) · ${horodatage(e.scheduledStartTimestamp)}`).join('\n'))],
      });
    }
    if (!i.memberPermissions.has(PermissionFlagsBits.ManageEvents) && !ctx.estStaff(/** @type {any} */ (i.member))) {
      return non(i, 'Réservé au staff.');
    }
    if (sous === 'vérifier') {
      await i.deferReply({ flags: 64 });
      const n = await tour(ctx);
      return repondre(i, n ? `✅ ${n} nouveauté(s) Marvel annoncée(s).` : 'Rien de nouveau côté Marvel pour l\'instant (tout a déjà été annoncé).');
    }

    // créer
    const lu = lireDateHeure(i.options.getString('date', true), i.options.getString('heure', true));
    if (!lu.ok) return non(i, /** @type {any} */ (lu).erreur);
    if (lu.t < Date.now() + 60000) return non(i, 'Cette date est déjà passée.');
    const duree = i.options.getString('duree') ? lireDuree(i.options.getString('duree')) : DUREE_PAR_DEFAUT;
    if (!duree) return non(i, 'Durée illisible. Écris par exemple « 2h » ou « 90m ».');
    const vocal = i.options.getChannel('vocal');
    const lieu = i.options.getString('lieu') || ctx.bot.evenements.lieuParDefaut;
    if (!vocal && !lieu) return non(i, 'Indique un salon `vocal` ou un `lieu`.');
    await i.deferReply({ flags: 64 });
    const image = i.options.getAttachment('image');
    const ev = await creerEvenement(ctx, {
      titre: i.options.getString('titre', true), debut: lu.t, fin: lu.t + duree, lieu, vocal,
      description: i.options.getString('description'), image: image ? image.url : null, auteur: i.user.tag,
    });
    if (i.options.getBoolean('annoncer') !== false) await annoncer(ctx, ev);
    return repondre(i, `✅ Événement créé : ${ev.url}\nIl apparaît dans les **événements du serveur** ; les membres peuvent cliquer sur « Intéressé ».`);
  },

  /** @param {any} i @param {import('../contexte').Contexte} ctx */
  async interaction(i, ctx) {
    const [, action, id] = i.customId.split(':');
    if (!ctx.estStaff(i.member)) return non(i, 'Réservé au staff.');
    const c = ctx.db.lireEtat(`rex:${id}`);
    if (!c) return non(i, 'Je ne retrouve plus cette séance.');

    if (action === 'rex') {
      const d = c.date ? `${String(c.date.jour).padStart(2, '0')}/${String(c.date.mois).padStart(2, '0')}/${c.date.annee}` : '';
      return i.showModal(new ModalBuilder().setCustomId(`ev:creer:${id}`).setTitle('Créer l\'événement Discord').addComponents(
        champ('titre', 'Titre', `🎟️ ${c.titre}`),
        champ('date', 'Date', d, TextInputStyle.Short, true, 20),
        champ('heure', 'Heure (vérifie sur le site)', '20h', TextInputStyle.Short, true, 10),
        champ('lieu', 'Lieu', c.lieu || c.source, TextInputStyle.Short, true, 100),
        champ('description', 'Description', `${c.categorie || 'Séance'} ${au(c.source)}.\nRéservation : ${c.url}`, TextInputStyle.Paragraph, false, 1000),
      ));
    }

    if (action === 'creer') {
      const lu = lireDateHeure(i.fields.getTextInputValue('date'), i.fields.getTextInputValue('heure'));
      if (!lu.ok) return non(i, /** @type {any} */ (lu).erreur);
      if (lu.t < Date.now() + 60000) return non(i, 'Cette date est déjà passée.');
      await i.deferUpdate();
      const ev = await creerEvenement(ctx, {
        titre: i.fields.getTextInputValue('titre'), debut: lu.t, fin: lu.t + DUREE_PAR_DEFAUT,
        lieu: i.fields.getTextInputValue('lieu'), description: i.fields.getTextInputValue('description'),
        image: c.image, auteur: i.user.tag,
      });
      // (après deferUpdate, editReply modifie le message du staff lui-même)
      return i.editReply({
        content: `${i.message.content}\n✅ Événement Discord créé par <@${i.user.id}> : ${ev.url}`,
        components: [], allowedMentions: { parse: [] },
      });
    }
  },
};
