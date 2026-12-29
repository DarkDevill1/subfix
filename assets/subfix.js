/**
 * Subtitle repair, as plain functions.
 *
 * Subtitles go wrong in a handful of predictable ways: a file saved in one
 * encoding and opened in another, a release timed for a different frame rate,
 * lines that overlap because a cue was never trimmed, text that stays on screen
 * for less time than anyone can read, and lines too long for the frame. This
 * module reads SRT and WebVTT, reports what is wrong, and fixes it.
 *
 * Every function is pure: text in, data out, no DOM.
 */

export const VERSION = '1.0.1';

/* ------------------------------------------------------------------ times */

/** "01:02:03,456" or "02:03.456" to milliseconds. */
export function parseTime(value) {
  const match = String(value).match(/(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/);
  if (!match) return null;
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const fraction = Number(match[4].padEnd(3, '0'));
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + fraction;
}

/** Milliseconds to "01:02:03,456" (SRT) or "01:02:03.456" (WebVTT). */
export function formatTime(ms, format = 'srt') {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor((total % 3600000) / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const millis = total % 1000;
  const pad = (value, size = 2) => String(value).padStart(size, '0');
  return pad(hours) + ':' + pad(minutes) + ':' + pad(seconds) + (format === 'vtt' ? '.' : ',') + pad(millis, 3);
}

/* ----------------------------------------------------------------- parser */

const TIMING = /-->|—>|–>/;

/**
 * Read SRT or WebVTT. Both are a sequence of cues: an optional index, a timing
 * line, then text. Real files break the rules in small ways, so this walks the
 * lines instead of trusting blank lines: an index directly above a timing line
 * is taken as an index even when the blank line between cues is missing, and a
 * cue whose text was never closed is still read.
 */
export function parseSubtitles(text) {
  const source = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = source.split('\n');
  const format = /^\s*WEBVTT/i.test(lines[0] || '') ? 'vtt' : 'srt';
  const cues = [];
  const problems = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!TIMING.test(line)) {
      i += 1;
      continue;
    }
    const [left, right] = line.split(TIMING);
    const start = parseTime(left);
    const end = parseTime(right);
    const settings = right && right.trim().split(/\s+/).slice(1).join(' ');
    i += 1;
    if (start === null || end === null) {
      problems.push({ kind: 'unreadable-timing', line: line.trim() });
      continue;
    }

    const body = [];
    while (i < lines.length) {
      const next = lines[i];
      if (next.trim() === '') break;
      if (TIMING.test(next)) break;
      // A number followed by a timing line is the next cue's index, not text.
      const after = lines[i + 1];
      if (/^\d+$/.test(next.trim()) && after !== undefined && TIMING.test(after)) break;
      body.push(next);
      i += 1;
    }

    cues.push({
      index: cues.length + 1,
      start,
      end,
      text: body.join('\n'),
      settings: settings || ''
    });
  }

  // Recover the indices the files wrote, where they were written.
  let cursor = 0;
  for (const cue of cues) {
    for (let scan = cursor; scan < lines.length; scan += 1) {
      if (!TIMING.test(lines[scan])) continue;
      const above = (lines[scan - 1] || '').trim();
      if (/^\d+$/.test(above)) cue.index = Number(above);
      cursor = scan + 1;
      break;
    }
  }

  return { format, cues, problems };
}

/** Write cues back out as SRT or WebVTT. */
export function formatSubtitles(cues, options = {}) {
  const format = options.format || 'srt';
  const blocks = [];
  if (format === 'vtt') blocks.push('WEBVTT');
  cues.forEach((cue, position) => {
    const timing = formatTime(cue.start, format) + ' --> ' + formatTime(cue.end, format) + (cue.settings ? ' ' + cue.settings : '');
    const head = format === 'vtt' ? timing : String(position + 1) + '\n' + timing;
    blocks.push(head + '\n' + cue.text.trim());
  });
  return blocks.join(format === 'vtt' ? '\n\n' : '\n\n') + '\n';
}

/* ------------------------------------------------------------- encoding */

const MOJIBAKE_HINT = /[\u00C2\u00C3\u00D8\u00D9\u00E2\u00F0][\u0080-\u00BF]/;

/**
 * A file written as UTF-8 and read as Latin-1 or Windows-1252 comes out as
 * "Ã©" instead of "é" and "Ø£Ù‡Ù„Ø§" instead of "أهلا". The bytes are still
 * there, one per character, so the repair is to put them back and decode again.
 */
