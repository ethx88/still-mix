import { expect, test } from "nsh/test";
import { arrangeSeek, barFrame, clipSpan, score, transportBeat } from "./arrangement-geometry";
import type { Project, Report, Track } from "./session";

function lane(instrument:string,edit:Partial<Track>={}):Track {
  return {id:instrument,name:instrument,instrument,gainDb:0,pan:0,mute:false,solo:false,
    lowDb:0,highDb:0,send:0,...edit};
}
function project(bars=4,bpm=96):Project {
  return {name:"Frames",bpm,bars,masterDb:0,tracks:[]};
}
function report(patch:Partial<Report["tracks"][number]>={}):Report {
  return {frames:57_600,duration:1.2,sampleRate:48_000,channels:2,bits:24,peakDb:null,
    peaks:[],overSamples:0,clippedSamples:0,reductionDb:0,
    tracks:[{id:"other",peakDb:null,sourceFrames:1,paddedFrames:57_599},
            {id:"wav",active:true,peakDb:null,...patch}]};
}

test("arrangement: no invented WAV span, no stale width after tempo, trim or placement changes",()=>{
  const p=project(1,200), t=lane("wav",{startFrame:13});
  const r=report({startFrame:13,sourceFrames:1000,placedFrames:1000,paddedFrames:56_600});
  expect(clipSpan(p,t,null)).toEqual({start:13,count:null,total:57_600,outside:false});
  expect(clipSpan(p,t,r).count).toBe(1000);
  expect(clipSpan(project(1,199),t,r).count).toBe(null);
  expect(clipSpan(p,{...t,startFrame:14},r).count).toBe(null);
  expect(clipSpan(p,{...t,trimInFrame:1},r).count).toBe(null);
  expect(clipSpan(p,t,{...r,tracks:[]}).count).toBe(null);
  expect(clipSpan(p,t,report({startFrame:13,placedFrames:57_600})).count).toBe(null);
  expect(clipSpan(p,t,report({startFrame:13,sourceSampleRate:44_100,sourceFrames:441,paddedFrames:57_159})).count).toBe(null);
  expect(score(p,t)).toEqual([]);
});

test("arrangement: native and converted clock widths exclude intentional trims, not muted lanes",()=>{
  const p=project(1,200);
  const stereo=report({sourceFrames:96_001,sourceSampleRate:96_000,convertedFrames:48_001,paddedFrames:9599});
  expect(clipSpan(p,lane("wav"),stereo).count).toBe(48_001);
  const edit={startFrame:9000,trimInFrame:100,trimOutFrame:40_000};
  const src={sourceSampleRate:44_100,sourceFrames:44_101,convertedFrames:48_002};
  const r=report({...src,...edit,active:false,placedFrames:39_900,paddedFrames:17_700});
  expect(clipSpan(p,lane("wav",{...edit,mute:true}),r)).toEqual({
    total:57_600,start:9000,count:39_900,outside:false});
  const late={...edit,startFrame:16_000,trimOutFrame:46_000};
  expect(clipSpan(p,lane("wav",late),report({...src,...late,placedFrames:41_600,paddedFrames:16_000})).count).toBe(41_600);
  expect(clipSpan(p,lane("wav",edit),report({...edit,sourceFrames:99,placedFrames:0})).count).toBe(0);
});

test("arrangement: last-frame clip, off-grid saved placement, and both click edges",()=>{
  const p=project(1,200), last=57_599;
  const placed=(start:number,count:number)=>clipSpan(p,lane("wav",{startFrame:start}),
    report({startFrame:start,sourceFrames:777,placedFrames:count,paddedFrames:57_600-count}));
  expect(placed(last,1)).toEqual({total:57_600,start:last,count:1,outside:false});
  expect(placed(last+1,0)).toEqual({total:57_600,start:last+1,count:0,outside:true});
  expect(clipSpan(p,lane("wav",{startFrame:12_287_999})).outside).toBe(true);
  for(const width of [1,613.25,1192]) {
    expect(arrangeSeek(-3,width,57_600)).toBe(0);
    expect(arrangeSeek(width/2,width,57_600)).toBe(28_800);
    expect(arrangeSeek(width,width,57_600)).toBe(last);
    expect(arrangeSeek(width+2,width,57_600)).toBe(last);
  }
  expect(arrangeSeek(3,0,57_600)).toBe(0);
});

test("arrangement: exact score onsets match synth pitches, chord roll, swing and drum overlap",()=>{
  const p=project();
  expect(score(p,lane("piano")).slice(0,4)).toEqual([
    {frame:0,note:60},{frame:450,note:64},{frame:900,note:67},{frame:15_300,note:64}]);
  expect(score(p,lane("guitar"))[1]).toEqual({frame:15_720,note:64});
  expect(score(p,lane("bass"))[3]).toEqual({frame:97_500,note:45});
  const drums=score(p,lane("drums"));
  expect(drums.slice(0,3)).toEqual([{frame:0,note:0},{frame:0,note:2},{frame:15_690,note:2}]);
  expect(drums.length).toBe(53);
  expect(drums[52]).toEqual({frame:472_500,note:1});
  expect(clipSpan(p,lane("piano",{mute:true}))).toEqual({start:0,count:480_000,total:480_000,outside:false});
});

test("arrangement: 64-bar timing rounds absolute positions without cumulative error",()=>{
  expect(barFrame(project(64,60),64)).toBe(12_288_000);
  expect(barFrame(project(64,120),64)).toBe(6_144_000);
  const p=project(64,137);
  expect(barFrame(p,1)).toBe(84_088);
  expect(barFrame(p,64)).toBe(5_381_606); // Not 64 × 84,088.
  const drums=score(p,lane("drums"));
  expect(drums.length).toBe(848);
  expect(drums[847]).toEqual({frame:5_376_350,note:1});
  expect(drums.every((hit,i)=>hit.frame>=0 && hit.frame<5_381_606 && (!i || drums[i-1].frame<=hit.frame))).toBe(true);
});

test("transport clock uses rounded ruler beats, including the last frame and the exclusive end",()=>{
  for(let bpm=60;bpm<=200;bpm++) {
    const p=project(64,bpm);
    expect(transportBeat(p,0)).toBe(0);
    for(let beat=1;beat<p.bars*4;beat++) {
      const tick=barFrame(p,beat/4);
      if(transportBeat(p,(tick-1)/48000)!==beat-1 || transportBeat(p,tick/48000)!==beat ||
         transportBeat(p,(tick+1)/48000)!==beat) throw new Error("Grid mismatch at "+bpm+" BPM beat "+beat);
    }
    for(const bars of [1,4,64]) {
      const song=project(bars,bpm), end=barFrame(song,bars);
      expect(transportBeat(song,(end-1)/48000)).toBe(4*bars-1);
      expect(transportBeat(song,end/48000)).toBe(4*bars-1);
    }
  }
  const p=project(64,191), tick=barFrame(p,47);
  expect(tick).toBe(2_834_764);
  expect(transportBeat(p,(tick-.75)/48000)).toBe(187);
  expect(transportBeat(p,(tick-.25)/48000)).toBe(188);
});
