import { expect, open, test, type OpenOptions, type StubRequest } from "nsh/test";
import { bridgePort } from "./connection";

const host="http://127.0.0.1:"+bridgePort;
function project() {
  return {name:"Headless",bpm:96,bars:4,masterDb:-3,
    tracks:["guitar","piano","drums","bass"].map((id,i)=>({
      id,name:id.toUpperCase(),instrument:id,gainDb:-3-i,pan:.12,solo:false,mute:false,lowDb:0,highDb:0,send:.2
    }))};
}
function state() {
  return {revision:7,project:project(),inputs:["Stem.wav"],
    job:{state:"idle",kind:null,message:""},previewUrl:null,exportPath:null,report:null};
}
const desktop:OpenOptions={platform:"macos",width:1192,height:776,colorScheme:"dark"};
async function fixture(data=state()) {
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":(q:StubRequest)=>{
      const command=JSON.parse(q.body!);
      if(command.revision!==data.revision) return {status:409};
      const target=command.trackId==="master"?data.project:data.project.tracks.find(t=>t.id===command.trackId);
      Object.assign(target!,command.changes);
      data.revision++;
      return {body:data};
    }}});
  await app.waitFor("id:row-guitar");
  return app;
}

test("layout: all controls fit at the default size; compact window can scroll",async()=>{
  const app=await fixture();
  for(const id of ["wave","gain-guitar","master","solo-drums","channel-name","low","row-bass","flat","nav-tasks","status"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
  await app.setViewport(1024,660);
  expect(app.layout("id:gain-guitar")!.width).toBeGreaterThan(110);
  expect(app.layout("id:master")?.clipped).toBe(false);
  expect(app.layout("id:bars-up")!.x+32).toBeLessThan(1024);
  await app.scroll("id:mix-scroll",160);
  expect(app.layout("id:flat")?.clipped).toBe(false);
  expect(app.layout("id:row-bass")?.clipped).toBe(false);
});

test("faders commit once at drop; changes target selected channel and current revision",async()=>{
  const app=await fixture();
  const mutations=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.dragAndHold("label:Âm lượng GUITAR",{x:-45});
  expect(mutations().length).toBe(0);
  await app.drop();
  expect(mutations().length).toBe(1);
  expect(mutations()[0].changes.gainDb).toBeLessThan(-5);
  await app.press("id:select-piano");
  await app.drag("label:Trái / phải",{x:31});
  expect(mutations()[1]).toMatchObject({trackId:"piano",revision:8});
  expect(mutations()[1].changes.pan).toBeGreaterThan(.12);
  await app.drag("label:Âm trầm",{x:-20});
  await app.drag("label:Âm cao",{x:20});
  await app.drag("label:Độ vang",{x:20});
  expect(mutations()[2].changes.lowDb).toBeLessThan(0);
  expect(mutations()[3].changes.highDb).toBeGreaterThan(0);
  expect(mutations()[4].changes.send).toBeGreaterThan(.2);
  await app.press("id:flat");
  expect(mutations()[5]).toEqual({revision:12,trackId:"piano",changes:{pan:0,lowDb:0,highDb:0,send:0}});
  await app.drag("label:Âm lượng",{x:-22});
  expect(mutations()[6].trackId).toBe("master");
  expect(mutations()[6].changes.masterDb).toBeLessThan(-3);
  await app.press("id:bpm-up");
  await app.press("id:bars-down");
  expect(app.texts()).toContain("97 BPM");
  expect(app.texts()).toContain("3 ô nhịp");
});

test("revision conflict reloads the project and does not retry a stale command",async()=>{
  const data=state();
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":()=>{data.revision++;data.project.name="Agent edit";return {status:409};}
  }});
  await app.press("id:solo-drums");
  await app.waitFor("Agent edit");
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);
  expect(app.accessibility("id:solo-drums")?.selected).toBe(false);
  expect(app.texts().some(t=>t.includes("Dự án đã thay đổi"))).toBe(true);
});

test("sources: only the chosen WAV is linked and unlink never deletes",async()=>{
  const data=state();
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":{body:data},
    "POST */api/import":{body:{...data,revision:8,project:{...data.project,tracks:[
      ...data.project.tracks,{...data.project.tracks[0],id:"stem1",instrument:"wav",name:"Stem",file:"Inputs/Stem.wav"}
    ]}}},
    "POST */api/remove":{body:{...data,revision:9}}
  }});
  await app.press("id:nav-sources");
  await app.press("id:import-Stem.wav");
  await app.press("id:remove-Stem.wav");
  expect(app.shows("id:import-Stem.wav")).toBe(true);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,name:"Stem.wav"},{revision:8,trackId:"stem1"}
  ]);
});

