// This suite needs the actual Web host's hardware key-up dispatch.
import { expect, open, test, type OpenOptions } from "nsh/test";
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
const waveReport={frames:480_000,duration:10,sampleRate:48_000,channels:2,bits:24,peaks:Array(96).fill(.125),
  peakDb:-18,prePeakDb:-18,overSamples:0,clippedSamples:0,reductionDb:0,tracks:[]};
const waveUrl=(revision=7,token="b")=>host+"/media/Stillmix-preview-r"+revision+"-aaaaaaaaaaaa.wav?token="+token.repeat(64);
const compact:OpenOptions={platform:"web",width:1024,height:660,colorScheme:"dark"};
const arrangementState=()=>{
  const data=state();
  return {...data,project:{...data.project,name:"Fixture",tracks:data.project.tracks.map(t=>({
    ...t,name:t.id,gainDb:-4,pan:0,send:0
  }))}};
};

test("web: duplicate names identify exact channel for selection and gain in both views",async()=>{
  const data=arrangementState();
  data.project.tracks[0].name=data.project.tracks[1].name="Jazz";
  const writes:{trackId:string;revision:number;changes:{gainDb:number}}[]=[];
  const app=await open("./main.tsx",{...compact,platform:"web",network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":q=>{
      const command=JSON.parse(q.body!);
      writes.push(command);
      Object.assign(data.project.tracks.find(t=>t.id===command.trackId)!,command.changes);
      data.revision++;
      return {body:data};
    }
  }});
  await app.waitFor("id:select-guitar");
  for(const view of ["arrange","mix"]) {
    await app.press("id:nav-"+view);
    for(const [id,n,name] of [["guitar",1,"Jazz"],["piano",2,"Jazz"],["drums",3,"drums"]] as const) {
      expect(app.accessibility("id:select-"+id)?.name).toBe(`Chỉnh kênh ${n} · ${name}`);
      const gainName=`Âm lượng kênh ${n} · ${name}`;
      expect(app.accessibility("label:"+gainName)?.name).toBe(gainName);
      expect(app.accessibility("id:mute-"+id)?.name).toBe(`Tắt tiếng kênh ${n} · ${name}`);
      expect(app.accessibility("id:solo-"+id)?.name).toBe(`Solo kênh ${n} · ${name}`);
    }
    await app.press("label:Chỉnh kênh 1 · Jazz");
    expect(app.accessibility("id:select-guitar")?.selected).toBe(true);
    await app.press("label:Chỉnh kênh 2 · Jazz");
    expect(app.accessibility("id:select-piano")?.selected).toBe(true);
    expect(app.texts()).toContain("Kênh 2 · Jazz");
  }
  expect(writes).toEqual([]);
  for(let i=0;i<3;i++) await app.keyboard.press("tab");
  await app.keyboard.press("right");
  await app.waitFor("-3.5 dB");
  expect(writes).toEqual([{revision:7,trackId:"piano",changes:{gainDb:-3.5}}]);
  expect(data.project.tracks[0].gainDb).toBe(-4);
  expect(Number(app.accessibility("label:Âm lượng kênh 2 · Jazz")?.value)).toBe(-3.5);
});

test("web: keyboard gain serializes saves and never moves focus back after Tab",async()=>{
  const data=state(), edits:{revision:number;trackId:string;changes:{gainDb:number}}[]=[];
  data.project.tracks[1].name=data.project.tracks[0].name;
  data.project.tracks[1].gainDb=-6;
  const app=await open("./main.tsx",{...desktop,platform:"web",network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":q=>{
      const command=JSON.parse(q.body!);
      expect(command.revision).toBe(data.revision);
      edits.push(command);
      Object.assign(data.project.tracks.find(t=>t.id===command.trackId)!,command.changes);
      ++data.revision;
      return {body:data,delay:220};
    },
  }});
  await app.press("id:nav-mix");
  await app.press("id:select-guitar");
  for(let i=0;i<3;i++) await app.keyboard.press("tab");
  await app.keyboard.press("left");
  await app.waitFor("Đang đồng bộ…");
  expect(app.accessibility("label:Âm lượng kênh 1 · GUITAR · Đang lưu")?.name).toBe("Âm lượng kênh 1 · GUITAR · Đang lưu");
  await app.keyboard.press("left"); // no second write while pending
  await app.waitFor("-3.5 dB");
  await app.keyboard.press("left");
  await app.waitFor("-4.0 dB");
  await app.keyboard.press("left");
  await app.waitFor("Đang đồng bộ…");
  await app.keyboard.press("tab");
  await app.waitFor("-4.5 dB");
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("Kênh 2 · GUITAR");
  expect(edits.map(x=>[x.revision,x.trackId,x.changes.gainDb]))
    .toEqual([[7,"guitar",-3.5],[8,"guitar",-4],[9,"guitar",-4.5]]);
});

