// One measured row, not a second audio file. Its owner invalidates it on a
// different revision/source epoch, even if the ID and frame count coincide.
import type { clipSpan } from "./arrangement-geometry";
import type { Track } from "./session";

export type SourcePeaks={id:string;frames:number;bins:number[]};
type Span=ReturnType<typeof clipSpan>;

export function sourceBins(row:SourcePeaks|null|undefined,id:string,span:Span) {
  const {start,total,count,outside}=span;
  if(!row || !id || row.id!==id || outside || !count || !Number.isSafeInteger(count) || count<1 ||
      !Number.isSafeInteger(start) || start<0 || !Number.isSafeInteger(total) ||
      start+count>total || row.frames!==count || !Array.isArray(row.bins) ||
      row.bins.length!==Math.min(96,count)) return null;
  for(const peak of row.bins) if(!Number.isFinite(peak) || peak<0) return null;
  return row.bins;
}

// In a project with no bounce, the measured source row can describe its
// own read-only footprint. It never supplies a duration to the hit tests,
// trim handles, transport, ghost or selection-info report.
export function sourceDisplay(row:SourcePeaks,track:Track,span:Span,marker:boolean) {
  if(track.instrument!=="wav" || (track.startFrame??0)!==span.start) return null;
  const first=track.trimInFrame??0, out=track.trimOutFrame??0;
  if(!Number.isSafeInteger(first) || first<0 || first>180*48_000 ||
     !Number.isSafeInteger(out) || out<0 || out>180*48_000 ||
     (out!==0 && (out<=first || row.frames>out-first))) return null;
  const extent=marker && span.count===null?{...span,count:row.frames}:span;
  const bins=sourceBins(row,track.id,extent);
  return bins?{bins,frames:row.frames}:null;
}

// Absolute source sample peaks, before gain and effects. Preserve the full
// time axis; mask the grip areas rather than squeezing the time scale into
// the gap between them. Never invent a minimum height for silence. Constrain
// only the height, not the data, if a measured peak exceeds full scale.
type Paint={fillRect:(x:number,y:number,w:number,h:number)=>void};
export function paintSource(c:Paint,bins:readonly number[],left:number,width:number,top:number,bottom:number,
  gripLeft:number,gripRight:number) {
  const height=bottom-top, count=bins.length;
  if(!count || count>96 || width<1 || height<=0 ||
      ![left,width,top,bottom,gripLeft,gripRight].every(Number.isFinite)) return;
  const columns=Math.min(count,Math.floor(width)), pitch=width/columns;
  const center=top+height/2, gap=pitch>=3?1:0;
  let first=0;
  for(let k=0;k<columns;k++) {
    const stop=Math.ceil((k+1)*count/columns);
    let peak=0;
    while(first<stop) peak=Math.max(peak,bins[first++]);
    if(!peak) continue;
    const x=Math.max(k*pitch,gripLeft), end=Math.min((k+1)*pitch-gap,width-gripRight);
    const amp=Math.min(1,peak)*height/2;
    if(end>x) c.fillRect(left+x,center-amp,end-x,amp*2);
  }
}