test("documents remain navigable while offline; retry loads the mixer",async()=>{
  let online=false;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>online?{body:state()}:{error:"offline"}
  }});
  expect(app.enabled("id:export")).toBe(false);
  for(const page of ["prd","journal","tasks"]) {
    await app.press("id:nav-"+page);
    expect(app.shows("id:doc-"+page)).toBe(true);
    expect(app.texts().some(t=>t.length>42)).toBe(true);
  }
  await app.press("id:nav-mix");
  online=true;
  await app.press("id:refresh");
  await app.waitFor("id:select-guitar");
  expect(app.enabled("id:export")).toBe(true);
});

test("foreign media URL is not passed to a player",async()=>{
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":{body:{...state(),previewUrl:host+".invalid/media/stem.wav"}}
  }});
  expect(app.shows("id:play")).toBe(false);
  expect(app.shows("id:empty-workspace")).toBe(false);
  expect(app.audio().length).toBe(0);
});

test("stop during a delayed playback check cancels the pending start",async()=>{
  const data={...state(),previewUrl:host+"/media/fixture.wav"};
  let reads=0;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data,delay:reads++===0?0:300})
  }});
  await app.waitFor("Dựng lại");
  await app.press("id:play");
  await app.press("id:stop");
  await app.wait(400);
  expect(app.audio().length).toBe(0);
  expect(app.shows("Phát")).toBe(true);
});

test("freshness check refuses to resume a preview after an external edit",async()=>{
  let revision=7;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:{...state(),revision,previewUrl:revision===7?host+"/media/fixture.wav":null}})
  }});
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  await app.press("id:play");
  revision++;
  await app.press("id:play");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.audio().filter(a=>a.command==="resume").length).toBe(1);
  expect(app.audio().at(-1)?.command).toBe("close");
});

test("empty workspace: no fake waveform or bounce; first WAV enables the mix and removing it blocks again",async()=>{
  const base=state();
  const empty={...base,inputs:[] as string[],project:{...base.project,name:"Untitled",tracks:[]}};
  const files=["Stem.wav"];
  const stem={...base.project.tracks[0],id:"stem1",name:"Stem",instrument:"wav",file:"Inputs/Stem.wav"};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>({body:empty}),
    "POST */api/import":{body:{...empty,revision:8,inputs:files,project:{...empty.project,tracks:[stem]}}},
    "POST */api/remove":{body:{...empty,revision:9,inputs:files}}
  }});
  await app.waitFor("id:empty-workspace");
  expect(app.layout("id:empty-sources")?.clipped).toBe(false);
  for(const id of ["play","wave","peak","clock","channel-name"]) expect(app.shows("id:"+id)).toBe(false);
  expect(app.enabled("id:preview")).toBe(false);
  expect(app.enabled("id:export")).toBe(false);
  await app.press("id:nav-output");
  expect(app.enabled("id:export")).toBe(false);
  await app.press("id:empty-sources");
  expect(app.shows("Chưa có tệp WAV trong Inputs/.")).toBe(true);
  empty.inputs=files;
  await app.press("id:scan");
  await app.press("id:import-Stem.wav");
  await app.press("id:sources-mix");
  expect(app.shows("id:empty-workspace")).toBe(false);
  expect(app.shows("id:row-stem1")).toBe(true);
  expect(app.enabled("id:preview")).toBe(true);
  expect(app.enabled("id:export")).toBe(true);
  await app.press("id:nav-sources");
  await app.press("id:remove-Stem.wav");
  await app.press("id:nav-mix");
  expect(app.shows("id:empty-workspace")).toBe(true);
  expect(app.enabled("id:preview")).toBe(false);
  expect(app.enabled("id:export")).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,name:"Stem.wav"},{revision:8,trackId:"stem1"}
  ]);
});

function withStem(startFrame?:number) {
  const data=state();
  const stem={...data.project.tracks[0],id:"stem",name:"Stem",instrument:"wav",file:"Inputs/Stem.wav",startFrame};
  data.project.tracks.splice(1,0,stem);
  return data;
}

