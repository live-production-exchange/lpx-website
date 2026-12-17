// Builds the web-ready LPX logo files in static/assets/brand/ from the approved geometry in the
// LPX Graphics Pack. Run with: node scripts/build-brand-assets.mjs
//
// Why this exists: the pack's "transparent" files fill the play-button cutout with solid white (so it
// vanishes on a coloured background), its icons are off-centre in their canvas, and the wordmark is live
// text (so it depends on the viewer having Arial). These outputs use a true cutout, tight view boxes and
// an outlined wordmark. Colours and proportions are exactly the approved ones.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "static", "assets", "brand");
mkdirSync(out, { recursive: true });

export const COLOURS = { yellow: "#FFBE00", grey: "#5F6368", white: "#FFFFFF", black: "#111111" };

const BRACKET_L = "M38 5 C23 5 20 12 20 26 L20 47 C20 57 16 63 7 65 C16 67 20 73 20 83 L20 104 C20 118 23 125 38 125";
const BRACKET_R = "M7 5 C22 5 25 12 25 26 L25 47 C25 57 29 63 38 65 C29 67 25 73 25 83 L25 104 C25 118 22 125 7 125";
const PLAY_OUTER = "M17 7 C9 3 4 9 4 20 L4 96 C4 107 11 113 20 108 L95 67 C106 61 106 53 95 47 Z";
const PLAY_INNER = "M29 31 C25 28 22 31 22 37 L22 79 C22 85 27 88 32 84 L67 64 C73 61 73 56 67 53 Z";
// "LPX" in Arial Bold at 228px, outlined (x=340, baseline y=205 in the symbol's coordinate space).
const WORDMARK =
  "M472.37 205L357.48 205L357.48 43.13L390.43 43.13L390.43 177.5L472.37 177.5L472.37 205M528.81 205L495.86 205L495.86 41.79L548.74 41.79Q578.8 41.79 587.93 44.24Q601.96 47.92 611.42 60.22Q620.88 72.52 620.88 92Q620.88 107.03 615.43 117.27Q609.97 127.52 601.57 133.36Q593.16 139.21 584.48 141.1Q572.68 143.44 550.3 143.44L528.81 143.44L528.81 205M544.73 69.4L528.81 69.4L528.81 115.71L546.85 115.71Q566.33 115.71 572.9 113.15Q579.47 110.59 583.2 105.14Q586.93 99.68 586.93 92.45Q586.93 83.54 581.69 77.75Q576.46 71.96 568.45 70.52Q562.54 69.4 544.73 69.4M670.87 205L631.35 205L687.12 119.83L636.58 41.79L675.1 41.79L707.83 94.23L739.89 41.79L778.08 41.79L727.31 121.06L783.09 205L743.34 205L707.16 148.56";

const symbol = (c) =>
  `<g transform="scale(1.7777778,1.8153846)"><path d="${BRACKET_L}" fill="none" stroke="${c}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></g>` +
  `<g transform="translate(80,16) scale(1.7407407,1.7586207)"><path d="${PLAY_OUTER} ${PLAY_INNER}" fill="${c}" fill-rule="evenodd"/></g>` +
  `<g transform="translate(236,0) scale(1.7777778,1.8153846)"><path d="${BRACKET_R}" fill="none" stroke="${c}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></g>`;

const svg = (viewBox, body, title) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="${title}"><title>${title}</title>${body}</svg>\n`;

for (const [name, colour] of Object.entries(COLOURS)) {
  writeFileSync(join(out, `lpx-lockup-${name}.svg`), svg("-4 -4 794 244", `${symbol(colour)}<path d="${WORDMARK}" fill="${colour}"/>`, "LPX"));
  writeFileSync(join(out, `lpx-icon-${name}.svg`), svg("-4 -4 325 244", symbol(colour), "LPX"));
}

// App icon: white symbol centred on a rounded Primary Yellow square.
writeFileSync(
  join(out, "favicon.svg"),
  svg(
    "0 0 64 64",
    `<rect width="64" height="64" rx="14" fill="${COLOURS.yellow}"/><g transform="translate(8.48,14.43) scale(0.1489)">${symbol(COLOURS.white)}</g>`,
    "LPX",
  ),
);
console.log(`Wrote brand assets to ${out}`);
