// @ts-check
// Dates à l'heure de Paris et durées (« 10m », « 2h », « 3j »).

const FUSEAU = 'Europe/Paris';

/** Décalage (en minutes) entre l'heure de Paris et UTC à l'instant t. */
function decalageParis(t) {
  const morceaux = new Intl.DateTimeFormat('en-US', {
    timeZone: FUSEAU, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(t));
  const g = Object.fromEntries(morceaux.map((p) => [p.type, p.value]));
  const commeUtc = Date.UTC(Number(g.year), Number(g.month) - 1, Number(g.day), Number(g.hour), Number(g.minute));
  return Math.round((commeUtc - Math.floor(t / 60000) * 60000) / 60000);
}

/** Instant (ms) correspondant à une date et une heure « à Paris ». */
function instantParis(annee, mois, jour, heure, minute) {
  const naif = Date.UTC(annee, mois - 1, jour, heure, minute);
  let t = naif - decalageParis(naif) * 60000;
  t = naif - decalageParis(t) * 60000; // corrige autour des changements d'heure
  return t;
}

/** Date du jour à Paris : { annee, mois, jour } */
function aujourdhuiParis(maintenant = Date.now()) {
  const g = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: FUSEAU, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(maintenant)).map((p) => [p.type, p.value]));
  return { annee: Number(g.year), mois: Number(g.month), jour: Number(g.day) };
}

/**
 * Lit une date et une heure tapées par un membre.
 * Date : « 25/12 », « 25/12/2026 », « aujourd'hui », « demain ».
 * Heure : « 21h », « 21h30 », « 21:30 ».
 * @returns {{ ok: true, t: number } | { ok: false, erreur: string }}
 */
function lireDateHeure(texteDate, texteHeure, maintenant = Date.now()) {
  const d = String(texteDate || '').trim().toLowerCase();
  const h = String(texteHeure || '').trim().toLowerCase().replace(/\s/g, '');
  const auj = aujourdhuiParis(maintenant);
  let annee; let mois; let jour;
  if (/^(aujourd'?hui|auj|ce soir)$/.test(d)) ({ annee, mois, jour } = auj);
  else if (d === 'demain') {
    const demain = new Date(Date.UTC(auj.annee, auj.mois - 1, auj.jour + 1));
    annee = demain.getUTCFullYear(); mois = demain.getUTCMonth() + 1; jour = demain.getUTCDate();
  } else {
    const m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(d);
    if (!m) return { ok: false, erreur: 'Date illisible. Écris par exemple « 25/12 », « 25/12/2026 » ou « demain ».' };
    jour = Number(m[1]); mois = Number(m[2]);
    annee = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : auj.annee;
    // « 05/01 » tapé en décembre = janvier prochain
    if (!m[3] && (mois < auj.mois || (mois === auj.mois && jour < auj.jour))) annee += 1;
  }
  const mh = /^(\d{1,2})(?:[h:](\d{2})?)?$/.exec(h);
  if (!mh) return { ok: false, erreur: 'Heure illisible. Écris par exemple « 21h », « 21h30 » ou « 21:30 ».' };
  const heure = Number(mh[1]); const minute = Number(mh[2] || 0);
  if (heure > 23 || minute > 59) return { ok: false, erreur: 'Heure impossible.' };
  const verif = new Date(Date.UTC(annee, mois - 1, jour));
  if (verif.getUTCMonth() !== mois - 1 || verif.getUTCDate() !== jour) return { ok: false, erreur: 'Cette date n\'existe pas.' };
  return { ok: true, t: instantParis(annee, mois, jour, heure, minute) };
}

const UNITES = { s: 1000, m: 60000, min: 60000, h: 3600000, j: 86400000, d: 86400000, sem: 604800000, w: 604800000 };

/** « 10m », « 2h », « 3j », « 1sem » → millisecondes (null si illisible). */
function lireDuree(texte) {
  const m = /^(\d+)\s*(s|min|m|h|j|d|sem|w)$/i.exec(String(texte || '').trim());
  if (!m) return null;
  return Number(m[1]) * UNITES[m[2].toLowerCase()];
}

/** 5400000 → « 1 h 30 min » */
function ecrireDuree(ms) {
  const min = Math.round(ms / 60000);
  const j = Math.floor(min / 1440); const h = Math.floor((min % 1440) / 60); const mn = min % 60;
  return [j && `${j} j`, h && `${h} h`, mn && `${mn} min`].filter(Boolean).join(' ') || 'moins d\'une minute';
}

/** Horodatage Discord : s'affiche à l'heure locale de chaque membre. */
const horodatage = (t, style = 'F') => `<t:${Math.floor(t / 1000)}:${style}>`;

module.exports = { lireDateHeure, lireDuree, ecrireDuree, horodatage, instantParis, aujourdhuiParis };
