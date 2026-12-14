import { expect, test } from "nsh/test";
import { trimHandles, trimHit, trimMove } from "./trim-geometry";
import type { Project, Report, Track } from "./session";

const p:Project={name:"Edges",tracks:[],masterDb:0,bpm:96,bars:4};
const track=(start=48_000,first=12_000,out=108_000):Track=>({
  id:"wav",name:"Stem",instrument:"wav",pan:0,gainDb:0,solo:false,mute:false,lowDb:0,highDb:0,send:0,
  startFrame:start,trimInFrame:first,trimOutFrame:out
});
function bounce(t:Track,raw=144_000,rate=48_000,frames=480_000):Report {
  const convertedFrames=Math.ceil(raw*48_000/rate);
  const length=Math.max(0,Math.min(convertedFrames,t.trimOutFrame||convertedFrames)-(t.trimInFrame??0));
  const count=Math.min(length,Math.max(0,frames-(t.startFrame??0)));
  return {sampleRate:48_000,frames,duration:frames/48_000,channels:2,bits:24,peakDb:null,
    peaks:[],overSamples:0,clippedSamples:0,reductionDb:0,tracks:[{
      id:t.id,active:!t.mute,peakDb:null,sourceFrames:raw,paddedFrames:frames-count,
      ...(rate!==48_000?{sourceSampleRate:rate,convertedFrames}:{}),
      ...(t.startFrame?{startFrame:t.startFrame}:{}),
      ...(t.trimInFrame?{trimInFrame:t.trimInFrame}:{}),
      ...(t.trimOutFrame?{trimOutFrame:t.trimOutFrame}:{}),
      ...(t.startFrame || t.trimInFrame || t.trimOutFrame?{placedFrames:count}:{})
    }]};
}

test("trim: only the inside eight points hit each handle, leaving room to move the clip",()=>{
  const t=track(), r=bounce(t), g=trimHandles(p,t,r,480)!;
  expect([g.left,g.right]).toEqual([48,144]);
  expect([47.99,48,55.99,56,135.99,136,143.99,144].map(x=>trimHit(g,x)))
    .toEqual([null,"left","left",null,null,"right","right",null]);
  expect(trimHit(g,NaN)).toBe(null);
  expect(trimHit(null,0)).toBe(null);
  expect(trimHandles(p,t,r,160)?.left).toBe(16); // 32 points visible.
  for(const width of [159.99,0,Infinity,NaN]) expect(trimHandles(p,t,r,width)).toBe(null);
  const short=track(461_000,0,0);
  expect(trimHandles(p,short,bounce(short),480)).toBe(null); // Source long, visible span tiny.
});

test("trim: both edges use the converted 48 kHz clock and keep a retained marker at its original time",()=>{
  const t={...track(17_003,317,0),mute:true};
  for(const [rate,k] of [[44_100,48_002],[48_000,48_001],[96_000,48_001]]) {
    const r=bounce(t,rate+1,rate), original=JSON.stringify(r);
    const g=trimHandles(p,t,r,4800)!;
    const left=trimMove(g,"left",5.15,false)!;
    expect(left).toEqual({startFrame:17_518,trimInFrame:832,trimOutFrame:0,count:k-832});
    expect(left.startFrame+2400-left.trimInFrame).toBe(19_086);
    expect(trimMove(g,"left",-999,false)).toEqual({
      startFrame:16_686,trimInFrame:0,trimOutFrame:0,count:k});
    expect(trimMove(g,"right",-5.15,false)).toEqual({
      startFrame:17_003,trimInFrame:317,trimOutFrame:k-515,count:k-832});
    expect(JSON.stringify(r)).toBe(original);
  }
});

test("trim: a real end at song EOF is editable, an overflow of one frame is not a right edge",()=>{
  const t=track(396_000,21_000,0);
  const exact=trimHandles(p,t,bounce(t,105_000),480)!;
  const overflow=trimHandles(p,t,bounce(t,105_001),480)!;
  expect(trimHit(exact,479)).toBe("right");
  expect(trimMove(exact,"right",-5,false)?.trimOutFrame).toBe(100_000);
  expect(overflow.right).toBe(null);
  expect(trimHit(overflow,479)).toBe(null);
  expect(trimMove(overflow,"right",-5,false)).toBe(null);
  expect(trimMove(overflow,"left",100,true)).toEqual({
    startFrame:479_999,trimInFrame:104_999,trimOutFrame:0,count:1});
  const shorter=track(396_000,21_000,90_000);
  for(const source of [105_000,136_000]) {
    const g=trimHandles(p,shorter,bounce(shorter,source),480)!;
    // Snap to beat 16 at N, not beat 15 or the last frame N-1.
    expect(trimMove(g,"right",10,true)).toEqual({
      startFrame:396_000,trimInFrame:21_000,trimOutFrame:source===105_000?0:105_000,count:84_000});
  }
});

