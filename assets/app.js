import {
  VERSION,
  parseSubtitles,
  formatSubtitles,
  repairMojibake,
  fixSubtitles,
  inspect,
  summarise,
  formatTime
} from './subfix.js';

const $ = (id) => document.getElementById(id);

const state = {
  cues: [],
  format: 'srt',
  name: 'subtitle',
  fixed: [],
  report: null,
  findings: [],
  remaining: []
};

$('version').textContent = 'v' + VERSION;
$('footer-version').textContent = 'v' + VERSION;

/* --------------------------------------------------------------- controls */

function options() {
  return {
    shiftMs: Number($('shift').value) || 0,
    scale: Number($('scale').value) || 1,
    maxCps: Number($('cps').value) || 21,
    minDuration: Number($('min-duration').value) || 700,
    maxChars: Number($('max-chars').value) || 42,
    maxLines: Number($('max-lines').value) || 2,
    fixOverlaps: $('fix-overlaps').checked,
    extendShort: $('extend-short').checked,
    splitLong: $('split-long').checked,
    wrapLines: $('wrap-lines').checked
  };
}

/* ---------------------------------------------------------------- reading */

function setStatus(message) {
  const status = $('status');
  status.textContent = message;
  status.hidden = !message;
}

function loadText(text, name) {
  if (!text || !text.trim()) {
    setStatus('That file is empty.');
    return;
  }
  const repaired = repairMojibake(text);
  const parsed = parseSubtitles(repaired.text);
  if (!parsed.cues.length) {
    setStatus('No cues found. This does not look like SRT or WebVTT.');
    return;
  }
  state.cues = parsed.cues;
  state.format = parsed.format;
  state.name = (name || 'subtitle').replace(/\.[^.]+$/, '');
  $('source-name').textContent = (name || 'pasted text') + ' - ' + parsed.format.toUpperCase() + ', ' + parsed.cues.length + ' cues';
  const notes = [];
  if (repaired.repaired) notes.push('the text was UTF-8 read as Latin-1, so it was re-decoded');
  if (parsed.problems.length) notes.push(parsed.problems.length + ' unreadable timing lines were skipped');
  setStatus(notes.join('; '));
  $('drop').hidden = true;
  $('results').hidden = false;
  apply();
}

$('pick').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  loadText(await file.text(), file.name);
});
$('paste-toggle').addEventListener('click', () => {
  $('paste-wrap').hidden = !$('paste-wrap').hidden;
});
$('repair-paste').addEventListener('click', () => {
  loadText($('paste').value, 'pasted.srt');
});
$('sample').addEventListener('click', async () => {
  const response = await fetch('samples/broken.srt', { cache: 'no-store' });
  loadText(await response.text(), 'broken.srt');
});

for (const event of ['input', 'change']) {
  document.querySelectorAll('#shift, #scale, #cps, #min-duration, #max-chars, #max-lines, #fix-overlaps, #extend-short, #split-long, #wrap-lines')
    .forEach((element) => element.addEventListener(event, () => apply()));
}

const drop = $('drop');
for (const type of ['dragenter', 'dragover']) {
  drop.addEventListener(type, (event) => {
    event.preventDefault();
    drop.classList.add('over');
  });
}
for (const type of ['dragleave', 'drop']) {
  drop.addEventListener(type, (event) => {
    event.preventDefault();
    drop.classList.remove('over');
  });
}
drop.addEventListener('drop', async (event) => {
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
  if (file) loadText(await file.text(), file.name);
});

/* --------------------------------------------------------------- the work */

function apply() {
  const settings = options();
  state.findings = inspect(state.cues, settings);
  const result = fixSubtitles(state.cues, settings);
  state.fixed = result.cues;
  state.report = result.report;
  // What is still wrong after the repair, so the row flags describe the file you
  // are about to download and never the file you started with.
  state.remaining = inspect(state.fixed, settings);
  renderSummary();
  renderTimeline();
  renderCues();
}

