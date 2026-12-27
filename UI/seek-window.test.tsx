import { expect, open, test, type OpenOptions } from "nsh/test";
import { bridgePort } from "./connection";
import type { Track, Report } from "./session";

const opts:OpenOptions={platform:"linux",width:1024,height:660,colorScheme:"dark"};
const key:Track={id:"keys",name:"Keys",instrument:"wav",file:"Inputs/Keys.wav",startFrame:162081,
  mute:false,solo:false,pan:0,gainDb:-3,lowDb:0,highDb:0,send:0};
const project={name:"Cue",bars:4,bpm:96,masterDb:-3,tracks:[key]};
const report:Report={frames:480000,duration:10,sampleRate:48000,channels:2,bits:24,peakDb:-16,
  peaks:Array(96).fill(.25),clippedSamples:0,reductionDb:0,overSamples:0,
  tracks:[{id:"keys",startFrame:162081,active:true,sourceFrames:9600,placedFrames:9600,paddedFrames:470400,peakDb:-14}]};
const previewUrl="http://127.0.0.1:"+bridgePort+"/media/Stillmix-preview-r7-aaaaaaaaaaaa.wav?token="+"b".repeat(64);
const previewId="c".repeat(32);
const state={revision:7,project,inputs:["Keys.wav"],job:{state:"idle",kind:null,message:""},
  report,previewUrl,rangePreviewId:previewId,rangeExportAvailable:true,exportPath:null};
const cue="id:seek-window", zoom="id:zoom-clip", start=151881;
const launch=(patch:object={})=>open("./main.tsx",{...opts,network:{"GET */api/state":{body:{...state,...patch}}}});

test("whole song has no cue; an exact sample request on a stopped preview never auto-plays and follows the current pan",async()=>{
  const app=await launch();
  await app.waitFor(zoom);
  expect(app.shows(cue)).toBe(false);
  expect(app.shows("Lặp cả bài")).toBe(true);
  await app.press(zoom);
  expect(app.shows("16×")).toBe(true);
  expect(app.shows("Mẫu [151881, 181881)")).toBe(true);
  expect(app.accessibility(cue)?.label).toContain("00:03,164, mẫu 151881");
  await app.press(cue);
  await app.waitUntil(()=>app.audio().some(a=>a.command==="seek"));
  const seeks=()=>app.audio().filter(a=>a.command==="seek");
  expect(seeks().length).toBe(1);
  expect(Math.abs(seeks()[0].position!*48000-start)).toBeLessThan(.001);
  expect(app.shows("00:03 / 00:10")).toBe(true);
  expect(app.shows("Phát")).toBe(true);
  expect(app.shows("Mẫu [151881, 181881)")).toBe(true);
  await app.press("id:pan-right");
  expect(app.accessibility(cue)?.label).toContain("00:03,476, mẫu 166881");
  expect(seeks().length).toBe(1);
  await app.press(cue);
  await app.waitUntil(()=>seeks().length===2);
  expect(Math.abs(seeks()[1].position!*48000-(start+15000))).toBeLessThan(.001);
  await app.press("id:zoom-all");
  expect(app.shows(cue)).toBe(false);
  expect(app.audio().some(a=>a.command==="resume")).toBe(false);
  expect(app.requests().map(q=>q.method)).toEqual(["GET","GET","GET"]);
});

test("playing and paused: one cue each, no player recreation, no toggle, no loop-range emulation",async()=>{
  const app=await launch();
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press("id:loop");
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  await app.press("id:ruler",{position:{x:320,y:12}});
  const calls=app.audio().length;
  await app.press(cue);
  await app.waitUntil(()=>app.audio().length>calls);
  expect(app.audio().slice(calls).map(x=>x.command)).toEqual(["seek"]);
  expect(Math.round(app.audio().at(-1)!.position!*48000)).toBe(start);
  expect(app.shows("Tạm dừng")).toBe(true);
  expect(app.accessibility("id:loop")?.selected).toBe(true);
  await app.press("id:zoom-player");
  expect(app.shows("Mẫu [136881, 166881)")).toBe(true);
  await app.press("id:play");
  await app.waitFor("Phát");
  await app.press(cue);
  await app.waitUntil(()=>app.audio().at(-1)?.command==="seek");
  expect(Math.round(app.audio().at(-1)!.position!*48000)).toBe(136881);
  expect(app.audio().slice(calls).map(a=>a.command)).toEqual(["seek","pause","seek"]);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
});

