import { Canvas, Scroll, Text, View, cleanup, computed, effect, keymap, signal, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, Capsule, Fader, Mark, TrackToggle, accent, card, channelLabel, db, edge, faint, focus, green,
  ink, label, mono, number, panText, percent, revealOnEntry, row, soft, time, tint } from "./controls";
import type { Project, Session, Track } from "./session";

import { seekFrame } from "./wave";
import { transportBeat } from "./arrangement-geometry";
import { ClipWarning } from "./clip-warning";

function Waveform(p:{m:Session}) {
  const m=p.m, z=m.zoom;
  cleanup(z.clear);
  let width=0;
  const loaded=()=>!!m.report()?.peaks?.length;
  const stamp=(frame:number)=>(frame/rate).toFixed(3).replace(".",",");
  const windowText=()=>{
    const a=z.detail();
    return a?stamp(a.first)+" – "+stamp(a.first+a.count)+" s":"";
  };
  const stereo=()=> "L "+db(z.detail()?.leftDb)+"   R "+db(z.detail()?.rightDb)+" dBFS";
  return <View style={{gap:10}}>
    <View style={{height:88,borderRadius:10,overflow:"hidden",justifyContent:"center",backgroundColor:"#101013"}}>
      <Canvas testID="wave" accessibilityLabel={z.detail()?
        "Đỉnh mẫu PCM "+windowText()+", trái ở trên, phải ở dưới. "+stereo()+". Nhấn để tua.":
        "Đỉnh mẫu PCM theo thời gian"}
        style={{position:"absolute",left:0,top:0,right:0,bottom:0}}
        onLayout={e=>{width=e.bounds.size.width;}}
        onPress={e=>{
          if(!m.preview() || width<=0 || z.loading()) return;
          const a=z.detail();
          m.seek(a?seekFrame(a,e.position.x,width)/rate:e.position.x/width*m.duration());
        }}
        draw={(c,s)=>{
          const w=s.width, h=s.height, a=z.detail();
          const elapsed=a?(m.position()*rate-a.first)/a.count:m.duration()?m.position()/m.duration():0;
          if(a) {
            // A fixed window, not a scrolling playback buffer. One column per
            // measured stereo bin. Zero remains zero, including hard pans.
            const stride=w/a.left.length;
            for(let k=1;k<5;k++) {
              c.fillStyle="#2b2b35"; c.fillRect(Math.floor(k*w/5),0,1,h);
            }
            for(let i=0;i<a.left.length;i++) {
              const x=i*stride, l=Math.sqrt(a.left[i])*39, r=Math.sqrt(a.right[i])*39;
              c.fillStyle=i/a.left.length<elapsed?accent:"#ac9ce7";
              if(l) c.fillRect(x,h/2-1-l,Math.max(1,stride-1),l);
              c.fillStyle=i/a.left.length<elapsed?accent:green;
              if(r) c.fillRect(x,h/2+1,Math.max(1,stride-1),r);
            }
          } else {
            // The overview retains the report's 96 measured columns. At longer
            // durations, keep just the bar lines instead of crowding the view.
            const bars=m.project()?.bars||4, grid=w/(bars*4)<5?4:1;
            for(let i=grid;i<bars*4;i+=grid) {
              c.fillStyle=i%4?"#1b1b21":"#2b2b35";
              c.fillRect(Math.floor(i*w/(bars*4)),0,1,h);
            }
            const peaks=m.report()?.peaks || [], stride=w/peaks.length;
            for(let i=0;i<peaks.length;i++) {
              const x=i*stride+1;
              const blocks=Math.round(Math.sqrt(Math.max(0,Math.min(1,peaks[i])))*9);
              c.fillStyle=i/peaks.length<elapsed?accent:"#ac9ce7";
              for(let k=0;k<blocks;k++) {
                c.fillRect(x,h/2-4*(k+1),Math.max(1,stride-2),3);
                c.fillRect(x,h/2+1+4*k,Math.max(1,stride-2),3);
              }
            }
          }
          if(loaded()) {
            c.fillStyle="#43434c"; c.fillRect(0,h/2-.5,w,1);
            if(m.preview() && elapsed>=0 && elapsed<=1) {
              c.fillStyle=ink; c.fillRect(Math.floor(elapsed*(w-2)),0,2,h);
            }
          }
        }}/>
      <If when={!loaded()}>
        <Text style={{textAlign:"center",color:soft,fontSize:13,fontWeight:520}}>
          {m.offline()?"Chờ đồng bộ":m.running()?"Đang dựng âm thanh…":"Dựng thử để xem dạng sóng và nghe bản phối."}
        </Text>
      </If>
    </View>
    <View style={{...row,gap:10}}>
      <If when={z.available()}>
        <View style={{...row,gap:5}}>
          <Action id="wave-all" title="Tổng quan" selected={!z.area()} run={z.clear}/>
          <Action id="wave-500" title="0,5 s" hint="Xem nửa giây quanh điểm phát" selected={z.area()?.count===24_000}
            disabled={m.locked()} run={()=>z.show(24_000,m.position())}/>
          <Action id="wave-250" title="0,25 s" hint="Xem một phần tư giây quanh điểm phát" selected={z.area()?.count===12_000}
            disabled={m.locked()} run={()=>z.show(12_000,m.position())}/>
          <If when={!!z.area()}>
            <Action id="wave-prev" title="Xem vùng trước" icon="back" hiddenLabel
              disabled={m.locked() || !z.area()?.first} run={()=>z.move(-1)}/>
            <Action id="wave-next" title="Xem vùng sau" icon="next" hiddenLabel
              disabled={m.locked() || !z.hasNext()} run={()=>z.move(1)}/>
          </If>
        </View>
      </If>
      <If when={!!z.detail()}>
        <Text testID="wave-window" accessibilityLiveRegion="polite" style={{...mono,flex:1}}>{windowText()}</Text>
        <Text testID="wave-stereo" style={{...mono,color:soft}}>{stereo()}</Text>
      </If>
      <If when={z.loading() || z.failed()}>
        <Text testID="wave-status" accessibilityLiveRegion="polite" style={{...mono,flex:1,color:z.failed()?accent:soft}}>
          {z.loading()?"Đang đọc mẫu âm thanh…":"Không đọc được chi tiết. Đang hiện tổng quan."}
        </Text>
      </If>
      <If when={!z.area() && !z.failed()}>
        <Text style={{...mono,color:soft,flex:1}}>
          {m.offline()?"Đồng bộ để kiểm tra bản nghe thử.":m.preview()?"Nghe thử · r"+m.state()!.revision+"   /   Nhấn để tua":
            m.running()?"Đang xử lý…":m.exportPath()?"Bản xuất · r"+m.state()!.revision+"   /   Dựng thử để nghe":"Chưa có bản nghe thử cho r"+(m.state()?.revision??0)}
        </Text>
        <Text testID="mix-sample-peak" style={{...mono,color:soft}}>{"Đỉnh mẫu "+db(m.report()?.peakDb)+" dBFS"}</Text>
        <Text testID="mix-reduction" style={{...mono,color:soft}}>{"Giảm đều "+(m.report()?.reductionDb.toFixed(1)??"—")+" dB"}</Text>
      </If>
    </View>
  </View>;
}

function Stepper(p:{title:string;id:string;value:number;low:number;high:number;disabled:boolean;apply:(n:number)=>void;edit?:()=>void;editDisabled?:boolean}) {
  return <View style={{...row,gap:5}}>
    <Action id={p.id+"-down"} icon="back" title={"Giảm "+p.title} hiddenLabel
      run={()=>p.apply(p.value-1)} disabled={p.disabled||p.value<=p.low}/>
    {p.edit?<Button testID={p.id+"-edit"} accessibilityLabel={"Nhập "+p.title+", hiện tại "+p.value}
      disabled={p.editDisabled} onPress={()=>p.edit?.()} focusVisibleStyle={focus}
      hoverStyle={{backgroundColor:"#404047"}} disabledStyle={{opacity:.44}}
      style={{height:32,minWidth:62,paddingHorizontal:4,borderRadius:5,backgroundColor:"#2b2b31",justifyContent:"center"}}>
      <Text testID={p.id+"-value"} style={{...mono,textAlign:"center"}}>{p.value+" "+p.title}</Text>
    </Button>:<Text testID={p.id+"-value"} style={{...mono,minWidth:58,textAlign:"center"}}>{p.value+" "+p.title}</Text>}
    <Action id={p.id+"-up"} icon="next" title={"Tăng "+p.title} hiddenLabel
      run={()=>p.apply(p.value+1)} disabled={p.disabled||p.value>=p.high}/>
  </View>;
}

