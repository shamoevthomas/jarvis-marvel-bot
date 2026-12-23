// @ts-check
// Le bot du serveur. Lancement : npm start  (Ctrl+C pour l'arrêter)
// Il doit rester allumé : sans lui, plus de boutons, de niveaux ni de news.

const path = require('node:path');
const { RACINE, chargerToutOuQuitter } = require('./config-bot');
require('dotenv').config({ path: path.join(RACINE, '.env') });
const { Client, Events, GatewayIntentBits, Partials } = require('discord.js');
const { ouvrirDonnees } = require('./donnees');
const { demarrerPageWeb, restaurer, demarrerSauvegardes } = require('./hebergement');
const { creerContexte, repondre } = require('./contexte');
const { expliquerErreur } = require('../outils');

const MODULES = [
  require('./modules/identite'),
  require('./modules/bienvenue'),
  require('./modules/verification'),
  require('./modules/equipe'),
  // Avant « roles » : ils créent leurs rôles, que le panneau de boutons propose
  require('./modules/doom'),
  require('./modules/bump'),
  require('./modules/roles'),
  require('./modules/niveaux'),
  require('./modules/watchparty'),
  require('./modules/vocaux'),
  require('./modules/tickets'),
  require('./modules/moderation'),
  require('./modules/journal'),
  require('./modules/news'),
  require('./modules/evenements'),
  require('./modules/galerie'),
  require('./modules/extras'),
  require('./modules/aide'),
];

function choisirServeur(client) {
  const id = (process.env.GUILD_ID || '').trim();
  if (id) return client.guilds.cache.get(id) || null;
  if (client.guilds.cache.size > 1) {
    console.error('✖ Le bot est sur plusieurs serveurs : mets l\'identifiant du bon dans .env (GUILD_ID=...).');
    for (const g of client.guilds.cache.values()) console.error(`    ${g.id}  ${g.name}`);
    return null;
  }
  return client.guilds.cache.first() || null;
}

async function main() {
  if (!process.env.DISCORD_TOKEN) {
    console.error('✖ Il manque DISCORD_TOKEN dans le fichier .env (voir LISEZMOI.md).');
    process.exit(1);
  }
  const { config, bot } = chargerToutOuQuitter();
  /** @type {import('./contexte').Contexte | null} */
  let ctx = null;
  demarrerPageWeb(() => ctx !== null);
  const fichier = path.join(RACINE, 'data', 'bot.sqlite');
  try {
    await restaurer(fichier, config);
  } catch (e) {
    console.error('✖ Données non récupérées, le bot ne démarre pas :', expliquerErreur(e));
    process.exit(1);
  }
  const db = ouvrirDonnees(fichier);
  let sauvegardes = { finale: async () => {} };

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,          // arrivées, départs, rôles de niveau
      GatewayIntentBits.GuildMessages,         // XP des messages, journal
      GatewayIntentBits.MessageContent,        // journal des messages supprimés, archives des tickets
      GatewayIntentBits.GuildVoiceStates,      // vocaux perso, XP vocal
      GatewayIntentBits.GuildModeration,       // bannissements
      GatewayIntentBits.GuildScheduledEvents,  // watch parties
    ],
    partials: [Partials.Message, Partials.Channel, Partials.GuildMember],
    // Discord n'autorise que 2 renommages de salon par 10 min : plutôt que
    // d'attendre en silence, on prévient la personne tout de suite.
    rest: { rejectOnRateLimit: (info) => info.method === 'PATCH' && info.route.startsWith('/channels') && info.timeToReset > 4000 },
  });

  const parCommande = new Map();
  const parPrefixe = new Map();
  for (const m of MODULES) {
    for (const c of m.commandes || []) parCommande.set(c.name, m);
    if (m.prefixe) parPrefixe.set(m.prefixe, m);
  }

  // Événements Discord des modules (branchés une seule fois)
  for (const m of MODULES) {
    for (const [evenement, gestion] of Object.entries(m.evenements || {})) {
      client.on(evenement, async (...args) => {
        if (!ctx) return;
        try {
          await gestion(ctx, ...args);
        } catch (e) {
          console.error(`[${m.nom}] ${evenement} :`, e);
        }
      });
    }
  }

  client.on(Events.InteractionCreate, async (i) => {
    if (!ctx || !i.inGuild() || i.guildId !== ctx.guild.id) return;
    let module = null;
    try {
      if (i.isChatInputCommand()) {
        module = parCommande.get(i.commandName);
        if (module) await module.commande(i, ctx);
      } else if (i.isAutocomplete()) {
        module = parCommande.get(i.commandName);
        if (module && module.autocompletion) await module.autocompletion(i, ctx);
      } else if ('customId' in i) {
        module = parPrefixe.get(i.customId.split(':')[0]);
        if (module && module.interaction) await module.interaction(i, ctx);
      }
    } catch (e) {
      console.error(`[${module ? module.nom : '?'}] interaction :`, e);
      if (!i.isAutocomplete()) {
        await repondre(i, `❌ Oups, ça n'a pas marché : ${expliquerErreur(e)}`).catch(() => {});
      }
    }
  });

  client.once(Events.ClientReady, async () => {
    const guild = choisirServeur(client);
    if (!guild) {
      console.error('✖ Le bot n\'est sur aucun serveur (ou pas sur celui de GUILD_ID). Invite-le avec : npm run lien');
      process.exit(1);
    }
    await guild.roles.fetch();
    await guild.channels.fetch();
    await guild.members.fetch().catch((e) => console.error('Membres non chargés :', e.message));
    const contexte = creerContexte({ client: /** @type {any} */ (client), guild, config, bot, db });

    // Commandes « / » du serveur (apparaissent tout de suite)
    const commandes = MODULES.flatMap((m) => (m.commandes || []).map((c) => c.toJSON()));
    await guild.commands.set(commandes);

    for (const m of MODULES) {
      try {
        if (m.demarrer) await m.demarrer(contexte);
      } catch (e) {
        console.error(`[${m.nom}] démarrage :`, expliquerErreur(e));
      }
    }
    sauvegardes = demarrerSauvegardes(contexte);
    ctx = contexte;
    console.log(`\n✔ ${client.user.tag} est en ligne sur « ${guild.name} » (${guild.memberCount} membres) · ${commandes.length} commandes.`);
    console.log('  Laisse cette fenêtre ouverte. Ctrl+C pour arrêter.\n');
  });

  const arreter = async () => {
    console.log('\nArrêt du bot…');
    for (const m of MODULES) if (m.arreter) await Promise.resolve(m.arreter()).catch(() => {});
    ctx = null;
    await sauvegardes.finale();
    await client.destroy();
    db.fermer();
    process.exit(0);
  };
  process.on('SIGINT', arreter);
  process.on('SIGTERM', arreter);
  process.on('unhandledRejection', (e) => console.error('Erreur non gérée :', e));

  try {
    await client.login(process.env.DISCORD_TOKEN);
  } catch (e) {
    if (String(e && e.message).includes('disallowed intents')) {
      console.error('✖ Discord refuse la connexion : active les « Privileged Gateway Intents » du bot');
      console.error('  (Developer Portal → ton application → Bot → SERVER MEMBERS INTENT et MESSAGE CONTENT INTENT).');
    } else console.error('✖ Connexion impossible :', expliquerErreur(e));
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = { MODULES };
