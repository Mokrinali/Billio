// Voice-over for every scene with ElevenLabs (George, eleven_v4, Georgian), plus subtitles timed
// to the spoken words. Each scene is cached by its text: running again costs nothing unless a
// scene's text changed.
//   node video/voice.mjs            all scenes
//   node video/voice.mjs 3 8        only scenes 3 and 8
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env, outDir, readPronunciation, readScenes, sentences, spoken } from './lib.mjs';

export const VOICE = { name: 'George - Warm, Captivating Storyteller', model: 'eleven_v4', language: 'ka' };
const voiceDir = path.join(outDir, 'voice');

const key = env('ELEVENLABS_API_KEY');
const api = (pathName, init = {}) =>
  fetch(`https://api.elevenlabs.io${pathName}`, {
    ...init,
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', ...init.headers },
  });

async function voiceId() {
  const response = await api(`/v2/voices?search=${encodeURIComponent('George')}&page_size=20`);
  if (!response.ok) throw new Error(`ElevenLabs voices: ${response.status} ${await response.text()}`);
  const voice = (await response.json()).voices.find((v) => v.name === VOICE.name);
  if (!voice) throw new Error(`Voice "${VOICE.name}" not found`);
  return voice.voice_id;
}

const srtTime = (seconds) => {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};

/**
 * Subtitle cues: one per sentence of the written text, timed by the spoken sentence it matches.
 * A long sentence is split at the comma nearest its middle, so no cue runs over two lines.
 */
function cues(writtenText, spokenText, alignment) {
  const chars = alignment.characters;
  const starts = alignment.character_start_times_seconds;
  const ends = alignment.character_end_times_seconds;
  const joined = chars.join('');
  const written = sentences(writtenText);
  const said = sentences(spokenText);
  if (written.length !== said.length) throw new Error(`Sentence count differs: ${written.length} vs ${said.length}`);

  const result = [];
  let cursor = 0;
  said.forEach((sentence, index) => {
    const at = joined.indexOf(sentence, cursor);
    if (at < 0) throw new Error(`Spoken sentence not found in alignment: ${sentence}`);
    cursor = at + sentence.length;
    const parts = splitLong(written[index], sentence);
    let offset = at;
    for (const [writtenPart, saidPart] of parts) {
      const from = joined.indexOf(saidPart, offset);
      const to = from + saidPart.length - 1;
      offset = to + 1;
      result.push({ start: starts[from], end: ends[to], text: writtenPart });
    }
  });
  return result;
}

const MAX_CUE = 84;
function splitLong(written, said) {
  if (written.length <= MAX_CUE) return [[written, said]];
  const commas = (text) => [...text.matchAll(/, /g)].map((m) => m.index);
  const w = commas(written);
  const s = commas(said);
  if (w.length === 0 || w.length !== s.length) return [[written, said]];
  let best = 0;
  w.forEach((position, i) => {
    if (Math.abs(position - written.length / 2) < Math.abs(w[best] - written.length / 2)) best = i;
  });
  const left = [written.slice(0, w[best] + 1), said.slice(0, s[best] + 1)];
  const right = [written.slice(w[best] + 2), said.slice(s[best] + 2)];
  return [...splitLong(...left).map((pair) => pair), ...splitLong(...right)];
}

export function scenePaths(number) {
  const base = path.join(voiceDir, `scene-${String(number).padStart(2, '0')}`);
  return { audio: `${base}.mp3`, srt: `${base}.srt`, meta: `${base}.json` };
}

async function main() {
  if (!key) throw new Error('ELEVENLABS_API_KEY is missing (put it in .env)');
  fs.mkdirSync(voiceDir, { recursive: true });
  const only = process.argv.slice(2).map(Number);
  const pronunciation = readPronunciation();
  const id = await voiceId();
  let spent = 0;

  for (const scene of readScenes()) {
    if (only.length > 0 && !only.includes(scene.number)) continue;
    const said = spoken(scene.text, pronunciation);
    const hash = crypto.createHash('sha1').update(JSON.stringify([VOICE, said])).digest('hex').slice(0, 12);
    const paths = scenePaths(scene.number);
    const old = fs.existsSync(paths.meta) ? JSON.parse(fs.readFileSync(paths.meta, 'utf8')) : null;
    if (old?.hash === hash && fs.existsSync(paths.audio)) {
      console.log(`scene ${scene.number}: unchanged`);
      continue;
    }

    const response = await api(`/v1/text-to-speech/${id}/with-timestamps?output_format=mp3_44100_128`, {
      method: 'POST',
      body: JSON.stringify({ text: said, model_id: VOICE.model, language_code: VOICE.language }),
    });
    if (!response.ok) throw new Error(`scene ${scene.number}: ElevenLabs ${response.status} ${await response.text()}`);
    spent += Number(response.headers.get('character-cost') ?? 0);
    const data = await response.json();
    fs.writeFileSync(paths.audio, Buffer.from(data.audio_base64, 'base64'));

    const list = cues(scene.text, said, data.alignment);
    fs.writeFileSync(paths.srt, list.map((cue, i) => `${i + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}\n`).join('\n'));
    const duration = data.alignment.character_end_times_seconds.at(-1);
    fs.writeFileSync(paths.meta, JSON.stringify({ hash, title: scene.title, duration, cues: list }, null, 2));
    console.log(`scene ${scene.number}: ${duration.toFixed(1)} s, ${list.length} subtitles`);
  }
  console.log(`credits used: ${spent}`);
}

if (path.resolve(process.argv[1] ?? '') === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  await main();
}
