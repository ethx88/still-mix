import { arrangeSeek, type clipSpan } from "./arrangement-geometry";
import { dragStart } from "./drag-geometry";
import { minClipWidth, trimHandles } from "./trim-geometry";
import type { Project, Report, Track } from "./session";

// A half-open 48 kHz sample window, not a second project clock. Zoom creates
// neither a giant backing canvas nor a resampled waveform. Width is in points.
export type TimeView=Readonly<{first:number;count:number;end:number;total:number;scale:number}>;
const minFrames=24_000; // At least half a second of context.
export function maxScale(total:number) {
  let result=1;
  while(result<256 && total>=result*2*minFrames) result*=2;
  return result;
}
export function timeView(total:number,factor=1,center=0):TimeView {
  const scale=Math.max(1,Math.min(maxScale(total),factor));
  const count=Math.round(total/scale);
  const first=Math.max(0,Math.min(total-count,Math.round(center-count/2)));
  return {first,count,end:first+count,total,scale};
}

// Page following changes no sample clock, scale or audio. Keep the exact
// current half-open window until its head leaves it; jump across whole
// windows if a progress update skips more than one. Clamp the last page.
export function followPage(v:TimeView,frame:number):TimeView {
  if(v.scale<=1 || !Number.isSafeInteger(frame) || frame<0 || frame>=v.total ||
      (frame>=v.first && frame<v.end)) return v;
  const pages=Math.floor((frame-v.first)/v.count);
  const first=Math.max(0,Math.min(v.total-v.count,v.first+pages*v.count));
  return first===v.first?v:{...v,first,end:first+v.count};
}

export function fitClip(total:number,start:number,count:number|null) {
  let scale=1;
  if(count) {
    // Keep at least half a clip of context, unless it fills the whole song.
    while(scale<maxScale(total) && count*3*scale<=total) scale*=2;
  } else scale=8;
  return timeView(total,scale,start+(count??0)/2);
}

export function axis(view:TimeView,width:number) {
  const span=(frames:number)=>frames*width/view.count;
  return {
    span, whole:span(view.total),
    x:(frame:number)=>span(frame-view.first),
    frame:(x:number)=>view.first+arrangeSeek(x,width,view.count),
    visible:(first:number,count:number)=>span(Math.max(0,
      Math.min(view.end,first+count)-Math.max(view.first,first)))
  };
}

export function laneHit(view:TimeView,span:ReturnType<typeof clipSpan>,x:number,width:number) {
  if(x<0 || x>=width || view.total!==span.total) return false;
  const a=axis(view,width);
  if(span.count===null || a.span(span.count)<1) {
    if(span.start<view.first || span.start>=view.end || span.count===0 || span.outside) return false;
    return dragStart({...span,start:span.start-view.first,total:view.count,count:null},x,width);
  }
  return dragStart(span,x+a.span(view.first),a.whole);
}

// Trim math uses the virtual width of the complete project. Only the two
// physical edges are hit targets. Never turn the viewport border into a cut.
export function visibleHandles(view:TimeView,width:number,p:Project,t:Track,report?:Report|null) {
  const a=axis(view,width), g=trimHandles(p,t,report,a.whole);
  if(!g || g.total!==view.total || a.visible(g.start,g.end-g.start)<minClipWidth) return null;
  const left=a.x(g.start);
  const right=g.right!==null && g.end<=view.end?a.x(g.end):null;
  return left<0 && right===null?null:{...g,left,right};
}
