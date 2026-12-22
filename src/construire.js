// @ts-check
// Construit (ou met à jour) le serveur Discord décrit dans serveur.yaml.
//   npm run plan        → affiche ce qui va être fait, sans se connecter
//   npm run construire  → construit le serveur (ajoute -- --oui pour ne pas confirmer)

require('dotenv').config();
const readline = require('node:readline/promises');
const {
  Client, Events, GatewayIntentBits, ChannelType, PermissionFlagsBits, OverwriteType,
  GuildFeature, GuildVerificationLevel, GuildExplicitContentFilter, GuildDefaultMessageNotifications,
  SystemChannelFlagsBitField, AutoModerationRuleEventType, AutoModerationRuleTriggerType,
  AutoModerationActionType, EmbedBuilder, MessageType, ActionRowBuilder, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const { chargerConfigOuQuitter, normaliserNom } = require('./config');
const { remplacer, trouverSalonDiscord, expliquerErreur, memeNomVocal } = require('./outils');

/** @typedef {import('discord.js').Guild} Guild */
/** @typedef {import('discord.js').Role} Role */
/** @typedef {import('discord.js').CategoryChannel} CategoryChannel */
/** @typedef {import('discord.js').NonThreadGuildBasedChannel} SalonDiscord */

const args = process.argv.slice(2);
const MODE_PLAN = args.includes('--plan');
const SANS_CONFIRMATION = args.includes('--oui');
const RAISON = 'Kit serveur Discord (serveur.yaml)';

const TYPE_DISCORD = {
  texte: ChannelType.GuildText,
  vocal: ChannelType.GuildVoice,
  forum: ChannelType.GuildForum,
  annonce: ChannelType.GuildAnnouncement,
  conference: ChannelType.GuildStageVoice,
};
const NOM_TYPE = {
  [ChannelType.GuildText]: 'texte',
  [ChannelType.GuildVoice]: 'vocal',
  [ChannelType.GuildForum]: 'forum',
  [ChannelType.GuildAnnouncement]: 'annonce',
  [ChannelType.GuildStageVoice]: 'conférence',
};
const VERIFICATION = {
  faible: GuildVerificationLevel.Low,
  moyen: GuildVerificationLevel.Medium,
  eleve: GuildVerificationLevel.High,
  tres_eleve: GuildVerificationLevel.VeryHigh,
};
const P = PermissionFlagsBits;

const journal = {
  etape: (t) => console.log(`\n▸ ${t}`),
  cree: (t) => console.log(`  ✔ ${t}`),
  maj: (t) => console.log(`  ↻ ${t}`),
  info: (t) => console.log(`    ${t}`),
  attention: (t) => console.warn(`  ⚠ ${t}`),
};

// ═════════════════════════════════════════════════════════════════
//  Mode plan : décrit ce qui sera construit, sans rien toucher
// ═════════════════════════════════════════════════════════════════

function decrireAcces(voir) {
  if (voir === 'everyone') return 'tout le monde';
  if (voir === 'membres') return 'membres vérifiés';
  if (voir === 'staff') return 'staff uniquement';
  return voir.join(', ');
}

function afficherPlan(config) {
  const s = config.serveur;
  console.log(`\n══ PLAN — rien n'est modifié ══\n`);
  console.log(`Serveur : ${s.nom ? `« ${s.nom} »` : '(nom inchangé)'} · vérification ${s.verification} · mode Communauté ${s.communaute ? 'activé' : 'désactivé'}`);

  console.log(`\nRôles (${config.roles.length}), du plus haut au plus bas :`);
  for (const r of config.roles) {
    const details = [r.couleurTexte, r.preset !== 'aucune' ? `permissions ${r.preset}` : null, r.separe ? 'affiché à part' : null, r.mentionnable ? 'mentionnable' : null].filter(Boolean);
    console.log(`  • ${r.nom}${details.length ? `  (${details.join(' · ')})` : ''}`);
  }
  if (s.roleProprietaire) console.log(`  → le propriétaire du serveur reçoit « ${s.roleProprietaire} »`);
  console.log(`  Staff (voit et écrit partout) : ${config.staff.join(', ') || '—'}`);
  if (config.rolesExternes.length) console.log(`  Rôles externes (créés par d'autres bots, jamais modifiés) : ${config.rolesExternes.join(', ')}`);

  console.log('\nSalons :');
  for (const c of config.categories) {
    console.log(`\n  ${c.nom}   [visible : ${decrireAcces(c.voir)}]`);
    for (const x of c.salons) {
      const details = [x.type];
      if (x.voir !== c.voir) details.push(`visible : ${decrireAcces(x.voir)}`);
      if (x.lectureSeule) details.push(x.ecrire.length ? `lecture seule sauf ${x.ecrire.join(', ')}` : 'lecture seule');
      if (x.lent) details.push(`mode lent ${x.lent}s`);
      if (x.limite) details.push(`${x.limite} places`);
      if (x.tags.length) details.push(`${x.tags.length} tags`);
      if (x.messages.length) details.push(`${x.messages.length} message(s)`);
      const roleSpecial = [
        config.trouver(s.salonRegles) === x && 'règles',
        config.trouver(s.salonMisesAJour) === x && 'messages de Discord',
        config.trouver(s.salonSysteme) === x && 'arrivées et boosts',
      ].filter(Boolean);
      if (roleSpecial.length) details.push(`salon ${roleSpecial.join(' + ')}`);
      console.log(`     ${x.nom.padEnd(28)} ${details.join(' · ')}`);
    }
  }

  if (config.automod) {
    const a = config.automod;
    const regles = [a.bloquerInvitations && 'invitations bloquées', a.antiSpam && 'anti-spam', a.mentionsMax && `max ${a.mentionsMax} mentions`, a.motsInterdits.length && `${a.motsInterdits.length} mot(s) interdit(s)`].filter(Boolean);
    console.log(`\nModération automatique : ${regles.join(' · ') || 'aucune règle'}`);
  }
  if (s.modele) console.log(`\nModèle réutilisable : « ${s.modele.nom} » (lien discord.new affiché à la fin)`);
  if (s.supprimerSalonsAbsents) {
    console.log('\n⚠ Les salons absents de serveur.yaml seront supprimés (la liste exacte est affichée et confirmée avant).');
    if (s.salonsProteges.length) console.log(`  Jamais supprimés : ${s.salonsProteges.join(', ')}`);
    const gardees = config.categories.filter((c) => c.garderAjoutes).map((c) => c.nom);
    if (gardees.length) console.log(`  Salons ajoutés jamais supprimés dans : ${gardees.join(', ')}`);
  }
  console.log(`\nTotal : ${config.roles.length} rôles, ${config.categories.length} catégories, ${config.tousSalons.length} salons.\n`);
}

// ═════════════════════════════════════════════════════════════════
//  Construction
// ═════════════════════════════════════════════════════════════════

/** @param {Client<true>} client */
function choisirServeur(client) {
  const id = (process.env.GUILD_ID || '').trim();
  if (id) {
    const g = client.guilds.cache.get(id);
    if (!g) throw new Error(`Le bot n'est pas sur le serveur ${id} (GUILD_ID dans .env). Invite-le avec : npm run lien`);
    return g;
  }
  if (client.guilds.cache.size === 0) throw new Error('Le bot n\'est sur aucun serveur. Invite-le d\'abord avec le lien donné par : npm run lien');
  if (client.guilds.cache.size > 1) {
    const listeServeurs = client.guilds.cache.map((g) => `    ${g.id}  ${g.name}`).join('\n');
    throw new Error(`Le bot est sur plusieurs serveurs. Mets l'identifiant du bon serveur dans .env (GUILD_ID=...) :\n${listeServeurs}`);
  }
  return /** @type {Guild} */ (client.guilds.cache.first());
}

async function demanderConfirmation(question) {
  if (SANS_CONFIRMATION) return true;
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const reponse = await rl.question(`  ${question} (o/N) `);
  rl.close();
  return /^o(ui)?$/i.test(reponse.trim());
}

/**
 * @param {Client<true>} client
 * @param {any} config
 */
async function construire(client, config) {
  const guild = choisirServeur(client);
  await guild.roles.fetch();
  await guild.channels.fetch();
  const moi = await guild.members.fetchMe();
  console.log(`\nServeur : « ${guild.name} » (${guild.memberCount} membres) · bot : ${client.user.tag}`);
  if (!moi.permissions.has(P.Administrator)) {
    throw new Error('Le bot n\'a pas la permission Administrateur sur ce serveur. Ré-invite-le avec le lien de : npm run lien');
  }

  // ── 1. Réglages généraux ─────────────────────────────────────────
  journal.etape('Réglages du serveur');
  await guild.edit({
    ...(config.serveur.nom && config.serveur.nom !== guild.name ? { name: config.serveur.nom } : {}),
    ...(config.serveur.icone ? { icon: config.serveur.icone } : {}),
    verificationLevel: VERIFICATION[config.serveur.verification],
    defaultMessageNotifications: GuildDefaultMessageNotifications.OnlyMentions,
    explicitContentFilter: GuildExplicitContentFilter.AllMembers,
    reason: RAISON,
  });
  journal.maj(`nom « ${guild.name} »${config.serveur.icone ? ', icône' : ''}, vérification ${config.serveur.verification}, notifications sur mention uniquement`);

  // ── 2. Rôles ─────────────────────────────────────────────────────
  journal.etape('Rôles');
  /** @type {Map<string, Role>} */
  const roles = new Map();
  for (const r of config.roles) {
    const donnees = {
      name: r.nom,
      hoist: r.separe,
      mentionable: r.mentionnable,
      permissions: r.permissions,
      ...(r.couleur !== null ? { colors: { primaryColor: r.couleur } } : {}),
      reason: RAISON,
    };
    // Nom actuel d'abord, puis les anciens noms (renommage sans perdre les membres)
    const existant = [r.nom, ...r.anciensNoms]
      .map((n) => guild.roles.cache.find((x) => x.name === n && !x.managed))
      .find(Boolean);
    if (existant) {
      if (!existant.editable) {
        journal.attention(`« ${r.nom} » est au-dessus du rôle du bot : impossible de le modifier. Monte le rôle du bot tout en haut.`);
      } else {
        const ancienNom = existant.name;
        await existant.edit(donnees);
        journal.maj(`${r.nom}${ancienNom === r.nom ? '' : `  ← renommé depuis « ${ancienNom} »`}`);
      }
      roles.set(r.nom, existant);
    } else {
      roles.set(r.nom, await guild.roles.create(donnees));
      journal.cree(r.nom);
    }
  }

  // Ordre des rôles : celui du fichier (le premier en haut)
  await guild.roles.fetch();
  const voulus = config.roles.map((r) => roles.get(r.nom)).filter((r) => r && r.editable);
  const actuels = [...voulus].sort((a, b) => b.position - a.position);
  if (actuels.some((r, i) => r.id !== voulus[i].id)) {
    const haut = moi.roles.highest.position;
    const positions = voulus.map((role, i) => ({ role, position: haut - 1 - i }));
    try {
      try {
        await guild.roles.setPositions(positions);
      } catch (e) {
        if (/** @type {any} */ (e).code !== 50013) throw e;
        // Discord donne parfois la même position interne à tous les rôles,
        // celui du bot compris : il refuse alors d'en déplacer un seul.
        // On replace aussi le rôle du bot en haut dans le même appel.
        await guild.roles.setPositions([{ role: moi.roles.highest, position: haut }, ...positions]);
      }
      journal.maj('ordre des rôles');
    } catch (e) {
      journal.attention(`Ordre des rôles non appliqué : ${expliquerErreur(e)}`);
    }
  }

  if (config.serveur.roleProprietaire) {
    const role = roles.get(config.serveur.roleProprietaire);
    const proprietaire = await guild.fetchOwner();
    if (role && !proprietaire.user.bot && !proprietaire.roles.cache.has(role.id)) {
      await proprietaire.roles.add(role, RAISON);
      journal.cree(`« ${role.name} » donné à ${proprietaire.user.username} (propriétaire)`);
    }
  }

  // Vérification : la première fois, les membres déjà là reçoivent le rôle
  // tout de suite (avant que les salons se ferment), pour ne bloquer personne.
  // Ensuite, seuls les nouveaux passent par le code.
  if (config.serveur.roleVerifie) {
    const role = roles.get(config.serveur.roleVerifie);
    if (role) {
      const membres = await guild.members.fetch();
      if (!membres.some((m) => m.roles.cache.has(role.id))) {
        let n = 0;
        for (const m of membres.values()) {
          await m.roles.add(role, `${RAISON} : membre déjà présent avant la vérification`).then(() => { n++; }, (e) => journal.attention(`${m.user.username} : ${expliquerErreur(e)}`));
        }
        journal.cree(`« ${role.name} » donné aux ${n} membre(s) déjà présents (personne n'est bloqué)`);
      }
    }
  }

  // Rôles du fichier, ou rôles externes (créés par un autre bot) trouvés sur le serveur
  const rolesManquants = new Set();
  const idRole = (nom) => {
    const r = roles.get(nom) || guild.roles.cache.find((x) => x.name === nom);
    if (r) return r.id;
    if (!rolesManquants.has(nom)) {
      rolesManquants.add(nom);
      journal.attention(`Rôle externe « ${nom} » introuvable sur le serveur (bot pas encore invité ?) : ignoré pour l'instant.`);
    }
    return null;
  };

  /**
   * Calcule les permissions d'un salon à partir de "voir", "lecture_seule", "ecrire" et "staff".
   * @param {any} voir
   * @param {{ genre: 'texte' | 'vocal' | 'conference' | 'categorie', lectureSeule?: boolean, ecrire?: string[] }} o
   */
  const permissionsSalon = (voir, o) => {
    const vocal = o.genre === 'vocal' || o.genre === 'conference' || o.genre === 'categorie';
    const VOIR = [P.ViewChannel, ...(vocal ? [P.Connect] : [])];
    const ECRIRE = o.genre === 'texte' || o.genre === 'categorie'
      ? [P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads]
      : [P.SendMessages];
    const STAFF = [...VOIR, ...ECRIRE, ...(vocal ? [P.Speak] : []),
      ...(o.genre === 'conference' ? [P.ManageChannels, P.MuteMembers, P.MoveMembers] : [])];

    /** @type {Map<string, { allow: Set<bigint>, deny: Set<bigint> }>} */
    const table = new Map();
    const ajouter = (id, cote, perms) => {
      if (!id) return;
      if (!table.has(id)) table.set(id, { allow: new Set(), deny: new Set() });
      for (const p of perms) table.get(id)[cote].add(p);
    };
    const everyone = guild.roles.everyone.id;
    const verifie = config.serveur.roleVerifie;
    if (voir === 'membres' && verifie) {
      // Fermé aux nouveaux tant qu'ils n'ont pas passé la vérification.
      // Le rôle ne donne que la vue : parler, se connecter… viennent de
      // @everyone, ce qui laisse marcher lecture_seule, /verrouiller et
      // les vocaux privés.
      ajouter(everyone, 'deny', [P.ViewChannel]);
      ajouter(idRole(verifie), 'allow', [P.ViewChannel]);
    } else if (voir !== 'everyone' && voir !== 'membres') ajouter(everyone, 'deny', [P.ViewChannel]);
    for (const nom of Array.isArray(voir) ? voir : []) ajouter(idRole(nom), 'allow', VOIR);
    if (o.lectureSeule && o.genre === 'texte') ajouter(everyone, 'deny', ECRIRE);
    for (const nom of o.ecrire || []) ajouter(idRole(nom), 'allow', [...VOIR, ...ECRIRE]);
    for (const nom of config.staff) ajouter(idRole(nom), 'allow', STAFF);

    return [...table.entries()].map(([id, { allow, deny }]) => ({ id, type: OverwriteType.Role, allow: [...allow], deny: [...deny] }));
  };

  /** Salons Discord déjà associés à une entrée du fichier. */
  const pris = new Set();
  /** @type {Map<any, SalonDiscord>} */
  const salonsDiscord = new Map();

  // Remplace {#salon} et {@Rôle} par de vrais liens Discord
  const resolveurs = {
    salon: (ref) => {
      const element = config.trouver(ref);
      return salonsDiscord.get(element)?.id || trouverSalonDiscord(guild, element)?.id;
    },
    role: (nom) => roles.get(nom)?.id || guild.roles.cache.find((r) => r.name === nom)?.id,
    valeurs: { serveur: guild.name },
  };

  // ── 3. Catégories ────────────────────────────────────────────────
  // Discord limite les changements de nom/sujet à 2 par 10 min et par salon :
  // on n'envoie le nom et le sujet que s'ils changent vraiment.
  journal.etape('Catégories');
  for (const c of config.categories) {
    const permissionOverwrites = permissionsSalon(c.voir, { genre: 'categorie' });
    const noms = [c.nom, ...c.anciensNoms].map(normaliserNom);
    let cat = /** @type {CategoryChannel | undefined} */ (guild.channels.cache.find((x) => x.type === ChannelType.GuildCategory
      && !pris.has(x.id) && noms.includes(normaliserNom(x.name))));
    if (cat) {
      await cat.edit({ ...(cat.name !== c.nom ? { name: c.nom } : {}), permissionOverwrites, reason: RAISON });
      journal.maj(c.nom);
    } else {
      cat = await guild.channels.create({ name: c.nom, type: ChannelType.GuildCategory, permissionOverwrites, reason: RAISON });
      journal.cree(c.nom);
    }
    pris.add(cat.id);
    salonsDiscord.set(c, cat);
  }

  // ── 4. Salons ────────────────────────────────────────────────────
  let communauteActive = guild.features.includes(GuildFeature.Community);

  /** @param {any} s */
  const typeVoulu = (s) => {
    if (s.type === 'annonce' && !communauteActive) {
      journal.attention(`« ${s.nom} » : salon d'annonces impossible sans le mode Communauté → créé en salon texte.`);
      return ChannelType.GuildText;
    }
    if (s.type === 'conference' && !communauteActive) {
      journal.attention(`« ${s.nom} » : conférence impossible sans le mode Communauté → créé en salon vocal.`);
      return ChannelType.GuildVoice;
    }
    return TYPE_DISCORD[s.type];
  };

  /**
   * @param {any} s
   * @param {ChannelType} type
   */
  const creerOuMettreAJour = async (s, type) => {
    const parent = /** @type {CategoryChannel} */ (salonsDiscord.get(s.categorie));
    const genre = type === ChannelType.GuildVoice ? 'vocal' : type === ChannelType.GuildStageVoice ? 'conference' : 'texte';
    /** @type {any} */
    const options = {
      name: s.nom,
      parent: parent.id,
      permissionOverwrites: permissionsSalon(s.voir, { genre, lectureSeule: s.lectureSeule, ecrire: s.ecrire }),
      reason: RAISON,
    };
    const textuel = type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement || type === ChannelType.GuildForum;
    if (textuel) options.topic = remplacer(s.sujet || '', resolveurs);
    if (type === ChannelType.GuildText || type === ChannelType.GuildForum || genre !== 'texte') options.rateLimitPerUser = s.lent;
    if (type === ChannelType.GuildVoice) options.userLimit = s.limite;

    const compatibles = type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement
      ? [ChannelType.GuildText, ChannelType.GuildAnnouncement] : [type];
    // Cherche d'abord le nom actuel, puis les anciens noms (renommage sans perte)
    const candidats = guild.channels.cache.filter((x) => !x.isThread() && compatibles.includes(x.type) && !pris.has(x.id));
    const existant = [s.nom, ...s.anciensNoms].map(normaliserNom)
      .map((nom) => candidats.find((x) => normaliserNom(x.name) === nom))
      .find(Boolean)
      // Vocal renommé pour l'instant par le bot (« 🍿 Watch party · Thor ») : c'est le même
      || (type === ChannelType.GuildVoice ? candidats.find((x) => memeNomVocal(x.name, s.nom)) : undefined);

    if (type === ChannelType.GuildForum) {
      // Garde l'identifiant des tags existants pour ne pas les retirer des posts
      const anciens = existant && existant.type === ChannelType.GuildForum ? existant.availableTags : [];
      options.availableTags = s.tags.map((t) => {
        const ancien = anciens.find((a) => a.name === t.nom);
        return { ...(ancien ? { id: ancien.id } : {}), name: t.nom, emoji: t.emoji ? { id: null, name: t.emoji } : null };
      });
    }

    /** @type {SalonDiscord} */
    let salon;
    if (existant) {
      if (existant.type !== type) options.type = type; // texte ↔ annonce
      // N'envoie le nom que s'il change vraiment (Discord met les salons texte
      // en minuscules : « Règles » et « règles » sont le même nom pour lui).
      const ancienNom = existant.name;
      const memeNom = (normaliserNom(ancienNom) === normaliserNom(s.nom) && (textuel || ancienNom === s.nom))
        || (type === ChannelType.GuildVoice && memeNomVocal(ancienNom, s.nom));
      if (memeNom) delete options.name;
      if (textuel && 'topic' in existant && (existant.topic || '') === options.topic) delete options.topic;
      salon = /** @type {SalonDiscord} */ (await /** @type {any} */ (existant).edit(options));
      journal.maj(`${s.nom}  (${NOM_TYPE[type]})${memeNom ? '' : `  ← renommé depuis « ${ancienNom} »`}`);
    } else {
      salon = /** @type {SalonDiscord} */ (await guild.channels.create({ ...options, type }));
      journal.cree(`${s.nom}  (${NOM_TYPE[type]})`);
    }
    pris.add(salon.id);
    salonsDiscord.set(s, salon);
  };

  const traiter = async (s) => {
    const type = typeVoulu(s);
    try {
      await creerOuMettreAJour(s, type);
    } catch (e) {
      if (type !== ChannelType.GuildForum) throw e;
      journal.attention(`« ${s.nom} » : forum refusé par Discord (${expliquerErreur(e)}) → créé en salon texte.`);
      await creerOuMettreAJour(s, ChannelType.GuildText);
    }
  };

  journal.etape('Salons');
  const besoinCommunaute = (s) => ['annonce', 'conference', 'forum'].includes(s.type);
  for (const s of config.tousSalons) if (!besoinCommunaute(s)) await traiter(s);

  // ── 5. Mode Communauté ───────────────────────────────────────────
  if (config.serveur.communaute) {
    journal.etape('Mode Communauté');
    const regles = salonsDiscord.get(config.trouver(config.serveur.salonRegles));
    const majDiscord = salonsDiscord.get(config.trouver(config.serveur.salonMisesAJour));
    try {
      await guild.edit({
        features: [...new Set([...guild.features, GuildFeature.Community])],
        rulesChannel: regles ? regles.id : null,
        publicUpdatesChannel: majDiscord ? majDiscord.id : null,
        explicitContentFilter: GuildExplicitContentFilter.AllMembers,
        ...(config.serveur.description ? { description: config.serveur.description } : {}),
        reason: RAISON,
      });
      communauteActive = true;
      journal.maj(`activé (règles : ${regles && regles.name}, messages de Discord : ${majDiscord && majDiscord.name})`);
    } catch (e) {
      journal.attention(`Mode Communauté non activé : ${expliquerErreur(e)}`);
    }
  }

  for (const s of config.tousSalons) if (besoinCommunaute(s)) await traiter(s);

  // ── 6. Sujets qui citent un salon créé après eux ─────────────────
  for (const s of config.tousSalons) {
    if (!s.sujet || !/\{[#@]/.test(s.sujet)) continue;
    const salon = /** @type {any} */ (salonsDiscord.get(s));
    const final = remplacer(s.sujet, resolveurs);
    if (salon && 'setTopic' in salon && (salon.topic || '') !== final) await salon.setTopic(final, RAISON);
  }

  // ── 7. Ordre des salons ──────────────────────────────────────────
  // Chaque salon est déjà dans la bonne catégorie (fixée à la création) :
  // Discord refuse de changer plusieurs catégories dans un même appel,
  // on n'envoie donc que les positions.
  journal.etape('Ordre des salons');
  const positions = [];
  config.categories.forEach((c, i) => {
    const cat = /** @type {SalonDiscord} */ (salonsDiscord.get(c));
    positions.push({ channel: cat.id, position: i });
    c.salons.forEach((s, j) => {
      const salon = salonsDiscord.get(s);
      if (salon) positions.push({ channel: salon.id, position: j });
    });
  });
  try {
    await guild.channels.setPositions(positions);
    journal.maj('catégories et salons rangés dans l\'ordre du fichier');
  } catch (e) {
    journal.attention(`Ordre non appliqué : ${expliquerErreur(e)}`);
  }

  // ── 8. Salon système (messages d'arrivée et de boost de Discord) ─
  if (config.serveur.salonSysteme) {
    const salon = salonsDiscord.get(config.trouver(config.serveur.salonSysteme));
    if (salon && salon.type === ChannelType.GuildText) {
      await guild.edit({
        systemChannel: salon.id,
        // On coupe les rappels « invite tes amis ». Les arrivées aussi si le bot les annonce lui-même.
        systemChannelFlags: SystemChannelFlagsBitField.Flags.SuppressGuildReminderNotifications
          | (config.serveur.masquerArriveesDiscord
            ? SystemChannelFlagsBitField.Flags.SuppressJoinNotifications | SystemChannelFlagsBitField.Flags.SuppressJoinNotificationReplies
            : 0),
        reason: RAISON,
      });
      journal.maj(`${config.serveur.masquerArriveesDiscord ? 'messages de boost' : 'messages d\'arrivée et de boost'} dans ${salon.name}`);
    }
  }

  // ── 9. Nettoyage des salons absents du fichier ───────────────────
  if (config.serveur.supprimerSalonsAbsents) {
    await guild.channels.fetch();
    const indispensables = new Set([guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId].filter(Boolean));
    // Les salons créés par d'autres bots (tickets…) ne sont jamais touchés
    const protege = (x) => x && config.motifsProteges.some((m) => m.test(normaliserNom(x.name)));
    // Catégories marquées garder_salons_ajoutes : vocaux perso, tickets, watch parties…
    const categoriesGardees = new Set(config.categories.filter((c) => c.garderAjoutes).map((c) => salonsDiscord.get(c)?.id).filter(Boolean));
    const absents = guild.channels.cache.filter((x) => !x.isThread() && !pris.has(x.id) && !indispensables.has(x.id)
      && !protege(x) && !protege(x.parent) && !categoriesGardees.has(x.parentId));
    if (absents.size) {
      journal.etape(`Salons absents de serveur.yaml (${absents.size})`);
      for (const x of absents.values()) journal.info(`✖ ${x.name}  (${x.type === ChannelType.GuildCategory ? 'catégorie' : NOM_TYPE[x.type] || 'salon'})`);
      if (await demanderConfirmation(`Supprimer ces ${absents.size} salon(s) ? Leurs messages seront perdus.`)) {
        const ordre = [...absents.values()].sort((a, b) => Number(a.type === ChannelType.GuildCategory) - Number(b.type === ChannelType.GuildCategory));
        for (const x of ordre) {
          try {
            await x.delete(RAISON);
            journal.cree(`supprimé : ${x.name}`);
          } catch (e) {
            journal.attention(`« ${x.name} » non supprimé : ${expliquerErreur(e)}`);
          }
        }
      } else {
        journal.info('Rien n\'a été supprimé. (Pour confirmer sans question : npm run construire -- --oui)');
      }
    }
  }

  // ── 10. Messages (règles, modèles de présentation…) ──────────────
  journal.etape('Messages');
  for (const s of config.tousSalons) {
    if (!s.messages.length) continue;
    const salon = salonsDiscord.get(s);
    if (!salon || !salon.isTextBased()) continue;

    // Enlève les messages postés par le bot lors d'un passage précédent
    const anciens = await salon.messages.fetch({ limit: 100 });
    for (const m of anciens.filter((m) => m.author.id === client.user.id).values()) await m.delete().catch(() => {});

    // Sous le dernier message des règles : le bouton de vérification (géré par le bot)
    const avecBouton = config.serveur.roleVerifie && config.trouver(config.serveur.salonRegles) === s;
    for (const [k, m] of s.messages.entries()) {
      const embed = new EmbedBuilder();
      if (m.titre) embed.setTitle(remplacer(m.titre, resolveurs));
      if (m.texte) embed.setDescription(remplacer(m.texte, resolveurs));
      if (m.couleur !== null) embed.setColor(m.couleur);
      const components = avecBouton && k === s.messages.length - 1
        ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('verif:code')
          .setLabel('J\'ai lu les règles : je me vérifie').setEmoji('✅').setStyle(ButtonStyle.Success)).toJSON()]
        : [];
      const envoye = await salon.send({ embeds: [embed], components, allowedMentions: { parse: [] } });
      if (m.epingle) await envoye.pin(RAISON);
    }

    // Retire la notice « Constructeur a épinglé un message » ajoutée par Discord
    if (s.messages.some((m) => m.epingle)) {
      const recents = await salon.messages.fetch({ limit: 10 });
      for (const notice of recents.filter((x) => x.type === MessageType.ChannelPinnedMessage && x.author.id === client.user.id).values()) {
        await notice.delete().catch(() => {});
      }
    }
    journal.cree(`${s.nom} : ${s.messages.length} message(s)`);
  }

  // ── 11. Modération automatique ───────────────────────────────────
  if (config.automod) await configurerAutomod(guild, config, salonsDiscord, idRole);

  // ── 12. Modèle réutilisable ──────────────────────────────────────
  let lienModele = null;
  if (config.serveur.modele) {
    journal.etape('Modèle réutilisable');
    try {
      const existants = await guild.fetchTemplates();
      let modele = existants.first();
      if (modele) {
        modele = await modele.edit({ name: config.serveur.modele.nom, description: config.serveur.modele.description });
        modele = await modele.sync();
        journal.maj(`« ${modele.name} » synchronisé`);
      } else {
        modele = await guild.createTemplate(config.serveur.modele.nom, config.serveur.modele.description);
        journal.cree(`« ${modele.name} »`);
      }
      lienModele = `https://discord.new/${modele.code}`;
    } catch (e) {
      journal.attention(`Modèle non créé : ${expliquerErreur(e)}`);
    }
  }

  // ── 13. Lien d'invitation ────────────────────────────────────────
  let lienInvitation = null;
  const salonAccueil = salonsDiscord.get(config.trouver(config.serveur.salonRegles))
    || salonsDiscord.get(config.tousSalons.find((x) => x.voir === 'everyone' && x.type === 'texte'))
    || salonsDiscord.get(config.tousSalons.find((x) => x.voir === 'membres' && x.type === 'texte'));
  if (salonAccueil && salonAccueil.type === ChannelType.GuildText) {
    const invitations = await guild.invites.fetch();
    let invitation = invitations.find((i) => i.inviterId === client.user.id && i.channelId === salonAccueil.id && i.maxAge === 0);
    if (!invitation) invitation = await salonAccueil.createInvite({ maxAge: 0, maxUses: 0, unique: true, reason: RAISON });
    lienInvitation = invitation.url;
  }

  console.log('\n══ Terminé ══');
  console.log(`  Serveur        : ${guild.name}`);
  if (lienInvitation) console.log(`  Invitation     : ${lienInvitation}`);
  if (lienModele) console.log(`  Modèle         : ${lienModele}  (recrée la même structure, sans les messages)`);
  console.log('');
}

/**
 * Règles AutoMod de Discord. Chacune est créée, mise à jour ou désactivée selon le fichier.
 * @param {Guild} guild
 * @param {any} config
 * @param {Map<any, SalonDiscord>} salonsDiscord
 * @param {(nom: string) => string} idRole
 */
async function configurerAutomod(guild, config, salonsDiscord, idRole) {
  journal.etape('Modération automatique');
  const a = config.automod;
  const alertes = a.salonAlertes ? salonsDiscord.get(config.trouver(a.salonAlertes)) : null;
  const exemptRoles = config.staff.map(idRole).filter(Boolean);
  const actions = (texte) => [
    { type: AutoModerationActionType.BlockMessage, metadata: { customMessage: texte } },
    ...(alertes ? [{ type: AutoModerationActionType.SendAlertMessage, metadata: { channel: alertes.id } }] : []),
  ];
  const existantes = await guild.autoModerationRules.fetch();

  const regle = async (nom, actif, triggerType, triggerMetadata, texte) => {
    const existante = existantes.find((r) => r.name === nom);
    try {
      if (!actif) {
        if (existante && existante.enabled) {
          await existante.setEnabled(false);
          journal.maj(`${nom} : désactivée`);
        }
        return;
      }
      const donnees = {
        eventType: AutoModerationRuleEventType.MessageSend,
        ...(triggerMetadata ? { triggerMetadata } : {}),
        actions: actions(texte),
        enabled: true,
        exemptRoles,
        reason: RAISON,
      };
      if (existante) {
        await existante.edit(donnees);
        journal.maj(nom);
      } else {
        await guild.autoModerationRules.create({ name: nom, triggerType, ...donnees });
        journal.cree(nom);
      }
    } catch (e) {
      journal.attention(`${nom} : ${expliquerErreur(e)}`);
    }
  };

  const T = AutoModerationRuleTriggerType;
  await regle('Kit · Invitations', a.bloquerInvitations, T.Keyword,
    { regexPatterns: ['(discord\\.gg|discord(app)?\\.com/invite)/'] },
    'Les invitations vers d\'autres serveurs ne sont pas autorisées ici.');
  await regle('Kit · Mots interdits', a.motsInterdits.length > 0, T.Keyword,
    { keywordFilter: a.motsInterdits },
    'Ce message contient un mot interdit sur ce serveur.');
  await regle('Kit · Anti-spam', a.antiSpam, T.Spam, null,
    'Ce message ressemble à du spam.');
  await regle('Kit · Mentions', a.mentionsMax !== null, T.MentionSpam,
    { mentionTotalLimit: a.mentionsMax, mentionRaidProtectionEnabled: true },
    `Pas plus de ${a.mentionsMax} mentions par message.`);
}

// ═════════════════════════════════════════════════════════════════

async function main() {
  const config = chargerConfigOuQuitter();
  if (MODE_PLAN) {
    afficherPlan(config);
    return;
  }

  const token = (process.env.DISCORD_TOKEN || '').trim();
  if (!token || token.startsWith('colle')) {
    console.error('\n✖ Il manque le token du bot. Copie .env.example en .env et colle le token après DISCORD_TOKEN=\n');
    process.exit(1);
  }

  // GuildMembers : pour donner le rôle vérifié aux membres déjà présents
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });
  const pret = new Promise((resolve) => client.once(Events.ClientReady, resolve));
  try {
    await client.login(token);
    await pret;
    await construire(/** @type {Client<true>} */ (client), config);
  } catch (e) {
    console.error(`\n✖ ${expliquerErreur(e)}\n`);
    process.exitCode = 1;
  } finally {
    await client.destroy();
  }
}

if (require.main === module) main();
module.exports = { construire, afficherPlan };
