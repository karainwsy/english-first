import test from 'node:test';
import assert from 'node:assert/strict';
import {builtins,staticDay,activeMs,goal,hasMedia,removeClip} from './core.mjs';
import {lessonBatchKey,selectModelBatch,selectBatch,defaultLex,empty,enrollment,grade,dueRows,question,matches} from './study-engine.mjs';

test('fresh profile is opt-in; preserve settings and progress on the pinned day',()=>{
 const a=staticDay(null,'2026-12-6',builtins);
 assert.equal(a.startup,false);assert.equal(a.strict,false);
 assert.equal(a.builtinAvailable.length,1);assert.equal(hasMedia(a),false);
 const previous={...a,strict:true,startup:true,hosts:['example.com'],pool:[{id:'starter-hardware',name:'Demo'}],poolLesson:'starter-hardware',elapsed:12345,positions:{'starter-hardware':52}};
 const same=staticDay(previous,a.day,builtins);
 assert.equal(hasMedia(same),true);assert.equal(same.elapsed,12345);assert.equal(same.positions['starter-hardware'],52);
 const next=staticDay(same,'2026-12-7',builtins);
 assert.equal(next.elapsed,0);assert.equal(next.strict,true);assert.equal(next.startup,true);
 removeClip(next,next.lesson);assert.equal(next.lesson,null);assert.equal(hasMedia(next),false);
});
test('count wall-clock playback, never seeking, muting, background playback or a different clip',()=>{
 const a={valid:true,rate:1.5,wall:0,position:10,session:1};
 const b={...a,wall:100,position:10.15};
 assert.ok(Math.abs(activeMs(a,b)-100)<1e-8);
 assert.equal(activeMs(a,{...b,position:540}),0);
 assert.equal(activeMs(a,{...b,valid:false}),0);
 assert.equal(activeMs(a,{...b,session:2}),0);
 assert.equal(goal,600000);
});
test('same day has separate batches per video; pinned date stable with or without zero padding',()=>{
 assert.equal(lessonBatchKey('2026-12-6','starter-hardware'),lessonBatchKey('2026-12-06','starter-hardware'));
 assert.notEqual(lessonBatchKey('2026-12-6','starter-hardware'),lessonBatchKey('2026-12-6','daily:2026-12-06-fresh'));
 assert.equal(lessonBatchKey('2026-12-6',null),null);
});
test('only verified subtitle terms with Chinese glosses enter new daily cards',()=>{
 const cues=Array.from({length:6},(_,i)=>({startTime:i,text:'Microgravity, thermomystic and quizzacious do recur '+i}));
 const lex=new Map([...defaultLex,['quizzacious','']]);
 for(const cards of [selectBatch(cues,lex),selectModelBatch(cues,lex,new Set(),12,['thermomystic','quizzacious','astronaut'])]){
   assert.ok(cards.some(c=>c.key==='microgravity'));
   assert.ok(cards.every(c=>c.gloss && !['thermomystic','quizzacious','astronaut'].includes(c.key)));
 }
});
test('study retains quiz semantics and puts familiar/incorrect words back into review',()=>{
 const t=Date.now(), c={key:'microgravity',gloss:'微重力',surface:'microgravity',example:'We study microgravity.',seconds:2};
 const s=empty();s.words[c.key]=enrollment(c,true,t);
 assert.equal(dueRows(s,t).length,0);
 assert.equal(dueRows(s,s.words[c.key].due)[0].known,true);
 assert.equal(matches(question(c,'en'),'MICROGRAVITY'),true);
 assert.equal(matches(question(c,'zh'),'微重力'),true);
 assert.equal(question(c,'cloze').prompt,'We study ＿＿＿.');
 assert.equal(grade(s.words[c.key],c,false,t,'test').due,t+600000);
});
