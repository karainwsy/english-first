const han = /\p{Script=Han}/u;
const latin = /[A-Za-z]/;
const timestamp = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)[,.](\d{3})$/;
const timeLine = /^(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/;
const entities = {amp:'&',lt:'<',gt:'>',apos:"'",quot:'"',nbsp:' ',lrm:'',rlm:''};

function seconds(value) {
  const m=value.match(timestamp);
  return m ? Number(m[1]||0)*3600 + Number(m[2])*60 + Number(m[3]) + Number(m[4])/1000 : NaN;
}
function clean(text) {
  return text.replace(/<[^>]*>|\{\\[^}]*\}/g,'')
    .replace(/&(amp|lt|gt|apos|quot|nbsp|lrm|rlm);/gi,(_,name)=>entities[name.toLowerCase()]).trim();
}
function parseTrack(text, name) {
  if (typeof text!=='string') throw new Error(name+'必须是字幕文本。');
  if (!text.trim()) return [];
  if (text.length>2*1024*1024) throw new Error(name+'文件过大（最多约 2 MB）。');
  const normalized=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();
  const result=[];
  for (const block of normalized.split(/\n[ \t]*\n+/)) {
    const lines=block.trim().split('\n');
    if (/^(NOTE(?:\s|$)|STYLE\s*$|REGION\s*$)/.test(lines[0])) continue;
    if (/^WEBVTT(?:\s|$)/.test(lines[0])) lines.shift();
    const at=lines.findIndex(line=>timeLine.test(line.trim()));
    if (at<0) continue;
    const [,s,e]=lines[at].trim().match(timeLine);
    const startTime=seconds(s),endTime=seconds(e);
    if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime<=startTime) continue;
    const value=lines.slice(at+1).flatMap(line=>line.split(/<br\s*\/?\s*>|<\/lang>\s*(?=<lang\s)/gi)).map(clean).filter(Boolean);
    if (value.length) result.push({startTime,endTime,lines:value});
    if (result.length>12000) throw new Error(name+'时间段过多（最多 12000 条）。');
  }
  if (!result.length) throw new Error(name+'没有可识别的时间码或正文。请选择 UTF-8 的 SRT 或 VTT。');
  return result.sort((a,b)=>a.startTime-b.startTime||a.endTime-b.endTime);
}
function splitLine(line) {
  if (!han.test(line)) return [line,''];
  if (!latin.test(line)) return ['',line];
  // Tag-free bilingual tracks normally use one line per language. Also support
  // "//", " | " and a clearly delimited English sentence + Chinese sentence.
  const pieces=line.split(/\s*(?:\/\/|\s\|\s|\t+)\s*/);
  if (pieces.length===2 && han.test(pieces[0])!==han.test(pieces[1])) {
    return han.test(pieces[0]) ? [pieces[1],pieces[0]] : [pieces[0],pieces[1]];
  }
  const mixed=line.match(/^(.+?[.!?])\s*([\p{Script=Han}「『“（][\s\S]+)$/u);
  if (mixed && !han.test(mixed[1]) && /[A-Za-z]+\s+[A-Za-z]/.test(mixed[1]) && han.test(mixed[2])) return [mixed[1],mixed[2]];
  // Keep names and acronyms embedded in a Chinese sentence with that sentence.
  return ['',line];
}
function stamp(n) {
  const ms=Math.round(n*1000);
  return String(Math.floor(ms/3600000)).padStart(2,'0')+':'+
    String(Math.floor(ms/60000)%60).padStart(2,'0')+':'+
    String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
}
function toEnglishVtt(cues) {
  return cues.length ? 'WEBVTT\n\n'+cues.map(({startTime,endTime,text})=>
    stamp(startTime)+' --> '+stamp(endTime)+'\n'+text.replace(/[&<>]/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[x]))
  ).join('\n\n')+'\n' : '';
}
export function decodeSubtitles(englishOrBilingualText='', separateChineseText='') {
  const english=[], embedded=[];
  for (const {startTime,endTime,lines} of parseTrack(englishOrBilingualText,'原文字幕')) {
    const en=[],zh=[];
    for (const line of lines) {
      const [a,b]=splitLine(line);
      if (a) en.push(a);
      if (b) zh.push(b);
    }
    if (en.length) english.push({startTime,endTime,text:en.join('\n')});
    if (zh.length) embedded.push({startTime,endTime,text:zh.join('\n')});
  }
  const independent=parseTrack(separateChineseText,'中文字幕');
  const chinese=independent.length ? independent.map(({startTime,endTime,lines})=>({startTime,endTime,text:lines.join('\n')})) : embedded;
  return {englishVtt:toEnglishVtt(english),english,chinese};
}
export function timedCueText(cues,maxEnds,time) {
  let lo=0,hi=cues.length;
  while(lo<hi) {
    const mid=(lo+hi)>>>1;
    if(cues[mid].startTime<=time) lo=mid+1;
    else hi=mid;
  }
  const active=[];
  for(let i=lo-1;i>=0 && maxEnds[i]>time;i--) if(cues[i].endTime>time) active.push(cues[i].text);
  return [...new Set(active.reverse())].join('\n');
}
export function cueMaxEnds(cues) {
  let max=-Infinity;
  return cues.map(c=>max=Math.max(max,c.endTime));
}
export function mountChineseCaptions({video,controls,display,hint,onModeChange}) {
  const doc=controls.ownerDocument, win=doc.defaultView;
  const panel=doc.createElement('div');panel.className='ef-chinese-controls';panel.hidden=true;
  const label=doc.createElement('label');label.textContent='中文字幕 ';
  const select=doc.createElement('select');
  for (const [value,text] of [['hidden','隐藏'],['peek','偷看'],['always','常驻双语']]) {
    const option=doc.createElement('option');option.value=value;option.textContent=text;select.append(option);
  }
  const peek=doc.createElement('button');
  peek.type='button';peek.className='secondary';peek.hidden=true;
  peek.textContent='看这一句（按住 C）';
  peek.title='悬停、按住此按钮或按住 C 临时看中文；键盘也可用空格或回车';
  label.append(select);panel.append(label,peek);controls.append(panel);
  let cues=[],maxEnds=[],held=false,hover=false,pointer=false,buttonKey=false;
  let showing='';
  function paint() {
    const visible=select.value==='always'||(select.value==='peek'&&(held||hover||pointer||buttonKey));
    const text=visible ? timedCueText(cues,maxEnds,video.currentTime) : '';
    if (text!==showing) {
      display.textContent=text;
      showing=text;
    }
    display.hidden=!text;
  }
  function clearPeek() {held=hover=pointer=buttonKey=false;paint();}
  function setCues(rows) {
    cues=Array.isArray(rows) ? rows : [];
    maxEnds=cueMaxEnds(cues);panel.hidden=!cues.length;
    if(!cues.length){select.value='hidden';peek.hidden=true;}
    if (hint) {
      hint.hidden=Boolean(cues.length);
      hint.textContent=cues.length?'':'当前没有中文字幕。可以在「素材与字幕」导入中文轨或双语字幕。';
    }
    clearPeek();
  }
  setCues([]);
  select.addEventListener('change',()=>{
    peek.hidden=select.value!=='peek';
    onModeChange?.(select.value);
    clearPeek();
  });
  peek.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'){hover=true;paint();}});
  peek.addEventListener('pointerleave',()=>{hover=false;paint();});
  peek.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    pointer=true;peek.setPointerCapture?.(e.pointerId);paint();
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture']) peek.addEventListener(event,()=>{pointer=false;paint();});
  peek.addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();buttonKey=true;paint();}});
  peek.addEventListener('keyup',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();buttonKey=false;paint();}});
  peek.addEventListener('blur',()=>{buttonKey=false;paint();});
  const editor=e=>e.composedPath().some(n=>n?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(n?.tagName||''));
  win.addEventListener('keydown',e=>{
    if(!cues.length||select.value!=='peek'||e.key.toLowerCase()!=='c'||e.ctrlKey||e.altKey||e.metaKey||editor(e))return;
    e.preventDefault();held=true;paint();
  });
  win.addEventListener('keyup',e=>{if(e.key.toLowerCase()==='c'&&held){held=false;paint();}});
  win.addEventListener('blur',clearPeek);
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)clearPeek();});
  for(const event of ['timeupdate','seeked','loadedmetadata','pause'])video.addEventListener(event,paint);
  video.addEventListener('emptied',()=>{clearPeek();display.hidden=true;});
  return {setCues};
}
