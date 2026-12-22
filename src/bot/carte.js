// @ts-check
// Cartes de niveau en image : « level up » (GIF animé, le viseur tourne)
// et profil (/niveau, PNG). Dessinées en SVG puis converties, avec des
// polices fournies (même rendu sur Windows, Mac ou un serveur Linux).

const { Resvg, renderAsync } = require('@resvg/resvg-js');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { GIFEncoder, quantize, applyPalette } = require('gifenc');

const POLICES = [
  require.resolve('@expo-google-fonts/bebas-neue/400Regular/BebasNeue_400Regular.ttf'),
  require.resolve('@expo-google-fonts/barlow-condensed/500Medium/BarlowCondensed_500Medium.ttf'),
  require.resolve('@expo-google-fonts/barlow-condensed/700Bold/BarlowCondensed_700Bold.ttf'),
];

const L = 1000; const H = 300;

const echapper = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
/** Les emoji ne s'affichent pas dans l'image : on les retire du pseudo. */
const nettoyer = (t, max) => {
  const s = String(t).replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu, '').replace(/\s+/g, ' ').trim() || 'Membre';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const nombre = (n) => Math.round(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');

/** Récupère l'avatar en PNG (data URI), ou null. */
async function chargerAvatar(url) {
  try {
    const rep = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!rep.ok) return null;
    const type = rep.headers.get('content-type') || 'image/png';
    return `data:${type};base64,${Buffer.from(await rep.arrayBuffer()).toString('base64')}`;
  } catch {
    return null;
  }
}

function defs() {
  return `
  <defs>
    <linearGradient id="fond" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1c0709"/><stop offset="0.55" stop-color="#0d0c14"/><stop offset="1" stop-color="#07070b"/>
    </linearGradient>
    <linearGradient id="barre" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#B3141A"/><stop offset="0.7" stop-color="#E62429"/><stop offset="1" stop-color="#F1C40F"/>
    </linearGradient>
    <linearGradient id="or" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFE08A"/><stop offset="1" stop-color="#E0A800"/>
    </linearGradient>
    <radialGradient id="halo" cx="0.15" cy="0.5" r="0.45">
      <stop offset="0" stop-color="#E62429" stop-opacity="0.35"/><stop offset="1" stop-color="#E62429" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="rond"><circle cx="150" cy="150" r="92"/></clipPath>
    <clipPath id="cadre"><rect width="${L}" height="${H}" rx="26"/></clipPath>
    <filter id="lueur" x="-20%" y="-40%" width="140%" height="180%">
      <feGaussianBlur stdDeviation="6" result="f"/><feMerge><feMergeNode in="f"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="lueurForte" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="5" result="f"/><feMerge><feMergeNode in="f"/><feMergeNode in="f"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>`;
}

const dessous = () => `<g clip-path="url(#cadre)">
    <rect width="${L}" height="${H}" fill="url(#fond)"/>
    <rect width="${L}" height="${H}" fill="url(#halo)"/>
  </g>`;

const dessus = () => `<rect x="0" y="0" width="10" height="${H}" fill="#E62429" clip-path="url(#cadre)"/>
  <rect x="1.5" y="1.5" width="${L - 3}" height="${H - 3}" rx="25" fill="none" stroke="#E62429" stroke-opacity="0.45" stroke-width="3"/>`;

// Le viseur, à droite. Chaque anneau répète son motif n fois sur le tour,
// pour qu'une boucle de l'animation se raccorde sans saut.
const CX = 905; const CY = 150;
const ANNEAUX = [
  // rayon, épaisseur, couleur, motif, répétitions, périodes parcourues par boucle (signe = sens), opacité
  { r: 236, e: 9, c: '#E62429', motif: [1.4, 8.6], n: 150, tours: 2, o: 0.35 },
  { r: 210, e: 10, c: '#E62429', motif: [160, 24, 50, 24, 90, 24], n: 4, tours: 1, o: 1 },
  { r: 188, e: 4, c: 'url(#or)', motif: [2, 12], n: 84, tours: -3, o: 1 },
  { r: 160, e: 4, c: '#ff4a50', motif: [260, 80, 120, 80], n: 2, tours: -1, o: 1 },
  { r: 128, e: 3, c: '#F1C40F', motif: [70, 30, 12, 30], n: 5, tours: 2, o: 0.7 },
];

