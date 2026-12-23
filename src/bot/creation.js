// @ts-check
// Crée au démarrage un rôle ou un salon de serveur.yaml qui n'existe pas encore,
// pour qu'une nouveauté marche sans relancer « npm run construire ».

const { ChannelType } = require('discord.js');

const RAISON = 'Ajouté depuis serveur.yaml';

/**
 * Le rôle prend sa place dans l'ordre du fichier.
 * @param {import('./contexte').Contexte} ctx @param {string} nom
 */
async function roleOuCreer(ctx, nom) {
  const existant = ctx.role(nom);
  const i = ctx.config.roles.findIndex((r) => r.nom === nom);
  if (i < 0) return existant;
  const r = ctx.config.roles[i];
  if (existant) {
    // Couleur modifiée dans le fichier depuis la création
    if (r.couleur !== null && existant.colors.primaryColor !== r.couleur) {
      await existant.edit({ colors: { primaryColor: r.couleur }, reason: RAISON })
        .then(() => console.log(`  Couleur mise à jour : ${nom}`), (e) => console.error(`  Couleur de ${nom} non changée : ${e.message}`));
    }
    return existant;
  }
  const role = await ctx.guild.roles.create({
    name: r.nom, hoist: r.separe, mentionable: r.mentionnable, permissions: r.permissions,
    ...(r.couleur !== null ? { colors: { primaryColor: r.couleur } } : {}),
    reason: RAISON,
  });
  console.log(`  Rôle créé : ${nom}`);
  // Discord crée le rôle tout en bas : on remet l'ordre du fichier, comme « npm run construire »
  const moi = ctx.guild.members.me;
  if (moi) {
    const haut = moi.roles.highest;
    const positions = ctx.config.roles.map((x) => ctx.role(x.nom)).filter((x) => x && x.editable)
      .map((x, k) => ({ role: x, position: haut.position - 1 - k }));
    try {
      await ctx.guild.roles.setPositions(positions)
        .catch(() => ctx.guild.roles.setPositions([{ role: haut, position: haut.position }, ...positions]));
    } catch (e) {
      console.error(`  Rôle ${nom} non placé (npm run construire le fera) : ${e.message}`);
    }
  }
  return role;
}

/**
 * Salon texte ouvert aux mêmes personnes que sa catégorie.
 * @param {import('./contexte').Contexte} ctx @param {string} cle
 */
async function salonTexteOuCreer(ctx, cle) {
  const existant = ctx.salonTexte(cle);
  if (existant) return existant;
  const element = ctx.config.trouver(cle);
  const parent = element && /** @type {any} */ (ctx.salon(element.categorie.nom));
  if (!parent) return null; // sans catégorie, le salon serait ouvert à tous
  const salon = await ctx.guild.channels.create({
    name: element.nom, type: ChannelType.GuildText, parent: parent.id,
    topic: ctx.remplir(element.sujet || ''),
    permissionOverwrites: [...parent.permissionOverwrites.cache.values()],
    reason: RAISON,
  });
  console.log(`  Salon créé : ${element.nom}`);
  return salon;
}

module.exports = { roleOuCreer, salonTexteOuCreer };