test("cancel on identity/revision/preview change, not merely duration; busy and unverified sources cannot cue",async()=>{
  for(const changed of [{previewUrl:null,report:null},{revision:8},
    {rangePreviewId:"d".repeat(32)},{previewUrl:previewUrl.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")},
    {report:{...report,bits:16}},{job:{state:"running",kind:"export",message:""}}]) {
    let checks=0;
    const app=await open("./main.tsx",{...opts,network:{
      "GET */api/state":()=>({body:++checks===1?state:{...state,...changed}})
    }});
    await app.waitFor(zoom);
    await app.press(zoom);
    await app.press(cue);
    await app.waitUntil(()=>checks>1 && app.enabled("id:refresh"));
    expect(app.audio()).toEqual([]);
    expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  }
  for(const invalid of [{rangePreviewId:null},{previewUrl:null},{report:null},{rangeExportAvailable:false}]) {
    const app=await launch(invalid);
    await app.waitFor(zoom); await app.press("id:zoom-in");
    expect(app.shows(cue) && app.enabled(cue)).toBe(false);
    expect(app.audio()).toEqual([]);
  }
});

test("pan and restore, leave the timeline or stop while rechecking: no late seek",async()=>{
  for(const key of ["pan","nav-mix","stop"]) {
    let checks=0;
    const app=await open("./main.tsx",{...opts,network:{
      "GET */api/state":()=>({body:state,delay:++checks===1?0:500})
    }});
    await app.waitFor(zoom);
    await app.press(zoom);
    await app.press(cue);
    expect(app.enabled(cue)).toBe(false);
    if(key==="pan") {await app.press("id:pan-left");await app.press("id:pan-right");}
    else await app.press("id:"+key);
    await app.waitUntil(()=>app.enabled("id:refresh"));
    expect(app.audio()).toEqual([]);
    expect(app.requests().map(q=>q.method)).toEqual(["GET","GET"]);
  }
});

// Delay only the explicit third state read. The fake clock keeps the
// ordinary playback poll out of this ordering test.
async function heldRulerRead(reply:{status?:number;body:object}={body:state},button:string=cue) {
  let reads=0;
  const app=await open("./main.tsx",{...opts,clock:{},network:{
    "GET */api/state":()=>++reads===3?{...reply,delay:1500}:{body:state}
  }});
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  expect(reads).toBe(2);
  const frames="Mẫu [151881, 181881)";
  expect(app.shows(frames)).toBe(true);
  const firstCall=app.audio().length;
  const audio=()=>app.audio().slice(firstCall);
  const requestTrace=()=>app.requests().map(q=>[q.method,q.url.endsWith("/api/state")]);
  await app.press(button);
  await app.waitUntil(()=>reads===3 && !app.enabled("id:refresh"));
  const click=async(ratio:number)=>{
    const ruler=app.layout("id:ruler")!;
    const x=Math.floor(ruler.width*ratio);
    expect(x>0 && x<ruler.width).toBe(true);
    await app.press("id:ruler",{position:{x,y:12}});
    // Compute independently from measured width and the known sample window.
    return 151_881+Math.floor(x*30_000/ruler.width);
  };
  const a=await click(.28), b=await click(.79);
  expect(a>start && b>a && b<181_881).toBe(true);
  expect(app.enabled("id:refresh")).toBe(false);
  expect(audio()).toEqual([]);
  const finish=async()=>{
    await app.clock!.fastForward(1500);
    await app.waitUntil(()=>app.enabled("id:refresh"));
    await app.clock!.fastForward(1);
  };
  return {app,a,b,click,frames,audio,requestTrace,finish};
}

test("a live window cue seeks only to the latest ruler click after checking the preview",async()=>{
  const {app,a,b,click,frames,audio,requestTrace,finish}=await heldRulerRead();
  await finish();
  await app.waitUntil(()=>audio().some(q=>q.command==="seek"));
  expect(audio().map(q=>q.command)).toEqual(["seek"]);
  expect(Math.round(audio()[0].position!*48_000)).toBe(b);
  expect(app.shows("Tạm dừng")).toBe(true);
  expect(app.shows(frames)).toBe(true);
  await app.press("id:nav-mix");
  await app.press("id:nav-arrange");
  expect(app.shows(frames)).toBe(true);
  expect(audio().map(q=>q.command)).toEqual(["seek"]);
  expect(await click(.28)).toBe(a);
  await app.waitUntil(()=>audio().length===2);
  expect(audio().map(q=>q.command)).toEqual(["seek","seek"]);
  expect(Math.round(audio()[1].position!*48_000)).toBe(a);
  expect(app.enabled("id:undo")).toBe(false);
  expect(requestTrace()).toEqual([["GET",true],["GET",true],["GET",true]]);
});

test("pending ruler replacement is scoped to the cue, the original visit and the verified preview",async()=>{
  for(const mode of ["refresh","pause","stop","leave-return","pan-restore","revision","id","url","failed"] as const) {
    const reply=mode==="revision"?{body:{...state,revision:8}}:
      mode==="id"?{body:{...state,rangePreviewId:"d".repeat(32)}}:
      mode==="url"?{body:{...state,previewUrl:previewUrl.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")}}:
      mode==="failed"?{status:503,body:{error:"No reply"}}:{body:state};
    const {app,click,frames,audio,requestTrace,finish}=await heldRulerRead(reply,mode==="refresh"?"id:refresh":cue);
    if(mode==="pause") await app.press("id:play");
    if(mode==="stop") await app.press("id:stop");
    if(mode==="leave-return") {
      await app.press("id:nav-mix");
      await app.press("id:nav-arrange");
      await app.waitFor("id:ruler");
      expect(app.shows(frames)).toBe(true);
      await click(.79);
    }
    if(mode==="pan-restore") {
      await app.press("id:pan-left");
      await app.press("id:pan-right");
      expect(app.shows(frames)).toBe(true);
      await click(.79);
    }
    expect(app.enabled("id:refresh")).toBe(false);
    await finish();
    expect(audio().map(q=>q.command)).toEqual(mode==="pause"?["pause"]:
      mode==="stop" || mode==="revision" || mode==="url" || mode==="failed"?["close"]:[]);
    expect(requestTrace()).toEqual([["GET",true],["GET",true],["GET",true]]);
  }
});

test("compact and wide: maximum bar/tempo settings while playing; cue, overview, zoom and full-song loop stay distinct",async()=>{
  const total=3686400;
  const app=await launch({project:{...project,bpm:200,bars:64},report:{...report,frames:total,duration:total/48000,
    tracks:[{...report.tracks[0],paddedFrames:total-9600}]}});
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press("id:loop");
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  for(const [width,height] of [[1024,660],[1440,960]]) {
    await app.setViewport(width,height);
    for(const name of [cue,"id:cue-time","id:clock","id:play","id:loop","id:inspector","id:bars-edit","id:overview-mix","id:export-range","id:zoom-all","id:zoom-range"]) {
      const a=app.layout(name)!;
      if(name==="id:inspector") expect(a.x+a.width<=width-10).toBe(true);
      expect(a.clipped).toBe(false);
      expect(a.x+a.width<=width && a.y+a.height<=height).toBe(true);
    }
    const b=app.layout(cue)!, mix=app.layout("id:overview-mix")!;
    expect(mix.y+mix.height<=b.y).toBe(true);
    expect(b.x+b.width<=app.layout("id:overview")!.x).toBe(true);
    expect(app.layout("id:overview")!.width).toBe(app.layout("id:ruler")!.width);
  }
});

test("seeking does not change the subsequently submitted export boundaries",async()=>{
  const app=await open("./main.tsx",{...opts,network:{"GET */api/state":{body:state},
    "POST */api/export-range":{body:{...state,job:{kind:"export-range",state:"done",message:""},
      rangeExport:{path:"/Test/Exports/Slice.wav",startFrame:start,endFrame:start+30000,previewId}}}
  }});
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press(cue);
  await app.waitUntil(()=>app.enabled("id:export-range"));
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  await app.press("id:export-range");
  await app.waitFor("id:view-output");
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,previewId,startFrame:start,endFrame:start+30000}
  ]);
  expect(app.audio().filter(q=>q.command==="seek").length).toBe(1);
});

