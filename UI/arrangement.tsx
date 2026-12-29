import { Canvas, Scroll, Text, View, cleanup, computed, effect, fontScale, keymap, pixelRatio, signal, type ViewRef, type KeyEvent, type GestureResponderEvent as Touch, type CanvasRenderingContext2D as Context } from "nsh";
import { Button } from "nsh/base";
import { Action, Fader, Mark, TrackToggle, accent, channelLabel, db, edge, faint, focus, green, ink, label,
  mono, panText, revealOnEntry, row, soft, time, tint } from "./controls";
import { arrangeSeek, barFrame, clipSpan, score, sourceConversionRate } from "./arrangement-geometry";
import { axis, timeView, type TimeView } from "./arrangement-view";
import { navigation, rangeFrames, rangeText, ZoomBar, type Navigation } from "./arrangement-navigation";
import { ghostCount } from "./drag-geometry";
import { handleWidth, minClipWidth } from "./trim-geometry";
import { paintSource, sourceDisplay, type SourcePeaks } from "./clip-wave";
import { fadeEnvelope, fadePoints, fadeSummary } from "./clip-fade";
import { clipTimeLabel, seconds } from "./clip-time";
import { clipDrag, type DragLease } from "./clip-drag";
import { ClipWarning } from "./clip-warning";
import type { Project, SampleSpan, Session, Track } from "./session";

const header=224, rate=48_000;
function placedSamples(r:ReturnType<typeof clipSpan>) {
  return r.count && !r.outside?". Từ mẫu "+r.start+" đến trước mẫu "+(r.start+r.count)+" trên bản phối":"";
}
const stamp=(n:number)=>time(n/rate)+","+String(Math.floor(n/48)%1000).padStart(3,"0");
const total=(p:Project)=>barFrame(p,p.bars);
const rulerHeight=49;
const fill={position:"absolute",top:0,bottom:0,left:0,right:0} as const;

// Every lane shares one linear project axis. At long durations thin the
// labels and omit minor subdivisions; never scale a lane by its own length.
function grid(c:Context,w:number,h:number,p:Project,v:TimeView,ruler=false) {
  if(w<=0) return;
  const a=axis(v,w), barWidth=a.whole/p.bars;
  const split=barWidth>=132?16:barWidth>=40?4:1;
  let labelStep=1;
  while(labelStep*barWidth<87) labelStep*=2;
  for(let i=0;i<p.bars;i++) {
    const at=barFrame(p,i), x=Math.floor(a.x(at));
    const next=a.x(barFrame(p,i+1));
    if(next<=0 || x>=w) continue;
    if(!ruler && i%2) { c.fillStyle="#ffffff05"; c.fillRect(x,0,next-x,h); }
    for(let j=0;j<split;j++) {
      const beat=j%(split/4)===0;
      const top=ruler?(j===0?0:beat?h-12:h-5):0;
      c.fillStyle=ruler?(j===0?"#52545e":beat?"#484a51":"#393a40"):
        j===0?"#ffffff32":beat?"#ffffff1b":"#ffffff09";
      const tick=barFrame(p,i+j/split);
      const px=Math.floor(a.x(tick));
      if(px<0 || px>=w) continue;
      c.fillRect(px,top,1,h-top);
      if(!ruler || i%labelStep!==0 || px+73>w) continue;
      if(j!==0 && (v.scale===1 || (beat?barWidth/4:barWidth/split)<87)) continue;
      c.fillStyle=ink; c.font="650 13px sans-serif";
      c.fillText(j===0?String(i+1):(i+1)+" : "+(1+4*j/split),px+8,17);
      c.fillStyle=soft; c.font="11px sans-serif"; c.fillText(stamp(tick),px+8,34);
    }
  }
}

// Only a single transparent overlay follows the player. Progress does not
// regenerate the score, recompute spans or read any PCM.
function Playhead(p:{m:Session;view:TimeView}) {
  return <Canvas testID="playhead"
    style={{...fill,left:header,bottom:p.view.scale>1?127:0,pointerEvents:"none"}} draw={(c,s)=>{
      const m=p.m, v=p.view;
      if(!m.duration()) return;
      const frame=Math.min(v.total-1,Math.round(m.position()*rate));
      if(frame<v.first || frame>=v.end) return;
      const x=Math.floor(axis(v,s.width).x(frame));
      c.fillStyle=m.preview()?"#ffffffd9":"#ffffff50"; c.fillRect(x,0,1,s.height);
      c.fillStyle=accent; c.beginPath(); c.moveTo(x-6,0); c.lineTo(x+7,0);
      c.lineTo(x+7,7); c.lineTo(x+.5,14); c.lineTo(x-6,7); c.closePath(); c.fill();
    }}/>;
}