test("WAV placement: native drag commits once, nudge is 480 frames, reset only changes start",async()=>{
  const app=await fixture(withStem());
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  expect(app.shows("id:wav-start")).toBe(false);
  await app.setViewport(1024,660);
  await app.press("id:select-stem");
  expect(app.texts()).toContain("0,00 s");
  for(const id of ["wav-start","start-earlier","start-later","start-zero"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
  await app.dragAndHold("label:Vào lúc",{x:54});
  expect(edits().length).toBe(0);
  await app.drop();
  expect(edits().length).toBe(1);
  const n=edits()[0].changes.startFrame;
  expect(Number.isInteger(n)).toBe(true);
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThan(480_000);
  expect(n%480).toBe(0);
  expect(edits()[0]).toEqual({revision:7,trackId:"stem",changes:{startFrame:n}});
  await app.press("id:start-later");
  await app.press("id:start-earlier");
  await app.press("id:start-zero");
  expect(edits().slice(1).map(e=>e.changes)).toEqual([{startFrame:n+480},{startFrame:n},{startFrame:0}]);
  expect(app.enabled("id:start-zero")).toBe(false);
  await app.press("id:select-guitar");
  expect(app.shows("id:wav-start")).toBe(false);
  expect(edits().length).toBe(4);
});

test("shortening a song warns, preserves exact sample position, and never rewrites the stem",async()=>{
  const app=await fixture(withStem(360_001));
  await app.press("id:select-stem");
  expect(app.texts()).toContain("7,50002 s");
  expect(app.shows("id:start-warning")).toBe(false);
  await app.press("id:bars-down");
  expect(app.shows("id:start-warning")).toBe(true);
  expect(app.texts()).toContain("Ngoài bản phối");
  expect(app.texts()).toContain("7,50002 s");
  expect(app.enabled("id:start-later")).toBe(false);
  await app.press("id:bars-up");
  expect(app.shows("id:start-warning")).toBe(false);
  await app.press("id:start-later");
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,trackId:"master",changes:{bars:3}},
    {revision:8,trackId:"master",changes:{bars:4}},
    {revision:9,trackId:"stem",changes:{startFrame:360_481}}
  ]);
});

test("legacy 64-second placement remains visible on a shorter project and can be reset",async()=>{
  const app=await fixture(withStem(3_071_999));
  await app.press("id:select-stem");
  expect(app.texts()).toContain("63,99998 s");
  expect(app.shows("id:start-warning")).toBe(true);
  expect(app.enabled("id:start-later")).toBe(false);
  await app.press("id:start-zero");
  expect(app.shows("id:start-warning")).toBe(false);
  expect(app.texts()).toContain("0,00 s");
});

test("WAV fades: compact tab, one edit per gesture, 1 s ceiling and reset without moving placement",async()=>{
  const app=await fixture(withStem(480));
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  expect(app.shows("id:wav-fades")).toBe(false);
  await app.setViewport(1024,660);
  await app.press("id:select-stem");
  await app.press("id:wav-fades");
  expect(app.enabled("id:fade-reset")).toBe(false);
  for(const id of ["fade-in","fade-out","fade-reset"]) expect(app.layout("id:"+id)?.clipped).toBe(false);
  await app.dragAndHold("label:Fade vào",{x:48});
  expect(edits().length).toBe(0);
  await app.drop();
  expect(edits().length).toBe(1);
  const frames=edits()[0].changes.fadeInFrames;
  expect(frames).toBeGreaterThan(0);
  expect(frames).toBeLessThan(48_000);
  expect(frames%48).toBe(0);
  expect(edits()[0]).toEqual({revision:7,trackId:"stem",changes:{fadeInFrames:frames}});
  expect(app.texts()).toContain((frames/48)+" ms");
  await app.drag("label:Fade ra",{x:205});
  expect(edits()[1]).toEqual({revision:8,trackId:"stem",changes:{fadeOutFrames:48_000}});
  expect(app.texts()).toContain("1000 ms");
  await app.press("id:wav-position");
  expect(app.shows("id:fade-active")).toBe(true);
  expect(app.texts()).toContain("0,01 s");
  await app.press("id:wav-fades");
  await app.press("id:fade-reset");
  expect(edits()[2]).toEqual({revision:9,trackId:"stem",changes:{fadeInFrames:0,fadeOutFrames:0}});
  expect(app.enabled("id:fade-reset")).toBe(false);
  expect(app.shows("id:fade-active")).toBe(false);
  await app.press("id:wav-position");
  expect(app.texts()).toContain("0,01 s");
  await app.press("id:select-guitar");
  expect(app.shows("id:wav-fades")).toBe(false);
  expect(edits().length).toBe(3);
});

