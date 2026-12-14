import { Canvas, Scroll, Text, View, computed, signal, type GestureResponderEvent as Touch, type CanvasRenderingContext2D as Context } from "nsh";
import { Button } from "nsh/base";
import { Action, Fader, Mark, accent, db, edge, faint, focus, green, ink, label,
  mono, panText, row, soft, time, tint } from "./controls";
import { arrangeSeek, barFrame, clipSpan, score } from "./arrangement-geometry";
import { ghostCount } from "./drag-geometry";
import { handleWidth, minClipWidth } from "./trim-geometry";
import { paintSource, sourceDisplay, type SourcePeaks } from "./clip-wave";
import { clipDrag } from "./clip-drag";
import { ClipWarning } from "./clip-warning";
import type { Project, Session, Track } from "./session";

const header=224, rate=48_000;
const seconds=(n:number)=>String(Number((n/rate).toFixed(5))).replace(".",",")+" s";
const stamp=(n:number)=>time(n/rate)+","+String(Math.floor(n/48)%1000).padStart(3,"0");
const total=(p:Project)=>barFrame(p,p.bars);
const rulerHeight=49;
const fill={position:"absolute",top:0,bottom:0,left:0,right:0} as const;

// Every lane shares one linear project axis. At long durations thin the
// labels and omit minor subdivisions; never scale a lane by its own length.
function grid(c:Context,w:number,h:number,p:Project,ruler=false) {
  const barWidth=w/p.bars, frames=total(p);
  const split=barWidth>=132?16:barWidth>=40?4:1;
  let labelStep=1;
  while(labelStep*barWidth<87) labelStep*=2;
  for(let i=0;i<p.bars;i++) {
    const at=barFrame(p,i), x=Math.floor(at*w/frames);
    const next=barFrame(p,i+1)*w/frames;
    if(!ruler && i%2) { c.fillStyle="#ffffff05"; c.fillRect(x,0,next-x,h); }
    for(let j=0;j<split;j++) {
      const beat=j%(split/4)===0;
      const top=ruler?(j===0?0:beat?h-12:h-5):0;
      c.fillStyle=ruler?(j===0?"#52545e":beat?"#484a51":"#393a40"):
        j===0?"#ffffff32":beat?"#ffffff1b":"#ffffff09";
      c.fillRect(Math.floor(x+j*(next-x)/split),top,1,h-top);
    }
    if(!ruler || i%labelStep!==0 || x+73>w) continue;
    c.fillStyle=ink; c.font="650 13px sans-serif"; c.fillText(String(i+1),x+8,17);
    c.fillStyle=soft; c.font="11px sans-serif"; c.fillText(stamp(at),x+8,34);
  }
}

// Only a single transparent overlay follows the player. Progress does not
// regenerate the score, recompute spans or read any PCM.
function Playhead(p:{m:Session}) {
  return <Canvas testID="playhead"
    style={{...fill,left:header,pointerEvents:"none"}} draw={(c,s)=>{
      const m=p.m;
      if(!m.duration()) return;
      const x=Math.min(s.width-1,Math.max(0,Math.floor(m.position()/m.duration()*s.width)));
      c.fillStyle=m.preview()?"#ffffffd9":"#ffffff50"; c.fillRect(x,0,1,s.height);
      c.fillStyle=accent; c.beginPath(); c.moveTo(x-6,0); c.lineTo(x+7,0);
      c.lineTo(x+7,7); c.lineTo(x+.5,14); c.lineTo(x-6,7); c.closePath(); c.fill();
    }}/>;
}

function Ruler(p:{m:Session;add:()=>void;snap:boolean;toggleSnap:()=>void}) {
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
      seconds(total(m.project()!))+(m.preview()?". Nhấn để tua.":". Dựng thử để bật tua.")}
      style={{flex:1}} onLayout={e=>{width=e.bounds.size.width;}}
      onPress={e=>{if(width>0 && m.preview() && !m.locked())
        m.seek(arrangeSeek(e.position.x,width,total(m.project()!))/rate);}}
      draw={(c,s)=>grid(c,s.width,s.height,m.project()!,true)}/>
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

