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
async function fixture() {
  const data=state();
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
  expect(app.enabled("id:play")).toBe(false);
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