const maxBars=64;
function barBeat(m:Session) {
  const p=m.project();
  if(!p) return "—";
  const beat=transportBeat(p,m.position());
  return String(1+Math.floor(beat/4)).padStart(2,"0")+" : "+(1+beat%4);
}
export function Transport(p:{m:Session;panel:boolean;toggle:()=>void}) {
  const m=p.m, compact=signal(false);
  type Field="bpm"|"bars";
  const draft=signal<{revision:number;text:string;field:Field}|null>(null);
  const bars=()=>m.project()?.bars||4;
  const bpm=()=>m.project()?.bpm||96;
  const editingBpm=()=>draft()?.field==="bpm";
  const editingBars=()=>draft()?.field==="bars";
  const proposed=()=>{
    const text=draft()?.text.trim()||"";
    return (editingBpm()?/^\d{1,3}$/:/^\d{1,2}$/).test(text)?Number(text):0;
  };
  const stale=()=>!!draft() && draft()?.revision!==m.state()?.revision;
  const valid=()=>!stale() && (editingBpm()?proposed()>=60 && proposed()<=200:proposed()>=1 && proposed()<=maxBars);
  // Only the currently focused numeric Input may cancel its draft by Esc.
  // Leave IME composition and keys in other controls to the host.
  let focusedField:Field|undefined, composing=false, numberEscape:(()=>void)|undefined;
  function releaseNumberEscape() {numberEscape?.();numberEscape=undefined;}
  function cancelNumber() {
    if(m.pending()) return;
    releaseNumberEscape();
    focusedField=undefined;composing=false;draft.set(null);
  }
  function bindNumberEscape() {
    releaseNumberEscape();
    const field=focusedField;
    if(field && !composing && draft()?.field===field)
      numberEscape=keymap.bind("escape",()=>{
        if(focusedField===field && !composing && draft()?.field===field) cancelNumber();
      },{when:"always",forFocus:true,overFocused:true,repeat:false});
  }
  function numberFocus(field:Field) {
    focusedField=field;composing=false;bindNumberEscape();
  }
  function numberBlur(field:Field) {
    if(focusedField!==field) return;
    focusedField=undefined;composing=false;releaseNumberEscape();
  }
  function numberComposition(field:Field,active:boolean) {
    if(focusedField!==field) return;
    composing=active;bindNumberEscape();
  }
  effect(()=>{if(!draft()) {focusedField=undefined;composing=false;releaseNumberEscape();}});
  cleanup(releaseNumberEscape);
  function editNumber(field:Field) {
    const current=m.state();
    if(current && !m.locked() && !draft()) draft.set({revision:current.revision,text:"",field});
  }
  async function applyNumber(field:Field) {
    const own=draft();
    if(m.locked() || !own || own.field!==field || !valid()) return;
    const value=proposed();
    if(value===(field==="bpm"?bpm():bars()) || await m.mix("master",{[field]:value})) {
      if(draft()===own) draft.set(null);
    }
  }
  return <View onLayout={e=>compact.set(e.bounds.size.width<1110)}
    style={{paddingHorizontal:14,paddingVertical:10,gap:10,backgroundColor:"#202126",borderBottomWidth:1,borderColor:edge}}>
    <View style={{...row,gap:compact()?4:8}}>
      <Action id="play" title={m.playing()?"Tạm dừng":"Phát"} icon={m.playing()?"pause":"play"} primary
        disabled={!m.preview() || m.starting() || (m.locked()&&!m.playing())} run={()=>{void m.toggle();}}/>
      <Action id="stop" title="Dừng" icon="stop" hiddenLabel run={m.stop} disabled={!m.preview()}/>
      <Action id="loop" title="Lặp cả bài" icon="loop" selected={m.loop()} webToggle run={m.repeat}/>
      <Text testID="clock" style={{...number,fontSize:18,letterSpacing:-.4,color:ink,marginLeft:compact()?3:7}}>
        {time(m.position())+" / "+time(m.duration())}
      </Text>
      <View style={{height:23,width:1,backgroundColor:"#3e4047",marginHorizontal:compact()?4:9}}/>
      <Text testID="beat" accessibilityLabel="Vị trí theo ô và phách"
        style={{...mono,color:accent,minWidth:53,fontSize:15}}>{barBeat(m)}</Text>
      <Text style={{...mono,color:soft}}>4 / 4</Text>
      <View style={{flex:1}}/>
      <Stepper id="bpm" title="BPM" value={bpm()} low={60} high={200} disabled={m.locked() || editingBpm()}
        edit={()=>editNumber("bpm")} editDisabled={m.locked() || !!draft()} apply={bpm=>{void m.mix("master",{bpm});}}/>
      <Stepper id="bars" title="ô nhịp" value={bars()} low={1} high={maxBars} disabled={m.locked() || editingBars()}
        apply={bars=>{void m.mix("master",{bars});}}/>
      <Action id="bars-edit" title="Nhập" hint="Nhập số ô nhịp" run={()=>editNumber("bars")} disabled={m.locked() || !!draft()}/>
      <View style={{height:23,width:1,backgroundColor:"#3e4047",marginHorizontal:6}}/>
      <Action id="inspector" title="Chỉnh kênh" icon="panel" selected={p.panel}
        hint={p.panel?"Thu gọn bảng chỉnh kênh":"Mở bảng chỉnh kênh"} run={p.toggle}/>
    </View>
    <If when={editingBpm()}>
      <View style={{...row,gap:9}}>
        <Text style={mono}>Tempo BPM</Text>
        <Input testID="bpm-input" accessibilityLabel="Tempo BPM từ 60 đến 200" accessibilityHint="Enter lưu, Esc hủy khi ô đang được chọn." autoFocus
          onFocus={()=>numberFocus("bpm")} onBlur={()=>numberBlur("bpm")}
          onCompositionChange={e=>numberComposition("bpm",e.composing)}
          value={draft()?.text??""} placeholder={String(bpm())} autoCorrect={false} autoCapitalize="none"
          readonly={m.locked() || stale()} submitBehavior="submit" onSubmit={()=>{void applyNumber("bpm");}}
          onChange={({value})=>{const d=draft();if(d?.field==="bpm" && !m.locked() && !stale()) draft.set({...d,text:value});}}
          style={{...mono,width:76,height:32,borderRadius:8,paddingHorizontal:10,backgroundColor:"#101013",
            borderWidth:1,borderColor:edge,placeholderColor:soft,caretColor:accent}} focusStyle={{borderColor:accent}}/>
        <Text testID="bpm-hint" accessibilityLiveRegion="polite"
          style={{flex:1,fontSize:13,color:stale() || (draft()?.text && !valid())?accent:soft}}>
          {stale()?"Dự án đã thay đổi. Nhấn Hủy rồi nhập lại.":"60–200, số nguyên. WAV giữ mốc giây, không kéo giãn. Esc hủy."}
        </Text>
        <Action id="bpm-apply" title="Lưu" hint="Lưu tempo BPM" primary disabled={m.locked() || !valid()} run={()=>{void applyNumber("bpm");}}/>
        <Action id="bpm-cancel" title="Hủy" hint="Hủy nhập tempo BPM" disabled={m.pending()} run={cancelNumber}/>
      </View>
    </If>
    <If when={editingBars()}>
      <View style={{...row,gap:9}}>
        <Text style={mono}>Số ô nhịp</Text>
        <Input testID="bars-input" accessibilityLabel="Số ô nhịp từ 1 đến 64" accessibilityHint="Enter lưu, Esc hủy khi ô đang được chọn." autoFocus
          onFocus={()=>numberFocus("bars")} onBlur={()=>numberBlur("bars")}
          onCompositionChange={e=>numberComposition("bars",e.composing)}
          value={draft()?.text??""} placeholder={String(bars())} autoCorrect={false} autoCapitalize="none"
          readonly={m.locked() || stale()} submitBehavior="submit" onSubmit={()=>{void applyNumber("bars");}}
          onChange={({value})=>{const d=draft();if(d?.field==="bars" && !m.locked() && !stale()) draft.set({...d,text:value});}}
          style={{...mono,width:76,height:32,borderRadius:8,paddingHorizontal:10,backgroundColor:"#101013",
            borderWidth:1,borderColor:edge,placeholderColor:soft,caretColor:accent}} focusStyle={{borderColor:accent}}/>
        <Text testID="bars-hint" accessibilityLiveRegion="polite"
          style={{flex:1,fontSize:13,color:stale() || (draft()?.text && !valid())?accent:soft}}>
          {stale()?"Dự án đã thay đổi. Nhấn Hủy rồi nhập lại.":"Nhập số nguyên từ 1 đến 64. Esc hủy."}
        </Text>
        <Action id="bars-apply" title="Lưu" hint="Lưu số ô nhịp" primary disabled={m.locked() || !valid()} run={()=>{void applyNumber("bars");}}/>
        <Action id="bars-cancel" title="Hủy" hint="Hủy nhập số ô nhịp" disabled={m.pending()} run={cancelNumber}/>
      </View>
    </If>
  </View>;
}

