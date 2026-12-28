import { expect, open, test, type OpenOptions } from "nsh/test";
import { bridgePort } from "./connection";
import type { Report, Track } from "./session";

const small:OpenOptions={platform:"linux",width:1024,height:660,colorScheme:"dark"};
const total=12_288_000, start=12_230_401, frames=9600;
const key:Track={id:"keys",name:"Keys",instrument:"wav",startFrame:start,file:"Inputs/Keys.wav",
  gainDb:-6,pan:0,lowDb:0,highDb:0,mute:false,solo:false,send:0};
const bass={...key,id:"bass",name:"Bass",instrument:"bass",startFrame:undefined,file:undefined};
const project={name:"Test",bars:64,bpm:60,masterDb:-3,tracks:[key,bass]};
const url="http://127.0.0.1:"+bridgePort+"/media/Stillmix-preview-r7-aaaaaaaaaaaa.wav?token="+"b".repeat(64);
const previewId="c".repeat(32), exportId="e".repeat(32), master="/Test/Exports/Master.wav";
const report:Report={frames:total,duration:256,sampleRate:48_000,channels:2,bits:24,peakDb:-17,
  overSamples:0,clippedSamples:0,peaks:Array(96).fill(.1),reductionDb:0,tracks:[{
    id:"keys",active:true,startFrame:start,sourceFrames:frames,placedFrames:frames,paddedFrames:total-frames,peakDb:-18}]};
const state={revision:7,inputs:["Keys.wav"],project,report,job:{state:"idle",kind:null,message:""},
  previewUrl:url,exportPath:master,exportId,measurementAvailable:true,
  measurement:{exportId,integratedLufs:-16,truePeakDbtp:-1.3},
  rangeExportAvailable:true,rangePreviewId:previewId,rangeExport:null};
const first=start+frames/2-24000, end=first+48000;
const body={revision:7,previewId,startFrame:first,endFrame:end};
const path="/Test/Exports/Stillmix-range-r7-"+first+"-"+end+"-0123456789ab.wav";
const result={path,previewId,startFrame:first,endFrame:end};
const job=(status:string,message="")=>({kind:"export-range",state:status,message});
const done={...state,job:job("done"),rangeExport:result};
const button="id:export-range", zoom="id:zoom-clip", saved="id:range-saved";
const exact="Mẫu [12211201, 12259201)";

test("only an explicit zoomed export: exact non-ms bounds and scope fit with all zoom controls",async()=>{
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":{body:state}}});
  await app.waitFor(zoom);
  expect(app.shows(button)).toBe(false);
  await app.press(zoom);
  expect(app.shows("256×")).toBe(true);
  expect(app.shows("04:14,400 – 04:15,400")).toBe(true);
  expect(app.shows(exact)).toBe(true);
  expect(app.shows("Xuất đoạn")).toBe(true);
  expect(app.shows("Bản phối")).toBe(true);
  expect(app.accessibility(button)?.label).toContain("Xuất đoạn WAV của bản phối");
  expect(app.accessibility(button)?.label).toContain("từ mẫu 12211201 đến trước mẫu 12259201");
  for(const [width,height] of [[1024,660],[1440,960]]) {
    await app.setViewport(width,height);
    const lane=app.layout("id:ruler")!, b=app.layout(button)!;
    for(const id of [zoom,"id:zoom-player","id:auto-follow","id:zoom-range","id:range-frames",button]) {
      const a=app.layout(id)!;
      expect(a.clipped).toBe(false);
      expect(a.x>=lane.x && a.x+a.width<=lane.x+lane.width).toBe(true);
    }
    const follow=app.layout("id:auto-follow")!, player=app.layout("id:zoom-player")!;
    expect(follow.height).toBe(32);
    expect(follow.width>=44 && player.x+player.width<=follow.x).toBe(true);
    for(const name of ["id:zoom-range","id:range-frames"]) {
      const a=app.layout(name)!;
      expect(a.x+a.width<=b.x).toBe(true);
      expect(app.layout("id:zoom-player")!.x+app.layout("id:zoom-player")!.width<=a.x).toBe(true);
      expect(follow.x+follow.width<=a.x).toBe(true);
    }
  }
  await app.press("id:select-bass");
  expect(app.shows(exact)).toBe(true);
  await app.press("id:pan-left");
  await app.press("id:zoom-all");
  expect(app.shows(button)).toBe(false);
  expect(app.requests().map(q=>q.method)).toEqual(["GET"]);
  expect(app.audio()).toEqual([]);
});

test("only one POST, lock while pending and running, pan does not relabel a saved excerpt; master and meter independent",async()=>{
  let next:object=state;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:next}),
    "POST */api/export-range":()=>{next={...state,job:job("running")};return {body:next,delay:100};}
  }});
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press(button);
  expect(app.enabled(button)).toBe(false);
  await app.waitFor("Đang xuất đoạn WAV từ bản nghe thử…");
  expect(app.enabled(button)).toBe(false);
  expect(app.enabled("id:preview")).toBe(false);
  expect(app.enabled("id:export")).toBe(false);
  await app.press("id:pan-left");
  expect(app.shows(exact)).toBe(false);
  next=done;
  await app.waitFor("Đã xuất đoạn bản phối · 04:14,400 – 04:15,400 · "+exact);
  expect(app.enabled(button)).toBe(true);
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.audio()).toEqual([]);
  await app.press("id:view-output");
  await app.waitFor(saved);
  expect(app.texts()).toContain("04:14,400 – 04:15,400 · "+exact);
  expect(app.texts()).toContain(master);
  expect(app.texts()).toContain(path);
  expect(app.shows("Độ lớn tích hợp: -16.0 LUFS")).toBe(true);
  expect(app.enabled("id:measure")).toBe(true);
  const posts=app.requests().filter(q=>q.method==="POST");
  expect(posts.map(q=>JSON.parse(q.body!))).toEqual([body]);
  expect(posts[0].url.endsWith("/api/export-range")).toBe(true);
  next={...done,rangePreviewId:"4".repeat(32),previewUrl:url.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")};
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:refresh"));
  expect(app.shows(saved)).toBe(false);
  expect(app.shows("id:range-path")).toBe(false);
  expect(app.texts()).toContain(master);
});

test("legacy, unverified preview, wrong revision/clock, changed URL under old identity or unsolicited result",async()=>{
  let next:object={...state,rangeExportAvailable:undefined,rangePreviewId:undefined};
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":()=>({body:next})}});
  const sync=async(patch:object)=>{
    next={...state,...patch};
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  await app.waitFor(zoom);
  await app.press(zoom);
  expect(app.shows(button)).toBe(false);
  expect(app.enabled("id:export")).toBe(true);
  await sync({});
  expect(app.enabled(button)).toBe(true);
  for(const patch of [{previewUrl:null},{report:null},{report:{...report,bits:16}},
    {report:{...report,frames:total-1,duration:(total-1)/48000}},{rangeExportAvailable:false},
    {rangePreviewId:null},{rangePreviewId:master},{rangePreviewId:"A".repeat(32)},
    {previewUrl:url.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")},
    {revision:8},{revision:8,previewUrl:url.replace("-r7-","-r8-")}]) {
    await sync(patch);
    expect(app.shows(button)).toBe(false);
  }
  await sync(done);
  await app.press("id:nav-output");
  expect(app.shows(saved)).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.audio()).toEqual([]);
});

test("wrong result ID, frames, missing receipt, wrong file and error responses do not present a slice",async()=>{
  let next:object=state;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":{body:state},"POST */api/export-range":()=>({body:next})
  }});
  await app.waitFor(zoom);
  await app.press(zoom);
  for(const patch of [{previewId:exportId},{startFrame:first+1},{endFrame:total},{path:master},
    {path:"/Other/./Else.wav"},{path:null}]) {
    next={...done,rangeExport:{...result,...patch}};
    await app.press(button);
    await app.waitUntil(()=>app.enabled(button));
    expect(app.shows("Chưa xác nhận được đoạn đã xuất hay chưa. Kiểm tra Exports/ trước khi xuất lại.")).toBe(true);
  }
  next={...done,job:job("error","Không ghi được đoạn WAV.")};
  await app.press(button);
  await app.waitFor("Không ghi được đoạn WAV.");
  await app.press("id:nav-output");
  expect(app.shows(saved)).toBe(false);
  expect(app.texts()).toContain(master);
  expect(app.audio()).toEqual([]);
});

