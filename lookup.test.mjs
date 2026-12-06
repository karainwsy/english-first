import test from 'node:test';
import assert from 'node:assert/strict';
import {findStudyWord,normalizeLookup,englishDefinitions,wordsAt} from './lookup.mjs';
test('lookup supports an imported gloss and an exact on-video example, without enrolling it',()=>{
 const custom=new Map([['transistor','晶体管']]);
 const row=findStudyWord('TRANSISTOR',[{startTime:12,text:'Test the transistor.'}],custom);
 assert.deepEqual(row,{word:'transistor',gloss:'晶体管',example:'Test the transistor.',seconds:12});
 assert.throws(()=>normalizeLookup('https://example.com'));
});
test('optional dictionary request names only a word and renders bounded English definitions',async()=>{
 const items=await englishDefinitions('memory',async (u,init)=>{
  assert.equal(u,'https://api.dictionaryapi.dev/api/v2/entries/en/memory');
  assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');
  return new Response(JSON.stringify([{meanings:[{partOfSpeech:'noun',definitions:[{definition:'Recall',example:'A memory.'}]}]}]));
 });
 assert.deepEqual(items,[{pos:'noun',definition:'Recall',example:'A memory.'}]);
});

test('subtitle chips only come from the current English cue',()=>{
 assert.deepEqual(wordsAt([{startTime:9,endTime:10,text:"Storage, storage and RAM."},{startTime:10,endTime:11,text:'CPU'}],9.9),['storage','and','ram']);
 assert.deepEqual(wordsAt([{startTime:9,endTime:10,text:'RAM'}],10),[]);
});
