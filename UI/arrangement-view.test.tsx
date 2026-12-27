import { expect, open, test, type OpenOptions } from "nsh/test";
import { clipTimeLabel } from "./clip-time";
import { bridgePort } from "./connection";
import { axis, fitClip, followPage, laneHit, maxScale, timeView, visibleHandles } from "./arrangement-view";
import { clipSpan } from "./arrangement-geometry";
import type { Track, Report } from "./session";

const small:OpenOptions={platform:"linux",width:1024,height:660,colorScheme:"dark"};
const total=7_680_000, start=40*48_000, count=9600;
const key:Track={id:"keys",name:"Keys",instrument:"wav",startFrame:start,file:"Inputs/Keys.wav",
  gainDb:-6,pan:0,lowDb:0,highDb:0,mute:false,solo:false,send:0};
const bass={...key,id:"bass",name:"Bass",instrument:"bass",startFrame:undefined,file:undefined};
const project={name:"Test",bars:64,bpm:96,masterDb:-3,tracks:[key,bass]};
const state={revision:7,inputs:["Keys.wav"],project,job:{state:"idle",kind:null,message:""},
  previewUrl:null,report:null,exportPath:null};
const previewUrl="http://127.0.0.1:"+bridgePort+"/media/Stillmix-preview-r7-aaaaaaaaaaaa.wav?token="+"b".repeat(64);
const row={id:key.id,active:true,startFrame:start,sourceFrames:count,placedFrames:count,paddedFrames:total-count,peakDb:-18};
const report:Report={frames:total,duration:160,sampleRate:48_000,channels:2,bits:24,peakDb:-17,
  overSamples:0,clippedSamples:0,peaks:Array(96).fill(.1),reductionDb:0,tracks:[row]};
const sourcePeaks={id:key.id,frames:count,bins:Array(96).fill(.7)};
const rendered={...state,report,previewUrl,sourcePeaks};
const left="id:edge-left-keys",right="id:edge-right-keys",region="id:region-keys";
const appWith=(body:object=rendered)=>open("./main.tsx",{...small,network:{"GET */api/state":{body}}});

test("frame windows preserve the clock at 1× and beyond one minute; half-open right edge, exact 64-bar end",()=>{
  expect(maxScale(24000)).toBe(1);
  expect(maxScale(48000)).toBe(2);
  expect(maxScale(12_288_000)).toBe(256);
  for(const length of [57_600,480_000,6_310_137,7_680_000,12_287_999,12_288_000]) {
    for(const scale of [1,2,8,64,256]) {
      for(const center of [-1,0,Math.round(length*.78),length,length+1]) {
        const v=timeView(length,scale,center);
        expect(v.first>=0 && v.end<=length && v.count>=24_000).toBe(true);
        if(scale===1) expect(v).toEqual({first:0,count:length,end:length,total:length,scale:1});
        if(center>=length) expect(v.end).toBe(length);
        for(const width of [554,970]) {
          const a=axis(v,width);
          expect(a.frame(0)).toBe(v.first);
          expect(a.frame(width)).toBe(v.end-1);
          expect(a.x(v.first)).toBe(0);
          expect(a.x(v.end)).toBe(width);
          const sample=v.first+Math.floor(.39*v.count);
          expect(Math.abs(a.frame(a.x(sample))-sample)).toBeLessThan(2);
        }
      }
    }
  }
  const v=fitClip(total,3_634_080,count);
  expect(v).toEqual({first:3_623_880,count:30000,end:3_653_880,total,scale:256});
  expect(axis(v,554).frame(554*.9)).toBe(3_650_880);
});