test("when no full master exists, allow project end exactly and expose only the returned excerpt",async()=>{
  const last={...result,startFrame:total-48000,endFrame:total,path:"/Test/Exports/Last.wav"};
  const single={...state,exportPath:null,exportId:null,measurement:null};
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":{body:single},"POST */api/export-range":{body:{...single,job:job("done"),rangeExport:last}}
  }});
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press("id:pan-right");
  await app.press("id:pan-right");
  expect(app.shows("04:15,000 – 04:16,000")).toBe(true);
  await app.press(button);
  await app.waitFor("id:view-output");
  expect(app.audio()).toEqual([]);
  await app.press("id:view-output");
  await app.waitFor(saved);
  expect(app.shows("id:export-path")).toBe(false);
  expect(app.shows("id:measure")).toBe(false);
  expect(app.texts()).toContain(last.path);
  const posts=app.requests().filter(q=>q.method==="POST");
  expect(posts.map(q=>JSON.parse(q.body!))).toEqual([{...body,startFrame:total-48000,endFrame:total}]);
});

test("409: refresh once without replay or seeking; no stale preview can export the old window",async()=>{
  let conflict=false;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:conflict?{...state,revision:8,report:null,previewUrl:null,rangePreviewId:null}:state}),
    "POST */api/export-range":()=>{conflict=true;return {status:409,body:{error:"stale"}};}
  }});
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press(button);
  await app.waitFor("Dự án đã thay đổi hoặc đang bận. Kiểm tra rồi thử lại.");
  expect(app.shows(button)).toBe(false);
  expect(app.requests().map(q=>q.method)).toEqual(["GET","POST","GET"]);
  expect(app.audio()).toEqual([]);
});

const generic="Dự án đã thay đổi hoặc đang bận. Kiểm tra rồi thử lại.";
const staleDetail="Hãy chọn bản nghe thử hiện tại trước khi xuất đoạn.";
const staleHint="Bản nghe thử đã hết hiệu lực. Nhấn Dựng thử để xuất đoạn.";
const uncertain="Chưa xác nhận được đoạn đã xuất hay chưa. Kiểm tra Exports/ trước khi xuất lại.";
const denied="Yêu cầu xuất đoạn bị từ chối. Kiểm tra lại trước khi thử.";
const revoked={...state,report:null,previewUrl:null,rangePreviewId:null,rangeExport:null,
  exportId:null,exportPath:null,measurement:null};
type Reply={status?:number;body?:unknown;error?:string};
async function submitRange(post:Reply,expected:string,refresh?:Reply) {
  let sent=false;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>sent && refresh?refresh:{body:state},
    "POST */api/export-range":()=>{sent=true;return post;}
  }});
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press(button);
  await app.waitFor(expected);
  expect(app.requests().map(q=>q.method)).toEqual(refresh?["GET","POST","GET"]:["GET","POST"]);
  expect(app.audio()).toEqual([]);
  expect(app.shows("id:range-saved")).toBe(false);
  expect(app.shows(staleHint)).toBe(expected===staleHint);
  expect(app.shows(uncertain)).toBe(expected===uncertain);
  expect(app.texts().some(t=>t.includes("RAW_DETAIL"))).toBe(false);
  return app;
}
const stalePost={status:409,body:{error:staleDetail}};

test("409: only a confirmed revoked preview on the same revision suggests rebuilding",async()=>{
  const app=await submitRange(stalePost,staleHint,{body:revoked});
  expect(app.shows(button)).toBe(false);
  expect(app.shows("id:seek-window")).toBe(false);
  expect(app.shows("Dựng thử")).toBe(true);
  expect(app.enabled("id:preview")).toBe(true);
  expect(app.layout("id:status")?.clipped).toBe(false);
  expect(app.shows(staleDetail)).toBe(false);
});

test("409: busy is still busy if a worker finished and the WAV changed before GET",async()=>{
  const busy={status:409,body:{error:"A render is already running"}};
  await submitRange(busy,generic,{body:{...state,job:job("running")}});
  await submitRange(busy,generic,{body:revoked});
  await submitRange({status:409},generic,{body:revoked});
  await submitRange({status:409,body:{error:"RAW_DETAIL"}},generic,{body:revoked});
});

test("409: another generation, edit, legacy reply or absent proof is not confirmed expiry",async()=>{
  const renewed={...state,rangePreviewId:"4".repeat(32),
    previewUrl:url.replace("aaaaaaaaaaaa","bbbbbbbbbbbb"),job:{kind:"preview",state:"done",message:""}};
  const app=await submitRange(stalePost,generic,{body:renewed});
  expect(app.shows("Dựng lại")).toBe(true);
  for(const patch of [{revision:8},{rangeExportAvailable:false},{rangePreviewId:undefined},
    {previewUrl:url},{rangeExport:result},{job:job("running")},{project:{...project,tracks:[]}}])
    await submitRange(stalePost,generic,{body:{...revoked,...patch}});
});

test("409: failed or offline refresh cannot confirm loss, discards old UI authorization",async()=>{
  for(const refresh of [{error:"offline"},{status:503,body:{error:"RAW_DETAIL"}},{body:{}}]) {
    const app=await submitRange(stalePost,generic,refresh);
    expect(app.shows(button)).toBe(false);
    expect(app.enabled("id:preview")).toBe(false);
  }
});

test("409: preserve the actual worker failure, especially after a possible commit",async()=>{
  const warning="Không xác minh được kết quả sau khi lưu đoạn. Hãy kiểm tra Exports/ trước khi xuất lại.";
  await submitRange(stalePost,warning,{body:{...revoked,job:job("error",warning)}});
  const changed="Bản nghe thử đã thay đổi. Hãy dựng lại.";
  await submitRange(stalePost,changed,{body:{...revoked,job:{kind:"preview",state:"error",message:changed}}});
});

test("lost POST, timeout, malformed 2xx or failed worker poll: check Exports/ without replay",async()=>{
  for(const response of [{error:"offline"},{error:"timeout"},{status:408},{status:500,body:{error:"RAW_DETAIL"}},
    {body:"not JSON"},{body:{}},{body:state},{body:{...state,job:job("unknown")}}])
    await submitRange(response,uncertain);
  await submitRange({body:{...state,job:job("running")}},uncertain,{error:"offline"});
});

test("confirmed range rejection never reports uncertain publication or raw server details",async()=>{
  for(const status of [400,401,403,404,413])
    await submitRange({status,body:{error:"RAW_DETAIL"}},denied);
});