/** Le viseur à l'instant t (de 0 à 1 sur une boucle). */
function anneaux(t = 0) {
  const pulsation = 0.55 + 0.17 * Math.sin(2 * Math.PI * t);
  const cercles = ANNEAUX.map((a) => {
    const tour = 2 * Math.PI * a.r;
    const total = a.motif.reduce((x, y) => x + y, 0);
    const motif = a.motif.map((v) => ((v * tour) / a.n / total).toFixed(2)).join(' ');
    const angle = ((a.tours * 360) / a.n) * t;
    return `<circle r="${a.r}" stroke="${a.c}" stroke-width="${a.e}" stroke-dasharray="${motif}" opacity="${a.o}" transform="rotate(${angle.toFixed(3)})"/>`;
  }).join('');
  // Deux éclats lumineux qui balaient l'anneau principal
  const tour = 2 * Math.PI * 210;
  const balayage = `<circle r="210" stroke="#ff7a7e" stroke-width="12" stroke-dasharray="${(tour * 0.06).toFixed(2)} ${(tour * 0.44).toFixed(2)}"
    transform="rotate(${(180 * t).toFixed(3)})" opacity="${(0.45 + 0.35 * Math.sin(2 * Math.PI * t + 1)).toFixed(3)}" filter="url(#lueurForte)"/>`;
  // (le balayage reste hors du découpage : resvg n'affiche plus rien quand un
  // filtre de lueur se trouve sous un clip-path ; il ne touche pas les coins)
  const groupe = (contenu) => `<g fill="none" stroke-linecap="round" opacity="${pulsation.toFixed(3)}" transform="translate(${CX} ${CY})">${contenu}</g>`;
  return `<g clip-path="url(#cadre)">${groupe(cercles)}</g>${groupe(balayage)}`;
}

/** Ancienne version fixe (utilisée par la carte de profil). */
const fond = () => `${defs()}${dessous()}${anneaux(0)}${dessus()}`;

function avatar(dataUri, pseudo) {
  const image = dataUri
    ? `<image href="${dataUri}" x="58" y="58" width="184" height="184" clip-path="url(#rond)" preserveAspectRatio="xMidYMid slice"/>`
    : `<circle cx="150" cy="150" r="92" fill="#2a1216"/><text x="150" y="178" text-anchor="middle" font-family="Bebas Neue" font-size="90" fill="#ffffff">${echapper(nettoyer(pseudo, 99).slice(0, 1).toUpperCase())}</text>`;
  return `${image}
  <circle cx="150" cy="150" r="100" fill="none" stroke="url(#or)" stroke-width="6" filter="url(#lueur)"/>
  <circle cx="150" cy="150" r="112" fill="none" stroke="#E62429" stroke-width="3" stroke-dasharray="40 14" opacity="0.9"/>`;
}

/** Rendu PNG sans bloquer le bot (fait sur un autre fil). */
async function rendre(svg) {
  const image = await renderAsync(svg, {
    fitTo: { mode: 'width', value: L },
    font: { fontFiles: POLICES, loadSystemFonts: true, defaultFontFamily: 'Barlow Condensed' },
  });
  return image.asPng();
}

const IMAGES = 36;      // images par boucle
const DELAI = 60;       // ms entre deux images (boucle d'environ 2 s)
const X_ANIME = 640;    // seule la partie droite bouge : on ne redessine qu'elle

const svgDe = (contenu, x = 0) => `<svg xmlns="http://www.w3.org/2000/svg" width="${L - x}" height="${H}" viewBox="${x} 0 ${L - x} ${H}">${contenu}</svg>`;
const pixels = (svg, polices = false) => new Resvg(svg, {
  font: polices ? { fontFiles: POLICES, loadSystemFonts: true, defaultFontFamily: 'Barlow Condensed' } : { loadSystemFonts: false },
}).render();

