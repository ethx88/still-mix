import { expect, open, test, type OpenOptions } from "nsh/test";
import type { Project, Report, Track } from "./session";
import { bridgePort } from "./connection";

const small:OpenOptions={width:1024,height:660,platform:"macos",colorScheme:"dark"};
const piano:Track={id:"piano",name:"Piano",instrument:"piano",gainDb:-4,solo:false,mute:false,pan:0,lowDb:0,highDb:0,send:0};
const keys:Track={...piano,id:"keys",name:"Keys",instrument:"wav",file:"Inputs/Keys.wav",startFrame:120_000};
const project:Project={name:"Afterglow",bars:4,bpm:96,masterDb:-3,tracks:[piano,keys]};
const state={project,revision:7,inputs:["Keys.wav"],job:{kind:null,state:"idle",message:""},
  previewUrl:null,report:null,exportPath:null};
const url="http://127.0.0.1:"+bridgePort+"/media/Stillmix-preview-r7-aaaaaaaaaaaa.wav?token="+"b".repeat(64);
const report:Report={frames:480_000,duration:10,sampleRate:48_000,channels:2,bits:24,peakDb:-18,
  peaks:Array(96).fill(.125),overSamples:0,clippedSamples:0,reductionDb:0,tracks:[{
    id:"keys",startFrame:120_000,sourceFrames:240_000,placedFrames:240_000,paddedFrames:240_000,peakDb:-24,active:true
  }]};
const rendered={...state,previewUrl:url,report};

test("WAV drag: single horizontal move is local until release, one exact edit and undo",async()=>{
  let data={...state,report:report as Report|null,previewUrl:url as string|null};
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":q=>{
      const {changes}=JSON.parse(q.body!);
      data={...data,revision:data.revision+1,previewUrl:null,report:null,
        project:{...project,tracks:[piano,{...keys,...changes}]}};
      return {body:data};
    }
  }});
  await app.waitFor("id:region-keys");
  const edits=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  const w=app.layout("id:region-keys")!.width;
  expect(app.accessibility("id:snap")?.selected).toBe(false);
  await app.dragAndHold("id:region-keys",{x:100});
  expect(app.shows("id:ghost-keys")).toBe(true);
  expect(edits().length).toBe(0);
  expect(app.enabled("id:play")).toBe(true);
  await app.drop();
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.shows("id:ghost-keys")).toBe(false);
  const startFrame=120_000+Math.round(100*480_000/w);
  expect(edits()).toEqual([{revision:7,trackId:"keys",changes:{startFrame}}]);
  expect(app.accessibility("id:region-keys")?.selected).toBe(true);
  expect(app.enabled("id:play")).toBe(false);
  await app.press("id:undo");
  await app.waitFor("Chưa có bản nghe thử cho r9");
  expect(edits()[1]).toEqual({revision:8,trackId:"keys",changes:{startFrame:120_000}});
  expect(app.enabled("id:undo")).toBe(false);
  await app.press("id:redo");
  await app.waitFor("Chưa có bản nghe thử cho r10");
  expect(edits()[2]).toEqual({revision:9,trackId:"keys",changes:{startFrame}});
  expect(app.enabled("id:redo")).toBe(false);
});

test("WAV drag: compact controls fit, empty space, synth, vertical motion, tiny shakes and cancel never save",async()=>{
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":{body:rendered}}});
  await app.waitFor("id:region-keys");
  const target="id:region-keys", y=24, x=app.layout(target)!.width/2;
  expect(app.layout("id:snap")?.clipped).toBe(false);
  expect(app.layout("id:snap")!.x+app.layout("id:snap")!.width).toBeLessThan(app.layout("id:add-track")!.x);
  await app.drag("id:region-piano",{x:60});
  await app.drag(target,{x:2});
  await app.drag(target,{x:9,y:30});
  const start=async(from:number,to:number,dy=0,top=y)=>{
    await app.touch([{id:4,actions:[{type:"down",target,position:{x:from,y:top}},
      {type:"move",position:{x:to,y:top+dy}}]}]);
  };
  const up=async()=>app.touch([{id:4,actions:[{type:"up"}]}]);
  for(const [from,to,dy,top] of [[1,x,0,y],[x,x+4,0,y],[x,x+5,9,y],[x,x+50,0,2]]) {
    await start(from,to,dy,top);
    expect(app.shows("id:ghost-keys")).toBe(false);
    await up();
  }
  await start(x,x+16);
  expect(app.shows("id:ghost-keys")).toBe(true);
  await app.touch([{id:4,actions:[{type:"cancel"}]}]);
  expect(app.shows("id:ghost-keys")).toBe(false);
  await start(x,x-30);
  await app.touch([{id:4,actions:[{type:"move",position:{x,y}},{type:"up"}]}]);
  expect(app.shows("id:ghost-keys")).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.audio().length).toBe(0);
  await app.press(target);
  expect(app.accessibility(target)?.selected).toBe(true);
  expect(app.shows("id:wav-start")).toBe(true);
});

