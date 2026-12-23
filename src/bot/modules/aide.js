// @ts-check
// /aide : ce que le bot sait faire.

const { SlashCommandBuilder } = require('discord.js');
const { repondre } = require('../contexte');

module.exports = {
  nom: 'aide',
  commandes: [new SlashCommandBuilder().setName('aide').setDescription('Ce que le bot sait faire')],

  /** @param {any} i @param {import('../contexte').Contexte} ctx */
  async commande(i, ctx) {
    const b = ctx.bot;
    const lien = (cle) => {
      const s = ctx.salon(cle);
      return s ? `<#${s.id}>` : cle;
    };
    const e = ctx.embed().setTitle(`🤖 ${ctx.client.user.username} · aide`).addFields(
      { name: '🎭 Rôles', value: `Choisis ton équipe, tes accès spoilers et tes notifications dans ${lien(b.rolesAChoisir.salon)}.` },
      { name: '🆙 Niveaux', value: `Tu gagnes de l'XP en écrivant (un message par minute compte) et en vocal à plusieurs. Chaque niveau passé s'affiche en image animée.\n\`/niveau\` · \`/classement\`` },
      { name: '🍿 Watch parties', value: `Dès le niveau ${b.watchParties.niveauMinimum} : ouvre le menu dans ${lien(b.watchParties.salonPanneau)} (ou \`/watchparty créer\`). Tu choisis la date, le film ou la série, et je crée le vocal et l'événement.\n\`/watchparty liste\` · \`/watchparty annuler\`` },
      { name: '📅 Événements', value: `Avant-premières, soirées et watch parties : ${lien(b.evenements.salon)}.\n\`/evenement liste\`` },
      ...(b.galerie ? [{ name: '📌 Image de la semaine', value: `Poste tes images dans ${lien(b.galerie.salon)} et vote avec ${b.galerie.emoji}${b.galerie.semaine ? ` : la plus étoilée gagne chaque ${['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'][b.galerie.semaine.jour]} à ${b.galerie.semaine.heure}h${b.galerie.semaine.xpBonus ? ` (+${b.galerie.semaine.xpBonus} XP)` : ''}` : ''}.\n\`/galerie classement\`` }] : []),
      ...(b.bump ? [{ name: '🚀 Bump', value: `Tape \`/bump\` dans ${lien(b.bump.salon)} pour faire remonter le serveur. Je préviens quand c'est de nouveau possible.` }] : []),
      { name: '🔎 Infos', value: '`/infos membre` · `/infos serveur` · `/avatar`' },
      { name: '🔊 Vocal perso', value: `Rejoins ${lien(b.vocauxPerso.salonCreateur)} : ton propre vocal s'ouvre. Règle-le (privé, nom, places, invités) avec les boutons dans son chat.` },
      { name: '🎫 Support', value: `Un souci ? Ouvre un ticket dans ${lien(b.tickets.salon)}.` },
    );
    if (ctx.estStaff(i.member)) {
      e.addFields({
        name: '🛡️ Staff',
        value: [
          '**Modération** `/avertir` · `/casier` · `/retirer-sanction` · `/exclure` · `/fin-exclusion` · `/expulser` · `/bannir` · `/debannir`',
          '**Salons** `/purge` · `/verrouiller` · `/deverrouiller` · `/lent`',
          '**Communauté** `/annonce` · `/sondage` · `/concours` · `/evenement créer` · `/role donner|retirer`',
          '**Bot** `/ticket` · `/xp` · `/news` · `/evenement vérifier` · `/galerie élire` · `/bienvenue` (aperçu du message d\'arrivée)',
        ].join('\n'),
      });
    }
    return repondre(i, { embeds: [e] });
  },
};