const from="id:excerpt-from", through="id:excerpt-through", barButton="id:excerpt-export", panel="id:excerpt-open";
const four={...state,project:{...project,bpm:96,bars:4,tracks:[bass]},
  report:{...report,frames:480000,duration:10,tracks:[{id:"bass",active:true,peakDb:-13}]}};
const threeBars={previewId,startFrame:120000,endFrame:480000};
const excerpt={...threeBars,path:"/Test/Exports/Bars.wav"};
const barDone={...four,job:job("done"),rangeExport:excerpt};

test("bars 2 through 4 at 96 BPM: non-zoom interval, compact, one explicit export, master and its meter untouched",async()=>{
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":{body:four},"POST */api/export-range":{body:barDone,delay:280}
  }});
  await app.waitFor("id:zoom-in");
  expect(app.shows("1×")).toBe(true);
  await app.press("id:nav-output");
  expect(app.shows(barButton)).toBe(false);
  await app.press(panel);
  expect(app.enabled(barButton)).toBe(false);
  await app.type(from,"2");
  expect(app.enabled(barButton)).toBe(false);
  await app.type(through,"4");
  const label="00:02,500 – 00:10,000 · Mẫu [120000, 480000)";
  expect(app.shows(label)).toBe(true);
  expect(app.enabled(barButton)).toBe(true);
  expect(app.shows("Xuất đoạn bản phối")).toBe(true);
  expect(app.shows("Lấy từ bản nghe thử hiện tại, giữ nguyên Tắt tiếng và Solo. Enter để xuất khoảng hợp lệ.")).toBe(true);
  expect(app.accessibility(barButton)?.label).toContain("Giữ nguyên Tắt tiếng và Solo.");
  expect(app.accessibility(barButton)?.label).toContain("Mẫu [120000, 480000)");
  for(const [width,height] of [[1440,960],[1024,660]]) {
    await app.setViewport(width,height);
    for(const id of [panel,from,through,"id:excerpt-info","id:excerpt-note",barButton,"id:measure-lufs","id:measure-truepeak"]) {
      const r=app.layout(id)!;
      expect(r.clipped).toBe(false);
      expect(r.x>=0 && r.y>=0 && r.x+r.width<width && r.y+r.height<=height).toBe(true);
    }
    const endField=app.layout(through)!;
    expect(endField.x+endField.width<=app.layout(barButton)!.x).toBe(true);
  }
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  await app.press(barButton);
  expect(app.enabled(barButton)).toBe(false);
  expect(app.enabled("id:export")).toBe(false);
  await app.waitFor(saved);
  expect(app.shows("Đoạn WAV của bản phối")).toBe(true);
  await app.waitUntil(()=>app.enabled(barButton));
  await app.clear(from);
  await app.type(from,"3");
  expect(app.shows("00:05,000 – 00:10,000 · Mẫu [240000, 480000)")).toBe(true);
  expect(app.shows(label)).toBe(true);
  expect(app.shows(master)).toBe(true);
  expect(app.shows(excerpt.path)).toBe(true);
  expect(app.shows("Độ lớn tích hợp: -16.0 LUFS")).toBe(true);
  expect(app.shows("True peak ước tính: -1.3 dBTP")).toBe(true);
  expect(app.audio()).toEqual([]);
  const writes=app.requests().filter(q=>q.method==="POST");
  expect(writes.map(q=>JSON.parse(q.body!))).toEqual([{revision:7,...threeBars}]);
  expect(writes[0].url.endsWith("/api/export-range")).toBe(true);
});

test("bar input rejects empty, out of range, reversed, fractional and full song; single bar in a longer project is valid",async()=>{
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":{body:four}}});
  await app.waitFor("id:zoom-in");
  await app.press("id:nav-output");
  await app.press(panel);
  for(const [a,b] of [["0","2"],["3","2"],["1.5","3"],["4","5"],["1","-2"],[" 2","3"],["12","1"],["1","4"]]) {
    await app.clear(from);
    await app.type(from,a);
    await app.clear(through);
    await app.type(through,b);
    expect(app.enabled(barButton)).toBe(false);
  }
  expect(app.shows("Để xuất toàn bài, dùng Xuất WAV.")).toBe(true);
  await app.clear(from);await app.type(from,"4");
  expect(app.enabled(barButton)).toBe(true);
  expect(app.shows("00:07,500 – 00:10,000 · Mẫu [360000, 480000)")).toBe(true);
  await app.clear(through);
  expect(app.enabled(barButton)).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.audio()).toEqual([]);
});

test("bar 64 at 137 BPM: use absolute 48k boundaries, not 64 repeated rounded durations",async()=>{
  const last={...state,project:{...project,bpm:137,tracks:[bass]},report:{...four.report,frames:5381606,duration:5381606/48000}};
  const slice={previewId,startFrame:5297518,endFrame:5381606};
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":{body:last},
    "POST */api/export-range":{body:{...last,rangeExport:{...slice,path},job:job("done")}}
  }});
  await app.waitFor("id:zoom-in");
  await app.press("id:nav-output");await app.press(panel);
  await app.type(from,"64");await app.type(through,"64");
  expect(app.accessibility(barButton)?.label).toContain("Mẫu [5297518, 5381606)");
  await app.press(barButton);
  await app.waitFor(saved);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([{revision:7,...slice}]);
  expect(app.audio()).toEqual([]);
});

test("open form tracks generation, revision and grid; stale preview blocked until rebuilt and old draft never silently reused",async()=>{
  let next:object=four;
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":()=>({body:next})}});
  const sync=async(data:object)=>{
    next=data;
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  await app.waitFor("id:zoom-in");
  await app.press("id:nav-output");await app.press(panel);
  await app.type(from,"2");await app.type(through,"4");
  const changed={...four,revision:8,rangePreviewId:"a".repeat(32),
    previewUrl:url.replace("r7-","r8-"),project:{...four.project,bpm:120,bars:5}};
  await sync(changed);
  expect(app.value(from)).toBe("");
  expect(app.value(through)).toBe("");
  expect(app.enabled(barButton)).toBe(false);
  await app.type(from,"2");await app.type(through,"4");
  expect(app.shows("00:02,000 – 00:08,000 · Mẫu [96000, 384000)")).toBe(true);
  await sync({...changed,previewUrl:null,rangePreviewId:null,report:null});
  expect(app.shows(barButton)).toBe(false);
  expect(app.shows("id:excerpt-unavailable")).toBe(true);
  await sync({...changed,rangePreviewId:"b".repeat(32)});
  expect(app.value(from)).toBe("");
  expect(app.enabled(barButton)).toBe(false);
  await sync({...changed,rangeExportAvailable:undefined,rangePreviewId:null});
  expect(app.shows(panel)).toBe(false);
  expect(app.shows(barButton)).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.audio()).toEqual([]);
});

const odd={...four,project:{...four.project,bpm:199,bars:2},
  report:{...four.report,frames:115779,duration:115779/48000}};
const lastBar={previewId,startFrame:57889,endFrame:115779};

