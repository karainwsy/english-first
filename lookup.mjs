import {builtin,extractCards,lemma,normal} from './vocab-core.mjs';
const host='https://api.dictionaryapi.dev/*';
const endpoint='https://api.dictionaryapi.dev/api/v2/entries/en/';
export function normalizeLookup(input){
 const w=normal(input);
 if(!/^[a-z][a-z'-]{0,39}$/.test(w))throw Error('请输入一个英文单词，例如 storage。');
 return w;
}
export function findStudyWord(input,cues,custom=new Map()){
 const form=normalizeLookup(input);
 const lex=new Map([...builtin,...[...custom].filter(([,gloss])=>gloss?.trim())]);
 const word=lemma(form,lex)??form;
 const props={word,gloss:lex.get(word)||''};
 const entries=extractCards(cues,new Map([[word,props.gloss],[form,props.gloss]]));
 const ex=entries.find(x=>x.key===form)||entries.find(x=>x.key===word);
 return {...props, example:ex?.example||'',seconds:ex?.seconds??null};
}
export function wordsAt(cues,time) {
 const matches=(Array.isArray(cues)?cues:[]).filter(c=>time>=c.startTime&&time<c.endTime)
   .flatMap(c=>String(c.text??'').match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)??[]);
 return [...new Set(matches.map(normal).filter(w=>w.length<=40))].slice(0,35);
}
export async function englishDefinitions(input,transport=fetch,signal){
 const url=endpoint+encodeURIComponent(normalizeLookup(input));
 const res=await transport(url,{redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal});
 if(res.status===404)return [];
 if(!res.ok||!res.body)throw Error('词典暂时没响应，请稍后再试。');
 const reader=res.body.getReader();
 let size=0, text='';
 const decoder=new TextDecoder();
 try{
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>128*1024)throw Error('词典响应过大。');
   text+=decoder.decode(value,{stream:true});
  }
  text+=decoder.decode();
 }finally{await reader.cancel().catch(()=>{});}
 const raw=JSON.parse(text);
 if(!Array.isArray(raw))return [];
 return raw.slice(0,4).flatMap(x=>(Array.isArray(x?.meanings)?x.meanings:[]).slice(0,8).flatMap(m=>
  (Array.isArray(m?.definitions)?m.definitions:[]).slice(0,4)
  .filter(d=>typeof d?.definition==='string'&&d.definition.trim())
  .map(d=>({pos:String(m.partOfSpeech??'').slice(0,40),definition:d.definition.slice(0,350),
    example:typeof d.example==='string'?d.example.slice(0,350):''})))).slice(0,4);
}
export function mountLookup({target,video,getCustom}){
 const make=(tag,text='')=>{const n=document.createElement(tag);n.textContent=text;return n;};
 const form=make('form'), label=make('label','随手查词'), input=make('input'), go=make('button','查词');
 const result=make('div'), talk=make('div'), network=make('p'), info=make('p'), remote=make('button','联网查英文释义');
 target.classList.add('ef-lookup');form.classList.add('efvocab-form');label.htmlFor='ef-lookup-word';
 input.id=label.htmlFor;input.placeholder='输入没听懂的词';input.required=true;input.autocomplete='off';input.spellcheck=false;input.lang='en';input.maxLength=40;input.type='search';go.type='submit';
 talk.classList.add('efvocab-actions'); remote.type='button';remote.className='secondary quiet';
 info.className='efvocab-meta';info.setAttribute('role','status');network.className='efvocab-meta';
 result.hidden=true; result.append(talk,remote,network);
 const pick=make('button','从当前字幕选词'), choices=make('div');pick.type='button';pick.className='secondary quiet';
 choices.className='efvocab-actions';
 form.append(input,go);target.append(label,form,pick,choices,info,result);
 let current=null, request;
 function render(entry){
  current=entry;
  const heading=make('strong',entry.word), gloss=make('p',entry.gloss||'本地词书没有收录。可查英文释义。');
  heading.lang='en';
  const children=[heading,gloss];
  if(entry.example){
   const sentence=make('p',entry.example);sentence.lang='en';sentence.className='efvocab-example';
   const sec=Math.floor(entry.seconds);
   const time=make('small','字幕原句 · '+Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0'));
   children.push(time,sentence);
  }
  talk.replaceChildren();
  for(const [locale,name] of [['en-GB','听英音'],['en-US','听美音']]){
   const b=make('button',name);b.type='button';b.className='secondary quiet';
   b.addEventListener('click',()=>{
    const voice=globalThis.speechSynthesis?.getVoices().find(v=>v.localService&&v.lang.replace('_','-').toLowerCase()===locale.toLowerCase());
    if(!voice){info.textContent='未安装 '+locale+' 的本机语音。';return;}
    if(!video.paused){info.textContent='请先暂停视频再听单词发音。';return;}
    const utterance=new SpeechSynthesisUtterance(entry.word);utterance.voice=voice;utterance.lang=locale;
    speechSynthesis.cancel();speechSynthesis.speak(utterance);
   });
   talk.append(b);
  }
  network.replaceChildren();
  result.replaceChildren(...children,talk,remote,network);result.hidden=false;
 }
 function query(value){
  request?.abort();info.textContent='';
  try {render(findStudyWord(value,video.efEnglishCues,getCustom()));}
  catch(err){current=null;result.hidden=true;info.textContent=err.message;}
 }
 form.addEventListener('submit',e=>{e.preventDefault();query(input.value);});
 pick.addEventListener('click',()=>{
  choices.replaceChildren();
  const words=wordsAt(video.efEnglishCues,video.currentTime);
  if(!words.length){info.textContent='当前没有英文字幕。可以暂停在有字幕的一句，或直接输入。';return;}
  info.textContent='';
  for(const word of words){
   const b=make('button',word);b.type='button';b.lang='en';b.className='secondary quiet';
   b.addEventListener('click',()=>{input.value=word;query(word);});
   choices.append(b);
  }
 });
 remote.addEventListener('click',async()=>{
  const now=current;
  if(!now)return;
  request?.abort();const ctrl=new AbortController();request=ctrl;
  try{
   const permission=chrome.permissions.request({origins:[host]});
   if(!await permission){info.textContent='未授权，仅使用本地词书。';return;}
   if(ctrl.signal.aborted || now!==current)return;
   info.textContent='正在查英文释义…';
   const timeout=setTimeout(()=>ctrl.abort('timeout'),12000);
   let defs;
   try{defs=await englishDefinitions(now.word,fetch,ctrl.signal);}
   finally{clearTimeout(timeout);}
   if(now!==current||ctrl.signal.aborted)return;
   info.textContent=defs.length?'':'在线词典没有找到这个词。';
   const ul=make('ul');
   for(const d of defs){const li=make('li',(d.pos?d.pos+' · ':'')+d.definition);li.lang='en';
    if(d.example){const ex=make('p',d.example);ex.className='efvocab-example';li.append(ex);}
    ul.append(li);
   }
   network.replaceChildren(ul);
  }catch(err){if(now===current && request===ctrl)info.textContent='在线词典暂不可用，本地结果保留。';}
 });
 video.addEventListener('ef-captionchange',()=>{
  choices.replaceChildren();
  if(!current)return;
  request?.abort();info.textContent='';render(findStudyWord(current.word,video.efEnglishCues,getCustom()));
 });
 const note=make('p','默认在本机查，点「联网查英文释义」只发送当前单词。');note.className='efvocab-meta';target.append(note);
}
