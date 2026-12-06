import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse, SettingsService } from '@simplewebauthn/server';
import { decodeAttestationObject } from '@simplewebauthn/server/helpers';
import { Fault, id, required } from './operations.mjs';
import { configuredOrigin } from './upstream.mjs';

const hash = s => createHash('sha256').update(s).digest('hex');
const origin = 'http://localhost:3005', rpID = 'localhost';
export function openState(env) {
  if (env.MAIA_MODE === 'live' && !env.MAIA_TENANT) throw new Fault(503,'Set a local tenant label.');
  const scope = hash(JSON.stringify([env.MAIA_MODE,env.MAIA_MODE==='live'?configuredOrigin(env):env.MAIA_API_ORIGIN,env.MAIA_TENANT]));
  const db = new DatabaseSync((env.MAIA_STATE_DIR || '/state') + '/' + scope + '.sqlite');
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS invites(token TEXT PRIMARY KEY,actor TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS keys(id TEXT PRIMARY KEY,actor TEXT NOT NULL,pub TEXT NOT NULL,counter INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS triage(event TEXT PRIMARY KEY,assignee TEXT,note TEXT,reviewed INTEGER,actor TEXT,time TEXT);
    CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY,time TEXT,actor TEXT,action TEXT,target TEXT);`);
  return db;
}
export function invite(db, actor) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO invites VALUES(?,?,?)').run(hash(token),id(actor),Date.now()+600000);
  return token;
}
export function revoke(db, actor) {
  id(actor);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM keys WHERE actor=?').run(actor);
    db.prepare('DELETE FROM invites WHERE actor=?').run(actor);
    db.prepare('INSERT INTO audit(time,actor,action,target) VALUES(?,?,?,?)').run(new Date().toISOString(),'local-admin','revoke',actor);
    db.exec('COMMIT');
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}
export function operatorActions(db,env) {
  const pending = new Map();
  const validModels = (env.MAIA_YUBIKEY_AAGUIDS || '').toLowerCase().split(',').filter(Boolean);
  const invalid = () => {throw new Fault(403,'Security key approval failed or expired.');};
  function issue(data) {
    for(const [token,p] of pending) if(p.until<Date.now()) pending.delete(token);
    if(pending.size>=100) throw new Fault(429,'Too many pending approvals.');
    const ticket=randomBytes(24).toString('base64url');
    pending.set(ticket,{...data,until:Date.now()+90_000}); return ticket;
  }
  return async function act(action,b) {
    if(action==='triage') return db.prepare('SELECT * FROM triage WHERE event=?').get(id(b.event))??null;
    if(action==='enroll') {
      const token=hash(required(b.invite));
      const inv=db.prepare('SELECT * FROM invites WHERE token=? AND expires>?').get(token,Date.now());
      if(!inv) invalid();
      let roots;try {roots=readFileSync('/run/secrets/maia/yubico-roots.pem','utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);}catch{}
      if(!roots?.length||!validModels.length) throw new Fault(503,'An administrator must configure approved YubiKey roots and models.');
      SettingsService.setRootCertificates({identifier:'packed',certificates:roots});
      const options=await generateRegistrationOptions({rpName:'Sentra Network Intel',rpID,userName:inv.actor,
        userID:Buffer.from(hash(inv.actor),'hex'),attestationType:'direct',
        authenticatorSelection:{authenticatorAttachment:'cross-platform',userVerification:'required'}});
      return {options,ticket:issue({action,token,actor:inv.actor,challenge:options.challenge})};
    }
    if(action==='approve') {
      const actor=id(b.actor),event=id(b.event),assignee=b.assignee?id(b.assignee):'',note=typeof b.note==='string'?b.note:'';
      if(note.length>1200 || typeof b.reviewed!=='boolean') throw new Fault(400,'Invalid triage update.');
      const keys=db.prepare('SELECT id FROM keys WHERE actor=?').all(actor);
      if(!keys.length) invalid();
      const options=await generateAuthenticationOptions({rpID,userVerification:'required',allowCredentials:keys});
      return {options,ticket:issue({action,actor,event,assignee,note,reviewed:b.reviewed,challenge:options.challenge})};
    }
    if(action!=='finish') throw new Fault(404,'Unknown operation.');
    const entry=pending.get(b.ticket);pending.delete(b.ticket);
    if(!entry||entry.until<Date.now()) invalid();
    const expected={expectedChallenge:entry.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true};
    try {
      if(entry.action==='enroll') {
        const {verified,registrationInfo:i}=await verifyRegistrationResponse({...expected,response:b.response});
        if(!verified||i.fmt!=='packed'||!decodeAttestationObject(i.attestationObject).get('attStmt').get('x5c')?.length||
          i.credentialDeviceType!=='singleDevice'||!validModels.includes(i.aaguid.toLowerCase())) invalid();
        db.exec('BEGIN IMMEDIATE');
        try {
          if(!db.prepare('DELETE FROM invites WHERE token=? AND expires>?').run(entry.token,Date.now()).changes) invalid();
          db.prepare('INSERT INTO keys VALUES(?,?,?,?)').run(i.credential.id,entry.actor,Buffer.from(i.credential.publicKey).toString('base64url'),i.credential.counter);
          db.prepare('INSERT INTO audit(time,actor,action,target) VALUES(?,?,?,?)').run(new Date().toISOString(),entry.actor,'enrolled',i.credential.id);
          db.exec('COMMIT');
        }catch(e){db.exec('ROLLBACK');throw e;}
      }else{
        const key=db.prepare('SELECT * FROM keys WHERE actor=? AND id=?').get(entry.actor,b.response?.id??'');
        if(!key) invalid();
        const {verified,authenticationInfo:info}=await verifyAuthenticationResponse({...expected,response:b.response,
          credential:{id:key.id,publicKey:Buffer.from(key.pub,'base64url'),counter:key.counter}});
        if(!verified) invalid();
        const time=new Date().toISOString();
        db.exec('BEGIN IMMEDIATE');
        try {
          if(!db.prepare('UPDATE keys SET counter=? WHERE id=? AND counter=?').run(info.newCounter,key.id,key.counter).changes) invalid();
          db.prepare('INSERT OR REPLACE INTO triage VALUES(?,?,?,?,?,?)').run(entry.event,entry.assignee,entry.note,+entry.reviewed,entry.actor,time);
          db.prepare('INSERT INTO audit(time,actor,action,target) VALUES(?,?,?,?)').run(time,entry.actor,'event-triage',entry.event);
          db.exec('COMMIT');
        }catch(e){db.exec('ROLLBACK');throw e;}
      }
    }catch{invalid();}
    return {ok:true};
  };
}