function Ruler(p:{m:Session;add:()=>void;snap:boolean;toggleSnap:()=>void;view:TimeView;stopFollow:()=>void}) {
  const m=p.m;
  let width=0;
  const hasWav=()=>m.tracks().some(t=>t.instrument==="wav");
  return <View style={{flexDirection:"row",height:rulerHeight,backgroundColor:"#1b1c21",borderBottomWidth:1,borderColor:edge}}>
    <View style={{...row,width:header,paddingHorizontal:13,justifyContent:"space-between",borderRightWidth:1,borderColor:edge}}>
      <If when={hasWav()} else={
        <Text style={{...label,letterSpacing:.65}}>{"KÊNH  /  "+String(m.tracks().length).padStart(2,"0")}</Text>}>
        <Action id="snap" title={p.snap?"Bám phách · Bật":"Bám phách · Tắt"} selected={p.snap}
          hint="Bám phách khi kéo ngang WAV" run={p.toggleSnap}/>
      </If>
      <Action id="add-track" title={hasWav()?"WAV":"Thêm WAV"} hint="Thêm WAV" icon="add"
        disabled={m.tracks().length>=16} run={p.add}/>
    </View>
    <Canvas testID="ruler" accessibilityLabel={"Thước ô nhịp và thời gian · "+m.project()!.bars+" ô, "+
      seconds(total(m.project()!))+(p.view.scale>1?". Khung "+rangeText(p.view):"")+(m.offline()?". Cần đồng bộ để tua.":m.preview()?". Nhấn để tua.":". Dựng thử để bật tua.")}
      style={{flex:1}} onLayout={e=>{width=e.bounds.size.width;}}
      onPress={e=>{if(width>0 && m.preview()) {
        const v=p.view;
        p.stopFollow();
        m.seekRuler(v,axis(v,width).frame(e.position.x));
      }}}
      draw={(c,s)=>grid(c,s.width,s.height,m.project()!,p.view,true)}/>
  </View>;
}

// Grips stay mounted during the gesture so the original touch target can
// deliver release/cancel to the lane. A local ghost draws in their place.
function Handle(p:{id:string;name:string;left:number;right?:boolean;moving:boolean;down:(e:Touch)=>void}) {
  return <View testID={"edge-"+(p.right?"right-":"left-")+p.id}
    accessibilityLabel={(p.right?"Mép phải ":"Mép trái ")+p.name} role="image"
    onTouchStart={e=>p.down(e)}
    style={{position:"absolute",cursor:"ew-resize",opacity:p.moving?0:1,left:p.left,top:5,bottom:5,width:handleWidth,
      alignItems:"center",justifyContent:"center",backgroundColor:"#ffebf342"}}>
    <View style={{pointerEvents:"none",width:4,height:24,borderRadius:2,backgroundColor:ink}}/>
  </View>;
}

const gold="#ffda84";
function renderedFade(m:Session,t:Track) {
  const job=m.state()?.job;
  if(t.instrument!=="wav" || m.current()?.id!==t.id || !m.trimEpoch() || m.trimDraft(t.id) ||
      (job?.state==="error" && job.kind!=="measure")) return null;
  return fadeEnvelope(m.project()!,t,m.report());
}