test("lost mix reply: hide previous output, leave no Undo, and verify once without replay",async()=>{
  const first={...state(),previewUrl:waveUrl(),rangePreviewId:"b".repeat(32),rangeExportAvailable:true,
    exportPath:"/Mix/Exports/Stillmix-export-r7-aaaaaaaaaaaa.wav",exportId:"a".repeat(32),report:waveReport,
    measurementAvailable:true,job:{state:"done",kind:"export",message:""}};
  const next={...first,revision:8,previewUrl:null,rangePreviewId:null,exportPath:null,exportId:null,report:null,
    job:{state:"idle",kind:null,message:""},project:state().project};
  let reads=0;
  const app=await open("./main.tsx",{...desktop,platform:"web",clock:{},network:{
    "GET */api/state":()=>{
      ++reads;
      if(reads===1) return {body:first};
      if(reads===2) return {status:503,body:{error:"RAW_READ"},delay:250};
      if(reads===3) return {status:409}; // A failed manual read must not send a second GET.
      return {body:next};
    },
    "POST */api/mix":q=>{
      const {revision,trackId,changes}=JSON.parse(q.body!);
      expect([revision,trackId,changes]).toEqual([7,"guitar",{gainDb:-2.5}]);
      next.project.tracks[0].gainDb=-2.5;
      return {error:"RAW_LOST_MIX"};
    }
  }});
  await app.waitFor("id:gain-guitar");
  await app.press("id:nav-mix");
  await app.press("id:select-guitar");
  for(let i=0;i<3;i++) await app.keyboard.press("tab");
  await app.keyboard.press("right");
  await app.waitFor("Chưa xác nhận được lần lưu. Đang đồng bộ dự án…");
  await app.press("id:nav-output");
  for(const id of ["export-path","copy","measure","sample-reduction"]) expect(app.shows("id:"+id)).toBe(false);
  expect(app.enabled("id:export")).toBe(false);
  await app.clock!.fastForward(6000);
  await app.waitFor("Chưa xác nhận được lần lưu. Nhấn Đồng bộ trước khi chỉnh tiếp.");
  expect(reads).toBe(2);
  await app.press("id:refresh");
  await app.waitFor("Chưa xác nhận được lần lưu. Nhấn Đồng bộ trước khi chỉnh tiếp.");
  expect(reads).toBe(3);
  await app.press("id:refresh");
  await app.waitFor("Đã đồng bộ. Kiểm tra thiết lập hiện tại trước khi chỉnh tiếp.");
  expect(app.shows("id:copy")).toBe(false);
  await app.press("id:nav-mix");
  expect(app.texts()).toContain("-2.5 dB");
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(false);
  expect(app.enabled("id:play")).toBe(false);
  expect(reads).toBe(4);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>q.url)).toEqual([host+"/api/mix"]);
});