test("WAV drag: snapping a real marker without guessing its duration; a closed inspector stays closed",async()=>{
  const moving={...keys,startFrame:240_000};
  const marker={...state,project:{...project,tracks:[piano,moving]}};
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":{body:marker},
    "POST */api/mix":q=>({body:{...marker,revision:8,project:{...project,tracks:[
      piano,{...moving,...JSON.parse(q.body!).changes}
    ]}}})
  }});
  await app.waitFor("id:region-keys");
  await app.press("id:inspector");
  await app.press("id:snap");
  expect(app.accessibility("id:snap")?.selected).toBe(true);
  expect(app.layout("id:snap")!.x+app.layout("id:snap")!.width).toBeLessThan(app.layout("id:add-track")!.x);
  const box=app.layout("id:region-keys")!;
  await app.dragAndHold("id:region-keys",{x:Math.round(box.width*.24)});
  expect(app.shows("Vào 7,5 s  ·  Bám phách")).toBe(true);
  expect(app.shows("id:side-panel")).toBe(false);
  expect(app.accessibility("id:region-keys")?.label).toContain("Vào 5 s · Chưa rõ độ dài");
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  await app.drop();
  await app.waitFor("Chưa có bản nghe thử cho r8");
  const posts=app.requests().filter(q=>q.method==="POST");
  expect(posts.length).toBe(1);
  expect(JSON.parse(posts[0].body!)).toEqual({revision:7,trackId:"keys",changes:{startFrame:360_000}});
  expect(app.shows("id:side-panel")).toBe(false);
  expect(app.layout("id:region-keys")?.width).toBe(box.width);
  expect(app.accessibility("id:region-keys")?.label).toContain("Vào 7,5 s · Chưa rõ độ dài");
  await app.press("id:region-keys");
  expect(app.shows("id:side-panel")).toBe(true);
  await app.press("id:nav-mix");
  await app.press("id:nav-arrange");
  expect(app.accessibility("id:snap")?.selected).toBe(true);
  await app.press("id:snap");
  expect(app.accessibility("id:snap")?.selected).toBe(false);
});

test("WAV drag: restoring width after resize, switching the panel and changing snap all revoke the original gesture",async()=>{
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":{body:rendered}}});
  await app.waitFor("id:region-keys");
  const target="id:region-keys";
  for(const action of ["resize","inspector","snap"]) {
    const x=app.layout(target)!.width/2;
    await app.touch([{id:2,actions:[{type:"down",target,position:{x,y:20}},
      {type:"move",position:{x:x+40,y:20}}]}]);
    expect(app.shows("id:ghost-keys")).toBe(true);
    if(action==="resize") {
      await app.setViewport(1440,960);
      await app.setViewport(1024,660);
    } else {
      await app.press("id:"+action);
      await app.press("id:"+action);
    }
    expect(app.shows("id:ghost-keys")).toBe(false);
    await app.touch([{id:2,actions:[{type:"up"}]}]);
  }
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.enabled("id:play")).toBe(true);
});

test("WAV drag: a poll during the gesture cancels on external revision or a new render lock",async()=>{
  let data:object=rendered;
  const app=await open("./main.tsx",{...small,clock:{},network:{
    "GET */api/state":()=>({body:data})
  }});
  await app.waitFor("id:region-keys");
  const target="id:region-keys";
  await app.dragAndHold(target,{x:-41});
  expect(app.shows("id:ghost-keys")).toBe(true);
  data={...rendered,revision:8,previewUrl:null,report:null};
  await app.clock!.fastForward(5500);
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.shows("id:ghost-keys")).toBe(false);
  await app.drop();
  data={...rendered,revision:9,previewUrl:url.replace("r7","r9")};
  await app.press("id:refresh");
  await app.waitFor("Dựng lại");
  await app.dragAndHold(target,{x:60});
  expect(app.shows("id:ghost-keys")).toBe(true);
  data={...state,revision:9,job:{kind:"export",state:"running",message:""}};
  await app.clock!.fastForward(5500);
  await app.waitFor("Đang xuất WAV…");
  expect(app.shows("id:ghost-keys")).toBe(false);
  await app.drop();
  expect(app.enabled("id:preview")).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("WAV drag: conflict refreshes an external edit once without overwriting or pushing undo",async()=>{
  let external=false;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:!external?rendered:{...state,revision:8,
      project:{...project,tracks:[piano,{...keys,startFrame:48_000}]}}}),
    "POST */api/mix":()=>{external=true;return {status:409};}
  }});
  await app.waitFor("id:region-keys");
  await app.drag("id:region-keys",{x:31});
  await app.waitFor("Dự án đã thay đổi hoặc đang bận. Kiểm tra rồi thử lại.");
  expect(app.accessibility("id:region-keys")?.label).toContain("Vào 1 s · Chưa rõ độ dài");
  expect(app.requests().filter(q=>q.method==="POST").length).toBe(1);
  expect(app.requests().filter(q=>q.method==="GET").length).toBe(2);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.shows("id:ghost-keys")).toBe(false);
});

test("WAV drag or trim: Escape cancels before release after leaving and returning to the timeline",async()=>{
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":{body:rendered}}});
  const target="id:region-keys";
  await app.waitFor(target);
  await app.press("id:select-keys");
  await app.press("id:nav-mix");
  await app.press("id:nav-arrange");
  await app.waitFor(target);
  for(const handle of [false,true]) {
    const name=handle?"id:edge-left-keys":target;
    const x=handle?4:Math.floor(app.layout(target)!.width/2), y=23;
    await app.touch([{id:2,actions:[{type:"down",target:name,position:{x,y}},
      {type:"move",position:{x:x+41,y}}]}]);
    expect(app.shows("id:ghost-keys")).toBe(true);
    await app.keyboard.press("escape");
    expect(app.shows("id:ghost-keys")).toBe(false);
    await app.touch([{id:2,actions:[{type:"up"}]}]);
  }
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:play")).toBe(true);
});
