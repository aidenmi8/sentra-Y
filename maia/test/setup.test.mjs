import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('fixture setup preserves live configuration and cannot mount the live credential',t=>{
  const home=mkdtempSync(join(tmpdir(),'maia-setup-'));
  t.after(()=>rmSync(home,{force:true,recursive:true}));
  const script=fileURLToPath(new URL('../../scripts/configure-maia.sh',import.meta.url));
  const root=join(home,'.config/sentra/maia'),env={...process.env,HOME:home};
  mkdirSync(root,{recursive:true});
  writeFileSync(join(root,'runtime.env'),'unchanged live profile');
  const output=execFileSync('bash',[script,'fixture'],{env,encoding:'utf8'});
  assert.match(output,/check-maia\.mjs fixture/);
  assert.equal(readFileSync(join(root,'runtime.env'),'utf8'),'unchanged live profile');
  assert.match(readFileSync(join(root,'fixture-runtime.env'),'utf8'),/^MAIA_CREDENTIAL_DIR_NAME=fixture-secrets$/m);
  assert.deepEqual(readdirSync(join(root,'fixture-secrets')),[]);
  assert.equal(statSync(join(root,'fixture-runtime.env')).mode&0o777,0o600);
  const rejected=spawnSync('bash',[script],{env,input:'test-only-key',encoding:'utf8'});
  assert.notEqual(rejected.status,0);
  assert.doesNotMatch(rejected.stdout+rejected.stderr,/test-only-key/);
  assert.equal(readFileSync(join(root,'runtime.env'),'utf8'),'unchanged live profile');
});
