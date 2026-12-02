// Fonts embedded into the invoice document as data URLs, so the PDF never depends on the internet
// and the Georgian letters are always drawn with the same font.
//   Noto Sans:          Latin letters, digits, punctuation, ₾ (latin-ext) and № (cyrillic)
//   Noto Sans Georgian: Georgian letters
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const WEIGHTS = [400, 600, 700] as const;

interface FontFile {
  family: string;
  pkg: string;
  subset: string;
  /** Same ranges as @fontsource uses, so each character comes from the right file. */
  unicodeRange: string;
}

const FILES: FontFile[] = [
  {
    family: 'Noto Sans',
    pkg: '@fontsource/noto-sans',
    subset: 'latin',
    unicodeRange:
      'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  },
  {
    family: 'Noto Sans',
    pkg: '@fontsource/noto-sans',
    subset: 'latin-ext',
    unicodeRange:
      'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
  },
  {
    family: 'Noto Sans',
    pkg: '@fontsource/noto-sans',
    subset: 'cyrillic',
    unicodeRange: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116',
  },
  {
    family: 'Noto Sans Georgian',
    pkg: '@fontsource/noto-sans-georgian',
    subset: 'georgian',
    unicodeRange: 'U+0589,U+10A0-10FF,U+1C90-1CBA,U+1CBD-1CBF,U+205A,U+2D00-2D2F,U+2E31',
  },
];

function fontPath(file: FontFile, weight: number): string {
  const base = file.pkg.replace('@fontsource/', '');
  const name = `${base}-${file.subset}-${weight}-normal.woff2`;
  // The desktop app ships the font files in one folder beside it.
  if (process.env.BILLIO_FONTS_DIR) return path.join(process.env.BILLIO_FONTS_DIR, name);
  const dir = path.dirname(require.resolve(`${file.pkg}/package.json`));
  return path.join(dir, 'files', name);
}

/** Every font file the documents use, for packing them with the desktop app. */
export function fontFiles(): string[] {
  return FILES.flatMap((file) => WEIGHTS.map((weight) => fontPath(file, weight)));
}

let cached: string | null = null;

/** @font-face rules with the font files inlined. Built once, then reused. */
export function embeddedFontCss(): string {
  if (cached) return cached;
  const rules: string[] = [];
  for (const file of FILES) {
    for (const weight of WEIGHTS) {
      const data = fs.readFileSync(fontPath(file, weight)).toString('base64');
      rules.push(
        `@font-face{font-family:'${file.family}';font-style:normal;font-weight:${weight};font-display:block;` +
          `src:url(data:font/woff2;base64,${data}) format('woff2');unicode-range:${file.unicodeRange};}`,
      );
    }
  }
  cached = rules.join('\n');
  return cached;
}
