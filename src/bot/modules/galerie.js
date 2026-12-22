// @ts-check
// 📌・pinterest : la galerie d'images du serveur (aucun lien avec le site Pinterest).
//  - que des images (ou des liens) : un message sans image est retiré, avec un rappel ;
//  - le bot ajoute ⭐ sous chaque image pour qu'on puisse voter ;
//  - chaque semaine (dimanche 20 h par défaut), l'image la plus étoilée des 7 derniers
//    jours devient « l'image de la semaine » : annonce, image épinglée, bonus d'XP.

const { Events, SlashCommandBuilder } = require('discord.js');
const { repondre, non } = require('../contexte');
const { aujourdhuiParis, instantParis, horodatage } = require('../temps');
const { donnerXp } = require('./niveaux');

const SEMAINE = 7 * 86400000;
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const EXT_IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|heic)(\?|$)/i;
const EXT_VIDEO = /\.(mp4|mov|webm|m4v)(\?|$)/i;

/** Le média principal d'un message : { url, image } (image = affichable dans un embed), ou null. */
function media(m) {
  for (const a of m.attachments.values()) {
    const type = a.contentType || '';
    if (type.startsWith('image/') || EXT_IMAGE.test(a.name || '')) return { url: a.url, image: true };
    if (type.startsWith('video/') || EXT_VIDEO.test(a.name || '')) return { url: a.url, image: false };
  }
  for (const e of m.embeds) {
    const url = (e.image && e.image.url) || (e.thumbnail && e.thumbnail.url);
    if (url) return { url, image: true };
    if (e.video && e.video.url) return { url: e.url || e.video.url, image: false };
  }
  return null;
}
/** Message accepté dans la galerie : un fichier image/vidéo, ou un lien (l'aperçu arrive après). */
const accepte = (m) => Boolean(media(m)) || m.attachments.size > 0 || /https?:\/\/\S+/i.test(m.content || '');

/** Le dernier « jour à heure » passé (heure de Paris). */
function dernierCreneau(sem, maintenant = Date.now()) {
  const auj = aujourdhuiParis(maintenant);
  for (let k = 0; k <= 7; k++) {
    const d = new Date(Date.UTC(auj.annee, auj.mois - 1, auj.jour - k));
    if (d.getUTCDay() !== sem.jour) continue;
    const t = instantParis(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), sem.heure, 0);
    if (t <= maintenant) return t;
  }
  return maintenant;
}
const prochainCreneau = (sem, maintenant = Date.now()) => dernierCreneau(sem, maintenant + SEMAINE);

/** Les images de la période, avec leurs votes (sans le bot ni l'auteur), de la plus votée à la moins votée. */
async function classement(ctx, debut, fin) {
  const g = ctx.bot.galerie;
  const salon = ctx.salonTexte(g.salon);
  if (!salon) return [];
  const dejaGagnantes = new Set(ctx.db.lireEtat('galerie-gagnantes') || []);
  const images = [];
  let avant;
  for (let page = 0; page < 10; page++) {
    const lot = await salon.messages.fetch({ limit: 100, ...(avant ? { before: avant } : {}) });
    if (!lot.size) break;
    for (const m of lot.values()) {
      if (m.createdTimestamp < debut || m.createdTimestamp > fin || m.author.bot || dejaGagnantes.has(m.id)) continue;
      const md = media(m);
      if (md) images.push({ m, md });
    }
    const plusVieux = lot.last();
    if (!plusVieux || plusVieux.createdTimestamp < debut) break;
    avant = plusVieux.id;
  }
  const resultats = [];
  for (const { m, md } of images) {
    const reaction = m.reactions.cache.find((r) => r.emoji.name === g.emoji);
    let votes = 0;
    if (reaction && reaction.count - (reaction.me ? 1 : 0) > 0) {
      const qui = await reaction.users.fetch({ limit: 100 }).catch(() => null);
      votes = qui ? qui.filter((u) => !u.bot && u.id !== m.author.id).size : reaction.count - (reaction.me ? 1 : 0);
    }
    resultats.push({ m, md, votes });
  }
  return resultats.sort((a, b) => b.votes - a.votes || a.m.createdTimestamp - b.m.createdTimestamp);
}

/** Élit l'image de la semaine qui se termine à `fin`. Renvoie le gagnant ou null. */
async function elire(ctx, fin = Date.now()) {
  const g = ctx.bot.galerie;
  const salon = ctx.salonTexte(g.salon);
  if (!salon) return null;
  const [gagnant] = (await classement(ctx, fin - SEMAINE, fin)).filter((x) => x.votes > 0);
  if (!gagnant) return null;
  const { m, md, votes } = gagnant;
  ctx.db.ecrireEtat('galerie-gagnantes', [...(ctx.db.lireEtat('galerie-gagnantes') || []), m.id].slice(-200));

  const bonus = g.semaine ? g.semaine.xpBonus : 0;
  const membre = await ctx.guild.members.fetch(m.author.id).catch(() => null);
  if (membre && bonus) await donnerXp(ctx, membre, bonus).catch((e) => console.error('[galerie] XP :', e.message));

  const e = ctx.embed().setColor(0xF1C40F).setTitle('🏆 Image de la semaine')
    .setDescription([
      `Bravo <@${m.author.id}> ! Ton image a récolté **${votes} ${g.emoji}**.`,
      bonus && membre ? `🎁 +${bonus} XP` : null,
      `[Voir le message](${m.url})`,
    ].filter(Boolean).join('\n'))
    .setFooter({ text: `Vote avec ${g.emoji} sous les images · prochaine image de la semaine ${JOURS[g.semaine ? g.semaine.jour : 0]} à ${g.semaine ? g.semaine.heure : 20}h` });
  if (md.image) e.setImage(md.url);
  await salon.send({ content: `<@${m.author.id}>`, embeds: [e], allowedMentions: { users: [m.author.id] } });
  // L'image gagnante est épinglée : les épingles du salon forment le palmarès
  await m.pin('Image de la semaine').catch(() => {});
  return gagnant;
}

