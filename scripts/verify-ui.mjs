#!/usr/bin/env node
/**
 * Browser check for subfix. Serves the project, opens it in headless Chrome,
 * loads the broken sample, drives the controls and reads the exported files
 * back. Needs google-chrome (or chromium) on PATH. No npm packages.
 *
 *   node scripts/verify-ui.mjs --screenshot /downloads/subfix.png
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { open, shutdown, sleep } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? null : args[index + 1];
};
const screenshotPath = option('--screenshot');
const port = Number(option('--port') || 8794);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8'
};

const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  let filePath = path.join(root, decodeURIComponent(url.pathname));
  if (url.pathname === '/') filePath = path.join(root, 'index.html');
  if (!filePath.startsWith(root)) {
    response.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(200, { 'content-type': TYPES[path.extname(filePath)] || 'application/octet-stream' });
    response.end(data);
  });
});

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  process.stdout.write((ok ? 'ok   ' : 'FAIL ') + name + (detail === undefined ? '' : '  ' + JSON.stringify(detail)) + '\n');
}

async function main() {
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const session = await open('http://127.0.0.1:' + port + '/');
  for (let i = 0; i < 150; i += 1) {
    if (await session.evaluate('Boolean(window.subfix)')) break;
    await sleep(100);
  }
  check('the page module starts', await session.evaluate('Boolean(window.subfix)'));

  await session.evaluate('document.getElementById("sample").click()');
  await sleep(400);
  const loaded = await session.evaluate('window.subfix.summary()');
  check('the sample loads', Boolean(loaded) && loaded.cues === 12, loaded && { cues: loaded.cues });
  check('the mojibake in the sample is repaired', await session.evaluate('document.getElementById("status").textContent.includes("re-encoded") || document.getElementById("status").textContent.includes("re-decoded")'));
  check('the overlapping cues are found', loaded.findings.overlap === 2, loaded.findings);
  check('the fast cues are found', loaded.findings.fast >= 2, loaded.findings);
  check('the long lines are found', loaded.findings.long >= 2, loaded.findings);
  check('the overlaps are trimmed', loaded.report.overlaps === 2, loaded.report.overlaps);
  check('the too long cues are split', loaded.report.split >= 1, loaded.report.split);

  const srt = await session.evaluate('window.subfix.exportText("srt")');
  check('the exported SRT is numbered and timed', /^1\n00:00:01,000 --> 00:00:0[0-9],[0-9]{3}\n/.test(srt), srt.slice(0, 60));
  check('the exported SRT has no unreadable cue left at the top', srt.split('\n\n').length >= 12, srt.split('\n\n').length);

  const vtt = await session.evaluate('window.subfix.exportText("vtt")');
  check('the exported VTT starts with the header', vtt.startsWith('WEBVTT\n\n'), vtt.slice(0, 20));

  // shift every cue by a second and read the first cue back
  await session.evaluate(`(() => {
    const input = document.getElementById('shift');
    input.value = 1000;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(250);
  const shifted = await session.evaluate('window.subfix.summary()');
  check('the shift control moves the cues', shifted.first.start === 2000, shifted.first);
  await session.evaluate(`(() => {
    const input = document.getElementById('shift');
    input.value = 0;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(200);

  // retime for PAL and check the first cue moved by the right factor
  await session.evaluate(`(() => {
    const select = document.getElementById('scale');
    select.value = '1.0427083333';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(250);
  const scaled = await session.evaluate('window.subfix.summary()');
  check('the frame rate control retimes the file', scaled.first.start === 1043, scaled.first);
  await session.evaluate(`(() => {
    const select = document.getElementById('scale');
    select.value = '1';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(200);

  // turn the wrap off and confirm the long line comes back
  const before = await session.evaluate('window.subfix.summary()');
  await session.evaluate(`(() => {
    const box = document.getElementById('wrap-lines');
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(250);
  const unwrapped = await session.evaluate('window.subfix.summary()');
  check('turning the wrap off leaves the lines alone', unwrapped.report.wrapped === 0, { before: before.report.wrapped, after: unwrapped.report.wrapped });
  await session.evaluate(`(() => {
    const box = document.getElementById('wrap-lines');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(200);

  const timelineBars = await session.evaluate('document.querySelectorAll("#timeline i").length');
  check('the timeline draws a bar per cue', timelineBars >= 12, timelineBars);
  const cueRows = await session.evaluate('document.querySelectorAll("#cues .cue").length');
  check('the cue list renders every cue', cueRows >= 12, cueRows);

  if (screenshotPath) {
    await session.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    await session.screenshot(screenshotPath);
    check('screenshot written', fs.existsSync(screenshotPath));
  }

  check('no console errors', session.errors.length === 0, session.errors.slice(0, 2));

  session.close();
  server.close();
  await shutdown();
  const failed = results.filter((result) => !result.ok);
  process.stdout.write('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed\n');
  process.exit(failed.length ? 1 : 0);
}

main().catch(async (error) => {
  process.stderr.write((error && error.stack) || String(error));
  process.stderr.write('\n');
  try { server.close(); } catch (error) { /* ignore */ }
  await shutdown();
  process.exit(1);
});
