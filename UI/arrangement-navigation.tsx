import { Text, View, computed } from "nsh";
import { Button } from "nsh/base";
import { Action, Mark, accent, edge, focus, mono, row, soft, time } from "./controls";
import { barFrame, clipSpan } from "./arrangement-geometry";
import { fitClip, maxScale, timeView, type TimeView } from "./arrangement-view";
import { sourceDisplay, type SourcePeaks } from "./clip-wave";
import type { Session } from "./session";

const stamp=(frame:number)=>time(frame/48000)+","+String(Math.floor(frame/48)%1000).padStart(3,"0");
export const rangeText=(v:Pick<TimeView,"first"|"end">)=>stamp(v.first)+" – "+stamp(v.end);
export const rangeFrames=(first:number,end:number)=>"Mẫu ["+first+", "+end+")";

export function navigation(m:Session,source:()=>SourcePeaks|null|undefined,invalidate:()=>void,
  reveal:(id:string)=>void) {
  const total=computed(()=>{const p=m.project()!; return barFrame(p,p.bars);});
  const view=computed(()=>{
    const remembered=m.timelineView();
    return remembered?.total===total()?remembered:timeView(total());
  });
  const select=(next:TimeView)=>{
    if(next.first===view().first && next.count===view().count && next.total===view().total) return;
    invalidate(); // Revoke any pointer lease, even if a later pan restores it.
    m.timelineView.set(next.scale>1?next:null);
  };
  const target=computed(()=>{
    const t=m.current();
    if(!t || t.instrument!=="wav") return null;
    const span=clipSpan(m.project()!,t,m.currentBounce()?m.report():null);
    if(span.outside) return null;
    const row=source(), state=m.state();
    const marker=!!state && !state.report && !state.previewUrl && !state.exportPath && !state.exportId;
    const frames=span.count??(row && marker?sourceDisplay(row,t,span,true)?.frames:null)??null;
    return {id:t.id,start:span.start,frames};
  });
  const center=()=>view().first+view().count/2;
  const player=()=>Math.round(m.position()*48_000);
  const focus=()=>{
    const t=target();
    if(!t || t.id!==m.current()?.id) return;
    select(fitClip(total(),t.start,t.frames));
    // Fit is explicit. A vertical scroll can hide a clip even when the
    // horizontal window is already correct and select() does nothing.
    reveal(t.id);
  };
  const zoom=(step:number)=>{
    const t=target();
    // Preserve first + floor(count/2) between zoom levels. timeView subtracts
    // floor(nextCount/2) from an integer anchor, so parity changes cancel
    // on reversal. A real project-edge clamp sets the next visible center.
    const point=view().scale!==1?Math.floor(center()):m.position()>0 || !t?player():t.start+(t.frames??0)/2;
    select(timeView(total(),view().scale*step,point));
  };
  const go=(frame:number)=>select(timeView(total(),view().scale,frame));
  return {view,target,focus,zoom,go,home:()=>select(timeView(total())),
    pan:(d:number)=>go(center()+d*Math.floor(view().count/2)),follow:()=>go(player())};
}

export type Navigation=ReturnType<typeof navigation>;
export function ZoomBar(p:{nav:Navigation;m:Session;width:number}) {
  const n=p.nav, v=n.view, m=p.m;
  const available=()=>v().scale>1 && !!m.rangeTarget(v());
  return <View testID="zoom-bar" style={{...row,height:36,backgroundColor:"#15161b",borderTopWidth:1,borderColor:edge}}>
    <View style={{...row,width:p.width,justifyContent:"space-evenly",borderRightWidth:1,borderColor:edge}}>
      <Action id="pan-left" title="Dịch trái nửa khung" icon="back" hiddenLabel disabled={!v().first} run={()=>n.pan(-1)}/>
      <Action id="zoom-out" title="−" hint="Thu nhỏ dòng thời gian" disabled={v().scale===1} run={()=>n.zoom(.5)}/>
      <Text testID="zoom-scale" style={{...mono,textAlign:"center",width:46,color:v().scale>1?accent:soft}}>{v().scale+"×"}</Text>
      <Action id="zoom-in" title="+" hint="Phóng to dòng thời gian" disabled={v().scale===maxScale(v().total)} run={()=>n.zoom(2)}/>
      <Action id="pan-right" title="Dịch phải nửa khung" icon="next" hiddenLabel disabled={v().end===v().total} run={()=>n.pan(1)}/>
    </View>
    <View style={{...row,flex:1,paddingHorizontal:8,gap:6}}>
      <If when={!!n.target()}>
        <Action id="zoom-clip" title={n.target()?.frames?"Vừa clip":"Mốc WAV"}
          hint="Phóng tới clip WAV đang chọn" run={n.focus}/>
      </If>
      <If when={v().scale>1}>
        <Action id="zoom-all" title="Cả bài" hint="Thu về toàn bài" run={n.home}/>
        <If when={!!p.m.preview()}><Action id="zoom-player" title="Đầu phát" hint="Đưa vị trí phát vào giữa khung" run={n.follow}/></If>
        <View style={{paddingHorizontal:2}}>
          <Text testID="zoom-range" style={{...mono,color:accent,fontSize:12}}>{rangeText(v())}</Text>
          <If when={available()}>
            <Text testID="range-frames" style={{...mono,fontSize:11,color:soft}}>{rangeFrames(v().first,v().end)}</Text>
          </If>
        </View>
      </If>
      <If when={available()} else={
        <Text style={{flex:1,color:soft,fontSize:11,numberOfLines:1}}>
          {m.needsPlaybackSync()?"Chờ đồng bộ với dự án.":v().scale>1?"Nhấn tổng quan để dịch.":(m.preview()?"Nhấn thước để tua. ":"")+
            (m.tracks().some(t=>t.instrument==="wav")?"Kéo vạch hoặc thân WAV để di chuyển, kéo tay nắm để cắt.":"Dấu trên kênh Synth là thời điểm bắt đầu nốt.")}
        </Text>}>
        <Button testID="export-range" disabled={m.locked() || m.starting() || m.peaksBusy()}
          onPress={()=>{void m.run("export-range",v());}}
          accessibilityLabel={"Xuất đoạn WAV của bản phối, "+rangeText(v())+", từ mẫu "+v().first+" đến trước mẫu "+v().end}
          accessibilityHint="Lấy từ bản nghe thử hiện tại, giữ nguyên Tắt tiếng và Solo."
          focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#504139"}} disabledStyle={{opacity:.45}}
          style={{...row,gap:7,height:32,paddingHorizontal:10,borderRadius:5,backgroundColor:"#40362f"}}>
          <Mark name="output" color={accent} size={17}/>
          <View>
            <Text style={{fontSize:13,fontWeight:620,color:accent}}>Xuất đoạn</Text>
            <Text style={{fontSize:11,color:"#f6cbad"}}>Bản phối</Text>
          </View>
        </Button>
      </If>
    </View>
  </View>;
}