for(const kind of ["export","measure"]) {
  test("draft: at 199 BPM retain bar 2 through "+kind+" but only export on another explicit press",async()=>{
    let next:object=odd;
    const app=await open("./main.tsx",{...small,network:{
      "GET */api/state":()=>({body:next}),
      ["POST */api/"+kind]:()=>{
        const done=kind==="export"?{exportId:"0".repeat(32),exportPath:"/Test/Exports/New.wav",measurement:null}:{};
        next={...odd,...done,job:{kind,state:"done",message:""}};
        return {body:{...odd,job:{kind,state:"running",message:""}}};
      },
      "POST */api/export-range":()=>({body:{...next,job:job("done"),rangeExport:{...lastBar,path}}})
    }});
    await app.waitFor("id:zoom-in");
    await app.press("id:nav-output");await app.press(panel);
    await app.type(from,"2");await app.type(through,"2");
    const label="00:01,206 – 00:02,412 · Mẫu [57889, 115779)";
    expect(app.shows(label)).toBe(true);
    await app.press("id:"+kind);
    await app.waitFor("id:excerpt-unavailable");
    expect(app.shows(from)).toBe(false);
    expect(app.shows(barButton)).toBe(false);
    await app.waitFor(from);
    expect(app.value(from)).toBe("2");
    expect(app.value(through)).toBe("2");
    expect(app.enabled(barButton)).toBe(true);
    expect(app.accessibility(barButton)?.label).toContain(label);
    expect(app.shows(saved)).toBe(false);
    expect(app.requests().map(q=>q.method)).toEqual(["GET","POST","GET"]);
    await app.press(barButton);
    await app.waitFor(saved);
    expect(app.shows(path)).toBe(true);
    const writes=app.requests().filter(q=>q.method==="POST");
    expect(writes.map(q=>JSON.parse(q.body!))).toEqual([
      kind==="export"?{revision:7}:{revision:7,exportId},{revision:7,...lastBar}]);
    expect(app.audio()).toEqual([]);
  });
}

async function draftFixture() {
  let next:object=four;
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":()=>({body:next})}});
  await app.waitFor("id:zoom-in");
  await app.press("id:nav-output");await app.press(panel);
  const fill=async()=>{
    await app.type(from,"2");await app.type(through,"2");
    expect(app.enabled(barButton)).toBe(true);
  };
  const sync=async(patch:object)=>{
    next={...four,...patch};
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  const blank=()=>{
    expect(app.value(from)).toBe("");
    expect(app.value(through)).toBe("");
    expect(app.enabled(barButton)).toBe(false);
    expect(app.requests().every(q=>q.method==="GET")).toBe(true);
    expect(app.audio()).toEqual([]);
  };
  return {app,fill,sync,blank};
}

test("draft: a changed generation, project or clock cannot resurrect an old selection even on A-B-A",async()=>{
  const {fill,sync,blank}=await draftFixture();
  for(const patch of [
    {rangePreviewId:"4".repeat(32),previewUrl:url.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")},
    {previewUrl:url.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")},
    {revision:8,previewUrl:url.replace("-r7-","-r8-")},
    {project:{...four.project,name:"Other project"}},
    {project:{...four.project,bpm:120,bars:5}}, // Same total frame count.
    {report:{...four.report,bits:16}},
    {report:null},{rangePreviewId:null},{previewUrl:null},
    {job:{kind:"preview",state:"running",message:""}},
    {job:{kind:"preview",state:"error",message:"Failed"}}
  ]) {
    await fill();await sync(patch);await sync({});
    blank();
  }
},15000);

test("draft: interrupted master, failed refresh or invalid identity while waiting clears the text",async()=>{
  const {app,fill,sync,blank}=await draftFixture();
  const running={kind:"export",state:"running",message:""};
  for(const patch of [
    {job:{...running,state:"error",message:"Failed"}},
    {job:{...running,kind:"measure",state:"done"}},
    {job:running,rangePreviewId:null},
    {job:running,report:{...four.report,frames:480001}},
    {job:running,project:{...four.project,masterDb:-6}},
    {revision:null} // Malformed state takes the UI offline.
  ]) {
    await fill();await sync({job:running});
    expect(app.shows("id:excerpt-unavailable")).toBe(true);
    await sync(patch);await sync({job:{...running,state:"done"}});
    blank();
  }
},15000);

test("draft: incomplete and full-song text never enables export; collapse and navigation clear local inputs",async()=>{
  const {app,fill,sync,blank}=await draftFixture();
  const running={kind:"export",state:"running",message:""};
  await app.type(from,"1");
  for(const end of ["","4"]) {
    if(end) await app.type(through,end);
    await sync({job:running});await sync({job:{...running,state:"done"}});
    expect(app.value(from)).toBe("1");
    expect(app.value(through)).toBe(end);
    expect(app.enabled(barButton)).toBe(false);
  }
  await app.press(panel);await app.press(panel);blank();
  await fill();
  await app.press("id:nav-mix");await app.press("id:nav-output");await app.press(panel);blank();
});

test("draft: a new explicit selection after a failure survives refresh of that same valid preview",async()=>{
  const {app,fill,sync,blank}=await draftFixture();
  const failed={job:{kind:"preview",state:"error",message:"Failed"}};
  await fill();await sync(failed);blank();
  await fill();await sync(failed);
  expect(app.value(from)).toBe("2");
  expect(app.value(through)).toBe("2");
  expect(app.enabled(barButton)).toBe(true);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

const samplePanel="id:sample-excerpt-open", sampleFrom="id:sample-excerpt-from",
  sampleThrough="id:sample-excerpt-through", sampleButton="id:sample-excerpt-export";

test("sample input: exact last sample, zero-based limits, only explicit range export and master intact",async()=>{
  const last={previewId,startFrame:total-1,endFrame:total,path:"/Test/Exports/OneSample.wav"};
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":{body:state},
    "POST */api/export-range":{body:{...state,job:job("done"),rangeExport:last},delay:220}
  }});
  await app.waitFor(zoom);
  await app.press("id:nav-output");
  await app.press(samplePanel);
  expect(app.enabled(sampleButton)).toBe(false);
  for(const [a,b] of [["","1"],["0",""],["-1","2"],["3","3"],["4","3"],["0","1.5"],
    ["1e0","2"],[" 1","2"],["0","12288001"],["12288000","12288000"],["0","12288000"],
    ["9007199254740992","12288000"]]) {
    await app.clear(sampleFrom);if(a) await app.type(sampleFrom,a);
    await app.clear(sampleThrough);if(b) await app.type(sampleThrough,b);
    expect(app.enabled(sampleButton)).toBe(false);
  }
  await app.clear(sampleFrom);await app.type(sampleFrom,"0");
  await app.clear(sampleThrough);await app.type(sampleThrough,"1");
  expect(app.enabled(sampleButton)).toBe(true);
  expect(app.accessibility(sampleButton)?.label).toContain("Mẫu [0, 1) · 1 mẫu/kênh");
  await app.clear(sampleFrom);await app.type(sampleFrom,String(total-1));
  await app.clear(sampleThrough);await app.type(sampleThrough,String(total));
  expect(app.accessibility(sampleButton)?.label).toContain("Mẫu [12287999, 12288000) · 1 mẫu/kênh");
  for(const [width,height] of [[1024,660],[1440,960]]) {
    await app.setViewport(width,height);
    for(const id of [panel,samplePanel,sampleFrom,sampleThrough,sampleButton,"id:sample-excerpt-info","id:measure-lufs"]) {
      const r=app.layout(id)!;
      expect(r.clipped).toBe(false);
      expect(r.x>=0 && r.y>=0 && r.x+r.width<=width && r.y+r.height<=height).toBe(true);
    }
    expect(app.layout(sampleThrough)!.x+app.layout(sampleThrough)!.width<=app.layout(sampleButton)!.x).toBe(true);
  }
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  await app.press(sampleButton);
  expect(app.enabled(sampleButton)).toBe(false);
  await app.waitFor(saved);
  expect(app.texts()).toContain(last.path);
  expect(app.texts()).toContain(master);
  expect(app.shows("Độ lớn tích hợp: -16.0 LUFS")).toBe(true);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,previewId,startFrame:total-1,endFrame:total}]);
  expect(app.audio()).toEqual([]);
});

