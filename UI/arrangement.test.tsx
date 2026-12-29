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
  await app.dragAndHold("label:Âm lượng kênh 2 · piano",{x:-22});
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

test("selected source clock discloses only explicit verified conversion, same names and compact row",async()=>{
  const a={...track("a","wav"),name:"Jazz",file:"Inputs/A.wav",startFrame:37,trimInFrame:31,trimOutFrame:4001},
    b={...track("b","wav"),name:"Jazz",file:"Inputs/B.wav",startFrame:8191},
    c={...track("c","wav"),name:"Jazz",file:"Inputs/C.wav",startFrame:14000};
  const p={...demo(),bars:1,bpm:120,tracks:[a,b,c]};
  const base=state(p), rows:Report["tracks"]=[
    {id:"a",peakDb:-20,active:true,sourceSampleRate:44100,sourceFrames:5513,convertedFrames:6001,
      startFrame:37,trimInFrame:31,trimOutFrame:4001,placedFrames:3970,paddedFrames:92030},
    {id:"b",peakDb:-20,active:true,sourceSampleRate:96000,sourceFrames:12503,convertedFrames:6252,
      startFrame:8191,placedFrames:6252,paddedFrames:89748},
    {id:"c",peakDb:-20,active:true,sourceFrames:5841,startFrame:14000,placedFrames:5841,paddedFrames:90159}
  ];
  const measured:Report={...report,frames:96000,duration:2,tracks:rows};
  const ready={...base,previewUrl:preview,report:measured};
  let snapshot:object=base, offline=false;
  const app=await open("./main.tsx",{...compact,platform:"linux",clock:{},network:{
    "GET */api/state":()=>offline?{delay:500,error:"offline"}:{delay:100,body:snapshot}
  }});
  const source="id:selection-source";
  const check=async(id:string,text:string,hz?:string)=>{
    await app.press("id:select-"+id);
    if(app.layout(source)?.clipped) await app.scroll("id:inspector-scroll",700);
    expect(app.texts()).toContain(text);
    expect(app.accessibility(source)?.label).toBe(hz?"WAV nguồn "+hz+" kHz; mốc mẫu quy đổi 48 kHz theo bản dựng đã xác nhận.":text);
    expect(app.layout(source)?.clipped).toBe(false);
  };
  const sync=async(next:object)=>{
    snapshot=next;await app.press("id:refresh");
    expect(app.shows("WAV · 44,1 → 48 kHz")).toBe(false);
    expect(app.shows("WAV · 96 → 48 kHz")).toBe(false);
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  await app.waitFor("id:region-a");
  expect(app.texts()).toContain("WAV");
  await sync(ready);
  for(const [w,h] of [[1024,660],[1440,900]]) {
    await app.setViewport(w,h);
    await check("a","WAV · 44,1 → 48 kHz","44,1");
    await check("b","WAV · 96 → 48 kHz","96");
    await check("c","WAV");
  }
  const muted={...b,mute:true}, pm={...p,tracks:[a,muted,c]};
  await sync({...ready,project:pm,report:{...measured,tracks:[rows[0],{...rows[1],active:false},rows[2]]}});
  await check("b","WAV · 96 → 48 kHz","96");
  await sync({...ready,report:{...measured,tracks:[rows[0],{...rows[1],convertedFrames:6251},rows[2]]}});
  await check("b","WAV");
  await sync({...ready,revision:8});await check("a","WAV"); // old URL
  await sync({...ready,previewUrl:null,exportPath:"Exports/legacy.wav"});await check("a","WAV");
  const master={...ready,previewUrl:null,exportPath:"/Fixture/Exports/Current.wav",exportId:"a".repeat(32)};
  await sync(master);await check("a","WAV · 44,1 → 48 kHz","44,1");
  await sync({...master,revision:8});await check("a","WAV"); // same opaque receipt is not current
  await sync({...ready,job:{state:"error",kind:"preview",message:"Lỗi thử nghiệm"}});await check("a","WAV");
  await sync(ready);await check("a","WAV · 44,1 → 48 kHz","44,1");
  offline=true;await sync(ready);await check("a","WAV");
  offline=false;await sync(ready);await check("b","WAV · 96 → 48 kHz","96");
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.audio()).toEqual([]);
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

test("scoped ↑↓ follow the channel name or the clip, keep zoom, stop at both edges and leave other controls alone",async()=>{
  const app=await open("./main.tsx",{...compact,platform:"linux",network:{"GET */api/state":{body:state()}}});
  await app.waitFor("id:select-guitar");
  await app.press("id:zoom-in");
  await app.press("id:pan-right");
  const check=(id:string)=>{
    expect(app.accessibility("id:select-"+id)?.selected).toBe(true);
    expect(app.accessibility("id:region-"+id)?.selected).toBe(true);
    expect(app.shows("00:02,500 – 00:07,500")).toBe(true);
  };
  for(const part of ["select","region"]) {
    await app.press("id:"+part+"-piano");
    check("piano");
    for(const key of ["left","right","shift+down","ctrl+up"]) {
      await app.keyboard.press(key); check("piano");
    }
    for(const [key,id] of [["up","guitar"],["up","guitar"],["down","piano"],["down","drums"],["down","bass"],["down","bass"],["up","drums"]]) {
      await app.keyboard.press(key); check(id);
    }
  }
  await app.press("id:bars-edit");
  await app.clear("id:bars-input");
  await app.type("id:bars-input","24");
  await app.keyboard.press("down");
  await app.keyboard.press("up");
  check("drums");
  expect(app.value("id:bars-input")).toBe("24");
  await app.press("id:bars-cancel");
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.audio()).toEqual([]);
});

test("16 lanes: follow a distant WAV vertically by keyboard without loading audio, scrolling time, muting or changing the project",async()=>{
  const p=demo();
  const keys=Array.from({length:12},(_,i)=>"wave"+i);
  p.tracks.push(...keys.map(id=>({...track(id,"wav"),file:"Inputs/"+id+".wav",startFrame:8*48000})));
  const app=await open("./main.tsx",{...compact,platform:"linux",network:{"GET */api/state":{body:state(p)}}});
  await app.waitFor("id:select-bass");
  await app.press("id:zoom-in");
  await app.press("id:select-bass");
  for(const id of keys) {
    await app.keyboard.press("down");
    expect(app.accessibility("id:select-"+id)?.selected).toBe(true);
    expect(app.layout("id:row-"+id)?.clipped).toBe(false);
    expect(app.shows("00:00,000 – 00:05,000")).toBe(true);
  }
  await app.press("id:region-wave11");
  for(let i=14;i>=0;i--) {
    await app.keyboard.press("up");
    const id=p.tracks[i].id;
    expect(app.accessibility("id:region-"+id)?.selected).toBe(true);
    expect(app.layout("id:row-"+id)?.clipped).toBe(false);
  }
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.audio()).toEqual([]);
});

