// Puts the presentation video together: node video/build.mjs
// Cuts each scene out of the recording, lays its voice-over under it, joins the scenes in order and
// burns in the Georgian subtitles. Also writes the subtitles as a separate .srt file.
// Needs ffmpeg on the PATH, the voice-over (video/voice.mjs) and the recording (video/record.mjs).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { outDir, root } from './lib.mjs';
import { TAIL } from './record-settings.mjs';
import { scenePaths } from './voice.mjs';

const recordingDir = path.join(outDir, 'recording');
const buildDir = path.join(outDir, 'build');
const fontsDir = path.join(buildDir, 'fonts');
fs.rmSync(buildDir, { recursive: true, force: true });
fs.mkdirSync(fontsDir, { recursive: true });

const marks = JSON.parse(fs.readFileSync(path.join(recordingDir, 'marks.json'), 'utf8'));
const take = path.join(recordingDir, 'take.webm');
const SCENES = Array.from({ length: 17 }, (_, i) => i + 1);

function ffmpeg(args, cwd = buildDir) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`ffmpeg failed:\n${result.stderr}`);
}

// The app's own font for the subtitles.
for (const weight of ['500', '600']) {
  fs.copyFileSync(
    path.join(root, 'node_modules', '@fontsource', 'noto-sans-georgian', 'files', `noto-sans-georgian-georgian-${weight}-normal.woff`),
    path.join(fontsDir, `NotoSansGeorgian-${weight}.woff`),
  );
}

// ---------- 1. Each scene: its part of the recording and its voice ----------
const parts = [];
let offset = 0;
const allCues = [];
for (const n of SCENES) {
  const meta = JSON.parse(fs.readFileSync(scenePaths(n).meta, 'utf8'));
  if (marks[n] === undefined) throw new Error(`Scene ${n} is not in the recording`);
  const length = meta.duration + TAIL;
  const part = `scene-${String(n).padStart(2, '0')}.mp4`;
  ffmpeg([
    '-ss', marks[n].toFixed(3), '-t', length.toFixed(3), '-i', take,
    '-i', scenePaths(n).audio,
    '-filter_complex', `[0:v]fps=30,scale=1920:1080:flags=lanczos,format=yuv420p[v];[1:a]aresample=48000,apad[a]`,
    '-map', '[v]', '-map', '[a]', '-t', length.toFixed(3),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-c:a', 'aac', '-b:a', '192k',
    part,
  ]);
  for (const cue of meta.cues) allCues.push({ start: offset + cue.start, end: offset + cue.end, text: cue.text });
  parts.push(part);
  offset += length;
  console.log(`scene ${n}: ${length.toFixed(1)} s`);
}

// ---------- 2. Joined ----------
fs.writeFileSync(path.join(buildDir, 'parts.txt'), parts.map((part) => `file '${part}'`).join('\n'));
ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'parts.txt', '-c', 'copy', 'joined.mp4']);

// ---------- 3. Subtitles ----------
const srtTime = (seconds) => {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (value, width = 2) => String(value).padStart(width, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};
const srt = allCues.map((cue, i) => `${i + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}\n`).join('\n');
fs.writeFileSync(path.join(buildDir, 'subtitles.srt'), srt);

const style = [
  'FontName=Noto Sans Georgian',
  'FontSize=13',
  'Bold=0',
  'PrimaryColour=&H00FFFFFF',
  'BorderStyle=3',
  'Outline=6',
  'Shadow=0',
  'OutlineColour=&H50101815',
  'BackColour=&H50101815',
  'MarginV=22',
  'MarginL=40',
  'MarginR=40',
].join(',');
const final = 'Billio-presentation.mp4';
ffmpeg(['-i', 'joined.mp4', '-vf', `subtitles=subtitles.srt:fontsdir=fonts:force_style='${style}'`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-c:a', 'copy', '-movflags', '+faststart', final]);

fs.copyFileSync(path.join(buildDir, final), path.join(outDir, final));
fs.copyFileSync(path.join(buildDir, 'subtitles.srt'), path.join(outDir, 'Billio-presentation.srt'));
const minutes = Math.floor(offset / 60);
console.log(`done: ${path.join(outDir, final)} (${minutes}:${String(Math.round(offset % 60)).padStart(2, '0')})`);