test("true edges only: viewport cuts through either side, misses a marker by one sample or clips the whole lane",()=>{
  const span=clipSpan(project,key,report);
  const marker=clipSpan(project,key);
  const window=(first:number)=>timeView(total,256,first+15000);
  const handles=(first:number)=>visibleHandles(window(first),554,project,key,report);
  expect(handles(start)?.left).toBe(0);
  expect(handles(start+count-30000)?.right).toBe(554);
  expect(handles(start+1)!.left<0).toBe(true);
  expect(handles(start+count-30001)?.right).toBe(null);
  expect(handles(start+count)).toBe(null);
  expect(handles(start-30000)).toBe(null);
  expect(laneHit(window(start+1),marker,0,554)).toBe(false);
  expect(laneHit(window(start-30000),marker,553,554)).toBe(false);
  expect(laneHit(window(start),marker,0,554)).toBe(true);
  expect(laneHit(window(start+count),span,0,554)).toBe(false);
  const long={...report,tracks:[{...row,sourceFrames:96_000,placedFrames:96_000,paddedFrames:total-96_000}]};
  expect(visibleHandles(window(start+1),554,project,key,long)).toBe(null);
});

test("one press fit, visible 200ms source, compact controls, clock seek, persistent view on track selection and reset",async()=>{
  const app=await appWith();
  await app.waitFor("id:zoom-clip");
  expect(app.shows("1×")).toBe(true);
  expect(app.enabled("id:pan-left")).toBe(false);
  expect(app.enabled("id:pan-right")).toBe(false);
  expect(app.shows(left)).toBe(false);
  expect(app.accessibility(region)?.label?.includes("Dạng sóng nguồn")).toBe(false);
  const w=()=>app.layout("id:ruler")!.width;
  await app.press("id:ruler",{position:{x:w()*.25,y:20}});
  expect(Math.abs((app.audio().at(-1)?.position??-1)-40)).toBeLessThan(.3);
  await app.press("id:zoom-clip");
  expect(app.shows("256×")).toBe(true);
  expect(app.shows("00:39,787 – 00:40,412")).toBe(true);
  expect(app.enabled("id:zoom-in")).toBe(false);
  expect(app.accessibility(region)?.label).toContain("Dạng sóng nguồn");
  const controls=["pan-left","zoom-out","zoom-scale","zoom-in","pan-right","zoom-clip","zoom-all","zoom-player","zoom-range"];
  for(const [width,height] of [[1024,660],[1440,960]]) {
    await app.setViewport(width,height);
    let edge=0;
    for(const id of controls) {
      const b=app.layout("id:"+id)!;
      expect(b.clipped).toBe(false);
      expect(b.x>=edge).toBe(true);
      edge=b.x+b.width;
    }
    expect(edge<=width).toBe(true);
    expect(app.layout(left)?.clipped).toBe(false);
    expect(app.layout(right)?.clipped).toBe(false);
    expect(Math.abs(app.layout(left)!.x-app.layout(region)!.x-.34*w())).toBeLessThan(1.1);
    await app.press("id:ruler",{position:{x:w()*.75,y:21}});
    expect(Math.abs((app.audio().at(-1)?.position??-1)-40.25625)).toBeLessThan(.002);
    expect(app.shows("00:40 / 02:40")).toBe(true);
  }
  await app.press("id:select-bass");
  expect(app.shows("00:39,787 – 00:40,412")).toBe(true);
  expect(app.shows("id:zoom-clip")).toBe(false);
  await app.press("id:select-keys");
  expect(app.shows(left)).toBe(true);
  await app.press("id:zoom-all");
  expect(app.shows("1×")).toBe(true);
  expect(app.shows(left)).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("pan without seeking: no draggable fake edge, no offscreen body gesture or marker, read-only overview",async()=>{
  for(const body of [rendered,{...state,sourcePeaks}]) {
    const app=await appWith(body);
    await app.waitFor("id:zoom-clip");
    await app.press("id:zoom-clip");
    await app.press("id:pan-left");
    expect(app.shows(left)).toBe(!!body.report);
    expect(app.shows(right)).toBe(false);
    await app.press("id:pan-right");
    await app.press("id:pan-right");
    expect(app.shows(left)).toBe(false);
    expect(app.shows(right)).toBe(!!body.report);
    await app.touch([{id:1,actions:[{type:"down",target:region,position:{x:2,y:31}},
      {type:"move",position:{x:34,y:31}}]}]);
    expect(app.shows("id:ghost-keys")).toBe(false);
    await app.touch([{id:1,actions:[{type:"up"}]}]);
    await app.press("id:pan-right");
    expect(app.shows(left)).toBe(false);
    expect(app.shows(right)).toBe(false);
    expect(app.accessibility(region)?.label?.includes("Dạng sóng nguồn")).toBe(false);
    await app.drag(region,{x:34});
    await app.press("id:overview",{position:{x:0,y:12}});
    expect(app.enabled("id:pan-left")).toBe(false);
    expect(app.shows("00:00,000 – 00:00,625")).toBe(true);
    await app.press("id:overview",{position:{x:app.layout("id:overview")!.width-1,y:12}});
    expect(app.enabled("id:pan-right")).toBe(false);
    expect(app.shows("02:39,375 – 02:40,000")).toBe(true);
    expect(app.audio()).toEqual([]);
    expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  }
});

test("zoomed placement, left and right trim use the same sample scale and one POST; undo unaffected",async()=>{
  for(const target of [region,left,right]) {
    const app=await open("./main.tsx",{...small,network:{
      "GET */api/state":{body:rendered},
      "POST */api/mix":req=>({body:{...state,revision:8,project:{...project,
        tracks:[{...key,...JSON.parse(req.body!).changes},bass]}}})
    }});
    await app.waitFor("id:zoom-clip");
    await app.press("id:zoom-clip");
    const x=target===right?-30:30;
    const delta=Math.round(x*30000/app.layout(region)!.width);
    const changes=target===region?{startFrame:start+delta}:target===left?
      {startFrame:start+delta,trimInFrame:delta,trimOutFrame:0}:{trimInFrame:0,trimOutFrame:count+delta};
    await app.dragAndHold(target,{x});
    expect(app.shows("id:ghost-keys")).toBe(true);
    expect(app.requests().every(q=>q.method==="GET")).toBe(true);
    await app.drop();
    await app.waitFor("Chưa có bản nghe thử cho r8");
    expect(app.requests().filter(q=>q.method==="POST").map(q=>JSON.parse(q.body!))).toEqual([
      {revision:7,trackId:key.id,changes}
    ]);
    expect(app.enabled("id:undo")).toBe(true);
    expect(app.shows("256×")).toBe(true);
  }
});

test("changing view cancels an active pointer; pan back, out-of-window releases or scale reset never save",async()=>{
  const app=await appWith();
  await app.waitFor("id:zoom-clip");
  for(const button of ["pan-left","zoom-out","zoom-all"]) {
    await app.press("id:zoom-clip");
    await app.touch([{id:1,actions:[{type:"down",target:region,position:{x:270,y:31}},
      {type:"move",position:{x:302,y:31}}]}]);
    expect(app.shows("id:ghost-keys")).toBe(true);
    await app.press("id:"+button);
    expect(app.shows("id:ghost-keys")).toBe(false);
    await app.touch([{id:1,actions:[{type:"up"}]}]);
  }
  await app.press("id:zoom-clip");
  await app.drag(region,{x:308});
  expect(app.shows("id:ghost-keys")).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});

test("duration changes invalidate an old window; playhead focus and panning never request audio",async()=>{
  let data:object=rendered;
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":()=>({body:data})}});
  await app.waitFor("id:zoom-clip");
  await app.press("id:zoom-clip");
  await app.press("id:zoom-player");
  expect(app.shows("00:00,000 – 00:00,625")).toBe(true);
  expect(app.shows(left)).toBe(false);
  await app.press("id:pan-right");
  expect(app.shows("00:00,312 – 00:00,937")).toBe(true);
  data={...state,revision:8,project:{...project,bars:1}};
  await app.press("id:refresh");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.shows("1×")).toBe(true);
  expect(app.shows("id:zoom-clip")).toBe(false);
  expect(app.enabled("id:pan-right")).toBe(false);
  expect(app.layout("id:ruler")?.clipped).toBe(false);
  expect(app.audio()).toEqual([]);
  expect(app.requests().every(r=>r.method==="GET")).toBe(true);
});

test("a trim superseded by zoom during the final GET sends no stale edit",async()=>{
  let reads=0;
  const app=await open("./main.tsx",{...small,network:{
    "GET */api/state":()=>({body:rendered,delay:++reads>1?500:0})
  }});
  await app.waitFor("id:zoom-clip");
  await app.press("id:zoom-clip");
  await app.drag(right,{x:-16});
  await app.press("id:pan-left");
  await app.press("id:pan-right");
  await app.waitFor("Bản dựng hoặc vùng chọn đã thay đổi. Dựng thử lại trước khi cắt.");
  expect(app.shows(left)).toBe(true);
  expect(app.shows(right)).toBe(true);
  expect(app.requests().map(q=>q.method)).toEqual(["GET","GET"]);
  expect(app.enabled("id:undo")).toBe(false);
});

const longLanes=()=>Array.from({length:11},(_,i)=>({...key,id:"wav"+i,name:"WAV "+i,file:"Inputs/"+i+".wav",startFrame:0}));
const lanes="id:lane-scroll",fit="id:zoom-clip";
test("12 tracks: fit a 250 ms clip off-screen in both axes, then fit again after scrolling without changing zoom",async()=>{
  const air={...key,startFrame:12084000};
  const current={...project,bpm:60,tracks:[...longLanes(),air]};
  const app=await appWith({...state,project:current,sourcePeaks:{...sourcePeaks,frames:12000}});
  await app.waitFor(region);
  await app.scroll(lanes,2500);
  await app.press("id:select-keys");
  await app.press("id:nav-mix");
  await app.press("id:nav-arrange");
  await app.waitFor("Vừa clip");
  expect(app.layout(region)?.clipped).toBe(false);
  for(let i=0;i<2;i++) {
    await app.scroll(lanes,-2500);
    expect(app.layout(region)?.clipped).toBe(true);
    expect(app.accessibility(region)?.label?.includes("Dạng sóng nguồn")).toBe(false);
    await app.press(fit);
    expect(app.layout(region)?.clipped).toBe(false);
    expect(app.shows("256×")).toBe(true);
    expect(app.shows("04:11,375 – 04:12,375")).toBe(true);
    expect(app.accessibility(region)?.label).toContain("Dạng sóng nguồn");
    expect(app.shows(left)).toBe(false);
  }
  await app.keyboard.press("up");
  expect(app.accessibility(region)?.selected).toBe(true);
  const y=app.layout(region)!.y;
  await app.press(fit);
  expect(app.layout(region)!.y).toBe(y);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.audio()).toEqual([]);
});