/** Tourne toutes les 10 minutes : lance l'élection quand le créneau de la semaine est passé. */
async function verifier(ctx) {
  const sem = ctx.bot.galerie && ctx.bot.galerie.semaine;
  if (!sem) return;
  const creneau = dernierCreneau(sem);
  const fait = ctx.db.lireEtat('galerie-derniere-election');
  if (fait === null) { ctx.db.ecrireEtat('galerie-derniere-election', creneau); return; } // premier démarrage
  if (fait >= creneau) return;
  ctx.db.ecrireEtat('galerie-derniere-election', creneau);
  const g = await elire(ctx, creneau);
  console.log(`[galerie] image de la semaine : ${g ? `${g.m.author.username} (${g.votes} votes)` : 'aucun vote cette semaine'}`);
}

let minuteur = null;

module.exports = {
  nom: 'galerie',
  media, dernierCreneau, // (pour les tests)

  commandes: [
    new SlashCommandBuilder().setName('galerie').setDescription('Image de la semaine')
      .addSubcommand((s) => s.setName('classement').setDescription('Les images les plus étoilées de la semaine en cours'))
      .addSubcommand((s) => s.setName('élire').setDescription('Élire l\'image de la semaine maintenant (staff)')),
  ],

  evenements: {
    async [Events.MessageCreate](ctx, m) {
      const g = ctx.bot.galerie;
      if (!g || m.author.bot || !m.inGuild()) return;
      const salon = ctx.salon(g.salon);
      if (!salon || m.channelId !== salon.id) return; // (les fils de discussion ne sont pas concernés)
      if (accepte(m)) {
        await m.react(g.emoji).catch(() => {});
        return;
      }
      if (!g.imagesSeulement || ctx.estStaff(m.member)) return;
      ctx.retiresParLeBot.add(m.id);
      await m.delete().catch(() => ctx.retiresParLeBot.delete(m.id));
      const rappel = await m.channel.send({
        content: `<@${m.author.id}> ici, que des images 🖼️ Pour commenter une image, ouvre un fil dessus (clic droit sur l'image → Créer un fil).`,
        allowedMentions: { users: [m.author.id] },
      }).catch(() => null);
      if (rappel) setTimeout(() => rappel.delete().catch(() => {}), 12000);
    },
  },

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    clearInterval(minuteur);
    const g = ctx.bot.galerie;
    if (!g) return;
    minuteur = setInterval(() => verifier(ctx).catch((e) => console.error('[galerie]', e)), 10 * 60000);
    await verifier(ctx);
    // Les images postées pendant que le bot était éteint reçoivent leur ⭐
    const salon = ctx.salonTexte(g.salon);
    if (salon) {
      (async () => {
        const recents = await salon.messages.fetch({ limit: 50 });
        for (const m of recents.values()) {
          if (m.author.bot || Date.now() - m.createdTimestamp > SEMAINE || !accepte(m)) continue;
          const r = m.reactions.cache.find((x) => x.emoji.name === g.emoji);
          if (!r || !r.me) await m.react(g.emoji).catch(() => {});
        }
      })().catch(() => {});
    }
    console.log(`  Galerie : #${salon ? salon.name : '?'}${g.semaine ? `, image de la semaine le ${JOURS[g.semaine.jour]} à ${g.semaine.heure}h` : ''}.`);
  },
  arreter() { clearInterval(minuteur); },

  /** @param {import('discord.js').ChatInputCommandInteraction} i @param {import('../contexte').Contexte} ctx */
  async commande(i, ctx) {
    const g = ctx.bot.galerie;
    if (!g || !ctx.salon(g.salon)) return non(i, 'La galerie n\'est pas configurée (section `galerie` de serveur.yaml).');
    const salon = ctx.salon(g.salon);
    if (i.options.getSubcommand() === 'élire') {
      if (!ctx.estStaff(/** @type {any} */ (i.member))) return non(i, 'Réservé au staff.');
      await i.deferReply({ flags: 64 });
      const gagnant = await elire(ctx);
      return repondre(i, gagnant
        ? `✅ Image de la semaine : <@${gagnant.m.author.id}> (${gagnant.votes} ${g.emoji}), annoncée dans <#${salon.id}>.`
        : `Aucune image n'a reçu de ${g.emoji} ces 7 derniers jours.`);
    }
    await i.deferReply({ flags: 64 });
    const sem = g.semaine;
    const debut = sem ? dernierCreneau(sem) : Date.now() - SEMAINE;
    const top = (await classement(ctx, debut, Date.now())).filter((x) => x.votes > 0).slice(0, 5);
    const medailles = ['🥇', '🥈', '🥉', '4.', '5.'];
    return repondre(i, {
      embeds: [ctx.embed().setTitle(`${g.emoji} Image de la semaine : le classement en cours`)
        .setDescription(top.length
          ? top.map((x, k) => `${medailles[k]} [Image de ${x.m.member ? x.m.member.displayName : x.m.author.username}](${x.m.url}) · **${x.votes}** ${g.emoji}`).join('\n')
          : `Pas encore de vote cette semaine. Poste une image dans <#${salon.id}> ou vote avec ${g.emoji} !`)
        .setFooter({ text: sem ? `Résultat ${JOURS[sem.jour]} à ${sem.heure}h` : 'Sur les 7 derniers jours' })
        .setTimestamp(sem ? prochainCreneau(sem) : null)],
    });
  },
};
