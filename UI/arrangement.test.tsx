import { expect, open, test, type OpenOptions } from "nsh/test";
import { bridgePort } from "./connection";
import type { Project, Track, Report } from "./session";

const compact:OpenOptions={platform:"macos",width:1024,height:660,colorScheme:"dark"};
const preview="http://127.0.0.1:"+bridgePort+"/media/Stillmix-preview-r7-aaaaaaaaaaaa.wav?token="+"b".repeat(64);
const track=(id:string,instrument=id):Track=>({
  id,name:id,instrument,mute:false,solo:false,pan:0,lowDb:0,highDb:0,send:0,gainDb:-4
});
const demo=():Project=>({name:"Fixture",bpm:96,bars:4,masterDb:-3,
  tracks:["guitar","piano","drums","bass"].map(id=>track(id))});
const state=(project=demo())=>({project,revision:7,inputs:[],report:null,previewUrl:null,exportPath:null,
  job:{state:"idle",kind:null,message:""}});
const report:Report={frames:480_000,duration:10,sampleRate:48_000,channels:2,bits:24,peakDb:-18,
  peaks:Array(96).fill(.125),overSamples:0,clippedSamples:0,reductionDb:0,tracks:[]};

test("default arrangement: drum and pitched scores, aligned lanes and independent collapsible inspector",async()=>{
  const app=await open("./main.tsx",{...compact,network:{"GET */api/state":{body:state()}}});
  await app.waitFor("id:region-bass");
  expect(app.accessibility("id:nav-arrange")?.selected).toBe(true);
  expect(app.shows("id:mix-scroll")).toBe(false);
  expect(app.accessibility("id:region-guitar")?.label).toContain("32 lần phát nốt");
  expect(app.accessibility("id:region-drums")?.label).toContain("53 lần phát nốt");
  expect(app.accessibility("id:region-bass")?.label).toContain("16 lần phát nốt");
  for(const [width,height] of [[1024,660],[1192,776],[1440,960]]) {
    await app.setViewport(width,height);
    const ruler=app.layout("id:ruler")!;
    for(const id of ["ruler","region-guitar","region-piano","region-drums","region-bass","overview","playhead"]) {
      const r=app.layout("id:"+id)!;
      expect(r.clipped).toBe(false);
      expect(Math.abs(r.x-ruler.x)).toBeLessThan(1);
      expect(Math.abs(r.width-ruler.width)).toBeLessThan(1);
    }
    for(const id of ["inspector","add-track","master-comp","nav-arrange","export","preview","clock","undo","play","loop","bars-edit"]) {
      const box=app.layout("id:"+id)!;
      expect(box.clipped).toBe(false);
      expect(box.x+box.width).toBeLessThan(width+1);
    }
  }
  const initial=app.layout("id:ruler")!.width;
  await app.press("id:inspector");
  expect(app.shows("id:channel-name")).toBe(false);
  expect(app.layout("id:ruler")!.width).toBeGreaterThan(initial+200);
  await app.press("id:region-piano");
  expect(app.shows("id:channel-name")).toBe(true);
  expect(app.accessibility("id:select-piano")?.selected).toBe(true);
  expect(app.accessibility("id:region-piano")?.selected).toBe(true);
  await app.press("id:ruler");
  expect(app.audio()).toEqual([]);
  await app.press("id:nav-mix");
  expect(app.shows("id:wave")).toBe(true);
  expect(app.shows("id:ruler")).toBe(false);
  expect(app.accessibility("id:select-piano")?.selected).toBe(true);
  await app.press("id:select-drums");
  await app.press("id:nav-arrange");
  expect(app.accessibility("id:region-drums")?.selected).toBe(true);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
});

test("arrangement: header mute, solo and gain commit once, share history and invalidate the preview",async()=>{
  const data=state();
  const app=await open("./main.tsx",{...compact,network:{
    "GET */api/state":()=>({body:{...data,previewUrl:preview,report}}),
    "POST */api/mix":q=>{
      const {trackId,changes}=JSON.parse(q.body!);
      Object.assign(data.project.tracks.find(t=>t.id===trackId)!,changes);data.revision++;
      return {body:data};
    }
  }});
  await app.waitFor("id:region-piano");
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.press("id:solo-drums");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.accessibility("id:region-guitar")?.label).toContain("Đang tắt");
  expect(app.enabled("id:play")).toBe(false);
  await app.press("id:mute-drums");
  await app.waitFor("Chưa có bản nghe thử cho r9");
  expect(edits()).toEqual([{revision:7,trackId:"drums",changes:{solo:true}},
    {revision:8,trackId:"drums",changes:{mute:true}}]);
  await app.dragAndHold("label:Âm lượng piano",{x:-22});
  expect(edits().length).toBe(2);
  await app.drop();
  await app.waitFor("Chưa có bản nghe thử cho r10");
  expect(edits().length).toBe(3);
  expect(edits()[2].changes.gainDb).toBeLessThan(-4);
  await app.press("id:nav-mix");
  await app.press("id:undo");
  await app.waitFor("Chưa có bản nghe thử cho r11");
  expect(edits()[3]).toEqual({revision:10,trackId:"piano",changes:{gainDb:-4}});
  expect(app.accessibility("id:mute-drums")?.selected).toBe(true);
  expect(app.accessibility("id:solo-drums")?.selected).toBe(true);
});