type LaneRefs={row?:ViewRef;name?:ViewRef;clip?:ViewRef};
function Lane(p:{reveal:ReturnType<typeof revealOnEntry>;refs:Map<string,LaneRefs>;m:Session;t:Track;index:number;height:number;choose:(id:string)=>void;
  snap:boolean;panel:boolean;layout:number;inView:boolean;view:TimeView;lease:DragLease;sourcePeaks?:SourcePeaks|null}) {
  const m=p.m, t=()=>p.t, project=()=>m.project()!;
  const selected=()=>m.current()?.id===t().id;
  const active=()=>!t().mute && (t().solo || !m.tracks().some(k=>k.solo));
  const color=()=>tint(t().instrument);
  const wav=()=>t().instrument==="wav";
  const span=computed(()=>clipSpan(project(),t(),m.currentBounce()?m.report():null));
  const drag=clipDrag(m,t,span,()=>p.snap,()=>p.layout,()=>p.panel,()=>p.view,p.lease);
  const laneWidth=signal(0), timing=clipTimeLabel();
  // Invalidate waveform and label together only when this row enters or exits.
  const inViewport=computed(()=>p.inView);
  const source=computed(()=>{
    if(!wav() || !inViewport() || !active() || m.locked() || m.starting() ||
       m.trimDraft(t().id) || drag.side() || drag.frame()!==null) return null;
    const row=selected()?p.sourcePeaks:m.sourcePeaks(t().id);
    if(!row) return null;
    const s=m.state()!, report=m.report(), r=span();
    const marker=!report && !s.previewUrl && !s.exportPath && !s.exportId;
    if(!marker && (!m.currentBounce() || !report || !report.tracks.some(k=>k.id===t().id && k.active!==false))) return null;
    const measured=sourceDisplay(row,t(),r,marker);
    return measured && axis(p.view,laneWidth()).visible(r.start,measured.frames)>=minClipWidth?measured:null;
  });
  const neutral=()=>wav() && inViewport() && active() && !source() && !!span().count &&
    !(selected()?p.sourcePeaks:m.sourcePeaks(t().id)) &&
    !m.locked() && !m.starting() && !m.peaksBusy() && !m.trimDraft(t().id) && !drag.side() && drag.frame()===null;
  const fade=computed(()=>{
    if(!selected() || !active() || drag.side() || drag.frame()!==null) return null;
    const f=renderedFade(m,t());
    if(!f || axis(p.view,laneWidth()).visible(f.start,f.count)<minClipWidth) return null;
    const points=fadePoints(f,p.view);
    return points.length>1?{f,points}:null;
  });
  const ghost=()=>drag.frame()??0;
  const ghostText=()=>{
    const r=drag.cut();
    return !r?"Vào "+seconds(ghost()):drag.side()==="left"?"Mép trái · "+seconds(r.startFrame):
      "Mép phải · "+seconds(r.startFrame+r.count);
  };
  // NSH state snapshots replace the whole project even when only one fader
  // changed. Keep at most one immutable set of synth onsets per visible lane.
  let key="",last:ReturnType<typeof score>=[];
  const events=computed(()=>{
    const k=[t().instrument,project().bpm,project().bars].join("/");
    if(k!==key) { last=score(project(),t()); key=k; }
    return last;
  });
  const info=()=>{
    const r=span();
    if(!wav()) return "Synth · "+events().length+" lần phát nốt";
    if(r.outside) return "WAV · Ngoài bản phối · "+seconds(r.start);
    const wave=source();
    if(wave && r.count===null) return "WAV · Vào "+seconds(r.start)+". Dạng sóng nguồn trước hiệu ứng · "+
      seconds(wave.frames)+". Chưa dựng. Kéo vạch để đặt vị trí.";
    return "WAV · Vào "+seconds(r.start)+(r.count===null?" · Chưa rõ độ dài":" · Trong bản phối "+seconds(r.count))+
      (r.count?". Kết thúc "+seconds(r.start+r.count)+placedSamples(r):"")+
      (wave?". Dạng sóng nguồn trước hiệu ứng":neutral()?". Chưa có dữ liệu sóng":"")+
      (fade()?". Fade clip trước EQ và vang. "+fadeSummary(fade()!.f):"");
  };
  const choose=(part:"name"|"clip")=>{p.choose(t().id); refs[part]?.focus();};
  const id=t().id, refs:LaneRefs={};
  p.refs.set(id,refs);
  cleanup(()=>{if(p.refs.get(id)===refs) p.refs.delete(id);});
  // Scoped to the name / clip itself. Sliders, editors and Tab keep their
  // usual bindings. Navigation follows keyboard focus, not the last click.
  function step(e:KeyEvent,part:"name"|"clip") {
    const {shift,alt,platform,control}=e.modifiers;
    if(shift || alt || platform || control || e.cancelled) return;
    const delta=e.key==="ArrowUp"?-1:e.key==="ArrowDown"?1:0;
    if(!delta || m.tracks()[p.index]?.id!==id) return;
    const next=m.tracks()[p.index+delta];
    const target=next && p.refs.get(next.id);
    if(!target?.[part]) return;
    m.selected.set(next.id);
    target[part].focus();
    target.row?.reveal({vertical:"nearest",animated:false});
  }
  return <View ref={r=>{refs.row=r;p.reveal(id,r);}} testID={"row-"+t().id} style={{height:p.height,flexDirection:"row",borderBottomWidth:1,borderColor:edge,
    backgroundColor:selected()?"#1b1c22":"#121317"}}>
    <View style={{width:header,justifyContent:"center",gap:p.height>100?9:4,paddingHorizontal:12,
      backgroundColor:selected()?"#32343c":"#1b1c21",borderColor:edge,borderRightWidth:1}}>
      <View style={{position:"absolute",left:0,top:0,bottom:0,width:3,backgroundColor:selected()?color():"transparent"}}/>
      <View style={{...row,gap:5}}>
        <View testID={"select-"+t().id} ref={r=>{refs.name=r;}}
          role="button" accessibilityState={{selected:selected()}} accessibilityLabel={channelLabel(p.index,t().name,"Chỉnh")}
          accessibilityHint="Dùng mũi tên lên hoặc xuống để chọn kênh liền kề."
          captureKeys={["up","down"]} onKeyDown={e=>step(e,"name")}
          onPress={()=>choose("name")} focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#36373d"}}
          style={{...row,flex:1,gap:7,height:33,borderRadius:4}}>
          <Text style={{...mono,fontSize:11,color:soft}}>{String(p.index+1).padStart(2,"0")}</Text>
          <Mark name={t().instrument} color={color()} size={18}/>
          <Text style={{flex:1,fontSize:14,fontWeight:640,color:selected()?color():ink,numberOfLines:1}}>{t().name}</Text>
        </View>
        <TrackToggle id={"mute-"+t().id} title="M" hint={channelLabel(p.index,t().name,"Tắt tiếng")} selected={t().mute}
          locked={m.locked()} scope={t().id+":"+(m.current()?.id??"")} revision={m.state()?.revision}
          color="#ff947b" commit={()=>m.mix(t().id,{mute:!t().mute})}/>
        <TrackToggle id={"solo-"+t().id} title="S" hint={channelLabel(p.index,t().name,"Solo")} selected={t().solo}
          locked={m.locked()} scope={t().id+":"+(m.current()?.id??"")} revision={m.state()?.revision}
          color="#ffcd70" commit={()=>m.mix(t().id,{solo:!t().solo})}/>
      </View>
      <View style={{...row,height:24}}>
        <Fader keepKeyFocus id={"gain-"+t().id} scope={t().id+":"+(m.current()?.id??"")} revision={m.state()?.revision} title={channelLabel(p.index,t().name,"Âm lượng")} compact min={-60} max={12} step={.5}
          value={t().gainDb} color={active()?color():faint} format={n=>db(n)+" dB"}
          disabled={m.locked()} commit={gainDb=>m.mix(t().id,{gainDb})}/>
      </View>
      <If when={p.height>=107}>
        <View style={{...row,justifyContent:"space-between"}}>
          <Text style={{...mono,fontSize:11,color:soft}}>{span().outside?"Ngoài bản phối":!active()?"Đang tắt":wav()?"WAV · "+seconds(span().start):"Synth"}</Text>
          <Text style={{...mono,fontSize:11,color:soft}}>{panText(t().pan)}</Text>
        </View>
      </If>
    </View>
    <View testID={"region-"+t().id} ref={r=>{refs.clip=r;}}
      captureKeys={["up","down"]} onKeyDown={e=>step(e,"clip")} role="button" accessibilityState={{selected:selected()}}
      onPress={e=>{if(drag.canClick(e.clickCount)) choose("clip");}} focusVisibleStyle={focus}
      onLayout={e=>{
        const {width,height}=e.bounds.size;
        drag.size(width,height);
        laneWidth.set(width);
      }}
      onTouchStart={drag.down} onTouchMove={drag.move} onTouchEnd={drag.up} onTouchCancel={drag.cancel}
      onMouseMove={e=>drag.hover(e.position.x,e.position.y)} onMouseLeave={()=>drag.over.set(null)}
      accessibilityLabel={channelLabel(p.index,t().name)+". "+info()+(active()?".":". Đang tắt.")}
      accessibilityHint={"Lên hoặc xuống để chọn kênh liền kề. "+(drag.handles()?"Kéo tay nắm để cắt, kéo thân WAV để đổi vị trí. Có thể nhập mốc trong Cắt clip.":wav()?"Kéo ngang để đổi thời điểm vào hoặc nhấn để chỉnh kênh.":"Nhấn để chỉnh kênh.")+(wav()?" Nhấn Esc để hủy khi đang kéo.":"")}
      style={{flex:1,cursor:drag.cursor()}}
      hoverStyle={{backgroundColor:"#ffffff09"}}>
      <Canvas style={{...fill,pointerEvents:"none",opacity:drag.frame()!==null ? .35 : active()?1:.4}} draw={(c,s)=>{
        const w=s.width, h=s.height, r=span(), fg=color(), v=p.view, a=axis(v,w);
        const left=a.x(r.start), width=a.span(r.count??0);
        const origin=Math.max(left,0), shown=a.visible(r.start,r.count??0);
        const top=5, bottom=h-5, area=bottom-top;
        grid(c,w,h,project(),v);
        const wave=source(), inView=r.start>=v.first && r.start<v.end;
        if(wav() && (r.outside || !width || width<1)) {
          if(!inView && !wave && !(r.outside && v.scale===1)) return;
          const x=Math.max(0,Math.min(w-1,Math.floor(left)));
          // No report: keep the same single draggable marker. This optional
          // unboxed waveform is only a source reading, not a rendered clip.
          if(wave) {
            c.fillStyle=fg;
            paintSource(c,wave.bins,left,a.span(wave.frames),top+24,bottom-3,1,0);
          }
          const hint=wave?"Dạng sóng nguồn · "+seconds(r.start)+(inView?" · Kéo vạch để đặt":"") :
            r.outside?"Ngoài bản phối  ·  "+seconds(r.start):r.count===null?
            "Vào "+seconds(r.start)+(m.offline()?"  ·  Chưa xác minh độ dài":"  ·  Dựng thử để xem độ dài"):seconds(r.start)+"  ·  "+seconds(r.count);
          if(inView) {
            c.fillStyle=fg; c.fillRect(x,top,1,area);
            c.fillRect(x<w/2?x:x-6,top,7,5);
          }
          c.font="550 12px sans-serif"; c.fillStyle=r.outside?accent:fg;
          c.textAlign=x>w/2?"right":"left";
          c.fillText(hint,x+(x>w/2?-11:11),wave?top+15:h/2+4,Math.max(x,w-x)-20);
          return;
        }
        // Widths are the rendered intervals, including a sub-pixel marker
        // above for clips shorter than a display pixel. Never pad a short clip.
        if(!shown) return;
        c.save(); c.beginPath(); c.rect(origin,top,shown,area); c.clip();
        c.fillStyle=fg+(selected()?"43":"28"); c.fillRect(left,top,width,area);
        c.fillStyle=fg+(selected()?"ee":"65"); c.fillRect(left,top,width,21);
        c.fillStyle=selected()?"#18171c":ink; c.font="600 12px sans-serif";
        const caption=wave?(shown>=320?"Dạng sóng nguồn · trước hiệu ứng":shown>=217?"Dạng sóng nguồn":""):
          shown>=248 && neutral()?"Chưa có dữ liệu sóng":"";
        if(caption) {
          c.font="550 11px sans-serif"; c.textAlign="right";
          c.fillText(caption,origin+shown-10,top+15);
          c.textAlign="left"; c.font="600 12px sans-serif";
          c.save(); c.beginPath();
          c.rect(origin+9,top,shown-18-(wave?(shown>=320?197:105):128),21); c.clip();
          c.fillText(t().name+"   ·   WAV",origin+9,top+15);
          c.restore();
        } else if(shown>62) c.fillText(t().name+"   ·   "+(wav()?"WAV":"Synth"),origin+9,top+15);
        if(wav()) {
          c.fillStyle=fg;
          if(wave) {
            c.fillStyle=selected()?fg:fg+"b8";
            const handles=drag.handles();
            paintSource(c,wave.bins,left,width,top+24,bottom-(shown>85?20:3),
              handles && handles.left>=0?handleWidth:0,handles?.right!=null?handleWidth:0);
            c.fillStyle=fg;
          }
          // Read-only gain trace, not a volume-scaled source waveform.
          // No overlay view, handles or changes to hit testing.
          const curve=fade();
          if(curve) {
            const low=bottom-(shown>85?22:5), high=top+26;
            c.beginPath();
            for(const [i,point] of curve.points.entries()) {
              const x=a.x(point.frame), y=low-(low-high)*point.gain;
              if(!i) c.moveTo(x,y); else c.lineTo(x,y);
            }
            c.strokeStyle="#201b24c0"; c.lineWidth=4; c.stroke();
            c.strokeStyle=gold; c.lineWidth=1.8; c.stroke();
          }
          if(shown>85) {
            const note=!curve?"":shown>=325?"Fade clip · trước EQ/vang":shown>=222?"Fade clip":"";
            const reserve=note?(shown>=325?160:62):0;
            c.font="550 12px sans-serif";
            // maxWidth compresses glyphs. Fit the whole placed interval,
            // then its duration; never use the viewport cut as a new end.
            const text=timing(c,r.start,r.count,shown-20-reserve,fontScale(),pixelRatio());
            if(text) c.fillText(text,origin+10,wave || curve?bottom-6:top+area/2+14);
            if(note) {
              c.fillStyle=gold; c.font="600 11px sans-serif"; c.textAlign="right";
              c.fillText(note,origin+shown-10,bottom-6,reserve-5);
            }
          }
        } else {
          // These fixed-width marks denote onsets, NOT note lengths or
          // amplitudes. Drums use the four instrument lanes, pitches use MIDI.
          const drum=t().instrument==="drums";
          const lo=drum?0:t().instrument==="bass"?29:53, hi=drum?3:lo+23;
          const mark=Math.max(1,Math.min(drum?7:15,a.whole/project().bars/15));
          const y0=top+30, range=bottom-y0-10;
          c.fillStyle=fg;
          for(const e of events()) {
            if(e.frame<v.first || e.frame>=v.end) continue;
            const x=Math.floor(a.x(e.frame)), y=Math.round(y0+(hi-e.note)/(hi-lo)*range);
            c.fillRect(x,y,mark,drum?5:4);
          }
        }
        c.strokeStyle=fg+(selected()?"ff":"99"); c.lineWidth=1;
        c.strokeRect(left+.5,top+.5,width-1,area-1); c.restore();
      }}/>
      <If when={!!drag.handles()}>
        <If when={drag.handles()!.left>=0}>
          <Handle id={t().id} name={t().name} left={drag.handles()!.left}
            moving={drag.frame()!==null} down={e=>drag.grip(e,"left")}/>
        </If>
        <If when={drag.handles()!.right!==null}>
          <Handle id={t().id} name={t().name} right left={drag.handles()!.right!-handleWidth}
            moving={drag.frame()!==null} down={e=>drag.grip(e,"right")}/>
        </If>
      </If>
      <If when={drag.frame()!==null}>
        <Canvas style={{...fill,pointerEvents:"none"}} draw={(c,s)=>{
          const start=ghost(), length=drag.cut()?.count??ghostCount(project(),t(),m.currentBounce()?m.report():null,start);
          const a=axis(p.view,s.width), x=a.x(start), w=a.span(length??0);
          if(w>=1) {
            c.fillStyle="#e790be45"; c.fillRect(x,5,w,s.height-10);
            c.strokeStyle=tint("wav"); c.strokeRect(x+.5,5.5,w-1,s.height-11);
          }
          const edge=drag.side()==="right"?x+w:x;
          if(edge<0 || edge>s.width) return;
          c.fillStyle=ink; c.fillRect(Math.min(s.width-1,Math.floor(edge)),3,1,s.height-6);
        }}/>
        <View style={{...row,position:"absolute",left:10,top:10,pointerEvents:"none",gap:8,
          backgroundColor:"#311e30",paddingHorizontal:8,paddingVertical:4,borderRadius:4}}>
          <Text testID={"ghost-"+t().id} style={{...mono,color:ink}}>
            {ghostText()+(p.snap?"  ·  Bám phách":"  ·  Tự do")}
          </Text>
          <Text style={{...mono,color:soft}}>· Esc để hủy</Text>
        </View>
      </If>
    </View>
  </View>;
}

