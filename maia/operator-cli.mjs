import { openState, invite, revoke } from './operators.mjs';
const [cmd,actor] = process.argv.slice(2);
if (!['invite','revoke'].includes(cmd) || !actor) throw Error('Use: node operator-cli.mjs invite|revoke operator-name');
const db=openState(process.env);
try {
  if (cmd==='invite') console.log('Private single-use enrollment code (10 minutes):',invite(db,actor));
  else revoke(db,actor);
} finally {db.close();}
