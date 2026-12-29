import { expect, open, test, type OpenOptions, type StubRequest } from "nsh/test";
import { bridgePort } from "./connection";
import { seekFrame, stereoPeaks, validHeader, waveZoom } from "./wave";
import { clipTails, estimatedTails, emptyTrims, outsideClips } from "./clip-warning";
import type { Track } from "./session";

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
  await app.press("id:nav-mix");
  await app.waitFor("id:row-guitar");
  return app;
}

test("full WAV discloses acknowledged Solo across all export surfaces, even when its channel is muted",async()=>{
  const initial=state();
  let current=initial;
  const app=await open("./main.tsx",{...desktop,platform:"web",width:1024,height:660,network:{
    "GET */api/state":()=>({body:current})
  }});
  await app.waitFor("id:ruler");
  const check=async(solo:boolean,noRoutes=false)=>{
    for(const view of ["arrange","mix","output"]) {
      await app.press("id:nav-"+view);
      expect(app.enabled("id:export")).toBe(true);
      const title=solo?"Xuất WAV · Giữ trạng thái Solo của bản phối":"Xuất WAV";
      expect(app.accessibility("id:export")?.name).toBe(
        noRoutes?title+" · Không có kênh được định tuyến. Kiểm tra Tắt tiếng/Solo.":title);
      expect(app.shows("id:export-solo-cue")).toBe(solo);
      if(solo) {
        expect(app.texts()).toContain(noRoutes?"Solo · 0 kênh mix":"WAV giữ Solo");
        expect(app.layout("id:export-solo-cue")?.clipped).toBe(false);
      }
    }
  };
  const acknowledge=async(solo:boolean,mute:boolean)=>{
    current={...current,revision:current.revision+1,project:{...current.project,
      tracks:current.project.tracks.map(t=>t.id==="guitar"?{...t,solo,mute}:t)}};
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh") &&
      app.shows("id:export-solo-cue")===solo &&
      app.texts().some(text=>text.endsWith("r"+current.revision)));
  };
  await check(false);
  await acknowledge(true,false);await check(true);
  await acknowledge(true,true);await check(true,true);
  await acknowledge(false,true);await check(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("full WAV route advisory: nonempty all-muted, active channel, no silent inference, locked/error/offline/empty, both sizes",async()=>{
  const base=state();
  const muted={...base,project:{...base.project,tracks:base.project.tracks.map(t=>({...t,mute:true}))}};
  let current:object=muted, offline=false;
  const app=await open("./main.tsx",{...desktop,platform:"linux",width:1024,height:660,clock:{},network:{
    "GET */api/state":()=>offline?{delay:500,error:"offline"}:{delay:100,body:current}
  }});
  const cue="id:export-route-cue", exportButton="id:export";
  const advice="Xuất WAV · Không có kênh được định tuyến. Kiểm tra Tắt tiếng/Solo.";
  const check=async()=>{
    for(const view of ["arrange","mix","output"]) {
      await app.press("id:nav-"+view);
      expect(app.enabled(exportButton)).toBe(true);
      expect(app.accessibility(exportButton)?.name).toBe(advice);
      expect(app.shows(cue)).toBe(true);
      expect(app.texts()).toContain("0 kênh vào mix");
      expect(app.layout(cue)?.clipped).toBe(false);
      expect(app.layout(exportButton)?.clipped).toBe(false);
    }
  };
  const sync=async(next:object)=>{
    current=next;
    await app.press("id:refresh");
    expect(app.shows(cue)).toBe(false);
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  await app.waitFor("id:ruler");
  for(const [w,h] of [[1024,660],[1440,900]]) {
    await app.setViewport(w,h);
    await check();
  }
  // Active route is not evidence of sound, irrespective of a null/zero
  // sample peak, a quiet source or placement. No measured-silence inference.
  const silent={frames:480_000,duration:10,sampleRate:48_000,channels:2,bits:24,peakDb:null,
    overSamples:0,clippedSamples:0,reductionDb:0,peaks:Array(96).fill(0),
    tracks:base.project.tracks.map(t=>({id:t.id,peakDb:null,active:true}))};
  await sync({...base,revision:8,report:silent});
  expect(app.accessibility(exportButton)?.name).toBe("Xuất WAV");
  expect(app.shows(cue)).toBe(false);
  await sync({...muted,revision:9});
  expect(app.shows(cue)).toBe(true);
  offline=true;
  await sync({...muted,revision:9});
  expect(app.enabled(exportButton)).toBe(false);
  expect(app.shows(cue)).toBe(false);
  offline=false;
  await sync({...muted,revision:9,job:{state:"error",kind:"preview",message:"Lỗi thử nghiệm"}});
  expect(app.shows("Lỗi thử nghiệm")).toBe(true);
  expect(app.shows(cue)).toBe(false);
  await sync({...muted,revision:9,job:{state:"running",kind:"export",message:""}});
  expect(app.enabled(exportButton)).toBe(false);
  expect(app.shows(cue)).toBe(false);
  await sync({...muted,revision:10});
  expect(app.shows(cue)).toBe(true);
  await sync({...base,revision:11,project:{...base.project,tracks:[]}});
  expect(app.enabled(exportButton)).toBe(false);
  expect(app.shows(cue)).toBe(false);
  expect(app.requests().every(q=>q.method==="GET" && q.url===host+"/api/state")).toBe(true);
});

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

test("Mixer gives duplicate names distinct sample-peak owners and keeps accessible targets",async()=>{
  const data=state();
  const base=data.project.tracks[0];
  const stems=Array.from({length:10},(_,i)=>({
    ...base,id:"wav-"+i,instrument:"wav",name:i<2?"Jazz":"Đàn tranh nền hòa âm chiều gió",file:"Inputs/Stem-"+i+".wav"
  }));
  const rendered={frames:480_000,duration:10,sampleRate:48_000,channels:2,bits:24,peakDb:-21.4,
    peaks:[.085],overSamples:0,clippedSamples:0,reductionDb:0,tracks:stems.map(t=>({id:t.id,peakDb:-21.4}))};
  const initial={...data,project:{...data.project,tracks:stems},report:rendered as typeof rendered|null};
  let current=initial;
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>({body:current})
  }});
  await app.press("id:nav-mix");
  await app.waitFor("id:mix-channel-number-wav-1");
  expect(app.texts()).toContain("02");
  expect(app.accessibility("id:select-wav-1")?.name).toBe("Chỉnh kênh 2 · Jazz");
  expect(app.accessibility("id:mute-wav-1")?.name).toBe("Tắt tiếng kênh 2 · Jazz");
  expect(app.layout("id:mix-channel-number-wav-1")?.clipped).toBe(false);
  expect(app.layout("id:gain-wav-1")!.width).toBeGreaterThan(110);
  const peak=(id:string)=>app.accessibility("id:strip-peak-"+id)?.label;
  const label=(number:number,reading:string)=>"Đỉnh mẫu kênh "+number+" · Jazz sau EQ và pan, trước hiệu ứng vang: "+reading+" dBFS";
  expect(peak("wav-0")).toBe(label(1,"-21.4"));
  expect(peak("wav-1")).toBe(label(2,"-21.4"));
  const changed=stems.map(t=>t.id==="wav-1"?{...t,gainDb:-6.5}:t);
  current={...initial,revision:8,project:{...initial.project,tracks:changed},report:{...rendered,
    tracks:rendered.tracks.map(t=>t.id==="wav-1"?{...t,peakDb:-21.9}:t)}};
  await app.press("id:refresh");
  await app.waitUntil(()=>peak("wav-1")===label(2,"-21.9"));
  expect(peak("wav-0")).toBe(label(1,"-21.4"));
  expect(peak("wav-1")).toBe(label(2,"-21.9"));
  await app.press("id:select-wav-1");
  const removed={...current,revision:9,project:{...current.project,tracks:changed.slice(1)},report:null};
  current=removed;
  await app.press("id:refresh");
  await app.waitFor("label:Chỉnh kênh 1 · Jazz");
  expect(app.accessibility("id:select-wav-1")?.name).toBe("Chỉnh kênh 1 · Jazz");
  expect(app.accessibility("id:channel-name")?.name).toBe("Kênh 1 · Jazz");
  expect(app.shows("id:mix-channel-number-wav-0")).toBe(false);
  expect(peak("wav-1")).toBe(label(1,"—"));
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(0);
});

test("whole-song loop exposes Web pressed state across both editors, with no project write",async()=>{
  for(const platform of ["web","macos"] as const) {
    const app=await open("./main.tsx",{...desktop,platform,width:1024,height:660,network:{
      "GET */api/state":{body:state()}
    }});
    await app.waitFor("id:ruler");
    const loop="id:loop";
    const check=(on:boolean)=>{
      const node=app.accessibility(loop)!;
      expect(node.role).toBe("button");
      expect(node.name).toBe("Lặp cả bài");
      if(platform==="web") {
        expect(node.pressed).toBe(String(on));
        expect(node.selected).toBe(false);
      } else {
        expect(node.pressed==null).toBe(true);
        expect(node.selected).toBe(on);
      }
    };
    check(false);
    await app.press(loop);
    check(true);
    await app.press("id:nav-mix");
    await app.waitFor("id:row-guitar");
    check(true);
    await app.press(loop);
    check(false);
    await app.press("id:nav-arrange");
    await app.waitFor("id:ruler");
    check(false);
    expect(app.audio()).toEqual([]);
    expect(app.requests().map(q=>q.method)).toEqual(["GET"]);
  }
});

test("Web Mute and Solo expose confirmed pressed state on the exact channel",async()=>{
  const data=state();
  const app=await open("./main.tsx",{...desktop,platform:"web",width:1024,height:660,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":(q:StubRequest)=>{
      const write=JSON.parse(q.body!), t=data.project.tracks.find(k=>k.id===write.trackId)!;
      if(write.revision!==data.revision) return {status:409};
      Object.assign(t,write.changes);
      data.revision++;
      return {body:data,delay:120};
    }
  }});
  const mutations=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  for(const [page,kind] of [["mix","mute"],["arrange","solo"]] as const) {
    await app.press("id:nav-"+page);
    await app.waitFor("id:select-piano");
    await app.press("id:select-piano");
    const id="id:"+kind+"-piano",rev=data.revision;
    const before=mutations().length;
    expect(app.accessibility(id)?.pressed).toBe("false");
    await app.press(id);
    await app.waitUntil(()=>app.accessibility(id)?.pressed==="true" && app.enabled("id:refresh"));
    await app.press(id);
    await app.waitUntil(()=>app.accessibility(id)?.pressed==="false" && app.enabled("id:refresh"));
    expect(mutations().slice(before)).toEqual([
      {revision:rev,trackId:"piano",changes:{[kind]:true}},
      {revision:rev+1,trackId:"piano",changes:{[kind]:false}}
    ]);
  }
});

test("faders commit once at drop; changes target selected channel and current revision",async()=>{
  const app=await fixture();
  const mutations=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.dragAndHold("label:Âm lượng kênh 1 · GUITAR",{x:-45});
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
  await app.waitFor("id:solo-drums");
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
  await app.press("id:remove-Stem.wav");await app.press("id:remove-confirm");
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
  await app.waitUntil(()=>app.shows("Dựng lại") && app.enabled("id:play"));
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  await app.press("id:play");
  revision++;
  await app.press("id:play");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.audio().filter(a=>a.command==="resume").length).toBe(1);
  expect(app.audio().at(-1)?.command).toBe("close");
});

test("failed playback verification explains sync and keeps valid retry deliberate",async()=>{
  const current={...state(),previewUrl:host+"/media/fixture.wav"};
  let failed=false,reads=0;
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>{reads++;return failed?{error:"offline"}:{body:current};}
  }});
  await app.waitUntil(()=>app.enabled("id:play"));
  failed=true;
  await app.press("id:play");
  await app.waitFor("Chưa xác minh được bản nghe thử. Nhấn Đồng bộ, rồi nhấn Phát nếu nút này đã bật.");
  expect(app.shows("Đồng bộ để kiểm tra bản nghe thử.")).toBe(true);
  expect(app.shows("Dựng thử để xem dạng sóng và nghe bản phối.")).toBe(false);
  expect(app.texts()).toContain("Đồng bộ");
  expect(app.enabled("id:play")).toBe(false);
  expect(app.enabled("id:preview")).toBe(false);
  expect(app.enabled("id:refresh")).toBe(true);
  expect(app.audio()).toEqual([]);
  await app.press("id:nav-mix");
  expect(app.shows("Đồng bộ để kiểm tra bản nghe thử.")).toBe(true);
  const after=reads;
  await app.press("id:refresh");
  await app.waitUntil(()=>reads===after+1 && app.enabled("id:refresh"));
  expect(app.shows("Chưa xác minh được bản nghe thử. Nhấn Đồng bộ, rồi nhấn Phát nếu nút này đã bật.")).toBe(true);
  failed=false;
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:play"));
  expect(app.shows("Đồng bộ để kiểm tra bản nghe thử.")).toBe(false);
  expect(app.audio()).toEqual([]);
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  expect(app.audio().filter(a=>a.command==="resume")).toHaveLength(1);
  expect(app.requests().filter(q=>q.method==="POST")).toEqual([]);
});

test("an ordinary sync failure does not claim playback verification failed",async()=>{
  let failed=false,reads=0;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>{reads++;return failed?{error:"offline"}:{body:{...state(),previewUrl:host+"/media/fixture.wav"}};}
  }});
  await app.waitUntil(()=>app.enabled("id:play"));
  failed=true;
  await app.press("id:refresh");
  await app.waitUntil(()=>reads===2 && app.enabled("id:refresh"));
  expect(app.shows("Chưa xác minh được bản nghe thử. Nhấn Đồng bộ, rồi nhấn Phát nếu nút này đã bật.")).toBe(false);
  expect(app.enabled("id:play")).toBe(false);
  expect(app.audio()).toEqual([]);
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
  expect(app.shows("Chưa thấy WAV phù hợp trong Inputs/. Kiểm tra tên tệp rồi nhấn Làm mới trong Nguồn WAV.")).toBe(true);
  expect(app.layout("id:empty-sources")?.clipped).toBe(false);
  for(const id of ["play","wave","peak","clock","channel-name"]) expect(app.shows("id:"+id)).toBe(false);
  expect(app.enabled("id:preview")).toBe(false);
  expect(app.enabled("id:export")).toBe(false);
  await app.press("id:nav-output");
  expect(app.enabled("id:export")).toBe(false);
  await app.press("id:empty-sources");
  expect(app.shows("Chưa thấy WAV phù hợp trong Inputs/.")).toBe(true);
  expect(app.shows("Chưa có tệp WAV trong Inputs/.")).toBe(false);
  expect(app.texts().some(t=>t.includes("Tên tệp tối đa 180 ký tự."))).toBe(true);
  empty.inputs=files;
  await app.press("id:scan");
  await app.press("id:import-Stem.wav");
  await app.press("id:sources-mix");
  expect(app.shows("id:empty-workspace")).toBe(false);
  expect(app.shows("id:row-stem1")).toBe(true);
  expect(app.enabled("id:preview")).toBe(true);
  expect(app.enabled("id:export")).toBe(true);
  await app.press("id:nav-sources");
  await app.press("id:remove-Stem.wav");await app.press("id:remove-confirm");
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

test("WAV Inspector distinguishes mono pan and stereo balance without claiming the source channel count",async()=>{
  const initial=state(), base=initial.project.tracks[0];
  const data={...initial,project:{...initial.project,tracks:[
    {...base,id:"wav1",instrument:"wav",name:"Jazz",file:"Inputs/A.wav",pan:1,send:0},
    {...base,id:"wav2",instrument:"wav",name:"Jazz",file:"Inputs/B.wav",pan:0,send:0},
    {...base,id:"guitar"}
  ]},inputs:["A.wav","B.wav"]};
  const note="id:pan-channel-note";
  const name="WAV mono: phân bổ một tín hiệu giữa trái và phải. WAV stereo: cân bằng trái phải bằng cách giảm kênh đối diện, không chuyển tín hiệu sang kênh kia.";
  for(const [width,height] of [[1024,660],[1440,900]]) {
    let online=true;
    const app=await open("./main.tsx",{...desktop,platform:"web",width,height,network:{
      "GET */api/state":()=>online?{body:data}:{error:"offline"}
    }});
    const check=async()=>{
      await app.waitFor(note);
      expect(app.accessibility(note)?.label).toBe(name);
      expect(app.accessibility("label:Trái / phải")?.name).toBe("Trái / phải");
      if(app.layout(note)?.clipped) await app.scroll("id:inspector-scroll",100);
      expect(app.layout(note)?.clipped).toBe(false);
      expect(app.texts().some(t=>t.includes("WAV mono: phân bổ âm L/R.")&&t.includes("Stereo: chỉ giảm phía đối diện."))).toBe(true);
      expect(app.shows("id:send-stereo-note")).toBe(false);
    };
    for(const page of ["arrange","mix"]) {
      await app.press("id:nav-"+page);
      await app.press("id:select-wav1");await check();
      await app.press("id:select-wav2");await check();
      await app.press("id:select-guitar");
      expect(app.shows(note)).toBe(false);
      expect(app.accessibility("label:Trái / phải")?.name).toBe("Trái / phải");
    }
    await app.press("id:select-wav1");
    online=false;await app.press("id:refresh");await app.waitUntil(()=>app.enabled("id:refresh")&&!app.enabled("label:Trái / phải"));
    await check(); // Generic audio-routing help, not a claim about current data.
    expect(app.enabled("label:Trái / phải")).toBe(false);
    expect(app.requests().filter(q=>q.method==="POST")).toEqual([]);
    expect(app.audio()).toEqual([]);
  }
});

test("Inspector explains stereo send only for a confirmed one-sided channel with reverb",async()=>{
  for(const [pan,send,visible] of [[-1,1,true],[1,.3,true],[0,.3,false],[-1,0,false]] as const) {
    const data=withStem(480);
    Object.assign(data.project.tracks[1],{pan,send});
    const app=await fixture(data);
    await app.press("id:select-stem");
    for(const [width,height] of [[1024,660],[1440,900]] as const) {
      await app.setViewport(width,height);
      expect(app.shows("id:send-stereo-note")).toBe(visible);
      await app.press("id:nav-arrange");
      expect(app.shows("id:send-stereo-note")).toBe(visible);
      await app.press("id:nav-mix");
    }
    await app.press("id:select-guitar");
    expect(app.shows("id:send-stereo-note")).toBe(false);
    expect(app.requests().filter(q=>q.method==="POST").length).toBe(0);
  }
});

test("rename channel: one explicit Unicode name change and one Undo/Redo by ID, with duplicate names",async()=>{
  const data=withStem(8191), tracks=data.project.tracks as Track[];
  const first=tracks.find(t=>t.id==="stem")!;
  first.name="Jazz";
  tracks.push({...first,id:"second",file:"Inputs/Second.wav"});
  const app=await fixture(data);
  await app.setViewport(1024,660);
  await app.press("id:select-second");
  expect(app.accessibility("id:rename-channel")?.name).toBe("Đổi tên Kênh 6 · Jazz");
  await app.press("id:rename-channel");
  for(const id of ["channel-name","rename-input","rename-hint","rename-save","rename-cancel"])
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  expect(app.value("id:rename-input")).toBe("Jazz");
  await app.clear("id:rename-input");await app.type("id:rename-input","Đàn đệm 🎸");
  expect(app.enabled("id:rename-save")).toBe(true);
  await app.submit("id:rename-input");
  expect(app.shows("id:rename-input")).toBe(false);
  expect(app.accessibility("id:channel-name")?.name).toBe("Kênh 6 · Đàn đệm 🎸");
  expect(app.accessibility("id:select-stem")?.name).toContain("Jazz");
  await app.press("id:nav-arrange");
  expect(app.accessibility("id:region-second")?.name).toContain("Đàn đệm 🎸");
  await app.press("id:undo");
  expect(app.accessibility("id:channel-name")?.name).toBe("Kênh 6 · Jazz");
  await app.press("id:redo");
  expect(app.accessibility("id:channel-name")?.name).toBe("Kênh 6 · Đàn đệm 🎸");
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,trackId:"second",changes:{name:"Đàn đệm 🎸"}},
    {revision:8,trackId:"second",changes:{name:"Jazz"}},
    {revision:9,trackId:"second",changes:{name:"Đàn đệm 🎸"}}
  ]);
  expect(tracks[1].name).toBe("Jazz");
  const second=tracks.find(t=>t.id==="second")!;
  expect(second.file).toBe("Inputs/Second.wav");expect(second.startFrame).toBe(8191);
});

test("rename channel: invalid, no-op, cancel, Tab or leaving the view/target never writes",async()=>{
  const app=await fixture();
  const posts=()=>app.requests().filter(q=>q.method==="POST");
  await app.press("id:rename-channel");
  expect(app.value("id:rename-input")).toBe("GUITAR");
  await app.submit("id:rename-input");
  expect(app.shows("id:rename-input")).toBe(false);
  await app.press("id:rename-channel");
  for(const invalid of [""," ","x".repeat(97),"Tên\u200b","Tên\u00a0"]) {
    await app.clear("id:rename-input");if(invalid)await app.type("id:rename-input",invalid);
    expect(app.enabled("id:rename-save")).toBe(false);
    await app.submit("id:rename-input");expect(posts()).toEqual([]);
  }
  await app.clear("id:rename-input");await app.type("id:rename-input","Guitar phụ");
  await app.keyboard.press("tab");
  expect(posts()).toEqual([]);
  await app.press("id:rename-cancel");
  await app.press("id:rename-channel");await app.clear("id:rename-input");await app.type("id:rename-input","Abandoned");
  await app.press("id:select-piano");await app.press("id:select-guitar");
  expect(app.shows("id:rename-input")).toBe(false);
  await app.press("id:rename-channel");expect(app.value("id:rename-input")).toBe("GUITAR");
  await app.clear("id:rename-input");await app.type("id:rename-input","Abandoned again");
  await app.press("id:nav-arrange");await app.press("id:nav-mix");
  expect(app.shows("id:rename-input")).toBe(false);
  expect(posts()).toEqual([]);
});

test("rename channel: stale revision leaves draft read-only, no automatic reapply",async()=>{
  const data=state();
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":()=>{data.revision++;data.project.tracks[0].name="External";return {status:409};}
  }});
  await app.press("id:rename-channel");await app.clear("id:rename-input");await app.type("id:rename-input","My draft");
  await app.press("id:rename-save");
  await app.waitUntil(()=>app.accessibility("id:channel-name")?.name==="Kênh 1 · External" && app.shows("Dự án đã thay đổi. Nhấn Hủy rồi mở lại."));
  expect(app.value("id:rename-input")).toBe("My draft");
  expect(app.enabled("id:rename-save")).toBe(false);
  await app.keyboard.press("enter");
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,trackId:"guitar",changes:{name:"My draft"}}
  ]);
  expect(app.enabled("id:undo")).toBe(false);
  await app.press("id:rename-cancel");await app.press("id:rename-channel");
  expect(app.value("id:rename-input")).toBe("External");
});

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

test("WAV placement: explicit one-sample nudge is exact, scoped and undoable at both song bounds",async()=>{
  const data=withStem(0);
  data.project.bpm=137; data.project.bars=1;
  const tracks=data.project.tracks as Track[];
  const first=tracks.find(t=>t.id==="stem")!;
  first.name="Jazz";
  const last=84_087;
  tracks.push({...first,id:"late",file:"Inputs/Late.wav",name:"Jazz",startFrame:last-1});
  const app=await fixture(data);
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.setViewport(1024,660);
  await app.press("id:select-stem");
  expect(app.accessibility("id:start-sample")?.name).toBe("Mốc bắt đầu: 0 mẫu trên bản phối 48 kHz");
  expect(app.enabled("id:start-earlier-sample")).toBe(false);
  expect(app.enabled("id:start-later-sample")).toBe(true);
  for(const id of ["start-earlier-sample","start-sample","start-later-sample","start-earlier","start-zero","start-later"])
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  await app.press("id:start-later-sample");
  expect(app.accessibility("id:start-sample")?.name).toBe("Mốc bắt đầu: 1 mẫu trên bản phối 48 kHz");
  await app.press("id:start-later");
  expect(app.accessibility("id:start-sample")?.name).toBe("Mốc bắt đầu: 481 mẫu trên bản phối 48 kHz");
  await app.press("id:start-earlier");
  await app.press("id:start-earlier-sample");
  expect(app.enabled("id:start-earlier-sample")).toBe(false);
  await app.press("id:select-late");
  expect(app.accessibility("id:start-later-sample")?.name).toContain("Jazz");
  expect(app.accessibility("id:start-later-sample")?.name).toContain("Kênh 6");
  await app.press("id:start-later-sample");
  expect(app.accessibility("id:start-sample")?.name).toBe("Mốc bắt đầu: 84087 mẫu trên bản phối 48 kHz");
  expect(app.enabled("id:start-later-sample")).toBe(false);
  expect(app.enabled("id:start-later")).toBe(false);
  await app.press("id:undo");
  expect(app.accessibility("id:start-sample")?.name).toBe("Mốc bắt đầu: 84086 mẫu trên bản phối 48 kHz");
  await app.press("id:redo");
  expect(app.accessibility("id:start-sample")?.name).toBe("Mốc bắt đầu: 84087 mẫu trên bản phối 48 kHz");
  await app.press("id:start-earlier-sample");
  expect(posts()).toEqual([
    {revision:7,trackId:"stem",changes:{startFrame:1}},
    {revision:8,trackId:"stem",changes:{startFrame:481}},
    {revision:9,trackId:"stem",changes:{startFrame:1}},
    {revision:10,trackId:"stem",changes:{startFrame:0}},
    {revision:11,trackId:"late",changes:{startFrame:last}},
    {revision:12,trackId:"late",changes:{startFrame:last-1}},
    {revision:13,trackId:"late",changes:{startFrame:last}},
    {revision:14,trackId:"late",changes:{startFrame:last-1}}
  ]);
  expect(first.startFrame).toBe(0);
  await app.press("id:select-guitar");
  expect(app.shows("id:start-sample")).toBe(false);
  expect(app.shows("id:start-later-sample")).toBe(false);
});

