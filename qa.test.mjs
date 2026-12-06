import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QA_PRESETS, endpointFor, validConfig, prepareTranscript, testConnection,
  parseQuestions, parseGrade, generateQuestions, gradeAnswer,
} from './qa-client.mjs';

const lines=[
  {startTime:4.25,endTime:6,text:'<v Charles>The processor runs the program.</v>'},
  {startTime:16,endTime:21,text:'RAM loses its contents when power is removed.'},
  {startTime:32,endTime:36,text:'Storage retains files after shutdown.'},
];
const transcript=prepareTranscript(lines);
const remote=validConfig({...QA_PRESETS.deepseek,key:'my-own-test-key'});
const replies={questions:[
  {kind:'detail',prompt:'What happens to RAM when the power is removed?',cueIds:[2,999]},
  {kind:'main',prompt:'How do RAM and storage differ?',cueIds:[2,3]},
  {kind:'main',prompt:'How do RAM and storage differ?',cueIds:[1]},
  {kind:'detail',prompt:'A made-up question?',cueIds:[999]},
]};
const fake=value=>new Response(JSON.stringify({choices:[{message:{content:typeof value==='string'?value:JSON.stringify(value)}}]}));

test('exact endpoint, host permission without port, keyless literal loopback, and only HTTPS remotely',()=>{
  assert.deepEqual(endpointFor(QA_PRESETS.ollama.base),{
    url:'http://127.0.0.1:11434/v1/chat/completions',
    origin:'http://127.0.0.1:11434',
    permission:'http://127.0.0.1/*',local:true,
  });
  assert.equal(endpointFor('https://example.test/api/chat/completions/').url,'https://example.test/api/chat/completions');
  assert.equal(endpointFor('http://[::1]:11434/v1').local,true);
  for(const bad of ['http://test.example/v1','http://localhost:11434/v1','http://127.000.0.1:11434/v1',
    'https://example.test/v1?','https://example.test/v1#','file:///tmp/thing','https://name:pass@example.test/v1',
    'https://@example.test/path','https://example.test\\v1','https:///']) assert.throws(()=>endpointFor(bad));
  assert.throws(()=>validConfig(QA_PRESETS.deepseek),/API Key/);
  assert.throws(()=>validConfig({...QA_PRESETS.ollama,key:'has spaces'}));
  assert.doesNotThrow(()=>validConfig(QA_PRESETS.ollama));
});

test('small transcript keeps every cue; huge transcript is bounded and covers start/end',()=>{
  assert.equal(transcript.sampled,false);
  assert.deepEqual(transcript.rows.map(r=>r.id),[1,2,3]);
  assert.equal(transcript.rows[0].text,'The processor runs the program.');
  const lyrics=Array.from({length:1600},(_,i)=>({startTime:i,endTime:i+1,text:'A long subtitle. '.repeat(40)}));
  const huge=prepareTranscript(lyrics);
  assert.equal(huge.sampled,true);assert.equal(huge.total,1600);
  assert.equal(huge.rows.at(0).id,1);assert.equal(huge.rows.at(-1).id,1600);
  assert.ok(new TextEncoder().encode(JSON.stringify(huge.rows)).byteLength<=52*1024);
  assert.equal(prepareTranscript([{startTime:3,endTime:2,text:'invalid'}]).rows.length,0);
});

test('needs two kinds of grounded questions; filters duplicate prompts and missing evidence',()=>{
  const result=parseQuestions(replies,transcript.rows);
  assert.equal(result.length,2);assert.deepEqual(result[0].cueIds,[2]);
  assert.throws(()=>parseQuestions({questions:[{kind:'detail',prompt:'Where is it?',cueIds:[1]}]},transcript.rows));
  assert.throws(()=>parseQuestions({questions:[{kind:'detail',prompt:'Why?'},{kind:'open',prompt:'How?',cueIds:[2]}]},transcript.rows));
});

test('grade evidence is exactly local subtitle and time, not fabricated quote or time',()=>{
  const result=parseGrade({verdict:'partial',feedback:'提到了易失性。',polished:'RAM is volatile.',cueIds:[2,5],quote:'fabricated content',seconds:100},transcript.rows);
  assert.deepEqual(result.evidence,[transcript.rows[1]]);
  assert.equal(result.evidence[0].seconds,16);
  assert.throws(()=>parseGrade({verdict:'correct',feedback:'Looks good',cueIds:[999]},transcript.rows));
  assert.equal(parseGrade({verdict:'unsupported',feedback:'本片没有说明。',cueIds:[99]},transcript.rows).evidence.length,0);
});