test("marker fit reveals its own lane only on request, not for +/- or sync, and forgets removed IDs",async()=>{
  const rows=[bass,...longLanes(),key];
  let data={...state,project:{...project,tracks:rows}};
  const app=await open("./main.tsx",{...small,network:{"GET */api/state":()=>({body:data})}});
  await app.waitFor(region);
  await app.scroll(lanes,2500);
  await app.press("id:select-keys");
  await app.scroll(lanes,-2500);
  for(const id of ["zoom-in","zoom-out","refresh"]) {
    await app.press("id:"+id);
    await app.waitUntil(()=>app.enabled("id:refresh"));
    expect(app.layout(region)?.clipped).toBe(true);
  }
  expect(app.shows("Mốc WAV")).toBe(true);
  await app.press(fit);
  expect(app.shows("8×")).toBe(true);
  expect(app.shows("00:30,000 – 00:50,000")).toBe(true);
  expect(app.layout(region)?.clipped).toBe(false);
  expect(app.accessibility(region)?.label).toContain("Chưa rõ độ dài");
  await app.scroll(lanes,-2500);
  data={...data,revision:8,project:{...project,tracks:rows.slice(0,-1)}};
  await app.press("id:refresh");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.shows(region)).toBe(false);
  expect(app.shows(fit)).toBe(false);
  expect(app.accessibility("id:region-bass")?.selected).toBe(true);
  expect(app.layout("id:region-bass")?.clipped).toBe(false);
  await app.press("id:select-wav0");
  const y=app.layout("id:region-wav0")!.y;
  await app.press(fit);
  expect(app.layout("id:region-wav0")!.y).toBe(y);
  expect(app.shows("00:00,000 – 00:20,000")).toBe(true);
  expect(app.requests().every(q=>q.method==="GET" && q.url.endsWith("/api/state"))).toBe(true);
  expect(app.audio()).toEqual([]);
});


