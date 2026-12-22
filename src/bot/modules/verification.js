// @ts-check
// Vérification des nouveaux : tant qu'ils n'ont pas le rôle vérifié
// (serveur → role_verifie), ils ne voient que les règles. Le bouton sous
// les règles leur montre un code en image à recopier. Code bon : le rôle
// leur ouvre le serveur, le bot les accueille et les mentionne dans le
// salon des rôles (mention effacée aussitôt : ils reçoivent la
// notification, les autres ne voient rien).

const {
  ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  AttachmentBuilder, Events,
} = require('discord.js');
const { repondre, rangee } = require('../contexte');
const { nouveauCode, normaliser, imageCaptcha, LONGUEUR } = require('../captcha');
const { accueillir } = require('./bienvenue');

const VALIDITE = 10 * 60 * 1000; // un code vaut 10 minutes

/**
 * En mémoire : un redémarrage du bot efface les codes en cours, la personne
 * reclique simplement sur le bouton.
 * @type {Map<string, { code: string, expire: number, erreurs: number, pauseJusqua: number }>}
 */
const enCours = new Map();
/** Pings à effacer si le bot s'arrête avant. @type {Set<NodeJS.Timeout>} */
const minuteurs = new Set();

const lienSalon = (ctx, salon) => `https://discord.com/channels/${ctx.guild.id}/${salon.id}`;

/** Le message (éphémère) avec l'image du code et les boutons. */
function messageCode(ctx, etat, avant = '') {
  const fichier = new AttachmentBuilder(imageCaptcha(etat.code), { name: 'code.png' });
  const reste = ctx.bot.verification.essais - etat.erreurs;
  const e = ctx.embed().setTitle('🔐 Vérification')
    .setDescription([
      avant,
      `Recopie les **${LONGUEUR} caractères** de l'image, puis clique sur **Entrer le code**.`,
      'Majuscules ou minuscules, peu importe.',
    ].filter(Boolean).join('\n'))
    .setImage('attachment://code.png')
    .setFooter({ text: `Code valable 10 minutes · ${reste} essai${reste > 1 ? 's' : ''} restant${reste > 1 ? 's' : ''}` });
  return {
    content: '',
    embeds: [e],
    files: [fichier],
    attachments: [],
    components: [rangee(
      new ButtonBuilder().setCustomId('verif:saisir').setLabel('Entrer le code').setEmoji('⌨️').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('verif:autre').setLabel('Autre image').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
    )],
  };
}

/** Message « déjà vérifié » ou « bienvenue », avec un bouton vers les rôles. */
function messageOuvert(ctx, titre, texte) {
  const salon = ctx.salon(ctx.bot.rolesAChoisir.salon);
  return {
    content: '',
    embeds: [ctx.embed().setColor(0x2ECC71).setTitle(titre).setDescription(texte)],
    files: [],
    attachments: [],
    components: salon ? [rangee(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(lienSalon(ctx, salon)).setLabel('Choisir mes rôles').setEmoji('🎭'),
    )] : [],
  };
}

/** Pour une première réponse (pas une modification) : rien à remplacer. */
const nouveau = ({ attachments, ...m }) => m;

const minutesRestantes = (etat) => Math.max(1, Math.ceil((etat.pauseJusqua - Date.now()) / 60000));

/** Tire un nouveau code pour ce membre (garde le compte des erreurs). */
function tirer(id) {
  const ancien = enCours.get(id);
  const etat = { code: nouveauCode(), expire: Date.now() + VALIDITE, erreurs: ancien ? ancien.erreurs : 0, pauseJusqua: ancien ? ancien.pauseJusqua : 0 };
  enCours.set(id, etat);
  return etat;
}

/**
 * Mentionne le membre dans le salon des rôles, puis efface la mention :
 * il reçoit la notification, les autres n'ont pas le temps de la voir.
 * @param {import('../contexte').Contexte} ctx @param {import('discord.js').GuildMember} membre
 */
async function pingFantome(ctx, membre) {
  const v = ctx.bot.verification;
  if (!v.ping || !v.salonPing) return;
  const salon = ctx.salonTexte(v.salonPing);
  if (!salon) return;
  const message = await salon.send({
    content: ctx.remplir(v.ping, { membre: `<@${membre.id}>`, pseudo: membre.displayName, serveur: ctx.guild.name }),
    allowedMentions: { users: [membre.id] },
  }).catch((e) => { console.error('[verification] ping :', e.message); return null; });
  if (!message) return;
  ctx.retiresParLeBot.add(message.id);
  const t = setTimeout(() => {
    minuteurs.delete(t);
    message.delete().catch(() => {});
  }, v.effacerPingApres * 1000);
  minuteurs.add(t);
}