test("WAV placement: exact sample field stays inside the project clock and changes one ID only",async()=>{
  const data=withStem(12347);
  data.project.bpm=137;data.project.bars=1;
  const tracks=data.project.tracks as Track[], first=tracks.find(t=>t.id==="stem")!;
  first.name="Jazz";first.trimInFrame=1;first.trimOutFrame=12000;
  tracks.push({...first,id:"other",file:"Inputs/Other.wav",startFrame:12350});
  const app=await fixture(data);
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const input="id:start-input", save="id:start-apply";
  const type=async(raw:string)=>{await app.clear(input);if(raw) await app.type(input,raw);};
  await app.setViewport(1024,660);await app.press("id:select-stem");
  expect(app.layout("id:start-sample")?.clipped).toBe(false);
  await app.press("id:start-sample");
  expect(app.value(input)).toBe("12347");
  expect(app.accessibility(input)?.name).toContain("Jazz");
  expect(app.layout(input)?.clipped).toBe(false);
  for(const invalid of ["","-1","1.2","1e2","NaN","84088","12288000","999999999","12,000"]) {
    await type(invalid);
    expect(app.enabled(save)).toBe(false);
    await app.submit(input);
    expect(posts()).toEqual([]);
  }
  await type("41713");
  expect(app.enabled("id:start-earlier-sample")).toBe(false);
  expect(app.enabled("id:start-later-sample")).toBe(false);
  expect(app.layout(save)?.clipped).toBe(false);
  await app.submit(input);
  await app.waitUntil(()=>!app.shows(input));
  expect(app.accessibility("id:start-sample")?.name).toBe("Mốc bắt đầu: 41713 mẫu trên bản phối 48 kHz");
  await app.press("id:start-sample");await type("84087");await app.press(save);
  await app.waitUntil(()=>!app.shows(input));
  await app.press("id:undo");
  expect(app.accessibility("id:start-sample")?.name).toBe("Mốc bắt đầu: 41713 mẫu trên bản phối 48 kHz");
  await app.press("id:redo");
  expect(app.accessibility("id:start-sample")?.name).toBe("Mốc bắt đầu: 84087 mẫu trên bản phối 48 kHz");
  await app.press("id:start-sample");await type("0");await app.press(save);
  await app.waitUntil(()=>!app.shows(input));
  expect(posts()).toEqual([
    {revision:7,trackId:"stem",changes:{startFrame:41713}},
    {revision:8,trackId:"stem",changes:{startFrame:84087}},
    {revision:9,trackId:"stem",changes:{startFrame:41713}},
    {revision:10,trackId:"stem",changes:{startFrame:84087}},
    {revision:11,trackId:"stem",changes:{startFrame:0}},
  ]);
  expect(first.trimInFrame).toBe(1);expect(first.trimOutFrame).toBe(12000);
  expect(tracks.at(-1)?.startFrame).toBe(12350);
});

test("WAV placement: exact draft does not leak through selection, section, page, no-op or stale revision",async()=>{
  const data=withStem(100000);data.project.bpm=137;data.project.bars=1;
  const tracks=data.project.tracks as Track[], first=tracks.find(t=>t.id==="stem")!;
  tracks.push({...first,id:"other",file:"Inputs/Other.wav",startFrame:1});
  const app=await fixture(data);
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const input="id:start-input", save="id:start-apply";
  await app.press("id:select-stem");
  expect(app.shows("id:start-warning")).toBe(true);
  const draft=async()=>{await app.press("id:start-sample");await app.clear(input);await app.type(input,"41713");};
  // An older out-of-song value is not a valid new target. Rescue in one edit.
  await app.press("id:start-sample");expect(app.enabled(save)).toBe(false);
  await app.press("id:start-cancel");
  await draft();await app.press("id:select-other");expect(app.shows(input)).toBe(false);
  await app.press("id:select-stem");
  await draft();await app.press("id:wav-fades");expect(app.shows(input)).toBe(false);
  await app.press("id:wav-position");await draft();
  await app.press("id:nav-arrange");expect(app.shows(input)).toBe(false);
  await app.press("id:nav-mix");await draft();
  data.revision++;
  await app.press("id:refresh");await app.waitUntil(()=>!app.enabled(save));
  expect(app.texts()).toContain("Dự án đã thay đổi. Hủy rồi nhập lại.");
  // A read-only stale Input cannot use test.submit; physical Enter must not write.
  await app.keyboard.press("enter");expect(posts()).toEqual([]);
  expect(app.value(input)).toBe("41713");
  await app.press("id:start-cancel");
  await draft();await app.press(save);await app.waitUntil(()=>!app.shows(input));
  expect(app.shows("id:start-warning")).toBe(false);
  expect(posts()).toEqual([{revision:8,trackId:"stem",changes:{startFrame:41713}}]);
  await app.press("id:start-sample");await app.submit(input);
  await app.waitUntil(()=>!app.shows(input));expect(posts().length).toBe(1);
});

test("WAV placement: a one-sample nudge on an older out-of-song position cannot move later",async()=>{
  const data=withStem(84_088);data.project.bpm=137;data.project.bars=1;
  const app=await fixture(data);
  await app.press("id:select-stem");
  expect(app.shows("id:start-warning")).toBe(true);
  expect(app.enabled("id:start-later-sample")).toBe(false);
  await app.press("id:start-earlier-sample");
  expect(app.shows("id:start-warning")).toBe(false);
  expect(app.enabled("id:start-later-sample")).toBe(false);
  expect(app.accessibility("id:start-sample")?.name).toBe("Mốc bắt đầu: 84087 mẫu trên bản phối 48 kHz");
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,trackId:"stem",changes:{startFrame:84087}}
  ]);
});

test("WAV placement: fine nudge conflict does not replay at refreshed revision or another channel",async()=>{
  const data=withStem(8191);
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":()=>{
      data.revision=8;
      (data.project.tracks.find(t=>t.id==="stem") as Track).startFrame=7201;
      return {status:409};
    }
  }});
  await app.press("id:select-stem");
  await app.press("id:start-later-sample");
  await app.waitUntil(()=>app.enabled("id:start-later-sample") &&
    app.accessibility("id:start-sample")?.name==="Mốc bắt đầu: 7201 mẫu trên bản phối 48 kHz");
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,trackId:"stem",changes:{startFrame:8192}}
  ]);
  await app.press("id:select-guitar");
  expect(app.shows("id:start-later-sample")).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);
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
  await app.press("id:nav-mix");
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

test("single WAV acknowledgement selects its lane only in the original Sources view",async()=>{
  for(const route of ["leave","return","stay"] as const) {
    const data=state();
    const tracks=data.project.tracks;
    const stem={...tracks[0],id:"stem",instrument:"wav",name:"Stem",file:"Inputs/Stem.wav"};
    const next={...data,revision:data.revision+1,project:{...data.project,tracks:[...tracks,stem]}};
    const app=await open("./main.tsx",{...desktop,platform:"web",width:1024,height:660,network:{
      "GET */api/state":{body:data},
      "POST */api/import":{body:next,delay:650}
    }});
    await app.press("id:nav-sources");
    await app.press("id:import-Stem.wav");
    if(route!=="stay") {
      await app.press("id:nav-mix");
      await app.press("id:select-bass");
      expect(app.accessibility("id:channel-name")?.name).toBe("Kênh 4 · BASS");
      if(route==="return") await app.press("id:nav-sources");
    }
    if(route!=="leave") {
      await app.waitFor("id:remove-Stem.wav");
      await app.press("id:nav-mix");
    }
    await app.waitFor("id:select-stem");
    expect(app.accessibility("id:channel-name")?.name).toBe(route==="stay"?"Kênh 5 · Stem":"Kênh 4 · BASS");
    expect(app.enabled("id:undo")).toBe(false);
    const posts=app.requests().filter(q=>q.method==="POST");
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0].body!)).toEqual({revision:7,name:"Stem.wav"});
  }
});

test("batch acknowledgement selects its first lane only in the original Sources view",async()=>{
  for(const leave of [true,false]) {
    const data={...state(),inputs:["First.wav","Second.wav"]};
    const tracks=data.project.tracks;
    const next={...data,revision:data.revision+1,project:{...data.project,tracks:[...tracks,
      {...tracks[0],id:"stem-first",instrument:"wav",name:"First",file:"Inputs/First.wav"},
      {...tracks[0],id:"stem-second",instrument:"wav",name:"Second",file:"Inputs/Second.wav"}
    ]}};
    const app=await open("./main.tsx",{...desktop,platform:"web",width:1024,height:660,network:{
      "GET */api/state":{body:data},
      "POST */api/import-batch":{body:next,delay:650}
    }});
    await app.press("id:nav-sources"); await app.press("id:batch-start");
    await app.press("id:batch-toggle-First.wav"); await app.press("id:batch-toggle-Second.wav");
    await app.press("id:batch-submit");
    if(leave) {
      await app.press("id:nav-mix"); await app.press("id:select-bass");
      expect(app.accessibility("id:channel-name")?.name).toBe("Kênh 4 · BASS");
    } else {
      await app.waitFor("id:batch-start"); await app.press("id:nav-mix");
    }
    await app.waitFor("id:select-stem-first");
    expect(app.accessibility("id:channel-name")?.name).toBe(leave?"Kênh 4 · BASS":"Kênh 5 · First");
    const posts=app.requests().filter(q=>q.method==="POST");
    expect(posts.length).toBe(1);
    expect(JSON.parse(posts[0].body!)).toEqual({revision:7,names:["First.wav","Second.wav"]});
  }
});

test("batch: a typed WAV error is local to its checked selection",async()=>{
  const data=withStem();
  const names=["Good.wav","Broken.wav","Piano.wav"];
  const message="Broken.wav: Không đọc được WAV. Bỏ chọn tệp này hoặc xuất thành tệp WAV mới (PCM 24-bit, 48 kHz).";
  const input={...data,inputs:names};
  const denial={status:400,body:{error:"internal WAV detail",code:"invalid-import-wav",filename:names[1]}};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":{body:input},
    "POST */api/import-batch":denial
  }});
  const toggle=(name:string)=>"id:batch-toggle-"+name;
  const format="WAV PCM số nguyên 16/24/32-bit · mono/stereo · 44,1 / 48 / 96 kHz. Không hỗ trợ 32-bit float. Extensible 24 bit trong ô 32 bit: 8 bit đệm thấp bằng 0 (kiểm khi đọc mẫu).";
  await app.press("id:nav-sources");
  await app.waitFor("id:wav-input-format");
  expect(app.accessibility("id:wav-input-format")?.name?.includes(format)).toBe(true);
  expect(app.accessibility("id:wav-input-format")?.name?.includes("Extensible 24 bit trong ô 32 bit: 8 bit đệm thấp bằng 0 (kiểm khi đọc mẫu).")).toBe(true);
  await app.press("id:batch-start");
  await app.waitFor(format);
  expect(app.layout("id:wav-input-format")?.clipped).toBe(false);
  for(const name of names) await app.press(toggle(name));
  await app.press("id:batch-submit");
  await app.waitFor(message);
  expect(app.shows("internal WAV detail")).toBe(false);
  expect(app.layout("id:batch-invalid-wav")?.clipped).toBe(false);
  await app.press(toggle(names[0]));
  expect(app.shows(message)).toBe(true);
  await app.press(toggle(names[1]));
  expect(app.shows(message)).toBe(false);
  await app.press(toggle(names[1]));
  expect(app.shows(message)).toBe(false);
  await app.press("id:batch-submit");
  await app.waitFor(message);
  await app.press("id:batch-cancel");
  expect(app.shows(message)).toBe(false);
  await app.press("id:nav-arrange");
  expect(app.shows(message)).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(2);
  await app.press("id:nav-sources");
  await app.press("id:batch-start");
  expect(app.shows(message)).toBe(false);
  expect(app.enabled("id:batch-submit")).toBe(false);
});

test("batch: typed detail cannot identify a filename outside the selection",async()=>{
  for(const filename of ["unselected.wav","../private.wav",null]) {
    const app=await refusedBatch({status:400,body:{error:"Raw nonlocal detail",code:"invalid-import-wav",filename}});
    expect(app.shows("Không thể thêm nhóm WAV. Kiểm tra lại lựa chọn.")).toBe(true);
    expect(app.shows("id:batch-invalid-wav")).toBe(false);
    expect(app.shows("Raw nonlocal detail")).toBe(false);
  }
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

const sourceConflict="Tệp nguồn đã thay đổi. Hãy kiểm tra lại trước khi lưu.";
const source409={status:409,body:{error:sourceConflict}};
const neutralBatch="Nguồn WAV đã thay đổi. Kiểm tra lại nhóm trước khi thêm.";
const genericConflict="Dự án đã thay đổi hoặc đang bận. Kiểm tra rồi thử lại.";
type BatchReply={status?:number;body?:unknown;error?:string};
async function refusedBatch(post:BatchReply,refresh?:BatchReply) {
  const data={...state(),inputs:["A.wav","B.wav"]};
  let sent=false;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>sent && refresh?refresh:{body:data},
    "POST */api/import-batch":()=>{sent=true;return post;}
  }});
  await app.press("id:nav-sources");
  await app.press("id:batch-start");
  for(const name of data.inputs) await app.press("id:batch-toggle-"+name);
  await app.press("id:batch-submit");
  await app.waitUntil(()=>app.enabled("id:scan"));
  expect(app.requests().map(r=>r.method)).toEqual(refresh?["GET","POST","GET"]:["GET","POST"]);
  expect(app.texts().some(t=>t.includes("RAW_DETAIL") || t.includes(sourceConflict) || t.includes("/private/"))).toBe(false);
  return app;
}

test("batch: exact 409 + same snapshot names only the absent basename, without replay",async()=>{
  const prefix="Bản hòa âm buổi diễn thử trong phòng thu · bản chỉnh có nhiều lớp nhạc cụ · ";
  const piano=prefix+"02 Piano.wav", originals=[prefix+"04 Sáo.wav",piano,prefix+"03 Guitar.wav",prefix+"01 Trống.wav"];
  const inputs=[...originals,"05 Bass.wav"];
  const message=piano+" không còn trong danh sách. Còn 3 tệp đang chọn.";
  const data=state();
  let sent=false, restored=false;
  const app=await open("./main.tsx",{...desktop,platform:"linux",width:1024,height:660,network:{
    "GET */api/state":()=>({body:{...data,inputs:sent && !restored?inputs.filter(n=>n!==piano):inputs}}),
    "POST */api/import-batch":()=>{sent=true;return source409;}
  }});
  const button=(name:string)=>"id:batch-toggle-"+name;
  await app.press("id:nav-sources");
  await app.press("id:batch-start");
  for(const name of originals) await app.press(button(name));
  await app.press("id:batch-submit");
  await app.waitFor(message);
  expect(app.shows(genericConflict)).toBe(false);
  expect(app.shows(sourceConflict)).toBe(false);
  expect(app.shows(button(piano))).toBe(false);
  expect(app.shows("Đã chọn 3 · Còn 12/16 chỗ")).toBe(true);
  expect(app.layout("id:batch-hint")?.clipped).toBe(false);
  expect(app.requests().map(r=>r.method)).toEqual(["GET","POST","GET"]);
  expect(JSON.parse(app.requests()[1].body!)).toEqual({revision:7,names:originals});
  restored=true;
  await app.press("id:scan");
  await app.waitFor(button(piano));
  expect(app.shows(message)).toBe(false);
  expect(app.accessibility(button(piano))?.selected).toBe(false);
  expect(app.requests().filter(r=>r.method==="POST").length).toBe(1);
  await app.press(button(piano));
  await app.press("id:batch-submit");
  await app.waitFor(neutralBatch);
  const posts=app.requests().filter(r=>r.method==="POST");
  expect(posts.length).toBe(2);
  expect(JSON.parse(posts[1].body!)).toEqual({revision:7,names:[originals[0],originals[2],originals[3],piano]});
  await app.press(button(piano));
  expect(app.shows(neutralBatch)).toBe(false);
});

test("batch: no deletion inference for a capped list, no selection, or same-name changes",async()=>{
  const data=state();
  const capped=["B.wav",...Array.from({length:255},(_,i)=>i+".wav")];
  const app=await refusedBatch(source409,{body:{...data,inputs:capped}});
  expect(app.shows("A.wav không còn trong danh sách. Còn 1 tệp đang chọn.")).toBe(true);
  await app.press("id:batch-cancel");
  await app.press("id:batch-start");
  expect(app.texts().some(t=>t.includes("không còn trong danh sách"))).toBe(false);
  const empty=await refusedBatch(source409,{body:{...data,inputs:[]}});
  expect(empty.shows("2 tệp đã chọn không còn trong danh sách. Không còn tệp nào được chọn.")).toBe(true);
  expect(empty.enabled("id:batch-submit")).toBe(false);
  const same=await refusedBatch(source409,{body:{...data,inputs:["A.wav","B.wav"]}});
  expect(same.shows(neutralBatch)).toBe(true);
});

test("batch: revision, newly linked, capacity, running and unknown conflicts cannot name a missing file",async()=>{
  const data={...state(),inputs:["B.wav"]};
  const linked={...data.project.tracks[0],id:"other",instrument:"wav",file:"Inputs/B.wav"};
  const tracks=Array.from({length:15},(_,i)=>({...data.project.tracks[0],id:"ch"+i}));
  for(const patch of [{revision:8},{project:{...data.project,name:"New"}},
    {project:{...data.project,tracks:[...data.project.tracks,linked]}},
    {job:{state:"running",kind:"preview",message:""}},{job:{state:"unknown",kind:null,message:""}},
    {job:{state:"error",kind:"preview",message:"/private/RAW_DETAIL"}}]) {
    const app=await refusedBatch(source409,{body:{...data,...patch}});
    expect(app.shows(genericConflict)).toBe(true);
    expect(app.texts().some(t=>t.includes("không còn trong danh sách"))).toBe(false);
  }
  const capacity=await refusedBatch({status:409,body:{error:"Project changed. Refresh before editing or rendering."}},
    {body:{...data,revision:8,inputs:["A.wav","B.wav"],project:{...data.project,tracks}}});
  expect(capacity.shows("Số chỗ trống đã thay đổi. Bỏ bớt 1 tệp để tiếp tục.")).toBe(true);
  expect(capacity.enabled("id:batch-submit")).toBe(false);
  expect(capacity.shows(neutralBatch)).toBe(false);
  for(const response of [{status:409},{status:409,body:{error:"RAW_DETAIL"}},
      {status:409,body:{error:sourceConflict,other:"/private/path"}}]) {
    const app=await refusedBatch(response,{body:data});
    expect(app.shows(genericConflict)).toBe(true);
    expect(app.texts().some(t=>t.includes("không còn trong danh sách"))).toBe(false);
  }
});

test("batch: failed/unsafe refresh and uncertain POST never suggest missing stems",async()=>{
  for(const refresh of [{error:"offline"},{status:503,body:{error:"RAW_DETAIL"}},{body:{}},
    {body:{...state(),inputs:null}},{body:{...state(),inputs:["/private/Stem.wav"]}}]) {
    const app=await refusedBatch(source409,refresh);
    expect(app.shows(genericConflict)).toBe(true);
    expect(app.enabled("id:batch-submit")).toBe(false);
    expect(app.texts().some(t=>t.includes("không còn trong danh sách"))).toBe(false);
  }
  const denied=await refusedBatch({status:400,body:{error:"/private/RAW_DETAIL"}});
  expect(denied.shows("Không thể thêm nhóm WAV. Kiểm tra lại lựa chọn.")).toBe(true);
  for(const post of [{error:"timeout"},{error:"offline"},{status:408},{body:{}},{body:"not JSON"},
    {status:500,body:{error:"RAW_WRITE_DETAIL"}},{status:503,body:{error:"RAW_DETAIL"}}]) {
    const app=await refusedBatch(post);
    expect(app.shows(neutralBatch)).toBe(false);
    expect(app.shows("Chưa xác nhận được kết quả nhập. Nhấn Làm mới để kiểm tra.")).toBe(true);
    expect(app.shows("Đã chọn 2 · Còn 12/16 chỗ")).toBe(true);
    await app.press("id:batch-cancel");
    await app.press("id:nav-arrange");
    expect(app.shows("Chưa xác nhận được kết quả nhập. Nhấn Làm mới để kiểm tra.")).toBe(true);
  }
});

const notConfirmedBatch="Chưa xác nhận được kết quả nhập. Nhấn Làm mới để kiểm tra.";
const batchPresentText="Các tệp đã có trong dự án.";
async function startUncertainBatch(reply:BatchReply={error:"offline"}) {
  const names=["A.wav","B.wav"], data={...withStem(),inputs:["Stem.wav",...names]};
  const tracks=data.project.tracks;
  const [a,b]=names.map((name,i)=>({...tracks[0],name,id:"external"+i,instrument:"wav",file:"Inputs/"+name}));
  const complete={...data,revision:8,project:{...data.project,tracks:[...tracks,a,b]}};
  let wire:BatchReply={body:data};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,clock:{},network:{
    "GET */api/state":()=>wire,
    "POST */api/import-batch":reply
  }});
  await app.press("id:nav-sources");await app.press("id:batch-start");
  for(const name of names) await app.press("id:batch-toggle-"+name);
  await app.press("id:batch-submit");await app.waitFor(notConfirmedBatch);
  const poll=async(body:BatchReply)=>{wire=body;await app.clock!.fastForward(5500);};
  const read=async(body:BatchReply)=>{wire=body;await app.press("id:scan");};
  const writes=()=>app.requests().filter(r=>r.method==="POST").length;
  return {app,data,complete,a,b,tracks,poll,read,writes};
}
test("batch readback: all exact WAV channels present, one step to timeline without POST",async()=>{
  const {app,complete,poll,writes}=await startUncertainBatch();
  await poll({body:complete});
  await app.waitFor(batchPresentText);
  expect(app.shows(notConfirmedBatch)).toBe(false);
  expect(app.layout("id:batch-present")?.clipped).toBe(false);
  expect(app.enabled("id:batch-submit")).toBe(false);
  expect(app.requests().map(r=>r.method)).toEqual(["GET","POST","GET"]);
  await app.press("id:batch-present-arrange");
  expect(app.shows("id:arrangement")).toBe(true);
  expect(writes()).toBe(1);
});
test("batch readback: another client only adds one; absence or a synth label proves nothing",async()=>{
  const {app,data,complete,a,b,tracks,poll,writes}=await startUncertainBatch();
  const synth={...b,instrument:"piano",file:undefined};
  await poll({body:{...complete,project:{...data.project,tracks:[...tracks,a,synth]}}});
  await app.waitFor("Đã chọn 1 · Còn 9/16 chỗ");
  expect(app.accessibility("id:batch-toggle-B.wav")?.selected).toBe(true);
  expect(app.shows(batchPresentText)).toBe(false);
  expect(app.shows(notConfirmedBatch)).toBe(true);
  await poll({body:{...complete,revision:9,inputs:data.inputs.filter(n=>n!=="B.wav")}});
  await app.waitFor("Đã chọn 0 · Còn 9/16 chỗ");
  expect(app.shows(batchPresentText)).toBe(false);
  expect(app.shows(notConfirmedBatch)).toBe(true);
  await poll({body:{...complete,revision:9}});
  await app.waitFor(batchPresentText);
  expect(writes()).toBe(1);
});
test("batch readback: stale, foreign and failed reads cannot claim membership; correct project can recover",async()=>{
  const {app,data,complete,poll,read,writes}=await startUncertainBatch();
  await poll({body:{...complete,revision:6}});
  expect(app.shows(batchPresentText)).toBe(false);
  expect(app.accessibility("id:batch-toggle-A.wav")?.selected).toBe(true);
  expect(app.enabled("id:batch-submit")).toBe(false);
  await poll({body:{...complete,project:{...complete.project,name:"Other project"}}});
  expect(app.shows("Other project")).toBe(false);
  expect(app.shows(batchPresentText)).toBe(false);
  expect(app.accessibility("id:batch-toggle-B.wav")?.selected).toBe(true);
  await read({status:503,body:{error:"RAW_UNAVAILABLE"}});
  expect(app.shows(notConfirmedBatch)).toBe(true);
  expect(app.shows("RAW_UNAVAILABLE")).toBe(false);
  await read({body:data});
  expect(app.shows(notConfirmedBatch)).toBe(true);
  expect(app.enabled("id:batch-submit")).toBe(true);
  await poll({body:complete});
  await app.waitFor(batchPresentText);
  expect(writes()).toBe(1);
});
test("batch readback: every original channel removed on same project still permits editing",async()=>{
  const {app,complete,a,b,poll,writes}=await startUncertainBatch();
  const base={...complete,revision:10,inputs:[...complete.inputs,"C.wav"],
    project:{...complete.project,tracks:[a,b]}};
  await poll({body:base});
  expect(app.shows("Đã chọn 0 · Còn 14/16 chỗ")).toBe(true);
  expect(app.shows(batchPresentText)).toBe(false);
  expect(app.shows(notConfirmedBatch)).toBe(true);
  await app.press("id:batch-toggle-C.wav");
  expect(app.enabled("id:batch-submit")).toBe(true);
  await app.press("id:batch-cancel");
  expect(app.shows(notConfirmedBatch)).toBe(true);
  await app.press("id:nav-arrange");
  expect(app.enabled("id:preview")).toBe(true);
  expect(writes()).toBe(1);
});
test("batch readback: cancel after foreign read keeps warning until normal refresh",async()=>{
  for(const leave of ["batch-cancel","nav-arrange"]) {
    const {app,data,complete,poll,read,writes}=await startUncertainBatch();
    await poll({body:{...complete,project:{...complete.project,name:"Other project"}}});
    expect(app.enabled("id:batch-submit")).toBe(false);
    await app.press("id:"+leave);
    if(leave==="nav-arrange") await app.press("id:nav-sources");
    expect(app.shows(notConfirmedBatch)).toBe(true);
    expect(app.enabled("id:batch-start")).toBe(false);
    const seen=app.requests().length;
    await app.clock!.fastForward(5500);
    expect(app.requests().length).toBe(seen);
    expect(app.enabled("id:batch-start")).toBe(false);
    await read({body:data});
    expect(app.shows(notConfirmedBatch)).toBe(false);
    expect(app.enabled("id:batch-start")).toBe(true);
    expect(writes()).toBe(1);
  }
});
test("batch readback: an explicit HTTP 500 stays a rejection, not a lost acknowledgement",async()=>{
  const {app,complete,poll,writes}=await startUncertainBatch({status:500,body:"Bad write"});
  await poll({body:complete});
  expect(app.shows(notConfirmedBatch)).toBe(true);
  expect(app.shows(batchPresentText)).toBe(false);
  expect(writes()).toBe(1);
});