test("focus follows the current WAV ID, not stale row numbers after external rename, move, removal or replacement",async()=>{
  const a={...track("a","wav"),file:"Inputs/A.wav",name:"Jazz"}, b={...track("b","wav"),file:"Inputs/B.wav",name:"Jazz"};
  const synth=track("piano");
  const make=(revision:number,tracks:Track[])=>({...state({...demo(),tracks}),revision});
  let data=make(7,[synth,a,b]);
  const app=await open("./main.tsx",{...compact,platform:"linux",clock:{},network:{
    "GET */api/state":()=>({body:data})
  }});
  await app.waitFor("id:region-a");
  const clipLabel=(id:string)=>app.accessibility("id:region-"+id)?.label;
  expect(clipLabel("a")).toContain("Kênh 2 · Jazz. WAV");
  expect(clipLabel("b")).toContain("Kênh 3 · Jazz. WAV");
  await app.press("id:region-a");
  const step=async(revision:number,tracks:Track[])=>{
    data=make(revision,tracks);
    await app.clock!.fastForward(5500);
    await app.waitFor("Chưa có bản nghe thử cho r"+revision);
  };
  await step(8,[{...a,name:"A2"},b,synth]);
  expect(clipLabel("a")).toContain("Kênh 1 · A2. WAV");
  expect(clipLabel("b")).toContain("Kênh 2 · Jazz. WAV");
  await app.keyboard.press("down");
  expect(app.accessibility("id:region-b")?.selected).toBe(true);
  await step(9,[a,{...track("c","wav"),file:"Inputs/C.wav"},synth]);
  expect(app.shows("id:region-b")).toBe(false);
  expect(app.accessibility("id:region-a")?.selected).toBe(true);
  expect(clipLabel("a")).toContain("Kênh 1 · Jazz. WAV");
  await app.keyboard.press("down");
  expect(app.accessibility("id:region-a")?.selected).toBe(true);
  await app.press("id:region-a");
  await app.keyboard.press("down");
  expect(app.accessibility("id:region-c")?.selected).toBe(true);
  expect(app.requests().map(q=>q.method)).toEqual(["GET","GET","GET"]);
  expect(app.audio()).toEqual([]);
});

