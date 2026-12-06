import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeSubtitles,timedCueText,cueMaxEnds,mountChineseCaptions} from './subtitles.mjs';

test('bilingual SRT decodes to independent plain English and Chinese cues',()=>{
  const source='\uFEFF1\r\n00:00:02,425 --> 00:00:05,200\r\n<i>The CPU reads RAM.</i>\r\nCPU 从内存读数据。\r\n\r\n2\r\n00:00:06,000 --> 00:00:10,000\r\nThe disk stores data. 硬盘储存数据。\r\n\r\n3\r\n00:00:10,000 --> 00:00:11,010\r\n这是同一行 // It is the same line.';
  const {englishVtt,english,chinese}=decodeSubtitles(source);
  assert.deepEqual(english.map(c=>c.text),['The CPU reads RAM.','The disk stores data.','It is the same line.']);
  assert.deepEqual(chinese.map(c=>c.text),['CPU 从内存读数据。','硬盘储存数据。','这是同一行']);
  assert.match(englishVtt,/00:00:02\.425 --> 00:00:05\.200/);
  assert.ok(!englishVtt.includes('内存'));
});
test('a separately imported Chinese track uses its own timestamps and supersedes embedded translation',()=>{
  const en='WEBVTT\n\nNOTE This is ignored\n00:00.000 --> 00:11.000\nNot a cue\n\ncaption-1\n00:03.100 --> 00:07.999 align:start\nUse it.\n旧译文';
  const separate='WEBVTT\n\n00:04.825 --> 00:06.825\n独立译文';
  const result=decodeSubtitles(en,separate);
  assert.deepEqual(result.english,[{startTime:3.1,endTime:7.999,text:'Use it.'}]);
  assert.deepEqual(result.chinese,[{startTime:4.825,endTime:6.825,text:'独立译文'}]);
  assert.equal(timedCueText(result.chinese,cueMaxEnds(result.chinese),3.11),'');
  assert.equal(timedCueText(result.chinese,cueMaxEnds(result.chinese),4.825),'独立译文');
});
test('subtitle format supports language spans and safely re-escapes subtitle literal punctuation',()=>{
  const s='WEBVTT\n\n00:02.000 --> 00:04.000\n<lang en>10 &lt; 20 &amp; 2 &gt; 1.</lang><lang zh>十小于二十。</lang>';
  const result=decodeSubtitles(s);
  assert.equal(result.english[0].text,'10 < 20 & 2 > 1.');
  assert.equal(result.chinese[0].text,'十小于二十。');
  assert.ok(result.englishVtt.includes('10 &lt; 20 &amp; 2 &gt; 1.'));
});
test('English-only, missing and malformed tracks remain distinguishable',()=>{
  const en=decodeSubtitles('WEBVTT\n\n00:03.000 --> 00:08.000\nUse it.');
  assert.equal(en.chinese.length,0);
  assert.deepEqual(decodeSubtitles(),{englishVtt:'',english:[],chinese:[]});
  assert.throws(()=>decodeSubtitles('WEBVTT\n\n00:08.000 --> 00:03.000\nUse it.'),/原文字幕没有可识别/);
  assert.throws(()=>decodeSubtitles('', 'plain file without times'),/中文字幕没有可识别/);
});
test('cue selection uses end-exclusive timing and supports overlaps and gaps',()=>{
  const cues=[{startTime:0,endTime:10,text:'第一行'},{startTime:2,endTime:3,text:'第二行'},
    {startTime:11,endTime:13,text:'第三行'}];
  const ends=cueMaxEnds(cues);
  assert.equal(timedCueText(cues,ends,2),'第一行\n第二行');
  assert.equal(timedCueText(cues,ends,3),'第一行');
  assert.equal(timedCueText(cues,ends,10),'');
  assert.equal(timedCueText(cues,ends,11),'第三行');
});
test('UI defaults hidden, C is momentary, and missed keyup/sources never stick',()=>{
  class Node extends EventTarget {
    constructor(doc,tag){super();this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.children=[];this.hidden=false;this._value='';}
    get value(){return this._value;}
    set value(v){this._value=v;}
    append(...items){this.children.push(...items);if(this.tagName==='SELECT'&&!this.value)this.value=items[0].value;}
  }
  const doc=new EventTarget();doc.defaultView=new EventTarget();doc.createElement=t=>new Node(doc,t);
  const [video,controls,display,hint]=['video','div','p','p'].map(doc.createElement);
  video.currentTime=1;
  const {setCues}=mountChineseCaptions({video,controls,display,hint});
  const [panel]=controls.children,[label]=panel.children,[select]=label.children;
  assert.ok(panel.hidden);
  assert.ok(!hint.hidden);
  setCues([{startTime:0,endTime:2,text:'你好'}]);
  assert.ok(!panel.hidden);
  assert.ok(display.hidden);
  select.value='peek';select.dispatchEvent(new Event('change'));
  const key=(kind,editor=false)=>doc.defaultView.dispatchEvent(Object.assign(new Event(kind),{key:'C',composedPath:()=>editor?[{tagName:'INPUT'}]:[]}));
  key('keydown',true);
  assert.ok(display.hidden);
  key('keydown');
  assert.equal(display.textContent,'你好');
  key('keyup');
  assert.ok(display.hidden);
  key('keydown');
  doc.defaultView.dispatchEvent(new Event('blur'));
  assert.ok(display.hidden);
  select.value='always';select.dispatchEvent(new Event('change'));
  assert.equal(display.textContent,'你好');
  setCues([]);
  assert.ok(display.hidden&&panel.hidden&&!hint.hidden);
});