// A WAV starts on the 48 kHz project clock, independent of the source rate.
// Keep exact frame counts through the slider: formatting is display-only.
const rate=48_000, stepFrames=480;
const lastFrame=maxBars*4*rate-1; // 12,287,999: four beats per bar at 60 BPM.
const startText=(frame:number)=>(frame/rate).toFixed(frame%stepFrames?5:2).replace(".",",")+" s";
const outside=(m:Session,t:Track)=>t.instrument==="wav" && (t.startFrame??0)>=Math.round(m.duration()*rate);

function Placement(p:{m:Session;t:Track;scope:string}) {
  const m=p.m;
  const start=()=>p.t.startFrame??0;
  const end=()=>Math.round(m.duration()*rate);
  // Shortening the arrangement must not quantize or overwrite a saved start.
  const max=()=>Math.max(start(),Math.min(lastFrame,end()-1));
  function place(frame:number) {
    if(busy() || m.current()?.id!==p.t.id || p.t.instrument!=="wav" || !Number.isInteger(frame) || frame<0 || frame>lastFrame || frame===start()) return;
    return m.mix(p.t.id,{startFrame:frame});
  }
  // Fine nudges use the absolute project clock, not the source rate,
  // timeline zoom, beat snap or the slider's 480-frame grid.
  const who=()=>channelLabel(m.tracks().findIndex(t=>t.id===p.t.id),p.t.name);
  // Exact absolute placement is a local draft, not a second editing API.
  // The existing slider and nudges keep their old 480/1-frame steps.
  type Draft={id:string;scope:string;revision:number;base:number;text:string};
  const draft=signal<Draft|null>(null);
  const upper=()=>Math.min(lastFrame,end()-1);
  const own=(d:Draft)=>p.t.id===d.id && m.current()?.id===d.id && p.scope===d.scope;
  const stale=()=>{const d=draft();return !!d && (!own(d) || m.state()?.revision!==d.revision || start()!==d.base);};
  const proposed=()=>{
    const raw=draft()?.text.trim()??"";
    if(!/^[0-9]{1,8}$/.test(raw)) return null;
    const frame=Number(raw);
    return frame<=upper()?frame:null;
  };
  const valid=()=>!stale() && proposed()!==null;
  const busy=()=>m.locked() || !!draft();
  const earlier=()=>!busy() && start()>0;
  const later=()=>!busy() && start()+1<end() && start()+1<=lastFrame;
  effect(()=>{
    const d=draft();
    if(d && !own(d)) draft.set(null);
  });
  function open() {
    const s=m.state();
    if(s && p.t.instrument==="wav" && m.current()?.id===p.t.id && !busy())
      draft.set({id:p.t.id,scope:p.scope,revision:s.revision,base:start(),text:String(start())});
  }
  function cancel() {if(!m.pending()) draft.set(null);}
  // A focused native/Web Input keeps its own hardware keys, including
  // Escape. Bind only for this input's focus lifetime, not application-wide
  // while a draft merely exists. Do not consume an IME's composition escape.
  let unbindEscape:(()=>void)|undefined, inputFocused=false, composing=false;
  function releaseEscape() {unbindEscape?.();unbindEscape=undefined;}
  function bindEscape() {
    releaseEscape();
    if(inputFocused && !composing)
      unbindEscape=keymap.bind("escape",cancel,{when:"always",forFocus:true,overFocused:true});
  }
  effect(()=>{if(!draft()) {inputFocused=false;composing=false;releaseEscape();}});
  cleanup(releaseEscape);
  async function apply() {
    const d=draft(), frame=proposed();
    if(!d || !own(d) || composing || m.locked() || stale() || frame===null) return;
    if(frame===d.base || await m.mix(d.id,{startFrame:frame})) {
      if(draft()===d) draft.set(null);
    }
  }
  function nudge(delta:-1|1) {
    if(m.current()?.id!==p.t.id || !(delta===-1?earlier():later())) return;
    return place(start()+delta);
  }
  return <View style={{gap:5}}>
    <Fader keepKeyFocus id="wav-start" scope={p.scope} revision={m.state()?.revision} title="Vào lúc" min={0} max={max()} step={stepFrames} value={start()}
      color={tint("wav")} format={startText} disabled={busy()} commit={place}/>
    <View style={{...row,justifyContent:"space-between"}}>
      <Action id="start-earlier" title="−10 ms" hint="Vào sớm hơn 10 mili giây" disabled={busy() || !start()}
        run={()=>{void place(Math.max(0,start()-stepFrames));}}/>
      <Action id="start-zero" title="0 s" hint="Về đầu bản phối" disabled={busy() || !start()} run={()=>{void place(0);}}/>
      <Action id="start-later" title="+10 ms" hint="Vào muộn hơn 10 mili giây"
        disabled={busy() || start()+stepFrames>=end() || start()+stepFrames>lastFrame}
        run={()=>{void place(start()+stepFrames);}}/>
    </View>
    <View style={{...row,justifyContent:"space-between",gap:3}}>
      <Action id="start-earlier-sample" title="−1 mẫu"
        hint={"Dịch sớm "+who()+" một mẫu trên bản phối 48 kHz"}
        disabled={!earlier()} run={()=>{void nudge(-1);}}/>
      <Button testID="start-sample" accessibilityLabel={"Mốc bắt đầu: "+start()+" mẫu trên bản phối 48 kHz"}
        accessibilityHint={"Nhập mốc mẫu chính xác của "+who()} disabled={busy()} onPress={open}
        focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#404047"}} disabledStyle={{opacity:.55}}
        style={{alignItems:"center",justifyContent:"center",flex:1,height:32,borderRadius:5,gap:1,backgroundColor:"#303038"}}>
        <View style={{...row,gap:3}}>
          <Text style={{fontSize:10,color:soft}}>48 kHz</Text>
          <Mark name="edit" size={12} color={soft}/>
        </View>
        <Text style={{...mono,fontSize:12,numberOfLines:1}}>{String(start())}</Text>
      </Button>
      <Action id="start-later-sample" title="+1 mẫu"
        hint={"Dịch muộn "+who()+" một mẫu trên bản phối 48 kHz"}
        disabled={!later()} run={()=>{void nudge(1);}}/>
    </View>
    <If when={!!draft()}>
      <View captureKeys={["escape"]} onKeyDown={e=>{
        if(e.key==="Escape" && !e.isComposing && !e.cancelled && !e.repeat) cancel();
      }} style={{gap:5,padding:6,borderRadius:6,backgroundColor:"#25262c"}}>
        <Text style={{fontSize:12,fontWeight:620,color:ink}}>Mốc vào · mẫu 48 kHz</Text>
        <Input testID="start-input" accessibilityLabel={"Mốc bắt đầu của "+who()+", số mẫu trên bản phối 48 kHz"}
          accessibilityHint="Mẫu 0 là đầu bản phối. Enter lưu, Esc hủy."
          autoFocus selectTextOnFocus autoCorrect={false} autoCapitalize="none"
          onFocus={()=>{inputFocused=true;bindEscape();}}
          onBlur={()=>{inputFocused=false;composing=false;releaseEscape();}}
          onCompositionChange={e=>{composing=e.composing;bindEscape();}}
          value={draft()?.text??""} readonly={m.locked() || stale()}
          submitBehavior="submit" onSubmit={()=>{void apply();}}
          onChange={({value})=>{const d=draft();if(d && own(d) && !m.locked() && !stale()) draft.set({...d,text:value});}}
          style={{...mono,height:28,paddingHorizontal:7,borderRadius:5,backgroundColor:"#101013",
            borderWidth:1,borderColor:edge,caretColor:accent}} focusStyle={{borderColor:accent}}/>
        <Text testID="start-hint" accessibilityLiveRegion="polite"
          style={{fontSize:11,lineHeight:14,color:valid()?soft:accent}}>
          {stale()?"Dự án đã thay đổi. Hủy rồi nhập lại.":"Số nguyên 0–"+upper()+". Mẫu 0 là đầu bản phối."}
        </Text>
        <View style={{...row,justifyContent:"flex-end",gap:6}}>
          <Action id="start-apply" title="Lưu" hint="Lưu mốc bắt đầu chính xác" primary
            disabled={m.locked() || !valid() || proposed()===start()} run={()=>{void apply();}}/>
          <Action id="start-cancel" title="Hủy" hint="Hủy nhập mốc bắt đầu" disabled={m.pending()} run={cancel}/>
        </View>
      </View>
    </If>
    <If when={outside(m,p.t)}>
      <Text testID="start-warning" accessibilityLiveRegion="polite" style={{fontSize:12,lineHeight:17,color:accent}}>
        Kênh nằm ngoài bản phối nên không phát. Đưa kênh vào sớm hơn hoặc thêm ô nhịp.
      </Text>
    </If>
  </View>;
}

