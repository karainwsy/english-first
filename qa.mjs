import {
  QA_PRESETS, MAX_LOCAL_TRANSCRIPT_BYTES, endpointFor, validConfig, prepareTranscript, testConnection, generateQuestions, gradeAnswer,
} from './qa-client.mjs';
import {localGet,localSet} from './local.mjs';

const PREFS='englishFirstQAConfig';
const EPHEMERAL='englishFirstQAKey';
const PRIVATE_KEY='qa:rememberedKey';
const dom=(tag, text='', className='')=>{
  const element=document.createElement(tag);
  if (text) element.textContent=text;
  if (className) element.className=className;
  return element;
};
const button=(label,fn,cls='secondary')=>{
  const el=dom('button',label,cls);
  el.type='button'; el.addEventListener('click',fn); return el;
};
const roleStatus=()=>{
  const el=dom('p','','hint ef-qa-status');
  el.setAttribute('role','status');return el;
};
const clock=seconds=>{
  const n=Math.floor(seconds);
  return `${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`;
};

export function mountVideoQA({video,panel,settings}) {
  const settingsBox=dom('div','','ef-qa-config');
  const label=(name,input)=>{
    const l=dom('label',name,'field');
    l.append(input); return l;
  };
  const preset=dom('select');
  for (const [value,title] of [['','自定义'],['openai','OpenAI'],['deepseek','DeepSeek'],['ollama','本机 Ollama']]) {
    const o=dom('option',title); o.value=value; preset.append(o);
  }
  const base=dom('input'), model=dom('input'), secret=dom('input'), remember=dom('input'), consent=dom('input');
  base.type='url';base.maxLength=500;base.placeholder=QA_PRESETS.openai.base;base.autocomplete='off';
  model.type='text';model.maxLength=140;model.placeholder='例如 deepseek-chat';model.autocomplete='off';
  secret.type='password';secret.maxLength=1200;secret.autocomplete='new-password';secret.spellcheck=false;
  remember.type=consent.type='checkbox';
  const check=(input,text)=>{const l=dom('label','','check ef-qa-check');l.append(input,document.createTextNode(text));return l;};
  const configStatus=roleStatus();
  const localHelp=dom('p','','hint');
  localHelp.hidden=true;
  localHelp.append(document.createTextNode('Ollama 模型名须与本机已安装模型一致。如果服务阻止来源，只将这一扩展加入 OLLAMA_ORIGINS：'),
    dom('code','chrome-extension://'+chrome.runtime.id),document.createTextNode('。'));
  const consentLabel=check(consent,'我同意：点击出题或批改时，把当前视频的英文字幕及我主动提交的答案发给上面配置的模型服务。');
  const classButtons='ef-qa-actions';
  const actions=dom('div','',classButtons);
  const saveButton=button('保存设置',()=>save().catch(reportStorage));
  const testButton=button('测试连接',()=>verify());
  const clearButton=button('清除 API Key',()=>clearKey().catch(reportStorage));
  actions.append(saveButton,testButton,clearButton);
  settingsBox.append(
    dom('p','按需自带模型。云服务可能收费；本机 Ollama 可留空 API Key。测试连接只发一条测试消息。','hint'),
    label('服务预设',preset), label('Base URL',base), label('Model',model), label('API Key',secret),
    check(remember,'在本机记住密钥（不勾选则仅保留到关闭浏览器）'),
    consentLabel, localHelp, actions, configStatus,
  );
  settings.append(settingsBox);

  const title=dom('h2','视频问答'), note=dom('p','','hint'), feedback=roleStatus(), list=dom('div','','ef-qa-results');
  const start=button('开始问答',()=>generate(),'primary');
  const goSettings=button('打开 AI 设置',()=>{
    const advanced=settings.closest('details'); if(advanced) advanced.open=true;
    settings.scrollIntoView({block:'start',behavior:'smooth'});base.focus({preventScroll:true});
  });
  const panelActions=dom('div','',classButtons);panelActions.append(start,goSettings);
  panel.classList.add('ef-qa');
  panel.append(title,note,panelActions,feedback,list);
  let initialized=false, pending=null, storageBusy=false, lesson=null, questions=[], answers=[], grades=[], completed=false;
  let testPending=null;

  const currentFields=()=>({base:base.value,model:model.value,key:secret.value});
  const say=text=>{feedback.textContent=text;};
  const sayConfig=text=>{configStatus.textContent=text;};
  const reportStorage=()=>sayConfig('设置未能保存。请重试；不影响播放器。');

  function renderBanner() {
    let good=false, local=false;
    try { const config=validConfig(currentFields()); good=true;local=config.local; } catch {}
    localHelp.hidden=!local;
    const hasCaptions=(lesson?.transcript?.rows.length ?? 0)>1;
    note.textContent=!hasCaptions ?
      '加载带英文字幕的视频后可出题。未开启 AI 也能继续听力和学词。' : !good ?
      '先填模型设置并测试连接。问答不会影响听力解锁。' :
      completed ? '视频已播完。根据本片回答 2–3 个小问题。' : '根据本片英文字幕出 2–3 道题。也可以边听边做。';
    const allowed=initialized && good && consent.checked;
    start.disabled=!hasCaptions||!allowed||Boolean(pending);
    start.textContent=questions.length?'重新出题':'开始问答';
    testButton.disabled=!initialized||Boolean(testPending);
    saveButton.disabled=!initialized||storageBusy;
    clearButton.disabled=!initialized||storageBusy;
    goSettings.hidden=allowed;
    if (hasCaptions && good && !consent.checked)
      note.textContent='在 AI 设置中勾选授权后，才会发送本片英文字幕及你提交的答案。';
    if ((local?lesson?.localTranscript:lesson?.transcript)?.sampled && hasCaptions && allowed)
      note.textContent+=' 本片字幕较长，将分段抽取；证据仅限所发送字幕。';
    for (const btn of list.querySelectorAll('.ef-qa-submit')) btn.disabled=!allowed||Boolean(pending);
  }
  function updateResult(box, result) {
    box.replaceChildren();
    if (!result) return;
    const titles={correct:'理解正确',partial:'理解部分正确',incorrect:'理解有偏差',unsupported:'字幕不足以判断'};
    box.append(dom('strong',titles[result.verdict]),dom('p',result.feedback));
    if (result.evidence.length) {
      const evidence=dom('ul','','ef-qa-evidence');
      for (const cue of result.evidence) {
        const li=dom('li');
        li.append(dom('span','['+clock(cue.seconds)+'] '),dom('q',cue.text));
        evidence.append(li);
      }
      box.append(evidence);
    } else box.append(dom('p','这次没有可核实的字幕原句。','hint'));
    if (result.polished) {
      const suggested=dom('p');
      const english=dom('span',result.polished);english.lang='en';
      suggested.append(dom('strong','英语表达参考：'),english);box.append(suggested);
    }
  }
  function renderQuestions(){
    const cards=questions.map((q,i)=>{
      const card=dom('section','','ef-qa-question');
      const kind={detail:'细节理解',main:'主旨',open:'开放题'}[q.kind];
      const h=dom('h3',`${i+1}. ${q.prompt}`);
      h.lang='en';
      const form=dom('form','','ef-qa-answer');
      const answer=dom('textarea');
      answer.lang='en';answer.rows=3;answer.maxLength=1500;answer.required=true;
      answer.value=answers[i]??'';answer.placeholder='Write your answer in English…';
      const submit=dom('button','提交批改','secondary ef-qa-submit');submit.type='submit';
      const box=dom('div','','ef-qa-grade');box.setAttribute('aria-live','polite');
      form.append(label('我的英文回答',answer),submit);
      form.addEventListener('submit',event=>{event.preventDefault();void grade(i,answer.value,box);});
      answer.addEventListener('input',()=>{
        answers[i]=answer.value;
        if (grades[i]) { grades[i]=null;updateResult(box,null); }
      });
      updateResult(box,grades[i]);
      card.append(dom('p',kind,'hint'),h,form,box);return card;
    });
    list.replaceChildren(...cards);renderBanner();
  }

  async function allowed(config) {
    try {
      // Call chrome.permissions.request directly from the user gesture. Do not await
      // a lookup (for example permissions.contains) before requesting.
      const granted=await chrome.permissions.request({origins:[config.permission]});
      if (!granted) throw new Error('未授予这个模型站点的访问权限。没有发送内容。');
    } catch (error) {
      if (error?.message?.startsWith('未授予')) throw error;
      throw new Error('无法申请模型站点权限，请检查扩展权限或更换 Base URL。');
    }
  }
  async function run(task,onStart,onResult) {
    if (!lesson || pending) return;
    let config;
    try {
      config=validConfig(currentFields());
      if (!consent.checked) throw new Error('请先在 AI 设置中同意发送字幕与答案。');
    } catch (err) {say(err.message);return;}
    const current=lesson;
    const controller=new AbortController();
    pending=controller;
    onStart();
    renderBanner();
    try {
      await allowed(config);
      if (lesson!==current||controller.signal.aborted) return;
      const result=await task(config,config.local?current.localTranscript:current.transcript,{signal:controller.signal});
      if (lesson===current&&!controller.signal.aborted) onResult(result);
    } catch(err) {
      if (!controller.signal.aborted && lesson===current) say(err.message);
    } finally {
      if (pending===controller) {pending=null; renderBanner();}
    }
  }

  function generate() {
    return run(generateQuestions,()=>say('正在根据本片英文字幕出题…'),result=>{
      questions=result;answers=[];grades=[];renderQuestions();
      say('题目已就绪。用英语回答，再查看判定和字幕证据。');
    });
  }
  function grade(i,draft,box) {
    const answer=draft.trim();
    if (!answer) {say('请先用英语作答。');return;}
    const question=questions[i];
    answers[i]=draft;
    return run((config,transcript,opts)=>gradeAnswer(config,question,answer,transcript,opts),()=>say(`正在批改第 ${i+1} 题…`),result=>{
      if (answers[i]?.trim()!==answer || question!==questions[i]) {
        say('答案已修改。请重新提交现在的答案。');return;
      }
      grades[i]=result;updateResult(box,result);say(`第 ${i+1} 题已批改。`);
    });
  }
  async function verify() {
    if (testPending) return;
    let config;
    try { config=validConfig(currentFields()); }
    catch (err) {sayConfig(err.message);return;}
    const controller=new AbortController();
    testPending=controller;sayConfig('正在发送一条连接测试消息…');renderBanner();
    try {
      await allowed(config);
      if (!controller.signal.aborted) await testConnection(config,{signal:controller.signal});
      if (!controller.signal.aborted) sayConfig('连接成功。没有发送字幕或学习答案。');
    } catch(err) {
      if (!controller.signal.aborted) sayConfig(err.message);
    } finally {
      if (testPending===controller) {testPending=null;renderBanner();}
    }
  }
  function invalidate(){
    if (pending) {pending.abort();pending=null;}
    if (testPending) {testPending.abort();testPending=null;}
    say('');sayConfig('');renderBanner();
  }
  const readSession=async()=> (await chrome.storage.session?.get(EPHEMERAL))?.[EPHEMERAL];
  async function writeKey(config, keep) {
    // A remembered credential is only in the extension-origin IndexedDB; it is
    // never synced or placed in storage.local (which content scripts could read).
    await localSet(PRIVATE_KEY,keep&&config.key?{endpoint:config.url,key:config.key}:null);
    const s=chrome.storage.session;
    if (s) {
      if(!keep&&config.key) await s.set({[EPHEMERAL]:{endpoint:config.url,key:config.key}});
      else await s.remove(EPHEMERAL);
    }
  }
  async function save() {
    if(storageBusy)return;
    let config;
    try{config=validConfig(currentFields());}catch(err){sayConfig(err.message);return;}
    const keep=remember.checked;
    storageBusy=true;renderBanner();
    try {
      await writeKey(config,keep);
      await chrome.storage.local.set({[PREFS]:{base:config.base,model:config.model,remember:keep}});
      sayConfig(keep ? '已保存设置。密钥仅记在本机。' : '已保存设置。密钥不写入本地文件，关闭浏览器后需重新填写。');
    } finally {storageBusy=false;renderBanner();}
  }
  async function clearKey() {
    if(storageBusy)return;
    invalidate();secret.value='';remember.checked=false;consent.checked=false;
    storageBusy=true;renderBanner();
    try {
      await writeKey({key:''},false);
      sayConfig('已清除密钥。没有删除其他学习记录。');
    } finally {storageBusy=false;renderBanner();}
  }
  preset.addEventListener('change',()=>{
    const p=Object.hasOwn(QA_PRESETS,preset.value)?QA_PRESETS[preset.value]:null;
    if(p){base.value=p.base;model.value=p.model;}
    secret.value='';consent.checked=false;invalidate();
  });
  base.addEventListener('input',()=>{preset.value='';secret.value='';consent.checked=false;invalidate();});
  model.addEventListener('input',()=>{consent.checked=false;invalidate();});
  secret.addEventListener('input',()=>{consent.checked=false;invalidate();});
  consent.addEventListener('change',invalidate);
  video.addEventListener('ended',()=>{if(!video.efPracticeActive){completed=true;renderBanner();}});
  window.addEventListener('pagehide',()=>{pending?.abort();testPending?.abort();});

  for (const control of [preset,base,model,secret,remember,consent]) control.disabled=true;
  renderBanner();
  (async()=>{
    const p=(await chrome.storage.local.get(PREFS))[PREFS];
    if (!p||typeof p.base!=='string'||typeof p.model!=='string') return;
    const ep=endpointFor(p.base);
    base.value=p.base;model.value=p.model;
    const [local,temporary]=await Promise.all([localGet(PRIVATE_KEY),readSession()]);
    const key=local?.endpoint===ep.url?local:temporary?.endpoint===ep.url?temporary:null;
    if (key&&typeof key.key==='string') secret.value=key.key;
    remember.checked=Boolean(key&&local===key);
    preset.value=Object.entries(QA_PRESETS).find(([,item])=>item.base===p.base&&item.model===p.model)?.[0]??'';
  })().catch(()=>{}).finally(()=>{
    initialized=true;
    for (const control of [preset,base,model,secret,remember,consent]) control.disabled=false;
    renderBanner();
  });

  return {setLesson({id,title:lessonTitle,cues}={}){
    const transcript=prepareTranscript(cues);
    const signature=JSON.stringify([id,transcript]);
    if (lesson?.signature===signature)return;
    if (pending) {pending.abort();pending=null;}
    lesson=id?{signature,title:lessonTitle,transcript,localTranscript:prepareTranscript(cues,MAX_LOCAL_TRANSCRIPT_BYTES)}:null;
    questions=[];answers=[];grades=[];completed=false;
    say('');renderQuestions();
  }};
}