test("arrows editing WAV trim fields never switch track; changing tracks leaves a draft in its own clip",async()=>{
  const tracks=["a","b","c"].map(id=>({...track(id,"wav"),file:"Inputs/"+id+".wav"}));
  const app=await open("./main.tsx",{...compact,platform:"linux",network:{"GET */api/state":{body:state({...demo(),tracks})}}});
  await app.waitFor("id:region-a");
  await app.press("id:region-a"); await app.keyboard.press("down");
  expect(app.accessibility("id:select-b")?.selected).toBe(true);
  await app.press("id:wav-trim");
  for(const [id,value] of [["id:trim-in","0.2"],["id:trim-out","0.7"]]) {
    await app.clear(id); await app.type(id,value);
    await app.keyboard.press("up"); await app.keyboard.press("down");
    expect(app.accessibility("id:select-b")?.selected).toBe(true);
    expect(app.value(id)).toBe(value);
  }
  await app.press("id:region-b"); await app.keyboard.press("down");
  expect(app.accessibility("id:select-c")?.selected).toBe(true);
  await app.press("id:wav-trim");
  expect(app.value("id:trim-out")).toBe("");
  await app.press("id:region-c"); await app.keyboard.press("up");
  await app.press("id:wav-trim");
  expect(app.value("id:trim-in")).toBe("0.2");
  expect(app.value("id:trim-out")).toBe("0.7");
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("mixer strip: explicit name selection takes focus away from M/S, including a reselected channel",async()=>{
  const tracks=["drums","bass","lead"].map(id=>({...track(id,"wav"),file:"Inputs/"+id+".wav"}));
  const body=state({...demo(),tracks});
  const app=await open("./main.tsx",{...compact,platform:"linux",network:{
    "GET */api/state":()=>({body}),
    "POST */api/mix":q=>{
      const {trackId,changes}=JSON.parse(q.body!);
      Object.assign(body.project.tracks.find(t=>t.id===trackId)!,changes);
      body.revision++;
      return {body};
    }
  }});
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.waitFor("id:region-lead");
  await app.press("id:region-lead");
  await app.press("id:nav-mix");
  await app.waitFor("id:mix-scroll");
  expect(app.accessibility("id:select-lead")?.selected).toBe(true);
  await app.press("id:select-drums");
  for(const key of ["enter","space"]) {
    // Tab reaches M on the old channel, then M on the already selected one.
    await app.keyboard.press("tab");
    await app.press("id:select-bass");
    await app.keyboard.press(key);
    expect(app.accessibility("id:select-bass")?.selected).toBe(true);
    expect(edits()).toEqual([]);
  }
  // A deliberate Tab + Enter still operates M, now only on bass.
  await app.keyboard.press("tab");
  await app.keyboard.press("enter");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(edits()).toEqual([{revision:7,trackId:"bass",changes:{mute:true}}]);
  await app.press("id:nav-arrange");
  expect(app.accessibility("id:region-bass")?.selected).toBe(true);
  expect(app.accessibility("id:mute-drums")?.selected).toBe(false);
  expect(app.accessibility("id:mute-bass")?.selected).toBe(true);
  expect(app.accessibility("id:clock")?.name).toBe("00:00 / 00:10");
  expect(edits().length).toBe(1);
});

test("channel gain retains arrow controls without navigating",async()=>{
  const data=state();
  const app=await open("./main.tsx",{...compact,platform:"linux",network:{
    "GET */api/state":{body:data},
    "POST */api/mix":q=>{
      const {trackId,changes}=JSON.parse(q.body!);
      Object.assign(data.project.tracks.find(t=>t.id===trackId)!,changes);
      data.revision++;
      return {body:data};
    }
  }});
  await app.waitFor("id:select-piano");
  await app.press("id:select-piano");
  for(let i=0;i<3;i++) await app.keyboard.press("tab");
  const val=()=>Number(app.accessibility("label:Âm lượng kênh 2 · piano")!.value);
  const before=val();
  await app.keyboard.press("up");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.accessibility("id:select-piano")?.selected).toBe(true);
  expect(val()).toBe(before+.5);
  // A POST briefly locks all faders, so explicitly place focus again.
  await app.press("id:select-piano");
  for(let i=0;i<3;i++) await app.keyboard.press("tab");
  await app.keyboard.press("down");
  await app.waitFor("Chưa có bản nghe thử cho r9");
  expect(val()).toBe(before);
  expect(app.accessibility("id:select-piano")?.selected).toBe(true);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,trackId:"piano",changes:{gainDb:-3.5}},
    {revision:8,trackId:"piano",changes:{gainDb:-4}}
  ]);
});