test("opening exact off-grid fades on one WAV does not quantize or affect the next track",async()=>{
  const data=withStem();
  const track=data.project.tracks[1];
  Object.assign(track,{fadeInFrames:1,fadeOutFrames:47_999});
  data.project.tracks.splice(2,0,{...track,id:"other",name:"Second"});
  Object.assign(data.project.tracks[2],{fadeInFrames:0,fadeOutFrames:0});
  const app=await fixture(data);
  await app.press("id:select-stem");
  await app.press("id:wav-fades");
  expect(app.texts()).toContain("0,021 ms");
  expect(app.texts()).toContain("999,979 ms");
  await app.press("id:select-other");
  expect(app.shows("id:fade-active")).toBe(false);
  expect(app.enabled("id:fade-reset")).toBe(false);
  await app.drag("label:Fade ra",{x:15});
  await app.press("id:select-stem");
  expect(app.texts()).toContain("999,979 ms");
  const edits=app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  expect(edits.length).toBe(1);
  expect(edits[0].trackId).toBe("other");
});

test("compact meters distinguish pre-protection, PCM sample peaks and uniform gain reduction",async()=>{
  const report={duration:10,sampleRate:48_000,channels:2,bits:24,prePeakDb:3,peakDb:-1,peaks:[.89],
    overSamples:7,clippedSamples:0,reductionDb:4,tracks:[{id:"guitar",peakDb:-3.2}]};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":{body:{...state(),report,exportPath:"Exports/mix.wav"}}
  }});
  await app.waitFor("id:row-guitar");
  expect(app.texts()).toContain("Đỉnh mẫu -1.0 dBFS");
  expect(app.texts()).toContain("ĐỈNH MẪU · dBFS");
  expect(app.texts()).toContain("Giảm đều 4.0 dB");
  for(const id of ["master-sample-peak","mix-sample-peak","mix-reduction","strip-sample-peak"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
  await app.press("id:nav-output");
  expect(app.texts()).toContain("Đỉnh mẫu trước bảo vệ: +3.0 dBFS    ·    Đỉnh mẫu WAV: -1.0 dBFS");
  expect(app.texts()).toContain("Giảm đều toàn bản phối: 4.0 dB");
  expect(app.texts()).toContain("Mẫu vượt 0 dBFS trước bảo vệ: 7");
  expect(app.texts()).toContain("Mẫu bị cắt đỉnh khi ghi WAV: 0");
  expect(app.texts().some(t=>t.includes("Không thể suy ra true peak"))).toBe(true);
  for(const id of ["sample-peaks","sample-reduction","peak-guidance"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
});

test("batch: ordered single request; imported names excluded; retry preserves choices after rejection",async()=>{
  const base=withStem();
  const inputs=["Beat.wav","Keys.wav","Stem.wav"];
  const next=["Keys.wav","Beat.wav"].map((name,i)=>({...base.project.tracks[0],
    id:"added"+i,name,instrument:"wav",file:"Inputs/"+name}));
  let attempts=0;
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":{body:{...base,inputs}},
    "POST */api/import-batch":()=>++attempts===1?{status:400,body:{error:"Tệp không hợp lệ."}}:
      {body:{...base,inputs,revision:8,project:{...base.project,tracks:[...base.project.tracks,...next]}}}
  }});
  const writes=()=>app.requests().filter(q=>q.method==="POST");
  await app.press("id:nav-sources");
  expect(app.layout("id:batch-start")?.clipped).toBe(false);
  await app.press("id:batch-start");
  expect(app.shows("id:batch-toggle-Stem.wav")).toBe(false);
  expect(app.shows("id:import-Keys.wav")).toBe(false);
  expect(app.enabled("id:batch-submit")).toBe(false);
  await app.press("id:batch-toggle-Keys.wav");
  await app.press("id:batch-toggle-Beat.wav");
  expect(writes().length).toBe(0);
  expect(app.texts()).toContain("Đã chọn 2 · Còn 11/16 chỗ");
  for(const id of ["batch-count","batch-submit","batch-cancel","batch-toggle-Keys.wav","batch-toggle-Beat.wav"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
  await app.press("id:batch-submit");
  expect(app.shows("Tệp không hợp lệ.")).toBe(true);
  expect(app.accessibility("id:batch-toggle-Keys.wav")?.selected).toBe(true);
  expect(app.accessibility("id:batch-toggle-Beat.wav")?.selected).toBe(true);
  expect(app.enabled("id:batch-submit")).toBe(true);
  await app.press("id:batch-submit");
  expect(writes().length).toBe(2);
  for(const write of writes()) {
    expect(write.url.endsWith("/api/import-batch")).toBe(true);
    expect(JSON.parse(write.body!)).toEqual({revision:7,names:["Keys.wav","Beat.wav"]});
  }
  expect(app.shows("id:batch-submit")).toBe(false);
  expect(app.enabled("id:batch-start")).toBe(false);
  expect(app.shows("id:remove-Keys.wav")).toBe(true);
  await app.press("id:sources-mix");
  expect(app.texts()).toContain("Chưa có bản nghe thử cho r8");
});

test("batch: capacity counts synth channels; shrinking capacity never submits a partial group; cancel clears",async()=>{
  const data=state();
  data.inputs=["A.wav","B.wav","C.wav"];
  const voices=(count:number)=>Array.from({length:count},(_,i)=>({...data.project.tracks[0],id:"v"+i}));
  data.project.tracks=voices(14);
  const app=await open("./main.tsx",{...desktop,network:{"GET */api/state":()=>({body:data})}});
  await app.press("id:nav-sources");
  await app.press("id:batch-start");
  await app.press("id:batch-toggle-A.wav");
  await app.press("id:batch-toggle-C.wav");
  expect(app.enabled("id:batch-toggle-B.wav")).toBe(false);
  expect(app.enabled("id:batch-submit")).toBe(true);
  data.project.tracks=voices(15); data.revision++;
  await app.press("id:scan");
  expect(app.enabled("id:batch-submit")).toBe(false);
  expect(app.texts()).toContain("Đã chọn 2 · Còn 1/16 chỗ");
  await app.press("id:batch-toggle-A.wav");
  expect(app.enabled("id:batch-submit")).toBe(true);
  await app.press("id:batch-cancel");
  await app.press("id:batch-start");
  expect(app.enabled("id:batch-submit")).toBe(false);
  expect(app.accessibility("id:batch-toggle-C.wav")?.selected).toBe(false);
  await app.press("id:batch-cancel");
  data.project.tracks=voices(16); data.revision++;
  await app.press("id:scan");
  expect(app.enabled("id:batch-start")).toBe(false);
  expect(app.enabled("id:import-A.wav")).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("batch: a stale revision drops missing and newly linked names, even if a file later returns",async()=>{
  const data=state();
  data.inputs=["A.wav","B.wav","C.wav"];
  let stale=false;
  const linked={...data.project.tracks[0],instrument:"wav",id:"newstem",file:"Inputs/B.wav"};
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:stale?{...data,revision:8,project:{...data.project,tracks:[...data.project.tracks,linked]}}:data}),
    "POST */api/import-batch":()=>{stale=true; data.inputs=["B.wav","C.wav"]; return {status:409};}
  }});
  await app.press("id:nav-sources");
  await app.press("id:batch-start");
  for(const name of ["B.wav","C.wav","A.wav"]) await app.press("id:batch-toggle-"+name);
  await app.press("id:batch-submit");
  expect(app.shows("id:batch-toggle-A.wav")).toBe(false);
  expect(app.shows("id:batch-toggle-B.wav")).toBe(false);
  expect(app.accessibility("id:batch-toggle-C.wav")?.selected).toBe(true);
  expect(app.texts()).toContain("Đã chọn 1 · Còn 11/16 chỗ");
  data.inputs=["A.wav","B.wav","C.wav"];
  await app.press("id:scan");
  expect(app.accessibility("id:batch-toggle-A.wav")?.selected).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);
});

