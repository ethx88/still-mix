import { cleanup, effect, signal, type GestureResponderEvent as Touch } from "nsh";
import { dragFrame, dragIntent, dragStart } from "./drag-geometry";
import type { clipSpan } from "./arrangement-geometry";
import type { Session, Track } from "./session";

type Capture={
  id:string;pointer:number;x:number;y:number;start:number;snap:boolean;
  width:number;height:number;layout:number;panel:boolean;revision:number;
  bars:number;bpm:number;track:Track;selected:string;
};

// A pointer gesture never modifies a draft, a player or a render report.
// The same session writer as the inspector owns the one confirmed mutation.
export function clipDrag(m:Session,track:()=>Track,span:()=>ReturnType<typeof clipSpan>,
  snap:()=>boolean,layout:()=>number,panel:()=>boolean) {
  let width=0,height=0,suppressClick=false,disposed=false;
  const held=signal<Capture|null>(null), frame=signal<number|null>(null), over=signal(false);
  const enabled=()=>!disposed && !m.locked() && !m.starting() && track().instrument==="wav";
  function hit(x:number,y:number) {
    return enabled() && y>=5 && y<height-5 && dragStart(span(),x,width);
  }
  function fresh(g:Capture) {
    return enabled() && m.state()?.revision===g.revision && m.project()?.bars===g.bars &&
      m.project()?.bpm===g.bpm && m.selected()===g.selected && track()===g.track &&
      track().id===g.id && (track().startFrame??0)===g.start && layout()===g.layout &&
      width===g.width && height===g.height && panel()===g.panel && snap()===g.snap;
  }
  function clear() {
    held.set(null); frame.set(null); over.set(false);
  }
  function cancel() {
    if(held()) suppressClick=true;
    clear();
  }
  effect(()=>{
    const g=held();
    // Cancel immediately, even if the project or layout changes back before
    // the finger lifts. A poll that only confirms unchanged state is harmless.
    if(g && !fresh(g)) cancel();
  });
  cleanup(()=>{ disposed=true; });
  function size(w:number,h:number) {
    if(width!==w || height!==h) cancel();
    width=w; height=h;
  }
  function down(e:Touch) {
    if(held() || e.touches.length>1) return cancel();
    suppressClick=false;
    if(e.barrel || e.eraser || !hit(e.locationX,e.locationY)) return;
    const t=track(), project=m.project()!;
    held.set({id:t.id,track:t,start:t.startFrame??0,x:e.pageX,y:e.pageY,pointer:e.identifier,
      width,height,layout:layout(),panel:panel(),revision:m.state()!.revision,bars:project.bars,bpm:project.bpm,
      selected:m.selected(),snap:snap()});
  }
  function update(e:Touch,ending=false) {
    const g=held();
    if(!g) return;
    if(!fresh(g) || g.pointer!==e.identifier || e.touches.length>1) return cancel();
    const dx=e.pageX-g.x, dy=e.pageY-g.y;
    if(!Number.isFinite(dx) || !Number.isFinite(dy)) return cancel();
    const intent=dragIntent(dx,dy);
    if(intent==="cancel" || e.locationY<0 || e.locationY>=height) return cancel();
    if(intent==="drag") {
      suppressClick=true;
      frame.set(dragFrame(m.project()!,g.start,dx,g.width,g.snap));
    } else if(frame()!==null) {
      // Returning to the click tolerance restores the exact original sample,
      // even when the start was off-grid and snap is on.
      frame.set(g.start);
    }
    if(!ending) return;
    const startFrame=frame();
    clear();
    if(startFrame===null || startFrame===g.start || !fresh(g)) return;
    m.selected.set(g.id); // Do not open a collapsed panel or change the scale.
    void m.mix(g.id,{startFrame});
  }
  return {frame,over,size,down,cancel,move:(e:Touch)=>update(e),up:(e:Touch)=>update(e,true),
    hover:(x:number,y:number)=>over.set(hit(x,y)),canClick:(count:number)=>!count || !suppressClick};
}
