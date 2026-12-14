import { barFrame, clipSpan } from "./arrangement-geometry";
import type { Project, Report, Track } from "./session";

// The caller filters for WAV lanes. Hit-test the displayed interval, not the
// whole row or its label. Tiny/unknown clips have only a start marker.
export function dragStart(span:ReturnType<typeof clipSpan>,x:number,width:number):boolean {
  const {total,start,count,outside}=span;
  if(outside || !Number.isFinite(width) || width<=0 || !Number.isFinite(x) || x<0 || x>=width ||
     !Number.isSafeInteger(total) || !Number.isSafeInteger(start) || start<0 || start>=total ||
     (count!==null && (!Number.isSafeInteger(count) || count<=0 || count>total-start))) return false;
  const left=width*start/total;
  if(count===null || width*count/total<1) {
    const marker=Math.min(width-1,Math.floor(left));
    return Math.abs(x-marker)<=6;
  }
  return x>=left && x<width*(start+count)/total;
}

export function dragIntent(dx:number,dy:number):"hold"|"drag"|"cancel" {
  if(!Number.isFinite(dx) || !Number.isFinite(dy)) return "cancel";
  const x=Math.abs(dx), y=Math.abs(dy);
  if(Math.max(x,y)<=4) return "hold";
  return x>y?"drag":"cancel";
}

// dx is measured from pointer-down, not the last move. Preserve the exact
// off-grid start when the pointer returns to its origin, even with snap on.
export function dragFrame(project:Project,start:number,dx:number,width:number,snap:boolean):number {
  if(!Number.isFinite(dx) || !Number.isFinite(width) || width<=0) return start;
  const total=barFrame(project,project.bars);
  const delta=Math.round(dx*total/width);
  if(!delta) return start;
  const frame=Math.max(0,Math.min(total-1,start+delta));
  if(!snap) return frame;
  // Compare the two nearest real beat frames; summing rounded beat lengths
  // drifts at fractional tempi. The arrangement end is not a valid start.
  const last=4*project.bars-1;
  const beat=Math.min(last,Math.floor(frame*project.bpm/(48_000*60)));
  const a=barFrame(project,beat/4), b=barFrame(project,Math.min(last,beat+1)/4);
  return frame-a<=b-frame?a:b;
}

// Use only a report from the current bounce. Moving earlier can reveal a
// previously clipped tail, whose length is not the old placedFrames count.
export function ghostCount(project:Project,track:Track,report:Report|null|undefined,start:number):number|null {
  if(track.instrument!=="wav" || !report || !Number.isSafeInteger(start) || start<0) return null;
  const span=clipSpan(project,track,report);
  if(span.count===null) return null;
  const room=Math.max(0,span.total-start);
  if(span.start+span.count<span.total || room<=span.count) return Math.min(room,span.count);
  const row=report.tracks.find(r=>r.id===track.id);
  const source=row?.convertedFrames??row?.sourceFrames;
  if(source===undefined) return null;
  const selected=Math.max(0,Math.min(source,track.trimOutFrame||source)-(track.trimInFrame??0));
  return Math.min(room,selected);
}
