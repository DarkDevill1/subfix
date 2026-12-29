import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseTime,
  formatTime,
  parseSubtitles,
  formatSubtitles,
  repairMojibake,
  textLength,
  charactersPerSecond,
  wrapText,
  splitText,
  fixSubtitles,
  inspect,
  summarise
} from '../assets/subfix.js';

const SRT = [
  '1',
  '00:00:01,000 --> 00:00:03,000',
  'Hello world',
  '',
  '2',
  '00:00:02,500 --> 00:00:05,000',
  'Second line',
  ''
].join('\n');

test('parseTime reads SRT and WebVTT times', () => {
  assert.equal(parseTime('00:00:01,500'), 1500);
  assert.equal(parseTime('01:02:03,004'), 3723004);
  assert.equal(parseTime('02:03.456'), 123456);
  assert.equal(parseTime('nonsense'), null);
});

test('formatTime pads hours, minutes, seconds and milliseconds', () => {
  assert.equal(formatTime(1500), '00:00:01,500');
  assert.equal(formatTime(3723004), '01:02:03,004');
  assert.equal(formatTime(123456, 'vtt'), '00:02:03.456');
  assert.equal(formatTime(-50), '00:00:00,000');
});

test('parseSubtitles reads an SRT file', () => {
  const parsed = parseSubtitles(SRT);
  assert.equal(parsed.format, 'srt');
  assert.equal(parsed.cues.length, 2);
  assert.deepEqual(parsed.cues[0], { index: 1, start: 1000, end: 3000, text: 'Hello world', settings: '' });
  assert.equal(parsed.cues[1].text, 'Second line');
});

test('parseSubtitles reads WebVTT with settings and a header', () => {
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000 align:start\nHello\n\n00:00:04.000 --> 00:00:06.000\nWorld\n';
  const parsed = parseSubtitles(vtt);
  assert.equal(parsed.format, 'vtt');
  assert.equal(parsed.cues.length, 2);
  assert.equal(parsed.cues[0].start, 1000);
  assert.equal(parsed.cues[0].settings, 'align:start');
});

test('parseSubtitles survives CRLF, a BOM and a missing blank line', () => {
  const messy = '\uFEFF1\r\n00:00:01,000 --> 00:00:02,000\r\nOne\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\nTwo\r\n';
  const parsed = parseSubtitles(messy);
  assert.equal(parsed.cues.length, 2);
  assert.equal(parsed.cues[0].text, 'One');
  assert.equal(parsed.cues[1].text, 'Two');
});

test('parseSubtitles keeps multi-line text together', () => {
  const text = '1\n00:00:01,000 --> 00:00:02,000\nfirst line\nsecond line\n';
  assert.equal(parseSubtitles(text).cues[0].text, 'first line\nsecond line');
});

test('formatSubtitles writes SRT that parses back to the same cues', () => {
  const parsed = parseSubtitles(SRT);
  const written = formatSubtitles(parsed.cues, { format: 'srt' });
  const again = parseSubtitles(written);
  assert.equal(again.cues.length, parsed.cues.length);
  for (let i = 0; i < parsed.cues.length; i += 1) {
    assert.equal(again.cues[i].start, parsed.cues[i].start);
    assert.equal(again.cues[i].end, parsed.cues[i].end);
    assert.equal(again.cues[i].text, parsed.cues[i].text);
  }
  assert.match(written, /^1\n00:00:01,000 --> 00:00:03,000\n/);
});

test('formatSubtitles writes WebVTT with the header and dot times', () => {
  const written = formatSubtitles(parseSubtitles(SRT).cues, { format: 'vtt' });
  assert.match(written, /^WEBVTT\n\n00:00:01\.000 --> 00:00:03\.000\nHello world/);
});

test('repairMojibake puts a UTF-8 file back together', () => {
  const original = 'café déjà vu';
  const bytes = new TextEncoder().encode(original);
  const mojibake = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  assert.notEqual(mojibake, original);
  const fixed = repairMojibake(mojibake);
  assert.equal(fixed.repaired, true);
  assert.equal(fixed.text, original);
});

