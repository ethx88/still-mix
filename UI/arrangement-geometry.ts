import type { Project, Report, Track } from "./session";

const rate=48_000;
const whole=(n:unknown):n is number=>typeof n==="number" && Number.isSafeInteger(n) && n>=0;

// As in engine/synth.py: round the absolute beat, never sum per-beat rounding.
// Match Python's ties-to-even rule for non-integral positions.
function atBeat(beat:number,bpm:number) {
  const x=beat*rate*60/bpm, lower=Math.floor(x);
  return x-lower===.5?lower+lower%2:Math.round(x);
}

// Bar indices are zero-based; index project.bars is the exclusive end.
export function barFrame(project:Project,bar:number) {
  return atBeat(4*Math.min(project.bars,Math.max(0,bar)),project.bpm);
}

// Display only: use the playhead's nearest sample, not a fractional beat in
// seconds. The next tick can round down onto this very sample. Never advance
// past the final beat when the player reports the exclusive project end.
export function transportBeat(project:Project,seconds:number) {
  const frame=Math.max(0,Math.round(seconds*rate));
  const last=project.bars*4-1;
  const beat=Math.min(last,Math.floor(frame*project.bpm/(rate*60)));
  return beat<last && frame>=barFrame(project,(beat+1)/4)?beat+1:beat;
}

export function arrangeSeek(x:number,width:number,total:number) {
  if(!Number.isFinite(x) || !Number.isFinite(width) || width<=0 || !whole(total) || !total) return 0;
  return Math.min(total-1,Math.max(0,Math.floor(x*total/width)));
}

type Span={total:number;start:number;count:number|null;outside:boolean};

// A placed interval is not a measurement of audibility. Muting a lane does not
// move its clip. Call with the current bounce only; unknown duration is not 0.
export function clipSpan(project:Project,track:Track,report?:Report|null):Span {
  const total=barFrame(project,project.bars);
  if(track.instrument!=="wav") return {total,start:0,count:total,outside:false};
  const start=track.startFrame??0, first=track.trimInFrame??0, end=track.trimOutFrame??0;
  const span:Span={total,start,count:null,outside:start>=total};
  if(report?.sampleRate!==rate || report.frames!==total) return span;
  const row=report.tracks.find(r=>r.id===track.id);
  if(!row || start!==(row.startFrame??0) || first!==(row.trimInFrame??0) ||
      end!==(row.trimOutFrame??0)) return span;
  // sourceFrames is *not* a 48 kHz length when conversion was required.
  if(row.sourceSampleRate!==undefined && row.sourceSampleRate!==rate && !whole(row.convertedFrames)) return span;
  const source=row.convertedFrames??row.sourceFrames;
  const count=row.placedFrames??(whole(row.paddedFrames)?total-row.paddedFrames:null);
  if(!whole(count) || count>Math.max(0,total-start) ||
     (row.paddedFrames!==undefined && row.paddedFrames!==total-count)) return span;
  if(source!==undefined) {
    if(!whole(source)) return span;
    const selected=Math.max(0,Math.min(source,end||source)-first);
    if(count!==Math.min(selected,Math.max(0,total-start))) return span;
  }
  return {...span,count};
}