// Durations are stored on the same project clock as placement. Dragging
// snaps to whole milliseconds; opening a finer agent edit never rounds it.
const msFrames=rate/1000;
const fadeText=(frames:number)=>(frames/msFrames).toFixed(frames%msFrames?3:0).replace(".",",")+" ms";

// Round once on the project's 48 kHz clock. A tiny positive end must never
// round to zero and accidentally mean "through the end of the file".
function parsePoint(raw:string):number|null {
  const s=raw.trim().replace(",",".");
  if(!s) return 0;
  if(!/^(?:\d{1,3}(?:\.\d{1,9})?|\.\d{1,9})$/.test(s)) return null;
  const [whole,decimal=""]=s.split(".");
  const nanos=Number(whole)*1e9+Number(decimal.padEnd(9,"0"));
  if(nanos>180e9) return null;
  const frames=Math.round(nanos*rate/1e9);
  return nanos>0 && !frames?null:frames;
}
const pointText=(frames:number)=>String(Number((frames/rate).toFixed(6))).replace(".",",");
// The service stores trim boundaries on the converted source's 48 kHz
// clock, independent of native WAV rate and absolute project placement.
function parseTrimSamples(raw:string):number|null {
  // Only an actually empty field means 0, not whitespace or a truncated
  // padded paste. Do not normalize malformed sample input into EOF.
  if(!raw) return 0;
  if(!/^[0-9]{1,7}$/.test(raw)) return null;
  const n=Number(raw);
  return n<=rate*180?n:null;
}

function ClipTrim(p:{m:Session;t:Track}) {
  const m=p.m;
  const from=()=>p.t.trimInFrame??0, until=()=>p.t.trimOutFrame??0;
  const draft=()=>m.trimDraft(p.t.id);
  const preferred=signal<"seconds"|"samples">("seconds");
  // The raw draft belongs to its original unit and track; a selection or
  // view change must never reinterpret a pending numeric string.
  const unit=()=>draft()?(draft()!.unit??"seconds"):preferred();
  const samples=()=>unit()==="samples";
  const own=()=>p.t.instrument==="wav" && m.current()?.id===p.t.id;
  const stale=()=>!!draft() && (draft()!.baseIn!==from() || draft()!.baseOut!==until());
  const display=(frames:number)=>samples()?String(frames):pointText(frames);
  const parse=(raw:string)=>samples()?parseTrimSamples(raw):parsePoint(raw);
  const inText=()=>draft()?.inText??display(from());
  const outText=()=>draft()?.outText??(until()?display(until()):"");
  const first=()=>draft()?.inText===undefined?from():parse(inText());
  const end=()=>draft()?.outText===undefined?until():parse(outText());
  const dirty=()=>first()!==from() || end()!==until();
  const issue=()=>{
    if(stale()) return "Mốc cắt đã đổi. Nhấn Hủy để lấy mốc mới.";
    const a=first(), b=end();
    if(a===null || b===null) return samples()?"Nhập số nguyên 0–8640000 mẫu 48 kHz.":"Nhập 0–180 giây. Mốc khác 0 phải đủ một mẫu.";
    if(b!==0 && b<=a) return "Mốc đến phải sau mốc từ.";
    return "";
  };
  function switchUnit() {
    if(own() && !m.locked() && !draft()) preferred.set(samples()?"seconds":"samples");
  }
  function type(key:"inText"|"outText",value:string) {
    if(own() && !m.locked()) m.setTrimDraft(p.t.id,{baseIn:from(),baseOut:until(),unit:unit(),...draft(),[key]:value});
  }
  function cancel() {
    if(own() && !m.locked() && draft()) {
      preferred.set(unit());m.setTrimDraft(p.t.id);
    }
  }
  async function save(reset:boolean) {
    const id=p.t.id, mode=unit();
    const trimInFrame=reset?0:first(), trimOutFrame=reset?0:end();
    if(!own() || stale() || m.locked() || trimInFrame===null || trimOutFrame===null ||
      (!reset && (issue() || !dirty()))) return;
    if(await m.mix(id,{trimInFrame,trimOutFrame})) {
      if(m.current()?.id===id) preferred.set(mode);
      m.setTrimDraft(id);
    }
  }
  const field={...mono,fontSize:12,width:115,height:28,paddingHorizontal:8,borderRadius:7,
    borderWidth:1,borderColor:edge,backgroundColor:"#101013",placeholderColor:soft,caretColor:accent};
  return <View style={{gap:4}}>
    <View style={{...row,gap:4,justifyContent:"space-between"}}>
      <Text style={{color:soft,fontSize:13,flex:1,numberOfLines:1}}>{samples()?"Từ mẫu":"Từ giây"}</Text>
      <Button testID="trim-unit" accessibilityLabel={samples()?"Đổi mốc cắt sang giây":"Đổi mốc cắt sang mẫu nguồn đã quy đổi 48 kHz"}
        disabled={m.locked() || !!draft()} onPress={switchUnit} focusVisibleStyle={focus}
        hoverStyle={{backgroundColor:"#404047"}} disabledStyle={{opacity:.44}}
        style={{...row,width:41,height:28,justifyContent:"center",borderRadius:5,backgroundColor:"#2b2b31"}}>
        <Text style={{color:ink,fontWeight:620,fontSize:12}}>{samples()?"Giây":"Mẫu"}</Text>
      </Button>
      <Input testID="trim-in" accessibilityLabel={samples()?"Từ mẫu nguồn đã quy đổi 48 kHz":"Từ giây thứ"} value={inText()} placeholder="0"
        maxLength={samples()?16:undefined} autoCapitalize="none" autoCorrect={false} readonly={m.locked()} selectTextOnFocus
        submitBehavior="submit" onSubmit={()=>{void save(false);}}
        style={field} focusStyle={{borderColor:accent}} onChange={e=>type("inText",e.value)}/>
    </View>
    <View style={{...row,justifyContent:"space-between"}}>
      <Text style={{color:soft,fontSize:13}}>{samples()?"Đến mẫu":"Đến giây"}</Text>
      <Input testID="trim-out" accessibilityLabel={samples()?"Đến trước mẫu nguồn đã quy đổi 48 kHz":"Đến trước giây thứ"} value={outText()} placeholder="Cuối tệp"
        maxLength={samples()?16:undefined} autoCapitalize="none" autoCorrect={false} readonly={m.locked()} selectTextOnFocus
        submitBehavior="submit" onSubmit={()=>{void save(false);}}
        style={field} focusStyle={{borderColor:accent}} onChange={e=>type("outText",e.value)}/>
    </View>
    <Text testID="trim-hint" accessibilityLiveRegion="polite" style={{fontSize:12,lineHeight:16,color:issue()?accent:soft}}>
      {issue()||(samples()?"Mẫu nguồn quy đổi 48 kHz, không lấy mốc đến. Đến trống/0: hết tệp. Enter lưu.":"Từ đầu WAV, không lấy mốc đến. Đến trống/0: hết tệp. Enter để lưu.")}
    </Text>
    <View style={{...row,justifyContent:"space-between"}}>
      <Action id="trim-save" title="Lưu" primary disabled={m.locked() || !!issue() || !dirty()} run={()=>{void save(false);}}/>
      <Action id="trim-cancel" title="Hủy" disabled={m.locked() || !draft()} run={cancel}/>
      <Action id="trim-reset" title="Bỏ cắt" disabled={m.locked() || stale() || (!from() && !until())}
        run={()=>{void save(true);}}/>
    </View>
  </View>;
}