test("older excerpt is hidden during a new write or lost acknowledgement; a state read never claims a different request",async()=>{
  const a={previewId,startFrame:0,endFrame:4,path:"/Test/Exports/Old-A.wav"};
  const b={previewId,startFrame:8191,endFrame:8195,path:"/Test/Exports/New-B.wav"};
  const retry={...b,path:"/Test/Exports/Explicit-B-Retry.wav"};
  const nextRange={previewId,startFrame:8195,endFrame:8200,path:"/Test/Exports/Final-D.wav"};
  const asDone=(r:typeof a)=>({...state,job:job("done"),rangeExport:r});
  let next:object=state,calls=0;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:next}),
    "POST */api/export-range":()=>{
      calls++;
      switch(calls) {
        case 1:next=asDone(a);return {body:next};
        case 2:next=asDone(b);return {error:"offline",delay:190};
        case 3:next=asDone(retry);return {body:next};
        case 4:return {error:"timeout",delay:190}; // no new receipt
        case 5:return {status:400,body:{error:"bad range"},delay:190};
        case 6:next=asDone(nextRange);return {body:next,delay:260};
        default:throw new Error("Unexpected range retry");
      }
    }
  }});
  await app.waitFor(zoom);
  await app.press("id:nav-output");await app.press(samplePanel);
  const fill=async(v:typeof a)=>{
    await app.clear(sampleFrom);await app.type(sampleFrom,String(v.startFrame));
    await app.clear(sampleThrough);await app.type(sampleThrough,String(v.endFrame));
    expect(app.enabled(sampleButton)).toBe(true);
  };
  const invisible=()=>{
    expect(app.shows(saved)).toBe(false);
    expect(app.shows("id:range-path")).toBe(false);
    expect(app.shows("id:range-title")).toBe(false);
    expect(app.texts()).toContain(master);
    expect(app.shows("Độ lớn tích hợp: -16.0 LUFS")).toBe(true);
  };
  const sync=async()=>{
    await app.press("id:refresh");await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  await fill(a);await app.press(sampleButton);await app.waitFor(a.path);
  expect(app.shows("Đoạn WAV của bản phối")).toBe(true);
  await fill(b);await app.press(sampleButton);invisible();
  await app.waitFor(uncertain);invisible();
  await sync();
  expect(app.shows(uncertain)).toBe(true);invisible();expect(app.shows(b.path)).toBe(false);
  // Navigation cannot retry the uncertain write or adopt its result.
  await app.press("id:nav-mix");await app.press("id:nav-output");
  expect(app.shows(uncertain)).toBe(true);invisible();
  await app.press(samplePanel);await fill(b);
  await app.press(sampleButton);await app.waitFor(retry.path);
  expect(app.shows(uncertain)).toBe(false);
  await fill(nextRange);await app.press(sampleButton);invisible();
  await app.waitFor(uncertain);invisible();
  // The unchanged, previously acknowledged receipt survives the state read,
  // but must be clearly marked as earlier, not success of the new attempt.
  await sync();await app.waitFor("Đoạn WAV đã xác minh trước đó");
  expect(app.texts()).toContain(retry.path);expect(app.shows(uncertain)).toBe(true);
  await app.press(sampleButton);invisible();await app.waitFor(denied);invisible();
  expect(app.shows(uncertain)).toBe(false);
  await sync();await app.waitFor(retry.path);
  expect(app.shows("Đoạn WAV của bản phối")).toBe(true);
  expect(app.shows("Đoạn WAV đã xác minh trước đó")).toBe(false);
  expect(app.shows(uncertain)).toBe(false);
  await app.press(sampleButton);invisible();await app.waitFor(nextRange.path);
  expect(app.shows("Đoạn WAV của bản phối")).toBe(true);
  expect(app.shows(uncertain)).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual(
    [a,b,b,nextRange,nextRange,nextRange].map(v=>({revision:7,previewId,startFrame:v.startFrame,endFrame:v.endFrame})));
  expect(app.audio()).toEqual([]);
});

test("sample draft: explicit range with odd tempo, tab/collapse/switch and lost receipt never revive stale text",async()=>{
  let next:object=odd;
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":()=>({body:next})}});
  await app.waitFor("id:zoom-in");
  await app.press("id:nav-output");await app.press(samplePanel);
  const fill=async()=>{
    await app.type(sampleFrom,"8191");await app.type(sampleThrough,"8193");
    expect(app.accessibility(sampleButton)?.label).toContain("Mẫu [8191, 8193) · 2 mẫu/kênh");
  };
  const blank=()=>{
    expect(app.value(sampleFrom)).toBe("");expect(app.value(sampleThrough)).toBe("");
    expect(app.enabled(sampleButton)).toBe(false);
  };
  const sync=async(value:object)=>{
    next=value;
    await app.press("id:refresh");
    await app.waitUntil(()=>app.enabled("id:refresh"));
  };
  await fill();
  await sync({...odd,job:{kind:"export",state:"running",message:""}});
  expect(app.shows("id:sample-excerpt-unavailable")).toBe(true);
  await sync({...odd,job:{kind:"export",state:"done",message:""}});
  expect(app.value(sampleFrom)).toBe("8191");expect(app.value(sampleThrough)).toBe("8193");
  expect(app.enabled(sampleButton)).toBe(true);
  await app.press(panel);
  expect(app.value(from)).toBe("");expect(app.value(through)).toBe("");
  await app.type(from,"2");await app.type(through,"2");
  await app.press(samplePanel);blank();
  await fill();
  await sync({...odd,rangePreviewId:"4".repeat(32),previewUrl:url.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")});blank();
  await sync(odd);blank();
  await fill();await sync({...odd,previewUrl:null,rangePreviewId:null,report:null});
  expect(app.shows(sampleButton)).toBe(false);
  await sync(odd);blank();
  await fill();await app.press(samplePanel);await app.press(samplePanel);blank();
  await fill();await app.press("id:nav-mix");await app.press("id:nav-output");await app.press(samplePanel);blank();
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);expect(app.audio()).toEqual([]);
});

test("sample range conflict: one attempted POST and refresh, no replay against replacement preview",async()=>{
  let conflict=false;
  const renewed={...odd,rangePreviewId:"4".repeat(32),previewUrl:url.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")};
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:conflict?renewed:odd}),
    "POST */api/export-range":()=>{conflict=true;return {status:409,body:{error:staleDetail}};}
  }});
  await app.waitFor("id:zoom-in");
  await app.press("id:nav-output");await app.press(samplePanel);
  await app.type(sampleFrom,"57888");await app.type(sampleThrough,"57891");await app.press(sampleButton);
  await app.waitFor(generic);
  expect(app.value(sampleFrom)).toBe("");expect(app.value(sampleThrough)).toBe("");
  expect(app.enabled(sampleButton)).toBe(false);
  expect(app.shows(saved)).toBe(false);
  expect(app.requests().map(q=>q.method)).toEqual(["GET","POST","GET"]);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,previewId,startFrame:57888,endFrame:57891}]);
  expect(app.audio()).toEqual([]);
});