test("WAV time strip: natural width, then whole duration, then nothing; one measured pair per lane",()=>{
  const labels=Array.from({length:16},()=>clipTimeLabel());
  const full="0,62581 s → 0,82581 s";
  let reads=0;
  const c={font:"550 12px sans-serif",measureText:(s:string)=>{reads++;return {width:s.includes("→")?130:42};}};
  const one=axis(timeView(57600),554), two=axis(fitClip(57600,30039,9600),554);
  for(let draw=0;draw<80;draw++) {
    const room=(draw%2?two:one).visible(30039,9600)-20;
    for(const fit of labels) expect(fit(c,30039,9600,room,1)).toBe(draw%2?full:"200 ms");
  }
  expect(reads).toBe(32);
  const fit=labels[0];
  expect(fit(c,30039,9600,130,1)).toBe(full);
  expect(fit(c,30039,9600,42,1)).toBe("200 ms");
  expect(fit(c,30039,9600,41.99,1)).toBe("");
  expect(reads).toBe(32);
  expect(fit(c,30039,9600,90,1.2)).toBe("200 ms");
  expect(reads).toBe(34);
  c.font="600 14px sans-serif";
  expect(fit(c,30039,9600,90,1.2)).toBe("200 ms");
  expect(reads).toBe(36);
  expect(fit(c,30039,9600,90,1.2,2)).toBe("200 ms");
  expect(reads).toBe(38);
  expect(fit(c,30040,9600,180,1.2)).toBe("0,62583 s → 0,82583 s");
  expect(fit(c,30040,9601,90,1.2)).toBe("0,20002 s");
  expect(fit(c,12287999,1,90,1)).toBe("1 mẫu");
  expect(fit(c,12287999,1,180,1)).toBe("255,99998 s → 256 s");
  for(const n of [null,0,-1,.5]) expect(fit(c,0,n,200,1)).toBe("");
  expect(fit({font:"550 12px sans-serif",measureText:()=>({width:NaN})},0,48,90,1)).toBe("");
});

