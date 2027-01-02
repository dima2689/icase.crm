import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkpoint, connect, seed } from './server.mjs';
import { inspect } from './browser.mjs';

const stage = process.argv[2];
const env = process.env;
assert.equal(env.GITHUB_ACTIONS, 'true');
assert.equal(env.GITHUB_REPOSITORY, 'dima2689/icase.crm');
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(env.GITHUB_JOB, 'server');
assert.equal(env.OWNER_EMAIL, 'owner@ci.icase.test');
assert.ok(['before', 'restored', 'rollback'].includes(stage));
assert.equal(env.V1, 'ci1-' + env.GITHUB_SHA.slice(0, 7));
assert.equal(readFileSync('/opt/icase/CURRENT', 'utf8').trim(), env.V1);
const record = join(env.RUNNER_TEMP, 'icase-staging-' + env.GITHUB_RUN_ID + '.json');
console.log('QA6 checking ' + stage + ' on ' + env.V1);
const client = await connect();
if (stage === 'before') {
  const ids = await seed(client);
  await inspect(stage, env.V1);
  const documents = await checkpoint(client, ids);
  writeFileSync(record, JSON.stringify({ ids, documents }), { flag: 'wx', mode: 0o600 });
  console.log('PASS QA6 checkpoint persisted outside the server, no credentials');
} else {
  const { ids, documents } = JSON.parse(readFileSync(record, 'utf8'));
  assert.deepEqual(await checkpoint(client, ids), documents);
  await inspect(stage, env.V1);
  assert.deepEqual(await checkpoint(client, ids), documents);
  console.log('PASS QA6 ' + stage + ' all ten sets match before and after the browser session');
}