const wavChecking="Mất phản hồi. Đang kiểm tra bản xuất WAV…";
const wavFound="Có bản WAV mới trong dự án. Mở Bản xuất để xem.";
const wavUnknown="Chưa xác nhận được bản WAV. Kiểm tra Bản xuất trước khi thử lại.";
async function fullExportCase(reply:BatchReply={error:"offline"},withPreview=true) {
  const oldPath="/mix/Exports/Stillmix-export-r7-111111111111.wav";
  const newPath="/mix/Exports/Stillmix-export-r7-222222222222.wav";
  const data={...withStem(),rangeExportAvailable:true,
    rangePreviewId:withPreview?"a".repeat(32):null,
    previewUrl:withPreview?host+"/media/demo.wav":null,
    exportId:"1".repeat(32),exportPath:oldPath,job:{state:"done",kind:"export",message:""}};
  const done={...data,exportId:"2".repeat(32),exportPath:newPath};
  let wire:BatchReply={body:data}, posts=0;
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,clock:{},network:{
    "GET */api/state":()=>wire,
    "POST */api/export":()=>++posts===1?reply:{body:done}
  }});
  await app.waitUntil(()=>app.enabled("id:export"));
  await app.press("id:export");
  const poll=async(body:BatchReply,ms=180)=>{wire=body;await app.clock!.fastForward(ms);};
  const read=async(body:BatchReply)=>{wire=body;await app.press("id:refresh");};
  const writes=()=>app.requests().filter(r=>r.method==="POST");
  return {app,data,done,oldPath,newPath,poll,read,writes};
}
test("full WAV recovery: known same mix and new receipt, no replay and only a neutral result",async()=>{
  const {app,data,done,newPath,poll,writes}=await fullExportCase();
  expect(app.shows(wavChecking)).toBe(true);
  expect(app.enabled("id:export")).toBe(false);
  await poll({body:{...data,job:{state:"running",kind:"export",message:""}}});
  expect(app.enabled("id:export")).toBe(false);
  await poll({body:done});
  await app.waitFor(wavFound);
  expect(app.shows("Đã xuất WAV · 48 kHz / 24-bit")).toBe(false);
  expect(app.enabled("id:play")).toBe(true);
  await app.press("id:nav-output");
  expect(app.shows(newPath)).toBe(true);
  expect(writes().map(q=>JSON.parse(q.body!))).toEqual([{revision:7}]);
});
test("full WAV recovery: an old receipt only opens a deliberate retry",async()=>{
  const {app,data,oldPath,poll,writes}=await fullExportCase({error:"timeout"},false);
  await poll({body:data});
  await app.waitFor(wavUnknown);
  expect(app.enabled("id:export")).toBe(true);
  await app.press("id:nav-output");
  expect(app.shows(oldPath)).toBe(true);
  expect(writes().length).toBe(1);
  await app.press("id:export");
  await app.waitFor("Đã xuất WAV · 48 kHz / 24-bit");
  expect(writes().length).toBe(2);
});
test("full WAV recovery: a changed identity, grid, preview or other job cannot prove the WAV",async()=>{
  for(const variant of ["old-id","old-path","revision","epoch","other-job","other-folder"] as const) {
    const {app,data,done,poll,writes}=await fullExportCase();
    const cases={
      "old-id":{exportId:data.exportId},"old-path":{exportPath:data.exportPath},
      revision:{revision:8,exportPath:"/mix/Exports/Stillmix-export-r8-222222222222.wav"},
      epoch:{rangePreviewId:"b".repeat(32)},
      "other-job":{job:{state:"done",kind:"measure",message:""}},
      "other-folder":{exportPath:"/other/Exports/Stillmix-export-r7-222222222222.wav"}
    };
    await poll({body:{...done,...cases[variant]}});
    await app.waitFor(wavUnknown);
    expect(app.shows(wavFound)).toBe(false);
    expect(writes().length).toBe(1);
  }
});
test("full WAV recovery: status outage recovers by a manual read and does not replay",async()=>{
  const {app,done,poll,read,writes}=await fullExportCase();
  await poll({error:"offline"});
  await app.waitFor("Chưa xác nhận được bản WAV. Nhấn Đồng bộ để kiểm tra.");
  expect(app.enabled("id:export")).toBe(false);
  await read({body:done});
  await app.waitFor(wavFound);
  expect(writes().length).toBe(1);
});
test("full WAV recovery: while disconnected, do not expose the cached master; one verified read restores it",async()=>{
  const {app,data,oldPath,poll,read,writes}=await fullExportCase();
  await app.press("id:nav-output");
  await app.waitFor("Đang xác minh bản xuất WAV…");
  for(const id of ["export-path","copy","measure"])
    expect(app.shows("id:"+id)).toBe(false);
  await poll({error:"offline"});
  await app.waitFor("Chưa xác minh được bản xuất. Nhấn Đồng bộ để kiểm tra.");
  for(const id of ["export-path","copy","measure","measure-lufs","measure-truepeak"])
    expect(app.shows("id:"+id)).toBe(false);
  await app.press("id:nav-mix");
  expect(app.shows("id:view-output")).toBe(false);
  await app.press("id:nav-output");
  const count=app.requests().length;
  await read({body:data});
  await app.waitFor(oldPath);
  expect(app.enabled("id:copy")).toBe(true);
  expect(app.shows(wavUnknown)).toBe(true);
  expect(app.requests().slice(count).map(r=>r.method+" "+new URL(r.url).pathname)).toEqual(["GET /api/state"]);
  expect(writes().length).toBe(1);
});
test("full WAV recovery: do not revive a removed master or measurements after resync",async()=>{
  const {app,data,poll,read,writes}=await fullExportCase();
  await app.press("id:nav-output");
  await poll({error:"offline"});
  await app.waitFor("Chưa xác minh được bản xuất. Nhấn Đồng bộ để kiểm tra.");
  const count=app.requests().length;
  await read({body:{...data,exportPath:null,exportId:null,measurement:null,
    job:{state:"error",kind:"export",message:"Bản xuất đã thay đổi. Hãy xuất lại trước khi đo."}}});
  expect(app.enabled("id:export")).toBe(true);
  expect(app.shows("Bản xuất đã thay đổi. Hãy xuất lại trước khi đo.")).toBe(true);
  for(const id of ["export-path","copy","measure","measure-lufs","measure-truepeak"])
    expect(app.shows("id:"+id)).toBe(false);
  expect(app.requests().slice(count).map(r=>r.method+" "+new URL(r.url).pathname)).toEqual(["GET /api/state"]);
  expect(writes().length).toBe(1);
});
test("full WAV recovery: a stale revision is not evidence and a normal read unlocks",async()=>{
  const {app,data,done,poll,read,writes}=await fullExportCase();
  await poll({body:{...done,revision:6,exportPath:"/mix/Exports/Stillmix-export-r6-222222222222.wav"}});
  await app.waitFor("Chưa xác nhận được bản WAV. Nhấn Đồng bộ để kiểm tra.");
  expect(app.enabled("id:export")).toBe(false);
  await read({body:data});
  expect(app.enabled("id:export")).toBe(true);
  expect(app.shows(wavFound)).toBe(false);
  expect(writes().length).toBe(1);
});
test("full WAV recovery: an explicit HTTP 500 does not trigger acknowledgement recovery",async()=>{
  const {app,poll,done,writes}=await fullExportCase({status:500,body:{error:"Không ghi được WAV."}});
  await app.waitFor("Không ghi được WAV.");
  await poll({body:done},5500);
  expect(app.shows(wavFound)).toBe(false);
  expect(app.shows("Không ghi được WAV.")).toBe(true);
  expect(writes().length).toBe(1);
});

test("listed WAV controls describe their distinct file and current channel while a structural edit is pending",async()=>{
  const data=state();
  const long="Bản thu jazz của nhóm · trích nhịp đầu buổi tối · bản ghi dành cho phòng thu · take ";
  const a=long+"A.wav", b=long+"B.wav", unlinked=long+"C.wav";
  const first={...data.project.tracks[0],id:"j-a",instrument:"wav",name:"Jazz",file:"Inputs/"+a};
  const second={...first,id:"j-b",file:"Inputs/"+b};
  data.inputs=[a,b,unlinked];
  data.project.tracks=[first,second];
  const next={...data,revision:data.revision+1,project:{...data.project,tracks:[second]}};
  const app=await open("./main.tsx",{...desktop,platform:"web",width:1024,height:660,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/remove":{body:next,delay:650}
  }});
  await app.press("id:nav-sources");
  await app.waitFor("id:remove-"+a);
  const label=(id:string)=>app.accessibility("id:"+id)?.label;
  const warning="Gỡ kênh sẽ mất các chỉnh sửa của kênh. Thao tác này không xóa tệp WAV gốc; Hoàn tác không khôi phục kênh.";
  const suffix=" khỏi bản phối. Không xóa tệp WAV gốc; mất các chỉnh sửa của kênh. Hoàn tác không khôi phục kênh.";
  expect(app.shows("id:remove-warning")).toBe(true);
  expect(app.shows(warning)).toBe(true);
  expect(label("remove-"+a)).toBe("Gỡ kênh 1 · "+a+suffix);
  expect(label("remove-"+b)).toBe("Gỡ kênh 2 · "+b+suffix);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(label("import-"+unlinked)).toBe("Thêm kênh từ "+unlinked);
  await app.press("id:remove-"+a);await app.press("id:remove-confirm");
  expect(app.enabled("id:remove-"+b)).toBe(false);
  expect(app.enabled("id:import-"+unlinked)).toBe(false);
  expect(label("remove-"+b)).toContain(b);
  await app.waitFor("id:import-"+a);
  expect(label("remove-"+b)).toContain("Gỡ kênh 1 · "+b);
  expect(label("import-"+a)).toBe("Thêm kênh từ "+a);
  expect(app.enabled("id:import-"+unlinked)).toBe(true);
  await app.press("id:batch-start");
  expect(label("batch-toggle-"+a)).toBe("Chọn "+a);
  expect(app.shows("id:remove-warning")).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:data.revision,trackId:"j-a"}
  ]);
});

test("listed shared WAV: remove a specific channel, then retain the singleton controls",async()=>{
  const stem={...withStem().project.tracks[1],name:"Jazz",file:"Inputs/Shared.wav"};
  const a={...stem,id:"take-a",pan:-1},b={...stem,id:"take-b",pan:1};
  const base=state();
  let data={...base,inputs:["Shared.wav","Spare.wav"],project:{...base.project,tracks:[a,b]}};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/remove":q=>{
      const {revision,trackId}=JSON.parse(q.body!);
      expect(revision).toBe(data.revision);
      data={...data,revision:data.revision+1,project:{...data.project,tracks:data.project.tracks.filter(t=>t.id!==trackId)}};
      return {body:data,delay:300};
    }
  }});
  const first="id:listed-remove-take-a",second="id:listed-remove-take-b",single="id:remove-Shared.wav";
  await app.press("id:nav-sources");await app.waitFor(second);
  expect(app.shows("id:shared-source-Shared.wav")).toBe(true);
  expect(app.shows(single)).toBe(false);
  expect(app.accessibility(first)?.label).toContain("Gỡ kênh 1 · Jazz · Shared.wav");
  expect(app.accessibility(second)?.label).toContain("Gỡ kênh 2 · Jazz · Shared.wav");
  expect(app.layout(second)?.clipped).toBe(false);
  await app.setViewport(1440,900);
  expect(app.layout(first)?.clipped).toBe(false);
  expect(app.layout(second)?.clipped).toBe(false);
  await app.press("id:batch-start");
  expect(app.shows(first)).toBe(false);expect(app.shows(second)).toBe(false);
  expect(app.shows("id:batch-toggle-Shared.wav")).toBe(false);expect(app.shows("id:batch-toggle-Spare.wav")).toBe(true);
  await app.press("id:batch-cancel");await app.press(second);await app.press("id:remove-confirm");
  expect(app.enabled(first)).toBe(false);expect(app.enabled(second)).toBe(false);
  await app.waitFor(single);
  expect(app.shows("id:shared-source-Shared.wav")).toBe(false);expect(app.shows("id:import-Shared.wav")).toBe(false);
  expect(app.accessibility(single)?.label).toContain("Gỡ kênh 1 · Shared.wav");
  await app.press(single);await app.press("id:remove-confirm");await app.waitFor("id:import-Shared.wav");
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!)))
    .toEqual([{revision:7,trackId:"take-b"},{revision:8,trackId:"take-a"}]);
});

test("listed shared WAV: update the ordinal after conflict, never retry by file or index",async()=>{
  const stem={...withStem().project.tracks[1],name:"Jazz",file:"Inputs/Shared.wav"};
  const a={...stem,id:"take-a",pan:-1},b={...stem,id:"take-b",pan:1};
  const base=state();let data={...base,inputs:["Shared.wav"],project:{...base.project,tracks:[a,b]}};
  let count=0;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/remove":()=>{
      if(++count===1) {
        data={...data,revision:8,project:{...data.project,tracks:[b,a]}};
        return {status:409};
      }
      data={...data,revision:9,project:{...data.project,tracks:[a]}};
      return {body:data};
    }
  }});
  const second="id:listed-remove-take-b";
  await app.press("id:nav-sources");await app.waitFor(second);
  await app.press(second);await app.press("id:remove-confirm");
  await app.waitFor("Dự án đã thay đổi hoặc đang bận. Kiểm tra rồi thử lại.");
  expect(app.accessibility(second)?.label).toContain("Gỡ kênh 1 · Jazz · Shared.wav");
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);
  await app.press(second);await app.press("id:remove-confirm");await app.waitFor("id:remove-Shared.wav");
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!)))
    .toEqual([{revision:7,trackId:"take-b"},{revision:8,trackId:"take-b"}]);
});

test("unlisted WAV: scan restores the exact name without writes, duplicated rows or stale batch actions",async()=>{
  const data=withStem();
  const original="Stem.wav", alternative="stem.wav";
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>({body:data})
  }});
  await app.press("id:nav-sources");
  await app.waitFor("id:remove-Stem.wav");
  const scan=async()=>{await app.press("id:scan");await app.waitUntil(()=>app.enabled("id:scan"));};
  data.inputs=[alternative,"Other.wav"];
  await scan();
  expect(app.shows("id:remove-Stem.wav")).toBe(false);
  expect(app.shows("id:import-stem.wav")).toBe(true);
  expect(app.layout("id:unlisted-remove-stem")?.clipped).toBe(false);
  expect(app.shows("id:remove-warning")).toBe(true);
  expect(app.shows("Gỡ kênh sẽ mất các chỉnh sửa của kênh. Thao tác này không xóa tệp WAV gốc; Hoàn tác không khôi phục kênh.")).toBe(true);
  expect(app.accessibility("id:unlisted-remove-stem")?.label).toBe(
    "Gỡ kênh 2 · Stem · Stem.wav khỏi bản phối. Không xóa tệp WAV gốc; mất các chỉnh sửa của kênh. Hoàn tác không khôi phục kênh.");
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.texts().filter(t=>t===original).length).toBe(1);
  expect(app.shows("5/16 kênh")).toBe(true);
  await app.press("id:batch-start");
  expect(app.shows("id:unlisted-remove-stem")).toBe(false);
  expect(app.shows("id:batch-toggle-Stem.wav")).toBe(false);
  await app.press("id:batch-toggle-stem.wav");
  await app.press("id:batch-toggle-Other.wav");
  data.inputs=[original,"Other.wav"];
  await scan();
  expect(app.shows("id:batch-toggle-Stem.wav")).toBe(false);
  expect(app.accessibility("id:batch-toggle-Other.wav")?.selected).toBe(true);
  await app.press("id:batch-cancel");
  expect(app.shows("id:unlisted")).toBe(false);
  expect(app.texts().filter(t=>t===original).length).toBe(1);
  expect(app.shows("id:remove-Stem.wav")).toBe(true);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.audio().length).toBe(0);
});

test("unlisted WAV: full project, same-file references, conflict refresh and removal by exact ID only",async()=>{
  const base=state();
  const tracks=Array.from({length:16},(_,i)=>({...base.project.tracks[0],instrument:"wav",id:"w"+i,
    name:"Take "+i,file:"Inputs/"+(i<14?"Stem"+i+".wav":"Shared.wav"),mute:i===15}));
  let data={...base,inputs:[] as string[],project:{...base.project,tracks}};
  let count=0;
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/remove":()=>{
      if(++count===1) {
        data={...data,revision:8,inputs:["New.wav",...tracks.slice(0,14).map(t=>t.file.slice(7))]};
        return {status:409};
      }
      data={...data,revision:9,project:{...data.project,tracks:tracks.slice(0,15)}};
      return {body:data};
    }
  }});
  const remove="id:unlisted-remove-w15";
  await app.press("id:nav-sources");
  await app.waitFor("id:unlisted");
  expect(app.shows("16/16 kênh")).toBe(true);
  expect(app.shows("Chưa thấy WAV phù hợp trong Inputs/.")).toBe(false);
  expect(app.enabled("id:batch-start")).toBe(false);
  expect(app.layout("id:unlisted-remove-w0")?.clipped).toBe(false);
  await app.scroll("id:sources-list",1800);
  expect(app.layout(remove)?.clipped).toBe(false);
  expect(app.accessibility(remove)?.label).toContain("Gỡ kênh 16 · Take 15 · Shared.wav");
  const posts=()=>app.requests().filter(q=>q.method==="POST");
  expect(posts().length).toBe(0);
  await app.press(remove);await app.press("id:remove-confirm");
  await app.waitFor("Dự án đã thay đổi hoặc đang bận. Kiểm tra rồi thử lại.");
  expect(posts().length).toBe(1);
  expect(app.shows("id:unlisted-remove-w14")).toBe(true);
  expect(app.shows("id:unlisted-remove-w0")).toBe(false);
  expect(app.enabled("id:import-New.wav")).toBe(false);
  await app.scroll("id:sources-list",-1800);
  await app.press(remove);await app.press("id:remove-confirm");
  await app.waitUntil(()=>app.enabled("id:import-New.wav") && app.shows("15/16 kênh"));
  expect(app.shows(remove)).toBe(false);
  expect(app.shows("id:unlisted-remove-w14")).toBe(true);
  expect(posts().every(q=>q.url.endsWith("/api/remove"))).toBe(true);
  expect(posts().map(q=>JSON.parse(q.body!))).toEqual([{revision:7,trackId:"w15"},{revision:8,trackId:"w15"}]);
  expect(app.audio().length).toBe(0);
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

test("trim: submitting either input invokes the same guarded edit as Save",async()=>{
  const data=withStem(480);
  const app=await fixture(data);
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.press("id:select-stem");
  await app.press("id:wav-trim");
  await app.clear("id:trim-in");
  await app.type("id:trim-in","0,05");
  await app.type("id:trim-out","0.02");
  await app.submit("id:trim-out");
  expect(edits()).toEqual([]);
  await app.clear("id:trim-out");
  await app.type("id:trim-out","0.300021");
  await app.submit("id:trim-out");
  await app.waitUntil(()=>!app.enabled("id:trim-cancel"));
  expect(edits()).toEqual([{revision:7,trackId:"stem",changes:{trimInFrame:2400,trimOutFrame:14401}}]);
  await app.submit("id:trim-out");
  expect(edits().length).toBe(1);
  await app.clear("id:trim-in");
  await app.type("id:trim-in","0,052083");
  await app.submit("id:trim-in");
  await app.waitUntil(()=>!app.enabled("id:trim-cancel"));
  expect(edits()[1]).toEqual({revision:8,trackId:"stem",changes:{trimInFrame:2500,trimOutFrame:14401}});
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

test("tempo: direct BPM entry saves once, restores in one Undo, retains stepper and bars",async()=>{
  const app=await fixture();
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.setViewport(1024,660);
  expect(app.accessibility("id:bpm-edit")?.name).toBe("Nhập BPM, hiện tại 96");
  await app.press("id:bpm-edit");
  expect(app.enabled("id:bars-edit")).toBe(false);
  expect(app.enabled("id:bpm-down")).toBe(false);
  expect(app.enabled("id:bpm-up")).toBe(false);
  for(const id of ["bpm-edit","bpm-input","bpm-hint","bpm-apply","bpm-cancel","play","clock","inspector","bars-edit"])
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  for(const invalid of ["0","59","201","137.5","1e2","+96","1370"]) {
    await app.clear("id:bpm-input");
    await app.type("id:bpm-input",invalid);
    expect(app.enabled("id:bpm-apply")).toBe(false);
    await app.submit("id:bpm-input");
    expect(edits()).toEqual([]);
  }
  await app.clear("id:bpm-input"); await app.type("id:bpm-input","137");
  await app.keyboard.press("tab");
  expect(edits()).toEqual([]);
  await app.press("id:bpm-cancel");
  expect(app.shows("id:bpm-input")).toBe(false);
  await app.press("id:bpm-edit");
  await app.type("id:bpm-input","96");
  await app.submit("id:bpm-input");
  expect(edits()).toEqual([]);
  expect(app.shows("id:bpm-input")).toBe(false);
  await app.press("id:bpm-edit");
  await app.type("id:bpm-input","137");
  await app.submit("id:bpm-input");
  expect(edits()).toEqual([{revision:7,trackId:"master",changes:{bpm:137}}]);
  expect(app.shows("137 BPM")).toBe(true);
  expect(app.shows("id:bpm-input")).toBe(false);
  expect(app.texts()).toContain("00:00 / 00:07");
  await app.press("id:undo");
  expect(app.shows("96 BPM")).toBe(true);
  await app.press("id:redo");
  expect(app.shows("137 BPM")).toBe(true);
  await app.press("id:bpm-up");
  expect(app.shows("138 BPM")).toBe(true);
  await app.press("id:bpm-down");
  expect(app.shows("137 BPM")).toBe(true);
  await app.press("id:bpm-edit"); await app.type("id:bpm-input","200"); await app.press("id:bpm-apply");
  expect(app.enabled("id:bpm-up")).toBe(false);
  await app.press("id:bpm-edit"); await app.type("id:bpm-input","60"); await app.press("id:bpm-apply");
  expect(app.enabled("id:bpm-down")).toBe(false);
  await app.press("id:bars-edit"); await app.type("id:bars-input","2"); await app.press("id:bars-apply");
  expect(edits().map(e=>e.changes)).toEqual([{bpm:137},{bpm:96},{bpm:137},{bpm:138},{bpm:137},{bpm:200},{bpm:60},{bars:2}]);
});

test("tempo: a concurrent revision rejects stale draft, cancel and choose new value explicitly",async()=>{
  const data=state();
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":()=>{data.revision++;data.project.bpm=120;return {status:409};}
  }});
  await app.press("id:bpm-edit");
  await app.type("id:bpm-input","137");
  await app.submit("id:bpm-input");
  await app.waitFor("120 BPM");
  expect(app.value("id:bpm-input")).toBe("137");
  expect(app.enabled("id:bpm-apply")).toBe(false);
  expect(app.texts()).toContain("Dự án đã thay đổi. Nhấn Hủy rồi nhập lại.");
  // NSH test.submit requires an editable Input. Use the keyboard for the
  // stale readonly input and retain the no-extra-POST assertion.
  await app.keyboard.press("enter");
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);
  await app.press("id:bpm-cancel");
  expect(app.enabled("id:bpm-up")).toBe(true);
  expect(app.enabled("id:bpm-edit")).toBe(true);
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
  // A recorded POST is not an acknowledgement. Wait for each exact
  // revision and the single writer to unlock before the next gesture.
  const commit=async(id:string,revision:number)=>{
    await app.press("id:"+id);
    await app.waitUntil(()=>app.shows("Chưa có bản nghe thử cho r"+revision) && app.enabled("id:refresh"));
  };
  await app.press("id:select-stem");
  await commit("start-later",8);
  await app.press("id:wav-trim");
  await app.type("id:trim-out","0.125");
  expect(edits().length).toBe(1);
  await commit("trim-save",9);
  await commit("undo",10);
  expect(edits()[2]).toEqual({revision:9,trackId:"stem",changes:{trimInFrame:0,trimOutFrame:0}});
  expect(app.value("id:trim-out")).toBe("");
  await commit("undo",11);
  expect(edits()[3]).toEqual({revision:10,trackId:"stem",changes:{startFrame:0}});
  await commit("redo",12);
  await commit("redo",13);
  expect(edits()[5]).toEqual({revision:12,trackId:"stem",changes:{trimInFrame:0,trimOutFrame:6000}});
  expect(app.value("id:trim-out")).toBe("0,125");
});