test("cropping either edge never substitutes viewport endpoints or visible duration",()=>{
  const fit=clipTimeLabel();
  const c={font:"550 12px sans-serif",measureText:(s:string)=>({width:s.includes("→")?120:42})};
  for(const first of [start+4800,start+4800-30000]) {
    const v=timeView(total,256,first+15000);
    const width=axis(v,554).visible(start,count);
    expect(width).toBeLessThan(90);
    expect(fit(c,start,count,width-20,1)).toBe("200 ms");
    expect(fit(c,start,count,axis(v,970).visible(start,count)-20,1)).toBe("40 s → 40,2 s");
  }
});

test("reported WAV endpoints stay accessible in project frames through zoom; never infer them from a raw reading",async()=>{
  const sibling={...key,id:"second",file:"Inputs/Second.wav",startFrame:48_000};
  const p={...project,tracks:[key,sibling]};
  let data:object={...rendered,project:p};
  const app=await open("./main.tsx",{...small,clock:{},network:{"GET */api/state":()=>({body:data})}});
  const exact="Từ mẫu 1920000 đến trước mẫu 1929600 trên bản phối";
  const label=()=>app.accessibility("id:selection-heading")?.label;
  const check=()=>{
    expect(label()).toContain(exact);
    expect(app.accessibility(region)?.label).toContain("Kết thúc 40,2 s. "+exact);
    expect(app.texts()).toContain("40 s");
    expect(app.texts()).toContain("40,2 s");
    expect(app.texts()).toContain("VÙNG ĐÃ CHỌN");
  };
  await app.waitFor("id:zoom-clip");
  check();
  await app.press("id:zoom-clip");
  await app.press("id:pan-left");
  check();
  await app.press("id:pan-right");
  await app.press("id:pan-right");
  check();
  await app.press(region);
  await app.keyboard.press("down");
  expect(label()).toBe("Vùng đã chọn");
  await app.keyboard.press("up");
  check();
  data={...state,revision:8,project:p,sourcePeaks};
  await app.clock!.fastForward(5500);
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(label()).toBe("Vùng đã chọn");
  expect(app.accessibility(region)?.label?.includes("đến trước mẫu")).toBe(false);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  expect(app.audio()).toEqual([]);
});

