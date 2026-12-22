// @ts-check
// Nom, photo de profil et statut du bot (section bot → nom, avatar, statut).

const fs = require('node:fs');
const crypto = require('node:crypto');
const { ActivityType } = require('discord.js');

module.exports = {
  nom: 'identite',

  /** @param {import('../contexte').Contexte} ctx */
  async demarrer(ctx) {
    const { client, bot, db } = ctx;
    if (bot.statut) client.user.setPresence({ activities: [{ name: bot.statut, type: ActivityType.Watching }], status: 'online' });

    if (bot.nom && client.user.username !== bot.nom) {
      try {
        const avant = client.user.username;
        await client.user.setUsername(bot.nom);
        console.log(`  Nom du bot : « ${avant} » → « ${bot.nom} »`);
      } catch (e) {
        console.error(`  Nom du bot non changé (Discord limite à 2 changements par heure) : ${e.message}`);
      }
    }

    if (bot.avatar) {
      const image = fs.readFileSync(bot.avatar);
      const empreinte = crypto.createHash('sha1').update(image).digest('hex');
      if (db.lireEtat('avatar') !== empreinte || !client.user.avatar) {
        try {
          await client.user.setAvatar(image);
          db.ecrireEtat('avatar', empreinte);
          console.log('  Photo de profil du bot mise à jour.');
        } catch (e) {
          console.error(`  Photo de profil non changée : ${e.message}`);
        }
      }
    }

    // Le pseudo sur le serveur passe avant le nom : on l'enlève s'il traîne
    const moi = ctx.guild.members.me;
    if (moi && moi.nickname) await moi.setNickname(null).catch(() => {});
  },
};