test("history: rejected reversal, failed edit, blocked neutral reset and an unchanged reply keep the existing stacks",async()=>{
  const data=state();
  let reject=false,unchangedReply=false;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":(q:StubRequest)=>{
      if(reject) return {status:400,body:{error:"Không lưu được."}};
      const body=JSON.parse(q.body!), t=data.project.tracks.find(k=>k.id===body.trackId)!;
      if(unchangedReply) return {body:data};
      if(JSON.stringify({...t,...body.changes})!==JSON.stringify(t)) {
        Object.assign(t,body.changes);data.revision++;
      }
      return {body:data};
    }}});
  // A press can return before the initial GET or a writer has settled.
  // A rejected edit or a same-revision reply also must settle before the
  // next gesture. A neutral reset is now disabled before any request.
  const posts=()=>app.requests().filter(q=>q.method==="POST");
  const settled=(r:number)=>app.shows("Chưa có bản nghe thử cho r"+r) && app.enabled("id:refresh");
  await app.waitUntil(()=>settled(7) && app.enabled("id:flat"));
  const press=async(id:string,revision:number,next:number,changes:Record<string,number|boolean>,fail=false,trackId="guitar")=>{
    const count=posts().length;
    expect(settled(revision)).toBe(true);
    expect(app.enabled("id:"+id)).toBe(true);
    reject=fail;
    await app.press("id:"+id);
    await app.waitUntil(()=>posts().length>count && settled(next));
    const writes=posts();
    expect(writes.length).toBe(count+1);
    expect(writes[count].url.endsWith("/api/mix")).toBe(true);
    expect(JSON.parse(writes[count].body!)).toEqual({revision,trackId,changes});
    expect(app.shows("Không lưu được.")).toBe(fail);
  };
  const flat={pan:0,lowDb:0,highDb:0,send:0};
  await press("flat",7,8,flat);
  await press("mute-guitar",8,9,{mute:true});
  await press("undo",9,9,{mute:false},true);
  expect(app.enabled("id:redo")).toBe(false);
  expect(app.accessibility("id:mute-guitar")?.selected).toBe(true);
  await press("undo",9,10,{mute:false});
  expect(app.enabled("id:redo")).toBe(true);
  // This UI knows that the confirmed guitar is already flat.
  const beforeNeutral=posts().length;
  expect(app.enabled("id:flat")).toBe(false);
  expect(posts().length).toBe(beforeNeutral);
  expect(app.enabled("id:redo")).toBe(true);
  // Keep same-revision confirmed-no-op history coverage separately. The
  // piano is nonneutral so its reset is an enabled, deliberate attempt;
  // the stub returns unchanged state for this one request.
  await app.press("id:select-piano");
  expect(app.enabled("id:flat")).toBe(true);
  unchangedReply=true;
  await press("flat",10,10,flat,false,"piano");
  unchangedReply=false;
  expect(data.project.tracks[1].pan).toBe(.12);
  expect(app.enabled("id:redo")).toBe(true);
  await app.press("id:select-guitar");
  await press("solo-guitar",10,10,{solo:true},true);
  expect(app.enabled("id:redo")).toBe(true);
  expect(app.accessibility("id:solo-guitar")?.selected).toBe(false);
  await press("redo",10,11,{mute:true});
  expect(app.accessibility("id:mute-guitar")?.selected).toBe(true);
  await press("undo",11,12,{mute:false});
  await press("undo",12,13,{pan:.12,send:.2});
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.texts()).toContain("R 12");
  expect(posts().length).toBe(9);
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
  await app.waitFor("id:bpm-up");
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

test("history: observed equal revision replacement clears both stacks, not reordered or media-only snapshots",async()=>{
  let data=state();
  const app=await open("./main.tsx",{...desktop,clock:{},network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":(q:StubRequest)=>{
      const body=JSON.parse(q.body!);
      if(body.revision!==data.revision) return {status:409};
      const target=body.trackId==="master"?data.project:data.project.tracks.find(t=>t.id===body.trackId);
      Object.assign(target!,body.changes);data.revision++;
      return {body:data};
    }}});
  const posts=()=>app.requests().filter(q=>q.method==="POST");
  const enabled=()=>app.enabled("id:undo") && app.enabled("id:redo");
  const cleared=()=>!app.enabled("id:undo") && !app.enabled("id:redo");
  const settled=(revision:number)=>app.enabled("id:refresh") && app.shows("Chưa có bản nghe thử cho r"+revision);
  const press=async(id:string,next:number)=>{
    const count=posts().length;
    await app.press("id:"+id);
    await app.waitUntil(()=>posts().length===count+1 && settled(next));
  };
  await app.waitUntil(()=>settled(7));
  await press("bpm-up",8);await press("bars-up",9);await press("undo",10);
  expect(enabled()).toBe(true);
  // Same values/array order, but both top-level and track keys reordered.
  const reverse=<T extends object>(obj:T)=>Object.fromEntries(Object.entries(obj).reverse()) as T;
  data={...data,project:reverse({...data.project,tracks:data.project.tracks.map(reverse)})};
  await app.press("id:refresh");await app.waitUntil(()=>settled(10));
  expect(enabled()).toBe(true);
  data={...data,inputs:[...data.inputs,"Other.wav"]};
  await app.clock!.fastForward(5500);expect(enabled()).toBe(true);
  expect(posts().length).toBe(3);
  // An externally replaced current project at the same revision.
  data={...data,project:{...data.project,bpm:130}};
  await app.press("id:refresh");
  await app.waitUntil(()=>settled(10) && app.shows("130 BPM"));
  expect(cleared()).toBe(true);expect(posts().length).toBe(3);
  // Fresh legitimate edit/Undo/Redo after the explicit readback.
  await press("bpm-up",11);await press("undo",12);await press("redo",13);
  await press("bars-up",14);await press("undo",15);
  expect(enabled()).toBe(true);
  // A background GET with the same revision, job, inputs and media.
  const getCount=app.requests().filter(q=>q.method==="GET").length;
  data={...data,project:{...data.project,bpm:111}};
  await app.clock!.fastForward(5500);
  await app.waitUntil(()=>app.requests().filter(q=>q.method==="GET").length>getCount && app.shows("111 BPM"));
  expect(cleared()).toBe(true);expect(posts().length).toBe(8);
});

test("history: first edit uses the accepted same-revision idle project even when history was empty",async()=>{
  let data=state();data.revision=10;data.project.tracks[0].gainDb=0;
  const other={...data.project.tracks[1]};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,clock:{},network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":(q:StubRequest)=>{
      const body=JSON.parse(q.body!);
      if(body.revision!==data.revision) return {status:409};
      const target=data.project.tracks.find(t=>t.id===body.trackId);
      Object.assign(target!,body.changes);data.revision++;
      return {body:data};
    }}});
  const writes=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const reads=()=>app.requests().filter(q=>q.method==="GET"&&q.url.endsWith("/api/state")).length;
  const empty=()=>!app.enabled("id:undo")&&!app.enabled("id:redo");
  const poll=async()=>{const old=reads();await app.clock!.fastForward(5500);await app.waitUntil(()=>reads()>old);expect(reads()).toBe(old+1);};
  await app.press("id:nav-mix");await app.waitFor("id:row-guitar");
  expect(app.texts()).toContain("0.0 dB");expect(empty()).toBe(true);
  // Equal and key-reordered snapshots plus a media-only/input change do
  // not discard a focused unsaved draft or create a mix request.
  await app.press("id:gain-exact");await app.clear("id:gain-entry");await app.type("id:gain-entry","-5");
  await poll();expect(app.value("id:gain-entry")).toBe("-5");
  const reverse=<T extends object>(o:T)=>Object.fromEntries(Object.entries(o).reverse()) as T;
  data={...data,project:reverse({...data.project,tracks:data.project.tracks.map(reverse)})};
  await poll();expect(app.value("id:gain-entry")).toBe("-5");
  data={...data,inputs:[...data.inputs,"Other.wav"]};
  await poll();expect(app.value("id:gain-entry")).toBe("-5");
  await app.press("id:gain-exact-cancel");expect(empty()).toBe(true);expect(writes()).toEqual([]);
  // Same revision and every other idle field unchanged, both stacks empty.
  data={...data,project:{...data.project,tracks:data.project.tracks.map(t=>t.id==="guitar"?{...t,gainDb:1.5}:t)}};
  await poll();
  await app.waitUntil(()=>app.texts().includes("+1.5 dB"));
  expect(empty()).toBe(true);expect(writes()).toEqual([]);
  await app.setViewport(1440,900);
  await app.press("id:gain-exact");expect(app.value("id:gain-entry")).toBe("1,5");
  await app.clear("id:gain-entry");await app.type("id:gain-entry","-3");await app.press("id:gain-exact-save");
  await app.waitUntil(()=>!app.shows("id:gain-entry")&&data.revision===11);
  expect(app.enabled("id:undo")).toBe(true);
  await app.press("id:undo");await app.waitUntil(()=>data.revision===12&&app.enabled("id:refresh"));
  expect(data.project.tracks[0].gainDb).toBe(1.5);expect(app.texts()).toContain("+1.5 dB");
  await app.press("id:redo");await app.waitUntil(()=>data.revision===13&&app.enabled("id:refresh"));
  expect(data.project.tracks[0].gainDb).toBe(-3);expect(data.project.tracks[1]).toEqual(other);
  expect(writes()).toEqual([
    {revision:10,trackId:"guitar",changes:{gainDb:-3}},
    {revision:11,trackId:"guitar",changes:{gainDb:1.5}},
    {revision:12,trackId:"guitar",changes:{gainDb:-3}}
  ]);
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
  await app.waitFor("id:bpm-up");
  await app.press("id:bpm-up");
  await app.press("id:nav-sources");
  await app.press("id:import-Stem.wav");
  await app.press("id:nav-mix");
  expect(app.enabled("id:undo")).toBe(false);
  await app.press("id:bpm-up");
  await app.press("id:undo");
  expect(app.enabled("id:redo")).toBe(true);
  await app.press("id:nav-sources");
  await app.press("id:remove-Stem.wav");await app.press("id:remove-confirm");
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
  await app.waitFor("id:bpm-up");
  await app.press("id:bpm-up");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  await app.press("id:bpm-up");
  await app.waitFor("Chưa có bản nghe thử cho r9");
  await app.press("id:undo");
  await app.waitFor("Chưa có bản nghe thử cho r10");
  expect(app.enabled("id:undo")).toBe(true);
  expect(app.enabled("id:redo")).toBe(true);
  await app.press("id:preview");
  await app.waitFor("Đang dựng bản nghe thử…");
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(false);
  rendered=true;
  await app.press("id:refresh");
  await app.waitFor("Dựng lại");
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  rendered=false;
  await app.press("id:undo");
  await app.waitFor("Chưa có bản nghe thử cho r11");
  expect(app.audio().at(-1)?.command).toBe("close");
  expect(app.enabled("id:play")).toBe(false);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(true);
  expect(app.shows("96 BPM")).toBe(true);
});

// Synthetic bridge capabilities, never the session's own preview or API key.
const waveUrl=(revision=7,token="b")=>host+"/media/Stillmix-preview-r"+revision+"-aaaaaaaaaaaa.wav?token="+token.repeat(64);
const waveReport={frames:480_000,duration:10,sampleRate:48_000,channels:2,bits:24,peaks:Array(96).fill(.125),
  peakDb:-18,prePeakDb:-18,overSamples:0,clippedSamples:0,reductionDb:0,tracks:[]};
function header() {
  const b=new Uint8Array(44), v=new DataView(b.buffer);
  const put=(i:number,tag:string)=>{for(const c of tag) b[i++]=c.charCodeAt(0);};
  put(0,"RIFF"); v.setUint32(4,2_880_036,true); put(8,"WAVEfmt ");
  v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,2,true);
  v.setUint32(24,48_000,true); v.setUint32(28,288_000,true); v.setUint16(32,6,true);
  v.setUint16(34,24,true); put(36,"data"); v.setUint32(40,2_880_000,true);
  return b;
}

test("wave zoom accepts only the current preview and canonical PCM24 RIFF layout",()=>{
  const z=waveZoom();
  for(const url of [null,waveUrl(6),waveUrl().replace("/media/","/api/"),waveUrl()+"x",
    waveUrl().replace("127.0.0.1","localhost"),waveUrl().replace("preview","export")]) {
    z.follow(url,7,waveReport);
    expect(z.available()).toBe(false);
  }
  for(const patch of [{duration:9},{sampleRate:44_100},{channels:1},{bits:16},{frames:0},{peaks:[]}]) {
    z.follow(waveUrl(),7,{...waveReport,...patch});
    expect(z.available()).toBe(false);
  }
  z.follow(waveUrl(),7,waveReport);
  expect(z.available()).toBe(true);
  expect(validHeader(header(),480_000)).toBe(true);
  expect(validHeader(header(),479_999)).toBe(false);
  expect(validHeader(header().slice(0,43),480_000)).toBe(false);
  for(let i=0;i<44;i++) {
    const b=header(); b[i]^=1;
    expect(validHeader(b,480_000)).toBe(false);
  }
});

test("wave zoom bins include both ends of all 192 cells and preserve signed left/right extrema",async()=>{
  for(const count of [12_000,24_000] as const) {
    const buf=new Uint8Array(count*6+2).subarray(1,-1);
    const left:number[]=[],right:number[]=[];
    const put=(i:number,n:number)=>{buf[i]=n&255;buf[i+1]=(n>>8)&255;buf[i+2]=(n>>16)&255;};
    for(let k=0;k<192;k++) {
      const a=Math.ceil(k*count/192), b=Math.ceil((k+1)*count/192)-1;
      const l=k===0?-8_388_608:(k%2===0?1:-1)*(k+1000);
      const r=k===191?8_388_607:(k%2===0?-1:1)*(2000-k);
      put(6*a,l); put(6*b+3,r);
      left.push(Math.abs(l)/8_388_608); right.push(Math.abs(r)/8_388_608);
    }
    const result=await stereoPeaks(buf,()=>true);
    expect(result.left).toEqual(left); expect(result.right).toEqual(right);
    const area={first:256*48_000-count,count};
    expect(seekFrame(area,-1,600)).toBe(area.first);
    expect(seekFrame(area,300,600)).toBe(area.first+count/2);
    expect(seekFrame(area,600,600)).toBe(12_287_999);
  }
  await expect(stereoPeaks(new Uint8Array(71_999),()=>true)).rejects.toThrow();
  let current=true;
  setTimeout(()=>{current=false;},0);
  await expect(stereoPeaks(new Uint8Array(144_000),()=>current)).rejects.toThrow();
});

// NSH's network stubs send text/JSON only. For binary edge cases supply a
// synthetic Response directly to the helper; live.test and blank.test also
// exercise the real native fetch/HTTP path with freshly rendered fixtures.
function partial(url:string,range:string,defect="") {
  const [first,last]=range.slice(6).split("-").map(Number);
  const n=last-first+1, data=first===0?header():new Uint8Array(n);
  const response=new Response(defect==="short"?data.subarray(1):defect==="long"?new Uint8Array(n+1):data,{
    status:defect==="status"?200:206,headers:{
      "Content-Type":defect==="type"?"text/plain":"audio/wav",
      "Content-Length":String(defect==="length"?n+1:n),
      "Content-Range":"bytes "+(defect==="offset"?first+1:first)+"-"+last+"/"+(defect==="size"?2_880_043:2_880_044)
    }});
  Object.defineProperty(response,"url",{value:defect==="url"?url+"x":url});
  return response;
}
async function until(done:()=>boolean) {
  const limit=Date.now()+3000;
  while(!done() && Date.now()<limit) await new Promise<void>(resolve=>setTimeout(resolve,1));
  expect(done()).toBe(true);
}
test("wave zoom rejects a full response, wrong URL, range, total, content type or byte count",async()=>{
  const original=globalThis.fetch, z=waveZoom();
  try {
    z.follow(waveUrl(),7,waveReport);
    for(const defect of ["status","url","offset","size","length","type","short","long"]) {
      globalThis.fetch=async(url,init)=>{
        const range=new Headers(init?.headers).get("range")!;
        return partial(String(url),range,range==="bytes=0-43"?"":defect);
      };
      z.show(12_000,0);
      await until(()=>!z.loading());
      expect(z.failed()).toBe(true);
      expect(z.detail()).toBeNull();
    }
  } finally {z.clear(); globalThis.fetch=original;}
});

test("wave zoom holds one range at a time, coalesces requests and drops revoked replies",async()=>{
  const original=globalThis.fetch, z=waveZoom(), requests:string[]=[];
  const replies:(()=>void)[]=[];
  try {
    globalThis.fetch=(url,init)=>new Promise<Response>(resolve=>{
      const range=new Headers(init?.headers).get("range")!;
      requests.push(range);
      replies.push(()=>resolve(partial(String(url),range)));
    });
    z.follow(waveUrl(),7,waveReport);
    z.show(12_000,0); replies.shift()!();
    await until(()=>requests.length===2);
    for(let i=0;i<10;i++) z.move(1);
    z.show(24_000,9.99);
    expect(requests).toEqual(["bytes=0-43","bytes=44-72043"]);
    replies.shift()!();
    await until(()=>requests.length===3);
    expect(requests[2]).toBe("bytes=2736044-2880043");
    expect(z.detail()).toBeNull();
    replies.shift()!();
    await until(()=>!z.loading());
    expect(z.detail()?.first).toBe(456_000);
    expect(z.detail()?.count).toBe(24_000);
    expect(z.hasNext()).toBe(false);
    z.move(-1);
    expect(requests.length).toBe(4);
    z.follow(waveUrl(7,"c"),7,waveReport); // Same revision, different preview.
    expect(z.detail()).toBeNull();
    z.show(12_000,0);
    expect(requests.length).toBe(4);
    replies.shift()!();
    await until(()=>requests.length===5);
    expect(requests[4]).toBe("bytes=0-43");
    z.follow(null,8); // External edit while the replacement header is pending.
    replies.shift()!();
    await new Promise<void>(resolve=>setTimeout(resolve,10));
    expect(requests.length).toBe(5);
    expect(z.available()).toBe(false);
    expect(z.detail()).toBeNull();
    expect(z.failed()).toBe(false);
  } finally {z.clear(); globalThis.fetch=original;}
});

test("wave zoom failure leaves the overview seekable and an external revision clears the controls",async()=>{
  let revision=7;
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>({body:revision===7?{...state(),report:waveReport,previewUrl:waveUrl()}:{...state(),revision}}),
    "GET */media/*":{status:416,body:"not available"}
  }});
  await app.press("id:nav-mix");
  await app.waitFor("id:wave-250");
  await app.press("id:wave-250");
  await app.waitFor("Không đọc được chi tiết. Đang hiện tổng quan.");
  expect(app.layout("id:wave-status")?.clipped).toBe(false);
  expect(app.accessibility("id:wave-all")?.selected).toBe(true);
  expect(app.shows("id:wave-window")).toBe(false);
  expect(app.texts().some(t=>t.includes("token="))).toBe(false);
  await app.press("id:wave");
  expect(app.audio().some(a=>a.command==="seek" && Math.abs((a.position??0)-5)<.05)).toBe(true);
  revision++;
  await app.press("id:refresh");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.shows("id:wave-status")).toBe(false);
  expect(app.shows("id:wave-250")).toBe(false);
  expect(app.audio().at(-1)?.command).toBe("close");
});

test("master compression: legacy off, strict boolean on/off and history preserve canonical omissions",async()=>{
  const data=state() as ReturnType<typeof state>&{project:{masterComp?:boolean}};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":q=>{
      const {changes}=JSON.parse(q.body!);
      if(changes.masterComp===true) data.project.masterComp=true;
      else delete data.project.masterComp;
      data.revision++;
      return {body:data,delay:60};
    }
  }});
  await app.waitFor("Nén nhẹ · Tắt");
  expect(app.accessibility("id:master-comp")?.selected).toBe(false);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.layout("id:master-comp")?.clipped).toBe(false);
  const commits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const set=async(id:string,revision:number,on:boolean)=>{
    await app.press("id:"+id);
    await app.waitUntil(()=>app.shows("Chưa có bản nghe thử cho r"+(revision+1)) && app.enabled("id:master-comp"));
    expect(commits().at(-1)).toEqual({revision,trackId:"master",changes:{masterComp:on}});
    expect(app.accessibility("id:master-comp")?.selected).toBe(on);
    expect(app.texts()).toContain(on?"Nén nhẹ · Bật":"Nén nhẹ · Tắt");
    expect(app.shows("id:master-comp-reduction")).toBe(false);
  };
  await set("master-comp",7,true);
  await set("undo",8,false);
  expect(app.enabled("id:undo")).toBe(false);
  await set("redo",9,true);
  await set("master-comp",10,false);
  await set("undo",11,true);
  await set("redo",12,false);
  expect(commits().length).toBe(6);
});

test("master compression: compact measured peak compression is separate from uniform reduction",async()=>{
  const data=state();
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":{body:{...data,project:{...data.project,masterComp:true},exportPath:"Exports/mix.wav",
      report:{...waveReport,masterCompReductionDb:3.25,reductionDb:1.7}}}
  }});
  await app.waitFor("Nén nhẹ · Bật");
  expect(app.texts()).toContain("Nén tối đa 3.3 dB");
  expect(app.texts()).toContain("Giảm đều 1.7 dB");
  for(const id of ["nav-tasks","master-sample-peak","master","master-comp","master-comp-reduction"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
  await app.press("id:nav-output");
  expect(app.texts()).toContain("Nén nhẹ · Mức giảm tối đa: 3.3 dB");
  expect(app.texts()).toContain("Giảm đều toàn bản phối: 1.7 dB");
  for(const id of ["sample-peaks","sample-compression","sample-reduction","peak-guidance"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
});

test("master compression: hide invalid, absent or disabled measurements, show a measured zero",async()=>{
  const data=state();
  let value:unknown=0, enabled=true;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>({body:{...data,project:{...data.project,masterComp:enabled},
      report:{...waveReport,masterCompReductionDb:value}}})
  }});
  await app.waitFor("Nén tối đa 0.0 dB");
  await app.press("id:nav-output");
  expect(app.texts()).toContain("Nén nhẹ · Mức giảm tối đa: 0.0 dB");
  for(value of [undefined,-1,null,"1.5",true,2.5]) {
    if(value===2.5) enabled=false;
    data.revision++;
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
    expect(app.shows("id:master-comp-reduction")).toBe(false);
    expect(app.shows("id:sample-compression")).toBe(false);
    expect(app.shows("id:sample-reduction")).toBe(true);
  }
});

const meterId="a".repeat(32), secondId="b".repeat(32);
const meterExport={...state(),measurementAvailable:true,exportId:meterId,exportPath:"Exports/First.wav",
  report:{...waveReport,masterCompReductionDb:3.1},project:{...project(),masterComp:true}};
const readingA={exportId:meterId,integratedLufs:-16.2,truePeakDbtp:.3};
const measureJob=(status:string,message="")=>({kind:"measure",state:status,message});

const meterChanged="Bản xuất đã thay đổi. Hãy xuất lại trước khi đo.";
const meterGeneric="Dự án đã thay đổi hoặc đang bận. Kiểm tra rồi thử lại.";
const meterConflictBody={error:"Hãy chọn bản xuất mới nhất của phiên hiện tại."};
const measured={...meterExport,measurement:readingA,job:measureJob("done"),rangePreviewId:"c".repeat(32),
  previewUrl:waveUrl()};
const missingMaster={...measured,measurement:null,exportId:null,exportPath:null,job:measureJob("error",meterChanged)};
type MeterReply={body?:object;status?:number;error?:string};
async function meterConflict(refresh:MeterReply,expected=meterGeneric,body:object|null=meterConflictBody,initial:object=measured) {
  let sent=false;
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>sent?refresh:{body:initial},
    "POST */api/measure":()=>{sent=true;return {status:409,...(body && {body})};}
  }});
  await app.press("id:nav-output");
  await app.waitFor("id:measure");
  await app.press("id:measure");
  await app.waitUntil(()=>app.enabled("id:refresh") && app.requests().length>=3);
  expect(app.shows(expected)).toBe(true);
  expect(app.shows(meterChanged)).toBe(expected===meterChanged);
  expect(app.texts().some(t=>t.includes("RAW_METER") || t.includes(meterConflictBody.error))).toBe(false);
  expect(app.requests().map(q=>q.method+" "+q.url.slice(host.length))).toEqual(
    ["GET /api/state","POST /api/measure","GET /api/state"]);
  expect(JSON.parse(app.requests()[1].body!)).toEqual({revision:7,exportId:meterId});
  expect(app.audio()).toEqual([]);
  return app;
}

test("export meter: 409 confirmed loss after measuring or before first measurement preserves the specific advice",async()=>{
  const first={...meterExport,rangePreviewId:null,measurement:null,job:{kind:"export",state:"done",message:""}};
  for(const initial of [first,measured]) {
    const stale={...initial,exportId:null,exportPath:null,measurement:null,
      job:{...initial.job,state:"error",message:meterChanged}};
    const app=await meterConflict({body:stale},meterChanged,meterConflictBody,initial);
    for(const id of ["copy","export-path","measure","measure-lufs","measure-truepeak"])
      expect(app.shows("id:"+id)).toBe(false);
    expect(app.enabled("id:export")).toBe(true);
    expect(app.shows("Chưa có bản xuất khả dụng cho phiên bản này.")).toBe(true);
    expect(app.layout("id:status")?.clipped).toBe(false);
    await app.press("id:nav-arrange");
    expect(app.enabled("id:play")).toBe(initial===measured);
  }
});

test("export meter: 409 on a newly issued receipt keeps the replacement and never replays",async()=>{
  const replacement={...meterExport,exportId:secondId,exportPath:"Exports/New.wav",measurement:null,
    job:{kind:"export",state:"done",message:""}};
  const app=await meterConflict({body:replacement});
  expect(app.shows(replacement.exportPath)).toBe(true);
  expect(app.enabled("id:measure")).toBe(true);
  expect(app.enabled("id:copy")).toBe(true);
  expect(app.shows("id:measure-lufs")).toBe(false);
});

test("export meter: 409 busy or unfamiliar bodies cannot identify a lost master even if the refresh reports loss",async()=>{
  for(const body of [null,{error:"A render is already running"},{error:"RAW_METER"},{...meterConflictBody,extra:true}])
    await meterConflict({body:missingMaster},meterGeneric,body);
});

test("export meter: 409 changed revision, unrelated job or incomplete proof stays generic",async()=>{
  for(const patch of [{revision:8},{project:{...measured.project,bpm:100}},{previewUrl:null},
    {rangePreviewId:"d".repeat(32)},{job:measureJob("running")},{job:measureJob("error","RAW_METER")},
    {job:{...missingMaster.job,kind:"export"}},{exportId:meterId},{exportPath:measured.exportPath},
    {measurement:readingA},{exportId:undefined},{exportPath:undefined},{measurement:undefined},
    {measurementAvailable:false},{report:null},{inputs:undefined}])
    await meterConflict({body:{...missingMaster,...patch}});
},15000);

test("export meter: 409 failed resync grants no retry or stale measurements",async()=>{
  for(const reply of [{error:"offline"},{status:503,body:{error:"RAW_METER"}},{body:{}}]) {
    const app=await meterConflict(reply);
    expect(app.shows("id:measure")).toBe(false);
    expect(app.shows("id:measure-lufs")).toBe(false);
    expect(app.enabled("id:export")).toBe(false);
  }
});

