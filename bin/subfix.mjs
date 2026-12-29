#!/usr/bin/env node
/**
 * subfix on the command line, for a folder of subtitles.
 *
 *   node bin/subfix.mjs episode.srt -o fixed.srt
 *   node bin/subfix.mjs *.srt --shift 1200 --scale 25/23.976 --out-dir fixed/
 *   node bin/subfix.mjs episode.srt --check
 */

import fs from 'node:fs';
import path from 'node:path';

import {
  VERSION,
  parseSubtitles,
  formatSubtitles,
  repairMojibake,
  fixSubtitles,
  inspect,
  summarise
} from '../assets/subfix.js';

function usage() {
  return [
    'subfix ' + VERSION + ' - repair SRT and WebVTT files',
    '',
    'Usage: node bin/subfix.mjs <file.srt> [more files] [options]',
    '',
    '  -o, --out <file>        write one input to this file',
    '      --out-dir <dir>     write every input into this directory',
    '      --format srt|vtt    output format (default: the input format)',
    '      --shift <ms>        move every cue, negative moves it earlier',
    '      --scale <a/b|f>     retime, e.g. 25/23.976 for a PAL speedup',
    '      --cps <n>           maximum characters per second (default 21)',
    '      --min-duration <ms> shortest cue (default 700)',
    '      --max-chars <n>     longest line (default 42)',
    '      --max-lines <n>     lines per cue (default 2)',
    '      --no-wrap           leave the line breaks alone',
    '      --no-split          extend instead of splitting a fast cue',
    '      --check             report only, write nothing',
    '      --json              print the report as JSON',
    '  -h, --help              this text'
  ].join('\n');
}

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help') || args.length === 0) {
  process.stdout.write(usage() + '\n');
  process.exit(args.length === 0 ? 1 : 0);
}

const options = { shiftMs: 0, scale: 1, maxCps: 21, minDuration: 700, maxChars: 42, maxLines: 2 };
const files = [];
let outFile = null;
let outDir = null;
let format = null;
let check = false;
let json = false;

const scaleValue = (value) => {
  const [top, bottom] = String(value).split('/');
  const factor = bottom ? Number(top) / Number(bottom) : Number(top);
  if (!Number.isFinite(factor) || factor <= 0) throw new Error('Not a scale: ' + value);
  return factor;
};

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const next = () => {
    i += 1;
    if (i >= args.length) throw new Error(arg + ' needs a value');
    return args[i];
  };
  if (arg === '-o' || arg === '--out') outFile = next();
  else if (arg === '--out-dir') outDir = next();
  else if (arg === '--format') format = next();
  else if (arg === '--shift') options.shiftMs = Number(next());
  else if (arg === '--scale') options.scale = scaleValue(next());
  else if (arg === '--cps') options.maxCps = Number(next());
  else if (arg === '--min-duration') options.minDuration = Number(next());
  else if (arg === '--max-chars') options.maxChars = Number(next());
  else if (arg === '--max-lines') options.maxLines = Number(next());
  else if (arg === '--no-wrap') options.wrapLines = false;
  else if (arg === '--no-split') options.splitFast = false;
  else if (arg === '--check') check = true;
  else if (arg === '--json') json = true;
  else if (arg.startsWith('-')) throw new Error('Unknown option: ' + arg);
  else files.push(arg);
}

if (!files.length) {
  process.stderr.write('No files given.\n');
  process.exit(1);
}
if (outFile && files.length > 1) {
  process.stderr.write('--out takes one file; use --out-dir for several.\n');
  process.exit(1);
}

const results = [];
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const repaired = repairMojibake(text);
  const parsed = parseSubtitles(repaired.text);
  const findings = inspect(parsed.cues, options);
  const fixed = fixSubtitles(parsed.cues, options);
  const outputFormat = format || parsed.format;
  const written = formatSubtitles(fixed.cues, { format: outputFormat });

  const target = outFile || (outDir ? path.join(outDir, path.basename(file).replace(/\.[^.]+$/, '') + '.' + outputFormat) : null);
  if (target && !check) {
    fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
    fs.writeFileSync(target, written, 'utf8');
  }

  results.push({
    file,
    written: target && !check ? target : null,
    format: parsed.format,
    encoding: repaired.repaired ? 'mojibake repaired' : 'clean',
    report: fixed.report,
    found: summarise(findings)
  });
}

if (json) {
  process.stdout.write(JSON.stringify(results, null, 2) + '\n');
} else {
  for (const result of results) {
    const report = result.report;
    const found = result.found;
    process.stdout.write(result.file + ' -> ' + (result.written || '(report only)') + '\n');
    process.stdout.write('  ' + result.encoding + ', ' + report.cues + ' cues in, ' + report.out + ' out, ' +
      Math.round(report.duration / 1000) + ' s\n');
    process.stdout.write('  found: ' + found.overlap + ' overlapping, ' + found.short + ' short, ' +
      found.fast + ' too fast, ' + found.long + ' too long\n');
    process.stdout.write('  fixed: ' + report.overlaps + ' overlaps trimmed, ' + report.extended + ' extended, ' +
      report.split + ' split, ' + report.wrapped + ' wrapped, ' + report.dropped + ' dropped\n');
    process.stdout.write('  reading speed: ' + Math.round(report.minCps) + ' to ' + Math.round(report.maxCps) + ' characters per second\n');
  }
}