/**
 * Assemble les images en un GIF qui tourne en boucle. Après la première image,
 * seuls les pixels qui changent sont écrits (le reste est « transparent » =
 * inchangé), ce qui garde le fichier léger.
 * @param {Uint8Array} premiere  image complète (RGBA, L × H)
 * @param {Uint8Array[]} suivantes  partie droite (RGBA, (L - X_ANIME) × H)
 */
function encoderGif(premiere, suivantes) {
  const TRANSPARENT = 255;
  const palette = quantize(premiere, 255);
  while (palette.length < 256) palette.push([0, 0, 0]);
  const indexer = (rgba) => {
    const idx = applyPalette(rgba, palette.slice(0, 255));
    for (let p = 0; p < idx.length; p++) if (rgba[p * 4 + 3] < 128) idx[p] = TRANSPARENT;
    return idx;
  };
  const gif = GIFEncoder();
  const affiche = indexer(premiere); // ce qui est à l'écran
  gif.writeFrame(affiche, L, H, { palette, delay: DELAI, repeat: 0, transparent: true, transparentIndex: TRANSPARENT, dispose: 1 });
  const lp = L - X_ANIME;
  for (const rgba of suivantes) {
    const partie = indexer(rgba);
    const image = new Uint8Array(L * H).fill(TRANSPARENT);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < lp; x++) {
        const v = partie[y * lp + x]; const p = y * L + X_ANIME + x;
        if (v !== affiche[p] && v !== TRANSPARENT) { image[p] = v; affiche[p] = v; }
      }
    }
    gif.writeFrame(image, L, H, { delay: DELAI, transparent: true, transparentIndex: TRANSPARENT, dispose: 1 });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

/** @param {{ pseudo: string, avatarUrl: string, niveau: number, role?: string | null, debloque?: string | null }} d */
async function dessinerLevelUp(d) {
  const lignes = [d.role && `NOUVEAU RÔLE : ${nettoyer(d.role, 34).toUpperCase()}`, d.debloque && nettoyer(d.debloque, 40).toUpperCase()].filter(Boolean);
  const premierPlan = `${dessus()}
  ${avatar(await chargerAvatar(d.avatarUrl), d.pseudo)}
  <text x="300" y="92" font-family="Bebas Neue" font-size="40" letter-spacing="6" fill="url(#or)">LEVEL UP !</text>
  <text x="296" y="${lignes.length ? 192 : 205}" font-family="Bebas Neue" font-size="${lignes.length ? 118 : 130}" fill="#ffffff" filter="url(#lueur)">NIVEAU ${d.niveau}</text>
  <text x="300" y="${lignes.length ? 228 : 250}" font-family="Barlow Condensed" font-weight="500" font-size="34" fill="#d9d9e3">${echapper(nettoyer(d.pseudo, 30))}</text>
  ${lignes.map((t, k) => `<text x="300" y="${264 + k * 26}" font-family="Barlow Condensed" font-weight="700" font-size="24" letter-spacing="1" fill="#F1C40F">${echapper(t)}</text>`).join('')}`;
  // Fond et premier plan rendus une fois (le texte demande les polices), puis
  // réutilisés comme images fixes autour du viseur qui tourne.
  const png = (contenu) => `data:image/png;base64,${pixels(svgDe(`${defs()}${contenu}`), true).asPng().toString('base64')}`;
  const imgFond = `<image href="${png(dessous())}" x="0" y="0" width="${L}" height="${H}"/>`;
  const imgDessus = `<image href="${png(premierPlan)}" x="0" y="0" width="${L}" height="${H}"/>`;
  const image = (t, x = 0) => pixels(svgDe(`${defs()}${imgFond}${anneaux(t)}${imgDessus}`, x)).pixels;
  const suivantes = [];
  for (let k = 1; k < IMAGES; k++) suivantes.push(image(k / IMAGES, X_ANIME));
  return encoderGif(image(0), suivantes);
}

/**
 * Carte de profil (/niveau).
 * @param {{ pseudo: string, avatarUrl: string, niveau: number, rang: number, xpDansNiveau: number, xpNiveau: number, xpTotale: number, messages: number, minutesVocal: number, prochain?: string | null }} d
 */
