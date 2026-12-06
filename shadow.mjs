const RECORD_LIMIT_MS=30_000;
const MAX_AUDIO_BYTES=8*1024*1024;

export function usableShadowCues(cues){
  if(!Array.isArray(cues))return [];
  return cues.slice(0,10000).filter(c=>c && Number.isFinite(c.startTime) && c.startTime>=0 &&
    Number.isFinite(c.endTime) && c.endTime>c.startTime && typeof c.text==="string" && c.text.trim())
    .map(({startTime,endTime,text})=>({startTime,endTime,text:text.trim()}))
    .sort((a,b)=>a.startTime-b.startTime||a.endTime-b.endTime);
}

export function shadowCueIndex(cues,t){
  if(!cues.length)return -1;
  const at=Number.isFinite(t)?Math.max(0,t):0;
  const active=cues.findIndex(c=>c.startTime<=at&&at<c.endTime);
  if(active>=0)return active;
  let best=0, gap=Infinity;
  for(let i=0;i<cues.length;i++){
    const c=cues[i], delta=Math.min(Math.abs(c.startTime-at),Math.abs(c.endTime-at));
    if(delta<gap){gap=delta;best=i;}
  }
  return best;
}

export function shadowWaitMs(cue, setting, seconds){
  if(setting==="fixed"){
    const n=Number(seconds);
    return Math.round((Number.isFinite(n)?Math.max(0.5,Math.min(30,n)):3)*1000);
  }
  const length=cue?.endTime-cue?.startTime;
  return Math.round((Number.isFinite(length)?Math.max(0.5,Math.min(30,length*1.2)):3)*1000);
}