test("selected WAV range: use placed half-open clip, not zoom or isolated stem; held selection cannot relabel result",async()=>{
  const a={...key,name:"Jazz",mute:true};
  const z:Track={...key,id:"tail",name:"Jazz",startFrame:total-1,file:"Inputs/Tail.wav",trimInFrame:2,trimOutFrame:80};
  const clipReport:Report={...report,tracks:[{...report.tracks[0],active:false},
    {id:"tail",active:true,sourceFrames:200,sourceSampleRate:96_000,convertedFrames:100,startFrame:total-1,
      trimInFrame:2,trimOutFrame:80,placedFrames:1,paddedFrames:total-1,peakDb:-17}]};
  const initial={...state,project:{...project,tracks:[a,z,bass]},report:clipReport};
  const aEnd=start+frames, clipButton="id:export-clip-range";
  const resultFor=(lo:number,hi:number)=>({previewId,startFrame:lo,endFrame:hi,
    path:"/Test/Exports/Stillmix-range-r7-"+lo+"-"+hi+"-0123456789ab.wav"});
  const doneA={...initial,job:job("done"),rangeExport:resultFor(start,aEnd)};
  const doneZ={...initial,job:job("done"),rangeExport:resultFor(total-1,total)};
  let next:object=initial;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:next}),
    "POST */api/export-range":()=>{next={...initial,job:job("running"),rangeExport:null};return {body:next,delay:100};}
  }});
  await app.waitFor("id:select-keys");await app.press("id:select-keys");await app.press(zoom);
  await app.scroll("id:inspector-scroll",1400);
  await app.waitFor(clipButton);
  expect(app.shows("Mẫu ["+start+", "+aEnd+") · "+frames+" mẫu")).toBe(true);
  expect(app.accessibility(clipButton)?.label).toContain("từ mẫu "+start+" đến trước mẫu "+aEnd);
  expect(app.accessibility(clipButton)?.label).toContain("không phải stem riêng");
  expect(app.shows(exact)).toBe(true); // The visible zoom window is deliberately wider.
  for(const [width,height] of [[1024,660],[1440,900]]) {
    await app.setViewport(width,height);if(app.layout(clipButton)?.clipped) await app.scroll("id:inspector-scroll",1400);
    expect(app.layout(clipButton)?.clipped).toBe(false);
  }
  await app.press(clipButton);
  expect(app.enabled(clipButton)).toBe(false);
  await app.waitFor("Đang xuất đoạn WAV từ bản nghe thử…");
  await app.press("id:select-tail");if(app.layout(clipButton)?.clipped) await app.scroll("id:inspector-scroll",1400);await app.press("id:pan-left");
  expect(app.shows("Mẫu [12287999, 12288000) · 1 mẫu")).toBe(true);
  expect(app.enabled(clipButton)).toBe(false);
  const posts=()=>app.requests().filter(q=>q.method==="POST");
  expect(posts().length).toBe(1);
  next=doneA;await app.waitUntil(()=>app.enabled(clipButton));
  expect(app.shows("Đã xuất đoạn bản phối · 04:14,800 – 04:15,000 · Mẫu ["+start+", "+aEnd+")")).toBe(true);
  await app.press(clipButton);await app.waitFor("Đang xuất đoạn WAV từ bản nghe thử…");
  next=doneZ;await app.waitUntil(()=>app.enabled(clipButton));
  expect(app.enabled("id:undo")).toBe(false);expect(app.audio()).toEqual([]);
  expect(posts().map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,previewId,startFrame:start,endFrame:aEnd},
    {revision:7,previewId,startFrame:total-1,endFrame:total}
  ]);
  expect(posts().every(q=>q.url.endsWith("/api/export-range"))).toBe(true);
  await app.press("id:view-output");await app.waitFor(saved);
  expect(app.texts()).toContain(master);expect(app.texts()).toContain(doneZ.rangeExport.path);
  expect(app.shows("Độ lớn tích hợp: -16.0 LUFS")).toBe(true);
});

test("selected WAV range: no action for unverified, ambiguous, empty/outside or unsaved trim; full interval cue only",async()=>{
  let next:object=state;
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":()=>({body:next})}});
  const button="id:export-clip-range";
  await app.waitFor("id:select-keys");await app.press("id:select-keys");await app.scroll("id:inspector-scroll",1400);
  await app.waitFor(button);
  const sync=async(x:object)=>{next=x;await app.press("id:refresh");await app.waitUntil(()=>app.enabled("id:refresh"));};
  const row=report.tracks[0], withClip=(t:Track,r:Report["tracks"][number])=>({
    ...state,project:{...project,tracks:[t,bass]},report:{...report,tracks:[r]}});
  for(const invalid of [
    {...state,report:null},{...state,previewUrl:null},{...state,rangeExportAvailable:false},
    {...state,rangePreviewId:null},
    {...state,report:{...report,tracks:[row,row]}},
    {...state,report:{...report,tracks:[{...row,sourceFrames:undefined}]}},
    {...state,report:{...report,tracks:[{...row,active:undefined}]}},
    {...state,report:{...report,tracks:[{...row,sourceSampleRate:96_000,convertedFrames:frames}]}},
    withClip({...key,startFrame:total},{...row,startFrame:total,placedFrames:0,paddedFrames:total}),
    withClip({...key,trimInFrame:frames},{...row,trimInFrame:frames,placedFrames:0,paddedFrames:total}),
  ]) {
    await sync(invalid);expect(app.shows(button)).toBe(false);expect(app.shows("id:seek-clip-start")).toBe(false);
  }
  // Entire verified clip is a read-only cue, never an excerpt export.
  await sync(withClip({...key,startFrame:0},{...row,startFrame:0,sourceFrames:total,placedFrames:total,paddedFrames:0}));
  await app.scroll("id:inspector-scroll",1400);
  expect(app.shows(button)).toBe(false);expect(app.shows("id:clip-export-span")).toBe(false);
  expect(app.shows("id:seek-clip-start")).toBe(true);
  expect(app.accessibility("id:seek-clip-start")?.label).toContain("mẫu 0.");
  await sync(state);await app.waitFor(button);
  await app.scroll("id:inspector-scroll",-1400);await app.press("id:wav-trim");
  await app.type("id:trim-out","0.125");
  expect(app.shows(button)).toBe(false);expect(app.shows("id:seek-clip-start")).toBe(false);
  await app.press("id:trim-cancel");await app.waitFor(button);
  await sync({...state,revision:8,rangePreviewId:"4".repeat(32),previewUrl:url.replace("-r7-","-r8-").replace("aaaaaaaaaaaa","bbbbbbbbbbbb"),exportPath:null,exportId:null,measurement:null,rangeExport:null,
    project:{...project,tracks:[{...key,startFrame:start+1},bass]},report:{...report,tracks:[{...row,startFrame:start+1}]}});
  await app.waitFor(button);
  expect(app.accessibility(button)?.label).toContain("từ mẫu "+(start+1)+" đến trước mẫu "+(start+frames+1));
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.audio()).toEqual([]);
});

test("window export is a manual page choice: a press holds the visible range and turns off follow before the exact request",async()=>{
  let next:object=state;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:next}),
    "POST */api/export-range":()=>{next=done;return {body:next};}
  }});
  await app.waitFor(zoom);
  await app.press(zoom);
  await app.press("id:auto-follow");
  expect(app.accessibility("id:auto-follow")?.selected).toBe(true);
  expect(app.shows(exact)).toBe(true);
  await app.press(button);
  expect(app.accessibility("id:auto-follow")?.selected).toBe(false);
  expect(app.shows(exact)).toBe(true);
  await app.waitFor("Đã xuất đoạn bản phối · 04:14,400 – 04:15,400 · "+exact);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([body]);
  expect(app.audio()).toEqual([]);
});