// Explicit requested fade lengths use the 48 kHz project clock. The
// renderer still limits each applied ramp to the placed clip length.
function FadeControls(p:{m:Session;t:Track;scope:string}) {
  const m=p.m, incoming=()=>p.t.fadeInFrames??0, outgoing=()=>p.t.fadeOutFrames??0;
  type Draft={id:string;scope:string;revision:number;beforeIn:number;beforeOut:number;up:string;down:string};
  const draft=signal<Draft|null>(null);
  const own=(d:Draft)=>p.t.instrument==="wav" && p.t.id===d.id && p.scope===d.scope && m.current()?.id===d.id;
  const stale=()=>{const d=draft();return !!d && (!own(d) || m.state()?.revision!==d.revision ||
    incoming()!==d.beforeIn || outgoing()!==d.beforeOut);};
  const parse=(raw:string)=>{
    if(!/^[0-9]{1,5}$/.test(raw)) return null;
    const n=Number(raw);
    return n<=rate?n:null;
  };
  const up=()=>parse(draft()?.up??""), down=()=>parse(draft()?.down??"");
  const valid=()=>!stale() && up()!==null && down()!==null;
  const dirty=()=>up()!==incoming() || down()!==outgoing();
  effect(()=>{const d=draft();if(d && !own(d)) draft.set(null);});
  function open() {
    const s=m.state();
    if(s && !m.locked() && !draft() && p.t.instrument==="wav" && m.current()?.id===p.t.id)
      draft.set({id:p.t.id,scope:p.scope,revision:s.revision,beforeIn:incoming(),beforeOut:outgoing(),up:String(incoming()),down:String(outgoing())});
  }
  function type(field:"up"|"down",value:string) {
    const d=draft();
    if(d && own(d) && !stale() && !m.locked()) draft.set({...d,[field]:value});
  }
  function cancel() {if(!m.pending()) draft.set(null);}
  // Escape belongs only to the focused input, not the playback/global shell.
  let unbindEscape:(()=>void)|undefined, focused=false, composing=false;
  function releaseEscape() {unbindEscape?.();unbindEscape=undefined;}
  function bindEscape() {releaseEscape();if(focused && !composing)
    unbindEscape=keymap.bind("escape",cancel,{when:"always",forFocus:true,overFocused:true});}
  function focusInput() {focused=true;bindEscape();}
  function blurInput() {focused=false;composing=false;releaseEscape();}
  effect(()=>{if(!draft()) blurInput();});
  cleanup(releaseEscape);
  async function apply() {
    const d=draft(), a=up(), b=down();
    if(!d || !own(d) || composing || m.locked() || stale() || a===null || b===null) return;
    if((a===d.beforeIn && b===d.beforeOut) || await m.mix(d.id,{fadeInFrames:a,fadeOutFrames:b})) {
      if(draft()===d) draft.set(null);
    }
  }
  function setFade(field:"fadeInFrames"|"fadeOutFrames",frames:number) {
    if(draft() || m.locked() || m.current()?.id!==p.t.id || p.t.instrument!=="wav" ||
      !Number.isInteger(frames) || frames<0 || frames>rate) return;
    return m.mix(p.t.id,{[field]:frames});
  }
  const field={...mono,width:89,height:28,paddingHorizontal:7,borderRadius:5,borderWidth:1,borderColor:edge,
    backgroundColor:"#101013",placeholderColor:soft,caretColor:accent};
  const who=()=>channelLabel(m.tracks().findIndex(t=>t.id===p.t.id),p.t.name);
  return <View style={{gap:5}}>
    <If when={!draft()} else={
      <View captureKeys={["escape"]} onKeyDown={e=>{
        if(e.key==="Escape" && !e.cancelled && !e.repeat && !e.isComposing && !composing) cancel();
      }} style={{gap:5,padding:6,borderRadius:6,backgroundColor:"#25262c"}}>
        <Text style={{fontSize:12,fontWeight:620,color:ink}}>Fade yêu cầu · mẫu 48 kHz</Text>
        <View style={{...row,justifyContent:"space-between"}}>
          <Text style={{fontSize:12,color:soft}}>Fade vào</Text>
          <Input testID="fade-sample-in" accessibilityLabel={"Fade vào của "+who()+", số mẫu yêu cầu trên bản phối 48 kHz"}
            autoFocus selectTextOnFocus autoCorrect={false} autoCapitalize="none"
            value={draft()?.up??""} readonly={m.locked() || stale()}
            submitBehavior="submit" onSubmit={()=>{void apply();}} onChange={e=>type("up",e.value)}
            onFocus={focusInput} onBlur={blurInput} onCompositionChange={e=>{composing=e.composing;bindEscape();}}
            style={field} focusStyle={{borderColor:accent}}/>
        </View>
        <View style={{...row,justifyContent:"space-between"}}>
          <Text style={{fontSize:12,color:soft}}>Fade ra</Text>
          <Input testID="fade-sample-out" accessibilityLabel={"Fade ra của "+who()+", số mẫu yêu cầu trên bản phối 48 kHz"}
            selectTextOnFocus autoCorrect={false} autoCapitalize="none"
            value={draft()?.down??""} readonly={m.locked() || stale()}
            submitBehavior="submit" onSubmit={()=>{void apply();}} onChange={e=>type("down",e.value)}
            onFocus={focusInput} onBlur={blurInput} onCompositionChange={e=>{composing=e.composing;bindEscape();}}
            style={field} focusStyle={{borderColor:accent}}/>
        </View>
        <Text testID="fade-sample-hint" accessibilityLiveRegion="polite" style={{fontSize:11,lineHeight:14,color:valid()?soft:accent}}>
          {stale()?"Dự án đã thay đổi. Hủy rồi nhập lại.":"Số nguyên 0–48000; 0 = tắt. Khi dựng, fade không dài hơn phần clip trong bài."}
        </Text>
        <View style={{...row,gap:6,justifyContent:"flex-end"}}>
          <Action id="fade-sample-save" title="Lưu" hint="Lưu cả hai fade theo mẫu" primary
            disabled={m.locked() || !valid() || !dirty()} run={()=>{void apply();}}/>
          <Action id="fade-sample-cancel" title="Hủy" hint="Hủy nhập fade theo mẫu" disabled={m.pending()} run={cancel}/>
        </View>
      </View>}>
      <Fader keepKeyFocus id="fade-in" scope={p.scope} revision={m.state()?.revision} title="Fade vào" min={0} max={rate} step={msFrames} value={incoming()}
        color={tint("wav")} format={fadeText} disabled={m.locked()} commit={n=>setFade("fadeInFrames",n)}/>
      <Fader keepKeyFocus id="fade-out" scope={p.scope} revision={m.state()?.revision} title="Fade ra" min={0} max={rate} step={msFrames} value={outgoing()}
        color={tint("wav")} format={fadeText} disabled={m.locked()} commit={n=>setFade("fadeOutFrames",n)}/>
      <View style={{...row,gap:5,justifyContent:"space-between"}}>
        <Action id="fade-reset" title="Tắt cả hai fade" disabled={m.locked() || !(incoming() || outgoing())}
          run={()=>{if(!draft() && m.current()?.id===p.t.id) void m.mix(p.t.id,{fadeInFrames:0,fadeOutFrames:0});}}/>
        <Action id="fade-samples" title="Nhập mẫu" hint={"Nhập độ dài fade theo mẫu 48 kHz của "+who()}
          disabled={m.locked()} run={open}/>
      </View>
    </If>
  </View>;
}

function WavTools(p:{m:Session;t:Track;scope:string}) {
  const m=p.m, section=signal("position");
  const incoming=()=>p.t.fadeInFrames??0;
  const outgoing=()=>p.t.fadeOutFrames??0;
  const active=()=>incoming()>0 || outgoing()>0;
  const trimmed=()=>!!(p.t.trimInFrame || p.t.trimOutFrame);
  const sections=[{id:"position",name:"Vị trí"},{id:"fades",name:"Fade"},{id:"trim",name:"Cắt clip"}];
  return <View style={{gap:8}}>
    <View style={{...row,padding:3,borderRadius:9,backgroundColor:"#101013",gap:3}}>
      <Each of={sections}>{item=>
        <Button testID={"wav-"+item().id} accessibilityLabel={item().name} selected={section()===item().id}
          focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#3b3b43"}} onPress={()=>section.set(item().id)}
          style={{...row,flex:item().id==="trim"?1.24:1,height:26,gap:4,justifyContent:"center",borderRadius:7,
            backgroundColor:section()===item().id?"#34343b":"#101013"}}>
          <Text style={{fontSize:12,fontWeight:610,numberOfLines:1,color:section()===item().id?ink:soft}}>{item().name}</Text>
          <If when={item().id==="fades" && active()}>
            <View testID="fade-active" style={{width:6,height:6,borderRadius:3,backgroundColor:tint("wav")}}/>
          </If>
          <If when={item().id==="trim" && (trimmed() || !!m.trimDraft(p.t.id))}>
            <View testID="trim-indicator" style={{width:6,height:6,borderRadius:3,backgroundColor:m.trimDraft(p.t.id)?accent:tint("wav")}}/>
          </If>
        </Button>
      }</Each>
    </View>
    <If when={section()==="position"}><Placement m={m} t={p.t} scope={p.scope}/></If>
    <If when={section()==="trim"}><ClipTrim m={m} t={p.t}/></If>
    <If when={section()==="fades"}><FadeControls m={m} t={p.t} scope={p.scope}/></If>
  </View>;
}