test("trim: compact WAV-only controls apply both endpoints once; reset preserves fades and placement",async()=>{
  const data=withStem(480);
  Object.assign(data.project.tracks[1],{fadeInFrames:960,fadeOutFrames:1440});
  const app=await fixture(data);
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.setViewport(1024,660);
  expect(app.shows("id:wav-trim")).toBe(false);
  await app.press("id:select-stem");
  await app.press("id:wav-trim");
  for(const id of ["trim-in","trim-out","trim-save","trim-cancel","trim-reset"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
  expect(app.enabled("id:trim-save")).toBe(false);
  await app.clear("id:trim-in");
  await app.type("id:trim-in","0,025");
  await app.type("id:trim-out","0.125");
  expect(edits().length).toBe(0);
  await app.press("id:trim-save");
  expect(edits()).toEqual([{revision:7,trackId:"stem",changes:{trimInFrame:1200,trimOutFrame:6000}}]);
  expect(app.enabled("id:trim-save")).toBe(false);
  await app.press("id:trim-reset");
  expect(edits()[1]).toEqual({revision:8,trackId:"stem",changes:{trimInFrame:0,trimOutFrame:0}});
  expect(app.enabled("id:trim-reset")).toBe(false);
  expect(app.value("id:trim-out")).toBe("");
  await app.press("id:wav-fades");
  expect(app.texts()).toContain("20 ms");
  expect(app.texts()).toContain("30 ms");
  await app.press("id:wav-position");
  expect(app.texts()).toContain("0,01 s");
  expect(edits().length).toBe(2);
});

test("trim: rejects invalid ranges, protects sub-frame EOF, allows 180 seconds and exact untouched endpoints",async()=>{
  const data=withStem();
  Object.assign(data.project.tracks[1],{trimInFrame:1,trimOutFrame:1200});
  const app=await fixture(data);
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.press("id:select-stem");
  await app.press("id:wav-trim");
  for(const bad of ["-1","1e2","0.000000001","0.000021","180,000001","2,5.0"]) {
    await app.clear("id:trim-out");
    await app.type("id:trim-out",bad);
    expect(app.enabled("id:trim-save")).toBe(false);
  }
  await app.clear("id:trim-out");
  await app.type("id:trim-out","180");
  expect(edits().length).toBe(0);
  await app.press("id:trim-save");
  expect(edits()[0].changes).toEqual({trimInFrame:1,trimOutFrame:8_640_000});
  await app.clear("id:trim-out");
  await app.press("id:trim-save");
  expect(edits()[1].changes).toEqual({trimInFrame:1,trimOutFrame:0});
  await app.clear("id:trim-in");
  await app.type("id:trim-in","1.5");
  await app.type("id:trim-out","0");
  await app.press("id:trim-save");
  expect(edits()[2].changes).toEqual({trimInFrame:72_000,trimOutFrame:0});
  await app.clear("id:trim-in");
  await app.type("id:trim-in","180");
  await app.press("id:trim-save");
  expect(edits()[3].changes).toEqual({trimInFrame:8_640_000,trimOutFrame:0});
});

test("trim: rejected edits stay local to their track and cancel does not write",async()=>{
  const data=withStem(480);
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":{body:data},
    "POST */api/mix":{status:400,body:{error:"Mốc cắt ngoài tệp nguồn."}}
  }});
  await app.press("id:select-stem");
  await app.press("id:wav-trim");
  await app.type("id:trim-out","2,5");
  await app.press("id:trim-save");
  expect(app.shows("Mốc cắt ngoài tệp nguồn.")).toBe(true);
  expect(app.value("id:trim-out")).toBe("2,5");
  await app.press("id:select-piano");
  expect(app.shows("id:trim-out")).toBe(false);
  await app.press("id:select-stem");
  await app.press("id:wav-trim");
  expect(app.value("id:trim-out")).toBe("2,5");
  await app.press("id:trim-cancel");
  expect(app.value("id:trim-out")).toBe("");
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);
});

