// @ts-check
// Code de vérification en image (captcha) : 5 caractères déformés, tournés,
// barrés de traits et parsemés de points, pour qu'un robot ne puisse pas
// simplement le lire. Dessiné en SVG puis converti en PNG.

const { Resvg } = require('@resvg/resvg-js');
const crypto = require('node:crypto');

const POLICES = [
  require.resolve('@expo-google-fonts/bebas-neue/400Regular/BebasNeue_400Regular.ttf'),
  require.resolve('@expo-google-fonts/barlow-condensed/700Bold/BarlowCondensed_700Bold.ttf'),
];

// Sans les caractères qu'on confond : I/1/L, O/0/Q, S/5, Z/2, B/8
const ALPHABET = 'ACDEFGHJKMNPRTUVWXY34679';
const LONGUEUR = 5;
const L = 560; const H = 200;
const COULEURS = ['#FFFFFF', '#F1C40F', '#FF5A5F', '#7FD4FF', '#FFB347'];

const hasard = (min, max) => min + Math.random() * (max - min);
const unParmi = (t) => t[Math.floor(Math.random() * t.length)];

/** Un code au hasard (tiré avec crypto, pas devinable). */
function nouveauCode(longueur = LONGUEUR) {
  let code = '';
  for (let i = 0; i < longueur; i++) code += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return code;
}

/** Ce que la personne a tapé, remis au propre : majuscules, sans espaces ni tirets. */
function normaliser(saisie) {
  return String(saisie || '').toUpperCase().replace(/[\s\-_.]/g, '');
}

/** Une courbe qui traverse l'image de gauche à droite. */
function trait(couleur, epaisseur, opacite) {
  const y = () => hasard(40, H - 40).toFixed(1);
  return `<path d="M ${hasard(-20, 30).toFixed(1)} ${y()} C ${hasard(120, 220).toFixed(1)} ${y()}, ${hasard(320, 440).toFixed(1)} ${y()}, ${hasard(530, 580).toFixed(1)} ${y()}"
    fill="none" stroke="${couleur}" stroke-width="${epaisseur}" stroke-linecap="round" opacity="${opacite}"/>`;
}

/** Le SVG du code (exporté pour les tests). */
function svgCaptcha(code) {
  const pas = (L - 80) / code.length;
  const lettres = [...code].map((c, i) => {
    const x = 40 + pas * i + pas / 2 + hasard(-8, 8);
    const y = H / 2 + hasard(-14, 14);
    const angle = hasard(-28, 28).toFixed(1);
    const penche = hasard(-14, 14).toFixed(1);
    const taille = Math.round(hasard(96, 124));
    const police = Math.random() < 0.5 ? 'font-family="Bebas Neue"' : 'font-family="Barlow Condensed" font-weight="700"';
    const couleur = unParmi(COULEURS);
    return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angle}) skewX(${penche})">
      <text x="0" y="${Math.round(taille * 0.36)}" text-anchor="middle" ${police} font-size="${taille}" fill="${couleur}" stroke="#05050a" stroke-width="2">${c}</text>
    </g>`;
  }).join('\n');

  const points = Array.from({ length: 140 }, () => `<circle cx="${hasard(0, L).toFixed(1)}" cy="${hasard(0, H).toFixed(1)}" r="${hasard(0.8, 2.6).toFixed(1)}" fill="${unParmi(COULEURS)}" opacity="${hasard(0.25, 0.7).toFixed(2)}"/>`).join('');
  const fond = Array.from({ length: 6 }, () => trait(unParmi(['#3a1418', '#1d2a44', '#3b2f0a']), hasard(6, 14).toFixed(1), 0.9)).join('');
  const dessus = Array.from({ length: 3 }, () => trait(unParmi(COULEURS), hasard(2.5, 4.5).toFixed(1), 0.85)).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${L}" height="${H}" viewBox="0 0 ${L} ${H}">
  <defs>
    <linearGradient id="fond" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1c0709"/><stop offset="0.55" stop-color="#0d0c14"/><stop offset="1" stop-color="#07070b"/>
    </linearGradient>
  </defs>
  <rect width="${L}" height="${H}" rx="22" fill="url(#fond)"/>
  ${fond}
  ${points}
  ${lettres}
  ${dessus}
</svg>`;
}

/** L'image PNG du code. @returns {Buffer} */
function imageCaptcha(code) {
  const rendu = new Resvg(svgCaptcha(code), {
    font: { fontFiles: POLICES, loadSystemFonts: false, defaultFontFamily: 'Bebas Neue' },
  }).render();
  return rendu.asPng();
}

module.exports = { nouveauCode, normaliser, imageCaptcha, svgCaptcha, ALPHABET, LONGUEUR };