test("editing a bar count: tab or repeated typing remains local; no implicit cue or playback",async()=>{
  const app=await launch();
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press("id:bars-edit");
  await app.clear("id:bars-input");
  await app.type("id:bars-input","33");
  expect(app.value("id:bars-input")).toBe("33");
  await app.keyboard.press("tab");
  await app.keyboard.press("shift+tab");
  expect(app.value("id:bars-input")).toBe("33");
  expect(app.enabled("id:bars-apply")).toBe(true);
  await app.press("id:bars-cancel");
  expect(app.shows("4 ô nhịp")).toBe(true);
  expect(app.requests().map(q=>q.method)).toEqual(["GET"]);
  expect(app.audio()).toEqual([]);
});

test("return through either Mixer entrance: keep the exact sample window, the new channel and running or paused transport",async()=>{
  const piano={...key,id:"piano",name:"Piano",instrument:"piano",file:undefined,startFrame:undefined};
  const app=await launch({project:{...project,tracks:[key,piano]}});
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press("id:ruler",{position:{x:160,y:12}});
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  const calls=app.audio().length;
  await app.press("id:nav-mix");
  await app.press("id:select-piano");
  await app.press("id:nav-arrange");
  expect(app.accessibility("id:region-piano")?.selected).toBe(true);
  expect(app.shows("16×")).toBe(true);
  expect(app.shows("Mẫu [151881, 181881)")).toBe(true);
  expect(app.accessibility(cue)?.label).toContain("mẫu 151881");
  expect(app.enabled("id:export-range")).toBe(true);
  expect(app.shows("Tạm dừng")).toBe(true);
  expect(app.audio().length).toBe(calls);
  await app.press("id:play");
  await app.waitFor("Phát");
  await app.press("id:pan-right");
  await app.press("id:overview-mix");
  await app.press("id:nav-arrange");
  expect(app.audio().slice(calls).map(c=>c.command)).toEqual(["pause"]);
  expect(app.shows("Mẫu [166881, 196881)")).toBe(true);
  expect(app.shows("00:03 / 00:10")).toBe(true);
  expect(app.shows("Phát")).toBe(true);
  await app.press("id:zoom-all");
  await app.press("id:nav-mix");
  await app.press("id:nav-arrange");
  expect(app.shows("1×")).toBe(true);
  expect(app.shows(cue)).toBe(false);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
});

