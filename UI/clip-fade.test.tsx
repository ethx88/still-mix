import { expect, open, test, type OpenOptions } from "nsh/test";
import { bridgePort } from "./connection";
import { axis, timeView } from "./arrangement-view";
import { fadeEnvelope, fadeGain, fadePoints, fadeSummary } from "./clip-fade";
import type { Report, Track } from "./session";

const small:OpenOptions={platform:"linux",width:1024,height:660,colorScheme:"dark"};
const key:Track={id:"keys",name:"Keys",instrument:"wav",file:"Inputs/Keys.wav",gainDb:-3,
  pan:0,lowDb:0,highDb:0,send:.5,mute:false,solo:false,startFrame:120000,
  trimInFrame:12000,trimOutFrame:252000,fadeInFrames:24000,fadeOutFrames:36000};
const bass={...key,id:"bass",name:"Bass",instrument:"bass",file:undefined,startFrame:undefined,
  trimInFrame:undefined,trimOutFrame:undefined,fadeInFrames:undefined,fadeOutFrames:undefined};
const project={name:"Test",bars:4,bpm:96,masterDb:-3,tracks:[key,bass]};
const state={revision:7,inputs:["Keys.wav"],project,job:{state:"idle",kind:null,message:""},
  previewUrl:null,report:null,exportPath:null};
const previewUrl="http://127.0.0.1:"+bridgePort+"/media/Stillmix-preview-r7-aaaaaaaaaaaa.wav?token="+"b".repeat(64);
const row={id:key.id,active:true,peakDb:-18,startFrame:120000,trimInFrame:12000,trimOutFrame:252000,
  sourceFrames:264600,sourceSampleRate:44100,convertedFrames:288000,placedFrames:240000,paddedFrames:240000,
  fadeInFrames:24000,fadeOutFrames:36000};
const report:Report={frames:480000,duration:10,sampleRate:48000,channels:2,bits:24,peakDb:-17,
  overSamples:0,clippedSamples:0,reductionDb:0,peaks:Array(96).fill(.1),tracks:[row]};
const sourcePeaks={id:key.id,frames:240000,bins:Array(96).fill(.7)};
const rendered={...state,report,previewUrl,sourcePeaks};
const left="id:edge-left-keys",right="id:edge-right-keys",region="id:region-keys";
const label="Fade clip trước EQ và vang", wave="Dạng sóng nguồn trước hiệu ứng";

test("effective fades: placed length, not original source or timeline, after 44.1/96 kHz conversion",()=>{
  expect(fadeEnvelope(project,key,report)).toEqual({start:120000,count:240000,incoming:24000,outgoing:36000});
  const startFrame=479999;
  const tiny={...row,startFrame,placedFrames:1,paddedFrames:startFrame,fadeInFrames:1,fadeOutFrames:1,
    sourceSampleRate:96000,sourceFrames:576000};
  const actual=fadeEnvelope(project,{...key,startFrame},{...report,tracks:[tiny]})!;
  expect(actual).toEqual({start:startFrame,count:1,incoming:1,outgoing:1});
  expect(fadeSummary(actual)).toBe("Vào 1 mẫu · Ra 1 mẫu");
  expect(fadeGain(actual,0)).toBe(0);
  expect(fadePoints(actual,timeView(480000))).toEqual([{frame:startFrame,gain:0}]);
  const single={start:20,count:4,incoming:1,outgoing:1};
  expect([0,1,2,3].map(n=>fadeGain(single,n))).toEqual([0,1,1,0]);
  expect(fadePoints(single,timeView(480000)).map(p=>p.frame)).toEqual([20,21,22,23]);
});

test("overlap multiplies original sample gains with bounded drawing work; no fade at viewport borders",()=>{
  const v=timeView(480000);
  const smallFade={start:300,count:5,incoming:5,outgoing:5};
  expect(fadePoints(smallFade,v).map(k=>k.gain)).toEqual([0,.1875,.25,.1875,0]);
  const f={start:120000,count:48000,incoming:48000,outgoing:48000};
  const middle=timeView(480000,16,144000);
  const points=fadePoints(f,middle);
  expect(points.length).toBeLessThan(37);
  expect(points[0].frame).toBe(middle.first);
  expect(points.at(-1)?.frame).toBe(middle.end-1);
  expect(points[0].gain).toBeGreaterThan(.1);
  expect(points.at(-1)!.gain).toBeGreaterThan(.1);
  for(const {frame,gain} of points) {
    const i=frame-f.start;
    expect(gain).toBe((i/47999)*((47999-i)/47999));
  }
  const ordinary=fadeEnvelope(project,key,report)!;
  expect(fadePoints(ordinary,timeView(480000,16,240000))).toEqual([]);
  expect(fadePoints(ordinary,timeView(480000,16,0))).toEqual([]);
  const end=timeView(480000,16,360000), partial=fadePoints(ordinary,end);
  expect(partial[0].gain).toBeGreaterThan(.3);
  expect(partial.at(-1)!.gain).toBe(0);
  expect(axis(end,970).x(partial.at(-1)!.frame)).toBeLessThan(485);
});