export function repairMojibake(text) {
  const source = String(text);
  if (!MOJIBAKE_HINT.test(source)) return { text: source, repaired: false, reason: 'no mojibake pattern' };
  const codes = [];
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i);
    if (code > 0xff) return { text: source, repaired: false, reason: 'the text already holds characters outside Latin-1' };
    codes.push(code);
  }
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(codes));
    if (decoded === source) return { text: source, repaired: false, reason: 'nothing changed' };
    return { text: decoded, repaired: true, reason: 're-decoded as UTF-8' };
  } catch (error) {
    return { text: source, repaired: false, reason: 'the bytes are not valid UTF-8' };
  }
}

/* ------------------------------------------------------------------ fixes */

/** Characters a viewer has to read: tags and line breaks do not count. */
export function textLength(text) {
  return text.replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim().length;
}

export function charactersPerSecond(cue) {
  const seconds = (cue.end - cue.start) / 1000;
  if (seconds <= 0) return Infinity;
  return textLength(cue.text) / seconds;
}

/**
 * Wrap text to a character budget and a line count. Words are kept whole. The
 * budget is allowed to stretch a little to save a line, because a line two
 * characters over is better than an orphan word on its own line, but it does
 * not stretch far: text that still needs more lines than allowed is left
 * overflowing, so the caller knows the cue has to be split rather than squeezed.
 */
