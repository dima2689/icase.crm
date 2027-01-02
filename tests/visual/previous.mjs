import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const files = dir => readdirSync('ui-results/' + dir).filter(f => /\.(json|png)$/.test(f)).sort();
const previous = files('previous');
assert.ok(previous.some(f => f.endsWith('.png')), 'No previous screenshots');
assert.deepEqual(files('actual'), previous, 'Different set of views since phase 6');
for (const ext of ['png', 'json']) {
  const relevant = previous.filter(f => f.endsWith('.' + ext));
  const changes = relevant.filter(f =>
    !readFileSync('ui-results/previous/' + f).equals(readFileSync('ui-results/actual/' + f)),
  );
  console.log('QA7 previous ' + ext + ': ' + (relevant.length - changes.length) +
    '/' + relevant.length + ' identical, review ' + JSON.stringify(changes));
}

const read = (dir, f) => readFileSync('ui-results/' + dir + '/' + f);
for (const name of previous.filter(f => f.endsWith('.json'))) {
  const prior = JSON.parse(read('previous', name));
  const next = JSON.parse(read('actual', name));
  assert.deepEqual(next.theme, prior.theme, 'Global theme changed since phase 6 in ' + name);
  assert.ok(next.overflow <= prior.overflow, 'More horizontal overflow in ' + name);
  for (const key of ['fonts', 'colours']) {
    const added = next[key].filter(value => !prior[key].includes(value));
    const removed = prior[key].filter(value => !next[key].includes(value));
    if (added.length || removed.length) {
      console.log('QA7 style', name, key, JSON.stringify({ added, removed }));
    }
  }
}

// Decode only local, synthetic screenshots in an empty tab. Never load a site.
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const name of previous.filter(f => f.endsWith('.png'))) {
    const before = read('previous', name);
    const after = read('actual', name);
    if (before.equals(after)) continue;
    const diff = await page.evaluate(async images => {
      async function decode(data) {
        const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const { width, height } = bitmap;
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext('2d');
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        return context.getImageData(0, 0, width, height);
      }
      const [a, b] = await Promise.all(images.map(decode));
      const { width, height } = a;
      if (width !== b.width || height !== b.height) throw Error('Mismatched dimensions');
      let changed = 0, x1 = width, y1 = height, x2 = 0, y2 = 0;
      for (let i = 0; i < a.data.length; i += 4) {
        if (a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] &&
            a.data[i + 2] === b.data[i + 2] && a.data[i + 3] === b.data[i + 3]) continue;
        const x = i / 4 % width, y = Math.floor(i / 4 / width);
        x1 = Math.min(x, x1);
        y1 = Math.min(y, y1);
        x2 = Math.max(x, x2);
        y2 = Math.max(y, y2);
        changed++;
      }
      return { changed, pixels: width * height, bounds: changed ? [x1, y1, x2, y2] : null };
    }, [before.toString('base64'), after.toString('base64')]);
    console.log('QA7 pixels', name, JSON.stringify(diff));
  }
} finally {
  await browser.close();
}