test("bars: explicit compact numeric entry rejects 65, writes 64 once and keeps both arrows working",async()=>{
  const data=state();
  data.project.bpm=60;
  const app=await fixture(data);
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.setViewport(1024,660);
  expect(app.texts()).toContain("00:00 / 00:16");
  await app.press("id:bars-edit");
  for(const id of ["bars-edit","bars-input","bars-hint","bars-apply","bars-cancel","play","clock"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
  expect(app.layout("id:bars-edit")!.x+app.layout("id:bars-edit")!.width).toBeLessThan(1024);
  expect(app.enabled("id:bars-apply")).toBe(false);
  for(const invalid of ["0","-2","1.5","65","641"]) {
    await app.clear("id:bars-input");
    await app.type("id:bars-input",invalid);
    expect(app.enabled("id:bars-apply")).toBe(false);
    expect(app.value("id:bars-input")).toBe(invalid);
  }
  await app.press("id:bars-cancel");
  expect(app.shows("4 ô nhịp")).toBe(true);
  await app.press("id:bars-edit");
  await app.type("id:bars-input","64");
  expect(edits().length).toBe(0);
  await app.press("id:bars-apply");
  expect(edits()).toEqual([{revision:7,trackId:"master",changes:{bars:64}}]);
  expect(app.shows("id:bars-input")).toBe(false);
  expect(app.shows("64 ô nhịp")).toBe(true);
  expect(app.texts()).toContain("00:00 / 04:16");
  expect(app.enabled("id:bars-up")).toBe(false);
  await app.press("id:bars-down");
  expect(app.shows("63 ô nhịp")).toBe(true);
  await app.press("id:bars-up");
  expect(edits().map(e=>e.changes.bars)).toEqual([64,63,64]);
  await app.press("id:bars-edit");
  await app.type("id:bars-input","1");
  await app.submit("id:bars-input");
  expect(app.shows("1 ô nhịp")).toBe(true);
  expect(app.enabled("id:bars-down")).toBe(false);
  expect(edits().length).toBe(4);
});

test("bars: concurrent revision changes leave the unsaved draft blocked, never replayed",async()=>{
  const data=state();
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":()=>{data.revision++;data.project.bars=17;return {status:409};}
  }});
  await app.press("id:bars-edit");
  await app.type("id:bars-input","42");
  await app.press("id:bars-apply");
  await app.waitFor("17 ô nhịp");
  expect(app.value("id:bars-input")).toBe("42");
  expect(app.enabled("id:bars-apply")).toBe(false);
  expect(app.texts()).toContain("Dự án đã thay đổi. Nhấn Hủy rồi nhập lại.");
  await app.press("id:bars-cancel");
  expect(app.enabled("id:bars-up")).toBe(true);
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);
});

