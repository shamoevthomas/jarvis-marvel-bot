// @ts-check
// Crée au démarrage un rôle de serveur.yaml qui n'existe pas encore,
// pour qu'une nouveauté marche sans relancer « npm run construire ».

const RAISON = 'Ajouté depuis serveur.yaml';

/**
 * Le rôle prend sa place dans l'ordre du fichier.
 * @param {import('./contexte').Contexte} ctx @param {string} nom
 */
async function roleOuCreer(ctx, nom) {
  const existant = ctx.role(nom);
  if (existant) return existant;
  const i = ctx.config.roles.findIndex((r) => r.nom === nom);
  if (i < 0) return null;
  const r = ctx.config.roles[i];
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

module.exports = { roleOuCreer };
