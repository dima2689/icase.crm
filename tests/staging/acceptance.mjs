import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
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
assert.ok(['before', 'upgrade', 'restored', 'rollback'].includes(stage));
assert.equal(env.V1, 'ci1-eb2b5ca');
assert.equal(env.V2, 'ci2-' + env.GITHUB_SHA.slice(0, 7));
const version = stage === 'before' || stage === 'rollback' ? env.V1 : env.V2;
assert.equal(readFileSync('/opt/icase/CURRENT', 'utf8').trim(), version);
const record = join(env.RUNNER_TEMP, 'icase-staging-' + env.GITHUB_RUN_ID + '.json');
console.log('QA6 checking ' + stage + ' on ' + version);
const client = await connect();
if (stage === 'before') {
  const ids = await seed(client);
  await inspect(stage, version);
  const documents = await checkpoint(client, ids);
  writeFileSync(record, JSON.stringify({ ids, documents }), { flag: 'wx', mode: 0o600 });
  console.log('PASS QA6 checkpoint persisted outside the server, no credentials');
} else {
  const marker = record + '.upgrade';
  const { ids, documents } = JSON.parse(readFileSync(record, 'utf8'));
  assert.deepEqual(await checkpoint(client, ids), documents);
  await inspect(stage, version);
  assert.deepEqual(await checkpoint(client, ids), documents);
  // A write on the candidate must still exist in the restored and rolled-back system.
  if (stage === 'upgrade') {
    const customer = { id: randomUUID(), name: 'QA7 Контроль обновления', phone: '9900000701', source: 'Сервис' };
    await client.rest('customers', customer);
    writeFileSync(marker, customer.id, { flag: 'wx', mode: 0o600 });
  }
  const id = readFileSync(marker, 'utf8');
  assert.match(id, /^[a-f0-9-]{36}$/);
  const markerRow = await client.one('customers', 'id=eq.' + id, 'id,name');
  assert.deepEqual(markerRow, { id, name: 'QA7 Контроль обновления' });
  console.log('PASS QA7 ' + stage + ' document created on upgraded version retained');
  console.log('PASS QA6 ' + stage + ' all ten sets match before and after the browser session');
}