async function carteProfil(d) {
  const fraction = Math.max(0, Math.min(1, d.xpDansNiveau / Math.max(1, d.xpNiveau)));
  const largeurBarre = 640;
  const heures = Math.floor(d.minutesVocal / 60); const minutes = d.minutesVocal % 60;
  const vocal = heures ? `${heures} H ${String(minutes).padStart(2, '0')}` : `${minutes} MIN`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${L}" height="${H}" viewBox="0 0 ${L} ${H}">
  ${fond()}
  ${avatar(await chargerAvatar(d.avatarUrl), d.pseudo)}
  <text x="300" y="98" font-family="Barlow Condensed" font-weight="700" font-size="50" fill="#ffffff">${echapper(nettoyer(d.pseudo, 22))}</text>
  <text x="${300 + largeurBarre}" y="70" text-anchor="end" font-family="Bebas Neue" font-size="30" letter-spacing="2" fill="#9a9aab">RANG <tspan fill="#ffffff" font-size="44">#${d.rang}</tspan></text>
  <text x="${300 + largeurBarre}" y="112" text-anchor="end" font-family="Bebas Neue" font-size="30" letter-spacing="2" fill="#9a9aab">NIVEAU <tspan fill="url(#or)" font-size="54">${d.niveau}</tspan></text>
  <text x="300" y="160" font-family="Barlow Condensed" font-weight="500" font-size="24" fill="#c9c9d6">${nombre(d.xpDansNiveau)} / ${nombre(d.xpNiveau)} XP</text>
  <text x="${300 + largeurBarre}" y="160" text-anchor="end" font-family="Barlow Condensed" font-weight="500" font-size="24" fill="#9a9aab">${nombre(d.xpTotale)} XP AU TOTAL</text>
  <rect x="300" y="174" width="${largeurBarre}" height="30" rx="15" fill="#24232f"/>
  <rect x="300" y="174" width="${Math.max(30, largeurBarre * fraction)}" height="30" rx="15" fill="url(#barre)" filter="url(#lueur)"/>
  <text x="300" y="246" font-family="Barlow Condensed" font-weight="700" font-size="26" letter-spacing="1" fill="#ffffff">${nombre(d.messages)} <tspan fill="#9a9aab" font-weight="500">MESSAGES</tspan><tspan dx="16" fill="#E62429">/</tspan><tspan dx="16">${vocal}</tspan> <tspan fill="#9a9aab" font-weight="500">EN VOCAL</tspan></text>
  ${d.prochain ? `<text x="300" y="276" font-family="Barlow Condensed" font-weight="500" font-size="22" fill="#F1C40F">${echapper(nettoyer(d.prochain, 70))}</text>` : ''}
</svg>`;
  return rendre(svg);
}

// Le GIF demande environ 4 s de calcul : il est fait dans un fil à part
// (worker), une carte à la fois, pour que le bot continue de répondre.
let file = Promise.resolve();

/**
 * Carte « niveau supérieur », en GIF animé (environ 2 s qui tournent en boucle).
 * @param {{ pseudo: string, avatarUrl: string, niveau: number, role?: string | null, debloque?: string | null }} d
 * @returns {Promise<Buffer>}
 */
function carteLevelUp(d) {
  const tache = file.then(() => new Promise((ok, ko) => {
    const w = new Worker(__filename, { workerData: { tache: 'levelup', d } });
    w.once('message', (m) => (m.erreur ? ko(new Error(m.erreur)) : ok(Buffer.from(m.gif))));
    w.once('error', ko);
    w.once('exit', (code) => { if (code) ko(new Error(`le dessin s'est arrêté (code ${code})`)); });
  }));
  file = tache.catch(() => {});
  return /** @type {Promise<Buffer>} */ (tache);
}

if (!isMainThread && workerData && workerData.tache === 'levelup' && parentPort) {
  const port = parentPort;
  dessinerLevelUp(workerData.d)
    .then((gif) => port.postMessage({ gif }))
    .catch((e) => port.postMessage({ erreur: e.message }));
}

module.exports = { carteLevelUp, carteProfil };
