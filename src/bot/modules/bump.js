// @ts-check
// Rappel de bump : quand quelqu'un réussit /bump (bot DISBOARD), J.A.R.V.I.S.
// le remercie, puis mentionne le rôle 🔔 Bump dès que le serveur peut être
// bumpé de nouveau. Un seul rappel par bump. (section bot → bump)

const { Events } = require('discord.js');
const { roleOuCreer, salonTexteOuCreer } = require('../creation');
const { publierPanneau } = require('./roles');
const { horodatage } = require('../temps');

const DISBOARD = '302050872383242240';
const ETAT = 'bump';

/** Vrai si ce message de DISBOARD confirme un bump (et pas « patiente encore 40 min »). @param {any} m */
function bumpReussi(m) {
  if (!m || !m.author || m.author.id !== DISBOARD) return false;
  return (m.embeds || []).some((e) => /bump\s+(done|effectu)/i.test(`${e.title || ''} ${e.description || ''}`)
    || /image-bump/i.test((e.image && e.image.url) || ''));
}

/** @param {import('../contexte').Contexte} ctx */
async function effacerRappel(ctx, etat) {
  if (!etat || !etat.rappelId) return;
  const salon = ctx.salonTexte(ctx.bot.bump.salon);
  const m = salon && await salon.messages.fetch(etat.rappelId).catch(() => null);
  if (!m) return;
  ctx.retiresParLeBot.add(m.id);
  await m.delete().catch(() => ctx.retiresParLeBot.delete(m.id));
}

/** @param {import('../contexte').Contexte} ctx @param {any} message */
async function noter(ctx, message) {
  const b = ctx.bot.bump;
  if (!b || !bumpReussi(message) || message.guildId !== ctx.guild.id) return false;
  const avant = ctx.db.lireEtat(ETAT);
  // Le même message arrive parfois deux fois (création puis modification)
  if (avant && (avant.messageId === message.id || avant.fait >= message.createdTimestamp)) return false;
  const prochain = message.createdTimestamp + b.delaiMinutes * 60000;
  ctx.db.ecrireEtat(ETAT, { messageId: message.id, fait: message.createdTimestamp, prochain, rappele: false });
  await effacerRappel(ctx, avant);
  const salon = ctx.salonTexte(b.salon);
  const auteur = message.interactionMetadata && message.interactionMetadata.user;
  if (salon && prochain > Date.now()) {
    await salon.send({
      content: `💚 Merci${auteur ? ` <@${auteur.id}>` : ''} pour le bump ! Prochain bump ${horodatage(prochain, 'R')}, je vous préviens ici.`,
      allowedMentions: { parse: [] },
    }).catch((e) => console.error('[bump]', e.message));
  }
  return true;
}

/** @param {import('../contexte').Contexte} ctx */
async function rappeler(ctx) {
  const b = ctx.bot.bump;
  const etat = ctx.db.lireEtat(ETAT);
  if (!etat || etat.rappele || Date.now() < etat.prochain) return false;
  const salon = ctx.salonTexte(b.salon);
  if (!salon) return false;
  const role = ctx.role(b.role);
  const m = await salon.send({
    content: `${role ? `<@&${role.id}> ` : ''}🚀 **C'est l'heure du bump !** Tape \`/bump\` ici pour faire remonter le serveur sur DISBOARD.`,
    allowedMentions: { roles: role ? [role.id] : [] },
  });
  // Relu après l'envoi : un bump a pu arriver entre-temps
  const actuel = ctx.db.lireEtat(ETAT);
  if (actuel.messageId === etat.messageId) ctx.db.ecrireEtat(ETAT, { ...actuel, rappele: true, rappelId: m.id });
  else await effacerRappel(ctx, { rappelId: m.id });
  return true;
}

let minuteur = null;
let enCours = false;

module.exports = {
  nom: 'bump',
  bumpReussi, noter, rappeler, DISBOARD, // (pour les tests)

  evenements: {
    async [Events.MessageCreate](ctx, message) { await noter(ctx, message); },
    // DISBOARD répond parfois « … réfléchit » puis complète son message
    async [Events.MessageUpdate](ctx, _avant, apres) {
      if (apres.author && apres.author.id === DISBOARD) await noter(ctx, apres);
    },
  },

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    clearInterval(minuteur);
    const b = ctx.bot.bump;
    if (!b) return;
    await roleOuCreer(ctx, b.role);
    const salon = await salonTexteOuCreer(ctx, b.salon);
    if (!salon) return console.error('  [bump] salon introuvable : lance npm run construire.');

    await publierPanneau(ctx, 'panneau-bump', salon, [{
      embeds: [ctx.embed().setTitle('🚀 Fais grandir le serveur')
        .setDescription(ctx.remplir([
          'Tape `/bump` ici : le serveur remonte dans la liste de **DISBOARD** et de nouveaux fans nous trouvent.',
          '',
          `C'est possible une fois toutes les **${b.delaiMinutes % 60 ? `${b.delaiMinutes} min` : `${b.delaiMinutes / 60} h`}**, tous membres confondus. Je préviens ici dès que c'est de nouveau possible.`,
          '',
          `Pour être mentionné à chaque rappel, prends le rôle **${b.role}** dans {#${ctx.bot.rolesAChoisir.salon}}.`,
        ].join('\n')))],
    }]);

    // DISBOARD ajouté pendant que le bot était éteint : il lui faut l'accès aux salons
    const disboard = ctx.guild.members.cache.get(DISBOARD);
    const verifie = ctx.bot.verification && ctx.role(ctx.bot.verification.role);
    if (disboard && verifie && !disboard.roles.cache.has(verifie.id)) await disboard.roles.add(verifie, 'Accès de DISBOARD aux salons').catch(() => {});

    // Bump fait pendant que le bot était éteint
    const recents = await salon.messages.fetch({ limit: 50 }).catch(() => null);
    const dernier = recents && [...recents.values()].filter(bumpReussi).sort((x, y) => y.createdTimestamp - x.createdTimestamp)[0];
    if (dernier) await noter(ctx, dernier);

    const passer = async () => {
      if (enCours) return;
      enCours = true;
      try { await rappeler(ctx); } catch (e) { console.error('[bump]', e.message); } finally { enCours = false; }
    };
    minuteur = setInterval(passer, 30000);
    await passer();
    console.log(`  Rappel de bump dans #${salon.name}${disboard ? '' : ' (en attente du bot DISBOARD)'}.`);
  },
  arreter() { clearInterval(minuteur); },
};
