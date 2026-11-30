import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const OUT_DIR = path.resolve(process.cwd(), "public", "images", "catalog");
const HERO_DIR = path.resolve(process.cwd(), "public", "images", "editorial");

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(HERO_DIR, { recursive: true });

const PRODUCTS = [
  { slug: "crimson-zardozi-bridal-lehenga", bg: "#5C1B30", accent: "#C9A86A", title: "BRIDAL LEHENGA", motif: "arch" },
  { slug: "banarasi-katan-silk-saree-gold", bg: "#651E35", accent: "#D4B67B", title: "BANARASI SILK", motif: "drape" },
  { slug: "ivory-pearl-embroidered-blouse", bg: "#EDE2D1", accent: "#8C6D3B", title: "COUTURE BLOUSE", motif: "diamond" },
  { slug: "champagne-chanderi-anarkali-set", bg: "#E7D9C4", accent: "#651E35", title: "CHANDERI ANARKALI", motif: "arch" },
  { slug: "rosewood-silk-sharara-suit", bg: "#C89D9B", accent: "#4A1828", title: "TISSUE SHARARA", motif: "lotus" },
  { slug: "ivory-chikankari-cotton-kurti", bg: "#F2E9DC", accent: "#7B6135", title: "HANDLOOM KURTI", motif: "diamond" },
  { slug: "midnight-burgundy-draped-gown", bg: "#3F1422", accent: "#D5B67E", title: "RECEPTION GOWN", motif: "drape" },
  { slug: "antique-gold-indo-western-cape-set", bg: "#9B7B46", accent: "#FAF7F0", title: "INDO-WESTERN", motif: "lotus" },
  { slug: "cream-linen-co-ord-kurta-set", bg: "#E5DAC9", accent: "#292525", title: "READY TO WEAR", motif: "diamond" },
  { slug: "pure-raw-silk-fabric-ivory", bg: "#F4EDE1", accent: "#B89A62", title: "MULBERRY RAW SILK", motif: "weave" },
  { slug: "handloom-banarasi-tissue-fabric-gold", bg: "#B89A62", accent: "#3E1422", title: "ZARI BROCADE", motif: "weave" },
];

function buildProductSvg(item) {
  const lightText = ["#5C1B30", "#651E35", "#3F1422", "#9B7B46", "#B89A62"].includes(item.bg);
  const fg = lightText ? "#FAF7F0" : "#292525";

  return `
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="1280" viewBox="0 0 960 1280">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${item.bg}" />
        <stop offset="100%" stop-color="${item.bg}" stop-opacity="0.88" />
      </linearGradient>
      <pattern id="zari" width="80" height="80" patternUnits="userSpaceOnUse">
        <path d="M40 0 L80 40 L40 80 L0 40 Z" fill="none" stroke="${item.accent}" stroke-opacity="0.12" stroke-width="1"/>
      </pattern>
    </defs>
    <rect width="960" height="1280" fill="url(#g)" />
    <rect width="960" height="1280" fill="url(#zari)" />
    <rect x="44" y="44" width="872" height="1192" fill="none" stroke="${item.accent}" stroke-opacity="0.5" stroke-width="2" />
    <path d="M160 1140 L160 440 C160 220 800 220 800 440 L800 1140 Z" fill="none" stroke="${item.accent}" stroke-opacity="0.72" stroke-width="3" />
    <path d="M210 1100 L210 455 C210 275 750 275 750 455 L750 1100 Z" fill="${item.accent}" fill-opacity="0.08" stroke="${item.accent}" stroke-opacity="0.35" stroke-width="1.5" />
    <circle cx="480" cy="540" r="140" fill="none" stroke="${item.accent}" stroke-opacity="0.55" stroke-width="2" />
    <path d="M480 370 L535 540 L480 710 L425 540 Z" fill="${item.accent}" fill-opacity="0.22" stroke="${item.accent}" stroke-width="2" />
    <path d="M360 880 Q480 790 600 880 T700 1050 L260 1050 Z" fill="${item.accent}" fill-opacity="0.14" stroke="${item.accent}" stroke-opacity="0.45" stroke-width="1.5" />
    <text x="480" y="100" text-anchor="middle" font-family="Georgia, serif" font-size="22" letter-spacing="8" fill="${fg}" fill-opacity="0.82">NEW DELHI ATELIER</text>
    <text x="480" y="1185" text-anchor="middle" font-family="Georgia, serif" font-size="30" letter-spacing="6" fill="${fg}">${item.title}</text>
  </svg>`;
}

function buildHeroSvg() {
  return `
  <svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900" viewBox="0 0 1440 900">
    <defs>
      <linearGradient id="hg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#4A1426" />
        <stop offset="55%" stop-color="#651E35" />
        <stop offset="100%" stop-color="#292525" />
      </linearGradient>
      <pattern id="motif" width="60" height="60" patternUnits="userSpaceOnUse">
        <circle cx="30" cy="30" r="22" fill="none" stroke="#B89A62" stroke-opacity="0.14" stroke-width="1"/>
        <path d="M30 8 L52 30 L30 52 L8 30 Z" fill="none" stroke="#B89A62" stroke-opacity="0.12" stroke-width="1"/>
      </pattern>
    </defs>
    <rect width="1440" height="900" fill="url(#hg)" />
    <rect width="1440" height="900" fill="url(#motif)" />
    <path d="M840 860 L840 280 C840 95 1300 95 1300 280 L1300 860 Z" fill="#FAF7F0" fill-opacity="0.06" stroke="#B89A62" stroke-opacity="0.55" stroke-width="2" />
    <path d="M900 860 L900 310 C900 155 1240 155 1240 310 L1240 860 Z" fill="none" stroke="#B89A62" stroke-opacity="0.35" stroke-width="1.5" />
    <circle cx="1070" cy="430" r="115" fill="none" stroke="#B89A62" stroke-opacity="0.5" stroke-width="1.5" />
    <path d="M1070 280 L1120 430 L1070 580 L1020 430 Z" fill="#B89A62" fill-opacity="0.22" stroke="#B89A62" stroke-width="2" />
  </svg>`;
}

async function run() {
  for (const item of PRODUCTS) {
    const svgBuffer = Buffer.from(buildProductSvg(item));
    await sharp(svgBuffer).resize(280, 373).webp({ quality: 72, effort: 6 }).toFile(path.join(OUT_DIR, `${item.slug}-thumb.webp`));
    await sharp(svgBuffer).resize(480, 640).webp({ quality: 74, effort: 6 }).toFile(path.join(OUT_DIR, `${item.slug}-card.webp`));
    await sharp(svgBuffer).resize(900, 1200).webp({ quality: 78, effort: 6 }).toFile(path.join(OUT_DIR, `${item.slug}-detail.webp`));
  }

  await sharp(Buffer.from(buildHeroSvg()))
    .resize(1280, 800)
    .webp({ quality: 76, effort: 6 })
    .toFile(path.join(HERO_DIR, "hero-atelier.webp"));

  console.info(`Generated WebP variants for ${PRODUCTS.length} products + hero image.`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
