// @ts-check
// Hébergement en ligne (HEBERGE=1, posé par installation/installer.sh) :
//  - une petite page web, sans laquelle l'hébergeur croit le bot en panne ;
//  - une visite de cette page toutes les 10 min, sinon il l'endort ;
//  - une copie des données dans un salon privé du staff, car il efface
//    les fichiers à chaque redémarrage. Elle est relue au démarrage.
// Sur un PC, rien de tout ça n'est actif.

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { REST, Routes, AttachmentBuilder } = require('discord.js');
const { DatabaseSync } = require('node:sqlite');
const { trouverSalonDiscord } = require('../outils');

const CLE_SALON = 'sauvegarde';
const NOM_FICHIER = 'bot.sqlite.gz';
const TOUTES_LES = 5 * 60 * 1000;
const REVEIL = 10 * 60 * 1000;
const GARDER = 3;

const enLigne = () => Boolean(process.env.HEBERGE || process.env.KOYEB_APP_NAME || process.env.RENDER);
/** Adresse publique du bot, donnée par l'hébergeur. */
const adresse = () => (process.env.KOYEB_PUBLIC_DOMAIN ? `https://${process.env.KOYEB_PUBLIC_DOMAIN}` : process.env.RENDER_EXTERNAL_URL || null);

/** @param {() => boolean} pret */
function demarrerPageWeb(pret) {
  if (!process.env.PORT) return null;
  const serveur = http.createServer((_req, rep) => {
    rep.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    rep.end(pret() ? 'Bot en ligne.' : 'Bot en cours de démarrage.');
  });
  serveur.listen(Number(process.env.PORT), '0.0.0.0');
  const url = adresse();
  if (url) {
    setInterval(() => {
      fetch(url, { signal: AbortSignal.timeout(20000) }).then((r) => r.arrayBuffer()).catch((e) => console.error('[hébergement] réveil :', e.message));
    }, REVEIL).unref();
  }
  return serveur;
}

/** La plus récente copie postée par le bot lui-même. @param {any[]} messages @param {string} botId */
function derniereCopie(messages, botId) {
  return messages
    .filter((m) => m.author.id === botId && m.attachments.some((a) => a.filename === NOM_FICHIER))
    .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1))
    .map((m) => m.attachments.find((a) => a.filename === NOM_FICHIER))[0] || null;
}

/**
 * Avant d'ouvrir les données : récupère la dernière copie si le fichier manque.
 * Toute erreur remonte et arrête le bot : mieux vaut réessayer que repartir
 * de zéro et écraser la bonne copie.
 * @param {string} fichier @param {any} config
 */
async function restaurer(fichier, config) {
  if (!enLigne() || fs.existsSync(fichier)) return;
  const rest = new REST().setToken(process.env.DISCORD_TOKEN || '');
  const moi = /** @type {any} */ (await rest.get(Routes.user('@me')));
  let guildId = (process.env.GUILD_ID || '').trim();
  if (!guildId) {
    const serveurs = /** @type {any[]} */ (await rest.get(Routes.userGuilds()));
    if (serveurs.length !== 1) throw new Error('GUILD_ID manquant');
    guildId = serveurs[0].id;
  }
  const salons = /** @type {any[]} */ (await rest.get(Routes.guildChannels(guildId)));
  const element = config.trouver(CLE_SALON);
  const salon = element && salons.find((s) => s.name === element.nom);
  if (!salon) throw new Error('salon de sauvegarde introuvable : lance npm run construire');
  const messages = /** @type {any[]} */ (await rest.get(Routes.channelMessages(salon.id), { query: new URLSearchParams({ limit: '50' }) }));
  const copie = derniereCopie(messages, moi.id);
  if (!copie) return console.log('  Sauvegarde : aucune copie, le bot démarre avec des données neuves.');
  const rep = await fetch(copie.url, { signal: AbortSignal.timeout(30000) });
  if (!rep.ok) throw new Error(`copie illisible (${rep.status})`);
  const contenu = zlib.gunzipSync(Buffer.from(await rep.arrayBuffer()));
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  fs.writeFileSync(`${fichier}.tmp`, contenu);
  const essai = new DatabaseSync(`${fichier}.tmp`);
  const etat = /** @type {any} */ (essai.prepare('PRAGMA quick_check').get());
  essai.close();
  if (etat.quick_check !== 'ok') throw new Error('copie abîmée');
  fs.renameSync(`${fichier}.tmp`, fichier);
  console.log('  Sauvegarde : données récupérées.');
}

/** Copie compressée et cohérente de la base ouverte. @param {import('./donnees').Donnees} db */
function copier(db) {
  const tmp = path.join(os.tmpdir(), `copie-${process.pid}-${Date.now()}.sqlite`);
  try {
    db.db.prepare('VACUUM INTO ?').run(tmp);
    return zlib.gzipSync(fs.readFileSync(tmp));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Poste une copie puis efface les plus anciennes. @param {any} ctx */
async function sauvegarder(ctx) {
  const element = ctx.config.trouver(CLE_SALON);
  const salon = /** @type {any} */ (element && trouverSalonDiscord(ctx.guild, element));
  if (!salon) throw new Error('salon de sauvegarde introuvable');
  await salon.send({ content: '💾 Copie des données du bot (automatique). Ne pas supprimer.', files: [new AttachmentBuilder(copier(ctx.db), { name: NOM_FICHIER })] });
  const recents = await salon.messages.fetch({ limit: 50 });
  const anciennes = [...recents.values()]
    .filter((m) => m.author.id === ctx.client.user.id && m.attachments.some((a) => a.name === NOM_FICHIER))
    .sort((a, b) => b.createdTimestamp - a.createdTimestamp).slice(GARDER);
  for (const m of anciennes) {
    ctx.retiresParLeBot.add(m.id);
    await m.delete().catch(() => {});
  }
}

/** Sauvegarde régulière, seulement si quelque chose a changé. @param {any} ctx */
function demarrerSauvegardes(ctx) {
  if (!enLigne()) return { finale: async () => {} };
  const changements = () => /** @type {any} */ (ctx.db.db.prepare('SELECT total_changes() AS n').get()).n;
  let vus = changements();
  let enCours = Promise.resolve();
  const passer = () => {
    enCours = enCours.then(async () => {
      const n = changements();
      if (n === vus) return;
      await sauvegarder(ctx);
      vus = n;
    }).catch((e) => console.error('[sauvegarde]', e.message));
    return enCours;
  };
  const minuteur = setInterval(passer, TOUTES_LES);
  console.log('  Sauvegarde des données toutes les 5 min dans le salon du staff.');
  return { finale: () => { clearInterval(minuteur); return passer(); } };
}

module.exports = { demarrerPageWeb, restaurer, demarrerSauvegardes, sauvegarder, copier, derniereCopie, CLE_SALON, NOM_FICHIER };