export function mountShadow({video,controls,panel}){
  if(!video||!controls||!panel)return {setCues(){}};
  const el=(name,text,cls)=>{
    const n=document.createElement(name);
    if(text)n.textContent=text;
    if(cls)n.className=cls;
    return n;
  };
  const button=(label,click)=>{
    const b=el("button",label,"secondary");b.type="button";b.addEventListener("click",click);return b;
  };
  const select=(choices)=>{
    const s=el("select");
    for(const [v,t] of choices){const o=el("option",t);o.value=v;s.append(o);}
    return s;
  };
  let cues=[], index=-1, enabled=false, running=null, gapTimer=0, loopFrame=0, playbackGeneration=0;
  let stream=null, recorder=null, recordTimer=0, capturePending=false, captureGeneration=0;
  let audioURL=null, recordingIndex=-1, compareNext="mine", resume=null;
  const toggle=button("跟读模式",()=>setEnabled(!enabled));
  toggle.hidden=true;
  toggle.setAttribute("aria-pressed","false");
  controls.append(toggle);
  const original=button("听这句原声",()=>playCue("once"));
  const previous=button("上一句",()=>move(-1));
  const next=button("下一句",()=>move(1));
  const useCurrent=button("选当前句",()=>{
    stopDrill();pauseVideo();
    selectCue(shadowCueIndex(cues,video.currentTime));
  });
  const start=button("开始跟读练习",()=>playCue("drill"));
  const stop=button("停止练习",()=>stopPractice("练习已暂停。"));
  const record=button("录下我的跟读",()=>{if(recorder)stopCapture(true);else void beginCapture();});
  const mine=button("听我的录音",()=>void playMine());
  const compare=button("对比：听录音",()=>{
    if(compareNext==="mine"){compareNext="original";void playMine();}
    else{compareNext="mine";playCue("once");}
    render();
  });
  const discard=button("删除录音",()=>{clearRecording();render();say("本句录音已删除。");});
  const behavior=select([["loop","停顿后重播本句"],["next","停顿后进入下一句"]]);
  const gapMode=select([["ratio","按原句时长 × 1.2"],["fixed","固定秒数"]]);
  const gapSeconds=el("input");Object.assign(gapSeconds,{type:"number",min:"0.5",max:"30",step:"0.5",value:"3",disabled:true});
  gapSeconds.setAttribute("aria-label","停顿秒数");
  gapMode.addEventListener("change",()=>{gapSeconds.disabled=gapMode.value!=="fixed";});
  const gapLabel=el("label","句末停顿 ","ef-shadow-gap");gapLabel.append(gapMode,gapSeconds);
  const behaviorLabel=el("label","停顿后 ");behaviorLabel.append(behavior);
  const info=el("p","","ef-shadow-line");info.lang="en";
  const location=el("span","","hint");
  const status=el("p","","ef-shadow-status");status.setAttribute("role","status");
  const help=el("p","跟读不计入十分钟。录音最多 30 秒，只留在此页内存；换句、退出或刷新即删除。","hint");
  const audio=el("audio");audio.controls=true;audio.hidden=true;audio.preload="none";
  const row=(...nodes)=>{const d=el("div","","ef-shadow-row");d.append(...nodes);return d;};
  panel.hidden=true;
  panel.classList.add("ef-shadow-panel");
  panel.replaceChildren(el("h3","单句跟读"),help,row(useCurrent,previous,next,location),info,
    row(behaviorLabel,gapLabel),row(start,stop,original),row(record,mine,compare,discard),audio,status);

  const say=s=>{status.textContent=s;};
  const pauseVideo=()=>{if(!video.paused)video.pause();};
  function notifyActive(value){
    if(video.efPracticeActive===value)return;
    video.efPracticeActive=value;
    video.dispatchEvent(new Event("ef-practicechange"));
  }
  function clearRecording(){
    audio.pause();audio.removeAttribute("src");audio.load();audio.hidden=true;
    if(audioURL)URL.revokeObjectURL(audioURL);
    audioURL=null;recordingIndex=-1;compareNext="mine";
  }
  function render(){
    toggle.hidden=!cues.length;toggle.setAttribute("aria-pressed",String(enabled));
    toggle.textContent=enabled?"退出跟读":"跟读模式";panel.hidden=!enabled;
    const cue=cues[index];
    info.textContent=cue?.text??"";
    location.textContent=cue?"第 "+(index+1)+" / "+cues.length+" 句 · "+stamp(cue.startTime):"";
    previous.disabled=index<=0;next.disabled=index<0||index>=cues.length-1;
    start.disabled=original.disabled=!cue||capturePending||Boolean(recorder);
    stop.disabled=!running&&!gapTimer&&audio.paused;
    record.disabled=!cue||capturePending||Boolean(recorder&&recorder.state==="inactive");
    record.textContent=recorder?"停止录音":capturePending?"等待麦克风授权…":"录下我的跟读";
    mine.disabled=compare.disabled=discard.disabled=!audioURL||index!==recordingIndex||capturePending||Boolean(recorder);
    compare.textContent=compareNext==="mine"?"对比：听录音":"对比：听原声";
  }
  function stamp(t){const sec=Math.floor(t);return Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0");}
  function selectCue(i){
    if(i===index){render();return;}
    stopCapture(false);clearRecording();index=i;render();
  }
  function move(delta){
    if(!enabled||index<0)return;
    stopPractice("");selectCue(Math.max(0,Math.min(cues.length-1,index+delta)));
  }
  function setEnabled(on){
    if(on&&!cues.length)return;
    if(Boolean(on)===enabled)return;
    if(on){
      resume={source:video.currentSrc||video.src,position:video.currentTime};
      enabled=true;notifyActive(true);pauseVideo();
      selectCue(shadowCueIndex(cues, video.currentTime));
      say("先听原声，再跟读；需要时可录音对照。");
    }else{
      stopPractice("");stopCapture(false);clearRecording();
      if(resume?.source && (video.currentSrc||video.src)===resume.source && Number.isFinite(resume.position)){
        try{video.currentTime=resume.position;}catch{}
      }
      resume=null;enabled=false;index=-1;notifyActive(false);
    }
    render();
  }
  function stopDrill(){
    running=null;playbackGeneration++;
    clearTimeout(gapTimer);gapTimer=0;cancelAnimationFrame(loopFrame);loopFrame=0;
  }
  function stopPractice(message){
    stopDrill();pauseVideo();audio.pause();if(message)say(message);render();
  }
  function playCue(kind){
    if(!enabled||!cues[index]||capturePending||recorder)return;
    stopPractice("");
    const cue=cues[index], generation=playbackGeneration;
    try{video.currentTime=cue.startTime;}
    catch{say("当前视频不能定位到这一句。");return;}
    running=kind;
    say(kind==="once"?"正在播放本句原声…":"正在听原声，句末会停下来给你跟读。");
    video.play().then(()=>tick(generation)).catch(()=>{
      if(generation!==playbackGeneration)return;
      stopDrill();say("无法自动继续播放，请点「开始跟读练习」重试。");render();
    });
    render();
  }
  function tick(generation){
    if(!enabled||!running||generation!==playbackGeneration)return;
    if(advanceAtBoundary())return;
    loopFrame=requestAnimationFrame(()=>tick(generation));
  }
  function advanceAtBoundary(){
    if(!enabled||!running)return false;
    const cue=cues[index];
    if(video.seeking||(!video.ended&&video.currentTime<cue.endTime))return false;
    const kind=running;
    stopDrill();pauseVideo();
    if(kind==="once"){say("本句原声播完。现在可以录音或与已录内容对比。");render();return true;}
    const ms=shadowWaitMs(cue,gapMode.value,gapSeconds.value);
    say("轮到你跟读 · 停顿 "+(ms/1000).toFixed(1)+" 秒");
    gapTimer=setTimeout(()=>{
      gapTimer=0;
      if(!enabled||capturePending||recorder){render();return;}
      if(behavior.value==="next"){
        if(index>=cues.length-1){say("已经练到最后一句。");render();return;}
        selectCue(index+1);
      }
      playCue("drill");
    },ms);
    render();return true;
  }

  function closeStream(){
    if(stream)for(const track of stream.getTracks())track.stop();
    stream=null;
  }
  function stopCapture(keep){
    clearTimeout(recordTimer);recordTimer=0;
    if(capturePending){capturePending=false;captureGeneration++;}
    const active=recorder;
    if(active&&active.state!=="inactive"&&keep){
      try{active.stop();render();return;}catch{}
    }
    if(active&&!keep)captureGeneration++;
    recorder=null;
    if(active?.state==="recording"||active?.state==="paused"){try{active.stop();}catch{}}
    closeStream();render();
  }
  async function beginCapture(){
    if(!enabled||!cues[index]||recorder||capturePending)return;
    if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder!=="function"){
      say("此浏览器环境不支持录音。请在浏览器中直接打开扩展页。");return;
    }
    stopPractice("");clearRecording();
    const generation=++captureGeneration, at=index;
    capturePending=true;render();say("等待麦克风授权，只会在这次录音中使用麦克风。");
    try{
      const received=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      if(generation!==captureGeneration||!enabled||at!==index||document.hidden){
        for(const track of received.getTracks())track.stop();
        if(generation===captureGeneration){capturePending=false;render();}return;
      }
      stream=received;capturePending=false;
      const active=new MediaRecorder(received);recorder=active;
      let size=0, tooLarge=false;
      const parts=[];
      active.ondataavailable=e=>{
        if(generation!==captureGeneration||!e.data?.size||tooLarge)return;
        size+=e.data.size;
        if(size>MAX_AUDIO_BYTES){tooLarge=true;stopCapture(true);return;}
        parts.push(e.data);
      };
      active.onerror=()=>{
        if(generation!==captureGeneration)return;
        stopCapture(false);say("录音失败，请检查麦克风后重试。");
      };
      active.onstop=()=>{
        if(generation!==captureGeneration)return;
        clearTimeout(recordTimer);recordTimer=0;recorder=null;closeStream();
        if(!enabled||at!==index){render();return;}
        if(!parts.length||tooLarge){say(tooLarge?"录音超过大小限制，未保留。":"没有录到声音，请再试一次。");render();return;}
        const f=new Blob(parts,{type:active.mimeType||parts[0].type});
        audioURL=URL.createObjectURL(f);recordingIndex=at;compareNext="mine";
        audio.src=audioURL;audio.hidden=false;
        say("录好了。可交替听原声和自己的录音。");render();
      };
      active.start(250);recordTimer=setTimeout(()=>stopCapture(true),RECORD_LIMIT_MS);
      say("正在录音… 说完点「停止录音」。");render();
    }catch(e){
      if(generation!==captureGeneration)return;
      stopCapture(false);
      say(e?.name==="NotAllowedError"?"未获麦克风权限；仍可使用单句循环。":"录音未能开始，请检查本机是否有可用麦克风。");
    }
  }
  async function playMine(){
    if(!enabled||!audioURL||index!==recordingIndex||capturePending||recorder)return;
    stopPractice("");
    try{audio.currentTime=0;await audio.play();if(enabled)say("正在播放我的录音…");}
    catch{if(enabled)say("录音未能播放。");}
    render();
  }

  // Native audio controls are still part of practice and must stop any video loop.
  audio.addEventListener("play",()=>{stopDrill();pauseVideo();render();});
  audio.addEventListener("pause",render);
  audio.addEventListener("ended",render);
  video.addEventListener("timeupdate",advanceAtBoundary);
  video.addEventListener("ended",advanceAtBoundary);
  video.addEventListener("play",()=>{
    if(enabled&&(recorder||capturePending||!audio.paused))pauseVideo();
  });
  video.addEventListener("pause",()=>{
    if(enabled&&running&&video.paused&&!video.seeking&&!advanceAtBoundary()){stopDrill();render();}
  });
  window.addEventListener("pagehide",()=>setEnabled(false));
  document.addEventListener("visibilitychange",()=>{
    if(!document.hidden||!enabled)return;
    stopPractice("切到其他页面，已暂停跟读。");
    stopCapture(false);
  });
  render();
  return {setCues(nextCues){
    setEnabled(false);
    cues=usableShadowCues(nextCues);render();
  }};
}