test("trim: never empty, no negative placement, preserve an explicit EOF and off-grid origins",()=>{
  const t=track(4567,39_013,144_000), g=trimHandles(p,t,bounce(t),480)!;
  expect(trimMove(g,"left",-600,true)).toEqual({
    startFrame:0,trimInFrame:34_446,trimOutFrame:144_000,count:109_554});
  expect(trimMove(g,"left",500,false)).toEqual({
    startFrame:109_553,trimInFrame:143_999,trimOutFrame:144_000,count:1});
  expect(trimMove(g,"right",-500,true)).toEqual({
    startFrame:4567,trimInFrame:39_013,trimOutFrame:39_014,count:1});
  expect(trimMove(g,"right",20,true)).toBe(null); // No implicit conversion of explicit out to 0.
  const off=track(122_400,32_000,142_400), h=trimHandles(p,off,bounce(off,200_000),480)!;
  expect(trimMove(h,"left",0,true)).toBe(null);
  expect(trimMove(h,"right",0,true)).toBe(null);
  expect(trimMove(h,"left",NaN,false)).toBe(null);
  expect(trimMove(h,"left",5,true)).toBe(null); // Would snap behind the drag.
  expect(trimMove(h,"right",-5,true)).toBe(null);
  expect(trimMove(h,"left",-5,true)?.startFrame).toBe(120_000);
});

test("trim: the 180-second source cut limit is independent of 256-second arrangements",()=>{
  const long={...p,bpm:60,bars:64}, cap=8_640_000;
  const handles=(t:Track)=>trimHandles(long,t,bounce(t,cap+60_000,48_000,12_288_000),12_288);
  const g=handles(track(120_000,cap-60_000,0))!;
  expect(g.right).toBe(null); // True EOF exists but is beyond editable cuts.
  expect(trimMove(g,"left",100,false)).toEqual({
    startFrame:180_000,trimInFrame:cap,trimOutFrame:0,count:60_000});
  const h=handles(track(120_000,cap-60_000,cap-1000))!;
  expect(trimMove(h,"right",100,false)?.trimOutFrame).toBe(cap);
  expect(handles(track(0,cap,0))).toBe(null);
});

test("trim: snap around every half beat without accumulating rounding error",()=>{
  const t=track(0,0,0);
  for(const bpm of [96,137,199]) {
    const long={...p,bpm,bars:64}, total=Math.round(256*2_880_000/bpm);
    const g=trimHandles(long,t,bounce(t,total,48_000,total),total)!;
    for(let beat=1;beat<=256;beat++) {
      const a=Math.round((beat-1)*2_880_000/bpm), b=Math.round(beat*2_880_000/bpm);
      const halfway=Math.floor((a+b)/2);
      expect(trimMove(g,"left",halfway,true)?.startFrame??0).toBe(a);
      expect(trimMove(g,"right",halfway+1-total,true)?.count??total).toBe(b);
    }
  }
});

test("trim: stale placement, unavailable audio or inconsistent source lengths never create handles",()=>{
  const t=track(), r=bounce(t), row=r.tracks[0];
  expect(trimHandles(p,t,null,480)).toBe(null);
  expect(trimHandles(p,{...t,instrument:"guitar"},r,480)).toBe(null);
  expect(trimHandles({...p,bpm:97},t,r,480)).toBe(null);
  expect(trimHandles(p,{...t,startFrame:78},r,480)).toBe(null);
  expect(trimHandles(p,{...t,trimInFrame:12},r,480)).toBe(null);
  for(const invalid of [{sourceFrames:undefined},{placedFrames:96_001},{sourceSampleRate:44_100},
      {sourceSampleRate:96_000,convertedFrames:144_000},{sourceSampleRate:32_000}]) {
    expect(trimHandles(p,t,{...r,tracks:[{...row,...invalid}]},480)).toBe(null);
  }
  expect(trimHandles(p,t,bounce(t,108_000-1),480)).toBe(null); // Saved out beyond new EOF.
  for(const invalid of [track(480_000,0,0),track(0,144_000,0),track(0,100,100)]) {
    expect(trimHandles(p,invalid,bounce(invalid),480)).toBe(null);
  }
});