test("neutral channel reset preserves uncertain excerpt advice, real reset sends only one mix request",async()=>{
  const other={...bass,pan:.25};
  const initial={...state,project:{...project,tracks:[key,other]}};
  const lost={previewId,startFrame:start,endFrame:start+frames,path:"/Test/Exports/LostReset.wav"};
  let next:object=initial;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:next}),
    "POST */api/export-range":()=>{next={...initial,job:job("done"),rangeExport:lost};return {error:"offline"};},
    "POST */api/mix":()=>{
      next={...initial,revision:8,project:{...initial.project,tracks:[key,{...other,pan:0}]},
        job:{state:"idle",kind:null,message:""},previewUrl:null,rangePreviewId:null,rangeExport:null,
        exportPath:null,exportId:null,measurement:null,report:null};
      return {body:next};
    }
  }});
  const posts=()=>app.requests().filter(q=>q.method==="POST");
  await app.waitFor(zoom);
  await app.press("id:nav-output");await app.press(samplePanel);
  await app.type(sampleFrom,String(start));await app.type(sampleThrough,String(start+frames));
  await app.press(sampleButton);await app.waitFor(uncertain);
  await app.press("id:refresh");await app.waitUntil(()=>app.enabled("id:refresh") && app.shows(uncertain));
  expect(app.shows("id:range-path")).toBe(false);
  expect(app.texts()).toContain(master);
  expect(posts().map(q=>JSON.parse(q.body!))).toEqual([{revision:7,previewId,startFrame:start,endFrame:start+frames}]);
  await app.press("id:nav-mix");await app.press("id:select-keys");
  expect(app.enabled("id:flat")).toBe(false);
  expect(app.shows(uncertain)).toBe(true);
  await app.setViewport(1440,960);
  expect(app.enabled("id:flat")).toBe(false);
  expect(app.shows(uncertain)).toBe(true);
  expect(posts().length).toBe(1);
  await app.press("id:select-bass");expect(app.enabled("id:flat")).toBe(true);
  await app.press("id:flat");await app.waitUntil(()=>app.shows("Chưa có bản nghe thử cho r8") && app.enabled("id:refresh"));
  expect(posts().map(q=>JSON.parse(q.body!))).toEqual([
    {revision:7,previewId,startFrame:start,endFrame:start+frames},
    {revision:7,trackId:"bass",changes:{pan:0,lowDb:0,highDb:0,send:0}}
  ]);
  expect(app.enabled("id:flat")).toBe(false);
  expect(app.shows(uncertain)).toBe(false);
  expect(app.enabled("id:undo")).toBe(true);
});


test("copy exact confirmed excerpt: one state verification, no mutation and receipt-specific feedback",async()=>{
  let next:object=state;
  const app=await open("./main.tsx",{...small,clipboard:"sentinel",network:{
    "GET */api/state":()=>({body:next}),
    "POST */api/export-range":()=>{next=done;return {body:next};}
  }});
  await app.waitFor(zoom);await app.press(zoom);await app.press(button);await app.waitUntil(()=>app.enabled(button));
  await app.press("id:view-output");
  const copy="id:copy-range", feedback="id:range-copy-feedback";
  await app.waitFor(copy);
  for(const [width,height] of [[1024,660],[1440,900]]) {
    await app.setViewport(width,height);expect(app.layout(copy)?.clipped).toBe(false);
    expect(app.accessibility(copy)?.name).toContain("Sao chép đường dẫn đoạn WAV");
  }
  expect(app.shows("id:copy")).toBe(true);
  const before=app.requests().length;
  await app.press(copy);await app.waitFor(feedback);
  expect(app.clipboard()).toBe(path);
  expect(app.requests().slice(before).map(q=>q.method)).toEqual(["GET"]);
  expect(app.shows("Đã sao chép đường dẫn đoạn WAV.") || app.shows("Đã gửi yêu cầu sao chép đường dẫn đoạn WAV.")).toBe(true);
  expect(app.shows("id:copy-feedback")).toBe(false);
  expect(app.texts()).toContain(master);expect(app.texts()).toContain(path);
  await app.press("id:nav-mix");await app.press("id:nav-output");await app.waitFor(copy);
  expect(app.shows(feedback)).toBe(false);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([body]);
  expect(app.audio()).toEqual([]);
});

test("copy excerpt never redirects to replacement, malformed, stale or disconnected receipts",async()=>{
  const replacement={...result,path:path.replace("0123456789ab","abcdef012345")};
  for(const reply of [
    {body:{...done,rangeExport:replacement}},
    {body:{...done,rangeExport:null,job:job("error","Đoạn WAV hoặc bản nghe thử đã thay đổi.")}},
    {body:{...done,rangePreviewId:"4".repeat(32),previewUrl:url.replace("aaaaaaaaaaaa","bbbbbbbbbbbb")}},
    {body:{...done,project:{...project,name:"Another project"}}},
    {body:{...done,project:{...project,masterDb:-4}}},
    {body:{...done,revision:8}},
    {status:503,body:{error:"offline"}}
  ]) {
    let submitted=false;
    const app=await open("./main.tsx",{...small,clipboard:"sentinel",network:{
      "GET */api/state":()=>submitted?reply:{body:state},
      "POST */api/export-range":()=>{submitted=true;return {body:done};}
    }});
    await app.waitFor(zoom);await app.press(zoom);await app.press(button);await app.waitUntil(()=>app.enabled(button));
    await app.press("id:view-output");await app.waitFor("id:copy-range");
    const before=app.requests().length;
    await app.press("id:copy-range");await app.waitUntil(()=>app.requests().length===before+1 && app.enabled("id:refresh"));
    expect(app.clipboard()).toBe("sentinel");
    expect(app.shows("id:range-copy-feedback")).toBe(false);
    expect(app.requests().slice(before).map(q=>q.method)).toEqual(["GET"]);
    expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([body]);
    expect(app.audio()).toEqual([]);
  }
});

test("copy excerpt: leave and re-enter during held verification, no second request or late clipboard write",async()=>{
  let next:object=state,hold=false,held=0;
  const app=await open("./main.tsx",{...small,clipboard:"sentinel",network:{
    "GET */api/state":()=>{if(hold){held++;return {body:next,delay:350};}return {body:next};},
    "POST */api/export-range":()=>{next=done;return {body:next};}
  }});
  await app.waitFor(zoom);await app.press(zoom);await app.press(button);await app.waitUntil(()=>app.enabled(button));
  await app.press("id:view-output");await app.waitFor("id:copy-range");
  hold=true;await app.press("id:copy-range");await app.waitUntil(()=>held===1);
  expect(app.enabled("id:copy-range")).toBe(false);expect(app.enabled("id:copy")).toBe(false);
  await app.press("id:nav-mix");await app.press("id:nav-output");
  await app.waitUntil(()=>app.enabled("id:copy-range"));
  expect(app.clipboard()).toBe("sentinel");expect(held).toBe(1);
  expect(app.shows("id:range-copy-feedback")).toBe(false);
  hold=false;await app.press("id:copy-range");await app.waitFor("id:range-copy-feedback");
  expect(app.clipboard()).toBe(path);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([body]);
});

