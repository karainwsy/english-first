import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

test('worker lifecycle: clean install → opt-in sample → strict rule → playback threshold → exit strict → next window day',async t=>{
 const ev=()=>({addListener(fn){this.fn=fn}});
 const local={},session={};
 const storage=db=>({
   async get(k){return structuredClone({[k]:db[k]})},
   async set(obj){Object.assign(db,structuredClone(obj))},
   async remove(keys){for(const k of keys)delete db[k]},
 });
 const movie=Buffer.from('public daily playback test'), caps=Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHardware');
 const sha=b=>createHash('sha256').update(b).digest('hex');
 const feed={day:'2026-12-06',title:'Daily fixture',media:{id:'2026-12-06-fixture',slot:'a',format:'webm',durationSec:543,videoSha256:sha(movie),captionsSha256:sha(caps)}};
 let dailyReady=false;
 const url='chrome-extension://example/', action=ev(), message=ev();
 const added=[], winCreate=ev(), winRemove=ev();
 let all=false, rules=[],scripts=[], normal=[{id:1,type:'normal',focused:true}];
 const registry=['http://*/*','https://*/*'];
 const chrome={
  runtime:{getURL:p=>url+p,id:'example',onInstalled:ev(),onStartup:ev(),onMessage:message,sendMessage:async()=>false},
  action:{onClicked:action}, windows:{onCreated:winCreate,onRemoved:winRemove,getAll:async()=>normal,get:async()=>({focused:true})},
  tabs:{get:async()=>null,query:async()=>[],create:async obj=>{added.push(obj);return {id:added.length}}},storage:{local:storage(local),session:storage(session)},
  permissions:{contains:async({origins})=>all&&origins.every(o=>registry.includes(o)),onRemoved:ev()},
  declarativeNetRequest:{getDynamicRules:async()=>rules,isRegexSupported:async()=>({isSupported:true}),updateDynamicRules:async({addRules})=>{rules=addRules}},
  scripting:{getRegisteredContentScripts:async()=>scripts,unregisterContentScripts:async()=>{scripts=[]},registerContentScripts:async rows=>{scripts=rows}},
 };
 const source=(await readFile('worker.js','utf8')).replace(/from "\.\/([^"]+)"/g,(_,file)=>'from "'+pathToFileURL(resolve(file)).href+'"');
 t.mock.method(globalThis,'fetch',async path=>{
   const p=String(path);
   if(p.includes('starter-hardware'))return new Response('test asset probe');
   if(dailyReady && p.includes('daily-recommendation.json'))return new Response(JSON.stringify(feed));
   if(dailyReady && p.includes('daily-a.webm'))return new Response(movie);
   if(dailyReady && p.includes('daily-a.vtt'))return new Response(caps);
   return new Response(null,{status:404});
 });
 t.mock.timers.enable({apis:['Date'],now:new Date(2026,11,5,23,50)});
 Object.defineProperty(globalThis,'chrome',{value:chrome,configurable:true});
 t.after(()=>delete globalThis.chrome);
 await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const msg=(action,extra={})=>new Promise((res,rej)=>{
   const sent=message.fn({action,...extra},{url:url+'index.html',id:'example',frameId:0,tab:{active:true,windowId:1}},x=>x.error?rej(Error(x.error)):res(x.state));
   if(!sent)rej(Error('not handled'));
 });
 const empty=await msg('state');assert.equal(empty.day,'2026-12-5');assert.equal(empty.lesson,null);assert.equal(empty.startup,false);
 const clip=await msg('add-clip',{id:'starter-hardware'});assert.equal(clip.lesson,'starter-hardware');assert.equal(rules.length,0);
 await assert.rejects(msg('enable-strict'),/全站权限/);
 all=true;
 await msg('enable-strict');assert.equal(rules.length,1);assert.equal(scripts.length,1);
 local.englishFirst.elapsed=599000;
 const finished=await msg('progress',{ms:1000,day:clip.day,version:clip.lesson,position:22});
 assert.equal(finished.elapsed,600000);assert.equal(rules.length,0);assert.equal(finished.positions[clip.lesson],22);
 t.mock.timers.setTime(new Date(2026,11,6,0,5).getTime());
 assert.equal((await msg('state')).day,'2026-12-5');
 normal=[];winRemove.fn();await msg('state');
 normal=[{id:2,type:'normal',focused:true}];winCreate.fn(normal[0]);const fresh=await msg('state');
 assert.equal(fresh.day,'2026-12-6');assert.equal(fresh.elapsed,0);assert.equal(rules.length,1);assert.equal(added.length,1);
 const off=await msg('disable-strict');assert.equal(off.strict,false);assert.equal(off.paused,true);assert.equal(off.startup,false);assert.equal(rules.length,0);
 const broken=await msg('media-unavailable',{version:clip.lesson});
 assert.equal(broken.mediaErrorLesson,clip.lesson);assert.equal(rules.length,0);
 dailyReady=true;const id='daily:'+feed.media.id;
 Object.assign(local.englishFirst,{strict:true,startup:true,paused:false,pool:[],poolLesson:null,lesson:null,daily:null,mediaFeedRevision:3,rejectedDaily:id,elapsed:123456,positions:{[id]:37}});
 chrome.runtime.onInstalled.fn({reason:'update'});
 const request=(m,sender)=>new Promise(r=>message.fn(m,sender,r));
 assert.equal((await request({action:'site-status'},{url:'https://example.com/',frameId:0})).blocked,true);
 await new Promise(r=>setImmediate(r));
 assert.equal(added.filter(t=>t.url.endsWith('?startup=1')).length,2);
 assert.equal(local.englishFirst.lesson,id);
 assert.equal(local.englishFirst.elapsed,123456);assert.equal(local.englishFirst.positions[id],37);
 assert.equal((await msg('media-unavailable',{version:id})).lesson,id);
 local.englishFirst.elapsed=600000;
 chrome.runtime.onInstalled.fn({reason:'update'});
 assert.equal((await request({action:'site-status'},{url:'https://example.com/',frameId:0})).blocked,false);
 assert.equal(rules.length,0);
 await new Promise(r=>setImmediate(r));
 assert.equal(added.filter(t=>t.url.endsWith('?startup=1')).length,2);
});