// This overview always shows the measured master, never a source clip.
// A separate Mixer view retains the authenticated, stereo sample zoom.
function Overview(p:{m:Session;mixer:()=>void;nav:Navigation}) {
  const m=p.m, view=p.nav.view;
  let width=0, mounted=true;
  cleanup(()=>{mounted=false;});
  const cue=()=>{
    const v=view();
    p.nav.stopFollow();
    void m.cueWindow(v,()=>mounted && view()===v);
  };
  const peaks=()=>{
    const report=m.report();
    return m.currentBounce() && report?.frames===total(m.project()!) && report.peaks?.length===96?report.peaks:[];
  };
  return <View style={{height:91,flexDirection:"row",backgroundColor:"#18191e",borderTopWidth:1,borderColor:edge}}>
    <View style={{width:header,borderRightWidth:1,borderColor:edge}}>
    <Button testID="overview-mix" accessibilityLabel="Mở Bàn mix để xem chi tiết dạng sóng" focusVisibleStyle={focus}
      onPress={p.mixer} hoverStyle={{backgroundColor:"#2c2d33"}}
      style={{flex:1,paddingHorizontal:14,justifyContent:"center",gap:2}}>
      <View style={{...row,gap:8}}>
        <Mark name="mix" color={green} size={17}/>
        <Text style={{color:ink,fontWeight:610,fontSize:14}}>Tổng quan</Text>
        <View style={{flex:1}}/><Mark name="next" color={soft} size={14}/>
      </View>
      <Text style={{...mono,color:soft,fontSize:11}}>
        {m.offline()?"Chờ đồng bộ":m.preview()?"Nghe thử · r"+m.state()!.revision:m.exportPath()?"Bản xuất · r"+m.state()!.revision:"Chưa có bản nghe thử cho r"+(m.state()?.revision??0)}
      </Text>
      <Text style={{...mono,color:soft,fontSize:11}}>{"Giảm đều "+(m.report()?.reductionDb.toFixed(1)??"—")+" dB"}</Text>
    </Button>
    <If when={view().scale>1 && !!m.preview()}>
      <View style={{paddingHorizontal:10,paddingBottom:5}}>
        <Button testID="seek-window" onPress={cue}
          accessibilityLabel={"Tua đầu vùng · "+stamp(view().first)+", mẫu "+view().first}
          accessibilityHint="Giữ trạng thái phát hoặc tạm dừng. Không tự dừng ở cuối vùng."
          disabled={!m.rangeTarget(view()) || m.locked() || m.starting() || m.peaksBusy()}
          style={{...row,height:32,gap:6,paddingHorizontal:9,borderRadius:5,backgroundColor:"#2b2b31"}}
          focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#404047"}} disabledStyle={{opacity:.45}}>
          <Text style={{fontSize:13,fontWeight:620,color:ink}}>Tua đầu vùng</Text>
          <View style={{flex:1}}/>
          <Text testID="cue-time" style={{...mono,color:accent,fontSize:12}}>{stamp(view().first)}</Text>
        </Button>
      </View>
    </If>
    </View>
    <View style={{flex:1,justifyContent:"center"}}>
      <Canvas testID="overview" style={{...fill,cursor:p.nav.view().scale>1?"pointer":"default"}}
        onLayout={e=>{width=e.bounds.size.width;}}
        onPress={e=>{const v=p.nav.view(); if(v.scale>1 && width>0) p.nav.go(arrangeSeek(e.position.x,width,v.total));}}
        accessibilityLabel={peaks().length?"Đỉnh mẫu đo trên toàn bản phối":"Chưa có dạng sóng"}
        draw={(c,s)=>{
          const v=p.nav.view();
          grid(c,s.width,s.height,m.project()!,timeView(v.total));
          const bins=peaks();
          const stride=s.width/(bins.length||1);
          c.fillStyle=green;
          for(let i=0;i<bins.length;i++) {
            const amp=Math.min(1,Math.max(0,bins[i]))*(s.height/2-6);
            if(amp) c.fillRect(i*stride,s.height/2-amp,Math.max(1,stride-1),amp*2);
          }
          if(v.scale>1) {
            const left=v.first*s.width/v.total, right=v.end*s.width/v.total;
            c.fillStyle="#00000064"; c.fillRect(0,0,left,s.height); c.fillRect(right,0,s.width-right,s.height);
            c.strokeStyle=accent; c.lineWidth=1;
            c.strokeRect(left+.5,.5,right-left-1,s.height-1);
          }
        }}/>
      <If when={peaks().length===0}>
        <Text style={{fontSize:13,color:soft,textAlign:"center",pointerEvents:"none"}}>
          {m.offline()?"Đồng bộ để kiểm tra bản nghe thử.":m.running()?"Đang dựng âm thanh…":p.nav.view().scale>1?"Nhấn để chuyển khung nhìn":"Dựng thử để xem dạng sóng và nghe bản phối."}
        </Text>
      </If>
    </View>
  </View>;
}