async function lateWindow(bpm:number,bars:number,startFrame:number) {
  const frames=Math.round(48_000*240*bars/bpm);
  const body={...rendered,rangeExportAvailable:true,rangePreviewId:"c".repeat(32),
    project:{...project,bpm,bars,tracks:[{...key,startFrame}]},
    report:{...report,frames,duration:frames/48_000,tracks:[{...row,startFrame,paddedFrames:frames-count}]}};
  const app=await open("./main.tsx",{...small,clock:{},network:{"GET */api/state":{body}}});
  await app.waitFor("id:zoom-clip");
  await app.waitUntil(()=>app.enabled("id:play"));
  const press=(id:string)=>app.press("id:"+id);
  const check=(scale:number,first:number)=>{
    const end=first+Math.round(frames/scale);
    expect(app.shows(scale+"×")).toBe(true);
    expect(app.accessibility("id:range-frames")?.name).toBe("Mẫu ["+first+", "+end+")");
    expect(app.accessibility("id:seek-window")?.label).toContain("mẫu "+first);
    expect(app.accessibility("id:export-range")?.label).toContain("từ mẫu "+first+" đến trước mẫu "+end);
    expect(app.accessibility(region)?.selected).toBe(true);
    expect(app.shows("id:ghost-keys") || app.enabled("id:undo")).toBe(false);
    expect(app.layout(region)?.width).toBe(app.layout("id:ruler")?.width);
  };
  return {app,press,check};
}

test("zoom reversals keep exact sample bounds across mixed parity, resize and Inspector",async()=>{
  // BPM, clip start, expected fitted left boundary, expected 64× left boundary.
  // The 200 ms clip is inside the project; neither scale clamps at the ends.
  for(const [bpm,startFrame,first,wide] of [
    [191,2_845_042,2_834_764,2_819_685], // 30157 → 60314
    [181,2_684_260,2_673_149,2_657_237], // 31823 → 63646
    [199,2_788_365,2_778_693,2_764_221], // 28945 → 57889
    [127,5_641_814,5_623_937,5_601_260]  // 45354 → 90709
  ]) {
    const {app,press,check}=await lateWindow(bpm,64,startFrame);
    const initial=app.requests().length;
    await press("zoom-clip");check(128,first);
    for(let i=0;i<6;i++) {
      await press("zoom-out");check(64,wide);
      if(i===1 || i===4) {
        await press("inspector");
        if(i===1) await app.setViewport(1440,960); else await app.setViewport(1024,660);
        check(64,wide);
      }
      await press("zoom-in");check(128,first);
    }
    expect(app.requests().length).toBe(initial);
    expect(app.audio()).toEqual([]);
    // NSH's headless player caps seeks at one minute. Later positions test geometry only.
    if(first>=60*48_000) continue;
    await press("seek-window");
    await app.waitUntil(()=>app.audio().some(c=>c.command==="seek"));
    expect(Math.round(app.audio().at(-1)!.position!*48_000)).toBe(first);
    const width=app.layout("id:ruler")!.width;
    await app.press("id:ruler",{position:{x:width-1,y:12}});
    const length=Math.round(Math.round(48_000*240*64/bpm)/128);
    expect(Math.round(app.audio().at(-1)!.position!*48_000)).toBe(first+Math.floor((width-1)*length/width));
    expect(app.audio().filter(c=>c.command==="seek").length).toBe(2);
    expect(app.requests().slice(initial).map(q=>q.method)).toEqual(["GET"]);
    check(128,first);
  }
});