test("bars: 256 s placement accepts the final frame and does not expand the separate source trim limit",async()=>{
  const data=withStem(0);
  data.project.bars=64; data.project.bpm=60;
  const app=await fixture(data);
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.press("id:select-stem");
  await app.drag("label:Vào lúc",{x:220});
  expect(edits()[0]).toEqual({revision:7,trackId:"stem",changes:{startFrame:12_287_999}});
  expect(app.shows("255,99998 s")).toBe(true);
  expect(app.enabled("id:start-later")).toBe(false);
  await app.press("id:start-earlier");
  await app.press("id:start-later");
  expect(edits()[2].changes).toEqual({startFrame:12_287_999});
  await app.press("id:bars-down");
  expect(app.shows("id:start-warning")).toBe(true);
  await app.press("id:bars-up");
  expect(app.shows("id:start-warning")).toBe(false);
  expect(app.shows("255,99998 s")).toBe(true);
  await app.press("id:wav-trim");
  await app.type("id:trim-out","181");
  expect(app.enabled("id:trim-save")).toBe(false);
  await app.clear("id:trim-out");
  await app.type("id:trim-out","180");
  expect(app.enabled("id:trim-save")).toBe(true);
  expect(edits().length).toBe(5);
});

test("history: compact toolbar, confirmed changes only, exact inverse, redo then branch",async()=>{
  const app=await fixture();
  await app.setViewport(1024,660);
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  for(const id of ["undo","redo","preview","export","heading"]) expect(app.layout("id:"+id)?.clipped).toBe(false);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(false);
  await app.press("id:mute-drums");
  await app.press("id:flat"); // Only pan and send differ from the neutral values.
  await app.press("id:undo");
  expect(edits()[2]).toEqual({revision:9,trackId:"guitar",changes:{pan:.12,send:.2}});
  expect(app.enabled("id:undo")).toBe(true);
  expect(app.enabled("id:redo")).toBe(true);
  await app.press("id:redo");
  expect(edits()[3]).toEqual({revision:10,trackId:"guitar",changes:{pan:0,send:0}});
  await app.press("id:undo");
  await app.press("id:undo");
  expect(edits()[5]).toEqual({revision:12,trackId:"drums",changes:{mute:false}});
  expect(app.enabled("id:undo")).toBe(false);
  await app.press("id:redo");
  expect(app.accessibility("id:mute-drums")?.selected).toBe(true);
  await app.press("id:bpm-up");
  expect(app.enabled("id:redo")).toBe(false);
  await app.press("id:undo");
  expect(edits().at(-1)).toEqual({revision:15,trackId:"master",changes:{bpm:96}});
});

test("history: WAV trim endpoints stay paired and absent frame fields restore to zero",async()=>{
  const app=await fixture(withStem());
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.press("id:select-stem");
  await app.press("id:start-later");
  await app.press("id:wav-trim");
  await app.type("id:trim-out","0.125");
  expect(edits().length).toBe(1);
  await app.press("id:trim-save");
  await app.press("id:undo");
  expect(edits()[2]).toEqual({revision:9,trackId:"stem",changes:{trimInFrame:0,trimOutFrame:0}});
  expect(app.value("id:trim-out")).toBe("");
  await app.press("id:undo");
  expect(edits()[3]).toEqual({revision:10,trackId:"stem",changes:{startFrame:0}});
  await app.press("id:redo");
  await app.press("id:redo");
  expect(edits()[5]).toEqual({revision:12,trackId:"stem",changes:{trimInFrame:0,trimOutFrame:6000}});
  expect(app.value("id:trim-out")).toBe("0,125");
});