// Summary for the selected, saved interval. Draft trim text and sources on
// disk are never used as a substitute for a report on the current revision.
export function SelectionInfo(p:{m:Session;t:Track}) {
  const m=p.m, track=()=>p.t;
  let mounted=true, selectedId=track().id, selectedVisit=0;
  cleanup(()=>{mounted=false;});
  effect(()=>{
    const id=track().id;
    if(id!==selectedId) {selectedId=id; ++selectedVisit;}
  });
  const report=()=>m.currentBounce()?m.report():null;
  const span=computed(()=>clipSpan(m.project()!,track(),report()));
  const peak=()=>report()?.tracks.find(r=>r.id===track().id)?.peakDb;
  const fade=computed(()=>renderedFade(m,track()));
  // Both actions use the saved selected clip and verified preview. A
  // full-length clip is a read-only cue target, not an export excerpt.
  const clipTarget=computed(()=>{
    const s=m.state(), t=track(), r=span(), measured=report();
    if(!s || !measured || t.instrument!=="wav" || m.current()?.id!==t.id ||
      m.trimDraft(t.id) || r.outside || !r.count || typeof s.rangePreviewId!=="string") return null;
    const rows=measured.tracks.filter(x=>x.id===t.id), item=rows[0];
    if(rows.length!==1 || typeof item.active!=="boolean" || !Number.isSafeInteger(item.sourceFrames) ||
      !item.sourceFrames || item.sourceFrames<1) return null;
    const hz=item.sourceSampleRate??rate;
    if((hz!==44_100 && hz!==rate && hz!==96_000) ||
      (item.convertedFrames??item.sourceFrames)!==Math.ceil(item.sourceFrames*rate/hz)) return null;
    const request:SampleSpan={firstSample:r.start,endSample:r.start+r.count,total:r.total,
      revision:s.revision,previewId:s.rangePreviewId};
    return m.clipCueTarget(request)?{id:t.id,request}:null;
  });
  const excerpt=computed(()=>{
    const c=clipTarget();
    return c && m.rangeTarget(c.request)?c:null;
  });
  const clipBusy=()=>m.locked() || m.starting() || m.peaksBusy();
  const exportBlocked=()=>!excerpt() || clipBusy();
  const cueBlocked=()=>!clipTarget() || clipBusy();
  const clipRange=()=>{
    const e=excerpt();
    return e?rangeFrames(e.request.firstSample,e.request.endSample)+" · "+(e.request.endSample-e.request.firstSample)+" mẫu":"";
  };
  function exportClip() {
    const e=excerpt();
    if(e && !exportBlocked() && m.current()?.id===e.id && m.rangeTarget(e.request)) void m.run("export-range",e.request);
  }
  function cueClip() {
    const e=clipTarget(), file=track().file, visit=selectedVisit;
    if(!e || cueBlocked() || !m.clipCueTarget(e.request)) return;
    // This action is tied to the saved selected WAV, not the viewport or
    // a stale inspector visit. State readback may replace snapshot objects.
    void m.cueClip(e.request,()=>{
      const now=clipTarget();
      return mounted && selectedVisit===visit && !!now && now.id===e.id && track().file===file &&
        now.request.revision===e.request.revision && now.request.previewId===e.request.previewId &&
        now.request.total===e.request.total && now.request.firstSample===e.request.firstSample &&
        now.request.endSample===e.request.endSample;
    });
  }
  const sourceHz=computed(()=>{
    const s=m.state(), t=m.current();
    if(!s || !t || t.id!==track().id || t.file!==track().file || !m.trimEpoch() ||
       m.problem() || s.job.state==="error") return null;
    return sourceConversionRate(s.project,t,report());
  });
  const sourceRateText=()=>sourceHz()===44_100?"44,1":"96";
  const detail=()=>{
    const r=span(), t=track();
    return [
      ["Nguồn",t.instrument==="wav"?sourceHz()?"WAV · "+sourceRateText()+" → 48 kHz":"WAV":"Synth"],
      ["Bắt đầu",seconds(r.start)],
      ["Kết thúc",r.outside?"Ngoài bản phối":r.count===null?"Chưa rõ":seconds(r.start+r.count)],
      ["Thời lượng",r.outside?"0 s":r.count===null?"Chưa rõ":seconds(r.count)],
      ["Đỉnh mẫu",db(peak())+" dBFS"]
    ];
  };
  return <View testID="selection-info" style={{borderTopWidth:1,borderColor:edge,marginTop:4,padding:15,gap:10}}>
    <Text testID="selection-heading" style={label}
      accessibilityLabel={"Vùng đã chọn"+(track().instrument==="wav"?placedSamples(span()):"")}>VÙNG ĐÃ CHỌN</Text>
    <Each of={detail()}>{item=>
      <View style={{...row,justifyContent:"space-between"}}>
        <Text style={{fontSize:12,color:soft}}>{item()[0]}</Text>
        <Text testID={item()[0]==="Nguồn"?"selection-source":undefined}
          accessibilityLabel={item()[0]==="Nguồn"?(sourceHz()?
            "WAV nguồn "+sourceRateText()+" kHz; mốc mẫu quy đổi 48 kHz theo bản dựng đã xác nhận.":item()[1]):undefined}
          style={{...mono,fontSize:12}}>{item()[1]}</Text>
      </View>
    }</Each>
    <If when={!!fade()}>
      <View style={{gap:3}}>
        <Text style={{fontSize:11,fontWeight:600,color:gold}}>Fade clip · trước EQ/vang</Text>
        <Text testID="fade-effective" style={{...mono,fontSize:11}}>{fadeSummary(fade()!)}</Text>
      </View>
    </If>
    <If when={!!clipTarget()}>
      <View style={{gap:5,borderTopWidth:1,borderColor:edge,paddingTop:8}}>
        <If when={!!excerpt()}>
          <Text testID="clip-export-span" style={{...mono,fontSize:11,color:accent}}>{clipRange()}</Text>
          <Text style={{fontSize:11,lineHeight:15,color:soft}}>Khoảng clip đã dựng. Xuất bản phối, giữ Tắt tiếng/Solo; không phải stem riêng.</Text>
          <Action id="export-clip-range" title="Xuất đoạn bản phối" primary icon="output"
            hint={"Xuất đoạn WAV của bản phối theo "+channelLabel(m.tracks().findIndex(k=>k.id===track().id),track().name)+
              ", từ mẫu "+(excerpt()?.request.firstSample??0)+" đến trước mẫu "+(excerpt()?.request.endSample??0)+
              ". Giữ Tắt tiếng và Solo, không phải stem riêng."}
            disabled={exportBlocked()} run={exportClip}/>
        </If>
        <Action id="seek-clip-start" title="Tua đầu clip" icon="back"
          hint={"Tua đầu clip "+channelLabel(m.tracks().findIndex(k=>k.id===track().id),track().name)+
            ", mẫu "+(clipTarget()?.request.firstSample??0)+". Giữ trạng thái phát hoặc tạm dừng."}
          disabled={cueBlocked()} run={cueClip}/>
      </View>
    </If>
  </View>;
}