function Lane(p:{m:Session;t:Track;index:number;height:number;choose:(id:string)=>void;
  snap:boolean;panel:boolean;layout:number;sourcePeaks?:SourcePeaks|null}) {
  const m=p.m, t=()=>p.t, project=()=>m.project()!;
  const selected=()=>m.current()?.id===t().id;
  const active=()=>!t().mute && (t().solo || !m.tracks().some(k=>k.solo));
  const color=()=>tint(t().instrument);
  const wav=()=>t().instrument==="wav";
  const span=computed(()=>clipSpan(project(),t(),m.currentBounce()?m.report():null));
  const drag=clipDrag(m,t,span,()=>p.snap,()=>p.layout,()=>p.panel);
  const laneWidth=signal(0);
  const source=computed(()=>{
    if(!wav() || !selected() || !active() || !p.sourcePeaks || m.locked() || m.starting() ||
       m.trimDraft(t().id) || drag.side() || drag.frame()!==null) return null;
    const s=m.state()!, report=m.report(), r=span();
    const marker=!report && !s.previewUrl && !s.exportPath && !s.exportId;
    if(!marker && (!m.currentBounce() || !report || !report.tracks.some(k=>k.id===t().id && k.active!==false))) return null;
    const measured=sourceDisplay(p.sourcePeaks,t(),r,marker);
    return measured && laneWidth()*measured.frames/r.total>=minClipWidth?measured:null;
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
      (wave?". Dạng sóng nguồn trước hiệu ứng":"");
  };
  const choose=()=>p.choose(t().id);
  return <View testID={"row-"+t().id} style={{height:p.height,flexDirection:"row",borderBottomWidth:1,borderColor:edge,
    backgroundColor:selected()?"#1b1c22":"#121317"}}>
    <View style={{width:header,justifyContent:"center",gap:p.height>100?9:4,paddingHorizontal:12,
      backgroundColor:selected()?"#32343c":"#1b1c21",borderColor:edge,borderRightWidth:1}}>
      <View style={{position:"absolute",left:0,top:0,bottom:0,width:3,backgroundColor:selected()?color():"transparent"}}/>
      <View style={{...row,gap:5}}>
        <Button testID={"select-"+t().id} selected={selected()} accessibilityLabel={"Chỉnh "+t().name}
          onPress={choose} focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#36373d"}}
          style={{...row,flex:1,gap:7,height:33,borderRadius:4}}>
          <Text style={{...mono,fontSize:11,color:soft}}>{String(p.index+1).padStart(2,"0")}</Text>
          <Mark name={t().instrument} color={color()} size={18}/>
          <Text style={{flex:1,fontSize:14,fontWeight:640,color:selected()?color():ink,numberOfLines:1}}>{t().name}</Text>
        </Button>
        <Action id={"mute-"+t().id} title="M" hint={"Tắt tiếng "+t().name} selected={t().mute}
          color="#ff947b" disabled={m.locked()} run={()=>{void m.mix(t().id,{mute:!t().mute});}}/>
        <Action id={"solo-"+t().id} title="S" hint={"Solo "+t().name} selected={t().solo}
          color="#ffcd70" disabled={m.locked()} run={()=>{void m.mix(t().id,{solo:!t().solo});}}/>
      </View>
      <View style={{...row,height:24}}>
        <Fader id={"gain-"+t().id} title={"Âm lượng "+t().name} compact min={-60} max={12} step={.5}
          value={t().gainDb} color={active()?color():faint} format={n=>db(n)+" dB"}
          disabled={m.locked()} commit={gainDb=>{void m.mix(t().id,{gainDb});}}/>
      </View>
      <If when={p.height>=107}>
        <View style={{...row,justifyContent:"space-between"}}>
          <Text style={{...mono,fontSize:11,color:soft}}>{span().outside?"Ngoài bản phối":!active()?"Đang tắt":wav()?"WAV · "+seconds(span().start):"Synth"}</Text>
          <Text style={{...mono,fontSize:11,color:soft}}>{panText(t().pan)}</Text>
        </View>
      </If>
    </View>
    <View testID={"region-"+t().id} role="button" accessibilityState={{selected:selected()}}
      onPress={e=>{if(drag.canClick(e.clickCount)) choose();}} focusVisibleStyle={focus}
      onLayout={e=>{
        const {width,height}=e.bounds.size;
        drag.size(width,height);
        laneWidth.set(width);
      }}
      onTouchStart={drag.down} onTouchMove={drag.move} onTouchEnd={drag.up} onTouchCancel={drag.cancel}
      onMouseMove={e=>drag.hover(e.position.x,e.position.y)} onMouseLeave={()=>drag.over.set(null)}
      accessibilityLabel={t().name+". "+info()+(active()?".":". Đang tắt.")}
      accessibilityHint={drag.handles()?"Kéo tay nắm để cắt, kéo thân WAV để đổi vị trí. Có thể nhập mốc trong Cắt clip.":wav()?"Kéo ngang để đổi thời điểm vào hoặc nhấn để chỉnh kênh.":"Nhấn để chỉnh kênh."}
      style={{flex:1,cursor:drag.cursor()}}
      hoverStyle={{backgroundColor:"#ffffff09"}}>
      <Canvas style={{...fill,pointerEvents:"none",opacity:drag.frame()!==null ? .35 : active()?1:.4}} draw={(c,s)=>{
        const w=s.width, h=s.height, r=span(), fg=color(), left=w*r.start/r.total;
        const width=w*(r.count??0)/r.total;
        const top=5, bottom=h-5, area=bottom-top;
        grid(c,w,h,project());
        const wave=source();
        if(wav() && (r.outside || !width || width<1)) {
          const x=Math.min(w-1,Math.floor(left));
          // No report: keep the same single draggable marker. This optional
          // unboxed waveform is only a source reading, not a rendered clip.
          if(wave) {
            c.fillStyle=fg;
            paintSource(c,wave.bins,left,w*wave.frames/r.total,top+24,bottom-3,1,0);
          }
          const hint=wave?"Dạng sóng nguồn · "+seconds(r.start)+" · Kéo vạch để đặt":
            r.outside?"Ngoài bản phối  ·  "+seconds(r.start):r.count===null?
            "Vào "+seconds(r.start)+"  ·  Dựng thử để xem độ dài":seconds(r.start)+"  ·  "+seconds(r.count);
          if(!r.outside) {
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
        c.save(); c.beginPath(); c.rect(left,top,width,area); c.clip();
        c.fillStyle=fg+(selected()?"43":"28"); c.fillRect(left,top,width,area);
        c.fillStyle=fg+(selected()?"ee":"65"); c.fillRect(left,top,width,21);
        c.fillStyle=selected()?"#18171c":ink; c.font="600 12px sans-serif";
        const caption=!wave?"":width>=320?"Dạng sóng nguồn · trước hiệu ứng":width>=217?"Dạng sóng nguồn":"";
        if(caption) {
          c.font="550 11px sans-serif"; c.textAlign="right";
          c.fillText(caption,left+width-10,top+15);
          c.textAlign="left"; c.font="600 12px sans-serif";
          c.save(); c.beginPath();
          c.rect(left+9,top,width-18-(width>=320?197:105),21); c.clip();
          c.fillText(t().name+"   ·   WAV",left+9,top+15);
          c.restore();
        } else if(width>62) c.fillText(t().name+"   ·   "+(wav()?"WAV":"Synth"),left+9,top+15);
        if(wav()) {
          c.fillStyle=fg;
          if(wave) {
            const handles=drag.handles();
            paintSource(c,wave.bins,left,width,top+24,bottom-(width>85?20:3),
              handles?handleWidth:0,handles?.right!=null?handleWidth:0);
          }
          if(width>85) {
            c.font="550 12px sans-serif";
            c.fillText(seconds(r.start)+"   →   "+seconds(r.start+r.count!),left+10,
              wave?bottom-6:top+area/2+14,width-20);
          }
        } else {
          // These fixed-width marks denote onsets, NOT note lengths or
          // amplitudes. Drums use the four instrument lanes, pitches use MIDI.
          const drum=t().instrument==="drums";
          const lo=drum?0:t().instrument==="bass"?29:53, hi=drum?3:lo+23;
          const mark=Math.max(1,Math.min(drum?7:15,w/project().bars/15));
          const y0=top+30, range=bottom-y0-10;
          c.fillStyle=fg;
          for(const e of events()) {
            const x=Math.floor(w*e.frame/r.total), y=Math.round(y0+(hi-e.note)/(hi-lo)*range);
            c.fillRect(x,y,mark,drum?5:4);
          }
        }
        c.strokeStyle=fg+(selected()?"ff":"99"); c.lineWidth=1;
        c.strokeRect(left+.5,top+.5,width-1,area-1); c.restore();
      }}/>
      <If when={!!drag.handles()}>
        <Handle id={t().id} name={t().name} left={drag.handles()!.left}
          moving={drag.frame()!==null} down={e=>drag.grip(e,"left")}/>
        <If when={drag.handles()!.right!==null}>
          <Handle id={t().id} name={t().name} right left={drag.handles()!.right!-handleWidth}
            moving={drag.frame()!==null} down={e=>drag.grip(e,"right")}/>
        </If>
      </If>
      <If when={drag.frame()!==null}>
        <Canvas style={{...fill,pointerEvents:"none"}} draw={(c,s)=>{
          const start=ghost(), length=drag.cut()?.count??ghostCount(project(),t(),m.currentBounce()?m.report():null,start);
          const x=Math.min(s.width-1,Math.floor(s.width*start/span().total));
          const w=s.width*(length??0)/span().total;
          if(w>=1) {
            c.fillStyle="#e790be45"; c.fillRect(x,5,w,s.height-10);
            c.strokeStyle=tint("wav"); c.strokeRect(x+.5,5.5,w-1,s.height-11);
          }
          const edge=drag.side()==="right"?Math.min(s.width-1,x+w):x;
          c.fillStyle=ink; c.fillRect(edge,3,1,s.height-6);
        }}/>
        <Text testID={"ghost-"+t().id} style={{position:"absolute",left:10,top:10,pointerEvents:"none",
          ...mono,color:ink,backgroundColor:"#311e30",paddingHorizontal:8,paddingVertical:4,borderRadius:4}}>
          {ghostText()+(p.snap?"  ·  Bám phách":"  ·  Tự do")}
        </Text>
      </If>
    </View>
  </View>;
}

// This overview always shows the measured master, never a source clip.
// A separate Mixer view retains the authenticated, stereo sample zoom.
function Overview(p:{m:Session;mixer:()=>void}) {
  const m=p.m;
  const peaks=()=>{
    const report=m.report();
    return m.currentBounce() && report?.frames===total(m.project()!) && report.peaks?.length===96?report.peaks:[];
  };
  return <View style={{height:91,flexDirection:"row",backgroundColor:"#18191e",borderTopWidth:1,borderColor:edge}}>
    <Button testID="overview-mix" accessibilityLabel="Mở Bàn mix để xem chi tiết dạng sóng" focusVisibleStyle={focus}
      onPress={p.mixer} hoverStyle={{backgroundColor:"#2c2d33"}}
      style={{width:header,paddingHorizontal:14,justifyContent:"center",gap:5,borderRightWidth:1,borderColor:edge}}>
      <View style={{...row,gap:8}}>
        <Mark name="mix" color={green} size={17}/>
        <Text style={{color:ink,fontWeight:610,fontSize:14}}>Tổng quan</Text>
        <View style={{flex:1}}/><Mark name="next" color={soft} size={14}/>
      </View>
      <Text style={{...mono,color:soft,fontSize:11}}>
        {m.preview()?"Nghe thử · r"+m.state()!.revision:m.state()?.exportPath?"Bản xuất · r"+m.state()!.revision:"Chưa có bản nghe thử cho r"+(m.state()?.revision??0)}
      </Text>
      <Text style={{...mono,color:soft,fontSize:11}}>{"Giảm đều "+(m.report()?.reductionDb.toFixed(1)??"—")+" dB"}</Text>
    </Button>
    <View style={{flex:1,justifyContent:"center"}}>
      <Canvas testID="overview" style={fill}
        accessibilityLabel={peaks().length?"Đỉnh mẫu đo trên toàn bản phối":"Chưa có dạng sóng"}
        draw={(c,s)=>{
          grid(c,s.width,s.height,m.project()!);
          const bins=peaks();
          if(!bins.length) return;
          const stride=s.width/bins.length;
          c.fillStyle=green;
          for(let i=0;i<bins.length;i++) {
            const amp=Math.min(1,Math.max(0,bins[i]))*(s.height/2-6);
            if(amp) c.fillRect(i*stride,s.height/2-amp,Math.max(1,stride-1),amp*2);
          }
        }}/>
      <If when={peaks().length===0}>
        <Text style={{fontSize:13,color:soft,textAlign:"center"}}>
          {m.running()?"Đang dựng âm thanh…":"Dựng thử để xem dạng sóng và nghe bản phối."}
        </Text>
      </If>
    </View>
  </View>;
}

// Summary for the selected, saved interval. Draft trim text and sources on
// disk are never used as a substitute for a report on the current revision.
export function SelectionInfo(p:{m:Session;t:Track}) {
  const m=p.m, track=()=>p.t;
  const report=()=>m.currentBounce()?m.report():null;
  const span=computed(()=>clipSpan(m.project()!,track(),report()));
  const peak=()=>report()?.tracks.find(r=>r.id===track().id)?.peakDb;
  const detail=()=>{
    const r=span(), t=track();
    return [
      ["Nguồn",t.instrument==="wav"?"WAV":"Synth"],
      ["Bắt đầu",seconds(r.start)],
      ["Kết thúc",r.outside?"Ngoài bản phối":r.count===null?"Chưa rõ":seconds(r.start+r.count)],
      ["Thời lượng",r.outside?"0 s":r.count===null?"Chưa rõ":seconds(r.count)],
      ["Đỉnh mẫu",db(peak())+" dBFS"]
    ];
  };
  return <View testID="selection-info" style={{borderTopWidth:1,borderColor:edge,marginTop:4,padding:15,gap:10}}>
    <Text style={label}>VÙNG ĐÃ CHỌN</Text>
    <Each of={detail()}>{item=>
      <View style={{...row,justifyContent:"space-between"}}>
        <Text style={{fontSize:12,color:soft}}>{item()[0]}</Text>
        <Text style={{...mono,fontSize:12}}>{item()[1]}</Text>
      </View>
    }</Each>
  </View>;
}

export function Arrangement(p:{m:Session;choose:(id:string)=>void;add:()=>void;mixer:()=>void;
  snap:boolean;toggleSnap:()=>void;panel:boolean;sourcePeaks?:SourcePeaks|null}) {
  const m=p.m, viewport=signal(400), layout=signal(0);
  const invalidate=()=>layout.update(i=>i+1);
  const height=()=>Math.max(81,Math.min(148,Math.floor((viewport()-34)/Math.max(4,m.tracks().length))));
  return <View testID="arrangement" style={{flex:1}} onLayout={invalidate}
    onKeyDown={e=>{if(e.key==="Escape") invalidate();}}
    onTouchStartCapture={e=>{if(e.touches.length>1) invalidate();}}>
    <View style={{maxHeight:144}}><Scroll><ClipWarning m={m}/></Scroll></View>
    <View style={{flex:1}}>
      <Ruler m={m} add={p.add} snap={p.snap} toggleSnap={p.toggleSnap}/>
      <Scroll testID="lane-scroll" style={{flex:1}} onLayout={e=>viewport.set(e.bounds.size.height)} onScroll={invalidate}>
        <Each of={m.tracks()} key={t=>t.id}>{(t,i)=>
          <Lane m={m} t={t()} index={i()} height={height()} choose={p.choose} panel={p.panel}
            snap={p.snap} layout={layout()} sourcePeaks={p.sourcePeaks}/>
        }</Each>
        <View style={{...row,height:34,paddingHorizontal:13,gap:13}}>
          <Text style={{fontSize:11,color:soft,width:header-13}}>M · Tắt tiếng      S · Solo</Text>
          <Text style={{fontSize:11,color:soft,flex:1,numberOfLines:1}}>
            {(m.preview()?"Nhấn thước để tua. ":"")+(m.tracks().some(t=>t.instrument==="wav")?
              "Kéo vạch hoặc thân WAV để di chuyển, kéo tay nắm để cắt.":"Dấu trên kênh Synth là thời điểm bắt đầu nốt.")}
          </Text>
        </View>
      </Scroll>
      <Overview m={m} mixer={p.mixer}/>
      <Playhead m={m}/>
    </View>
  </View>;
}