test("export meter: opt-in ID-only scan, busy lock, independent dBTP at compact size and re-export invalidation",async()=>{
  let exported=0, scanning=false, finish=false;
  const snapshot=()=>exported===0?state():exported===1?meterExport:
    {...meterExport,exportPath:"Exports/Second.wav",exportId:secondId,measurement:null};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>({body:finish?{...meterExport,measurement:readingA,job:measureJob("done")}:
      scanning?{...meterExport,job:measureJob("running")}:snapshot()}),
    "POST */api/export":()=>{exported++; scanning=finish=false; return {body:snapshot()};},
    "POST */api/measure":()=>{scanning=true; return {body:{...meterExport,job:measureJob("running")}};}
  }});
  const requests=()=>app.requests().filter(q=>q.url.endsWith("/api/measure"));
  await app.press("id:nav-output");
  expect(app.shows("id:measure")).toBe(false);
  await app.press("id:export");
  await app.waitFor("Đo LUFS & true peak");
  expect(requests().length).toBe(0);
  expect(app.shows("id:measure-lufs")).toBe(false);
  await app.press("id:measure");
  await app.waitFor("Đang đo LUFS và true peak của bản xuất…");
  await app.waitUntil(()=>app.requests().filter(q=>q.url.endsWith("/api/state")).length>=2);
  expect(app.enabled("id:measure")).toBe(false);
  expect(app.enabled("id:export")).toBe(false);
  expect(app.enabled("id:master-comp")).toBe(false);
  expect(app.enabled("id:copy")).toBe(true);
  expect(requests().length).toBe(1);
  expect(requests()[0].method).toBe("POST");
  expect(JSON.parse(requests()[0].body!)).toEqual({revision:7,exportId:meterId});
  finish=true;
  await app.waitFor("Độ lớn tích hợp: -16.2 LUFS");
  expect(app.texts()).toContain("True peak ước tính: +0.3 dBTP");
  expect(app.texts().some(t=>t.includes("Đỉnh mẫu WAV: -18.0 dBFS"))).toBe(true);
  expect(app.enabled("id:measure")).toBe(true);
  for(const id of ["measure","measure-lufs","measure-truepeak","sample-peaks","sample-compression","peak-guidance"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
  await app.press("id:export");
  await app.waitFor("Exports/Second.wav");
  expect(app.shows("id:measure-lufs")).toBe(false);
  expect(app.shows("id:measure-truepeak")).toBe(false);
  expect(requests().length).toBe(1);
});

test("export meter: actionable advice only for a current displayed true peak above zero",async()=>{
  let data={...meterExport,measurement:{...readingA,truePeakDbtp:.3 as number|null}};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,
    network:{"GET */api/state":()=>({body:data})}});
  await app.press("id:nav-output");
  const tip="id:true-peak-guidance";
  expect(app.shows(tip)).toBe(true);
  expect(app.texts().some(t=>t.includes("Hạ âm lượng Master, xuất WAV mới rồi đo lại.") && t.includes("Nếu đỉnh WAV không đổi, hãy hạ thêm Master."))).toBe(true);
  expect(app.layout(tip)?.clipped).toBe(false);
  for(const [value,text,warn] of [
    [null,"Chưa xác minh",false],[-.1,"-0.1 dBTP",false],[0,"0.0 dBTP",false],
    [0.04,"0.0 dBTP",false],[-.04,"0.0 dBTP",false],[.1,"+0.1 dBTP",true],
  ] as const) {
    data={...meterExport,measurement:{...readingA,truePeakDbtp:value}};
    await app.press("id:refresh");
    await app.waitFor("True peak ước tính: "+text);
    await app.waitUntil(()=>app.enabled("id:refresh"));
    expect(app.shows(tip)).toBe(warn);
  }
  data={...meterExport,exportId:secondId,exportPath:"Exports/Second.wav",measurement:readingA};
  await app.press("id:refresh");
  await app.waitFor("Exports/Second.wav");
  expect(app.shows("id:measure-truepeak")).toBe(false);
  expect(app.shows(tip)).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("export meter: stale revision, wrong file, cleared measurement and independent unknown readings",async()=>{
  let data:object={...meterExport,measurement:{...readingA,integratedLufs:null}};
  const app=await open("./main.tsx",{...desktop,network:{"GET */api/state":()=>({body:data})}});
  const sync=async(overrides:object)=>{
    data={...meterExport,...overrides};
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  await app.press("id:nav-output");
  expect(app.texts()).toContain("Độ lớn tích hợp: Chưa xác minh");
  expect(app.texts()).toContain("True peak ước tính: +0.3 dBTP");
  await sync({measurement:{...readingA,truePeakDbtp:null}});
  expect(app.texts()).toContain("Độ lớn tích hợp: -16.2 LUFS");
  expect(app.texts()).toContain("True peak ước tính: Chưa xác minh");
  await sync({measurement:null});
  expect(app.shows("id:measure-lufs")).toBe(false);
  await sync({revision:8,measurement:readingA});
  expect(app.shows("id:measure-truepeak")).toBe(false);
  expect(app.shows("id:measure")).toBe(false);
  await sync({revision:8,exportId:secondId,exportPath:"Exports/Second.wav",measurement:readingA});
  expect(app.shows("id:measure-lufs")).toBe(false);
  expect(app.enabled("id:measure")).toBe(true);
  await sync({revision:8,exportPath:null,exportId:null,measurement:readingA});
  expect(app.shows("id:measure")).toBe(false);
  expect(app.shows("id:measure-truepeak")).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("export meter: measured digital silence is distinct from unverified or under-gate audio",async()=>{
  const zero={...meterExport.report,peakDb:null,prePeakDb:null,peaks:Array(96).fill(0)};
  const unknown={...readingA,integratedLufs:null,truePeakDbtp:null};
  let data:object={...meterExport,report:zero,measurement:null};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,
    network:{"GET */api/state":()=>({body:data})}});
  await app.press("id:nav-output");
  const silence="id:measure-silence";
  const sync=async(overrides:object)=>{
    data={...meterExport,...overrides};
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  expect(app.shows(silence)).toBe(false);
  await sync({report:zero,measurement:unknown,job:measureJob("done")});
  await app.waitFor("WAV im lặng số: mọi mẫu bằng 0. Không có mức LUFS hay true peak hữu hạn.");
  expect(app.shows(silence)).toBe(true);
  expect(app.layout(silence)?.clipped).toBe(false);
  expect(app.shows("id:measure-lufs")).toBe(false);
  expect(app.shows("id:measure-truepeak")).toBe(false);
  expect(app.shows("id:true-peak-guidance")).toBe(false);

  await sync({report:{...meterExport.report,peakDb:-87},measurement:unknown,job:measureJob("done")});
  expect(app.shows(silence)).toBe(false);
  expect(app.texts()).toContain("Độ lớn tích hợp: Chưa xác minh");
  expect(app.texts()).toContain("True peak ước tính: Chưa xác minh");
  await sync({report:{...zero,peakDb:undefined},measurement:unknown,job:measureJob("done")});
  expect(app.shows(silence)).toBe(false);
  expect(app.shows("id:measure-lufs")).toBe(true);
  await sync({report:zero,measurement:unknown,job:measureJob("error","Không đo được")});
  expect(app.shows(silence)).toBe(false);
  expect(app.shows("id:measure-lufs")).toBe(false);
  await sync({revision:8,exportPath:"Exports/Second.wav",exportId:secondId,report:zero,measurement:unknown});
  expect(app.shows(silence)).toBe(false);
  expect(app.shows("id:measure-lufs")).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("export meter: errors keep the file, retry explicitly and never rewrite audio",async()=>{
  let attempts=0;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":{body:meterExport},
    "POST */api/measure":()=>({body:++attempts===1?
      {...meterExport,job:measureJob("error","Không đo được bản xuất."),measurement:null}:
      {...meterExport,job:measureJob("done"),measurement:readingA}})
  }});
  await app.press("id:nav-output");
  await app.press("id:measure");
  await app.waitFor("Không đo được bản xuất.");
  expect(app.texts()).toContain("Exports/First.wav");
  expect(app.shows("id:measure-lufs")).toBe(false);
  expect(app.enabled("id:copy")).toBe(true);
  expect(app.enabled("id:measure")).toBe(true);
  expect(attempts).toBe(1);
  await app.press("id:measure");
  await app.waitFor("Độ lớn tích hợp: -16.2 LUFS");
  expect(app.shows("Không đo được bản xuất.")).toBe(false);
  const posts=app.requests().filter(q=>q.method==="POST");
  expect(posts.length).toBe(2);
  expect(posts.every(q=>q.url.endsWith("/api/measure"))).toBe(true);
  expect(app.audio().length).toBe(0);
});

test("export meter: legacy bridge, unsupported FFmpeg, missing ID or path-shaped ID never start a scan",async()=>{
  let data:object={...state(),exportPath:meterExport.exportPath};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{"GET */api/state":()=>({body:data})}});
  await app.press("id:nav-output");
  expect(app.shows("id:measure")).toBe(false);
  expect(app.shows("id:measure-unavailable")).toBe(false);
  for(const patch of [{exportId:null},{exportId:meterExport.exportPath},{measurementAvailable:false}]) {
    data={...meterExport,measurement:readingA,...patch};
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
    expect(app.shows("id:measure")).toBe(false);
    expect(app.shows("id:measure-lufs")).toBe(false);
    expect(app.enabled("id:copy")).toBe(true);
    expect(app.enabled("id:export")).toBe(true);
  }
  expect(app.layout("id:measure-unavailable")?.clipped).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

// Two different clocks; report order deliberately does not match strip order.
function tailFixture() {
  const stem={...project().tracks[0],name:"Keys",id:"keys",instrument:"wav",file:"Inputs/Keys.wav"};
  const timed={startFrame:48_000,trimInFrame:12_000,trimOutFrame:468_000};
  const g={...stem,...timed,id:"vox",name:"Vox",file:"Inputs/Vox.wav"};
  const vox={id:"vox",active:true,peakDb:null,sourceSampleRate:44_100,sourceFrames:441_000,
    convertedFrames:480_000,placedFrames:432_000,paddedFrames:48_000,trimmedFrames:48_000,...timed};
  const keys={id:"keys",active:true,peakDb:null,sourceSampleRate:96_000,sourceFrames:960_002,
    convertedFrames:480_001,paddedFrames:0,trimmedFrames:1};
  return {...state(),previewUrl:waveUrl(),project:{...project(),tracks:[g,stem]},
    report:{...waveReport,tracks:[keys,vox]}};
}

test("clip tails: converted clocks, trim boundaries, intentional cuts and EOF use only placed frames",()=>{
  const data=tailFixture(), [g,keys]=data.project.tracks;
  expect(clipTails(data.project,data.report)).toEqual([
    {id:"vox",name:"Vox",frames:24_000,movable:true},
    {id:"keys",name:"Keys",frames:1,movable:false}
  ]);
  const selected=(first:number,last:number,placed:number,source=600_000)=>{
    const times={startFrame:48_000,trimInFrame:first,trimOutFrame:last};
    return clipTails({...data.project,tracks:[{...g,...times}]},
      {...waveReport,tracks:[{id:g.id,active:true,peakDb:null,sourceFrames:source,
        placedFrames:placed,paddedFrames:480_000-placed,...times}]});
  };
  expect(selected(48_000,480_000,432_000)).toEqual([]); // Exactly fits, despite excluded file ends.
  expect(selected(48_000,470_000,422_000)).toEqual([]);
  expect(selected(48_000,0,432_000)[0].frames).toBe(120_000); // End of file.
  expect(selected(48_000,800_000,432_000,480_001)[0].frames).toBe(1); // Shorter replacement.
  expect(selected(48_000,800_000,0,47_999)).toEqual([]); // Entire selection beyond EOF.
  expect(clipTails({...data.project,tracks:[{...keys,instrument:"piano"}]},data.report)).toEqual([]);
});

test("clip tails: silence is not inferred; inactive, muted, non-solo or mismatched reports do not warn",()=>{
  const data=tailFixture(), [a,b]=data.project.tracks, report=data.report;
  const from=(tracks:Track[])=>clipTails({...data.project,tracks},report).map(x=>x.id);
  expect(from([{...a,mute:true},b])).toEqual(["keys"]);
  expect(from([{...a,solo:true},b])).toEqual(["vox"]);
  expect(from([{...a,solo:true,mute:true},b])).toEqual([]);
  expect(from([{...a,startFrame:1}])).toEqual([]);
  expect(from([{...a,trimOutFrame:480_000}])).toEqual([]);
  expect(from([{...a,id:"another-file"}])).toEqual([]);
  const inspect=(patch:object)=>clipTails(data.project,{...report,tracks:report.tracks.map(r=>({...r,...patch}))});
  expect(inspect({active:false})).toEqual([]);
  expect(inspect({placedFrames:0})).toEqual([]);
  expect(inspect({convertedFrames:undefined})).toEqual([]);
  expect(inspect({placedFrames:2})).toEqual([]); // Inconsistent with both placement offsets.
  expect(clipTails(data.project,{...report,frames:479_999})).toEqual([]);
});

test("clip tails: compact details, sub-millisecond speech, no extra requests or export block",async()=>{
  const data=tailFixture();
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":{body:data},
    "POST */api/export":{body:{...data,previewUrl:null,exportPath:"Exports/Partial.wav",exportId:meterId,measurementAvailable:false}}
  }});
  await app.waitFor("2 clip WAV có phần cuối nằm ngoài bản phối.");
  expect(app.layout("id:clip-warning")?.clipped).toBe(false);
  expect(app.layout("id:clip-details")?.clipped).toBe(false);
  expect(app.shows("Có thể thêm ô nhịp hoặc đưa clip vào sớm hơn.")).toBe(true);
  await app.press("id:clip-details");
  expect(app.texts()).toContain("Vox · 500 ms");
  expect(app.texts()).toContain("Keys · <1 ms");
  expect(app.layout("id:clip-tail-keys")?.clipped).toBe(false);
  expect(app.accessibility("id:clip-tail-keys")?.label).toBe("Keys: dưới 1 mili giây cuối clip nằm ngoài bản phối.");
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.enabled("id:play")).toBe(true);
  expect(app.enabled("id:export")).toBe(true);
  await app.press("id:export");
  await app.waitFor("id:view-output");
  await app.press("id:view-output");
  expect(app.shows("2 clip WAV có phần cuối nằm ngoài bản phối.")).toBe(true);
  expect(app.layout("id:clip-advice")?.clipped).toBe(false);
  expect(app.enabled("id:copy")).toBe(true);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([{revision:7}]);
});

test("clip tails: no stale advice after a revision, missing render or full outside placement",async()=>{
  const base=tailFixture(), stem=base.project.tracks[1], row=base.report.tracks[0];
  const one={...base,project:{...base.project,tracks:[stem]},report:{...base.report,tracks:[row]}};
  let data:object=one;
  const app=await open("./main.tsx",{...desktop,network:{"GET */api/state":()=>({body:data})}});
  await app.waitFor("Keys: <1 ms cuối clip nằm ngoài bản phối.");
  expect(app.accessibility("id:clip-warning")?.label).toContain("dưới 1 mili giây");
  expect(app.shows("Có thể thêm ô nhịp để giữ trọn phần đã chọn.")).toBe(true);
  const sync=async(update:object)=>{
    data={...one,...update};
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
    expect(app.shows("id:clip-warning")).toBe(false);
  };
  await sync({report:null});
  await sync({revision:8}); // The old preview URL names r7, not r8.
  await sync({revision:8,previewUrl:null});
  data={...one,revision:8,previewUrl:null,exportPath:"Exports/One.wav",exportId:meterId};
  await app.press("id:refresh");
  await app.waitFor("id:clip-warning");
  await sync({revision:9,previewUrl:null,exportPath:"Exports/One.wav",exportId:meterId});
  await sync({revision:9,previewUrl:waveUrl(9),project:{...one.project,tracks:[{...stem,startFrame:480_000}]},
    report:{...one.report,tracks:[{...row,startFrame:480_000,placedFrames:0,paddedFrames:480_000}]}});
  expect(app.shows("id:start-warning")).toBe(true);
  expect(app.shows("Ngoài bản phối")).toBe(true);
});

const preflightKeys={id:"keys",frames:1}, preflightVox={id:"vox",frames:24_000};
const preflightFixture=()=>({...state(),project:tailFixture().project,preflightTails:[preflightKeys]});
const estimate="Ước tính trước khi dựng · ";

test("preflight: only ordered active WAV IDs and possible positive integer lengths are accepted",()=>{
  const project=tailFixture().project;
  const keys=preflightKeys, vox=preflightVox;
  expect(estimatedTails(project,[vox,keys]).map(row=>row.frames)).toEqual([24_000,1]);
  for(const raw of [null,undefined,"bad",{},[],[null],[false],[keys,keys],[keys,vox],[vox,{id:"missing",frames:2}],
      [{id:1,frames:1}],[{...vox,frames:24_001}]]) {
    expect(estimatedTails(project,raw)).toEqual([]);
  }
  for(const frames of [null,undefined,"1",true,0,-1,1.5,NaN,Infinity,2**32]) {
    expect(estimatedTails(project,[{id:"keys",frames}])).toEqual([]);
  }
  const [a,b]=project.tracks;
  for(const patch of [{mute:true},{instrument:"guitar"},{startFrame:480_000},{trimOutFrame:480_000}]) {
    expect(estimatedTails({...project,tracks:[{...b,...patch}]},[keys])).toEqual([]);
  }
  expect(estimatedTails({...project,tracks:[{...a,solo:true},b]},[keys])).toEqual([]);
  // An original stem, unlike the trim control or the song, can exceed 256 s.
  expect(estimatedTails(project,[{id:"keys",frames:48_000*300}])[0].frames).toBe(14_400_000);
});

test("preflight: compact 1-frame advice without rendering; an actual report replaces it once",async()=>{
  const before=preflightFixture(), rendered=tailFixture();
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":{body:before},
    "POST */api/preview":{body:{...rendered,preflightTails:[preflightKeys]}},
    "POST */api/export":{body:{...rendered,exportPath:"Exports/Full.wav",
      report:{...rendered.report,tracks:rendered.report.tracks.map(t=>({...t,placedFrames:0}))},
      preflightTails:[preflightVox,preflightKeys]}}
  }});
  await app.waitFor(estimate+"Keys: <1 ms cuối clip nằm ngoài bản phối.");
  expect(app.accessibility("id:clip-warning")?.label).toContain("dưới 1 mili giây");
  expect(app.layout("id:clip-warning")?.clipped).toBe(false);
  expect(app.layout("id:clip-advice")?.clipped).toBe(false);
  expect(app.enabled("id:play")).toBe(false);
  expect(app.enabled("id:preview")).toBe(true);
  expect(app.enabled("id:export")).toBe(true);
  await app.press("id:nav-output");
  expect(app.shows("id:clip-warning")).toBe(true);
  expect(app.shows("id:sample-peaks")).toBe(false);
  await app.press("id:nav-mix");
  expect(app.requests().map(q=>q.method+" "+q.url)).toEqual(["GET "+host+"/api/state"]);
  await app.press("id:preview");
  await app.waitFor("2 clip WAV có phần cuối nằm ngoài bản phối.");
  expect(app.texts().some(t=>t.startsWith(estimate))).toBe(false);
  expect(app.enabled("id:play")).toBe(true);
  await app.press("id:export");
  await app.waitFor("id:view-output");
  expect(app.shows("id:clip-warning")).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([{revision:7},{revision:7}]);
});

test("preflight: swap under the same revision and filenames changes then clears advice on the existing poll",async()=>{
  const data=preflightFixture();
  let snapshot:object=data;
  const app=await open("./main.tsx",{...desktop,clock:{},network:{
    "GET */api/state":()=>({body:snapshot})
  }});
  await app.waitFor("id:clip-warning");
  expect(app.requests().length).toBe(1);
  snapshot={...data,preflightTails:[preflightVox]};
  await app.clock!.fastForward(5500);
  await app.waitFor(estimate+"Vox: 500 ms cuối clip nằm ngoài bản phối.");
  expect(app.requests().length).toBe(2);
  snapshot={...data,preflightTails:undefined};
  await app.clock!.fastForward(5500);
  await app.waitUntil(()=>!app.shows("id:clip-warning"));
  expect(app.requests().length).toBe(3);
  expect(app.requests().every(q=>q.method==="GET" && q.url===host+"/api/state")).toBe(true);
  expect(app.texts()).toContain("Chưa có bản nghe thử cho r7");
});

test("preflight: manual sync, offline and a changed revision never retain the old warning",async()=>{
  let reads=0;
  const data=preflightFixture();
  const app=await open("./main.tsx",{...desktop,clock:{},network:{
    "GET */api/state":()=>{
      reads++;
      if(reads===2) return {delay:500,error:"offline"};
      return {body:reads===1?data:{...data,revision:8,preflightTails:[]}};
    }
  }});
  await app.waitFor("id:clip-warning");
  await app.press("id:refresh");
  expect(app.shows("Đang đồng bộ…")).toBe(true);
  expect(app.shows("id:clip-warning")).toBe(false);
  await app.waitUntil(()=>app.enabled("id:refresh"));
  expect(app.enabled("id:export")).toBe(false);
  expect(app.shows("id:clip-warning")).toBe(false);
  await app.press("id:refresh");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.enabled("id:export")).toBe(true);
  expect(app.shows("id:clip-warning")).toBe(false);
});

const emptyCut={id:"vox",sourceFrames48:12_000};
const emptyMessage="Kênh 1 · Vox: Điểm bắt đầu cắt đã tới hoặc vượt cuối WAV.";

test("empty cuts: 48 kHz EOF, one sample left, active lanes and ordered metadata only",()=>{
  const p=tailFixture().project, [a,b]=p.tracks;
  const list=(raw:unknown,tracks:Track[]=p.tracks)=>emptyTrims({...p,tracks},raw).map(t=>t.id);
  expect(list([emptyCut])).toEqual(["vox"]);
  expect(list([{...emptyCut,sourceFrames48:11_999}])).toEqual(["vox"]);
  expect(list([{...emptyCut,sourceFrames48:12_001}])).toEqual([]);
  const other={id:"keys",sourceFrames48:1}, pair=[a,{...b,trimInFrame:1}];
  expect(list([emptyCut,other],pair)).toEqual(["vox","keys"]);
  for(const raw of [undefined,null,{},false,[],[null],[emptyCut,emptyCut],[other,emptyCut],[emptyCut,{id:"bad",sourceFrames48:2}]]) {
    expect(list(raw,pair)).toEqual([]);
  }
  for(const n of [0,-1,0.5,NaN,Infinity,"12000",null,undefined,true]) {
    expect(list([{...emptyCut,sourceFrames48:n}])).toEqual([]);
  }
  for(const patch of [{instrument:"guitar"},{mute:true},{startFrame:480_000},{startFrame:480_001},{trimInFrame:0}]) {
    expect(list([emptyCut],[{...a,...patch}])).toEqual([]);
  }
  expect(list([emptyCut],[a,{...b,solo:true}])).toEqual([]);
  expect(list([emptyCut],[{...a,solo:true,startFrame:479_999},b])).toEqual(["vox"]);
});

test("empty cuts: compact warning alongside a separate tail, no implicit writes and no export block",async()=>{
  const data={...preflightFixture(),preflightEmptyTrims:[emptyCut]};
  const rendered=tailFixture();
  const report={...rendered.report,tracks:rendered.report.tracks.map(t=>t.id==="vox"?
    {...t,sourceFrames:11_025,convertedFrames:12_000,placedFrames:0,paddedFrames:480_000}:t)};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":{body:data},
    "POST */api/export":{body:{...data,report,exportPath:"Exports/Cut.wav",exportId:meterId}}
  }});
  await app.waitFor(emptyMessage);
  expect(app.shows(estimate+"Keys: <1 ms cuối clip nằm ngoài bản phối.")).toBe(true);
  for(const id of ["empty-trim-warning","empty-trim-advice","clip-warning","export","wav-trim"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
  expect(app.accessibility("id:empty-trim-warning")?.label).toBe(emptyMessage);
  await app.press("id:wav-trim");
  expect(app.shows("Mở Cắt clip để sửa hoặc chọn Bỏ cắt.")).toBe(true);
  expect(app.enabled("id:trim-reset")).toBe(true);
  await app.press("id:nav-mix");
  expect(app.texts().filter(x=>x===emptyMessage).length).toBe(1);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.enabled("id:export")).toBe(true);
  await app.press("id:export");
  await app.waitFor("id:view-output");
  await app.press("id:view-output");
  expect(app.texts().filter(x=>x===emptyMessage).length).toBe(1);
  expect(app.shows("Keys: <1 ms cuối clip nằm ngoài bản phối.")).toBe(true);
  expect(app.layout("id:export")?.clipped).toBe(false);
  expect(app.enabled("id:copy")).toBe(true);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([{revision:7}]);
  expect(app.audio().length).toBe(0);
});

test("empty cuts: same revision source swap appears and clears on the existing poll, no inference on error or unknown",async()=>{
  const base={...preflightFixture(),preflightTails:[]};
  const found={...base,preflightEmptyTrims:[emptyCut]};
  let snapshot:object={...base,preflightEmptyTrims:[]}, offline=false;
  const app=await open("./main.tsx",{...desktop,clock:{},network:{
    "GET */api/state":()=>offline?{delay:500,error:"offline"}:{body:snapshot}
  }});
  const warning=()=>app.shows("id:empty-trim-warning");
  await app.waitFor("Chưa có bản nghe thử cho r7");
  expect(warning()).toBe(false);
  snapshot=found;
  await app.clock!.fastForward(5500);
  await app.waitFor(emptyMessage);
  snapshot=base; // No field is not a measured EOF, even on the same revision.
  await app.clock!.fastForward(5500);
  await app.waitUntil(()=>!warning());
  snapshot=found;
  await app.clock!.fastForward(5500);
  await app.waitFor(emptyMessage);
  snapshot={...base,preflightEmptyTrims:[]};
  await app.clock!.fastForward(5500);
  await app.waitUntil(()=>!warning());
  expect(app.requests().length).toBe(5);
  snapshot=found;
  await app.press("id:refresh");
  await app.waitFor(emptyMessage);
  offline=true;
  await app.press("id:refresh");
  expect(warning()).toBe(false);
  await app.waitUntil(()=>app.enabled("id:refresh"));
  expect(warning()).toBe(false);
  offline=false;
  snapshot={...found,job:{state:"error",kind:"preview",message:"Lỗi thử nghiệm"}};
  await app.press("id:refresh");
  await app.waitFor("Lỗi thử nghiệm");
  expect(warning()).toBe(false);
  snapshot=tailFixture(); // Legacy report alone: a null peak says nothing about a saved trim.
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:play"));
  expect(warning()).toBe(false);
  expect(app.requests().every(q=>q.method==="GET" && q.url===host+"/api/state")).toBe(true);
});