function renderSummary() {
  const report = state.report;
  const counts = summarise(state.findings);
  const left = summarise(state.remaining);
  const chips = [
    ['Cues', report.cues + ' in, ' + report.out + ' out'],
    ['Length', formatClock(report.duration)],
    ['Overlaps trimmed', report.overlaps],
    ['Extended', report.extended],
    ['Split for length', report.split],
    ['Lines wrapped', report.wrapped],
    ['Still too fast', report.stillFast],
    ['Dropped', report.dropped],
    ['Reading speed', report.out ? Math.round(report.minCps) + ' to ' + Math.round(report.maxCps) + ' cps' : 'n/a']
  ];
  const found = [];
  if (counts.overlap) found.push(counts.overlap + ' overlapping');
  if (counts.short) found.push(counts.short + ' too short');
  if (counts.fast) found.push(counts.fast + ' too fast');
  if (counts.long) found.push(counts.long + ' too long for the frame');

  $('stats').innerHTML = '';
  for (const [label, value] of chips) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.innerHTML = label + ' <b></b>';
    chip.querySelector('b').textContent = String(value);
    $('stats').append(chip);
  }
  const foundChip = document.createElement('span');
  foundChip.className = 'chip';
  foundChip.textContent = found.length ? 'Found in the file: ' + found.join(', ') : 'Found in the file: nothing';
  $('stats').append(foundChip);

  const leftParts = [];
  if (left.overlap) leftParts.push(left.overlap + ' still overlapping');
  if (left.short) leftParts.push(left.short + ' still short');
  if (left.fast) leftParts.push(left.fast + ' still too fast');
  if (left.long) leftParts.push(left.long + ' still too long');
  const leftChip = document.createElement('span');
  leftChip.className = 'chip';
  leftChip.textContent = leftParts.length ? 'Still to fix by hand: ' + leftParts.join(', ') : 'Still to fix by hand: nothing';
  $('stats').append(leftChip);
}

function formatClock(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes + ' min ' + String(seconds).padStart(2, '0') + ' s';
}

function renderTimeline() {
  const timeline = $('timeline');
  timeline.innerHTML = '';
  const cues = state.fixed;
  if (!cues.length) return;
  const start = cues[0].start;
  const end = cues[cues.length - 1].end;
  const span = Math.max(1, end - start);
  const flagged = new Set(state.remaining.map((finding) => finding.cue));
  cues.forEach((cue, position) => {
    const bar = document.createElement('i');
    bar.style.left = ((cue.start - start) / span) * 100 + '%';
    bar.style.width = Math.max(0.2, ((cue.end - cue.start) / span) * 100) + '%';
    if (flagged.has(position)) bar.className = 'bad';
    bar.title = formatTime(cue.start) + ' to ' + formatTime(cue.end);
    timeline.append(bar);
  });
}

function renderCues() {
  const list = $('cues');
  list.innerHTML = '';
  const flagged = new Map();
  for (const finding of state.remaining) {
    if (!flagged.has(finding.cue)) flagged.set(finding.cue, []);
    flagged.get(finding.cue).push(finding);
  }
  state.fixed.forEach((cue, position) => {
    const row = document.createElement('div');
    row.className = 'cue';

    const when = document.createElement('div');
    when.className = 'when';
    when.textContent = formatTime(cue.start) + '\n' + formatTime(cue.end);

    const what = document.createElement('div');
    what.className = 'what';
    what.textContent = cue.text;

    const flags = document.createElement('div');
    flags.className = 'flags';
    for (const finding of flagged.get(position) || []) {
      const flag = document.createElement('span');
      flag.className = 'flag ' + finding.kind;
      flag.textContent = finding.kind === 'fast' ? 'fast: ' + finding.detail + ' cps'
        : finding.kind === 'overlap' ? 'overlaps by ' + finding.detail + ' ms'
          : finding.kind === 'short' ? 'short: ' + finding.detail + ' ms'
            : 'line ' + finding.detail + ' characters';
      flags.append(flag);
    }
    what.append(flags);

    row.append(when, what);
    list.append(row);
  });
}

/* ---------------------------------------------------------------- export */

function download(text, extension, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = state.name + '.' + extension;
  link.click();
  URL.revokeObjectURL(url);
}

function asSrt() {
  return formatSubtitles(state.fixed, { format: 'srt' });
}

$('export-srt').addEventListener('click', () => download(asSrt(), 'srt', 'text/plain'));
$('export-vtt').addEventListener('click', () => download(formatSubtitles(state.fixed, { format: 'vtt' }), 'vtt', 'text/vtt'));
$('export-txt').addEventListener('click', () => download(state.fixed.map((cue) => cue.text.replace(/\n/g, ' ')).join('\n'), 'txt', 'text/plain'));
$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText(asSrt());
  $('copy').textContent = 'Copied';
  setTimeout(() => { $('copy').textContent = 'Copy as SRT'; }, 1200);
});

/* ------------------------------------------------------------ automation */

window.subfix = {
  version: VERSION,
  state,
  loadText,
  options,
  apply,
  summary() {
    return {
      format: state.format,
      cues: state.cues.length,
      out: state.fixed.length,
      report: state.report,
      findings: summarise(state.findings),
      remaining: summarise(state.remaining),
      first: state.fixed[0] ? { start: state.fixed[0].start, end: state.fixed[0].end, text: state.fixed[0].text } : null
    };
  },
  exportText(format) {
    if (format === 'vtt') return formatSubtitles(state.fixed, { format: 'vtt' });
    if (format === 'srt') return asSrt();
    return state.fixed.map((cue) => cue.text).join('\n');
  }
};

const params = new URLSearchParams(location.search);
if (params.get('sample')) $('sample').click();