export function Arrangement(p:{m:Session;choose:(id:string)=>void;add:()=>void;mixer:()=>void;
  snap:boolean;toggleSnap:()=>void;panel:boolean;sourcePeaks?:SourcePeaks|null}) {
  const m=p.m, viewport=signal(400), layout=signal(0);
  const invalidate=()=>layout.update(i=>i+1);
  const lease:DragLease={};
  // Pointer-down can leave focus in the transport or an inspector input.
  // Only cancel the live gesture, without consuming Escape at that control.
  cleanup(keymap.bind("escape",()=>lease.cancel?.(),{scope:"app",passThrough:true,when:"always",overFocused:true}));
  const height=()=>Math.max(81,Math.min(148,Math.floor(viewport()/Math.max(4,m.tracks().length))));
  const refs=new Map<string,LaneRefs>();
  const nav=navigation(m,()=>p.sourcePeaks,invalidate,
    id=>refs.get(id)?.row?.reveal({vertical:"nearest",animated:false}),()=>!!lease.cancel);
  lease.beginManual=nav.stopFollow;
  const reveal=revealOnEntry(m.current()?.id);
  const scroll=signal(0);
  const top=()=>Math.max(0,Math.min(scroll(),height()*m.tracks().length-viewport()));
  const first=computed(()=>Math.floor(top()/height()));
  const after=computed(()=>Math.ceil((top()+viewport())/height()));
  return <View testID="arrangement" style={{flex:1}} onLayout={invalidate}
    onTouchStartCapture={e=>{if(e.touches.length>1) invalidate();}}>
    <View style={{maxHeight:144}}><Scroll><ClipWarning m={m}/></Scroll></View>
    <View style={{flex:1}}>
      <Ruler m={m} add={p.add} snap={p.snap} toggleSnap={p.toggleSnap} view={nav.view()} stopFollow={nav.stopFollow}/>
      <Scroll testID="lane-scroll" style={{flex:1}} onLayout={e=>viewport.set(e.bounds.size.height)}
        onScroll={e=>{scroll.set(e.offset.y);invalidate();}}>
        <Each of={m.tracks()} key={t=>t.id}>{(t,i)=>
          <Lane reveal={reveal} refs={refs} m={m} t={t()} index={i()} height={height()} choose={p.choose} panel={p.panel}
            inView={i()>=first() && i()<after()}
            snap={p.snap} layout={layout()} lease={lease} sourcePeaks={p.sourcePeaks} view={nav.view()}/>
        }</Each>
      </Scroll>
      <ZoomBar nav={nav} m={m} width={header}/>
      <Overview m={m} mixer={p.mixer} nav={nav}/>
      <Playhead m={m} view={nav.view()}/>
    </View>
  </View>;
}