/** Code bon : ouvre le serveur, accueille et mentionne. */
async function valider(i, ctx, membre) {
  const role = ctx.role(ctx.bot.verification.role);
  if (!role) return repondre(i, '❌ Le rôle de vérification est introuvable : préviens le staff.');
  await membre.roles.add(role, 'Vérification réussie (code)');
  enCours.delete(membre.id);
  const salonRoles = ctx.salon(ctx.bot.rolesAChoisir.salon);
  await i.update(messageOuvert(ctx, '✅ Bienvenue dans le multivers !', [
    'Le serveur t\'est ouvert.',
    '',
    `**Première étape :** choisis tes rôles${salonRoles ? ` dans <#${salonRoles.id}>` : ''} : ton équipe, tes accès spoilers et tes notifications.`,
  ].join('\n')));
  // Laisse à Discord une seconde pour ouvrir les salons avant la mention
  setTimeout(() => {
    pingFantome(ctx, membre).catch(() => {});
    accueillir(ctx, membre).catch((e) => console.error('[verification] accueil :', e.message));
  }, 1000);
}

module.exports = {
  nom: 'verification',
  prefixe: 'verif',
  pingFantome,
  valider,
  _enCours: enCours,

  evenements: {
    // Les bots ajoutés par un admin n'ont pas à recopier de code
    async [Events.GuildMemberAdd](ctx, membre) {
      if (membre.guild.id !== ctx.guild.id || !membre.user.bot || !ctx.bot.verification) return;
      const role = ctx.role(ctx.bot.verification.role);
      if (role) await membre.roles.add(role, 'Bot ajouté par un administrateur').catch(() => {});
    },
    async [Events.GuildMemberRemove](ctx, membre) {
      enCours.delete(membre.id);
    },
  },

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    const v = ctx.bot.verification;
    if (!v) return;
    const role = ctx.role(v.role);
    if (!role) return console.error(`  [verification] rôle « ${v.role} » introuvable : lance npm run construire.`);
    const enAttente = ctx.guild.members.cache.filter((m) => !m.user.bot && !m.roles.cache.has(role.id)).size;
    console.log(`  Vérification : code en image sous les règles, rôle « ${role.name} »${enAttente ? ` (${enAttente} membre(s) pas encore vérifié(s))` : ''}.`);
  },

  arreter() {
    for (const t of minuteurs) clearTimeout(t);
    minuteurs.clear();
  },

  /** @param {any} i @param {import('../contexte').Contexte} ctx */
  async interaction(i, ctx) {
    const v = ctx.bot.verification;
    if (!v) return repondre(i, '❌ La vérification n\'est pas activée.');
    const membre = /** @type {import('discord.js').GuildMember} */ (i.member);
    const role = ctx.role(v.role);
    if (!role) return repondre(i, '❌ Le rôle de vérification est introuvable : préviens le staff.');
    const [, action] = i.customId.split(':');

    if (membre.roles.cache.has(role.id)) {
      enCours.delete(membre.id);
      const msg = messageOuvert(ctx, '✅ Tu es déjà vérifié', 'Tout le serveur t\'est ouvert. Pense à choisir tes rôles si ce n\'est pas fait.');
      return action === 'code' ? repondre(i, nouveau(msg)) : i.update(msg);
    }

    const etat = enCours.get(membre.id);
    if (etat && etat.pauseJusqua > Date.now()) {
      const msg = { content: `⏳ Trop d'erreurs. Réessaie dans **${minutesRestantes(etat)} min** en recliquant sur le bouton sous les règles.`, embeds: [], files: [], attachments: [], components: [] };
      return action === 'code' ? repondre(i, nouveau(msg)) : i.update(msg);
    }
    if (etat && etat.pauseJusqua && etat.pauseJusqua <= Date.now()) {
      // Pause terminée : on repart de zéro
      etat.erreurs = 0;
      etat.pauseJusqua = 0;
    }

    // Bouton sous les règles : nouveau message rien que pour la personne
    if (action === 'code') return repondre(i, nouveau(messageCode(ctx, tirer(membre.id))));

    // Autre image
    if (action === 'autre') return i.update(messageCode(ctx, tirer(membre.id)));

    // Ouvre la fenêtre de saisie
    if (action === 'saisir') {
      if (!etat || etat.expire < Date.now()) return i.update(messageCode(ctx, tirer(membre.id), '⌛ Ce code a expiré, en voici un nouveau.'));
      return i.showModal(new ModalBuilder().setCustomId('verif:reponse').setTitle('Vérification').addComponents(
        rangee(new TextInputBuilder().setCustomId('code').setLabel('Le code de l\'image').setStyle(TextInputStyle.Short)
          .setMinLength(LONGUEUR).setMaxLength(LONGUEUR + 6).setRequired(true).setPlaceholder(`${LONGUEUR} caractères`)),
      ));
    }

    // Réponse tapée
    if (action === 'reponse') {
      if (!etat || etat.expire < Date.now()) return i.update(messageCode(ctx, tirer(membre.id), '⌛ Ce code a expiré, en voici un nouveau.'));
      if (normaliser(i.fields.getTextInputValue('code')) === etat.code) return valider(i, ctx, membre);

      etat.erreurs += 1;
      if (etat.erreurs >= v.essais) {
        etat.pauseJusqua = Date.now() + v.pauseMinutes * 60000;
        return i.update({ content: `❌ Ce n'est pas le bon code, et c'était le dernier essai. Réessaie dans **${v.pauseMinutes} min** en recliquant sur le bouton sous les règles.`, embeds: [], files: [], attachments: [], components: [] });
      }
      return i.update(messageCode(ctx, tirer(membre.id), '❌ Ce n\'est pas le bon code. Voici une nouvelle image.'));
    }
  },
};
