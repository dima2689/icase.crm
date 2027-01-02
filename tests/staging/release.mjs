import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

const env = process.env;
assert.equal(env.GITHUB_REPOSITORY, 'dima2689/icase.crm');
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(env.GITHUB_JOB, 'server');
assert.equal(env.OWNER_EMAIL, 'owner@ci.icase.test');
const stage = process.argv[2];
assert.ok(['before', 'upgrade', 'restored', 'rollback'].includes(stage));
const previous = stage === 'before' || stage === 'rollback';
const expected = previous ? env.V1 : env.V2;
const dir = previous ? 'stage7-previous' : '.';
assert.equal(realpathSync('/opt/icase/app'), '/opt/icase/releases/' + expected);
assert.equal(readFileSync('/opt/icase/CURRENT', 'utf8').trim(), expected);

function entry(root) {
  const html = readFileSync(join(root, 'dist/index.html'), 'utf8');
  const match = html.match(/<script[^>]+type="module"[^>]+src="(\/js\/[\w.-]+\.js)"/);
  assert.ok(match, 'Missing bundled application script');
  return match[1];
}
const original = entry('stage7-previous');
const candidate = entry('.');
assert.notEqual(original, candidate, 'Expected different frontend bundles');
const active = entry(dir);
const curl = url => execFileSync('curl', [
  '--fail', '--silent', '--show-error', '--max-time', '20', '--noproxy', '*', url,
], { maxBuffer: 8 * 1024 * 1024 });
const crm = 'https://crm.icase.localhost';
assert.ok(curl(crm + '/').toString().includes('src="' + active + '"'));
const bundle = readFileSync(join(dir, 'dist', active));
assert.ok(curl(crm + active).equals(bundle), 'HTTPS bundle differs from its clean build');
assert.ok(readFileSync(join(dir, 'services/price-monitor/package-lock.json')).equals(
  readFileSync('/opt/icase/app/services/price-monitor/package-lock.json'),
));
const health = JSON.parse(curl('http://127.0.0.1:4090/health'));
assert.equal(health.ok, true);
assert.equal(health.service, 'icase-price-monitor');
const parser = previous ? 'cheerio' : 'jsdom';
const packagePath = 'node_modules/' + parser + '/package.json';
const installed = execFileSync('docker', [
  'exec', 'icase-price-monitor', 'cat', '/app/' + packagePath,
]);
assert.ok(installed.equals(readFileSync(join(dir, 'services/price-monitor', packagePath))));
console.log('PASS QA7 ' + stage + ' ' + expected + ' HTTPS ' + active + ' and Price Monitor ' + parser);
