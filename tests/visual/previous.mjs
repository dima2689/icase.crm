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