test("old, inconsistent, muted or malformed reports cannot imply a fade",()=>{
  for(const bad of [{id:"other"},{trimInFrame:0},{startFrame:1},{placedFrames:239999},
    {active:false},{sourceFrames:undefined},{convertedFrames:288001},{fadeInFrames:23999},
    {fadeInFrames:undefined},{fadeOutFrames:0},{fadeOutFrames:Infinity}]) {
    expect(fadeEnvelope(project,key,{...report,tracks:[{...row,...bad}]})).toBe(null);
  }
  expect(fadeEnvelope(project,key,{...report,tracks:[row,row]})).toBe(null);
  expect(fadeEnvelope(project,key,null)).toBe(null);
  for(const bad of [{mute:true},{instrument:"piano"},{fadeInFrames:-1},{fadeInFrames:.5},{fadeOutFrames:48001}]) {
    expect(fadeEnvelope(project,{...key,...bad},report)).toBe(null);
  }
  expect(fadeEnvelope({...project,tracks:[key,{...bass,solo:true}]},key,report)).toBe(null);
});

test("current render only: source peaks remain independent, cancelled jobs, replacement and unsaved trim revoke trace",async()=>{
  let data:object={...state,sourcePeaks};
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":()=>({body:data})}});
  const info=()=>app.accessibility(region)?.label??"";
  const sync=async(next:object)=>{
    data=next;
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  await app.waitFor(region);
  expect(info()).toContain(wave);
  expect(info().includes(label)).toBe(false);
  await sync(rendered);
  expect(info()).toContain(wave);
  expect(info()).toContain(label);
  expect(app.texts()).toContain("Vào 500 ms · Ra 750 ms");
  await sync({...rendered,sourcePeaks:null});
  expect(info().includes(wave)).toBe(false);
  expect(info()).toContain(label);
  await app.press("id:wav-trim");
  await app.type("id:trim-out","3,5");
  expect(info().includes(label)).toBe(false);
  await app.press("id:trim-cancel");
  expect(info()).toContain(label);
  for(const bad of [state,{...rendered,revision:8},{...rendered,report:null},
    {...rendered,previewUrl:null,exportPath:"Exports/legacy.wav"},
    {...rendered,job:{kind:"preview",state:"running",message:""}},
    {...rendered,job:{kind:"preview",state:"error",message:"Đã hủy"}},
    {...rendered,report:{...report,tracks:[{...row,fadeInFrames:0}]}}]) {
    await sync(bad);
    expect(info().includes(label)).toBe(false);
    expect(app.shows("id:fade-effective")).toBe(false);
  }
  await sync({...rendered,previewUrl:null,exportPath:"Exports/test.wav",exportId:"c".repeat(32)});
  expect(info()).toContain(label);
  expect(info()).toContain(wave);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("clock and hit targets unchanged with visible envelope; cancelled gestures do not edit audio",async()=>{
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":{body:rendered}}});
  const shown=()=>app.accessibility(region)?.label?.includes(label);
  await app.waitFor(left);
  for(const [width,height] of [[1024,660],[1440,960]]) {
    await app.setViewport(width,height);
    expect(shown()).toBe(true);
    expect(app.layout(left)?.clipped).toBe(false);
    expect(app.layout(right)?.clipped).toBe(false);
    expect(app.layout(region)?.width).toBe(app.layout("id:ruler")?.width);
    expect(app.layout(region)?.width).toBe(app.layout("id:overview")?.width);
  }
  for(const target of [left,right,region]) {
    await app.touch([{id:1,actions:[{type:"down",target,position:{x:target===region?480:4,y:30}},
      {type:"move",position:{x:target===region?510:target===right?-26:34,y:30}}]}]);
    expect(app.shows("id:ghost-keys")).toBe(true);
    expect(shown()).toBe(false);
    await app.touch([{id:1,actions:[{type:"cancel"}]}]);
    expect(shown()).toBe(true);
  }
  await app.press("id:select-bass");
  expect(shown()).toBe(false);
  expect(app.accessibility("id:region-bass")?.label?.includes(label)).toBe(false);
  await app.press("id:select-keys");
  await app.press("id:zoom-in");
  await app.press("id:zoom-in"); // A central 2.5 s without either fade.
  expect(shown()).toBe(false);
  await app.press("id:pan-right");
  expect(shown()).toBe(true);
  expect(app.shows(left)).toBe(false);
  expect(app.shows(right)).toBe(true);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.audio()).toEqual([]);
});

test("64 bars and a 200ms clip: waveform and confirmed envelope appear on fit, not after an uncommitted guess",async()=>{
  const count=9600,total=7680000;
  const body={...rendered,project:{...project,bars:64,tracks:[{...key,trimOutFrame:21600}]},
    sourcePeaks:{...sourcePeaks,frames:count},
    report:{...report,frames:total,duration:160,tracks:[{...row,trimOutFrame:21600,
      placedFrames:count,paddedFrames:total-count,fadeInFrames:count,fadeOutFrames:count}]}};
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":{body}}});
  await app.waitFor("id:zoom-clip");
  expect(app.accessibility(region)?.label?.includes(label)).toBe(false);
  await app.press("id:zoom-clip");
  expect(app.shows("256×")).toBe(true);
  expect(app.accessibility(region)?.label).toContain(label);
  expect(app.accessibility(region)?.label).toContain("Vào 200 ms · Ra 200 ms");
  expect(app.accessibility(region)?.label).toContain(wave);
  expect(app.shows(left)).toBe(true);
  expect(app.shows(right)).toBe(true);
  expect(app.requests().length).toBe(1);
});