test("zoom reversals: real edge clamps re-center once; first zoom still uses clip or player",async()=>{
  const frames=120_628; // Two bars, 191 BPM.
  for(const end of [false,true]) {
    const {app,press,check}=await lateWindow(191,2,end?frames-count:0);
    await press("zoom-clip");check(4,end?frames-30_157:0);
    // 2× must clamp. Subsequent reversals use that visible center, not a hidden old anchor.
    for(let i=0;i<3;i++) {
      await press("zoom-out");check(2,end?frames-60_314:0);
      await press("zoom-in");check(4,end?75_393:15_079);
    }
    await press("zoom-clip");check(4,end?frames-30_157:0);
    expect(app.audio()).toEqual([]);
    expect(app.requests().length).toBe(1);
  }
  const {app,press,check}=await lateWindow(191,2,45_600);
  await press("zoom-in");check(2,20_243); // Clip center 50,400.
  await press("zoom-all");
  const width=app.layout("id:ruler")!.width;
  await app.press("id:ruler",{position:{x:width/2,y:12}});
  await press("zoom-in");check(2,30_157); // Playhead at 60,314.
  expect(app.audio().filter(c=>c.command==="seek").length).toBe(1);
  expect(app.requests().length).toBe(1);
});

// The preview clock only selects a page. It must not move an in-range head,
// alter the zoom scale or invent a sample at the exclusive EOF.
test("optional follow pages use half-open integer boundaries and clamp at both ends",()=>{
  const v=timeView(336350,8,0);
  expect(v).toEqual({first:0,count:42044,end:42044,total:336350,scale:8});
  expect(followPage(v,0)).toBe(v);
  expect(followPage(v,42043)).toBe(v);
  expect(followPage(v,42044)).toEqual({...v,first:42044,end:84088});
  expect(followPage(v,126133)).toEqual({...v,first:126132,end:168176});
  const last=followPage(v,336349);
  expect(last).toEqual({...v,first:294306,end:336350});
  expect(followPage(last,336349)).toBe(last);
  expect(followPage(last,0)).toEqual(v);
  expect(followPage(last,336350)).toBe(last);
  for(const bad of [-1,NaN,Infinity,1.5]) expect(followPage(v,bad)).toBe(v);
  const all=timeView(v.total);
  expect(followPage(all,10000)).toBe(all);
  const manual={...v,first:21022,end:63066};
  expect(followPage(manual,63066)).toEqual({...v,first:63066,end:105110});
  expect(followPage(manual,0)).toEqual(v);
});

test("optional follow starts off, only follows active playback and manual/lifecycle actions turn it off",async()=>{
  let data:object=rendered;
  const app=await open("./main.tsx",{...small,clock:{},network:{"GET */api/state":()=>({body:data})}});
  await app.waitFor("id:zoom-clip");
  expect(app.shows("id:auto-follow")).toBe(false);
  await app.press("id:zoom-clip");
  const fitted="00:39,787 – 00:40,412";
  expect(app.shows(fitted)).toBe(true);
  expect(app.accessibility("id:auto-follow")?.selected).toBe(false);
  await app.press("id:auto-follow");
  expect(app.accessibility("id:auto-follow")?.selected).toBe(true);
  expect(app.shows(fitted)).toBe(true);
  expect(app.audio()).toEqual([]);
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  await app.waitFor("00:00,000 – 00:00,625");
  expect(app.accessibility("id:auto-follow")?.selected).toBe(true);
  expect(app.audio().filter(q=>q.command==="seek").length).toBe(0);
  await app.press("id:pan-right");
  expect(app.accessibility("id:auto-follow")?.selected).toBe(false);
  expect(app.shows("00:00,312 – 00:00,937")).toBe(true);
  await app.press("id:play");
  await app.waitFor("Phát");
  await app.press("id:auto-follow");
  expect(app.shows("00:00,312 – 00:00,937")).toBe(true);
  await app.press("id:nav-mix");
  await app.press("id:nav-arrange");
  expect(app.accessibility("id:auto-follow")?.selected).toBe(false);
  await app.press("id:auto-follow");
  expect(app.accessibility("id:auto-follow")?.selected).toBe(true);
  data={...rendered,previewUrl:previewUrl.replace("aaaaaaaaaaaa","cccccccccccc")};
  await app.press("id:refresh");
  await app.waitUntil(()=>app.accessibility("id:auto-follow")?.selected===false);
  expect(app.audio().filter(q=>q.command==="seek").length).toBe(0);
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
});
