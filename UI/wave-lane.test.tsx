import { expect, open, test } from "nsh/test";
import { bridgePort } from "./connection";
import type { Track } from "./session";

const url="http://127.0.0.1:"+bridgePort+"/media/Stillmix-preview-r7-aaaaaaaaaaaa.wav?token="+"b".repeat(64);
const make=(i:number):Track=>({id:"stem"+i,instrument:"wav",name:"Stem "+i,file:"Inputs/S"+i+".wav",
  gainDb:-6,solo:false,mute:false,pan:0,lowDb:0,highDb:0,send:0,startFrame:48_000+i*4800,fadeInFrames:9600});
const row=(id:string)=>({id,frames:240_000,bins:Array.from({length:96},(_,i)=>i%16?(96-i)/96:.95)});
function fixture(total:number) {
  const tracks=Array.from({length:total},(_,i)=>make(i));
  return {revision:7,project:{name:"WAV",bars:4,bpm:96,masterDb:-3,tracks},inputs:[],job:{kind:null,state:"idle",message:""},
    sourcePeaksAvailable:true,rangeExportAvailable:true,rangePreviewId:"c".repeat(32),previewUrl:url,exportPath:null,
    report:{frames:480000,sampleRate:48000,duration:10,channels:2,bits:24,peakDb:-8,reductionDb:0,overSamples:0,
      clippedSamples:0,peaks:Array(96).fill(.4),tracks:tracks.map(t=>({id:t.id,active:true,peakDb:-12,
        startFrame:t.startFrame,fadeInFrames:9600,sourceFrames:240000,placedFrames:240000,paddedFrames:240000}))}};
}
async function launch(total=5,manualClock=false,declined?:string) {
  const state=fixture(total);
  let next:object=state;
  const app=await open("./main.tsx",{platform:"linux",width:1440,height:960,colorScheme:"dark",
    clock:manualClock?{}:null,network:{
    "GET */api/state":()=>({body:next}),
    "POST */api/clip-peaks":q=>{
      const {trackId,revision}=JSON.parse(q.body!);
      if(trackId===declined) return {body:{revision,sourcePeaks:null}};
      const sourcePeaks=row(trackId);
      next={...state,sourcePeaks};
      return {body:{revision,sourcePeaks}};
    }
  }});
  await app.waitFor("id:load-source-peaks");
  const label=(i:number)=>app.accessibility("id:region-stem"+i)?.label??"";
  const visible=(i:number)=>label(i).includes("Dạng sóng nguồn trước hiệu ứng");
  const select=async(i:number)=>app.press("id:select-stem"+i);
  const read=async(i:number)=>{
    await select(i);
    await app.press("id:load-source-peaks");
    await app.waitUntil(()=>app.enabled("id:load-source-peaks") && visible(i));
  };
  const sync=async(patch:object)=>{
    next={...state,...patch};
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  return {app,select,read,sync,visible,label,posts,state};
}

test("manual reads only: four recent original waveforms, fifth evicts oldest, neutral region remains usable",async()=>{
  const {app,read,select,visible,label,posts}=await launch();
  const seen=()=>[0,1,2,3,4].map(visible);
  expect(seen()).toEqual([false,false,false,false,false]);
  expect(label(2)).toContain("Chưa có dữ liệu sóng");
  for(let i=0;i<4;i++) await read(i);
  expect(seen()).toEqual([true,true,true,true,false]);
  await select(0);
  expect(label(0)).toContain("Fade clip trước EQ và vang");
  expect(label(1).includes("Fade clip")).toBe(false);
  expect(app.shows("id:edge-left-stem0")).toBe(true);
  expect(app.shows("id:edge-left-stem1")).toBe(false);
  await read(4);
  expect(seen()).toEqual([false,true,true,true,true]);
  await app.press("id:region-stem0");
  expect(app.shows("id:edge-right-stem0")).toBe(true);
  expect(label(0)).toContain("Chưa có dữ liệu sóng");
  await app.setViewport(1024,660);
  expect(visible(1)).toBe(true);
  expect(visible(2)).toBe(true);
  expect(app.layout("id:region-stem1")?.width).toBe(app.layout("id:ruler")?.width);
  await app.press("id:zoom-in");
  await app.press("id:zoom-all");
  expect(posts()).toEqual([0,1,2,3,4].map(i=>({revision:7,trackId:"stem"+i})));
  expect(app.audio()).toEqual([]);
});

test("waveform no-result keeps other measured rows and reports only the requested clip",async()=>{
  const {app,read,select,visible,posts}=await launch(3,false,"stem2");
  await read(0);await read(1);
  await select(2);
  await app.press("id:load-source-peaks");
  const note="id:source-peaks-note";
  await app.waitUntil(()=>app.shows(note) && app.enabled("id:load-source-peaks"));
  expect(visible(0)).toBe(true);
  expect(visible(1)).toBe(true);
  expect(visible(2)).toBe(false);
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:refresh"));
  expect(visible(0)).toBe(true);
  expect(visible(1)).toBe(true);
  await select(0);
  expect(app.shows(note)).toBe(false);
  await select(2);
  expect(app.shows(note)).toBe(true);
  expect(posts()).toEqual([0,1,2].map(i=>({revision:7,trackId:"stem"+i})));
  expect(app.audio()).toEqual([]);
});

test("a changed preview, even at the same revision, flushes other lanes; without it only the current marker is eligible",async()=>{
  const {app,read,sync,select,visible,posts}=await launch();
  await read(0);await read(1);
  const sourcePeaks=row("stem1");
  await sync({sourcePeaks,previewUrl:url.replace("aaaaaaaaaaaa","cccccccccccc"),rangePreviewId:"d".repeat(32)});
  expect(visible(0)).toBe(false);
  expect(visible(1)).toBe(true);
  await sync({sourcePeaks,previewUrl:null,rangePreviewId:null,report:null});
  expect(visible(1)).toBe(true);
  expect(app.shows("id:edge-right-stem1")).toBe(false);
  await select(0);
  expect(visible(0)).toBe(false);
  expect(visible(1)).toBe(false);
  await sync({sourcePeaks,rangeExportAvailable:false,rangePreviewId:null});
  expect(visible(1)).toBe(false);
  await select(1);
  expect(visible(1)).toBe(true);
  await sync({sourcePeaks,revision:8});
  expect(visible(1)).toBe(false);
  expect(posts().length).toBe(2);
});

test("discard malformed or revoked summaries; hide drifted, muted and horizontally cropped lanes",async()=>{
  const {app,read,sync,select,visible,state}=await launch();
  await read(0);await read(1);
  await sync({sourcePeaks:{...row("stem1"),bins:Array(97).fill(.6)}});
  expect(visible(0)).toBe(false);
  expect(visible(1)).toBe(false);
  await sync({sourcePeaks:row("stem0")});
  expect(visible(0)).toBe(true);
  await sync({sourcePeaks:row("stem0"),project:{...state.project,tracks:[{...make(0),mute:true},make(1)]}});
  expect(visible(0)).toBe(false);
  await sync({sourcePeaks:row("stem0"),project:{...state.project,tracks:[{...make(0),trimInFrame:20},make(1)]}});
  expect(visible(0)).toBe(false);
  await read(1); await read(0);
  await select(1);
  await app.press("id:zoom-in"); await app.press("id:zoom-in");
  await app.press("id:overview",{position:{x:app.layout("id:overview")!.width-1,y:10}});
  expect(visible(0)).toBe(false);
  expect(visible(1)).toBe(false);
  await app.press("id:zoom-all");
  expect(visible(0)).toBe(true);
  await sync({sourcePeaks:null});
  expect(visible(0)).toBe(false);
  expect(visible(1)).toBe(false);
});

test("a real vertical scroll in 16 lanes never asks the service for off-screen thumbnails",async()=>{
  const {app,read,select,visible,posts}=await launch(16);
  await app.setViewport(1024,660);
  await read(0);
  await select(1);
  expect(visible(0)).toBe(true);
  await app.scroll("id:lane-scroll",3000);
  await read(15);
  expect(visible(15)).toBe(true);
  await app.scroll("id:lane-scroll",-3000);
  expect(visible(0)).toBe(true);
  expect(posts()).toEqual([{revision:7,trackId:"stem0"},{revision:7,trackId:"stem15"}]);
  expect(app.audio()).toEqual([]);
});

test("four measured lanes do not trigger any further reads during transport or selection",async()=>{
  const {app,read,select,posts}=await launch(4);
  const sweep=async()=>{
    const w=app.layout("id:ruler")!.width;
    const seek=(i:number)=>app.press("id:ruler",{position:{x:Math.round(w*i/14),y:10}});
    await seek(13);
    const a=app.workCounts();
    for(let i=1;i<=12;i++) await seek(i);
    const b=app.workCounts();
    return [b.ops-a.ops,b.commits-a.commits,b.mountItems-a.mountItems,b.layouts-a.layouts,b.textMeasures-a.textMeasures];
  };
  await sweep(); // Warm the ruler text cache equally for both passes.
  const noRows=await sweep();
  for(let i=0;i<4;i++) await read(i);
  await select(0);
  const before=app.requests().length;
  const fourRows=await sweep();
  console.log("12 seeks [ops, commits, mounts, layouts, text]: empty",JSON.stringify(noRows),"four",JSON.stringify(fourRows));
  expect(app.requests().slice(before).every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.audio().filter(c=>c.command==="seek").length).toBe(39);
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  await select(2);
  await app.press("id:play");
  expect(posts().length).toBe(4);
  expect(app.requests().every(q=>q.url.endsWith("/api/state") || q.url.endsWith("/api/clip-peaks"))).toBe(true);
});

for(const cached of [0,4]) test("lane viewport: 16 WAVs, compact scroll with "+cached+" cached summaries",async()=>{
  const {app,read,select,visible,label,posts}=await launch(16,true);
  for(let i=0;i<cached;i++) await read(i);
  await select(0);
  await app.setViewport(1024,660);
  await app.press("id:zoom-in");
  const range="Mẫu [48000, 288000)";
  const scroll="id:lane-scroll", region=(i:number)=>"id:region-stem"+i;
  const reads=app.requests().length;
  function verify(selected:number) {
    expect(app.accessibility("id:range-frames")?.name).toBe(range);
    const viewport=app.layout(scroll)!;
    for(let i=0;i<16;i++) {
      const row=app.layout("id:row-stem"+i)!;
      const seen=row.y+row.height>viewport.y && row.y<viewport.y+viewport.height;
      expect(visible(i)).toBe(i<cached && seen);
      expect(label(i).includes("Chưa có dữ liệu sóng")).toBe(i>=cached && seen);
      expect(app.accessibility(region(i))?.selected).toBe(i===selected);
      expect(label(i).includes("Fade clip trước EQ và vang")).toBe(i===selected);
    }
  }
  async function sweep(direction:number,selected:number) {
    const initial=app.layout(region(0))!.y, before=app.workCounts();
    for(let i=1;i<=8;i++) {
      await app.scroll(scroll,direction*81);
      expect(app.layout(region(0))!.y).toBe(initial-direction*i*81);
      verify(selected);
    }
    const after=app.workCounts(), ops=after.ops-before.ops;
    console.log("8 scroll steps, cached",cached,"direction",direction,"ops",ops);
    // NSH 0.9 headless: two membership transitions per step, not 16 paints.
    // Budget twice the observed 4 core operations per step, independent of FPS.
    expect(ops<=8*8).toBe(true);
    expect(after.layouts).toBe(before.layouts);
  }
  verify(0);
  await app.press("id:inspector");verify(0);
  await app.press("id:inspector");verify(0);
  await sweep(1,0);
  await app.press("id:inspector");verify(0);
  await app.press(region(9),{position:{x:80,y:36}});verify(9);
  await app.setViewport(1440,960);verify(9);
  await app.setViewport(1024,660);verify(9);
  await sweep(-1,9);
  await app.press(region(0),{position:{x:80,y:36}});verify(0);
  expect(posts()).toEqual(Array.from({length:cached},(_,i)=>({revision:7,trackId:"stem"+i})));
  expect(app.requests().slice(reads).every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.audio()).toEqual([]);
});