function Strip(p:{index:number;reveal:ReturnType<typeof revealOnEntry>;m:Session;t:Track;choose:(id:string)=>void}) {
  const m=p.m;
  const t=()=>p.t, id=()=>t().id;
  // A pointer press must retire a previous strip's keyboard target (including M/S).
  let nameButton:ViewRef|undefined;
  const picked=()=>id()===m.current()?.id;
  const color=()=>tint(t().instrument);
  const active=()=>!t().mute && (t().solo || !m.tracks().some(x=>x.solo));
  const peak=()=>m.report()?.tracks.find(x=>x.id===id())?.peakDb;
  return <View ref={r=>p.reveal(id(),r)} testID={"row-"+id()} style={{...row,height:77,gap:10,paddingHorizontal:13,borderBottomWidth:1,
    borderColor:edge,backgroundColor:picked()?"#242429":"#17171b"}}>
    <Button ref={r=>{nameButton=r;}} testID={"select-"+id()} accessibilityLabel={channelLabel(p.index,t().name,"Chỉnh")} selected={picked()}
      onPress={()=>{p.choose(id()); nameButton?.focus();}} focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#303038"}}
      style={{...row,width:164,gap:7,paddingVertical:4,borderRadius:9}}>
      {/* Same visible order as Timeline; the button's existing label already includes the number. */}
      <Text testID={"mix-channel-number-"+id()} accessibilityElementsHidden
        style={{...mono,width:18,flexShrink:0,fontSize:11,color:soft}}>{String(p.index+1).padStart(2,"0")}</Text>
      <Capsule title={t().instrument} color={color()}/>
      <View style={{gap:3,flex:1}}>
        <Text style={{fontSize:15,fontWeight:620,color:picked()?color():ink,numberOfLines:1}}>{t().name}</Text>
        <Text style={{fontSize:11,color:outside(m,t())?accent:active()?soft:faint,numberOfLines:1}}>
          {outside(m,t())?"Ngoài bản phối":!active()?"Đang tắt":t().instrument==="wav"?
            "WAV · "+startText(t().startFrame??0):"Synth  ·  "+panText(t().pan)}
        </Text>
      </View>
    </Button>
    <TrackToggle id={"mute-"+id()} title="M" hint={channelLabel(p.index,t().name,"Tắt tiếng")} selected={t().mute}
      locked={m.locked()} scope={id()+":"+(m.current()?.id??"")} revision={m.state()?.revision}
      color="#ff947b" commit={()=>m.mix(id(),{mute:!t().mute})}/>
    <TrackToggle id={"solo-"+id()} title="S" hint={channelLabel(p.index,t().name,"Solo")} selected={t().solo}
      locked={m.locked()} scope={id()+":"+(m.current()?.id??"")} revision={m.state()?.revision}
      color="#ffcd70" commit={()=>m.mix(id(),{solo:!t().solo})}/>
    <Fader compact keepKeyFocus id={"gain-"+id()} scope={id()+":"+(m.current()?.id??"")} revision={m.state()?.revision} title={channelLabel(p.index,t().name,"Âm lượng")} min={-60} max={12} step={.5} value={t().gainDb}
      color={active()?color():faint} format={v=>db(v)+" dB"} disabled={m.locked()}
      commit={gainDb=>m.mix(id(),{gainDb})}/>
    <Text testID={"strip-peak-"+id()} accessibilityLabel={channelLabel(p.index,t().name,"Đỉnh mẫu")+" sau EQ và pan, trước hiệu ứng vang: "+db(peak())+" dBFS"}
      style={{...mono,width:51,textAlign:"right",color:soft}}>{db(peak())}</Text>
  </View>;
}

