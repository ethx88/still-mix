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
