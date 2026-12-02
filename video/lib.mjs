// Shared helpers for the presentation video: the scenes and the pronunciation table, both read
// from video/script.md, so the script is the single source of what is said and shown.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const videoDir = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(videoDir, '..');
export const outDir = path.join(root, '.cache', 'video');

/** "## 8. ინვოისის შექმნა" blocks: number, title, screen description and the spoken text. */
export function readScenes() {
  const markdown = fs.readFileSync(path.join(videoDir, 'script.md'), 'utf8');
  const scenes = [];
  for (const block of markdown.split(/\n## /).slice(1)) {
    const heading = /^(\d+)\.\s+(.+)$/m.exec(block);
    if (!heading) continue;
    const text = /\*\*ტექსტი:\*\*\n([\s\S]*?)(?:\n---|\s*$)/.exec(block)?.[1] ?? '';
    scenes.push({
      number: Number(heading[1]),
      title: heading[2].trim(),
      text: text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .join(' '),
    });
  }
  return scenes;
}

/** The "წარმოთქმა" table: what the subtitles show → what the voice says. Longest first. */
export function readPronunciation() {
  const markdown = fs.readFileSync(path.join(videoDir, 'script.md'), 'utf8');
  const section = /## წარმოთქმა([\s\S]*?)\n---/.exec(markdown)?.[1] ?? '';
  const pairs = [];
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length < 4 || cells[1] === '' || cells[1].startsWith('---') || cells[1] === 'სუბტიტრში') continue;
    pairs.push([cells[1], cells[2]]);
  }
  return pairs.sort((a, b) => b[0].length - a[0].length);
}

/** The text as the voice should read it: Latin terms spelled the way they are said in Georgian. */
export function spoken(text, pronunciation) {
  let result = text;
  for (const [written, said] of pronunciation) {
    const escaped = written.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A Georgian case ending after a hyphen joins the word, and a final "ი" gives way to it, as in
    // Georgian itself: "PDF-ის" → "პიდიეფის", "PDF-ში" → "პიდიეფში", "Excel-იდან" → "ექსელიდან",
    // "Billio-ს" → "ბილიოს".
    result = result.replace(new RegExp(`${escaped}(?:-([ა-ჰ]+))?`, 'g'), (_match, ending) =>
      ending ? (said.endsWith('ი') ? said.slice(0, -1) : said) + ending : said,
    );
  }
  return result.replace(/[„“"]/g, '');
}

/** Sentences, split the same way for the written and the spoken text. */
export function sentences(text) {
  return text.split(/(?<=[.!?])\s+/).filter(Boolean);
}

export function env(name) {
  const file = path.join(root, '.env');
  const fromFile = fs.existsSync(file) ? new RegExp(`^${name}=(.*)$`, 'm').exec(fs.readFileSync(file, 'utf8'))?.[1]?.trim() : undefined;
  return process.env[name] ?? fromFile;
}