test('test sends no study data; question and grading use expected payload at fixed origin',async()=>{
  const requests=[];
  const wrap=reply=>async(url,opts)=>{
    assert.equal(url,'https://api.deepseek.com/v1/chat/completions');
    assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');
    assert.equal(opts.headers.authorization,'Bearer my-own-test-key');
    assert.equal(opts.referrerPolicy,'no-referrer');
    const data=JSON.parse(opts.body);
    assert.ok(!opts.body.includes('my-own-test-key'));
    requests.push(JSON.parse(data.messages[1].content));
    return fake(reply);
  };
  await testConnection(remote,{transport:wrap('OK')});
  const questions=await generateQuestions(remote,transcript,{transport:wrap('```json\n'+JSON.stringify(replies)+'\n```')});
  const grade=await gradeAnswer(remote,questions[0],'It is erased.',transcript,{transport:wrap({
    verdict:'correct',feedback:'正确。',polished:'RAM loses its contents when the power is removed.',cueIds:[2],
  })});
  assert.deepEqual(requests[0],{operation:'connectivity-check'});
  assert.deepEqual(Object.keys(requests[1]).sort(),['sampled','transcript']);
  assert.equal(requests[2].studentAnswer,'It is erased.');
  assert.equal(grade.verdict,'correct');
});

test('fails safely on abort, malformed provider response, large output and unsupported URLs',async()=>{
  const controller=new AbortController();controller.abort();
  await assert.rejects(testConnection(remote,{signal:controller.signal,transport:async()=>{throw new Error('must not fetch');}}),{name:'AbortError'});
  await assert.rejects(generateQuestions(remote,transcript,{transport:async()=>fake('not json')}),/JSON/);
  await assert.rejects(testConnection(remote,{transport:async()=>new Response('x'.repeat(131073))}),/响应过长/);
  await assert.rejects(testConnection(remote,{transport:async()=>new Response('redirect refused',{status:301})}),/HTTP 301/);
});

test('mounted UI does not auto-upload at video end, requires consent, and stops stale responses on source change',async t=>{
  class Part extends EventTarget {
    constructor(tag){super();this.tagName=tag;this.children=[];this.value='';this.textContent='';this.className='';this.disabled=false;
      this.classList={add:name=>{this.className+=' '+name;}};}
    append(...kids){this.children.push(...kids);}
    replaceChildren(...kids){this.children=[...kids];}
    setAttribute(){}
    all(){return [this,...this.children.flatMap(x=>x.all?.()??[])];}
    querySelectorAll(s){return this.all().filter(x=>x.className.split(/\s+/).includes(s.slice(1)));}
  }
  const previous=new Map();
  function override(k,value){
    previous.set(k,Object.getOwnPropertyDescriptor(globalThis,k));
    Object.defineProperty(globalThis,k,{value,writable:true,configurable:true});
  }
  t.after(()=>{for(const [k,descriptor] of previous)descriptor?Object.defineProperty(globalThis,k,descriptor):delete globalThis[k];});
  override('document',{createElement:tag=>new Part(tag),createTextNode:text=>Object.assign(new Part('#text'),{textContent:text})});
  override('window',new EventTarget());
  override('indexedDB',{open(){
    const req={result:{}};
    queueMicrotask(()=>req.onsuccess?.());return req;
  }});
  const grant=[];
  override('chrome',{
    runtime:{id:'offline-fixture'},
    storage:{local:{get:async()=>({})}},
    permissions:{request:async args=>{grant.push(args.origins);return true;}},
  });
  const calls=[];
  let release;
  override('fetch',async (url,opts)=>{
    calls.push(JSON.parse(JSON.parse(opts.body).messages[1].content));
    return new Promise(resolve=>{release=()=>resolve(fake(replies));});
  });
  const {mountVideoQA}=await import('./qa.mjs');
  const panel=new Part('aside'),settings=new Part('div'),video=new Part('video');
  const qa=mountVideoQA({video,panel,settings});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  await flush();
  const fire=(el,kind)=>el.dispatchEvent(new Event(kind));
  const by=(root,text)=>root.all().find(n=>n.tagName==='button'&&n.textContent===text);
  qa.setLesson({id:'actual',title:'Hardware',cues:lines});
  const init=by(panel,'开始问答');
  video.dispatchEvent(new Event('ended')); await flush();
  assert.equal(calls.length,0);assert.equal(init.disabled,true);
  const preset=settings.all().find(x=>x.tagName==='select');
  const key=settings.all().find(x=>x.type==='password');
  const consent=settings.all().filter(x=>x.type==='checkbox')[1];
  preset.value='deepseek';fire(preset,'change');
  key.value='test-key';fire(key,'input');assert.equal(init.disabled,true);
  consent.checked=true;fire(consent,'change');assert.equal(init.disabled,false);
  fire(init,'click');await flush();
  assert.equal(calls.length,1);assert.deepEqual(grant,[['https://api.deepseek.com/*']]);
  qa.setLesson({id:'another',title:'Other lesson',cues:lines});
  release();await flush();
  assert.equal(panel.querySelectorAll('.ef-qa-question').length,0);
  fire(init,'click');await flush();release();await flush();
  assert.equal(panel.querySelectorAll('.ef-qa-question').length,2);
});