test("history: rejected reversal, failed new edit and no-op keep the existing stacks",async()=>{
  const data=state();
  let reject=false;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":(q:StubRequest)=>{
      if(reject) return {status:400,body:{error:"Không lưu được."}};
      const body=JSON.parse(q.body!), t=data.project.tracks[0];
      if(JSON.stringify({...t,...body.changes})!==JSON.stringify(t)) {
        Object.assign(t,body.changes);data.revision++;
      }
      return {body:data};
    }}});
  await app.press("id:flat");
  await app.press("id:mute-guitar");
  reject=true;
  await app.press("id:undo");
  expect(app.enabled("id:redo")).toBe(false);
  expect(app.accessibility("id:mute-guitar")?.selected).toBe(true);
  reject=false;
  await app.press("id:undo");
  expect(app.enabled("id:redo")).toBe(true);
  await app.press("id:flat"); // Already flat, same revision.
  reject=true;
  await app.press("id:solo-guitar");
  expect(app.enabled("id:redo")).toBe(true);
  reject=false;
  await app.press("id:redo");
  expect(app.accessibility("id:mute-guitar")?.selected).toBe(true);
  await app.press("id:undo");
  await app.press("id:undo");
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.texts()).toContain("R 12");
});

test("history: conflict or observed external revision clears both stacks without resubmitting",async()=>{
  const data=state();
  let conflict=false;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":(q:StubRequest)=>{
      const body=JSON.parse(q.body!);
      data.revision++;
      if(conflict) { data.project.bpm=123;return {status:409}; }
      Object.assign(data.project,body.changes);
      return {body:data};
    }}});
  await app.press("id:bpm-up");
  await app.press("id:bars-up");
  await app.press("id:undo");
  expect(app.enabled("id:redo")).toBe(true);
  conflict=true;
  await app.press("id:undo");
  expect(app.shows("123 BPM")).toBe(true);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(4);
  conflict=false;
  await app.press("id:bpm-up");
  await app.press("id:bars-up");
  await app.press("id:undo");
  data.project.bpm=105; data.revision++;
  await app.press("id:refresh");
  expect(app.shows("105 BPM")).toBe(true);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(7);
});

test("history: structural imports and removals are not replayable",async()=>{
  const data=state();
  const stem={...data.project.tracks[0],id:"stem",name:"Stem",instrument:"wav",file:"Inputs/Stem.wav"};
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":(q:StubRequest)=>{
      Object.assign(data.project,JSON.parse(q.body!).changes);
      data.revision++;return {body:data};
    },
    "POST */api/import":()=>{data.project.tracks.push(stem);data.revision++;return {body:data};},
    "POST */api/remove":()=>{data.project.tracks.pop();data.revision++;return {body:data};}
  }});
  await app.press("id:bpm-up");
  await app.press("id:nav-sources");
  await app.press("id:import-Stem.wav");
  await app.press("id:nav-mix");
  expect(app.enabled("id:undo")).toBe(false);
  await app.press("id:bpm-up");
  await app.press("id:undo");
  expect(app.enabled("id:redo")).toBe(true);
  await app.press("id:nav-sources");
  await app.press("id:remove-Stem.wav");
  await app.press("id:nav-mix");
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(false);
});

test("history: retains only the latest 20 confirmed edits",async()=>{
  const app=await fixture();
  for(let i=0;i<22;i++) await app.press("id:bpm-up");
  for(let i=0;i<20;i++) await app.press("id:undo");
  expect(app.shows("98 BPM")).toBe(true);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(true);
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(42);
});

test("history: render locks both buttons and a successful undo invalidates playing audio",async()=>{
  const data=state();
  let rendered=false;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:rendered?{...data,previewUrl:host+"/media/fixture.wav"}:data}),
    "POST */api/mix":(q:StubRequest)=>{
      Object.assign(data.project,JSON.parse(q.body!).changes);
      data.revision++; return {body:data};
    },
    "POST */api/preview":()=>({body:{...data,job:{state:"running",kind:"preview",message:""}}})
  }});
  await app.press("id:bpm-up");
  await app.press("id:bpm-up");
  await app.press("id:undo");
  expect(app.enabled("id:undo")).toBe(true);
  expect(app.enabled("id:redo")).toBe(true);
  await app.press("id:preview");
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(false);
  rendered=true;
  await app.press("id:refresh");
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  rendered=false;
  await app.press("id:undo");
  expect(app.audio().at(-1)?.command).toBe("close");
  expect(app.enabled("id:play")).toBe(false);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(true);
  expect(app.shows("96 BPM")).toBe(true);
});
