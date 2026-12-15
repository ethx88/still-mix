import { expect, open, test, type OpenOptions } from "nsh/test";
import type { Project, Report, Track } from "./session";
import { bridgePort } from "./connection";

const small:OpenOptions={width:1024,height:660,platform:"macos",colorScheme:"dark"};
const key:Track={id:"keys",name:"Keys",instrument:"wav",file:"Inputs/Keys.wav",startFrame:120_000,
  gainDb:-5,solo:false,mute:false,pan:0,lowDb:0,highDb:0,send:0,fadeInFrames:720,fadeOutFrames:960};
const piano:Track={...key,id:"piano",name:"Piano",instrument:"piano",file:undefined,startFrame:undefined};
const project:Project={name:"Test",bars:4,bpm:96,masterDb:-3,tracks:[key,piano]};
const state={project,revision:7,inputs:["Keys.wav"],job:{kind:null,state:"idle",message:""},
  previewUrl:null,report:null,exportPath:null,exportId:null};
const previewUrl="http://127.0.0.1:"+bridgePort+"/media/Stillmix-preview-r7-aaaaaaaaaaaa.wav?token="+"b".repeat(64);
const row={id:key.id,peakDb:-22,startFrame:120_000,sourceFrames:240_000,placedFrames:240_000,
  paddedFrames:240_000,active:true};
const report:Report={frames:480_000,duration:10,sampleRate:48_000,channels:2,bits:24,peakDb:-18,
  peaks:Array(96).fill(.125),overSamples:0,clippedSamples:0,reductionDb:0,tracks:[row]};
const rendered={...state,previewUrl,report};

test("left handle: 44.1 kHz after conversion, snapped local ghost then one atomic cut and one undo",async()=>{
  const converted={...row,sourceFrames:220_500,convertedFrames:240_000,sourceSampleRate:44_100};
  let data={...rendered,report:{...report,tracks:[converted]} as Report|null,previewUrl:previewUrl as string|null};
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":q=>{
      const {changes}=JSON.parse(q.body!);
      data={...data,revision:data.revision+1,previewUrl:null,report:null,
        project:{...project,tracks:[{...key,...changes},piano]}};
      return {body:data};
    }
  }});
  await app.waitFor("id:edge-left-keys");
  await app.press("id:snap");
  const w=app.layout("id:region-keys")!.width;
  const requests=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
  await app.dragAndHold("id:edge-left-keys",{x:Math.round(w*.12)});
  expect(app.shows("Mép trái · 3,75 s  ·  Bám phách")).toBe(true);
  expect(requests()).toEqual([]);
  expect(app.requests().length).toBe(1);
  expect(app.enabled("id:play")).toBe(true);
  await app.drop();
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.shows("id:edge-left-keys")).toBe(false);
  expect(app.enabled("id:play")).toBe(false);
  const after={startFrame:180_000,trimInFrame:60_000,trimOutFrame:0};
  expect(requests()).toEqual([{revision:7,trackId:key.id,changes:after}]);
  expect(app.requests().map(r=>r.method)).toEqual(["GET","GET","POST"]);
  await app.press("id:undo");
  await app.waitFor("Chưa có bản nghe thử cho r9");
  expect(requests()[1]).toEqual({revision:8,trackId:key.id,changes:{startFrame:120_000,trimInFrame:0,trimOutFrame:0}});
  expect(app.enabled("id:undo")).toBe(false);
  await app.press("id:redo");
  await app.waitFor("Chưa có bản nghe thử cho r10");
  expect(requests()[2]).toEqual({revision:9,trackId:key.id,changes:after});
  expect(app.enabled("id:redo")).toBe(false);
});

test("right handle: 96 kHz export epoch; one edit for a free drag with no placement or fade changes",async()=>{
  const source={...row,sourceFrames:480_000,sourceSampleRate:96_000,convertedFrames:240_000};
  const result={...state,report:{...report,tracks:[source]},exportPath:"Exports/demo.wav",exportId:"a".repeat(32)};
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":{body:result},
    "POST */api/mix":q=>({body:{...state,revision:8,project:{...project,
      tracks:[{...key,...JSON.parse(q.body!).changes},piano]}}})
  }});
  await app.waitFor("id:edge-right-keys");
  expect(app.shows("id:edge-right-piano")).toBe(false);
  const w=app.layout("id:region-keys")!.width;
  expect(app.layout("id:edge-right-keys")?.clipped).toBe(false);
  expect(app.layout("id:edge-left-keys")?.clipped).toBe(false);
  await app.dragAndHold("id:edge-right-keys",{x:-64});
  expect(app.shows("id:ghost-keys")).toBe(true);
  expect(app.texts().some(t=>t.startsWith("Mép phải · ") && t.endsWith("Tự do"))).toBe(true);
  expect(app.requests().length).toBe(1);
  await app.drop();
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.requests().map(r=>r.method)).toEqual(["GET","GET","POST"]);
  expect(JSON.parse(app.requests()[2].body!)).toEqual({revision:7,trackId:"keys",
    changes:{trimInFrame:0,trimOutFrame:240_000+Math.round(-64*480_000/w)}});
  expect(app.shows("2,50 s")).toBe(true);
  expect(app.shows("id:fade-active")).toBe(true);
  expect(app.shows("id:trim-indicator")).toBe(true);
  expect(app.enabled("id:undo")).toBe(true);
  expect(app.shows("id:edge-left-keys")).toBe(false);
});