test("empty cuts: guide by ID, not the inspector name; keep focus, scroll and unsaved text",async()=>{
  const [vox,keys]=tailFixture().project.tracks;
  const a={...vox,name:"Keys"}, b={...keys,trimInFrame:2400};
  const data={...state(),project:{...project(),tracks:[b,a]}};
  const next=(rows:object[])=>({...data,preflightEmptyTrims:rows});
  let snapshot=next([emptyCut]);
  const app=await open("./main.tsx",{...desktop,platform:"linux",width:1024,height:660,clock:{},network:{
    "GET */api/state":()=>({body:snapshot})
  }});
  const advice="Chọn kênh 2 trên Dòng thời gian rồi mở Cắt clip.";
  const repair="Mở Cắt clip để sửa hoặc chọn Bỏ cắt.";
  const warning="id:empty-trim-warning";
  await app.waitFor(advice);
  expect(app.accessibility(warning)?.label).toBe("Kênh 2 · Keys: Điểm bắt đầu cắt đã tới hoặc vượt cuối WAV.");
  const y=app.layout("id:row-keys")!.y;
  await app.press("id:wav-trim");
  expect(app.enabled("id:trim-reset")).toBe(true); // The other track also has a saved cut.
  expect(app.shows(repair)).toBe(false);
  await app.clear("id:trim-in");
  await app.type("id:trim-in","0,032");
  const poll=async(rows:object[])=>{
    snapshot=next(rows);
    await app.clock!.fastForward(5500);
  };
  await poll([{id:"keys",sourceFrames48:2400},emptyCut]);
  await app.waitFor("Chọn từng kênh nêu trên ở Dòng thời gian rồi mở Cắt clip.");
  expect(app.accessibility(warning)?.label).toContain("Kênh 1, 2:");
  expect(app.shows(repair)).toBe(false);
  await poll([emptyCut]);
  await app.waitFor(advice);
  expect(app.accessibility("id:select-keys")?.selected).toBe(true);
  expect(app.layout("id:row-keys")?.y).toBe(y);
  expect(app.value("id:trim-in")).toBe("0,032");
  await app.keyboard.press("backspace");
  expect(app.value("id:trim-in")).toBe("0,03");
  await app.press("id:select-vox");
  await app.waitFor(repair);
  expect(app.shows(advice)).toBe(false);
  await poll([]);
  await app.waitUntil(()=>!app.shows(warning));
  expect(app.shows(repair)).toBe(false);
  await app.keyboard.press("up");
  expect(app.accessibility("id:select-keys")?.selected).toBe(true);
  await app.press("id:wav-trim");
  expect(app.value("id:trim-in")).toBe("0,03");
  expect(app.requests().map(r=>r.method)).toEqual(["GET","GET","GET","GET"]);
  expect(app.audio().length).toBe(0);
});

test("empty cuts: long labels and sixteen warnings use two lines total at compact size",async()=>{
  const stem=tailFixture().project.tracks[0], name="W".repeat(96);
  const tracks=Array.from({length:16},(_,i)=>({...stem,name,id:"w"+i}));
  const rows=tracks.map(t=>({id:t.id,sourceFrames48:12_000}));
  const data={...state(),project:{...project(),tracks},preflightEmptyTrims:rows.slice(-1)};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,clock:{},network:{
    "GET */api/state":()=>({body:data})
  }});
  const title="id:empty-trim-warning", hint="id:empty-trim-advice";
  await app.waitFor("Chọn kênh 16 trên Dòng thời gian rồi mở Cắt clip.");
  expect(app.accessibility(title)?.label).toContain("Kênh 16 · "+name+":");
  expect(app.texts().some(t=>t.startsWith("Kênh 16 · "+"W".repeat(23)+"…:"))).toBe(true);
  const compact=()=>{
    expect(app.layout(title)?.height).toBe(17);
    expect(app.layout(hint)?.height).toBe(16);
    expect(app.layout("id:export")?.clipped).toBe(false);
    expect(app.enabled("id:export")).toBe(true);
  };
  compact();
  data.preflightEmptyTrims=rows;
  await app.clock!.fastForward(5500);
  await app.waitFor("Chọn từng kênh nêu trên ở Dòng thời gian rồi mở Cắt clip.");
  expect(app.accessibility(title)?.label).toContain("Kênh "+tracks.map((_,i)=>i+1).join(", ")+":");
  compact();
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.audio().length).toBe(0);
});

test("batch: long stem suffixes fit beside toggles; Unicode names and selection stay exact after rejection",async()=>{
  const prefix="Bản thu sân khấu trực tiếp · ".repeat(4);
  // Put the tentative split on an accent, a joined emoji, and a flag.
  const ending="x".repeat(12);
  const tails=["a\u0301"+ending+"L.wav","👩\u200d🎤"+ending+"R.wav","🇻🇳"+ending+"C.wav"];
  const names=tails.map(t=>prefix+t);
  const data=state();
  data.inputs=["Beat.wav",...names];
  const error=names[1]+": invalid or truncated RIFF/WAVE";
  const app=await open("./main.tsx",{...desktop,platform:"linux",width:1024,height:660,network:{
    "GET */api/state":{body:data},
    "POST */api/import-batch":{status:400,body:{error}}
  }});
  await app.press("id:nav-sources");
  await app.waitUntil(()=>app.enabled("id:batch-start"));
  await app.press("id:batch-start");
  const toggle=(name:string)=>"id:batch-toggle-"+name;
  const check=()=>{
    const short=app.layout("text:Beat.wav")!;
    names.forEach((name,i)=>{
      const label="label:"+name;
      const node=app.accessibility(label)!;
      expect(node.name).toBe(name);
      expect(node.children).toEqual([]);
      const tail=app.layout("text:"+tails[i])!, button=app.layout(toggle(name))!;
      expect(tail.clipped).toBe(false);
      expect(tail.height).toBe(short.height);
      expect(tail.x+tail.width).toBeLessThan(button.x);
      expect(app.layout(label)!.height).toBe(short.height);
      expect(app.accessibility(toggle(name))?.name).toBe("Bỏ chọn "+name);
    });
  };
  const ordered=[names[2],names[1],names[0]];
  for(const n of ordered) await app.press(toggle(n));
  check();
  await app.press("id:batch-submit");
  await app.waitFor(error);
  await app.waitUntil(()=>app.enabled("id:batch-submit"));
  check();
  await app.setViewport(1440,960);
  check();
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([{revision:7,names:ordered}]);
});

test("held inspector pan is discarded on channel switch, including a switch back",async()=>{
  const data=state();
  data.project.tracks[1].name=data.project.tracks[0].name;
  data.project.tracks[1].pan=-.2;
  const app=await fixture(data);
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  for(const roundTrip of [false,true]) {
    await app.press("id:select-guitar");
    await app.dragAndHold("label:Trái / phải",{x:51});
    await app.press("id:select-piano");
    expect(app.texts()).toContain("Kênh 2 · GUITAR");
    expect(app.texts()).toContain("L 20");
    if(roundTrip) await app.press("id:select-guitar");
    await app.drop();
    expect(edits()).toEqual([]);
  }
  await app.press("id:select-piano");
  await app.drag("label:Trái / phải",{x:35});
  expect(edits()).toEqual([{revision:7,trackId:"piano",changes:{pan:data.project.tracks[1].pan}}]);
  expect(data.project.tracks[0].pan).toBe(.12);
});

test("gain and inspector faders discard held motion across refresh or workspace change",async()=>{
  const app=await fixture();
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.dragAndHold("label:Âm lượng kênh 1 · GUITAR",{x:-51});
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:refresh"));
  await app.drop();
  expect(edits()).toEqual([]);
  await app.dragAndHold("label:Trái / phải",{x:51});
  await app.press("id:nav-arrange");
  await app.press("id:nav-mix");
  await app.drop();
  expect(edits()).toEqual([]);
  await app.drag("label:Âm lượng kênh 1 · GUITAR",{x:-51});
  expect(edits().map(q=>q.trackId)).toEqual(["guitar"]);
});

test("Master compression confirms one toggle per action across pages and preserves native semantics",async()=>{
  for(const platform of ["web","macos"] as const) {
    let data=state();
    const app=await open("./main.tsx",{...desktop,platform,width:1024,height:660,network:{
      "GET */api/state":()=>({body:data}),
      "POST */api/mix":(q:StubRequest)=>{
        const c=JSON.parse(q.body!);
        if(c.revision!==data.revision || c.trackId!=="master") return {status:409};
        data={...data,revision:data.revision+1,project:{...data.project,...c.changes}};
        return {body:data,delay:120};
      }
    }});
    const id="id:master-comp";
    const check=(enabled:boolean)=>{
      const n=app.accessibility(id)!;
      expect(n.role).toBe("button");
      expect(n.name).toBe((enabled?"Tắt":"Bật")+" nén nhẹ khi dựng bản phối");
      if(platform==="web") {
        expect(n.pressed).toBe(String(enabled));
        expect(n.selected).toBe(false);
      } else {
        expect(n.pressed==null).toBe(true);
        expect(n.selected).toBe(enabled);
      }
    };
    for(const page of ["arrange","mix","output"] as const) {
      await app.press("id:nav-"+page);
      await app.waitUntil(()=>app.enabled(id));
      check(false);
      await app.press(id);
      await app.waitUntil(()=>app.enabled("id:refresh"));
      check(true);
      await app.press(id);
      await app.waitUntil(()=>app.enabled("id:refresh"));
      check(false);
    }
    expect(app.requests().filter(r=>r.method==="POST").map(r=>JSON.parse(r.body!))).toEqual(
      Array.from({length:6},(_,i)=>({revision:7+i,trackId:"master",changes:{masterComp:i%2===0}})));
    expect(app.audio()).toEqual([]);
  }
});

test("clip tails distinguish same-name channels, independent of selection and report order",async()=>{
  const data=tailFixture();
  const named={...data,project:{...data.project,tracks:data.project.tracks.map(t=>({...t,name:"Jazz"}))}};
  const [first,second]=named.project.tracks;
  const pair=[{id:first.id,frames:24_000},{id:second.id,frames:1}];
  const before={...named,previewUrl:null,report:null,preflightTails:pair.slice(1)};
  let current:object=before;
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>({body:current}),
  }});
  await app.waitFor("Ước tính trước khi dựng · Kênh 2 · Jazz: <1 ms cuối clip nằm ngoài bản phối.");
  expect(app.accessibility("id:clip-warning")?.label)
    .toBe("Ước tính trước khi dựng · Kênh 2 · Jazz: dưới 1 mili giây cuối clip nằm ngoài bản phối.");
  expect(app.layout("id:clip-warning")?.clipped).toBe(false);
  current=named; // Report rows are deliberately in the opposite order.
  await app.press("id:refresh");
  await app.waitFor("2 clip WAV có phần cuối nằm ngoài bản phối.");
  await app.press("id:clip-details");
  expect(app.texts()).toContain("Kênh 1 · Jazz · 500 ms");
  expect(app.texts()).toContain("Kênh 2 · Jazz · <1 ms");
  expect(app.accessibility("id:clip-tail-"+second.id)?.label)
    .toBe("Kênh 2 · Jazz: dưới 1 mili giây cuối clip nằm ngoài bản phối.");
  expect(app.layout("id:clip-tail-"+second.id)?.clipped).toBe(false);
  expect(app.enabled("id:export")).toBe(true);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
});

test("Master labels the whole-render sample peak and hides it while its render cannot be verified",async()=>{
  const report={duration:10,sampleRate:48_000,channels:2,bits:24,prePeakDb:-9.8,peakDb:-9.8,peaks:[.3],
    overSamples:0,clippedSamples:0,reductionDb:0,tracks:[{id:"guitar",peakDb:-9.8}]};
  let online=true;
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>online?{body:{...state(),report,exportPath:"Exports/mix.wav"}}:{status:503,body:{error:"fixture offline"}},
  }});
  await app.waitFor("Đỉnh mẫu -9.8 dBFS");
  expect(app.texts()).toContain("Cả bản dựng · L/R");
  expect(app.texts()).toContain("Stereo");
  expect(app.accessibility("id:peak")?.label).toBe("Đỉnh mẫu PCM của toàn bản dựng hiện hành, cao nhất giữa hai kênh. Đơn vị dBFS. Không đo trực tiếp và không phải true peak.");
  for(const id of ["master-sample-peak","master-peak-mode","peak"])
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  online=false;
  await app.press("id:refresh");
  await app.waitFor("Đỉnh mẫu — dBFS");
  expect(app.texts()).not.toContain("Đỉnh mẫu -9.8 dBFS");
  online=true;
  await app.press("id:refresh");
  await app.waitFor("Đỉnh mẫu -9.8 dBFS");
  expect(app.requests().map(q=>q.method)).toEqual(["GET","GET","GET"]);
});

test("offline render readout: hide unverified waveform, seek invitation and readings; verified same revision restores them",async()=>{
  for(const [width,height] of [[1024,660],[1440,900]]) {
    const current={...measured,report:{...measured.report,
      tracks:measured.project.tracks.map(t=>({id:t.id,peakDb:-22.5}))}};
    let response:MeterReply={body:current};
    const app=await open("./main.tsx",{...desktop,platform:"web",width,height,network:{
      "GET */api/state":()=>response
    }});
    await app.waitFor("id:ruler");
    const online=async()=>{
      expect(app.enabled("id:play")).toBe(true);
      expect(app.enabled("id:stop")).toBe(true);
      expect(app.accessibility("id:ruler")?.label?.endsWith(". Nhấn để tua.")).toBe(true);
      expect(app.texts()).toContain("Nén tối đa 3.1 dB");
      await app.press("id:nav-mix");
      expect(app.texts()).toContain("Nghe thử · r7   /   Nhấn để tua");
      expect(app.texts()).toContain("Đỉnh mẫu -18.0 dBFS");
      expect(app.texts()).toContain("Giảm đều 0.0 dB");
      expect(app.accessibility("id:strip-peak-guitar")?.label?.endsWith("-22.5 dBFS")).toBe(true);
      await app.press("id:nav-output");
      expect(app.shows("id:export-path")).toBe(true);
      expect(app.shows("id:measure-lufs")).toBe(true);
      expect(app.shows("id:measure-truepeak")).toBe(true);
      for(const id of ["sample-peaks","sample-compression","sample-reduction"])
        expect(app.shows("id:"+id)).toBe(true);
    };
    await online();
    response={error:"offline"};
    await app.press("id:refresh");
    await app.waitFor("Chưa xác minh được bản xuất. Nhấn Đồng bộ để kiểm tra.");
    expect(app.enabled("id:export")).toBe(false);
    for(const id of ["export-path","measure","measure-lufs","measure-truepeak","sample-peaks","sample-compression","sample-reduction"])
      expect(app.shows("id:"+id)).toBe(false);
    await app.press("id:nav-arrange");
    expect(app.enabled("id:play")).toBe(false);
    expect(app.enabled("id:stop")).toBe(false);
    expect(app.enabled("id:preview")).toBe(false);
    expect(app.shows("id:master-comp-reduction")).toBe(false);
    expect(app.texts()).toContain("Chờ đồng bộ");
    expect(app.accessibility("id:ruler")?.label?.endsWith(". Cần đồng bộ để tua.")).toBe(true);
    await app.press("id:nav-mix");
    expect(app.texts()).toContain("Đồng bộ để kiểm tra bản nghe thử.");
    expect(app.texts()).toContain("Đỉnh mẫu — dBFS");
    expect(app.texts()).toContain("Giảm đều — dB");
    expect(app.texts()).not.toContain("Nghe thử · r7   /   Nhấn để tua");
    expect(app.accessibility("id:strip-peak-guitar")?.label?.endsWith("— dBFS")).toBe(true);
    expect(app.shows("id:master-comp-reduction")).toBe(false);
    expect(app.texts()).not.toContain("Chưa xác minh được bản nghe thử. Nhấn Đồng bộ, rồi nhấn Phát nếu nút này đã bật.");
    response={body:current};
    await app.press("id:refresh");
    await app.waitFor("Nghe thử · r7   /   Nhấn để tua");
    await app.press("id:nav-arrange");
    await online();
    response={status:503,body:{error:"fixture outage"}};
    await app.press("id:refresh");
    await app.waitFor("Chưa xác minh được bản xuất. Nhấn Đồng bộ để kiểm tra.");
    response={body:{...current,previewUrl:null,rangePreviewId:null,exportId:null,
      exportPath:null,measurement:null,report:null,job:{state:"idle",kind:null,message:""}}};
    await app.press("id:refresh");
    await app.waitFor("Chưa có bản xuất khả dụng cho phiên bản này.");
    expect(app.enabled("id:export")).toBe(true);
    expect(app.shows("id:sample-peaks")).toBe(false);
    await app.press("id:nav-mix");
    expect(app.texts()).toContain("Chưa có bản nghe thử cho r7");
    expect(app.enabled("id:play")).toBe(false);
    expect(app.accessibility("id:strip-peak-guitar")?.label?.endsWith("— dBFS")).toBe(true);
    expect(app.audio()).toEqual([]);
    expect(app.requests().map(q=>q.method)).toEqual(["GET","GET","GET","GET","GET"]);
  }
});

test("Master Copy verifies the original current artifact before copying, never redirects or replays",async()=>{
  const valid={...measured,exportPath:"/fixture/Exports/Stillmix-export-r7-aaaaaaaaaaaa.wav"};
  const replacement={...valid,revision:8,exportId:secondId,measurement:null,
    exportPath:"/fixture/Exports/Stillmix-export-r8-bbbbbbbbbbbb.wav"};
  for(const [label,reply,expected] of [
    ["same", {body:valid},valid.exportPath],
    ["moved", {body:missingMaster},"sentinel"],
    ["another revision", {body:replacement},"sentinel"],
    ["unknown identity", {body:{...valid,exportId:"not-a-receipt"}},"sentinel"],
    ["offline", {status:503,body:{error:"Connection unavailable"}},"sentinel"]
  ] as const) {
    let reads=0;
    const app=await open("./main.tsx",{...desktop,clipboard:"sentinel",network:{
      "GET */api/state":()=>++reads===1?{body:valid}:reply
    }});
    await app.press("id:nav-output");
    await app.waitFor("id:copy");
    await app.press("id:copy");
    await app.waitUntil(()=>reads===2 && !app.shows("Đang kiểm tra…"));
    expect(app.clipboard()).toBe(expected);
    expect(app.requests().filter(q=>q.method==="POST")).toEqual([]);
    expect(app.shows("Đã sao chép đường dẫn.") || app.shows("Đã gửi yêu cầu sao chép.")).toBe(label==="same");
    if(label==="moved" || label==="offline") expect(app.shows("id:copy")).toBe(false);
    if(label==="another revision") expect(app.shows(replacement.exportPath)).toBe(true);
  }
});

test("Master Copy feedback belongs to the exact output receipt and visit, never to a new master",async()=>{
  const a="/fixture/Exports/Stillmix-export-r7-aaaaaaaaaaaa.wav";
  const b="/fixture/Exports/Stillmix-export-r7-bbbbbbbbbbbb.wav";
  let data={...measured,exportPath:a};
  const app=await open("./main.tsx",{...desktop,clipboard:"sentinel",clock:{},network:{
    "GET */api/state":()=>({body:data})
  }});
  await app.press("id:nav-output");
  await app.waitFor("id:copy");
  const copied=()=>app.shows("Đã sao chép đường dẫn.") || app.shows("Đã gửi yêu cầu sao chép.");
  await app.press("id:copy");
  await app.waitUntil(copied);
  expect(app.clipboard()).toBe(a);
  await app.press("id:nav-mix");
  await app.press("id:nav-output");
  expect(copied()).toBe(false);
  await app.press("id:copy");
  await app.waitUntil(copied);
  data={...data,exportPath:b,exportId:secondId};
  await app.clock!.fastForward(5500);
  await app.waitFor(b);
  expect(copied()).toBe(false);
  expect(app.clipboard()).toBe(a);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("only the confirmed missing-source job warning retires when a same-revision poll replaces the job",async()=>{
  const start=state();
  const missing="Không tìm thấy WAV của kênh 2. Khôi phục tệp trong Inputs/ hoặc gỡ kênh ở Nguồn WAV.";
  const unrelated="invalid or truncated RIFF/WAVE";
  const waiting="Sau khi chỉnh kênh, nhấn Dựng thử rồi Phát để nghe.";
  const absent={...start,job:{kind:"preview",state:"error",code:"missing-wav-source",message:missing}};
  const malformed={...start,job:{kind:"preview",state:"error",message:unrelated}};
  let data:object=start;
  const app=await open("./main.tsx",{...desktop,clock:{},network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/preview":()=>({body:(data=absent)})
  }});
  await app.waitFor("id:preview");
  await app.press("id:preview");
  await app.waitFor(missing);
  await app.clock!.fastForward(5500);
  expect(app.shows(missing)).toBe(true);
  data=start;
  await app.clock!.fastForward(5500);
  await app.waitFor(waiting);
  expect(app.shows(missing)).toBe(false);
  expect(app.enabled("id:play")).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);

  await app.press("id:preview");
  await app.waitFor(missing);
  // A new failure can have the same kind and state without the missing-source code.
  data=malformed;
  await app.clock!.fastForward(5500);
  await app.waitFor(unrelated);
  expect(app.shows(missing)).toBe(false);
  data=start;
  await app.clock!.fastForward(5500);
  expect(app.shows(unrelated)).toBe(true);
  expect(app.enabled("id:play")).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(2);
});

test("WAV exact fade pair: compact integer input, one atomic edit, no clamping, one undo and redo",async()=>{
  const data=withStem(480);const first=data.project.tracks[1] as Track;
  Object.assign(first,{fadeInFrames:1,fadeOutFrames:47999,trimInFrame:17,trimOutFrame:90,name:"Jazz"});
  const tracks=data.project.tracks as Track[];
  tracks.push({...first,id:"other",name:"Jazz",file:"Inputs/Other.wav",fadeInFrames:11,fadeOutFrames:17});
  const app=await fixture(data), inId="id:fade-sample-in", outId="id:fade-sample-out", save="id:fade-sample-save";
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const type=async(id:string,v:string)=>{await app.clear(id);if(v) await app.type(id,v);};
  await app.setViewport(1024,660);await app.press("id:select-stem");await app.press("id:wav-fades");
  for(const id of ["fade-in","fade-out","fade-reset","fade-samples"]) expect(app.layout("id:"+id)?.clipped).toBe(false);
  await app.press("id:fade-samples");
  expect(app.value(inId)).toBe("1");expect(app.value(outId)).toBe("47999");
  expect(app.accessibility(inId)?.name).toContain("Kênh 2 · Jazz");
  expect(app.accessibility(outId)?.name).toContain("Kênh 2 · Jazz");
  for(const id of [inId,outId,save,"id:fade-sample-cancel"]) expect(app.layout(id)?.clipped).toBe(false);
  for(const invalid of ["","-1","1.2","1e2","48001","999999","NaN","12,345"]) {
    await type(inId,invalid);expect(app.enabled(save)).toBe(false);
    await app.submit(inId);expect(posts()).toEqual([]);
  }
  await type(inId,"37");await type(outId,"53");expect(app.enabled(save)).toBe(true);
  await app.submit(outId);await app.waitUntil(()=>!app.shows(inId));
  expect(posts()).toEqual([{revision:7,trackId:"stem",changes:{fadeInFrames:37,fadeOutFrames:53}}]);
  expect(first.trimInFrame).toBe(17);expect(first.trimOutFrame).toBe(90);
  expect(first.startFrame).toBe(480);expect(tracks.at(-1)?.fadeInFrames).toBe(11);
  await app.press("id:undo");expect(first.fadeInFrames).toBe(1);expect(first.fadeOutFrames).toBe(47999);
  await app.press("id:redo");expect(first.fadeInFrames).toBe(37);expect(first.fadeOutFrames).toBe(53);
  await app.press("id:fade-samples");await type(inId,"48000");await type(outId,"0");await app.press(save);
  await app.waitUntil(()=>!app.shows(inId));
  expect(first.fadeInFrames).toBe(48000);expect(first.fadeOutFrames).toBe(0);
  expect(posts()).toEqual([
    {revision:7,trackId:"stem",changes:{fadeInFrames:37,fadeOutFrames:53}},
    {revision:8,trackId:"stem",changes:{fadeInFrames:1,fadeOutFrames:47999}},
    {revision:9,trackId:"stem",changes:{fadeInFrames:37,fadeOutFrames:53}},
    {revision:10,trackId:"stem",changes:{fadeInFrames:48000,fadeOutFrames:0}},
  ]);
});

