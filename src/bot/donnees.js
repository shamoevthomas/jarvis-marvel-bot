// @ts-check
// Données du bot : un fichier SQLite (data/bot.sqlite), intégré à Node.
// XP, vocaux perso, tickets, watch parties, news déjà vues, sanctions.

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS membres (
  id TEXT PRIMARY KEY,
  xp INTEGER NOT NULL DEFAULT 0,
  messages INTEGER NOT NULL DEFAULT 0,
  minutes_vocal INTEGER NOT NULL DEFAULT 0,
  dernier_xp INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS etat (cle TEXT PRIMARY KEY, valeur TEXT);
CREATE TABLE IF NOT EXISTS vocaux (
  salon_id TEXT PRIMARY KEY,
  proprio_id TEXT NOT NULL,
  prive INTEGER NOT NULL DEFAULT 0,
  panneau_id TEXT,
  cree_le INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tickets (
  salon_id TEXT PRIMARY KEY,
  numero INTEGER NOT NULL,
  membre_id TEXT NOT NULL,
  motif TEXT,
  ouvert_le INTEGER NOT NULL,
  pris_par TEXT
);
CREATE TABLE IF NOT EXISTS watchparties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hote_id TEXT NOT NULL,
  titre TEXT NOT NULL,
  debut INTEGER NOT NULL,
  fin INTEGER NOT NULL,
  salon_id TEXT,
  event_id TEXT,
  message_id TEXT,
  statut TEXT NOT NULL DEFAULT 'prevue',
  cree_le INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS news_vues (cle TEXT PRIMARY KEY, titre TEXT, salon TEXT, poste INTEGER NOT NULL DEFAULT 0, vu_le INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sanctions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  membre_id TEXT NOT NULL,
  type TEXT NOT NULL,
  raison TEXT,
  auteur_id TEXT,
  duree INTEGER,
  date INTEGER NOT NULL,
  actif INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS bans_temporaires (membre_id TEXT PRIMARY KEY, fin INTEGER NOT NULL, raison TEXT);
CREATE TABLE IF NOT EXISTS concours (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  salon_id TEXT NOT NULL,
  message_id TEXT,
  lot TEXT NOT NULL,
  gagnants INTEGER NOT NULL DEFAULT 1,
  fin INTEGER NOT NULL,
  auteur_id TEXT NOT NULL,
  participants TEXT NOT NULL DEFAULT '[]',
  statut TEXT NOT NULL DEFAULT 'en_cours'
);
`;

/** Colonnes ajoutées après coup (une base déjà créée les reçoit au démarrage). */
const AJOUTS = [
  ['watchparties', 'plateforme', 'TEXT'],
  ['watchparties', 'details', 'TEXT'],
  ['watchparties', 'demande_id', 'TEXT'],
  ['watchparties', 'valide_par', 'TEXT'],
];

/** @param {string} fichier  chemin du fichier, ou ':memory:' pour les tests */
function ouvrirDonnees(fichier) {
  if (fichier !== ':memory:') fs.mkdirSync(path.dirname(fichier), { recursive: true });
  const db = new DatabaseSync(fichier);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  for (const [table, colonne, type] of AJOUTS) {
    const existe = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === colonne);
    if (!existe) db.exec(`ALTER TABLE ${table} ADD COLUMN ${colonne} ${type}`);
  }

  const cache = new Map();
  /** @param {string} sql */
  const q = (sql) => {
    if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
    return cache.get(sql);
  };

  return {
    db,
    /** @returns {any} */ un: (sql, ...p) => q(sql).get(...p),
    /** @returns {any[]} */ tous: (sql, ...p) => q(sql).all(...p),
    /** @returns {any} */ faire: (sql, ...p) => q(sql).run(...p),

    lireEtat(cle) {
      const ligne = q('SELECT valeur FROM etat WHERE cle = ?').get(cle);
      return ligne ? JSON.parse(String(ligne.valeur)) : null;
    },
    ecrireEtat(cle, valeur) {
      q('INSERT INTO etat (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur').run(cle, JSON.stringify(valeur));
    },

    membre(id) {
      return q('SELECT * FROM membres WHERE id = ?').get(id)
        || { id, xp: 0, messages: 0, minutes_vocal: 0, dernier_xp: 0 };
    },
    /** Ajoute de l'XP (et des compteurs) ; renvoie la ligne à jour. */
    ajouterXp(id, xp, { messages = 0, minutes = 0, dernierXp = null } = {}) {
      q(`INSERT INTO membres (id, xp, messages, minutes_vocal, dernier_xp) VALUES (?, ?, ?, ?, COALESCE(?, 0))
         ON CONFLICT(id) DO UPDATE SET xp = MAX(0, xp + excluded.xp), messages = messages + excluded.messages,
         minutes_vocal = minutes_vocal + excluded.minutes_vocal, dernier_xp = COALESCE(?, dernier_xp)`)
        .run(id, xp, messages, minutes, dernierXp, dernierXp);
      q('UPDATE membres SET xp = 0 WHERE id = ? AND xp < 0').run(id);
      return q('SELECT * FROM membres WHERE id = ?').get(id);
    },
    definirXp(id, xp) {
      q(`INSERT INTO membres (id, xp) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET xp = excluded.xp`).run(id, Math.max(0, xp));
      return q('SELECT * FROM membres WHERE id = ?').get(id);
    },

    fermer() { db.close(); },
  };
}

/** @typedef {ReturnType<typeof ouvrirDonnees>} Donnees */

module.exports = { ouvrirDonnees };