// Keep the edit target visible even when both the track list and its controls
// are scrolled. Derive the displayed number from the current ID, not a name.
export function InspectorHeading(p:{m:Session;scope:string}) {
  const m=p.m;
  type Rename={id:string;scope:string;revision:number;base:string;text:string};
  type GainDraft={id:string;scope:string;revision:number;base:number;text:string};
  const draft=signal<Rename|null>(null), gainDraft=signal<GainDraft|null>(null);
  // Gain entry is in dB, not the measured dBFS peak. Accept either common
  // decimal separator, exactly tenths in the existing service range.
  function parseGain(raw:string):number|null {
    const match=/^([+\-−]?)(\d{1,2})(?:[.,](\d))?$/.exec(raw.trim());
    if(!match) return null;
    const magnitude=Number(match[2])*10+Number(match[3]||"0");
    const tenth=match[1]==="-" || match[1]==="−"?-magnitude:magnitude;
    return tenth>=-600 && tenth<=120?(tenth===0?0:tenth/10):null;
  }
  const gainOwn=(d:GainDraft)=>m.current()?.id===d.id && p.scope===d.scope;
  const gainStale=()=>{
    const d=gainDraft();return !!d && (!gainOwn(d) || m.state()?.revision!==d.revision || m.current()?.gainDb!==d.base);
  };
  const gainValue=()=>parseGain(gainDraft()?.text??"");
  const gainValid=()=>!gainStale() && gainValue()!==null;
  const gainDirty=()=>gainValue()!==gainDraft()?.base;
  let focusedGain=false, composingGain=false, gainEscape:(()=>void)|undefined;
  function releaseGainEscape() {gainEscape?.();gainEscape=undefined;}
  function cancelGain() {if(!m.pending()) gainDraft.set(null);}
  function bindGainEscape() {
    releaseGainEscape();
    if(focusedGain && !composingGain) gainEscape=keymap.bind("escape",cancelGain,{when:"always",forFocus:true,overFocused:true});
  }
  function blurGain() {focusedGain=false;composingGain=false;releaseGainEscape();}
  effect(()=>{const d=gainDraft();if(d && !gainOwn(d)) gainDraft.set(null);if(!d) blurGain();});
  cleanup(releaseGainEscape);
  function openGain() {
    const t=m.current(), state=m.state();
    if(!t || !state || draft() || gainDraft() || m.locked()) return;
    // Preserve an off-grid value read from an agent, without rounding it
    // during the act of opening. It changes only on an explicit valid edit.
    gainDraft.set({id:t.id,scope:p.scope,revision:state.revision,base:t.gainDb,text:String(t.gainDb).replace(".",",")});
  }
  async function saveGain() {
    const d=gainDraft(), value=gainValue();
    if(!d || !gainOwn(d) || m.locked() || composingGain || gainStale() || value===null) return;
    if(value===d.base) return;
    if(await m.mix(d.id,{gainDb:value})) {
      if(gainDraft()===d) gainDraft.set(null);
    }
  }
  const title=computed(()=>{
    const t=m.current();
    if(!t) return "";
    const index=m.tracks().findIndex(row=>row.id===t.id);
    return channelLabel(index,t.name);
  });
  const instrument=()=>m.current()?.instrument??"wav";
  function own(d:Rename) {return m.current()?.id===d.id && p.scope===d.scope;}
  const stale=()=>{const d=draft();return !!d && (!own(d) || m.state()?.revision!==d.revision || m.current()?.name!==d.base);};
  const validName=(text:string)=>{
    const chars=Array.from(text);
    return chars.length>=1 && chars.length<=96 && !!text.trim() &&
      chars.every(ch=>ch===" " || !/[\p{C}\p{Z}]/u.test(ch));
  };
  const valid=()=>!stale() && validName(draft()?.text??"");
  // Compare only the display-name draft to its exact saved spelling.
  // Do not rewrite either value, fold compatibility/accents/spacing, or
  // normalize the owner/stale checks or the raw 96-code-point validator.
  const sameName=(a:string,b:string)=>a===b || a.normalize("NFC")===b.normalize("NFC");
  const dirty=()=>{const d=draft();return !!d && !sameName(d.text,d.base);};
  // A channel-name draft owns Escape only while its Input has focus.
  // Do not take the host's composition keys, or leave a binding behind
  // when selection, view or focus moves elsewhere. The shared cancel
  // guard continues to reject cancellation while a save is pending.
  let focusedRename=false, composingRename=false, renameEscape:(()=>void)|undefined;
  function releaseRenameEscape() {renameEscape?.();renameEscape=undefined;}
  function blurRename() {focusedRename=false;composingRename=false;releaseRenameEscape();}
  function cancelRename() {
    if(m.pending()) return;
    blurRename();draft.set(null);
  }
  function bindRenameEscape() {
    releaseRenameEscape();
    const d=draft();
    if(focusedRename && !composingRename && d && own(d))
      renameEscape=keymap.bind("escape",()=>{
        const current=draft();
        if(focusedRename && !composingRename && current && own(current)) cancelRename();
      },{when:"always",forFocus:true,overFocused:true,repeat:false});
  }
  effect(()=>{
    const d=draft();
    // Leaving a channel or editor view discards its local unsaved text,
    // even if the user later comes back to the same channel.
    if(d && !own(d)) draft.set(null);
    if(!draft()) blurRename();
  });
  cleanup(blurRename);
  function open() {
    const t=m.current(), s=m.state();
    if(t && s && !m.locked() && !draft() && !gainDraft())
      draft.set({id:t.id,scope:p.scope,revision:s.revision,base:t.name,text:t.name});
  }
  async function save() {
    const d=draft();
    if(!d || !own(d) || m.locked() || !valid()) return;
    if(sameName(d.text,d.base) || await m.mix(d.id,{name:d.text})) {
      if(draft()===d) draft.set(null);
    }
  }
  return <View style={{borderBottomWidth:1,borderColor:edge}}>
    <View style={{...row,height:36,gap:5,paddingHorizontal:12}}>
      <Mark name={instrument()} color={tint(instrument())} size={18}/>
      <Text testID="channel-name" role="header" accessibilityLabel={title()}
        style={{flex:1,fontWeight:650,fontSize:16,color:ink,numberOfLines:1}}>{title()}</Text>
      <Action id="gain-exact" title="dB" hint={"Nhập âm lượng chính xác của "+title()}
        disabled={m.locked() || !!draft() || !!gainDraft()} run={openGain}/>
      <Action id="rename-channel" title="Đổi tên" hint={"Đổi tên "+title()} icon="edit" hiddenLabel
        disabled={m.locked() || !!draft() || !!gainDraft()} run={open}/>
    </View>
    <If when={!!gainDraft()}>
      <View captureKeys={["escape"]} onKeyDown={e=>{
        if(e.key==="Escape" && !e.cancelled && !e.repeat && !e.isComposing && !composingGain) cancelGain();
      }} style={{paddingHorizontal:12,paddingBottom:7,gap:5}}>
        <Text style={{color:soft,fontSize:12}}>Âm lượng kênh · dB</Text>
        <Input testID="gain-entry" accessibilityLabel={"Âm lượng chính xác của "+title()+" (dB)"}
          accessibilityHint="Từ −60 đến +12 dB, bước 0,1. Enter lưu, Esc hủy."
          autoFocus selectTextOnFocus autoCorrect={false} autoCapitalize="none"
          value={gainDraft()?.text??""} readonly={m.locked() || gainStale()} submitBehavior="submit"
          onSubmit={()=>{void saveGain();}}
          onChange={e=>{const d=gainDraft();if(d && gainOwn(d) && !m.locked() && !gainStale()) gainDraft.set({...d,text:e.value});}}
          onFocus={()=>{focusedGain=true;bindGainEscape();}}
          onBlur={blurGain} onCompositionChange={e=>{composingGain=e.composing;bindGainEscape();}}
          style={{...mono,height:28,borderRadius:5,paddingHorizontal:8,backgroundColor:"#101013",
            borderWidth:1,borderColor:edge,caretColor:accent}} focusStyle={{borderColor:accent}}/>
        <Text testID="gain-exact-hint" accessibilityLiveRegion="polite"
          style={{fontSize:11,lineHeight:14,color:gainValid()?soft:accent}}>
          {gainStale()?"Dự án đã thay đổi. Hủy rồi nhập lại.":"−60 đến +12 dB, bước 0,1. Dấu phẩy hoặc chấm."}
        </Text>
        <View style={{...row,gap:6,justifyContent:"flex-end"}}>
          <Action id="gain-exact-save" title="Lưu" hint="Lưu âm lượng chính xác" primary
            disabled={m.locked() || !gainValid() || !gainDirty()} run={()=>{void saveGain();}}/>
          <Action id="gain-exact-cancel" title="Hủy" hint="Hủy nhập âm lượng chính xác" disabled={m.pending()} run={cancelGain}/>
        </View>
      </View>
    </If>
    <If when={!!draft()}>
      <View style={{paddingHorizontal:15,paddingBottom:8,gap:6}}>
        <Input testID="rename-input" accessibilityLabel="Tên hiển thị của kênh"
          accessibilityHint="Enter lưu, Esc hủy khi ô đang được chọn." autoFocus autoCorrect={false}
          onFocus={()=>{focusedRename=true;composingRename=false;bindRenameEscape();}}
          onBlur={blurRename}
          onCompositionChange={e=>{if(focusedRename) {composingRename=e.composing;bindRenameEscape();}}}
          autoCapitalize="none" submitBehavior="submit" onSubmit={()=>{void save();}}
          value={draft()?.text??""} readonly={m.locked() || stale()}
          onChange={({value})=>{const d=draft();if(d && own(d) && !m.locked() && !stale()) draft.set({...d,text:value});}}
          style={{...mono,height:32,borderRadius:7,paddingHorizontal:8,backgroundColor:"#101013",
            borderWidth:1,borderColor:edge,caretColor:accent}} focusStyle={{borderColor:accent}}/>
        <Text testID="rename-hint" accessibilityLiveRegion="polite"
          style={{fontSize:11,lineHeight:15,color:stale() || !valid()?accent:soft}}>
          {stale()?"Dự án đã thay đổi. Nhấn Hủy rồi mở lại.":!valid()?"Tên từ 1 đến 96 ký tự in được.":"Chỉ đổi tên hiển thị. Esc hủy. Dựng thử lại sau khi lưu."}
        </Text>
        <View style={{...row,gap:6,justifyContent:"flex-end"}}>
          <Action id="rename-save" title="Lưu" hint="Lưu tên kênh" primary disabled={m.locked() || !valid() || !dirty()} run={()=>{void save();}}/>
          <Action id="rename-cancel" title="Hủy" hint="Hủy đổi tên kênh" disabled={m.pending()} run={cancelRename}/>
        </View>
      </View>
    </If>
  </View>;
}

export function Inspector(p:{m:Session;t:Track;scope:string}) {
  const m=p.m;
  const t=()=>p.t, color=()=>tint(t().instrument), scope=()=>p.scope+":"+t().id;
  const edit=(key:string,v:number)=>m.mix(t().id,{[key]:v});
  // Reset only a real change to the confirmed selected channel. A
  // redundant mix request would clear recovery advice even if the Store
  // correctly acknowledged the same revision and retained the artifacts.
  function resetTarget() {
    const track=m.current();
    return !m.locked() && track && track.id===t().id &&
      (track.pan!==0 || track.lowDb!==0 || track.highDb!==0 || track.send!==0)?track:null;
  }
  function resetMix() {
    const track=resetTarget();
    if(track) void m.mix(track.id,{pan:0,lowDb:0,highDb:0,send:0});
  }
  const wav=()=>t().instrument==="wav";
  // Keep compact WAV controls within reach with the short pan/balance note.
  return <View style={{paddingHorizontal:15,paddingTop:wav()?4:8,paddingBottom:wav()?3:12,gap:wav()?3:8}}>
    <If when={wav()}><WavTools m={m} t={t()} scope={scope()}/></If>
    <Fader keepKeyFocus id="pan" scope={scope()} revision={m.state()?.revision} title="Trái / phải" min={-1} max={1} step={.01} value={t().pan}
      color={color()} format={panText} disabled={m.locked()} commit={n=>edit("pan",n)}/>
    <If when={t().instrument==="wav"}>
      <Text testID="pan-channel-note" style={{color:soft,fontSize:11,lineHeight:15}}
        accessibilityLabel="WAV mono: phân bổ một tín hiệu giữa trái và phải. WAV stereo: cân bằng trái phải bằng cách giảm kênh đối diện, không chuyển tín hiệu sang kênh kia.">
        {"WAV mono: phân bổ âm L/R.\nStereo: chỉ giảm phía đối diện."}
      </Text>
    </If>
    <Fader keepKeyFocus id="low" scope={scope()} revision={m.state()?.revision} title="Âm trầm" min={-12} max={12} step={.5} value={t().lowDb}
      color={color()} format={v=>db(v)+" dB"} disabled={m.locked()} commit={n=>edit("lowDb",n)}/>
    <Fader keepKeyFocus id="high" scope={scope()} revision={m.state()?.revision} title="Âm cao" min={-12} max={12} step={.5} value={t().highDb}
      color={color()} format={v=>db(v)+" dB"} disabled={m.locked()} commit={n=>edit("highDb",n)}/>
    <Fader keepKeyFocus id="send" scope={scope()} revision={m.state()?.revision} title="Độ vang" min={0} max={1} step={.01} value={t().send}
      color={color()} format={percent} disabled={m.locked()} commit={n=>edit("send",n)}/>
    <If when={t().send>0 && Math.abs(t().pan)===1}>
      <Text testID="send-stereo-note" accessibilityLiveRegion="polite" style={{color:soft,fontSize:12,lineHeight:16}}>
        Tín hiệu khô chỉ một bên; vang stereo có thể sang bên kia. Đặt Độ vang 0% để riêng kênh này chỉ ở một bên.
      </Text>
    </If>
    <Action id="flat" title="Đặt lại pan, EQ và vang"
      disabled={!resetTarget()} run={resetMix}/>
  </View>;
}