test('repairMojibake puts Arabic back together', () => {
  const original = 'أهلا وسهلا';
  const bytes = new TextEncoder().encode(original);
  const mojibake = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  assert.equal(repairMojibake(mojibake).text, original);
});

test('repairMojibake leaves healthy text alone', () => {
  assert.equal(repairMojibake('plain ascii').repaired, false);
  assert.equal(repairMojibake('café').repaired, false);
  assert.equal(repairMojibake('日本語').repaired, false);
});

test('textLength ignores tags and counts the characters a viewer reads', () => {
  assert.equal(textLength('<i>Hello</i> world'), 11);
  assert.equal(textLength('  spaced   out  '), 10);
});

test('charactersPerSecond divides characters by the time on screen', () => {
  assert.equal(charactersPerSecond({ start: 0, end: 2000, text: '1234567890' }), 5);
  assert.equal(charactersPerSecond({ start: 1000, end: 1000, text: 'x' }), Infinity);
});

test('wrapText keeps words whole and balances a long line', () => {
  const wrapped = wrapText('the quick brown fox jumps over the lazy dog', 20, 2);
  const lines = wrapped.split('\n');
  assert.ok(lines.length <= 2, wrapped);
  for (const line of lines) assert.ok(line.length <= 26, line);
  assert.ok(lines.join(' ').replace(/\s+/g, ' ') === 'the quick brown fox jumps over the lazy dog');
});

test('splitText cuts near the middle on a word boundary', () => {
  const halves = splitText('one two three four five six');
  assert.ok(halves);
  assert.ok(Math.abs(halves[0].length - halves[1].length) <= 4, halves.join(' | '));
  assert.equal(halves.join(' '), 'one two three four five six');
  assert.equal(splitText('single'), null);
});

test('an overlap is trimmed to leave a gap', () => {
  const cues = parseSubtitles(SRT).cues;
  const { cues: fixed, report } = fixSubtitles(cues, { minGap: 40 });
  assert.equal(report.overlaps, 1);
  assert.equal(fixed[0].end, 2460);
  assert.ok(fixed[1].start - fixed[0].end >= 40);
});

test('a short cue is extended, but never into the next cue', () => {
  const cues = [
    { start: 0, end: 200, text: 'short' },
    { start: 500, end: 3000, text: 'next' }
  ];
  const { cues: fixed, report } = fixSubtitles(cues, { minDuration: 700, minGap: 40 });
  assert.equal(report.extended, 1);
  assert.equal(fixed[0].end, 460);
});

test('a fast cue with room to grow is extended instead of split', () => {
  const cues = [{ start: 0, end: 1000, text: 'this line is far too fast to read at this speed' }];
  const { cues: fixed, report } = fixSubtitles(cues, { maxCps: 21, splitFast: false });
  assert.equal(report.tooFast, 1);
  assert.ok(fixed[0].end > 1900, 'extended to ' + fixed[0].end);
  assert.ok(charactersPerSecond(fixed[0]) <= 21.5);
});

test('a cue with no room to grow is extended to the gap and reported as still fast', () => {
  const cues = [
    { start: 0, end: 900, text: 'this line is far too fast to read at this speed' },
    { start: 1000, end: 4000, text: 'next' }
  ];
  const { cues: fixed, report } = fixSubtitles(cues, { maxCps: 21 });
  assert.equal(report.stillFast, 1);
  assert.equal(fixed[0].end, 960);
  assert.equal(fixed.length, 2);
});

test('a cue that needs more than its lines is split into consecutive cues', () => {
  const text = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen.';
  const cues = [{ start: 0, end: 6000, text }];
  const { cues: fixed, report } = fixSubtitles(cues, { maxChars: 32, maxLines: 2 });
  assert.equal(report.split, 1);
  assert.ok(fixed.length >= 2, fixed.length);
  assert.equal(fixed[0].start, 0);
  assert.equal(fixed[fixed.length - 1].end, 6000);
  for (let i = 1; i < fixed.length; i += 1) assert.ok(fixed[i].start >= fixed[i - 1].end, 'no overlap');
  for (const cue of fixed) assert.ok(cue.text.split('\n').length <= 2, cue.text);
  assert.equal(fixed.map((cue) => cue.text.replace(/\n/g, ' ')).join(' ').replace(/\s+/g, ' '), text.replace(/\s+/g, ' '));
});

