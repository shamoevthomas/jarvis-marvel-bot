// @ts-check
// Affiche le lien pour inviter le bot sur ton serveur.
//   npm run lien

require('dotenv').config();
const { Client, Events, GatewayIntentBits } = require('discord.js');
const { expliquerErreur } = require('./outils');

const token = (process.env.DISCORD_TOKEN || '').trim();
if (!token || token.startsWith('colle')) {
  console.error('\n✖ Il manque le token du bot. Copie .env.example en .env et colle le token après DISCORD_TOKEN=\n');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once(Events.ClientReady, async (c) => {
  // permissions=8 : Administrateur (nécessaire pour construire le serveur)
  const lien = `https://discord.com/oauth2/authorize?client_id=${c.user.id}&scope=bot%20applications.commands&permissions=8`;
  console.log(`\nBot : ${c.user.tag}`);
  console.log(`\nLien d'invitation (ouvre-le, choisis ton serveur, valide) :\n\n  ${lien}\n`);
  if (c.guilds.cache.size) {
    console.log('Déjà présent sur :');
    for (const g of c.guilds.cache.values()) console.log(`  ${g.id}  ${g.name}`);
    console.log('');
  }
  await c.destroy();
});
client.login(token).catch((e) => {
  console.error(`\n✖ ${expliquerErreur(e)}\n`);
  process.exit(1);
});