test("handles only on selected valid clips: true end exactly on the song edge vs an overrun",async()=>{
  let data:object=rendered;
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":()=>({body:data})}});
  const left="id:edge-left-keys", right="id:edge-right-keys";
  const sync=async(body:object)=>{
    data=body;
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  await app.waitFor(right);
  await app.press("id:select-piano");
  expect(app.shows(left)).toBe(false);
  expect(app.shows(right)).toBe(false);
  await app.press("id:region-keys");
  expect(app.shows(right)).toBe(true);
  const edge={...row,sourceFrames:360_000,placedFrames:360_000,paddedFrames:120_000};
  await sync({...rendered,report:{...report,tracks:[edge]}});
  expect(app.shows(right)).toBe(true);
  await sync({...rendered,report:{...report,tracks:[{...edge,sourceFrames:360_001}]}});
  expect(app.shows(left)).toBe(true);
  expect(app.shows(right)).toBe(false);
  expect(app.shows("id:clip-warning")).toBe(true);
  for(const bad of [
    state,{...state,exportPath:"Exports/old.wav",report},{...state,report,previewUrl:previewUrl.replace("r7","r9")},
    {...rendered,job:{kind:"preview",state:"running",message:""}},
    {...rendered,report:{...report,tracks:[{...row,sourceFrames:undefined}]}},
    {...rendered,report:{...report,tracks:[{...row,sourceSampleRate:44_100}]}},
    {...rendered,report:{...report,tracks:[{...row,sourceFrames:800,placedFrames:800,paddedFrames:479_200}]}}
  ]) {
    await sync(bad);
    expect(app.shows(left)).toBe(false);
    expect(app.shows(right)).toBe(false);
  }
  await sync(rendered);
  await app.waitFor(right);
  await app.press("id:wav-trim");
  await app.type("id:trim-out","3,1");
  expect(app.shows(left)).toBe(false);
  expect(app.shows(right)).toBe(false);
  await app.press("id:trim-cancel");
  expect(app.shows(left)).toBe(true);
  expect(app.shows(right)).toBe(true);
  expect(app.requests().every(r=>r.method==="GET")).toBe(true);
});

test("trim cancellation: vertical, small movement, resize, pinch and return to origin send no command",async()=>{
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":{body:rendered}}});
  const target="id:edge-left-keys";
  await app.waitFor(target);
  await app.drag(target,{x:2});
  await app.drag(target,{x:8,y:27});
  await app.drag(target,{x:-30}); // Already at the start of this source.
  expect(app.requests().length).toBe(1);
  for(const action of ["cancel","resize","pinch","return"]) {
    await app.touch([{id:1,actions:[{type:"down",target,position:{x:4,y:24}},
      {type:"move",position:{x:40,y:24}}]}]);
    expect(app.shows("id:ghost-keys")).toBe(true);
    if(action==="cancel") await app.touch([{id:1,actions:[{type:"cancel"}]}]);
    else {
      if(action==="resize") {
        await app.setViewport(1440,960);
        await app.setViewport(1024,660);
      } else if(action==="pinch") {
        await app.touch([{id:2,actions:[{type:"down",target:"id:region-piano"},{type:"up"}]}]);
      } else {
        await app.touch([{id:1,actions:[{type:"move",position:{x:4,y:24}}]}]);
      }
      await app.touch([{id:1,actions:[{type:"up"}]}]);
    }
    expect(app.shows("id:ghost-keys")).toBe(false);
    expect(app.enabled("id:play")).toBe(true);
  }
  expect(app.requests().every(r=>r.method==="GET")).toBe(true);
  expect(app.enabled("id:undo")).toBe(false);
});

test("trim release: same-revision replacement, missing report, superseded preview or changed revision abort before POST",async()=>{
  for(const stale of [state,{...rendered,report:null},{...rendered,previewUrl:previewUrl.replace("aaaa","cccc")},
    {...rendered,revision:8},{...rendered,report:{...report,tracks:[{...row,peakDb:-20}]}}]) {
    let changed=false;
    const app=await open("./main.tsx",{...small,network:{
      "GET */api/state":()=>({body:changed?stale:rendered})
    }});
    await app.waitFor("id:edge-right-keys");
    await app.dragAndHold("id:edge-right-keys",{x:-45});
    expect(app.shows("id:ghost-keys")).toBe(true);
    changed=true;
    await app.drop();
    await app.waitFor("Bản dựng hoặc vùng chọn đã thay đổi. Dựng thử lại trước khi cắt.");
    expect(app.requests().map(r=>r.method)).toEqual(["GET","GET"]);
    expect(app.shows("id:ghost-keys")).toBe(false);
    expect(app.enabled("id:undo")).toBe(false);
  }
});

test("trim: changing layout during the release check or failing that check never submits an edit",async()=>{
  for(const offline of [false,true]) {
    let read=0;
    const app=await open("./main.tsx",{...small,network:{
      "GET */api/state":()=>++read===1?{body:rendered}:offline?{error:"offline"}:{body:rendered,delay:500}
    }});
    await app.waitFor("id:edge-right-keys");
    await app.drag("id:edge-right-keys",{x:-25});
    if(!offline) {
      await app.setViewport(1440,960);
      await app.waitFor("Bản dựng hoặc vùng chọn đã thay đổi. Dựng thử lại trước khi cắt.");
    } else {
      await app.waitUntil(()=>app.enabled("id:refresh"));
      expect(app.enabled("id:play")).toBe(false);
    }
    expect(app.requests().map(r=>r.method)).toEqual(["GET","GET"]);
    expect(app.enabled("id:undo")).toBe(false);
  }
});

test("trim: distinguish a lane switch during the final GET from actual receipt loss",async()=>{
  const other:Track={...key,id:"piano",name:"Piano",file:"Inputs/Piano.wav"};
  const st={...rendered,project:{...project,tracks:[key,other]},report:{...report,tracks:[row,{...row,id:"piano"}]}};
  const cancelled="Đã hủy thao tác cắt vì đổi kênh. Kéo lại tay nắm để cắt.";
  const stale="Bản dựng hoặc vùng chọn đã thay đổi. Dựng thử lại trước khi cắt.";
  for(const lost of [false,true]) {
    let count=0;
    const app=await open("./main.tsx",{...small,network:{
      "GET */api/state":()=>++count===1?{body:st}:
        {body:lost?{...st,previewUrl:null,report:null}:st,delay:500},
      "POST */api/mix":q=>{
        const {changes}=JSON.parse(q.body!);
        return {body:{...st,revision:8,previewUrl:null,report:null,
          project:{...st.project,tracks:[key,{...other,...changes}]}}};
      }
    }});
    await app.waitFor("id:edge-right-keys");
    await app.drag("id:edge-right-keys",{x:-42});
    await app.press("id:select-piano");
    await app.waitFor(lost?stale:cancelled);
    expect(app.shows(lost?cancelled:stale)).toBe(false);
    expect(app.enabled("id:play")).toBe(!lost);
    expect(app.shows("id:edge-right-piano")).toBe(!lost);
    expect(app.enabled("id:undo")).toBe(false);
    expect(app.requests().map(q=>q.method)).toEqual(["GET","GET"]);
    if(!lost) {
      await app.drag("id:edge-right-piano",{x:-36});
      await app.waitFor("Chưa có bản nghe thử cho r8");
      expect(app.shows(cancelled)).toBe(false);
      expect(app.requests().map(q=>q.method)).toEqual(["GET","GET","GET","POST"]);
      expect(JSON.parse(app.requests()[3].body!).trackId).toBe("piano");
    }
  }
});

test("trim: a conflict after the release check refreshes once and does not replay the edit",async()=>{
  let external=false;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:!external?rendered:{...state,revision:8,
      project:{...project,tracks:[{...key,startFrame:48_000},piano]}}}),
    "POST */api/mix":()=>{external=true;return {status:409};}
  }});
  await app.waitFor("id:edge-right-keys");
  await app.drag("id:edge-right-keys",{x:-28});
  await app.waitFor("Dự án đã thay đổi hoặc đang bận. Kiểm tra rồi thử lại.");
  expect(app.requests().map(r=>r.method)).toEqual(["GET","GET","POST","GET"]);
  expect(app.shows("1,00 s")).toBe(true);
  expect(app.shows("id:edge-right-keys")).toBe(false);
  expect(app.enabled("id:undo")).toBe(false);
});