test("WAV exact fade draft: no-op, cancel, selection/section/page/revision discard or block without write",async()=>{
  const data=withStem();const first=data.project.tracks[1] as Track;
  Object.assign(first,{name:"Jazz",fadeInFrames:37,fadeOutFrames:53});
  const list=data.project.tracks as Track[];list.push({...first,id:"other",file:"Inputs/Other.wav",fadeInFrames:1,fadeOutFrames:2});
  const app=await fixture(data), input="id:fade-sample-in", output="id:fade-sample-out", save="id:fade-sample-save";
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.press("id:select-stem");await app.press("id:wav-fades");
  const draft=async()=>{await app.press("id:fade-samples");await app.clear(input);await app.type(input,"11");};
  await app.press("id:fade-samples");await app.submit(input);await app.waitUntil(()=>!app.shows(input));
  await draft();await app.press("id:fade-sample-cancel");expect(app.shows(input)).toBe(false);
  await draft();await app.press("id:select-other");expect(app.shows(input)).toBe(false);
  await app.press("id:fade-samples");expect(app.value(input)).toBe("1");expect(app.value(output)).toBe("2");
  await app.press("id:fade-sample-cancel");await app.press("id:select-stem");
  await draft();await app.press("id:wav-trim");expect(app.shows(input)).toBe(false);
  await app.press("id:wav-fades");await draft();await app.press("id:nav-arrange");expect(app.shows(input)).toBe(false);
  await app.press("id:nav-mix");await app.press("id:wav-fades");await draft();
  data.revision++;
  await app.press("id:refresh");await app.waitUntil(()=>!app.enabled(save));
  expect(app.texts()).toContain("Dự án đã thay đổi. Hủy rồi nhập lại.");
  await app.keyboard.press("enter");expect(posts()).toEqual([]);
  expect(app.value(input)).toBe("11");await app.press("id:fade-sample-cancel");
  await draft();await app.press(save);await app.waitUntil(()=>!app.shows(input));
  expect(posts()).toEqual([{revision:8,trackId:"stem",changes:{fadeInFrames:11,fadeOutFrames:53}}]);
});

test("selected exact gain: tenths with comma or dot, strict limits, one edit and undo by ID",async()=>{
  const data=withStem(8191), first=data.project.tracks[1] as Track, tracks=data.project.tracks as Track[];
  Object.assign(first,{name:"Jazz",gainDb:0});
  const other={...first,id:"other",name:"Jazz",file:"Inputs/Other.wav",gainDb:-4.025};
  tracks.splice(2,0,other);
  const app=await fixture(data), button="id:gain-exact",input="id:gain-entry",save="id:gain-exact-save";
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const type=async(v:string)=>{await app.clear(input);if(v) await app.type(input,v);};
  await app.setViewport(1024,660);await app.press("id:select-other");
  expect(app.accessibility(button)?.name).toBe("Nhập âm lượng chính xác của Kênh 3 · Jazz");
  for(const id of [button,"id:channel-name","id:rename-channel"])expect(app.layout(id)?.clipped).toBe(false);
  await app.press(button);
  expect(app.accessibility(input)?.name).toBe("Âm lượng chính xác của Kênh 3 · Jazz (dB)");
  expect(app.value(input)).toBe("-4,025"); // Never round when opening an agent's finer value.
  expect(app.enabled("id:rename-channel")).toBe(false);
  for(const id of [input,save,"id:gain-exact-cancel","id:master"])expect(app.layout(id)?.clipped).toBe(false);
  for(const invalid of ["-4,025","","NaN","Infinity","1e1","−60.1","12,1","3.","3,","2,,0","1.23","1 0","--1"]) {
    await type(invalid);expect(app.enabled(save)).toBe(false);await app.submit(input);expect(edits()).toEqual([]);
  }
  await type("-3,7");expect(app.enabled(save)).toBe(true);
  await app.submit(input);await app.waitUntil(()=>!app.shows(input));
  expect(edits()).toEqual([{revision:7,trackId:"other",changes:{gainDb:-3.7}}]);
  expect(other.gainDb).toBe(-3.7);expect(first.gainDb).toBe(0);
  expect(app.texts()).toContain("-3.7 dB");
  await app.press("id:undo");expect(other.gainDb).toBe(-4.025);
  await app.press("id:redo");expect(other.gainDb).toBe(-3.7);
  await app.press(button);await type("−60.0");await app.press(save);await app.waitUntil(()=>!app.shows(input));
  await app.press(button);await type("+12,0");await app.press(save);await app.waitUntil(()=>!app.shows(input));
  expect(edits()).toEqual([
    {revision:7,trackId:"other",changes:{gainDb:-3.7}},
    {revision:8,trackId:"other",changes:{gainDb:-4.025}},
    {revision:9,trackId:"other",changes:{gainDb:-3.7}},
    {revision:10,trackId:"other",changes:{gainDb:-60}},
    {revision:11,trackId:"other",changes:{gainDb:12}}
  ]);
  expect(first.gainDb).toBe(0);
  await app.setViewport(1440,900);await app.press("id:nav-arrange");await app.press(button);
  expect(app.value(input)).toBe("12");
  await app.press("id:gain-exact-cancel");await app.press("id:select-guitar");
  await app.press(button);expect(app.accessibility(input)?.name).toContain("Kênh 1");
  await type("-0,0");await app.submit(input);await app.waitUntil(()=>!app.shows(input));
  expect(edits().at(-1)).toEqual({revision:12,trackId:"guitar",changes:{gainDb:0}});
});

test("selected exact gain draft: no-op, cancel, stale revision, switch channel or page never write",async()=>{
  const data=withStem(), first=data.project.tracks[1] as Track, tracks=data.project.tracks as Track[];
  Object.assign(first,{name:"Jazz",gainDb:-4});
  tracks.push({...first,id:"other",name:"Jazz",file:"Inputs/Other.wav",gainDb:-2});
  const app=await fixture(data), button="id:gain-exact",input="id:gain-entry",save="id:gain-exact-save";
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const draft=async()=>{await app.press(button);await app.clear(input);await app.type(input,"-8,2");};
  await app.press("id:select-stem");await app.press(button);
  expect(app.value(input)).toBe("-4");expect(app.enabled(save)).toBe(false);
  await app.submit(input);expect(posts()).toEqual([]);await app.press("id:gain-exact-cancel");
  await draft();await app.keyboard.press("tab");expect(posts()).toEqual([]);
  await app.press("id:gain-exact-cancel");
  await draft();await app.press("id:select-other");expect(app.shows(input)).toBe(false);
  await app.press(button);expect(app.value(input)).toBe("-2");await app.press("id:gain-exact-cancel");
  await app.press("id:select-stem");await draft();await app.press("id:nav-arrange");expect(app.shows(input)).toBe(false);
  await app.press("id:nav-mix");await draft();
  data.revision++;
  await app.press("id:refresh");await app.waitUntil(()=>!app.enabled(save));
  expect(app.texts()).toContain("Dự án đã thay đổi. Hủy rồi nhập lại.");
  expect(app.value(input)).toBe("-8,2");await app.keyboard.press("enter");expect(posts()).toEqual([]);
  await app.press("id:gain-exact-cancel");await draft();await app.press(save);await app.waitUntil(()=>!app.shows(input));
  expect(posts()).toEqual([{revision:8,trackId:"stem",changes:{gainDb:-8.2}}]);
});

test("copy channel mix: frozen five values, atomic selected ID, Undo/Redo and no routing or clip changes",async()=>{
  const data=state();
  const a={...data.project.tracks[0],name:"Jazz",instrument:"wav",file:"Inputs/A.wav",
    gainDb:-3.725,pan:.253,lowDb:.125,highDb:-1.75,send:.42,solo:false,mute:true,startFrame:17,fadeInFrames:0};
  const b={...data.project.tracks[1],name:"Jazz",instrument:"wav",file:"Inputs/B.wav",
    gainDb:-7.2,pan:-.4,lowDb:2,highDb:-3,send:.2,solo:true,mute:false,startFrame:9000,trimInFrame:17,trimOutFrame:199,fadeInFrames:7,fadeOutFrames:13};
  const c={...data.project.tracks[2],name:"Jazz",instrument:"wav",file:"Inputs/C.wav",
    gainDb:0,pan:0,lowDb:0,highDb:0,send:0};
  data.project.tracks=[a,b,c];
  const before={...b}, sourceCopy={gainDb:a.gainDb,pan:a.pan,lowDb:a.lowDb,highDb:a.highDb,send:a.send};
  const app=await fixture(data), copy="id:copy-mix",paste="id:paste-mix",note="id:mix-copy-note";
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  for(const [w,h] of [[1024,660],[1440,900]] as const){
    await app.setViewport(w,h);
    for(const id of [copy,paste,"id:strip-sample-peak"])expect(app.layout(id)?.clipped).toBe(false);
  }
  await app.setViewport(1024,660);
  expect(app.accessibility(copy)?.name).toContain("Kênh 1 · Jazz");
  expect(app.enabled(paste)).toBe(false);expect(app.shows(note)).toBe(false);
  await app.press(copy);expect(app.texts().some(x=>x.includes("Đã chép Kênh 1 · Jazz (r7)"))).toBe(true);
  expect(app.enabled(paste)).toBe(false);expect(posts()).toEqual([]);
  // Snapshot keeps exact off-grid source values, even after an explicit later edit.
  await app.press("id:gain-exact");await app.clear("id:gain-entry");await app.type("id:gain-entry","-2,9");
  await app.press("id:gain-exact-save");await app.waitUntil(()=>!app.shows("id:gain-entry"));
  expect(a.gainDb).toBe(-2.9);expect(app.texts().some(x=>x.includes("(r7)"))).toBe(true);
  await app.press("id:select-piano");
  expect(app.accessibility(paste)?.name).toBe("Dán thiết lập mix vào Kênh 2 · Jazz");
  expect(app.texts().some(x=>x.includes("Dán vào Kênh 2 · Jazz"))).toBe(true);
  expect(app.enabled(paste)).toBe(true);
  await app.press(paste);await app.waitUntil(()=>!app.enabled(paste));
  expect(b).toEqual({...before,...sourceCopy});expect(a.gainDb).toBe(-2.9);expect(a.mute).toBe(true);
  expect(app.texts().some(x=>x.includes("cùng thiết lập"))).toBe(true);
  await app.press("id:undo");expect(b).toEqual(before);expect(app.enabled(paste)).toBe(true);
  await app.press("id:redo");expect(b).toEqual({...before,...sourceCopy});expect(app.enabled(paste)).toBe(false);
  expect(posts()).toEqual([
    {revision:7,trackId:"guitar",changes:{gainDb:-2.9}},
    {revision:8,trackId:"piano",changes:sourceCopy},
    {revision:9,trackId:"piano",changes:{gainDb:before.gainDb,pan:before.pan,lowDb:before.lowDb,highDb:before.highDb,send:before.send}},
    {revision:10,trackId:"piano",changes:sourceCopy}
  ]);
  await app.press("id:nav-arrange");expect(app.shows(copy)).toBe(false);
  await app.press("id:nav-mix");expect(app.shows(note)).toBe(false);expect(app.enabled(paste)).toBe(false);
  expect(posts().length).toBe(4);
});

test("copy channel mix: same and no-op destinations, project/revision/source invalidation and disconnect",async()=>{
  const initial=state();
  const a={...initial.project.tracks[0],name:"Jazz",instrument:"wav",file:"Inputs/A.wav",gainDb:-4,pan:0,lowDb:0,highDb:0,send:0};
  const b={...a,id:"piano",file:"Inputs/B.wav"};
  let current={...initial,project:{...initial.project,tracks:[a,b]}};
  let offline=false;
  const app=await open("./main.tsx",{...desktop,network:{
    "GET */api/state":()=>offline?{status:503,body:{error:"offline"}}:{body:current}
  }});
  const copy="id:copy-mix",paste="id:paste-mix",note="id:mix-copy-note";
  await app.press("id:nav-mix");await app.waitFor(copy);
  const original=()=>({id:"guitar",name:"Jazz",instrument:"wav",file:"Inputs/A.wav",gainDb:-4,pan:0,lowDb:0,highDb:0,send:0,solo:false,mute:false});
  const set=async(name:string,r:number,replace:string|null="Inputs/A.wav",gain=-4)=>{
    const source={...original(),file:replace??"",gainDb:gain};
    current={...current,revision:r,project:{...current.project,name,tracks:replace?[source,b]:[b]}};
    await app.press("id:refresh");await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  const capture=async()=>{await app.press("id:select-guitar");await app.press(copy);expect(app.shows(note)).toBe(true);};
  const cleared=()=>{expect(app.shows(note)).toBe(false);expect(app.enabled(paste)).toBe(false);};
  await capture();expect(app.enabled(paste)).toBe(false);
  await app.press("id:select-piano");expect(app.enabled(paste)).toBe(false);
  expect(app.texts().some(x=>x.includes("cùng thiết lập"))).toBe(true);
  // A same-revision input/receipt-only poll leaves the confirmed project
  // unchanged, so it must not clear the local settings snapshot.
  const reordered=Object.fromEntries(Object.entries(current.project).reverse()) as typeof current.project;
  reordered.tracks=current.project.tracks.map(t=>Object.fromEntries(Object.entries(t).reverse()) as typeof t);
  current={...current,project:reordered,inputs:["A.wav","B.wav","New.wav"]};
  await app.press("id:refresh");expect(app.shows(note)).toBe(true);
  // Recapture changed source on a legitimate newer revision so the
  // destination is different and Paste is genuinely available.
  await set("Headless",8,"Inputs/A.wav",-3.8);
  await capture();await app.press("id:select-piano");expect(app.enabled(paste)).toBe(true);
  // Equal name and revision with a changed project is an observable
  // discontinuity even when the copied channel's ID and path survive.
  await set("Headless",8,"Inputs/A.wav",-3.9);
  expect(app.enabled(paste)).toBe(false);
  await app.waitUntil(()=>!app.shows(note));cleared();
  // Same ID but different file, removed source, project switch and rollback.
  await capture();await set("Headless",9,"Inputs/Replacement.wav");await app.waitUntil(()=>!app.shows(note));cleared();
  await set("Headless",10);await capture();await set("Headless",11,null);
  await app.waitUntil(()=>!app.shows(note));cleared();
  await set("Headless",12);await capture();await set("Another project",13);
  await app.waitUntil(()=>!app.shows(note));cleared();
  await capture();await set("Another project",12);await app.waitUntil(()=>!app.shows(note));cleared();
  await capture();offline=true;await app.press("id:refresh");
  await app.waitUntil(()=>!app.shows(note));cleared();expect(app.enabled(copy)).toBe(false);
  offline=false;await set("Another project",14,"Inputs/A.wav",13);cleared();
  await app.press("id:select-guitar");expect(app.enabled(copy)).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST")).toEqual([]);
});

const filteredNFC="Mưa Piano.wav", filteredNFD="Mu\u031ba Piano.wav", filteredASCII="MUA Piano.WAV", filteredDrum="B-Drum Room.wav";
const filterInput="id:source-filter", filterClear="id:source-filter-clear";
const importRow=(name:string)=>"id:import-"+name;
const batchRow=(name:string)=>"id:batch-toggle-"+name;
const filterOpts:OpenOptions={platform:"linux",width:1024,height:660,colorScheme:"dark"};

test("WAV name filter: display-only accent/case folding, clipboard/keyboard, capped unlisted warning and compact layout",async()=>{
  const base=state(),linked={...base.project.tracks[0],id:"outside",name:"Jazz",instrument:"wav",file:"Inputs/Zz-linked.wav"};
  const inputs=[...Array.from({length:252},(_,i)=>"A-Take-"+i+".wav"),filteredNFC,filteredNFD,filteredASCII,filteredDrum];
  const data={...base,inputs,project:{...base.project,tracks:[linked]}};
  const app=await open("./main.tsx",{...filterOpts,network:{"GET */api/state":{body:data}}});
  await app.waitFor("id:nav-sources");await app.press("id:nav-sources");
  expect(app.shows("256/256 tệp")).toBe(true);
  expect(app.shows("id:unlisted-file-outside")).toBe(true);
  expect(app.accessibility(filterInput)?.label).toContain("trong danh sách hiện có");
  await app.paste(filterInput,{text:"MƯA piano"});
  expect(app.value(filterInput)).toBe("MƯA piano");
  expect(app.shows("3/256 tệp")).toBe(true);
  for(const name of [filteredNFC,filteredNFD,filteredASCII]) {
    expect(app.shows(importRow(name))).toBe(true);
    expect(app.accessibility(importRow(name))?.label).toBe("Thêm kênh từ "+name);
  }
  expect(app.shows(importRow(filteredDrum))).toBe(false);
  await app.keyboard.press("enter");
  expect(app.requests().map(q=>q.method)).toEqual(["GET"]);
  expect(app.shows("id:unlisted-file-outside")).toBe(true);
  await app.clear(filterInput);await app.type(filterInput,"khong co ten");
  expect(app.shows("0/256 tệp")).toBe(true);
  expect(app.shows("Không có tên WAV khớp bộ lọc trong danh sách hiện có.")).toBe(true);
  expect(app.shows("id:unlisted-file-outside")).toBe(true);
  for(const [width,height] of [[1024,660],[1440,900]]) {
    await app.setViewport(width,height);
    for(const id of [filterInput,filterClear,"id:source-filter-count","id:sources-list","id:unlisted-remove-outside"]) {
      const a=app.layout(id)!;
      expect(a.clipped).toBe(false);
      expect(a.x>=0 && a.x+a.width<=width && a.y>=0 && a.y+a.height<=height).toBe(true);
    }
    expect(app.layout("id:sources-list")!.height).toBeGreaterThan(100);
  }
  await app.press(filterClear);expect(app.value(filterInput)).toBe("");
  expect(app.shows("256/256 tệp")).toBe(true);expect(app.enabled(filterClear)).toBe(false);
  await app.type(filterInput,"mua");await app.press("id:nav-mix");await app.press("id:nav-sources");
  expect(app.value(filterInput)).toBe("");
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);expect(app.audio()).toEqual([]);
});

test("filtered single import uses the exact decomposed filename, never the folded query",async()=>{
  const base=state(),inputs=[filteredASCII,filteredNFD,filteredNFC];
  const initial={...base,inputs};const added={...base.project.tracks[0],id:"wave-nfd",instrument:"wav",name:"Jazz",file:"Inputs/"+filteredNFD};
  const app=await open("./main.tsx",{...filterOpts,network:{
    "GET */api/state":{body:initial},
    "POST */api/import":{body:{...initial,revision:8,project:{...initial.project,tracks:[...initial.project.tracks,added]}}}
  }});
  await app.waitFor("id:nav-sources");await app.press("id:nav-sources");
  await app.type(filterInput,"mua piano");
  expect(app.shows("3/3 tệp")).toBe(true);
  await app.press(importRow(filteredNFD));
  await app.waitFor("id:remove-"+filteredNFD);
  expect(app.shows(importRow(filteredNFC))).toBe(true);
  expect(app.shows(importRow(filteredASCII))).toBe(true);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([{revision:7,name:filteredNFD}]);
  expect(app.audio()).toEqual([]);
});

test("batch filter: exact ordered choices survive display changes; hidden selection blocks submit and capacity",async()=>{
  const base=state(),inputs=[filteredNFC,filteredNFD,filteredASCII,filteredDrum,"Other.wav"];
  const tracks=Array.from({length:14},(_,i)=>({...base.project.tracks[0],id:"lane"+i,name:"Track "+i}));
  const initial={...base,inputs,project:{...base.project,tracks}};
  const newTracks=[filteredNFC,filteredDrum].map((name,i)=>({...base.project.tracks[0],id:"added"+i,name,instrument:"wav",file:"Inputs/"+name}));
  const app=await open("./main.tsx",{...filterOpts,network:{
    "GET */api/state":{body:initial},
    "POST */api/import-batch":{body:{...initial,revision:8,project:{...initial.project,tracks:[...tracks,...newTracks]}}}
  }});
  await app.waitFor("id:nav-sources");await app.press("id:nav-sources");
  await app.type(filterInput,"mua piano");await app.press("id:batch-start");
  expect(app.shows("3/5 tệp")).toBe(true);
  await app.press(batchRow(filteredNFC));expect(app.enabled("id:batch-submit")).toBe(true);
  await app.clear(filterInput);await app.type(filterInput,"drum room");
  expect(app.shows("1/5 tệp")).toBe(true);
  expect(app.shows("id:batch-filter-hidden")).toBe(true);
  expect(app.texts()).toContain("1 tệp đã chọn ngoài bộ lọc. Xóa lọc để xem lại trước khi thêm nhóm.");
  expect(app.enabled("id:batch-submit")).toBe(false);
  await app.press(batchRow(filteredDrum));
  expect(app.texts()).toContain("Đã chọn 2 · Còn 2/16 chỗ");
  expect(app.enabled("id:batch-submit")).toBe(false);
  await expect(app.press("id:batch-submit")).rejects.toMatchObject({code:"ERR_NSH_TEST_DISABLED"});
  expect(app.requests().filter(q=>q.method==="POST")).toEqual([]);
  await app.press(filterClear);expect(app.shows("5/5 tệp")).toBe(true);
  expect(app.shows("id:batch-filter-hidden")).toBe(false);
  expect(app.accessibility(batchRow(filteredNFC))?.selected).toBe(true);
  expect(app.accessibility(batchRow(filteredDrum))?.selected).toBe(true);
  expect(app.enabled(batchRow(filteredNFD))).toBe(false);
  expect(app.enabled(batchRow(filteredASCII))).toBe(false);
  expect(app.enabled("id:batch-submit")).toBe(true);
  await app.press("id:batch-submit");
  await app.waitFor("id:remove-"+filteredNFC);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([{revision:7,names:[filteredNFC,filteredDrum]}]);
  expect(app.audio()).toEqual([]);
});

test("trim sample unit: exact converted-source pair, integer bounds/EOF, compact/wide, history and seconds unchanged",async()=>{
  const data=withStem(9001);
  Object.assign(data.project.tracks[1],{trimInFrame:11,trimOutFrame:10001,fadeInFrames:37,fadeOutFrames:41});
  const app=await fixture(data);
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const put=async(id:string,v:string)=>{await app.clear(id);if(v)await app.type(id,v);};
  const wait=async(rev:number)=>{await app.waitUntil(()=>app.shows("Chưa có bản nghe thử cho r"+rev)&&app.enabled("id:refresh"));};
  await app.press("id:select-stem");await app.press("id:wav-trim");
  expect(app.value("id:trim-in")).toBe("0,000229");expect(app.value("id:trim-out")).toBe("0,208354");
  await app.press("id:trim-unit");
  expect(app.value("id:trim-in")).toBe("11");expect(app.value("id:trim-out")).toBe("10001");
  expect(app.accessibility("id:trim-in")?.label).toContain("nguồn đã quy đổi 48 kHz");
  expect(app.enabled("id:trim-save")).toBe(false);
  for(const [w,h] of [[1024,660],[1440,900]]) {
    await app.setViewport(w,h);
    const panel=app.layout("id:inspector-scroll")!;
    for(const id of ["trim-unit","trim-in","trim-out","trim-save","trim-cancel","trim-reset"]) {
      const x=app.layout("id:"+id)!;
      expect(x.clipped).toBe(false);expect(x.x>=panel.x && x.x+x.width<=panel.x+panel.width).toBe(true);
    }
  }
  await app.press("id:trim-unit");expect(app.value("id:trim-in")).toBe("0,000229");
  await app.press("id:trim-unit");expect(app.value("id:trim-in")).toBe("11");expect(posts()).toEqual([]);
  // Native test paste exercises the input limit without touching the OS
  // clipboard. Oversized numeric input must remain invalid or unchanged.
  await app.paste("id:trim-out",{text:"123456789012345678901"});
  const pasted=app.value("id:trim-out")!;
  expect(pasted==="10001" || (typeof pasted==="string" && pasted.length>7)).toBe(true);
  expect(app.enabled("id:trim-save")).toBe(false);
  await app.submit("id:trim-out");expect(posts()).toEqual([]);
  if(app.enabled("id:trim-cancel"))await app.press("id:trim-cancel");
  for(const invalid of ["0.1","0e0","-1","+0","0 "," ","8640001","000000001","11"]) {
    await put("id:trim-out",invalid);
    expect(app.enabled("id:trim-save")).toBe(false);expect(app.enabled("id:trim-unit")).toBe(false);
    await app.submit("id:trim-out");expect(posts()).toEqual([]);
  }
  await expect(app.press("id:trim-unit")).rejects.toMatchObject({code:"ERR_NSH_TEST_DISABLED"});
  await app.press("id:trim-cancel");expect(app.value("id:trim-out")).toBe("10001");
  await put("id:trim-in","17");await put("id:trim-out","9617");
  await app.submit("id:trim-out");await wait(8);
  expect(posts()).toEqual([{revision:7,trackId:"stem",changes:{trimInFrame:17,trimOutFrame:9617}}]);
  await app.submit("id:trim-out");expect(posts().length).toBe(1);
  await app.press("id:undo");await wait(9);
  expect(posts()[1]).toEqual({revision:8,trackId:"stem",changes:{trimInFrame:11,trimOutFrame:10001}});
  expect(app.value("id:trim-in")).toBe("11");expect(app.value("id:trim-out")).toBe("10001");
  await app.press("id:redo");await wait(10);expect(app.value("id:trim-out")).toBe("9617");
  await put("id:trim-in","9616");await app.press("id:trim-save");await wait(11);
  expect(posts().at(-1)).toEqual({revision:10,trackId:"stem",changes:{trimInFrame:9616,trimOutFrame:9617}});
  await put("id:trim-out","8640000");await app.press("id:trim-save");await wait(12);
  expect(posts().at(-1).changes).toEqual({trimInFrame:9616,trimOutFrame:8_640_000});
  await put("id:trim-out","0");await app.submit("id:trim-out");await wait(13);
  expect(posts().at(-1).changes).toEqual({trimInFrame:9616,trimOutFrame:0});expect(app.value("id:trim-out")).toBe("");
  await put("id:trim-in","17");await app.press("id:trim-save");await wait(14);
  expect(posts().at(-1).changes).toEqual({trimInFrame:17,trimOutFrame:0});
  await app.press("id:trim-unit");
  expect(app.value("id:trim-in")).toBe("0,000354");expect(app.value("id:trim-out")).toBe("");
  expect(data.project.tracks[1]).toMatchObject({startFrame:9001,fadeInFrames:37,fadeOutFrames:41});
  expect(app.audio()).toEqual([]);
});