test("12 tracks: reveal current row on mixer / timeline entry, never hijack manual scrolling or focus",async()=>{
  const p=demo();
  p.tracks.push(...Array.from({length:8},(_,i)=>({...track("stem"+i,"wav"),file:"Inputs/Stem"+i+".wav"})));
  let data={...state(p),previewUrl:preview,report};
  const app=await open("./main.tsx",{...compact,platform:"linux",network:{
    "GET */api/state":()=>({body:data})
  }});
  await app.waitFor("id:row-stem7");
  const visible=(id:string)=>{
    const row=app.layout("id:row-"+id)!;
    const pane=app.layout(app.shows("id:mix-scroll")?"id:mix-scroll":"id:lane-scroll")!;
    return !row.clipped && row.y>=pane.y-1 && row.y+row.height<=pane.y+pane.height+1;
  };
  const master=app.layout("id:master")!.y;
  const check=(id:string)=>{
    expect(app.accessibility("id:select-"+id)?.selected).toBe(true);
    expect(visible(id)).toBe(true);
    expect(app.layout("id:master")?.clipped).toBe(false);
    expect(app.layout("id:master")?.y).toBe(master);
  };
  const sync=async()=>{
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  check("guitar");
  await app.press("id:nav-mix");
  check("guitar");
  expect(app.layout("id:wave")?.clipped).toBe(false);
  await app.press("id:nav-arrange");
  await app.press("id:zoom-in");
  await app.scroll("id:lane-scroll",2300);
  await app.press("id:select-stem7");
  check("stem7");
  await app.press("id:nav-mix");
  check("stem7");
  await app.scroll("id:mix-scroll",-2300);
  await sync();
  expect(visible("guitar")).toBe(true);
  expect(visible("stem7")).toBe(false);
  await app.scroll("id:mix-scroll",2300);
  await app.press("id:select-stem6");
  check("stem6");
  await app.press("id:nav-arrange");
  check("stem6");
  expect(app.shows("2×")).toBe(true);
  await app.keyboard.press("up");
  expect(app.accessibility("id:select-stem6")?.selected).toBe(true);
  await app.scroll("id:lane-scroll",-2300);
  await sync();
  expect(visible("guitar")).toBe(true);
  expect(visible("stem6")).toBe(false);
  data={...data,revision:8,project:{...p,tracks:p.tracks.filter(t=>t.id!=="stem6")},previewUrl:preview.replace("r7-","r8-")};
  await sync();
  expect(app.shows("id:row-stem6")).toBe(false);
  await app.press("id:nav-mix");
  check("guitar");
  expect(app.layout("id:wave")?.clipped).toBe(false);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.audio()).toEqual([]);
});

