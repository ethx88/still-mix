import { barFrame, clipSpan } from "./arrangement-geometry";
import type { Project, Report, Track } from "./session";

export const handleWidth=8, minClipWidth=32;
const maxTrim=180*48_000;
export type TrimSide="left"|"right";
export type TrimMove={startFrame:number;trimInFrame:number;trimOutFrame:number;count:number};
export type Geometry=Readonly<{
  left:number;right:number|null;width:number;project:Project;
  total:number;start:number;end:number;first:number;out:number;source:number;
}>;
const whole=(n:unknown):n is number=>typeof n==="number" && Number.isSafeInteger(n) && n>=0;

// Pass only a current bounce, never an estimated tail or a draft trim.
// Coordinates in points belong to the displayed span; the true exclusive
// end is kept separately because shortening the song need not trim the WAV.
export function trimHandles(project:Project,track:Track,report:Report|null|undefined,width:number):Geometry|null {
  if(track.instrument!=="wav" || !report || !Number.isFinite(width) || width<minClipWidth) return null;
  const {start,total,count,outside}=clipSpan(project,track,report);
  if(outside || !count || !whole(start) || width*count/total<minClipWidth) return null;
  const row=report.tracks.find(r=>r.id===track.id);
  if(!row || !whole(row.sourceFrames) || !row.sourceFrames || row.sourceFrames>0x7fffffff) return null;
  const rate=row.sourceSampleRate??48_000;
  if(rate!==48_000 && rate!==44_100 && rate!==96_000) return null;
  const source=row.convertedFrames??row.sourceFrames;
  if(source!==Math.ceil(row.sourceFrames*48_000/rate)) return null;
  const first=track.trimInFrame??0, out=track.trimOutFrame??0, stop=out||source;
  // An external replacement can leave saved cuts beyond EOF. Such an edit
  // cannot be undone with the service validator, so require repair first.
  if(!whole(first) || !whole(out) || first>maxTrim || out>maxTrim || first>=stop || stop>source) return null;
  if(first===maxTrim && start===0) return null; // Neither edge could move.
  const end=start+stop-first;
  const right=end<=total && stop<=maxTrim?width*end/total:null;
  return {left:width*start/total,right,width,project,total,start,end,first,out,source};
}

export function trimHit(g:Geometry|null,x:number):TrimSide|null {
  if(!g || !Number.isFinite(x)) return null;
  if(x>=g.left && x<g.left+handleWidth) return "left";
  if(g.right!==null && x>=g.right-handleWidth && x<g.right) return "right";
  return null;
}

// The last beat boundary is legal for an exclusive out-point (unlike a
// start). Compute both neighbors from the origin, not a rounded beat width.
function nearestBeat(p:Project,frame:number) {
  const k=Math.min(p.bars*4-1,Math.floor(frame*p.bpm/(48_000*60)));
  const a=barFrame(p,k/4), b=barFrame(p,(k+1)/4);
  return frame-a<=b-frame?a:b;
}

// dx is cumulative from pointer-down. Null means no edit, including a
// return to an explicit EOF or an off-grid original with snap enabled.
export function trimMove(g:Geometry,side:TrimSide,dx:number,snap:boolean):TrimMove|null {
  if(!Number.isFinite(dx) || (side==="right" && g.right===null)) return null;
  const {total,start,end,first,out,source}=g;
  const left=side==="left", origin=left?start:end;
  const lo=left?Math.max(0,start-first):start+1;
  const hi=left?Math.min(total-1,end-1,start+maxTrim-first):Math.min(total,start+Math.min(source,maxTrim)-first);
  const delta=Math.round(dx*total/g.width);
  if(!delta) return null;
  const raw=origin+delta;
  // Hard stops override snap. Never snap across the original point to the
  // opposite side of a drag that began between beats.
  const target=snap && raw>lo && raw<hi?nearestBeat(g.project,raw):raw;
  const edge=Math.max(lo,Math.min(hi,target));
  if(delta>0?edge<=origin:edge>=origin) return null;
  if(left) {
    // Keep timeline - source constant for every retained sample.
    return {startFrame:edge,trimInFrame:first+edge-start,trimOutFrame:out,count:Math.min(end,total)-edge};
  }
  const stop=first+edge-start;
  return {startFrame:start,trimInFrame:first,trimOutFrame:stop===source?0:stop,count:edge-start};
}
