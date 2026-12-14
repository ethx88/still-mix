import { expect, open, test, type OpenOptions } from "nsh/test";
import { paintSource, sourceBins, type SourcePeaks } from "./clip-wave";
import type { Track, Report } from "./session";
import { bridgePort } from "./connection";

const track:Track={id:"keys",name:"Keys",instrument:"wav",file:"Inputs/Keys.wav",startFrame:120_000,
  gainDb:-4,mute:false,solo:false,pan:0,lowDb:0,highDb:0,send:0};
const piano={...track,id:"piano",name:"Piano",instrument:"piano",file:undefined,startFrame:undefined};
const project={name:"Test",bars:4,bpm:96,masterDb:-3,tracks:[track,piano]};
const span={start:120_000,total:480_000,count:240_000,outside:false};
const previewUrl="http://127.0.0.1:"+bridgePort+"/media/Stillmix-preview-r7-aaaaaaaaaaaa.wav?token="+"b".repeat(64);
const clip={id:track.id,active:true,peakDb:-20,startFrame:120_000,sourceFrames:220_500,
  sourceSampleRate:44_100,convertedFrames:240_000,placedFrames:240_000,paddedFrames:240_000};
const report:Report={frames:480_000,duration:10,sampleRate:48_000,channels:2,bits:24,peakDb:-18,
  peaks:Array(96).fill(.125),overSamples:0,clippedSamples:0,reductionDb:0,tracks:[clip]};
const wave:SourcePeaks={id:"keys",frames:240_000,bins:[1.2,0,.5,...Array(93).fill(.25)]};
const state={project,revision:7,inputs:["Keys.wav"],previewUrl,report,exportPath:null,
  job:{kind:null,state:"idle",message:""},testRow:wave};
const compact:OpenOptions={width:1024,height:660,platform:"linux",colorScheme:"dark"};
const view="./clip-wave-fixture.tsx", region="id:region-keys", caption="Dạng sóng nguồn trước hiệu ứng";

test("source bins: exact interval and 1..96 finite nonnegative measurements, including SRC overshoot",()=>{
  expect(sourceBins(wave,"keys",span)).toEqual(wave.bins);
  for(const frames of [1,2,95,96,97,240_000]) {
    const bins=Array(Math.min(frames,96)).fill(0);
    expect(sourceBins({...wave,frames,bins},"keys",{...span,count:frames})).toEqual(bins);
  }
  for(const invalid of [undefined,null,"",{},[],false,{...wave,id:"other"},{...wave,frames:239_999},
    {...wave,bins:"1".repeat(96)},{...wave,bins:new Array(96)},...([0,1,95,97].map(n=>({...wave,bins:Array(n).fill(.3)}))),
    ...([-.01,Infinity,NaN,undefined,"0.5",false,null].map(n=>({...wave,bins:[...wave.bins.slice(1),n]})))]) {
    expect(sourceBins(invalid as SourcePeaks,"keys",span)).toBe(null);
  }
  for(const bad of [{count:null},{count:0},{outside:true},{start:-1},{start:240_001},{count:240_000.5}]) {
    expect(sourceBins(wave,"keys",{...span,...bad})).toBe(null);
  }
});

test("source paint: exact linear heights, no invented silence, no horizontal squeeze under grips",()=>{
  const pixels:number[][]=[];
  const c={fillRect:(...rect:number[])=>{pixels.push(rect);}};
  const bins=[1.25,0,.5,.25];
  paintSource(c,bins,100,120,30,70,8,8);
  expect(pixels).toEqual([[108,30,21,40],[160,40,29,20],[190,45,22,10]]);
  expect(bins).toEqual([1.25,0,.5,.25]);
  pixels.length=0;
  paintSource(c,Array(96).fill(0),0,560,5,95,0,0);
  expect(pixels.length).toBe(0);
  const sparse=Array(96).fill(0); sparse[37]=.75;
  paintSource(c,sparse,0,32,20,60,0,0);
  expect(pixels).toEqual([[12,25,1,30]]);
});

test("optional source: selected WAV only, before effects, no reads, intact grips and body on compact layouts",async()=>{
  const app=await open(view,{...compact,network:{"GET */api/state":{body:state}}});
  const shown=()=>app.accessibility(region)?.label?.includes(caption);
  await app.waitFor("id:edge-right-keys");
  for(const [width,height] of [[1024,660],[1440,960]]) {
    await app.setViewport(width,height);
    expect(shown()).toBe(true);
    for(const side of ["left","right"]) expect(app.layout("id:edge-"+side+"-keys")?.clipped).toBe(false);
    expect(app.layout(region)?.width).toBe(app.layout("id:ruler")?.width);
  }
  await app.press("id:select-piano");
  expect(shown()).toBe(false);
  expect(app.accessibility("id:region-piano")?.label?.includes(caption)).toBe(false);
  await app.press(region);
  expect(shown()).toBe(true);
  await app.press("id:draft"); expect(shown()).toBe(false);
  await app.press("id:draft"); expect(shown()).toBe(true);
  for(const target of ["id:edge-left-keys","id:edge-right-keys",region]) {
    await app.touch([{id:1,actions:[{type:"down",target},
      {type:"move",position:{x:target===region?app.layout(region)!.width/2+40:
        target==="id:edge-left-keys"?40:-40,y:34}}]}]);
    expect(app.shows("id:ghost-keys")).toBe(true);
    expect(shown()).toBe(false);
    await app.touch([{id:1,actions:[{type:"cancel"}]}]);
    expect(app.shows("id:ghost-keys")).toBe(false);
    expect(shown()).toBe(true);
  }
  expect(app.requests().map(q=>q.method)).toEqual(["GET"]);
  expect(app.audio()).toEqual([]);
});