test('shifting moves every cue and never goes below zero', () => {
  const cues = parseSubtitles(SRT).cues;
  const forward = fixSubtitles(cues, { shiftMs: 1500 });
  assert.equal(forward.cues[0].start, 2500);
  const backward = fixSubtitles(cues, { shiftMs: -5000 });
  assert.equal(backward.cues[0].start, 0);
  assert.ok(backward.cues[0].end > backward.cues[0].start);
});

test('scaling retimes a file for a different frame rate', () => {
  const cues = [{ start: 1000, end: 3000, text: 'one cue, no neighbours to trim against' }];
  const { cues: fixed, report } = fixSubtitles(cues, { scale: 25 / 23.976 });
  assert.equal(report.scaled, 1);
  assert.equal(fixed[0].start, Math.round(1000 * (25 / 23.976)));
  assert.equal(fixed[0].end, Math.round(3000 * (25 / 23.976)));
});

test('lines are wrapped to the frame', () => {
  const cues = [{ start: 0, end: 4000, text: 'a very long subtitle line that has no business being on one line in a video' }];
  const { cues: fixed, report } = fixSubtitles(cues, { maxChars: 32, maxLines: 2 });
  assert.equal(report.wrapped, 1);
  const lines = fixed[0].text.split('\n');
  assert.ok(lines.length <= 2, fixed[0].text);
  // Two lines for 78 characters cannot both be under 32, so the budget grows
  // to the balanced width instead of leaving one long and one short line.
  for (const line of lines) assert.ok(line.length <= 44, line);
});

test('empty cues are dropped and counted', () => {
  const cues = [
    { start: 0, end: 1000, text: '   ' },
    { start: 0, end: 0, text: 'zero length' },
    { start: 1000, end: 2000, text: 'kept' }
  ];
  const { cues: fixed, report } = fixSubtitles(cues, {});
  assert.equal(report.dropped, 2);
  assert.equal(fixed.length, 1);
  assert.equal(fixed[0].text, 'kept');
});

test('inspect names what is wrong without changing anything', () => {
  const cues = parseSubtitles(SRT).cues;
  const findings = inspect(cues, {});
  const counts = summarise(findings);
  assert.equal(counts.overlap, 1);
  assert.ok(findings.every((finding) => typeof finding.cue === 'number'));
});

test('the whole repair leaves a clean file with nothing to report', () => {
  const cues = parseSubtitles(SRT).cues;
  const once = fixSubtitles(cues, {});
  const twice = fixSubtitles(once.cues, {});
  assert.equal(twice.report.overlaps, 0);
  assert.equal(twice.report.split, 0);
  assert.equal(twice.cues.length, once.cues.length);
  for (let i = 0; i < twice.cues.length; i += 1) {
    assert.equal(twice.cues[i].start, once.cues[i].start);
    assert.equal(twice.cues[i].end, once.cues[i].end);
    assert.equal(twice.cues[i].text, once.cues[i].text);
  }
});

test('the version in the code is the version in package.json', async () => {
  const { readFile } = await import('node:fs/promises');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const { VERSION } = await import('../assets/subfix.js');
  assert.equal(VERSION, pkg.version);
});

test('a long cue too squeezed to split is left whole and counted', () => {
  const text = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen.';
  // The cue after it caps how much room there is, which is what makes it tight.
  const cues = [{ start: 0, end: 1200, text }, { start: 1400, end: 4000, text: 'next' }];
  const { cues: fixed, report } = fixSubtitles(cues, { maxChars: 32, maxLines: 2, minDuration: 700 });
  assert.equal(report.split, 0);
  assert.equal(report.stillLong, 1);
  assert.equal(fixed.length, 2);
});
