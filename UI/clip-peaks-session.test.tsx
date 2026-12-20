import {expect, open, test} from "nsh/test";
import type {Project, SourcePeaks, Track} from "./session";

const key:Track={id:"keys",name:"Keys",instrument:"wav",file:"Inputs/Keys.wav",startFrame:96000,
  gainDb:-5,solo:false,mute:false,pan:0,lowDb:0,highDb:0,send:0};
const bass:Track={...key,id:"bass",name:"Bass",file:"Inputs/Bass.wav",startFrame:192000};
const project:Project={name:"Wave fixture",bars:4,bpm:96,masterDb:-3,tracks:[key,bass]};
const empty={project,revision:7,inputs:["Keys.wav","Bass.wav"],job:{kind:null,state:"idle",message:""},
  previewUrl:null,report:null,exportPath:null,exportId:null,sourcePeaksAvailable:true};
const make=(id:string):SourcePeaks=>({id,frames:144000,bins:Array.from({length:96},(_,i)=>i%3?.2:.75)});

test("selected WAV analysis does not automatically run and does not paint an out-of-order selection",async()=>{
  let current:typeof empty&{sourcePeaks?:SourcePeaks}=empty;
  const selected=await open("./main.tsx",{width:1024,height:660,platform:"macos",network:{
    "GET */api/state":()=>({body:current}),
    "POST */api/clip-peaks":req=>{
      const args=JSON.parse(req.body!);
      const row=make(args.trackId);
      if(args.trackId===bass.id) current={...empty,sourcePeaks:row};
      else current={...empty,project:{...project,tracks:[bass]},revision:8};
      return {body:{revision:7,sourcePeaks:row}, delay:args.trackId===key.id?450:0};
    }
  }});
  await selected.waitFor("id:load-source-peaks");
  const posts=()=>selected.requests().filter(req=>req.method==="POST").map(r=>JSON.parse(r.body!));
  expect(posts()).toEqual([]);
  await selected.press("id:load-source-peaks");
  await selected.press("id:select-bass");
  expect(selected.shows("Dạng sóng nguồn")).toBe(false);
  await selected.waitUntil(()=>selected.enabled("id:load-source-peaks"));
  await selected.press("id:refresh");
  await selected.waitUntil(()=>!selected.shows("id:select-keys"));
  expect(selected.shows("Dạng sóng nguồn")).toBe(false);
  expect(posts()).toEqual([{revision:7,trackId:"keys"}]);
});

test("explicit analysis shows a read-only source waveform, then revokes a same-revision replacement",async()=>{
  let current:typeof empty&{sourcePeaks?:SourcePeaks}=empty;
  const app=await open("./main.tsx",{width:1024,height:660,platform:"macos",network:{
    "GET */api/state":()=>({body:current}),
    "POST */api/clip-peaks":req=>{
      const {trackId}=JSON.parse(req.body!);
      const data=make(trackId);
      current={...empty,sourcePeaks:data};
      return {body:{revision:7,sourcePeaks:data}};
    }
  }});
  const wave=()=>app.accessibility("id:region-keys")?.label?.includes("Dạng sóng nguồn trước hiệu ứng")===true;
  await app.waitFor("id:load-source-peaks");
  expect(wave()).toBe(false);
  await app.press("id:load-source-peaks");
  await app.waitUntil(wave);
  expect(app.shows("id:edge-left-keys")).toBe(false);
  expect(app.shows("id:edge-right-keys")).toBe(false);
  expect(app.requests().filter(req=>req.method==="POST").map(req=>req.url.split("/").at(-1))).toEqual(["clip-peaks"]);
  current=empty;
  await app.press("id:refresh");
  await app.waitUntil(()=>!wave());
});

test("one remaining frame can be read; a clip starting on or after EOF cannot replace another waveform",async()=>{
  const last=480_000;
  const good={...key,name:"Jazz"}, other={...bass,name:"Jazz",startFrame:last};
  const seed={...empty,project:{...project,tracks:[good,other]}};
  let current:typeof seed&{sourcePeaks?:SourcePeaks}=seed;
  const app=await open("./main.tsx",{width:1024,height:660,platform:"web",network:{
    "GET */api/state":()=>({body:current}),
    "POST */api/clip-peaks":req=>{
      const {trackId}=JSON.parse(req.body!);
      const row=trackId===good.id?make(trackId):{id:trackId,frames:1,bins:[.5]};
      current={...current,sourcePeaks:row};
      return {body:{revision:current.revision,sourcePeaks:row}};
    }
  }});
  await app.waitFor("id:load-source-peaks");
  await app.press("id:load-source-peaks");
  await app.waitUntil(()=>app.accessibility("id:region-keys")?.label?.includes("Dạng sóng nguồn trước hiệu ứng")===true);
  await app.press("id:select-bass");
  expect(app.enabled("id:load-source-peaks")).toBe(false);
  expect(app.shows("id:source-peaks-outside")).toBe(true);
  expect(app.shows("id:source-peaks-routing")).toBe(false);
  expect(app.shows("id:start-warning")).toBe(true);
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);
  await app.press("id:select-keys");
  expect(app.accessibility("id:region-keys")?.label).toContain("Dạng sóng nguồn trước hiệu ứng");
  await app.press("id:select-bass");
  current={...seed,revision:8,project:{...seed.project,tracks:[good,{...other,startFrame:last-1}]}};
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:load-source-peaks"));
  expect(app.shows("id:source-peaks-outside")).toBe(false);
  await app.press("id:load-source-peaks");
  await app.waitUntil(()=>app.enabled("id:load-source-peaks"));
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,trackId:good.id},{revision:8,trackId:other.id},
  ]);
});

test("source waveform explains Mute precedence and solo exclusion without reading",async()=>{
  let current=empty;
  const app=await open("./main.tsx",{width:1024,height:660,platform:"web",network:{
    "GET */api/state":()=>({body:current})
  }});
  const control="id:load-source-peaks", note="id:source-peaks-routing";
  const muted="Kênh đang tắt tiếng. Bật tiếng để đọc dạng sóng.";
  const excluded="Kênh không nằm trong nhóm Solo. Bật Solo cho kênh hoặc tắt Solo ở các kênh khác.";
  await app.waitFor(control);
  await app.waitUntil(()=>app.enabled(control));
  expect(app.shows(note)).toBe(false);
  const route=async(tracks:Track[],text?:string)=>{
    current={...empty,revision:current.revision+1,project:{...project,tracks}};
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
    if(text) {
      await app.waitFor(text);
      expect(app.shows(note)).toBe(true);
      expect(app.enabled(control)).toBe(false);
    } else {
      await app.waitUntil(()=>app.enabled(control));
      expect(app.shows(note)).toBe(false);
    }
  };
  await route([{...key,mute:true},bass],muted);
  await route([{...key,mute:true,solo:true},bass],muted);
  expect(app.shows(excluded)).toBe(false);
  await route([key,{...bass,solo:true}],excluded);
  expect(app.shows(muted)).toBe(false);
  await route([key,bass]);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});