export function wrapText(text, maxChars = 42, maxLines = 2) {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return '';
  const greedy = (budget) => {
    const lines = [];
    let current = '';
    for (const word of words) {
      if (!current) current = word;
      else if ((current + ' ' + word).length <= budget) current += ' ' + word;
      else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  };
  const lines = greedy(maxChars);
  if (lines.length <= maxLines) return lines.join('\n');
  const wider = greedy(maxChars + 6);
  if (wider.length <= maxLines) return wider.join('\n');
  return lines.join('\n');
}

/**
 * Split one cue's text into two halves at the word boundary nearest the middle,
 * for a cue that asks the viewer to read faster than the limit.
 */
export function splitText(text) {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length < 2) return null;
  let best = 1;
  let bestScore = Infinity;
  for (let cut = 1; cut < words.length; cut += 1) {
    const left = words.slice(0, cut).join(' ').length;
    const right = words.slice(cut).join(' ').length;
    const score = Math.abs(left - right);
    if (score < bestScore) {
      bestScore = score;
      best = cut;
    }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
}

export const DEFAULTS = {
  shiftMs: 0,
  scale: 1,
  minDuration: 700,
  maxCps: 21,
  maxChars: 42,
  maxLines: 2,
  minGap: 40,
  fixOverlaps: true,
  extendShort: true,
  splitLong: true,
  wrapLines: true
};

/**
 * The whole repair. Times are shifted and scaled first, because a file timed
 * for the wrong frame rate has to be moved before anything else can be judged;
 * then overlaps, short cues and unreadable cues are fixed in time order; then
 * the text is wrapped.
 */
export function fixSubtitles(input, options = {}) {
  const settings = { ...DEFAULTS, ...options };
  const report = {
    cues: input.length,
    shifted: 0,
    scaled: 0,
    overlaps: 0,
    tooShort: 0,
    tooFast: 0,
    split: 0,
    stillFast: 0,
    stillLong: 0,
    wrapped: 0,
    dropped: 0,
    extended: 0,
    minCps: Infinity,
    maxCps: 0
  };

  let cues = input
    .filter((cue) => {
      const keep = textLength(cue.text) > 0 && cue.end > cue.start;
      if (!keep) report.dropped += 1;
      return keep;
    })
    .map((cue) => {
      let start = cue.start * settings.scale + settings.shiftMs;
      let end = cue.end * settings.scale + settings.shiftMs;
      if (start < 0) {
        end -= start;
        start = 0;
      }
      return { ...cue, start: Math.round(start), end: Math.round(end), text: cue.text.trim() };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (settings.shiftMs !== 0) report.shifted = cues.length;
  if (settings.scale !== 1) report.scaled = cues.length;

  // Overlaps and short cues, walking forward so each fix sees the previous one.
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    const next = cues[i + 1] || null;
    const ceiling = next ? next.start - settings.minGap : Infinity;

    if (cue.end > ceiling) {
      if (settings.fixOverlaps) {
        cue.end = Math.max(cue.start + 1, ceiling);
        report.overlaps += 1;
      }
    }

    if (settings.extendShort && cue.end - cue.start < settings.minDuration) {
      const target = Math.min(cue.start + settings.minDuration, ceiling > cue.start ? ceiling : cue.start + settings.minDuration);
      if (target > cue.end) {
        cue.end = target;
        report.extended += 1;
      }
      if (cue.end - cue.start < settings.minDuration) report.tooShort += 1;
    }
  }

  // Reading speed. A cue can only be read faster by leaving it on screen
  // longer, so it grows into the gap in front of the next cue. Splitting a cue
  // in the same window does not help anyone read it faster; that is why the
  // speed pass only extends, and the length pass below splits.
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    const next = cues[i + 1] || null;
    const ceiling = next ? next.start - settings.minGap : Infinity;
    if (charactersPerSecond(cue) <= settings.maxCps) continue;
    report.tooFast += 1;
    const needed = (textLength(cue.text) / settings.maxCps) * 1000;
    const wanted = Math.min(ceiling, cue.start + needed);
    if (wanted > cue.end) {
      cue.end = Math.round(wanted);
      report.extended += 1;
    }
    if (charactersPerSecond(cue) > settings.maxCps) report.stillFast += 1;
  }

  // Length. A cue whose text needs more than the allowed lines is split into
  // consecutive cues over the same window, time shared by character count, so
  // every cue fits the frame and nothing overlaps.
  if (settings.splitLong) {
    const result = [];
    for (const cue of cues) {
      const lines = wrapText(cue.text, settings.maxChars, settings.maxLines).split('\n').length;
      if (lines <= settings.maxLines) {
        result.push(cue);
        continue;
      }
      const parts = [];
      let rest = cue.text.replace(/\s+/g, ' ').trim();
      while (rest.length > settings.maxChars * settings.maxLines) {
        const words = rest.split(' ');
        let take = 0;
        let cut = '';
        while (take < words.length && (cut ? cut + ' ' + words[take] : words[take]).length <= settings.maxChars * settings.maxLines) {
          cut = cut ? cut + ' ' + words[take] : words[take];
          take += 1;
        }
        if (take === 0) break;
        parts.push(cut);
        rest = words.slice(take).join(' ');
      }
      if (rest) parts.push(rest);
      const span = cue.end - cue.start;
      const total = parts.reduce((sum, part) => sum + part.length, 0) || 1;
      // Each part takes time in proportion to what it asks the viewer to read.
      // If that leaves any part shorter than the shortest cue allowed, the cue
      // is too squeezed to split: leaving it whole and saying so is more honest
      // than making two cues nobody can read either.
      const shares = parts.map((part) => Math.round((part.length / total) * span));
      const fits = parts.length >= 2 && shares.every((share) => share >= settings.minDuration);
      if (!fits) {
        if (parts.length >= 2) report.stillLong += 1;
        result.push(cue);
        continue;
      }
      let cursor = cue.start;
      parts.forEach((part, position) => {
        const end = position === parts.length - 1 ? cue.end : cursor + shares[position];
        result.push({ ...cue, start: cursor, end: Math.max(cursor + 1, end), text: part });
        cursor = Math.max(cursor + 1, end);
      });
      report.split += 1;
    }
    cues = result;
  }

  // Wrap, and count what is still too long for the frame.
  for (const cue of cues) {
    const wrapped = settings.wrapLines ? wrapText(cue.text, settings.maxChars, settings.maxLines) : cue.text;
    if (wrapped !== cue.text) report.wrapped += 1;
    cue.text = wrapped;
  }

  for (const cue of cues) {
    const cps = charactersPerSecond(cue);
    if (Number.isFinite(cps) && cps < report.minCps) report.minCps = cps;
    if (Number.isFinite(cps) && cps > report.maxCps) report.maxCps = cps;
  }
  if (!Number.isFinite(report.minCps)) report.minCps = 0;

  report.out = cues.length;
  report.duration = cues.length ? cues[cues.length - 1].end - cues[0].start : 0;
  return { cues, report };
}

/** What is wrong, without fixing anything. */
export function inspect(cues, options = {}) {
  const settings = { ...DEFAULTS, ...options };
  const findings = [];
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    const next = cues[i + 1];
    if (next && cue.end > next.start) findings.push({ cue: i, kind: 'overlap', detail: cue.end - next.start });
    if (cue.end - cue.start < settings.minDuration) findings.push({ cue: i, kind: 'short', detail: cue.end - cue.start });
    const cps = charactersPerSecond(cue);
    if (cps > settings.maxCps) findings.push({ cue: i, kind: 'fast', detail: Math.round(cps) });
    const longest = cue.text.split('\n').reduce((max, line) => Math.max(max, line.length), 0);
    if (longest > settings.maxChars || cue.text.split('\n').length > settings.maxLines) findings.push({ cue: i, kind: 'long', detail: longest });
  }
  return findings;
}

/** Count findings by kind, for the summary row. */
export function summarise(findings) {
  const counts = { overlap: 0, short: 0, fast: 0, long: 0 };
  for (const finding of findings) counts[finding.kind] += 1;
  return counts;
}