test("copy excerpt: uncertain historical receipt and unissued range cannot authorize clipboard",async()=>{
  let next:object=state,writes=0;
  const app=await open("./main.tsx",{...small,clipboard:"sentinel",network:{
    "GET */api/state":()=>({body:next}),
    "POST */api/export-range":()=>{writes++;if(writes===1){next=done;return {body:done};}return {error:"offline"};}
  }});
  await app.waitFor(zoom);await app.press(zoom);await app.press(button);await app.waitUntil(()=>app.enabled(button));
  await app.press("id:view-output");await app.waitFor("id:copy-range");
  await app.press("id:nav-arrange");await app.press(zoom);await app.press(button);await app.waitFor(uncertain);
  await app.press("id:refresh");await app.waitUntil(()=>app.enabled("id:refresh") && app.shows(uncertain));
  await app.press("id:nav-output");
  expect(app.shows("id:range-title")).toBe(true);
  expect(app.shows("Đoạn WAV đã xác minh trước đó")).toBe(true);
  expect(app.shows("id:copy-range")).toBe(false);
  expect(app.clipboard()).toBe("sentinel");expect(writes).toBe(2);
  const unsolicited=await open("./main.tsx",{...small,clipboard:"sentinel",network:{"GET */api/state":{body:done}}});
  await unsolicited.waitFor(zoom);await unsolicited.press("id:nav-output");
  expect(unsolicited.shows("id:copy-range")).toBe(false);
  expect(unsolicited.clipboard()).toBe("sentinel");
});

test("copy excerpt requires actual range filename tied to revision and exact half-open sample bounds",async()=>{
  for(const unsafe of [path.replace("-r7-","-r8-"),path.replace("-"+first+"-","-"+(first+1)+"-"),"/Test/Exports/Unknown.wav"]) {
    const app=await open("./main.tsx",{...small,clipboard:"sentinel",network:{
      "GET */api/state":{body:state},
      "POST */api/export-range":{body:{...done,rangeExport:{...result,path:unsafe}}}
    }});
    await app.waitFor(zoom);await app.press(zoom);await app.press(button);await app.waitUntil(()=>app.enabled(button));
    await app.press("id:view-output");await app.waitFor("id:range-path");
    expect(app.texts()).toContain(unsafe);
    expect(app.shows("id:copy-range")).toBe(false);
    expect(app.clipboard()).toBe("sentinel");
  }
});

test("copy excerpt conflict uses existing state recovery but never writes the clipboard",async()=>{
  let submitted=false,reads=0;
  const app=await open("./main.tsx",{...small,clipboard:"sentinel",network:{
    "GET */api/state":()=>!submitted?{body:state}:++reads===1?{status:409,body:{error:"conflict"}}:{body:done},
    "POST */api/export-range":()=>{submitted=true;return {body:done};}
  }});
  await app.waitFor(zoom);await app.press(zoom);await app.press(button);await app.waitUntil(()=>app.enabled(button));
  await app.press("id:view-output");await app.waitFor("id:copy-range");
  const before=app.requests().length;await app.press("id:copy-range");
  await app.waitUntil(()=>reads===2 && app.enabled("id:refresh"));
  expect(app.clipboard()).toBe("sentinel");expect(app.shows("id:range-copy-feedback")).toBe(false);
  expect(app.requests().slice(before).map(q=>q.method)).toEqual(["GET","GET"]);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([body]);
});

test("copy confirmed excerpt without a full Master receipt uses only the excerpt path",async()=>{
  const single={...state,exportPath:null,exportId:null,measurement:null};
  let next:object=single;
  const app=await open("./main.tsx",{...small,clipboard:"sentinel",network:{
    "GET */api/state":()=>({body:next}),
    "POST */api/export-range":()=>{next={...single,job:job("done"),rangeExport:result};return {body:next};}
  }});
  await app.waitFor(zoom);await app.press(zoom);await app.press(button);await app.waitUntil(()=>app.enabled(button));
  await app.press("id:view-output");await app.waitFor("id:copy-range");
  expect(app.shows("id:copy")).toBe(false);
  const before=app.requests().length;await app.press("id:copy-range");await app.waitFor("id:range-copy-feedback");
  expect(app.clipboard()).toBe(path);expect(app.requests().slice(before).map(q=>q.method)).toEqual(["GET"]);
  expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([body]);
});

// Direct keyboard submission belongs to the numeric input's focus lifetime;
// it is not an application command. The same half-open range and service
// action used by the button must remain authoritative.
for(const testCase of [
  {kind:"samples",open:samplePanel,from:sampleFrom,through:sampleThrough,button:sampleButton,
    a:"8191",b:"8200",wholeA:"0",wholeB:"480000",start:8191,end:8200},
  {kind:"bars",open:panel,from,through,button:barButton,
    a:"2",b:"4",wholeA:"1",wholeB:"4",start:120000,end:480000},
]){
  test("range field Enter "+testCase.kind+": focused exact submit only, invalid/whole/close/leave do not export",async()=>{
    let next:object=four;
    const range={previewId,startFrame:testCase.start,endFrame:testCase.end,path:"/Test/Exports/Keyboard.wav"};
    const app=await open("./main.tsx",{...small,network:{
      "GET */api/state":()=>({body:next}),
      "POST */api/export-range":()=>{next={...four,job:job("done"),rangeExport:range};return {body:next,delay:90};}
    }});
    const writes=()=>app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!));
    const set=async(id:string,text:string)=>{await app.clear(id);if(text) await app.type(id,text);};
    const valid=async()=>{await set(testCase.from,testCase.a);await set(testCase.through,testCase.b);};
    await app.waitFor("id:zoom-in");await app.press("id:nav-output");await app.press(testCase.open);
    await set(testCase.from,testCase.a);await set(testCase.through,"0");
    expect(app.enabled(testCase.button)).toBe(false);
    await app.keyboard.press("enter");expect(writes()).toEqual([]);
    await set(testCase.from,testCase.wholeA);await set(testCase.through,testCase.wholeB);
    expect(app.enabled(testCase.button)).toBe(false);
    await app.keyboard.press("enter");expect(writes()).toEqual([]);
    await valid();expect(app.enabled(testCase.button)).toBe(true);
    await app.keyboard.press("shift+enter");expect(writes()).toEqual([]);
    await app.press(testCase.open);expect(app.shows(testCase.from)).toBe(false);
    await app.keyboard.press("enter");expect(writes()).toEqual([]);
    if(app.shows(testCase.from)) await app.press(testCase.open);
    await app.press(testCase.open);expect(app.value(testCase.from)).toBe("");expect(app.value(testCase.through)).toBe("");
    await valid();await app.press("id:nav-mix");await app.keyboard.press("enter");expect(writes()).toEqual([]);
    await app.press("id:nav-output");await app.press(testCase.open);
    await set(testCase.from,testCase.a);await set(testCase.through,testCase.b);
    expect(app.enabled(testCase.button)).toBe(true);
    await app.keyboard.press("enter");
    await app.waitFor(saved);
    expect(writes()).toEqual([{revision:7,previewId,startFrame:testCase.start,endFrame:testCase.end}]);
    expect(app.shows("Mẫu ["+testCase.start+", "+testCase.end+")") || (app.texts().some(t=>t.includes("Mẫu ["+testCase.start+", "+testCase.end+")")))).toBe(true);
    expect(app.shows(master)).toBe(true);
    expect(app.shows("Độ lớn tích hợp: -16.0 LUFS")).toBe(true);
    expect(app.audio()).toEqual([]);
  });
}