test("trim sample draft: exact unit follows its track across navigation, backend rejection and stale endpoints never replay",async()=>{
  const initial=withStem(9001);
  const a={...initial.project.tracks[1],name:"Jazz",trimInFrame:11,trimOutFrame:10001};
  const b={...a,id:"other",file:"Inputs/Other.wav",startFrame:35001,trimInFrame:27,trimOutFrame:5001};
  let data={...initial,project:{...initial.project,tracks:[a,b]},inputs:["Stem.wav","Other.wav"]};
  const app=await open("./main.tsx",{...desktop,platform:"linux",width:1024,height:660,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":{status:400,body:{error:"Mốc cắt ngoài tệp nguồn."}}
  }});
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const put=async(id:string,v:string)=>{await app.clear(id);await app.type(id,v);};
  await app.press("id:select-stem");await app.press("id:wav-trim");await app.press("id:trim-unit");
  await put("id:trim-out","18001");await app.press("id:trim-save");
  await app.waitFor("Mốc cắt ngoài tệp nguồn.");
  expect(posts()).toEqual([{revision:7,trackId:"stem",changes:{trimInFrame:11,trimOutFrame:18001}}]);
  expect(app.value("id:trim-out")).toBe("18001");expect(app.enabled("id:trim-unit")).toBe(false);
  await app.press("id:select-other");await app.press("id:wav-trim");
  // Make a seconds draft on the other WAV, independent of the first.
  if(app.accessibility("id:trim-in")?.label?.includes("mẫu"))await app.press("id:trim-unit");
  await put("id:trim-out","0,05");
  await app.press("id:select-stem");await app.press("id:wav-trim");
  expect(app.value("id:trim-out")).toBe("18001");expect(app.accessibility("id:trim-in")?.label).toContain("48 kHz");
  expect(app.enabled("id:trim-unit")).toBe(false);
  await app.press("id:nav-mix");await app.press("id:wav-trim");
  expect(app.value("id:trim-out")).toBe("18001");expect(app.accessibility("id:trim-out")?.label).toContain("48 kHz");
  data={...data,revision:8,project:{...data.project,tracks:[{...a,trimInFrame:19,trimOutFrame:9999},b]}};
  await app.press("id:refresh");await app.waitUntil(()=>app.enabled("id:refresh"));
  expect(app.shows("Mốc cắt đã đổi. Nhấn Hủy để lấy mốc mới.")).toBe(true);
  for(const id of ["trim-save","trim-reset","trim-unit"])expect(app.enabled("id:"+id)).toBe(false);
  await app.submit("id:trim-out");expect(posts().length).toBe(1);
  await app.press("id:trim-cancel");expect(app.value("id:trim-in")).toBe("19");expect(app.value("id:trim-out")).toBe("9999");
  await app.press("id:select-other");await app.press("id:wav-trim");
  expect(app.value("id:trim-out")).toBe("0,05");expect(app.accessibility("id:trim-out")?.label).toBe("Đến trước giây thứ");
  await app.press("id:trim-cancel");expect(posts().length).toBe(1);expect(app.audio()).toEqual([]);
});

test("Master exact gain retains the fader grid, finite decimal precision, bounds and history",async()=>{
  const data=withStem();data.project.masterDb=-3.275;
  const app=await fixture(data),button="id:master-db-exact",input="id:master-db-entry",save="id:master-db-save",cancel="id:master-db-cancel";
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const type=async(v:string)=>{await app.clear(input);if(v) await app.type(input,v);};
  const tracks=JSON.stringify(data.project.tracks);
  await app.setViewport(1024,660);
  const base=app.layout("id:master")!;
  for(const id of [button,"id:master-comp","id:master"]) expect(app.layout(id)?.clipped).toBe(false);
  expect(app.accessibility(button)?.name).toBe("Nhập âm lượng chính xác của Master");
  await app.press(button);expect(app.value(input)).toBe("-3,275");
  expect(app.enabled(save)).toBe(false);
  expect(app.enabled("id:master")).toBe(false);expect(app.enabled("id:master-comp")).toBe(false);
  expect(app.accessibility(input)?.name).toBe("Âm lượng chính xác của Master (dB)");
  for(const id of [input,save,cancel,"id:master","id:master-comp","id:nav-tasks"]) expect(app.layout(id)?.clipped).toBe(false);
  await app.submit(input);await app.waitUntil(()=>!app.shows(input));
  expect(posts()).toEqual([]);expect(data.project.masterDb).toBe(-3.275);
  expect(app.layout("id:master")?.y).toBe(base.y);
  await app.press(button);
  for(const bad of ["","NaN","Infinity","1e1","−60.1","12,1","3.","2,,0","1 0","--1","12.00000000000000000001","−60.00000000000000000001","0."+"0".repeat(330)+"1","999999999999999999999999"]) {
    await type(bad);expect(app.enabled(save)).toBe(false);await app.submit(input);expect(posts()).toEqual([]);
  }
  await type("−3.425");expect(app.enabled(save)).toBe(true);
  await app.press(save);await app.waitUntil(()=>!app.shows(input));
  expect(data.project.masterDb).toBe(-3.425);
  await app.press("id:undo");expect(data.project.masterDb).toBe(-3.275);
  await app.press("id:redo");expect(data.project.masterDb).toBe(-3.425);
  for(const [text,v] of [["−60.000", -60],["+12,000",12],["-0,0",0]] as const) {
    await app.press(button);await type(text);await app.submit(input);await app.waitUntil(()=>!app.shows(input));
    expect(data.project.masterDb).toBe(v);
  }
  expect(posts()).toEqual([
    {revision:7,trackId:"master",changes:{masterDb:-3.425}},
    {revision:8,trackId:"master",changes:{masterDb:-3.275}},
    {revision:9,trackId:"master",changes:{masterDb:-3.425}},
    {revision:10,trackId:"master",changes:{masterDb:-60}},
    {revision:11,trackId:"master",changes:{masterDb:12}},
    {revision:12,trackId:"master",changes:{masterDb:0}},
  ]);
  expect(JSON.stringify(data.project.tracks)).toBe(tracks);
  await app.setViewport(1440,900);await app.press("id:nav-arrange");await app.press(button);expect(app.value(input)).toBe("0");
  await app.press(cancel);expect(app.layout("id:master-comp")?.clipped).toBe(false);
});

test("Master exact draft is global to the Master but drops with editor scope and blocks stale revision",async()=>{
  const data=withStem();data.project.masterDb=-3.275;
  const app=await fixture(data),button="id:master-db-exact",input="id:master-db-entry",save="id:master-db-save",cancel="id:master-db-cancel";
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const start=async()=>{await app.press(button);await app.clear(input);await app.type(input,"-3,4");};
  await start();await app.press("id:select-stem");expect(app.value(input)).toBe("-3,4");expect(app.enabled(save)).toBe(true);
  await app.keyboard.press("tab");expect(posts()).toEqual([]);
  await app.press(cancel);expect(app.shows(input)).toBe(false);
  await start();await app.press("id:nav-arrange");expect(app.shows(input)).toBe(false);
  await start();await app.press("id:nav-output");expect(app.shows(input)).toBe(false);
  await start();await app.press(cancel);expect(posts()).toEqual([]);
  await app.press("id:nav-mix");await start();
  data.revision++;data.project.masterDb=-2.1;
  await app.press("id:refresh");await app.waitUntil(()=>!app.enabled(save));
  expect(app.texts()).toContain("Dự án đã thay đổi. Hủy rồi nhập lại.");
  expect(app.value(input)).toBe("-3,4");
  expect(app.enabled(input)).toBe(false); // readonly inputs are not pressable in NSH headless
  await app.keyboard.press("enter");expect(posts()).toEqual([]);
  await app.press(cancel);await app.press(button);expect(app.value(input)).toBe("-2,1");
  await app.press(cancel);expect(posts()).toEqual([]);
});


test("flat reset uses exact confirmed four-field values, not gain, mute, solo or rounded labels",async()=>{
  const data=state(), [neutral,...others]=data.project.tracks;
  Object.assign(neutral,{pan:0,lowDb:0,highDb:0,send:0,gainDb:-6,mute:true,solo:true});
  const tiny=[["pan",.0001],["lowDb",-.001],["highDb",.001],["send",.0001]] as const;
  data.project.tracks=[neutral,...tiny.map(([field,value],i)=>({...others[i%others.length],
    id:"tiny-"+i,name:"Jazz",pan:0,lowDb:0,highDb:0,send:0,[field]:value}))];
  const app=await fixture(data),flat="id:flat";
  await app.setViewport(1024,660);
  await app.press("id:select-guitar");
  expect(app.enabled(flat)).toBe(false);
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  expect(posts()).toEqual([]);
  for(let i=0;i<tiny.length;i++) {
    await app.press("id:select-tiny-"+i);
    expect(app.enabled(flat)).toBe(true);
    await app.press(flat);
    await app.waitUntil(()=>!app.enabled(flat) && app.enabled("id:refresh"));
    expect(posts().at(-1)).toEqual({revision:7+i,trackId:"tiny-"+i,changes:{pan:0,lowDb:0,highDb:0,send:0}});
    expect(neutral.gainDb).toBe(-6);expect(neutral.mute).toBe(true);expect(neutral.solo).toBe(true);
  }
  expect(posts().length).toBe(4);
});



test("remove review: cancel first, distinguish same-file named channels, keep old requests absent and fit window",async()=>{
  const base=state(), file="Bản thu jazz của nhóm · trích nhịp đầu buổi tối · bản ghi dành cho phòng thu · take A.wav";
  const stem={...base.project.tracks[0],instrument:"wav",name:"Jazz",file:"Inputs/"+file};
  const a={...stem,id:"review-a",gainDb:-6,pan:-1},b={...stem,id:"review-b",gainDb:-4.2,pan:1};
  let data={...base,inputs:[file],project:{...base.project,tracks:[a,b]}};
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/remove":q=>{
      expect(JSON.parse(q.body!)).toEqual({revision:7,trackId:"review-b"});
      data={...data,revision:8,project:{...data.project,tracks:[a]}};
      return {body:data};
    }
  }});
  const review="id:remove-review", confirm="id:remove-confirm",cancel="id:remove-cancel";
  const btn="id:listed-remove-review-b", posts=()=>app.requests().filter(q=>q.method==="POST");
  await app.press("id:nav-sources");await app.waitFor(btn);
  expect(app.shows(review)).toBe(false);
  await app.press(btn);
  await app.waitFor(review);
  expect(app.texts()).toContain("Kênh 2 · Jazz");
  expect(app.texts()).toContain(file);
  expect(app.texts()).toContain("Gỡ kênh sẽ mất các chỉnh sửa của kênh. Thao tác này không xóa tệp WAV gốc; Hoàn tác không khôi phục kênh.");
  expect(posts().length).toBe(0);
  expect(app.enabled(confirm)).toBe(true);
  for(const viewport of [[1024,660],[1440,900]]) {
    await app.setViewport(viewport[0],viewport[1]);
    for(const id of [cancel,confirm,"id:remove-review-target","id:remove-review-file"])
      expect(app.layout(id)?.clipped).toBe(false);
  }
  await app.press(cancel);await app.waitUntil(()=>!app.shows(review));
  expect(posts().length).toBe(0);
  expect(app.shows(btn)).toBe(true);
  await app.press("id:nav-mix");await app.press("id:nav-sources");await app.waitFor(btn);
  expect(app.shows(review)).toBe(false);
  await app.press(btn);await app.press(confirm);
  await app.waitFor("id:remove-"+file);
  expect(app.shows(review)).toBe(false);
  expect(posts().length).toBe(1);
  expect(JSON.parse(posts()[0].body!)).toEqual({revision:7,trackId:"review-b"});
});

test("remove review: fresh readbacks, observed changed revision and equal revision mismatch fail closed",async()=>{
  const initial=state(), stem={...initial.project.tracks[0],instrument:"wav",name:"Jazz",file:"Inputs/Shared.wav"};
  const a={...stem,id:"review-a"},b={...stem,id:"review-b",gainDb:-4.2};
  const data={...initial,inputs:["Shared.wav"],project:{...initial.project,tracks:[a,b]}};
  let wire=data,offline=false;
  const app=await open("./main.tsx",{...desktop,width:1024,height:660,clock:{},network:{
    "GET */api/state":()=>offline?{status:503,body:{error:"offline"}}:{body:wire}
  }});
  const review="id:remove-review",confirm="id:remove-confirm",cancel="id:remove-cancel",stale="id:remove-review-stale";
  const btn="id:listed-remove-review-b",posts=()=>app.requests().filter(q=>q.method==="POST");
  const poll=async()=>{await app.clock!.fastForward(5500);};
  const start=async()=>{await app.press(btn);await app.waitFor(review);expect(app.enabled(confirm)).toBe(true);};
  const reject=()=>{expect(app.shows(stale)).toBe(true);expect(app.enabled(confirm)).toBe(false);expect(posts().length).toBe(0);};
  const stop=async()=>{await app.press(cancel);await app.waitUntil(()=>!app.shows(review));};
  await app.press("id:nav-sources");await app.waitFor(btn);await start();
  wire={...data,inputs:["Shared.wav","Other.wav"]};await poll();
  expect(app.enabled(confirm)).toBe(true);expect(app.shows(stale)).toBe(false);
  wire={...wire,revision:8,project:{...wire.project,tracks:[a,{...b,gainDb:-3.8}]}};await poll();reject();
  // Even if a later read again matches, the in-progress approval stays invalidated.
  wire=data;await poll();reject();await stop();
  await start();
  // Change only project content at the same revision plus a visible listing change.
  wire={...data,inputs:["Shared.wav","Other.wav"],project:{...data.project,tracks:[a,{...b,name:"Jazz revised"}]}};
  await poll();reject();await stop();
  await start();offline=true;await poll();reject();await stop();expect(app.enabled(btn)).toBe(false);
  offline=false;wire=data;await app.press("id:scan");await app.waitUntil(()=>app.enabled(btn));await start();
  // Listed target is no longer in the current list; do not re-target a new row.
  wire={...data,inputs:["Other.wav"]};await poll();reject();await stop();
  expect(app.shows("id:unlisted-remove-review-b")).toBe(true);
  await app.press("id:unlisted-remove-review-b");await app.waitFor(review);
  expect(app.enabled(confirm)).toBe(true);await stop();
  expect(posts().length).toBe(0);
});

// The project end at 137 BPM is 84088 frames (round the absolute beat).
// Placement advice is independent of source length and render measurements.
function outsideFixture() {
  const base=state(), common={...base.project.tracks[0],name:"Jazz",instrument:"wav",file:"Inputs/Shared.wav",solo:true,mute:false};
  const total=84088;
  const tracks=[
    {...common,id:"in",name:"Inside",startFrame:1001},
    {...common,id:"equal",startFrame:total},
    {...common,id:"after",startFrame:total+17},
    {...common,id:"last",startFrame:total-1},
    {...common,id:"muted",startFrame:total,mute:true},
    {...common,id:"non-solo",startFrame:total+99,solo:false},
    {...common,id:"empty",name:"Empty cut",startFrame:1201,trimInFrame:10}
  ];
  return {...base,project:{...base.project,bpm:137,bars:1,tracks},
    preflightTails:[{id:"last",frames:11}],preflightEmptyTrims:[{id:"empty",sourceFrames48:6}]};
}
const outsideId="id:outside-clip-warning";
const outsideBoth="Kênh 2 · Jazz; Kênh 3 · Jazz: Vị trí bắt đầu clip WAV ở hoặc sau cuối bản phối.";

test("whole outside placement: exact end, last sample, muted and Solo routing, no source inference",()=>{
  const p=outsideFixture().project;
  const ids=(tracks:Track[]=p.tracks)=>outsideClips({...p,tracks}).map(({id,number})=>[id,number]);
  expect(ids()).toEqual([["equal",2],["after",3]]);
  expect(ids(p.tracks.map(t=>({...t,solo:false})))).toEqual([["equal",2],["after",3],["non-solo",6]]);
  // Even muted Solo controls the routing rule; no other lanes are eligible.
  expect(ids(p.tracks.map(t=>({...t,solo:t.id==="muted"})))).toEqual([]);
  // A wholly outside Synth is not a WAV placement.
  expect(ids(p.tracks.map(t=>t.id==="after"?{...t,instrument:"piano"}:t))).toEqual([["equal",2]]);
  for(const startFrame of [-1,84087,84087.5,84088.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])
    expect(ids([{...p.tracks[1],startFrame}])).toEqual([]);
  expect(ids([{...p.tracks[1],trimInFrame:8_640_000}])).toEqual([["equal",1]]);
  expect(ids([p.tracks[1],p.tracks[1]])).toEqual([]);
  expect(ids([{...p.tracks[1],mute:undefined} as unknown as Track])).toEqual([]);
  for(const patch of [{bars:0},{bars:65},{bpm:59},{bpm:201},{bpm:137.5},{bpm:NaN}])
    expect(outsideClips({...p,...patch})).toEqual([]);
});

test("Output-only whole outside placement advisory coexists with partial and empty warnings at both widths",async()=>{
  const data=outsideFixture();
  const app=await open("./main.tsx",{...desktop,platform:"linux",width:1024,height:660,network:{"GET */api/state":{body:data}}});
  await app.waitFor("id:clip-warning");expect(app.shows(outsideId)).toBe(false);
  await app.press("id:nav-mix");expect(app.shows(outsideId)).toBe(false);
  await app.press("id:nav-output");await app.waitFor(outsideId);
  expect(app.shows(outsideBoth)).toBe(true);
  expect(app.accessibility(outsideId)?.label).toBe(outsideBoth);
  expect(app.shows("Kênh 7 · Empty cut: Điểm bắt đầu cắt đã tới hoặc vượt cuối WAV.")).toBe(true);
  expect(app.shows("Ước tính trước khi dựng · Kênh 4 · Jazz: <1 ms cuối clip nằm ngoài bản phối.")).toBe(true);
  for(const [w,h] of [[1024,660],[1440,900]]) {
    await app.setViewport(w,h);
    for(const id of [outsideId,"id:outside-clip-advice","id:clip-warning","id:empty-trim-warning","id:export"])
      expect(app.layout(id)?.clipped).toBe(false);
    expect(app.enabled("id:export")).toBe(true);
  }
  expect(app.requests().map(x=>x.method)).toEqual(["GET"]);expect(app.audio()).toEqual([]);
});

test("outside advisory retires while confirming and after route/placement changes or failed read",async()=>{
  const base=outsideFixture();let next:object=base,hold=false,fail=false;
  const app=await open("./main.tsx",{...desktop,platform:"linux",width:1024,height:660,network:{
    "GET */api/state":()=>fail?{status:503,body:{error:"offline"}}:{body:next,delay:hold?350:0}
  }});
  await app.waitFor("id:ruler");await app.press("id:nav-output");await app.waitFor(outsideId);
  expect(app.shows(outsideBoth)).toBe(true);
  next={...base,revision:8,project:{...base.project,tracks:base.project.tracks.map(t=>t.id==="equal"?{...t,mute:true}:t)}};
  hold=true;await app.press("id:refresh");expect(app.shows(outsideId)).toBe(false);
  await app.waitFor(outsideId);expect(app.accessibility(outsideId)?.label).toBe("Kênh 3 · Jazz: Vị trí bắt đầu clip WAV ở hoặc sau cuối bản phối.");
  hold=false;next={...base,revision:9,project:{...base.project,tracks:base.project.tracks.map(t=>t.id==="non-solo"?{...t,solo:true}:t)}};
  await app.press("id:refresh");await app.waitFor(outsideId);
  expect(app.accessibility(outsideId)?.label).toBe("Kênh 2 · Jazz; Kênh 3 · Jazz; Kênh 6 · Jazz: Vị trí bắt đầu clip WAV ở hoặc sau cuối bản phối.");
  next={...base,revision:10,project:{...base.project,bars:2},preflightTails:[]};
  await app.press("id:refresh");await app.waitUntil(()=>app.enabled("id:refresh"));expect(app.shows(outsideId)).toBe(false);
  next={...base,revision:11};await app.press("id:refresh");await app.waitFor(outsideId);
  fail=true;await app.press("id:refresh");await app.waitUntil(()=>app.enabled("id:refresh"));expect(app.shows(outsideId)).toBe(false);
  fail=false;await app.press("id:refresh");await app.waitFor(outsideId);
  expect(app.shows(outsideBoth)).toBe(true);
  next={...base,revision:11,job:{state:"error",kind:"export",message:"Không xuất được WAV."}};
  await app.press("id:refresh");await app.waitUntil(()=>app.enabled("id:refresh"));expect(app.shows(outsideId)).toBe(false);
  expect(app.shows("Không xuất được WAV.")).toBe(true);
  expect(app.requests().every(x=>x.method==="GET")).toBe(true);expect(app.audio()).toEqual([]);
});

test("outside advice names all stable ordinals, bounded visible names, full AX, compact hit geometry",async()=>{
  const data=outsideFixture(), common=data.project.tracks[1];
  const tracks=Array.from({length:16},(_,i)=>({...common,id:"long-"+i,name:"W".repeat(94)+String(i).padStart(2,"0")}));
  const app=await open("./main.tsx",{...desktop,platform:"linux",width:1024,height:660,network:{
    "GET */api/state":{body:{...data,project:{...data.project,tracks},preflightTails:[],preflightEmptyTrims:[]}}
  }});
  await app.waitFor("id:ruler");await app.press("id:nav-output");await app.waitFor(outsideId);
  const label=tracks.map((t,i)=>"Kênh "+(i+1)+" · "+t.name).join("; ")+": Vị trí bắt đầu clip WAV ở hoặc sau cuối bản phối.";
  expect(app.accessibility(outsideId)?.label).toBe(label);
  expect(app.layout(outsideId)?.clipped).toBe(false);expect(app.layout("id:outside-clip-advice")?.clipped).toBe(false);
  expect(app.enabled("id:export")).toBe(true);expect(app.requests().map(x=>x.method)).toEqual(["GET"]);
});

test("rename canonical: NFC/NFD no-op preserves raw saved spellings; valid real differences and invalid raw length stay distinct",async()=>{
  const data=state(), nfc="Đàn đệm ấm", nfd=nfc.normalize("NFD"), long="ấ".repeat(40), rawLong=long.normalize("NFD");
  expect(Array.from(nfc)).toHaveLength(10);expect(Array.from(nfd)).toHaveLength(15);
  expect(Array.from(rawLong)).toHaveLength(120);
  data.project.tracks[0].name=nfc;data.project.tracks[1].name=nfd;
  data.project.tracks[2].name="Tên ①";data.project.tracks[3].name=long;
  const app=await fixture(data), input="id:rename-input";
  const posts=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const start=async(id:string,raw:string)=>{
    await app.press("id:select-"+id);await app.press("id:rename-channel");
    await app.clear(input);await app.type(input,raw);expect(app.value(input)).toBe(raw);
  };
  await app.setViewport(1024,660);
  // Both directions, same visible label on two stable IDs, and no history
  // or normalization of the persisted value.
  for(const [id,typed,saved] of [["guitar",nfd,nfc],["piano",nfc,nfd]] as const) {
    await start(id,typed);
    expect(app.enabled("id:rename-save")).toBe(false);
    await app.submit(input);expect(app.shows(input)).toBe(false);
    expect(data.project.tracks.find(t=>t.id===id)?.name).toBe(saved);
    expect(posts()).toEqual([]);expect(data.revision).toBe(7);
    expect(app.enabled("id:undo")).toBe(false);expect(app.enabled("id:redo")).toBe(false);
  }
  // Preserve the existing raw length check even if a canonically equal
  // shorter spelling would fit. Enter must not silently cancel an invalid draft.
  await start("bass",rawLong);
  expect(app.enabled("id:rename-save")).toBe(false);
  expect(app.shows("Tên từ 1 đến 96 ký tự in được.")).toBe(true);
  await app.submit(input);expect(app.value(input)).toBe(rawLong);
  expect(data.project.tracks[3].name).toBe(long);expect(posts()).toEqual([]);
  await app.press("id:rename-cancel");
  await app.setViewport(1440,900);
  const edits=[
    ["guitar","Đan đệm ấm",nfc], // different accent
    ["guitar",nfc+" ",nfc], // existing allowed ASCII space policy
    ["drums","Tên 1","Tên ①"], // compatibility equivalent only, not NFC
    ["piano",(nfc+" · Trái").normalize("NFD"),nfd] // real change, keep incoming raw form
  ] as const;
  const expected:unknown[]=[];let revision=7;
  for(const [id,typed,saved] of edits) {
    await start(id,typed);expect(app.enabled("id:rename-save")).toBe(true);
    await app.press("id:rename-save");
    await app.waitUntil(()=>!app.shows(input));
    expect(data.project.tracks.find(t=>t.id===id)?.name).toBe(typed);
    expected.push({revision,trackId:id,changes:{name:typed}});revision++;
    await app.press("id:undo");
    expect(data.project.tracks.find(t=>t.id===id)?.name).toBe(saved);
    expected.push({revision,trackId:id,changes:{name:saved}});revision++;
    expect(posts()).toEqual(expected);
  }
  expect(data.project.tracks[0].name).toBe(nfc);
  expect(data.project.tracks[1].name).toBe(nfd);
});

test("rename canonical: an observed same-revision exact raw-name replacement still makes a draft stale",async()=>{
  const data=state(),nfc="Đàn đệm ấm",nfd=nfc.normalize("NFD");
  data.project.tracks[0].name=nfc;
  const app=await fixture(data),input="id:rename-input";
  await app.press("id:rename-channel");await app.clear(input);await app.type(input,nfc+" · Nháp");
  expect(app.enabled("id:rename-save")).toBe(true);
  // A different raw saved name is still a stale owner snapshot even when
  // it has the same NFC. Equality is only used for the local no-op decision.
  data.project.tracks[0].name=nfd;
  await app.press("id:refresh");
  await app.waitUntil(()=>app.shows("Dự án đã thay đổi. Nhấn Hủy rồi mở lại."));
  expect(app.value(input)).toBe(nfc+" · Nháp");
  expect(app.enabled("id:rename-save")).toBe(false);
  await app.keyboard.press("enter");
  expect(app.requests().filter(q=>q.method==="POST")).toEqual([]);
  expect(data.revision).toBe(7);
  await app.press("id:rename-cancel");await app.press("id:rename-channel");
  expect(app.value(input)).toBe(nfd);
  await app.press("id:rename-cancel");
});