test("web: history shortcuts undo and redo the confirmed channel, not the selected one",async()=>{
  for(const width of [1024,1440]) {
    const data=arrangementState();
    data.project.tracks[0].name=data.project.tracks[1].name="Jazz";
    const writes:{revision:number;trackId:string;changes:Record<string,unknown>}[]=[];
    const app=await open("./main.tsx",{...compact,width,network:{
      "GET */api/state":()=>({body:data}),
      "POST */api/mix":q=>{
        const command=JSON.parse(q.body!);
        expect(command.revision).toBe(data.revision);
        writes.push(command);
        Object.assign(data.project.tracks.find(t=>t.id===command.trackId)!,command.changes);
        data.revision++;
        return {body:data};
      }
    }});
    await app.waitFor("id:select-guitar");
    await app.press("id:nav-mix");
    await app.press("id:mute-piano");
    await app.waitFor("id:undo");
    expect(data.project.tracks[1].mute).toBe(true);
    await app.press("id:select-guitar");
    await app.keyboard.press("ctrl+z");
    expect(data.project.tracks[1].mute).toBe(false);
    expect(data.project.tracks[0].mute).toBe(false);
    expect(app.accessibility("id:undo")?.name).toContain("Ctrl+Z");
    expect(app.accessibility("id:redo")?.name).toContain("Ctrl+Shift+Z");
    await app.press("id:nav-arrange");
    await app.keyboard.press("ctrl+shift+z");
    expect(data.project.tracks[1].mute).toBe(true);
    expect(writes).toEqual([
      {revision:7,trackId:"piano",changes:{mute:true}},
      {revision:8,trackId:"piano",changes:{mute:false}},
      {revision:9,trackId:"piano",changes:{mute:true}}
    ]);
  }
});

test("web: shortcut leaves text editing and non-editing views alone, and history buttons still work",async()=>{
  const data=arrangementState(), writes:unknown[]=[];
  const app=await open("./main.tsx",{...compact,network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":q=>{
      const command=JSON.parse(q.body!);writes.push(command);
      expect(command.revision).toBe(data.revision);
      Object.assign(data.project.tracks.find(t=>t.id===command.trackId)!,command.changes);
      data.revision++;
      return {body:data};
    }
  }});
  await app.waitFor("id:select-guitar");
  await app.press("id:nav-mix");
  await app.press("id:mute-guitar");
  await app.press("id:rename-channel");
  await app.clear("id:rename-input");await app.type("id:rename-input","Nháp");
  await app.keyboard.press("ctrl+z");
  await app.keyboard.press("ctrl+shift+z");
  expect(writes.length).toBe(1);
  expect(data.project.tracks[0].name).toBe("guitar");
  expect(data.project.tracks[0].mute).toBe(true);
  await app.press("id:rename-cancel");
  await app.press("id:nav-sources");
  await app.keyboard.press("ctrl+z");
  await app.press("id:nav-output");
  await app.keyboard.press("ctrl+z");
  expect(writes.length).toBe(1);
  await app.press("id:nav-arrange");
  await app.press("id:undo");
  expect(data.project.tracks[0].mute).toBe(false);
  await app.press("id:redo");
  expect(data.project.tracks[0].mute).toBe(true);
  expect(writes).toEqual([
    {revision:7,trackId:"guitar",changes:{mute:true}},
    {revision:8,trackId:"guitar",changes:{mute:false}},
    {revision:9,trackId:"guitar",changes:{mute:true}}
  ]);
});

