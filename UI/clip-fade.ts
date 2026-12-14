import { clipSpan } from "./arrangement-geometry";
import type { TimeView } from "./arrangement-view";
import type { Project, Report, Track } from "./session";

const rate=48_000;
type Fade={start:number;count:number;incoming:number;outgoing:number};
const valid=(value:number)=>Number.isSafeInteger(value) && value>=0 && value<=rate;

// The engine shortens each fade to the portion actually placed, *after*
// conversion, source cuts and song-end clipping. A source peak row or a
// pending edit is not evidence that these gains were applied.
export function fadeEnvelope(project:Project,t:Track,report?:Report|null):Fade|null {
  if(!report || t.instrument!=="wav" || t.mute || (!t.solo && project.tracks.some(k=>k.solo))) return null;
  const {fadeInFrames:up=0,fadeOutFrames:down=0}=t;
  if(!valid(up) || !valid(down) || !(up || down)) return null;
  const {start,count,outside}=clipSpan(project,t,report);
  if(outside || !count || !Number.isSafeInteger(start) || start<0) return null;
  const rows=report.tracks.filter(r=>r.id===t.id), row=rows[0];
  if(rows.length!==1 || row.active!==true || !row.sourceFrames || !Number.isSafeInteger(row.sourceFrames) ||
      row.sourceFrames<1 || row.sourceFrames>0x7fffffff) return null;
  const hz=row.sourceSampleRate??rate;
  if((hz!==44_100 && hz!==rate && hz!==96_000) ||
      (row.convertedFrames??row.sourceFrames)!==Math.ceil(row.sourceFrames*rate/hz)) return null;
  const incoming=Math.min(count,up), outgoing=Math.min(count,down);
  const {fadeInFrames:appliedIn=0,fadeOutFrames:appliedOut=0}=row;
  if(appliedIn!==incoming || appliedOut!==outgoing) return null;
  return {start,count,incoming,outgoing};
}

// Same sample indices as engine.mixer._fade: zero at the first/last
// included sample, two simultaneous ramps multiply (not a crossfade).
export function fadeGain(f:Fade,i:number) {
  const tail=f.count-1-i;
  const a=i<f.incoming?i/Math.max(1,f.incoming-1):1;
  const b=tail<f.outgoing?tail/Math.max(1,f.outgoing-1):1;
  return a*b;
}

// Evaluate the original curve at the visible sample positions. No synthetic
// zero at the viewport boundary. Linear sections need only their endpoints;
// sample the quadratic overlap at up to 32 intervals, not once per frame.
export function fadePoints(f:Fade,v:TimeView) {
  const first=Math.max(0,v.first-f.start), last=Math.min(f.count-1,v.end-1-f.start);
  if(last<first || (first>=f.incoming && last<f.count-f.outgoing)) return [];
  const upEnd=Math.min(f.count-1,Math.max(1,f.incoming-1));
  const downStart=Math.max(0,Math.min(f.count-2,f.count-f.outgoing));
  const indices=[first,last];
  if(f.incoming && upEnd>first && upEnd<last) indices.push(upEnd);
  if(f.outgoing && downStart>first && downStart<last) indices.push(downStart);
  if(f.incoming && f.outgoing) {
    const a=Math.max(first,downStart), b=Math.min(last,upEnd);
    const steps=Math.min(32,b-a);
    for(let i=1;i<steps;i++) indices.push(a+Math.round((b-a)*i/steps));
  }
  return indices.sort((a,b)=>a-b).filter((k,i,all)=>!i || k!==all[i-1])
    .map(i=>({frame:f.start+i,gain:fadeGain(f,i)}));
}

const duration=(n:number)=>n && n<48?n+" mẫu":String(Number((n/48).toFixed(3))).replace(".",",")+" ms";
export function fadeSummary(f:Fade) {
  return "Vào "+duration(f.incoming)+" · Ra "+duration(f.outgoing);
}
