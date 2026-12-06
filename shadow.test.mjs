import test from "node:test";
import assert from "node:assert/strict";
import {shadowCueIndex,shadowWaitMs,usableShadowCues} from "./shadow.mjs";

const cues=[{startTime:2,endTime:3,text:" First. "},{startTime:6,endTime:8,text:"Second."}];
test("shadow mode ignores malformed cues, trims text and sorts chronologically",()=>{
  assert.deepEqual(usableShadowCues([null,cues[1],{startTime:5,endTime:4,text:"wrong"},cues[0],{startTime:0,endTime:1,text:" "}]),
    [{...cues[0],text:"First."},cues[1]]);
});
test("shadow mode chooses active cue, and nearest boundary in subtitle gaps",()=>{
  assert.equal(shadowCueIndex(cues,2.5),0);
  assert.equal(shadowCueIndex(cues,7.9),1);
  assert.equal(shadowCueIndex(cues,5.4),1);
  assert.equal(shadowCueIndex(cues,3.1),0);
  assert.equal(shadowCueIndex([],5),-1);
});
test("sentence pause uses the media-time ratio, or a bounded fixed duration",()=>{
  assert.equal(shadowWaitMs(cues[1],"ratio"),2400);
  assert.equal(shadowWaitMs(cues[1],"fixed","2.5"),2500);
  assert.equal(shadowWaitMs(cues[1],"fixed",100),30000);
  assert.equal(shadowWaitMs(cues[1],"fixed",0),500);
  assert.equal(shadowWaitMs(cues[1],"fixed","bad"),3000);
});

import {mountShadow} from "./shadow.mjs";
class StubElement extends EventTarget {
  constructor(tag){
    super(); this.tagName=tag; this.children=[];this.classList={add(){}};
    this.hidden=false;this.disabled=false;this.textContent="";this.value="";
    this.paused=true; this.seeking=false;this.ended=false;this.currentTime=0;
  }
  append(...children){
    this.children.push(...children);
    if(this.tagName==="select"&&!this.value)this.value=children[0]?.value??"";
  }
  replaceChildren(...children){this.children=[];this.append(...children);}
  setAttribute(){}
  removeAttribute(name){delete this[name];}
  load(){}
  play(){this.paused=false;queueMicrotask(()=>this.dispatchEvent(new Event("play")));return Promise.resolve();}
  pause(){if(this.paused)return;this.paused=true;queueMicrotask(()=>this.dispatchEvent(new Event("pause")));}
  click(){if(!this.disabled)this.dispatchEvent(new Event("click"));}
  find(text){return this.textContent===text&&this.tagName==="button"?this:this.children.map(c=>c.find(text)).find(Boolean);}
  findTag(name){return this.tagName===name?this:this.children.map(c=>c.findTag(name)).find(Boolean);}
}

test("practice runs a cue, keeps microphone clips local, and restores normal playback on exit",async t=>{
  const g={
    document:Object.assign(new EventTarget(),{createElement:name=>new StubElement(name),hidden:false}),
    window:new EventTarget(),
    requestAnimationFrame:()=>1,
    cancelAnimationFrame:()=>{},
  };
  let permits, micStops=0, recording, nativeAudio;
  const mic={getTracks:()=>[{stop(){micStops++;}}]};
  class StubRecorder{
    constructor(given){assert.equal(given,mic);this.state="inactive";this.mimeType="audio/webm";recording=this;}
    start(){this.state="recording";}
    stop(){this.state="inactive";queueMicrotask(()=>{
      this.ondataavailable?.({data:new Blob(["local recording"])});
      this.onstop?.();
    });}
  }
  g.MediaRecorder=StubRecorder;
  g.navigator={mediaDevices:{getUserMedia(options){
    assert.deepEqual(options,{audio:true,video:false});
    return new Promise(resolve=>{permits=resolve;});
  }}};
  for(const [k,v] of Object.entries(g)){
    const original=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{value:v,configurable:true});
    t.after(()=>original?Object.defineProperty(globalThis,k,original):delete globalThis[k]);
  }
  const video=new StubElement("video"), controls=new StubElement("div"), panel=new StubElement("aside");
  const transitions=[];
  video.addEventListener("ef-practicechange",()=>transitions.push([video.efPracticeActive,video.currentTime]));
  video.src="blob:sample";video.currentTime=2.5;
  const app=mountShadow({video,controls,panel});
  assert.equal(controls.find("跟读模式").hidden,true);
  app.setCues(cues);
  controls.find("跟读模式").click();
  assert.equal(panel.hidden,false);
  panel.find("听这句原声").click();
  await Promise.resolve();
  assert.equal(video.currentTime,2);
  video.currentTime=3;video.dispatchEvent(new Event("timeupdate"));
  assert.equal(video.paused,true);
  panel.find("录下我的跟读").click();
  permits(mic);await Promise.resolve();
  assert.equal(recording.state,"recording");
  panel.find("停止录音").click();await Promise.resolve();
  assert.equal(micStops,1);
  nativeAudio=panel.findTag("audio");
  assert.match(nativeAudio.src,/^blob:/);
  panel.find("对比：听录音").click();await Promise.resolve();
  assert.equal(nativeAudio.paused,false);
  panel.find("对比：听原声").click();await Promise.resolve();
  assert.equal(nativeAudio.paused,true);
  assert.equal(video.currentTime,2);
  controls.find("退出跟读").click();
  assert.equal(panel.hidden,true);
  assert.equal(nativeAudio.src,undefined);
  assert.deepEqual(transitions,[[true,2.5],[false,2.5]]);
  controls.find("跟读模式").click();
  panel.find("录下我的跟读").click();
  app.setCues([]);
  permits(mic);await Promise.resolve();
  assert.equal(micStops,2,"late microphone grant closed without starting a recorder");
  assert.equal(video.efPracticeActive,false);
});
