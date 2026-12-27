import { cleanup, computed, effect, signal, type GestureResponderEvent as Touch } from "nsh";
import { dragFrame, dragIntent } from "./drag-geometry";
import { axis, laneHit, visibleHandles, type TimeView } from "./arrangement-view";
import { handleWidth, trimHit, trimMove, type Geometry, type TrimMove, type TrimSide } from "./trim-geometry";
import type { clipSpan } from "./arrangement-geometry";
import type { Session, Track } from "./session";

type Capture={
  id:string;pointer:number;x:number;y:number;laneY:number;start:number;snap:boolean;
  width:number;height:number;layout:number;panel:boolean;revision:number;
  bars:number;bpm:number;track:Track;selected:string;view:TimeView;contactX:number;
  edge:{bounds:Geometry;side:TrimSide}|null;
};

// A pointer gesture never modifies a draft, a player or a render report.
// The same session writer as the inspector owns the one confirmed mutation.
export type DragLease={cancel?:()=>void;beginManual?:()=>void};
export function clipDrag(m:Session,track:()=>Track,span:()=>ReturnType<typeof clipSpan>,
  snap:()=>boolean,layout:()=>number,panel:()=>boolean,view:()=>TimeView,lease:DragLease) {
  let width=0,height=0,suppressClick=false,disposed=false;
  const held=signal<Capture|null>(null), frame=signal<number|null>(null);
  const over=signal<TrimSide|"body"|null>(null), cut=signal<TrimMove|null>(null), laneWidth=signal(0);
  function laneHandles() {
    const t=track();
    if(t.instrument!=="wav" || !m.trimEpoch() || m.trimDraft(t.id)) return null;
    return visibleHandles(view(),laneWidth(),m.project()!,t,m.report());
  }
  const handles=computed(()=>m.current()?.id===track().id?laneHandles():null);
  const side=()=>held()?.edge?.side;
  const enabled=()=>!disposed && !m.locked() && !m.starting() && track().instrument==="wav";
  function gripAt(x:number) {
    const g=handles(), edge=trimHit(g,x);
    return edge==="left" && g!.left<0?null:edge;
  }
  function hit(x:number,y:number) {
    return enabled() && y>=5 && y<height-5 && laneHit(view(),span(),x,width) &&
      (span().start>=view().first || gripAt(x)==="right");
  }
  function fresh(g:Capture,refreshed=false,requireSelection=true) {
    return enabled() && m.state()?.revision===g.revision && m.project()?.bars===g.bars &&
      m.project()?.bpm===g.bpm && (!requireSelection || m.selected()===g.selected) && (refreshed || track()===g.track) &&
      (!g.edge || !!(requireSelection?handles():laneHandles())) && view()===g.view &&
      track().id===g.id && (track().startFrame??0)===g.start && layout()===g.layout &&
      width===g.width && height===g.height && panel()===g.panel && snap()===g.snap;
  }
  function releaseLease() {
    if(lease.cancel===cancel) lease.cancel=undefined;
  }
  function clear() {
    releaseLease();
    held.set(null); frame.set(null); cut.set(null); over.set(null);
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
  cleanup(()=>{ disposed=true; releaseLease(); });
  function size(w:number,h:number) {
    if(width!==w || height!==h) cancel();
    width=w; height=h; laneWidth.set(w);
  }
  function down(e:Touch,grip?:TrimSide) {
    if(held() || e.touches.length>1) return cancel();
    suppressClick=false;
    // A touch is relative to its original native target, including when
    // bubbled. An explicit child grip is already a verified in-lane hit.
    const bounds=handles(), laneY=e.locationY+(grip?5:0);
    const x=grip==="left" && bounds?bounds.left+handleWidth/2:
      grip==="right" && bounds?.right!=null?bounds.right-handleWidth/2:e.locationX;
    const side=gripAt(x);
    if((grip && side!==grip) || e.barrel || e.eraser || !hit(x,laneY)) return;
    const t=track(), project=m.project()!;
    lease.cancel?.();
    lease.beginManual?.(); // Keep a user gesture in its own fixed view.
    lease.cancel=cancel;
    held.set({id:t.id,track:t,start:t.startFrame??0,x:e.pageX,y:e.pageY,laneY,pointer:e.identifier,
      width,height,contactX:x,view:view(),layout:layout(),panel:panel(),revision:m.state()!.revision,bars:project.bars,bpm:project.bpm,
      selected:m.selected(),snap:snap(),edge:bounds && side?{bounds,side}:null});
  }
  async function saveTrim(g:Capture,result:TrimMove) {
    // A WAV can be replaced without a project revision. The existing GET
    // revokes the bounce if the bridge sees different assets. It is not an
    // atomic asset condition on the later POST; the service validates cuts.
    const before=m.state()!;
    if(!await m.run("state") || disposed) return;
    const after=m.state()!;
    const current=fresh(g,true);
    // Ignoring selection is only for wording an already-cancelled edit.
    const selectionOnly=!current && m.selected()!==g.selected && fresh(g,true,false);
    const sameBounce=(current || selectionOnly) && before.previewUrl===after.previewUrl &&
      before.exportId===after.exportId && before.exportPath===after.exportPath &&
      JSON.stringify(before.project)===JSON.stringify(after.project) &&
      JSON.stringify(before.report)===JSON.stringify(after.report);
    if(!current || !sameBounce) {
      if(!m.problem()) m.problem.set(selectionOnly && sameBounce?
        "Đã hủy thao tác cắt vì đổi kênh. Kéo lại tay nắm để cắt.":
        "Bản dựng hoặc vùng chọn đã thay đổi. Dựng thử lại trước khi cắt.");
      return;
    }
    const {startFrame,trimInFrame,trimOutFrame}=result;
    void m.mix(g.id,g.edge!.side==="left"?{startFrame,trimInFrame,trimOutFrame}:{trimInFrame,trimOutFrame});
  }
  function update(e:Touch,ending=false) {
    const g=held();
    if(!g) return;
    if(!fresh(g) || g.pointer!==e.identifier || e.touches.length>1) return cancel();
    const dx=e.pageX-g.x, dy=e.pageY-g.y;
    if(!Number.isFinite(dx) || !Number.isFinite(dy)) return cancel();
    const intent=dragIntent(dx,dy);
    if(intent==="cancel" || g.laneY+dy<0 || g.laneY+dy>=height) return cancel();
    if(intent==="drag") {
      suppressClick=true;
      const v=g.view;
      if(v.scale>1 && (g.contactX+dx<0 || g.contactX+dx>width)) return cancel();
      if(g.edge) {
        const change=trimMove(g.edge.bounds,g.edge.side,dx,g.snap);
        cut.set(change);
        frame.set(change?.startFrame??null);
      } else frame.set(dragFrame(m.project()!,g.start,dx,axis(v,g.width).whole,g.snap));
      if(v.scale>1 && frame()!==null) {
        const right=g.edge?.side==="right", edge=frame()!+(right?cut()!.count:0);
        if(right?(edge<=v.first || edge>v.end):(edge<v.first || edge>=v.end)) return cancel();
      }
    } else if(frame()!==null) {
      // Returning to the click tolerance restores the exact original sample,
      // even when the start was off-grid and snap is on.
      cut.set(null); frame.set(g.edge?null:g.start);
    }
    if(!ending) return;
    const startFrame=frame(), trim=cut();
    clear();
    if(startFrame===null || !fresh(g)) return;
    if(g.edge) {
      if(trim) void saveTrim(g,trim);
      return;
    }
    if(startFrame===g.start) return;
    m.selected.set(g.id); // Do not open a collapsed panel or change the scale.
    void m.mix(g.id,{startFrame});
  }
  const cursor=()=>side() || over()==="left" || over()==="right"?"ew-resize":
    frame()!==null?"grabbing":over()?"grab":"pointer";
  return {frame,over,handles,cut,side,cursor,size,down,cancel,
    grip:(e:Touch,side:TrimSide)=>{e.stopPropagation();down(e,side);},
    move:(e:Touch)=>update(e),up:(e:Touch)=>update(e,true),
    hover:(x:number,y:number)=>over.set(hit(x,y)?gripAt(x)??"body":null),canClick:(count:number)=>!count || !suppressClick};
}