test("source falls back without guessing from master, revoked revision, stale edits or bad metadata",async()=>{
  let data:object=state;
  const app=await open(view,{...compact,network:{"GET */api/state":()=>({body:data})}});
  await app.waitFor("id:edge-right-keys");
  const shown=()=>app.accessibility(region)?.label?.includes(caption);
  const sync=async(body:object)=>{
    data=body; await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  expect(shown()).toBe(true);
  for(const bad of [{testRow:null},{testRow:{...wave,frames:200_000}},{testRow:{...wave,id:"piano"}},
    {testRow:{...wave,bins:report.peaks.slice(1)}},{report:null},{previewUrl:null},{revision:8},
    {report:{...report,tracks:[{...clip,active:false}]}},
    {report:{...report,tracks:[{...clip,placedFrames:180_000}]}},
    {report:{...report,tracks:[{...clip,trimInFrame:4800}]}},
    {project:{...project,tracks:[{...track,mute:true},piano]}},
    {project:{...project,tracks:[track,{...piano,solo:true}]}}]) {
    await sync({...state,...bad});
    expect(shown()).toBe(false);
    expect(app.shows("id:overview")).toBe(true);
  }
  await sync({...state,previewUrl:null,exportPath:"Exports/demo.wav",exportId:"e".repeat(32)});
  expect(shown()).toBe(true);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
});

test("valid waveform never replaces a handle touch or adds a write; commit discards old source",async()=>{
  const app=await open(view,{...compact,network:{
    "GET */api/state":{body:state},
    "POST */api/mix":q=>({body:{...state,revision:8,previewUrl:null,report:null,testRow:null,
      project:{...project,tracks:[{...track,...JSON.parse(q.body!).changes},piano]}}})
  }});
  await app.waitFor("id:edge-right-keys");
  expect(app.accessibility(region)?.label).toContain(caption);
  await app.dragAndHold("id:edge-right-keys",{x:-25});
  expect(app.shows("id:ghost-keys")).toBe(true);
  expect(app.accessibility(region)?.label?.includes(caption)).toBe(false);
  await app.drop();
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.accessibility(region)?.label?.includes(caption)).toBe(false);
  expect(app.requests().map(q=>q.method)).toEqual(["GET","GET","POST"]);
  expect(JSON.parse(app.requests()[2].body!).trackId).toBe("keys");
});

test("unrendered source: a read-only footprint, no body drag or trim, original marker remains draggable",async()=>{
  let body:object={...state,previewUrl:null,report:null};
  const app=await open(view,{...compact,network:{"GET */api/state":()=>({body})}});
  await app.waitFor(region);
  const label=()=>app.accessibility(region)?.label;
  expect(label()).toContain(caption);
  expect(label()).toContain("Chưa dựng");
  expect(app.shows("id:edge-left-keys")).toBe(false);
  expect(app.shows("id:edge-right-keys")).toBe(false);
  expect(app.shows("Chưa có bản nghe thử cho r7")).toBe(true);
  await app.dragAndHold(region,{x:54});
  expect(app.shows("id:ghost-keys")).toBe(false);
  await app.drop();
  const x=Math.floor(app.layout(region)!.width/4);
  await app.touch([{id:1,actions:[{type:"down",target:region,position:{x,y:25}},
    {type:"move",position:{x:x+30,y:25}}]}]);
  expect(app.shows("id:ghost-keys")).toBe(true);
  expect(label()?.includes(caption)).toBe(false);
  await app.touch([{id:1,actions:[{type:"cancel"}]}]);
  expect(label()).toContain(caption);
  for(const bad of [{testRow:{...wave,frames:360_001}},{testRow:{...wave,frames:480}},
    {project:{...project,tracks:[{...track,trimOutFrame:12_000},piano]}},
    {project:{...project,tracks:[{...track,startFrame:480_000},piano]}},
    {exportPath:"Exports/missing.wav"},{exportId:"e".repeat(32)}]) {
    body={...state,previewUrl:null,report:null,...bad};
    await app.press("id:refresh"); await app.waitUntil(()=>app.enabled("id:refresh"));
    expect(label()?.includes(caption)).toBe(false);
  }
  expect(app.audio()).toEqual([]);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});
