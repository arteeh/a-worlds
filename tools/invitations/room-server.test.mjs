import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {io} from 'socket.io-client';
import {existsSync} from 'node:fs';
import {generateKeypair} from './lib/keys.mjs';
import {createAdmissionProof, createNip17Invite, unwrapNip17Invite} from './lib/invite.mjs';
import {startPrivateRooms} from './room-server.mjs';

const installed = existsSync(new URL('../../server/signalling/node_modules/open-easyrtc', import.meta.url));
test('private EasyRTC room: signed recipient joins; forwarding, anonymous access and replay fail', {
  timeout: 15000, skip: !installed && 'npm ci --prefix server/signalling to test real room admission'
}, async t => {
  const replayDir = await mkdtemp(join(tmpdir(), 'aw-private-'));
  t.after(() => rm(replayDir, {recursive:true, force:true}));
  const origin = 'https://private.test', room = 'studio', app = room;
  const issuer = generateKeypair(), guest = generateKeypair(), other = generateKeypair();
  const config = {
    allowedOrigins:new Map([[origin,room]]), listenHost:'127.0.0.1', listenPort:0,
    tls:{enabled:false}, counts:{file:'',timeZone:'UTC'}, capacity:8, maxHttpBufferSize:32768,
    turn:{host:'turn.invalid',port:3478,tlsEnabled:false,secret:'local-test-only'.repeat(4),ttlSeconds:3600}
  };
  const server = await startPrivateRooms({config, replayDir, issuers:[issuer.pubkey]});
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.server.address().port;
  const {giftWrap} = createNip17Invite({issuerSecretKey:issuer.secretKey, recipientPubkey:guest.pubkey, origin, app, room, ttlSec:120});
  const invitation = unwrapNip17Invite(giftWrap, guest.secretKey, {expectedIssuer:issuer.pubkey});
  assert.equal(invitation.ok, true);
  const {token} = invitation.envelope;
  async function attempt(key) {
    const response = await fetch(url+'/private/challenge', {
      method:'POST', headers:{Origin:origin,'Content-Type':'application/json'}, body:JSON.stringify({app,room})
    });
    const {challenge} = await response.json();
    assert.ok(challenge);
    const auth = key ? {token,proof:createAdmissionProof({recipientSecretKey:key.secretKey,token,challenge})} : {};
    const socket = io(url, {auth,forceNew:true,reconnection:false,extraHeaders:{Origin:origin},transports:['websocket']});
    try {
      return await new Promise((resolve,reject) => {
        socket.once('connect_error', e=>resolve(e.message));
        socket.once('connect',()=>{
          socket.timeout(4000).emit('easyrtcAuth',{msgType:'authenticate',msgData:{
            apiVersion:'1.1.0',applicationName:app,roomJoin:{[room]:{roomName:room}}
          }},(err,res)=>err ? reject(err) : resolve(res));
        });
      });
    } finally { socket.close(); }
  }
  assert.equal(typeof await attempt(null), 'string');
  assert.equal(await attempt(other), 'recipient_mismatch');
  const result = await attempt(guest);
  assert.equal(result.msgType,'token');
  assert.ok(result.msgData.roomData[room].roomName === room);
  assert.equal(await attempt(guest),'invite_replayed');
});
