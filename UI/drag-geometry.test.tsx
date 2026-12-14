import { expect, test } from "nsh/test";
import { dragFrame, dragIntent, dragStart, ghostCount } from "./drag-geometry";
import type { Project, Report, Track } from "./session";

const p:Project={name:"Move",bpm:96,bars:4,tracks:[],masterDb:0};
const t:Track={id:"wav",instrument:"wav",name:"Keys",gainDb:0,pan:0,mute:false,solo:false,
  lowDb:0,highDb:0,send:0,startFrame:462_000,trimInFrame:12_000,trimOutFrame:36_000};
const report=(source:Partial<Report["tracks"][number]>):Report=>({
  sampleRate:48_000,channels:2,bits:24,duration:10,frames:480_000,peakDb:null,peaks:[],
  overSamples:0,clippedSamples:0,reductionDb:0,
  tracks:[{id:t.id,startFrame:t.startFrame,trimInFrame:t.trimInFrame,trimOutFrame:t.trimOutFrame,
    peakDb:null,placedFrames:18_000,paddedFrames:462_000,...source}]
});

test("move: hit only the WAV span or marker, never the label or empty space",()=>{
  const r={start:48_000,total:480_000,count:24_000,outside:false};
  for(const [x,yes] of [[49.99,false],[50,true],[74.99,true],[75,false],[100,false]] as const) {
    expect(dragStart(r,x,500)).toBe(yes);
  }
  for(const count of [null,1]) {
    const marker={...r,count};
    expect(dragStart(marker,44,500)).toBe(true);
    expect(dragStart(marker,57,500)).toBe(false);
    expect(dragStart({...marker,start:479_999},499,500)).toBe(true);
    expect(dragStart({...marker,start:480_000,outside:true},499,500)).toBe(false);
  }
  expect(dragStart({...r,count:0},50,500)).toBe(false);
  expect(dragStart({...r,start:0,count:null},-1,500)).toBe(false);
  expect(dragStart(r,50,0)).toBe(false);
  expect(dragStart(r,NaN,500)).toBe(false);
});

test("move: wait for horizontal intent and yield vertical motion to scrolling",()=>{
  expect(dragIntent(-4,4)).toBe("hold");
  expect(dragIntent(-4.1,4)).toBe("drag");
  expect(dragIntent(5,-4.5)).toBe("drag");
  expect(dragIntent(5,5)).toBe("cancel");
  expect(dragIntent(-7,8)).toBe("cancel");
  expect(dragIntent(NaN,2)).toBe("cancel");
});

test("move: use the grab offset, quantize only when asked, never snap to project EOF",()=>{
  expect(dragFrame(p,48_000,125,500,false)).toBe(168_000);
  expect(dragFrame(p,48_000,125,500,true)).toBe(180_000);
  expect(dragFrame(p,0,45,480,true)).toBe(30_000); // Tie goes to earlier beat.
  expect(dragFrame(p,8191,0,500,true)).toBe(8191);
  expect(dragFrame(p,8191,17,0,true)).toBe(8191);
  expect(dragFrame(p,8191,NaN,500,true)).toBe(8191);
  for(const snap of [true,false]) {
    expect(dragFrame(p,8191,-1000,500,snap)).toBe(0);
    expect(dragFrame(p,8191,1000,500,snap)).toBe(snap?450_000:479_999);
  }
  const long={...p,bpm:60,bars:64};
  expect(dragFrame(long,0,613.25,613.25,false)).toBe(12_287_999);
  expect(dragFrame(long,0,613.25,613.25,true)).toBe(12_240_000);
});

test("move: exact nearest beats and both sides of fractional half-beats over 64 bars",()=>{
  for(const bpm of [61,96,137,199,200]) {
    const long={...p,bpm,bars:64};
    const n=Math.round(256*2_880_000/bpm);
    for(let beat=1;beat<256;beat++) {
      const a=Math.round((beat-1)*2_880_000/bpm), b=Math.round(beat*2_880_000/bpm);
      const middle=Math.floor((a+b)/2);
      expect(dragFrame(long,0,middle,n,true)).toBe(a);
      expect(dragFrame(long,0,middle+1,n,true)).toBe(b);
      expect(dragFrame(long,0,b,n,true)).toBe(b);
    }
  }
});

test("move: a clipped WAV expands only to the selected source interval on its 48 kHz clock",()=>{
  for(const info of [{sourceFrames:48_000},
      {sourceSampleRate:44_100,sourceFrames:44_101,convertedFrames:48_002},
      {sourceSampleRate:96_000,sourceFrames:96_001,convertedFrames:48_001}]) {
    const r=report(info), old=JSON.stringify(r);
    expect(ghostCount(p,t,r,462_000)).toBe(18_000);
    expect(ghostCount(p,t,r,342_000)).toBe(24_000);
    expect(ghostCount(p,t,r,479_999)).toBe(1);
    expect(ghostCount(p,t,r,480_000)).toBe(0);
    expect(ghostCount(p,{...t,trimOutFrame:undefined},report({...info,trimOutFrame:undefined}),0))
      .toBe(("convertedFrames" in info?info.convertedFrames!:info.sourceFrames)-12_000);
    expect(JSON.stringify(r)).toBe(old);
  }
});

test("move: missing or stale source evidence never creates a ghost length",()=>{
  const r=report({sourceFrames:48_000});
  expect(ghostCount(p,t,null,100)).toBe(null);
  expect(ghostCount(p,{...t,instrument:"piano"},r,100)).toBe(null);
  expect(ghostCount({...p,bpm:97},t,r,100)).toBe(null);
  expect(ghostCount(p,{...t,startFrame:30},r,100)).toBe(null);
  expect(ghostCount(p,{...t,trimInFrame:30},r,100)).toBe(null);
  expect(ghostCount(p,t,report({}),100)).toBe(null);
  expect(ghostCount(p,t,report({sourceFrames:44_100,sourceSampleRate:44_100}),100)).toBe(null);
  expect(ghostCount(p,t,report({sourceFrames:48_000,placedFrames:24_000}),100)).toBe(null);
});