// Positive metadata only: the report describes the native source clock
// and the equivalent length at 48 kHz. A missing pair (including the native
// 48 kHz path and older reports) is not evidence of the original file rate.
// Caller must first establish a current, confirmed bounce; no file I/O.
export function sourceConversionRate(project:Project,track:Track,report?:Report|null):44_100|96_000|null {
  if(track.instrument!=="wav" || typeof track.file!=="string" || !track.file.startsWith("Inputs/") ||
     !Array.isArray(project.tracks) || !project.tracks.length || project.tracks.length>16 ||
     project.tracks.some(t=>!t || typeof t.id!=="string" || !t.id || typeof t.mute!=="boolean" || typeof t.solo!=="boolean") ||
     !whole(project.bars) || project.bars<1 || project.bars>64 ||
     !whole(project.bpm) || project.bpm<60 || project.bpm>200 ||
     !report || report.sampleRate!==rate || report.channels!==2 || report.bits!==24 ||
     report.frames!==barFrame(project,project.bars) || report.duration!==report.frames/rate ||
     !Array.isArray(report.tracks) || report.tracks.length!==project.tracks.length ||
     new Set(project.tracks.map(t=>t.id)).size!==project.tracks.length ||
     !report.tracks.every((row,i)=>row?.id===project.tracks[i].id)) return null;
  const saved=project.tracks.find(t=>t.id===track.id), row=report.tracks.find(x=>x.id===track.id);
  if(!saved || saved.instrument!==track.instrument || saved.file!==track.file ||
     saved.mute!==track.mute || saved.solo!==track.solo ||
     (saved.startFrame??0)!==(track.startFrame??0) || (saved.trimInFrame??0)!==(track.trimInFrame??0) ||
     (saved.trimOutFrame??0)!==(track.trimOutFrame??0) || !row) return null;
  const hz=row.sourceSampleRate, native=row.sourceFrames, converted=row.convertedFrames;
  if((hz!==44_100 && hz!==96_000) || !whole(native) || native<1 || native>Math.floor(0xffffffff/2) ||
     !Number.isSafeInteger(native*rate) || !whole(converted) || converted!==Math.ceil(native*rate/hz) ||
     typeof track.mute!=="boolean" || typeof track.solo!=="boolean" ||
     row.active!==(!track.mute && (!project.tracks.some(t=>t.solo) || track.solo))) return null;
  const start=track.startFrame??0, first=track.trimInFrame??0, end=track.trimOutFrame??0;
  if(!whole(start) || start>64*4*rate-1 || !whole(first) || first>180*rate ||
     !whole(end) || end>180*rate || (end!==0 && end<=first) || !whole(row.paddedFrames) ||
     clipSpan(project,track,report).count===null) return null;
  // A muted, empty or out-of-song clip still has a known source clock.
  // The rate is not a claim that its samples contributed to the output.
  return hz;
}

// The built-in four-bar score is fixed by engine/synth.py:_bar. These are
// note onsets, not sample peaks or note-off times. Preserve swing and chords.
type Hit=[number,number]; // Beat within bar and pitch (or drum lane).
const harmony=[
  [33,[57,60,64,67],[64,72,69,67]],
  [29,[53,57,60,64],[65,69,72,76]],
  [36,[55,60,64,69],[72,67,64,69]],
  [31,[55,59,62,69],[71,69,67,62]]
] as const;
const pattern=harmony.map(([root,chord,melody],bar)=>{
  const guitar=[0,2,1,3,2,1,3,2].map((k,i):Hit=>[i/2+.024*(i%2),chord[k]]);
  const piano=chord.slice(1).map((note,i):Hit=>[i*.015,note]);
  [.51,1.52,2.01,3.03].forEach((beat,i)=>piano.push([beat,melody[i]]));
  const bass:Hit[]=[[0,root],[1.5,root+7],[2,root],[3.25,root+12]];
  // Drum lanes: kick, snare, closed hat, open hat.
  const drums:Hit[]=[[0,0],[bar%2?1.5:1.75,0],[2.5,0],[1.01,1],[3.01,1]];
  if(bar===3) drums.push([3.75,1]);
  for(let i=0;i<8;i++) drums.push([i/2+.023*(i%2),i===7?3:2]);
  drums.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
  return {guitar,piano,bass,drums};
});

export function score(project:Project,track:Track) {
  const notes:{frame:number;note:number}[]=[];
  const kind=track.instrument;
  if(kind!=="guitar" && kind!=="piano" && kind!=="bass" && kind!=="drums") return notes;
  for(let bar=0;bar<project.bars;bar++) {
    for(const [beat,note] of pattern[bar%4][kind]) {
      notes.push({frame:atBeat(4*bar+beat,project.bpm),note});
    }
  }
  return notes;
}