test("pinned inspector identifies the selected WAV after both panes scroll; duplicate names follow ID and row order",async()=>{
  const tracks=Array.from({length:16},(_,i)=>({
    ...track("w"+i,"wav"),name:i>=14?"Jazz":"Stem "+(i+1),file:"Inputs/"+i+".wav",
    startFrame:12000*(i+1),trimInFrame:2400
  }));
  const make=(revision:number,list:Track[])=>({...state({...demo(),bars:64,bpm:120,tracks:list}),
    revision,sourcePeaksAvailable:true});
  let data=make(7,tracks);
  const app=await open("./main.tsx",{...compact,platform:"linux",clock:{},network:{
    "GET */api/state":()=>({body:data})
  }});
  await app.waitFor("id:channel-name");
  const panel="id:inspector-scroll", heading="id:channel-name";
  const top=app.layout(heading)!, master=app.layout("id:master")!;
  const check=(position:number)=>{
    const t=data.project.tracks[position-1], title="Kênh "+position+" · "+t.name;
    expect(app.accessibility("id:select-"+t.id)?.selected).toBe(true);
    expect(app.accessibility(heading)?.label).toBe(title);
    const box=app.layout(heading)!;
    expect(box.clipped).toBe(false);
    expect(box.height).toBe(top.height);
    expect(box.y).toBe(top.y);
    expect(box.y+box.height).toBeLessThan(app.layout(panel)!.y+1);
    expect(app.layout("id:master")?.y).toBe(master.y);
    expect(app.layout("id:master-comp")?.clipped).toBe(false);
  };
  check(1);
  await app.scroll("id:lane-scroll",4000);
  await app.press("id:select-w15");
  await app.press("id:wav-trim");
  await app.scroll(panel,1400);
  expect(app.layout("id:load-source-peaks")?.clipped).toBe(false);
  check(16);
  await app.press("id:select-w14");
  check(15);
  await app.keyboard.press("down");
  check(16);
  await app.scroll("id:lane-scroll",-4000);
  expect(app.layout("id:row-w15")?.clipped).toBe(true);
  expect(app.layout("id:wav-trim")?.clipped).toBe(true);
  check(16);
  await app.scroll(panel,-1400);
  await app.press("id:nav-mix");
  await app.scroll(panel,1400);
  await app.scroll("id:mix-scroll",-4000);
  expect(app.layout("id:row-w15")?.clipped).toBe(true);
  expect(app.layout("id:flat")?.clipped).toBe(false);
  expect(app.layout("id:trim-reset")?.clipped).toBe(false);
  check(16);

  const sync=async(list:Track[])=>{
    data=make(data.revision+1,list);
    await app.clock!.fastForward(5500);
    await app.waitFor(list.length?"Chưa có bản nghe thử cho r"+data.revision:"id:empty-workspace");
  };
  await sync([...tracks.slice(0,14),tracks[15],tracks[14]]);
  check(15);
  const renamed={...tracks[15],name:"Đàn "+"W".repeat(92)};
  await sync([...tracks.slice(0,14),renamed,tracks[14]]);
  check(15);
  await sync(tracks.slice(0,15));
  check(1);
  await sync([]);
  expect(app.shows(heading)).toBe(false);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.audio()).toEqual([]);
});

test("Mute and Solo name the current row even for long duplicate names, reordered and removed in both views",async()=>{
  const name="Jazz · đàn phím thu gần micro "+"Á".repeat(20);
  const a={...track("a","wav"),name,file:"Inputs/1.wav",mute:true};
  const b={...track("b","wav"),name,file:"Inputs/2.wav",solo:true};
  const lead=track("guitar");
  let tracks=[lead,a,b], revision=7;
  const app=await open("./main.tsx",{...compact,platform:"linux",network:{
    "GET */api/state":()=>({body:{...state({...demo(),tracks}),revision}})
  }});
  await app.waitFor("id:mute-b");
  await app.waitUntil(()=>app.enabled("id:mute-b"));
  const check=()=>{
    tracks.forEach((t,i)=>{
      for(const key of ["mute","solo"] as const){
        const node=app.accessibility("id:"+key+"-"+t.id)!;
        expect(node.name).toBe((key==="mute"?"Tắt tiếng":"Solo")+" kênh "+(i+1)+" · "+t.name);
        expect(node.role).toBe("button");
        expect(node.selected).toBe(t[key]);
        expect(node.disabled).toBe(false);
      }
    });
  };
  const refresh=async(list:Track[])=>{
    tracks=list;
    revision++;
    await app.press("id:refresh");
    await app.waitFor("Chưa có bản nghe thử cho r"+revision);
    await app.waitUntil(()=>app.enabled("id:refresh"));
    check();
  };
  await app.press("id:select-a");
  for(const view of ["arrange","mix"]){
    if(view==="mix") await app.press("id:nav-mix");
    check();
    await refresh([lead,b,a]);
    await refresh([b,a]);
    expect(app.shows("id:mute-guitar")).toBe(false);
    expect(app.accessibility("id:select-a")?.selected).toBe(true);
    await refresh([lead,a,b]);
  }
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.audio()).toEqual([]);
});