type MixSettings={gainDb:number;pan:number;lowDb:number;highDb:number;send:number};
const mixKeys=["gainDb","pan","lowDb","highDb","send"] as const;
function settings(t:Track|undefined):MixSettings|null {
  if(!t) return null;
  const {gainDb,pan,lowDb,highDb,send}=t;
  const valid=(n:number,min:number,max:number)=>Number.isFinite(n) && n>=min && n<=max;
  if(!valid(gainDb,-60,12) || !valid(pan,-1,1) || !valid(lowDb,-12,12) ||
     !valid(highDb,-12,12) || !valid(send,0,1)) return null;
  return {gainDb,pan,lowDb,highDb,send};
}

export function Mixer(p:{m:Session;choose:(id:string)=>void}) {
  const m=p.m;
  const reveal=revealOnEntry(m.current()?.id);
  // Session-local snapshot, never the system clipboard or a reference to
  // a live track. Discard when leaving Mixer, losing the project, or losing
  // the identity of the copied channel. Deliberate edits can follow a copy.
  type MixCopy={id:string;label:string;instrument:string;file?:string;project:string;revision:number;values:MixSettings};
  const copied=signal<MixCopy|null>(null);
  // Only while a copy exists, remember the confirmed project JSON. A
  // same-revision project replacement is not a legitimate media-only poll.
  let seen:{name:string;revision:number;project:Project;projectJSON:string}|undefined;
  // Network responses are immutable snapshots. Object key order is not
  // project content; track array order is. Reuse the stamp for the same
  // confirmed project reference, and never compute it without a copy.
  function projectStamp(project:Project) {
    return JSON.stringify(project,(_key,value:unknown)=>
      value && typeof value==="object" && !Array.isArray(value)?
        Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0)):value);
  }
  const stampFor=(project:Project)=>seen?.project===project?seen.projectJSON:projectStamp(project);
  // Effects run after rendering. Reuse this pure continuity check from
  // the action predicate too, so a new snapshot cannot authorize paste
  // before the clearing effect has run.
  function continuous(s:{project:Project;revision:number},stamp?:string) {
    const old=seen;
    if(!old || s.project.name!==old.name || s.revision<old.revision) return false;
    return s.revision!==old.revision || (stamp??stampFor(s.project))===old.projectJSON;
  }
  let disposed=false;
  cleanup(()=>{disposed=true;});
  const currentLabel=()=>{
    const t=m.current();
    return t?channelLabel(m.tracks().findIndex(x=>x.id===t.id),t.name):"kênh đã chọn";
  };
  const sourceAlive=(c:MixCopy)=>{
    const s=m.state(), matches=s?.project.tracks.filter(x=>x.id===c.id), t=matches?.[0];
    return !!s && !m.offline() && s.project.name===c.project && s.revision>=c.revision &&
      matches?.length===1 && !!t && t.instrument===c.instrument && t.file===c.file;
  };
  effect(()=>{
    const s=m.state(), c=copied(), offline=m.offline();
    if(!c) {seen=undefined;return;}
    if(!s || offline || !sourceAlive(c)) {seen=undefined;copied.set(null);return;}
    const projectJSON=stampFor(s.project);
    if(!continuous(s,projectJSON)) {
      seen=undefined;copied.set(null);return;
    }
    seen={name:s.project.name,revision:s.revision,project:s.project,projectJSON};
  });
  const copyOK=()=>{
    const s=m.state(), t=m.current();
    return !disposed && !m.locked() && !m.starting() && !!s && Number.isSafeInteger(s.revision) &&
      !!t && s.project.tracks.filter(x=>x.id===t.id).length===1 && !!settings(t);
  };
  const pasteOK=()=>{
    const c=copied(), s=m.state(), target=m.current(), v=settings(target);
    return !disposed && !m.locked() && !m.starting() && !!c && !!s && continuous(s) && sourceAlive(c) &&
      !!target && target.id!==c.id && m.tracks().filter(x=>x.id===target.id).length===1 &&
      !!v && mixKeys.some(k=>v[k]!==c.values[k]);
  };
  function copy() {
    const s=m.state(), t=m.current(), values=settings(t);
    if(disposed || !copyOK() || !s || !t || !values) return;
    seen={name:s.project.name,revision:s.revision,project:s.project,projectJSON:projectStamp(s.project)};
    copied.set({id:t.id,label:currentLabel(),instrument:t.instrument,file:t.file,project:s.project.name,revision:s.revision,values});
  }
  function paste() {
    const c=copied(), s=m.state(), target=m.current();
    if(!pasteOK() || !c || !s || !target || target.id===c.id || !Number.isSafeInteger(s.revision) ||
       m.state()?.revision!==s.revision || m.current()?.id!==target.id || s.project.name!==c.project) return;
    // Capture the explicit target and the confirmed revision at this press.
    // run("mix") owns that revision synchronously and serializes the edit.
    void m.mix(target.id,{...c.values});
  }
  const copyNote=()=>{
    const c=copied(), t=m.current(), v=settings(t);
    if(!c) return "";
    const prompt=!t || t.id===c.id?"Chọn kênh khác để dán.":v && !mixKeys.some(k=>v[k]!==c.values[k])?
      currentLabel()+" đã có cùng thiết lập.":"Dán vào "+currentLabel()+".";
    return "Đã chép "+c.label+" (r"+c.revision+"). "+prompt+" Giữ M/S và clip.";
  };
  return <Scroll testID="mix-scroll" style={{flex:1}} contentStyle={{padding:16,gap:13,paddingBottom:24}}>
    <Waveform m={m}/>
    <ClipWarning m={m}/>
    <View style={{gap:5}}>
      <View style={{...row,gap:7,height:32}}>
        <Text style={{fontSize:17,fontWeight:620,color:ink}}>{"Kênh âm thanh · "+m.tracks().length}</Text>
        <View style={{flex:1}}/>
        <Action id="copy-mix" title="Chép mix" hint={"Chép âm lượng, pan, EQ và vang của "+currentLabel()}
          disabled={!copyOK()} run={copy}/>
        <Action id="paste-mix" title="Dán mix" hint={"Dán thiết lập mix vào "+currentLabel()}
          disabled={!pasteOK()} run={paste}/>
        <Text testID="strip-sample-peak" style={{...label,letterSpacing:.2,marginRight:14}}>ĐỈNH MẪU · dBFS</Text>
      </View>
      <If when={!!copied()}>
        <Text testID="mix-copy-note" accessibilityLiveRegion="polite" accessibilityLabel={copyNote()}
          style={{fontSize:12,lineHeight:16,color:soft,numberOfLines:2}}>{copyNote()}</Text>
      </If>
    </View>
    <View style={{...card,overflow:"hidden"}}>
      <Each of={m.tracks()} key={t=>t.id}>{(t,i)=><Strip index={i()} reveal={reveal} m={m} t={t()} choose={p.choose}/>}</Each>
    </View>
    <Text style={{color:soft,fontSize:12,marginLeft:4}}>Chọn kênh để chỉnh âm sắc. Chép/Dán: gain, pan, EQ, vang.   M · Tắt tiếng   S · Solo</Text>
  </Scroll>;
}