test("web: transport Escape cancels only a focused numeric draft without writing; blur and view ownership stay distinct",async()=>{
  for(const [width,height] of [[1024,660],[1440,900]]) {
    const data=arrangementState(), edits:unknown[]=[];
    const app=await open("./main.tsx",{...compact,width,height,network:{
      "GET */api/state":()=>({body:data}),
      "POST */api/mix":q=>{
        const command=JSON.parse(q.body!);edits.push(command);
        expect(command.revision).toBe(data.revision);
        Object.assign(data.project,command.changes);data.revision++;
        return {body:data};
      }
    }});
    await app.waitFor("id:select-guitar");
    for(const [field,value] of [["bpm","137"],["bars","3"]] as const) {
      await app.press("id:"+field+"-edit");await app.type("id:"+field+"-input",value);
      expect(app.enabled("id:"+field+"-apply")).toBe(true);
      for(const id of [field+"-input",field+"-hint",field+"-apply",field+"-cancel","play","clock","inspector"])
        expect(app.layout("id:"+id)?.clipped).toBe(false);
      await app.keyboard.press("escape");
      expect(app.shows("id:"+field+"-input")).toBe(false);expect(edits).toEqual([]);
      await app.press("id:"+field+"-edit");await app.type("id:"+field+"-input",value);
      await app.keyboard.press("tab");await app.keyboard.press("escape");
      expect(app.shows("id:"+field+"-input")).toBe(true);
      expect(app.enabled("id:"+field+"-apply")).toBe(true);
      await app.press("id:"+field+"-cancel");expect(app.shows("id:"+field+"-input")).toBe(false);
    }
    // Unmount a draft, then exercise the established independent gain editor.
    await app.press("id:bpm-edit");await app.type("id:bpm-input","137");
    await app.press("id:nav-output");await app.keyboard.press("escape");
    await app.press("id:nav-mix");expect(app.shows("id:bpm-input")).toBe(false);
    await app.press("id:gain-exact");await app.clear("id:gain-entry");await app.type("id:gain-entry","-4.2");
    await app.keyboard.press("escape");expect(app.shows("id:gain-entry")).toBe(false);
    expect(edits).toEqual([]);
    await app.press("id:bpm-edit");await app.type("id:bpm-input","137");await app.submit("id:bpm-input");
    await app.waitFor("137 BPM");await app.press("id:undo");await app.waitFor("96 BPM");
    await app.press("id:bars-edit");await app.type("id:bars-input","3");await app.submit("id:bars-input");
    await app.waitFor("3 ô nhịp");await app.press("id:undo");await app.waitFor("4 ô nhịp");
    expect(edits).toEqual([
      {revision:7,trackId:"master",changes:{bpm:137}},
      {revision:8,trackId:"master",changes:{bpm:96}},
      {revision:9,trackId:"master",changes:{bars:3}},
      {revision:10,trackId:"master",changes:{bars:4}}
    ]);
    expect(app.requests().filter(q=>q.method==="POST")).toHaveLength(4);
  }
});

test("web: channel rename Escape cancels only a focused name draft; blur, selection, view and ordinary save stay independent",async()=>{
  for(const [width,height] of [[1024,660],[1440,900]]) {
    const data=arrangementState(), edits:unknown[]=[];
    data.project.tracks[0].name=data.project.tracks[1].name="Jazz";
    const app=await open("./main.tsx",{...compact,width,height,network:{
      "GET */api/state":()=>({body:data}),
      "POST */api/mix":q=>{
        const command=JSON.parse(q.body!);edits.push(command);
        expect(command.revision).toBe(data.revision);
        Object.assign(data.project.tracks.find(t=>t.id===command.trackId)!,command.changes);
        data.revision++;return {body:data};
      }
    }});
    const input="id:rename-input", start=async(text:string)=>{
      await app.press("id:rename-channel");
      await app.clear(input);await app.type(input,text);
      expect(app.value(input)).toBe(text);
    };
    await app.waitFor("id:select-guitar");
    await app.press("id:nav-mix");await app.press("id:select-piano");
    await start("Jazz nháp");
    expect(app.layout(input)?.clipped).toBe(false);
    expect(app.layout("id:rename-cancel")?.clipped).toBe(false);
    await app.keyboard.press("escape");
    expect(app.shows(input)).toBe(false);
    await app.keyboard.press("escape");
    expect(edits).toEqual([]);
    await start("Jazz blur");
    await app.keyboard.press("tab");await app.keyboard.press("escape");
    expect(app.value(input)).toBe("Jazz blur");
    await app.press("id:rename-cancel");
    await start("Bỏ khi đổi kênh");
    await app.press("id:select-guitar");await app.press("id:select-piano");
    expect(app.shows(input)).toBe(false);
    await start("Bỏ khi đổi màn");
    await app.press("id:nav-arrange");await app.keyboard.press("escape");
    expect(app.shows(input)).toBe(false);
    await app.press("id:nav-mix");
    expect(edits).toEqual([]);
    await start("Jazz Tín");
    await app.submit(input);
    await app.waitUntil(()=>!app.shows(input));
    expect(data.project.tracks[0].name).toBe("Jazz");
    expect(data.project.tracks[1].name).toBe("Jazz Tín");
    await app.press("id:undo");
    expect(data.project.tracks[1].name).toBe("Jazz");
    expect(edits).toEqual([
      {revision:7,trackId:"piano",changes:{name:"Jazz Tín"}},
      {revision:8,trackId:"piano",changes:{name:"Jazz"}}
    ]);
  }
});
