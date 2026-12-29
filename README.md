# subfix

Repair a subtitle file instead of retyping it.

Drop an SRT or WebVTT file on the page and it tells you what is wrong with it: an encoding that turned "café" into "cafÃ©", cues that overlap because nobody trimmed them, a line that asks the viewer to read 75 characters a second, text wider than the frame. Then it fixes what can be fixed, says plainly what it could not, and writes the file back out. Everything runs in the tab: no upload, no server, no account.

**Open it: [darkdevill1.github.io/subfix](https://darkdevill1.github.io/subfix/)**

![subfix repairing a subtitle file in the browser: 12 cues in, 13 out, overlaps trimmed, mojibake re-decoded](screenshot.png)

*The screenshot is the sample file in the repo, repaired in the browser. It is broken on purpose: two overlaps, a 300 ms cue, three cues over the reading-speed limit, four lines over the frame length, and two lines of UTF-8 read as Latin-1.*

## What it fixes

| Problem | What happens |
| --- | --- |
| **Encoding** | A file written as UTF-8 and read as Latin-1 or Windows-1252 comes out as `cafÃ©` and `Ø£Ù‡Ù„Ø§`. The bytes are still there, one per character, so it puts them back and decodes again. Works for any language, not just Latin script. |
| **Overlaps** | A cue that runs into the next one is trimmed to leave a gap (40 ms by default), never below 1 ms. |
| **Short cues** | A cue under the minimum (700 ms by default) is extended, but never into the cue after it. |
| **Reading speed** | A cue over the characters-per-second limit is extended into the gap in front of the next cue. That is the only thing that actually makes text easier to read. |
| **Long text** | A cue that needs more lines than the frame allows is split into consecutive cues over the same window, each part keeping at least the minimum cue length. |
| **Line length** | Lines are wrapped to a character budget with whole words, and the budget may stretch a few characters to avoid an orphan word. |
| **Junk** | Empty cues and zero-length cues are dropped and counted. Missing blank lines, a BOM, CRLF line endings, cue numbers that restart, and WebVTT settings are all read without complaint. |

Everything is a toggle or a number: shift in milliseconds, retime for a frame rate (23.976 to 25 and back, 24 to 23.976 and back), characters per second, shortest cue, longest line, lines per cue.

## What it will not pretend to fix

A cue can only be read faster by staying on screen longer. When there is no gap to grow into, subfix extends the cue as far as the next one allows and then says so: the summary counts what is **still** too fast or **still** too long, and those cues keep their flag in the list. Moving the following cues later is a different repair, one that changes the sync of the whole file, so it is not done silently.

Splitting a cue does not make its text faster to read either. It is a repair for text that is too wide for the frame, and it is only done when every part can stay up long enough to be read; when it cannot, the cue is left whole and counted.

The encoding repair handles UTF-8 read as Latin-1, which is the common case. A file in a legacy Arabic or Cyrillic codepage is not guessed at.

Formats: SRT and WebVTT in, SRT, WebVTT or plain text out. Not ASS/SSA, not TTML. Styling tags such as `<i>` are carried through untouched.

## On the command line

No dependencies, Node 18 or newer.

```bash
node bin/subfix.mjs episode.srt -o episode.fixed.srt
node bin/subfix.mjs *.srt --out-dir fixed/ --shift 1200 --scale 25/23.976
node bin/subfix.mjs episode.srt --check --json
```

```
$ node bin/subfix.mjs samples/broken.srt --check
samples/broken.srt -> (report only)
  mojibake repaired, 12 cues in, 13 out, 34 s
  found: 2 overlapping, 1 short, 3 too fast, 4 too long
  fixed: 2 overlaps trimmed, 4 extended, 1 split, 5 wrapped, 0 dropped
  reading speed: 5 to 75 characters per second
```

`--shift` moves every cue, `--scale` retimes the file (`25/23.976` for a PAL speedup, `0.959` for the way back), `--cps`, `--min-duration`, `--max-chars` and `--max-lines` set the limits, `--no-wrap` and `--no-split` turn those repairs off, `--format vtt` converts on the way out, and `--json` prints the report for a script.

## How it works

```
assets/subfix.js       the whole engine: parse, time, repair, write
assets/app.js          the page: reading, controls, list, export
index.html             the page itself
assets/styles.css      the styles
bin/subfix.mjs         the command line
scripts/verify-ui.mjs  the headless browser check
test/                  the engine tests
samples/broken.srt     the sample file, broken on purpose
```

The engine is pure functions over plain data: `parseSubtitles` returns cues, `inspect` says what is wrong, `fixSubtitles` returns new cues and a report, `formatSubtitles` writes them back. No DOM, no globals, so the tests run in Node and the page runs the same code.

The order of the repair matters, and it is: shift and scale first, because a file timed for the wrong frame rate has to be moved before anything else can be judged; then overlaps and short cues, walking forward so each fix sees the previous one; then reading speed, which needs the final neighbours; then splitting and wrapping, which are about text rather than time.

## Tests

```bash
npm test                      # 28 checks on the engine, node:test, no dependencies
node scripts/verify-ui.mjs    # 18 checks driving the real page in headless Chrome
```

The engine tests build subtitle files by hand and assert behaviour, not just that it runs: times parse in both formats, a written file parses back to the same cues, mojibake comes back as `café` and as Arabic, an overlap is trimmed to the gap, a short cue is extended but never into its neighbour, a fast cue with room grows, a fast cue without room is reported instead of mangled, a long cue splits into parts that each keep the minimum, an empty cue is dropped, and running the whole repair twice changes nothing the second time.

The browser check loads the sample, confirms every kind of problem is found, drives the shift and frame-rate controls, turns the wrapping off and on, reads the exported SRT and VTT back, and fails on any console error.

## Limits, plainly

- One file at a time in the browser. The command line takes as many as you give it.
- Times are whole milliseconds; a frame-accurate tool will still be the one that decides the exact frame.
- The reading-speed limit is the usual 21 characters per second, which is comfortable; broadcast subtitling sometimes uses 15 to 17. Set it yourself.
- Wrapping counts characters, not glyph widths. Arabic and other scripts that join letters will be a little conservative.
- A split lands on a word boundary, not a clause boundary. The text reads correctly, but a human would sometimes cut in a better place.
- Nothing here translates, transcribes or syncs by ear. It repairs what is in the file.

## Third party

None. No runtime dependencies, no build step, no fonts, no analytics.