test("while Mixer is open reset on a new project or changed grid, including identical total frames; old clips confer no media access",async()=>{
  for(const changed of [{bpm:120},{bars:1},{bars:5,bpm:120},{name:"Another"},
     {tracks:[{...key,id:"replacement"}]}]) {
    let data:object=state;
    const app=await open("./main.tsx",{...opts,network:{"GET */api/state":()=>({body:data})}});
    await app.waitFor(zoom);
    await app.press(zoom);
    await app.press("id:nav-mix");
    data={...state,revision:8,project:{...project,...changed},previewUrl:null,report:null,rangePreviewId:null};
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
    await app.press("id:nav-arrange");
    expect(app.shows("1×")).toBe(true);
    expect(app.shows("id:zoom-range")).toBe(false);
    expect(app.enabled("id:pan-right")).toBe(false);
    expect(app.enabled("id:play")).toBe(false);
    expect(app.shows(cue)).toBe(false);
    expect(app.shows("id:export-range")).toBe(false);
    expect(app.requests().every(q=>q.method==="GET")).toBe(true);
    expect(app.audio()).toEqual([]);
  }
});

test("matching clock survives a gain change without reviving a preview, and leaving the editor clears the remembered window",async()=>{
  let data:object=state;
  const app=await open("./main.tsx",{...opts,network:{"GET */api/state":()=>({body:data})}});
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press("id:nav-mix");
  data={...state,revision:8,project:{...project,masterDb:-6},previewUrl:null,rangePreviewId:null,report:null};
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:refresh"));
  await app.press("id:nav-arrange");
  expect(app.shows("16×")).toBe(true);
  expect(app.shows("00:03,164 – 00:03,789")).toBe(true);
  expect(app.enabled("id:play")).toBe(false);
  expect(app.shows(cue)).toBe(false);
  expect(app.shows("id:export-range")).toBe(false);
  await app.press("id:nav-mix");
  await app.press("id:nav-sources");
  await app.press("id:nav-arrange");
  expect(app.shows("1×")).toBe(true);
  expect(app.audio()).toEqual([]);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("transport clock follows one real cue or ruler seek at a rounded bar boundary without writing",async()=>{
  // 64-bar projects. Keep all playback checks within NSH's one-minute headless player.
  for(const [bpm,bar,tick,windowFrames] of [
    [191,48,2_834_764,30_157],[181,43,2_673_149,31_823],[199,49,2_778_693,28_945],
    [96,20,2_280_000,30_000],[120,24,2_208_000,24_000]
  ]) {
    const frames=Math.round(48_000*240*64/bpm);
    const startFrame=tick+Math.floor((windowFrames-9600)/2);
    const body={...state,project:{...project,bars:64,bpm,tracks:[{...key,startFrame}]},
      report:{...report,frames,duration:frames/48000,tracks:[{...report.tracks[0],startFrame,paddedFrames:frames-9600}]}};
    const app=await open("./main.tsx",{...opts,clock:{},network:{"GET */api/state":{body}}});
    await app.waitFor(zoom);
    await app.waitUntil(()=>app.enabled("id:play"));
    await app.press(zoom);
    const range="Mẫu ["+tick+", "+(tick+windowFrames)+")";
    expect(app.accessibility("id:range-frames")?.name).toBe(range);
    expect(app.audio()).toEqual([]);
    await app.press(cue);
    await app.waitUntil(()=>app.audio().some(c=>c.command==="seek"));
    const verify=()=>{
      expect(Math.abs(app.audio().at(-1)!.position!*48000-tick)).toBeLessThan(.001);
      expect(app.texts()).toContain(bar+" : 1");
      expect(app.accessibility("id:range-frames")?.name).toBe(range);
    };
    verify();
    await app.press("id:ruler",{position:{x:0,y:12}});
    verify();
    expect(app.audio().map(c=>c.command)).toEqual(["open","seek","seek"]);
    expect(app.requests().map(q=>q.method)).toEqual(["GET","GET"]);
  }
});

test("ruler owns no audio: a pre-cued player survives Timeline and Mixer, until Stop or leaving the workspace",async()=>{
  const app=await launch();
  await app.waitFor("id:ruler");
  await app.press("id:ruler");
  await app.waitUntil(()=>app.audio().some(a=>a.command==="seek"));
  expect(app.audio().filter(a=>a.command==="open").length).toBe(1);
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  await app.press("id:loop");
  const before=app.audio().length;
  await app.press("id:nav-mix");
  await app.press("id:nav-arrange");
  await app.press("id:zoom-in");
  expect(app.audio().slice(before)).toEqual([]);
  expect(app.shows("Tạm dừng")).toBe(true);
  expect(app.accessibility("id:loop")?.selected).toBe(true);
  await app.press("id:stop");
  await app.waitUntil(()=>app.audio().at(-1)?.command==="close");
  expect(app.shows("00:00 / 00:10")).toBe(true);
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  expect(app.audio().filter(a=>a.command==="open").length).toBe(2);
  await app.press("id:nav-output");
  await app.waitUntil(()=>app.audio().filter(a=>a.command==="close").length===2);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
});

const clipCue="id:seek-clip-start";
const trimmed:Track={...key,name:"Jazz",trimInFrame:17,trimOutFrame:9617};
const alternate:Track={...key,id:"other",name:"Jazz",file:"Inputs/Other.wav",startFrame:9001};
const clipState={...state,project:{...project,tracks:[alternate,trimmed]},inputs:["Other.wav","Keys.wav"],
  report:{...report,tracks:[
    {...report.tracks[0],id:"other",startFrame:9001},
    {...report.tracks[0],sourceFrames:9700,trimInFrame:17,trimOutFrame:9617}
  ]}};
const cueSelect=async(app:Awaited<ReturnType<typeof open>>)=>{
  await app.waitFor("id:select-keys");
  await app.press("id:select-keys");
  await app.scroll("id:inspector-scroll",1400);
  await app.waitFor(clipCue);
};

test("selected trimmed WAV: exact clip start is independent of the viewport and source trim; compact/wide fit and no autoplay",async()=>{
  const app=await open("./main.tsx",{...opts,network:{"GET */api/state":{body:clipState}}});
  await cueSelect(app);
  expect(app.accessibility(clipCue)?.label).toContain("Kênh 2 · Jazz, mẫu 162081");
  expect(app.shows(cue)).toBe(false);
  for(const [width,height] of [[1024,660],[1440,900]]) {
    await app.setViewport(width,height);
    if(app.layout(clipCue)?.clipped || app.layout("id:export-clip-range")?.clipped)
      await app.scroll("id:inspector-scroll",1400);
    const panel=app.layout("id:inspector-scroll")!;
    for(const id of [clipCue,"id:export-clip-range"]) {
      const a=app.layout(id)!;
      expect(a.clipped).toBe(false);
      expect(a.height).toBe(32);
      expect(a.x>=panel.x && a.x+a.width<=panel.x+panel.width).toBe(true);
    }
  }
  await app.press(clipCue);
  const seeks=()=>app.audio().filter(a=>a.command==="seek");
  await app.waitUntil(()=>seeks().length===1);
  expect(Math.round(seeks()[0].position!*48000)).toBe(162081);
  expect(app.shows("Phát")).toBe(true);
  expect(app.audio().some(a=>a.command==="resume")).toBe(false);
  await app.press(zoom);
  expect(app.shows("Mẫu [151881, 181881)")).toBe(true);
  await app.press(cue);
  await app.waitUntil(()=>seeks().length===2);
  expect(Math.round(seeks()[1].position!*48000)).toBe(151881);
  expect(app.audio().filter(a=>a.command==="open").length).toBe(1);
  expect(app.requests().map(q=>q.method)).toEqual(["GET","GET","GET"]);
});

test("clip cue while playing and while paused seeks once on existing player; loop and viewport unchanged",async()=>{
  const app=await open("./main.tsx",{...opts,network:{"GET */api/state":{body:clipState}}});
  await cueSelect(app); await app.press(zoom);
  await app.press("id:loop"); await app.press("id:play"); await app.waitFor("Tạm dừng");
  const before=app.audio().length;
  await app.press(clipCue); await app.waitUntil(()=>app.audio().length>before);
  expect(app.audio().slice(before).map(q=>q.command)).toEqual(["seek"]);
  expect(Math.round(app.audio().at(-1)!.position!*48000)).toBe(162081);
  expect(app.shows("Tạm dừng")).toBe(true);
  expect(app.accessibility("id:loop")?.selected).toBe(true);
  expect(app.shows("Mẫu [151881, 181881)")).toBe(true);
  await app.press("id:play");await app.waitFor("Phát");
  await app.press(clipCue);await app.waitUntil(()=>app.audio().length===before+3);
  expect(app.audio().slice(before).map(q=>q.command)).toEqual(["seek","pause","seek"]);
  expect(Math.round(app.audio().at(-1)!.position!*48000)).toBe(162081);
  expect(app.audio().filter(q=>q.command==="open").length).toBe(1);
  expect(app.shows("Phát")).toBe(true);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
});

test("pending selected clip cue never seeks a stale clip, visit, preview, or newer ruler/Stop intent",async()=>{
  for(const mode of ["select","select-return","leave-return","stop","ruler","revision","id","url","failed"] as const) {
    let reads=0;
    const reply=mode==="revision"?{body:{...clipState,revision:8}}:
      mode==="id"?{body:{...clipState,rangePreviewId:"d".repeat(32)}}:
      mode==="url"?{body:{...clipState,previewUrl:previewUrl.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")}}:
      mode==="failed"?{status:503,body:{error:"No reply"}}:{body:clipState};
    const app=await open("./main.tsx",{...opts,clock:{},network:{
      "GET */api/state":()=>++reads===2?{...reply,delay:1500}:{body:clipState}
    }});
    await cueSelect(app);await app.press(zoom);
    expect(app.accessibility(clipCue)?.label).toContain("Kênh 2 · Jazz");
    await app.press(clipCue);await app.waitUntil(()=>reads===2&&!app.enabled("id:refresh"));
    expect(app.enabled(clipCue)).toBe(false);
    if(mode==="select"||mode==="select-return") {
      await app.press("id:select-other");
      expect(app.accessibility(clipCue)?.label).toContain("Kênh 1 · Jazz, mẫu 9001");
      if(mode==="select-return") await app.press("id:select-keys");
    }
    if(mode==="leave-return") {
      await app.press("id:nav-mix");await app.press("id:nav-arrange");
      await app.waitFor("id:ruler");
    }
    if(mode==="stop") await app.press("id:stop");
    if(mode==="ruler") {
      const r=app.layout("id:ruler")!;
      await app.press("id:ruler",{position:{x:Math.floor(r.width*.7),y:12}});
    }
    expect(app.audio()).toEqual([]);
    await app.clock!.fastForward(1500);
    await app.waitUntil(()=>app.enabled("id:refresh"));
    await app.clock!.fastForward(1);
    expect(app.audio()).toEqual([]);
    expect(app.requests().map(q=>q.method)).toEqual(["GET","GET"]);
  }
});

const alignedFull:Track={...key,id:"full",name:"Jazz",file:"Inputs/Full.wav",startFrame:0};
const alignedShort:Track={...alignedFull,id:"short",file:"Inputs/Short.wav"};
const aligned={...state,project:{...project,tracks:[alignedFull,alignedShort]},inputs:["Full.wav","Short.wav"],report:{...report,tracks:[
  {id:"full",peakDb:-14,active:true,sourceFrames:480000,paddedFrames:0},
  {id:"short",peakDb:-15,active:true,sourceFrames:479999,paddedFrames:1}
]}};
const fullSelect=async(app:Awaited<ReturnType<typeof open>>)=>{
  await app.waitFor("id:select-full");await app.press("id:select-full");
  await app.scroll("id:inspector-scroll",1400);await app.waitFor(clipCue);
};
test("aligned full WAV and one-short WAV: exact start cue separate from the stricter excerpt, compact/wide and transport",async()=>{
  const app=await open("./main.tsx",{...opts,network:{"GET */api/state":{body:aligned}}});
  await fullSelect(app);
  expect(app.accessibility(clipCue)?.label).toContain("Kênh 1 · Jazz, mẫu 0.");
  expect(app.shows("id:export-clip-range")).toBe(false);expect(app.shows("id:clip-export-span")).toBe(false);
  expect(app.shows(cue)).toBe(false);
  for(const [width,height] of [[1024,660],[1440,900]]) {
    await app.setViewport(width,height);
    if(app.layout(clipCue)?.clipped) await app.scroll("id:inspector-scroll",1400);
    const panel=app.layout("id:inspector-scroll")!, a=app.layout(clipCue)!;
    expect(a.clipped).toBe(false);expect(a.height).toBe(32);
    expect(a.x>=panel.x && a.x+a.width<=panel.x+panel.width).toBe(true);
  }
  const seeks=()=>app.audio().filter(a=>a.command==="seek");
  await app.press(clipCue);await app.waitUntil(()=>seeks().length===1);
  expect(seeks()[0].position).toBe(0);
  expect(app.audio().filter(a=>a.command==="open").length).toBe(1);
  expect(app.audio().some(a=>a.command==="resume")).toBe(false);
  await app.press("id:zoom-in");await app.press("id:pan-right");await app.waitFor(cue);
  const windowLabel=app.accessibility(cue)?.label;
  expect(windowLabel).not.toContain("mẫu 0");
  await app.press("id:loop");await app.press("id:play");await app.waitFor("Tạm dừng");
  const before=app.audio().length;
  await app.press(clipCue);await app.waitUntil(()=>app.audio().length>before);
  expect(app.audio().slice(before).map(a=>a.command)).toEqual(["seek"]);
  expect(app.audio().at(-1)?.position).toBe(0);
  expect(app.shows("Tạm dừng")).toBe(true);expect(app.accessibility("id:loop")?.selected).toBe(true);
  expect(app.accessibility(cue)?.label).toBe(windowLabel);
  await app.press("id:play");await app.waitFor("Phát");
  await app.press("id:select-short");await app.scroll("id:inspector-scroll",1400);
  await app.waitFor("id:export-clip-range");
  expect(app.accessibility(clipCue)?.label).toContain("Kênh 2 · Jazz, mẫu 0.");
  expect(app.accessibility("id:export-clip-range")?.label).toContain("từ mẫu 0 đến trước mẫu 479999");
  await app.press(clipCue);await app.waitUntil(()=>seeks().length===3);
  expect(app.audio().slice(before).map(a=>a.command)).toEqual(["seek","pause","seek"]);
  expect(seeks().at(-1)?.position).toBe(0);
  expect(app.audio().filter(a=>a.command==="open").length).toBe(1);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
});
test("full-length cue readback still rejects stale selected visit, source, preview, revision and transport",async()=>{
  for(const mode of ["select","select-return","leave-return","stop","ruler","revision","id","url","source","span","failed"] as const) {
    let reads=0;
    const reply=mode==="revision"?{body:{...aligned,revision:8}}:
      mode==="id"?{body:{...aligned,rangePreviewId:"d".repeat(32)}}:
      mode==="url"?{body:{...aligned,previewUrl:previewUrl.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")}}:
      mode==="source"?{body:{...aligned,project:{...aligned.project,tracks:[{...alignedFull,file:"Inputs/Other.wav"},alignedShort]}}}:
      mode==="span"?{body:{...aligned,report:{...aligned.report,tracks:[{...aligned.report.tracks[0],sourceFrames:479999,paddedFrames:1},aligned.report.tracks[1]]}}}:
      mode==="failed"?{status:503,body:{error:"No reply"}}:{body:aligned};
    const app=await open("./main.tsx",{...opts,clock:{},network:{
      "GET */api/state":()=>++reads===2?{...reply,delay:1500}:{body:aligned}
    }});
    await fullSelect(app);expect(app.shows("id:export-clip-range")).toBe(false);
    await app.press(clipCue);await app.waitUntil(()=>reads===2&&!app.enabled("id:refresh"));
    expect(app.enabled(clipCue)).toBe(false);
    if(mode==="select"||mode==="select-return") {
      await app.press("id:select-short");
      expect(app.accessibility(clipCue)?.label).toContain("Kênh 2 · Jazz");
      if(mode==="select-return") await app.press("id:select-full");
    }
    if(mode==="leave-return") {
      await app.press("id:nav-mix");await app.press("id:nav-arrange");await app.waitFor("id:ruler");
    }
    if(mode==="stop") await app.press("id:stop");
    if(mode==="ruler") {
      const a=app.layout("id:ruler")!;await app.press("id:ruler",{position:{x:Math.floor(a.width*.65),y:12}});
    }
    expect(app.audio()).toEqual([]);
    await app.clock!.fastForward(1500);await app.waitUntil(()=>app.enabled("id:refresh"));
    await app.clock!.fastForward(1);
    expect(app.audio()).toEqual([]);
    expect(app.requests().map(q=>q.method)).toEqual(["GET","GET"]);
  }
});