test("arrangement: continuous ruler seeks, no synthetic audio or accidental restart across the mixer",async()=>{
  let stale=false;
  const app=await open("./main.tsx",{...compact,network:{"GET */api/state":()=>({body:
    stale?{...state(),revision:8}:{...state(),report,previewUrl:preview}})}});
  await app.waitFor("Dựng lại");
  expect(app.audio().length).toBe(0);
  const width=app.layout("id:ruler")!.width;
  await app.press("id:ruler",{position:{x:width*.525,y:20}});
  expect(app.audio().at(-1)?.command).toBe("seek");
  expect(Math.abs((app.audio().at(-1)?.position??0)-5.25)).toBeLessThan(.03);
  expect(app.shows("03 : 1")).toBe(true);
  const calls=app.audio().length;
  await app.press("id:nav-mix");
  await app.press("id:nav-arrange");
  expect(app.audio().length).toBe(calls);
  expect(app.shows("00:05 / 00:10")).toBe(true);
  stale=true;
  await app.press("id:refresh");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.audio().at(-1)?.command).toBe("close");
  await app.press("id:ruler");
  expect(app.audio().at(-1)?.command).toBe("close");
  expect(app.shows("00:00 / 00:10")).toBe(true);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
});

test("arrangement: a saved WAV marker becomes a confirmed placed interval, not a guessed stem waveform",async()=>{
  const wav={...track("keys","wav"),startFrame:48_000,trimInFrame:12_000,trimOutFrame:36_000};
  const project={...demo(),tracks:[wav]};
  const body=state(project);
  let ready=false, changed=false;
  const rendered={...body,previewUrl:preview,report:{...report,tracks:[{
    id:"keys",startFrame:48_000,trimInFrame:12_000,trimOutFrame:36_000,sourceSampleRate:96_000,
    sourceFrames:96_000,convertedFrames:48_000,placedFrames:24_000,paddedFrames:456_000,active:true,peakDb:-21
  }]}};
  const app=await open("./main.tsx",{...compact,network:{
    "GET */api/state":()=>({body:changed?{...rendered,revision:8}:ready?rendered:body}),
    "POST */api/preview":()=>{ready=true;return {body:rendered};}
  }});
  await app.waitFor("id:region-keys");
  const label=()=>app.accessibility("id:region-keys")?.label;
  expect(label()).toContain("Vào 1 s · Chưa rõ độ dài");
  expect(app.shows("id:wav-start")).toBe(true);
  expect(app.layout("id:start-later")?.clipped).toBe(false);
  await app.press("id:preview");
  await app.waitFor("Dựng lại");
  expect(label()).toContain("Vào 1 s · Trong bản phối 0,5 s");
  expect(app.texts()).toContain("1,5 s");
  expect(app.shows("id:wave-250")).toBe(false);
  await app.press("id:wav-trim");
  await app.clear("id:trim-in");
  await app.type("id:trim-in","0,333");
  expect(label()).toContain("Trong bản phối 0,5 s");
  await app.press("id:inspector");
  await app.press("id:region-keys");
  await app.press("id:wav-trim");
  expect(app.value("id:trim-in")).toBe("0,333");
  changed=true;
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:refresh"));
  expect(label()).toContain("Vào 1 s · Chưa rõ độ dài");
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);
});

test("arrangement: 64 bars at 60 BPM, 16 tracks scroll while the ruler stays in place",async()=>{
  const tracks=Array.from({length:16},(_,i)=>track("wav"+i,"wav"));
  tracks[15].startFrame=12_287_999;
  const project={...demo(),tracks,bpm:60,bars:64};
  const app=await open("./main.tsx",{...compact,network:{"GET */api/state":{body:state(project)}}});
  await app.waitFor("id:ruler");
  expect(app.enabled("id:add-track")).toBe(false);
  expect(app.shows("00:00 / 04:16")).toBe(true);
  const y=app.layout("id:ruler")!.y;
  await app.scroll("id:lane-scroll",3000);
  expect(app.layout("id:region-wav15")?.clipped).toBe(false);
  expect(app.layout("id:ruler")!.y).toBe(y);
  await app.press("id:region-wav15");
  expect(app.texts()).toContain("255,99998 s");
  expect(app.enabled("id:start-later")).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});
