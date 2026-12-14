import { Canvas, Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, Capsule, Fader, Mark, accent, card, db, edge, faint, focus, green,
  ink, label, mono, number, panText, percent, row, soft, time, tint } from "./controls";
import type { Session, Track } from "./session";

function Waveform(p:{m:Session}) {
  const m=p.m;
  let width=0;
  const loaded=()=>!!m.report()?.peaks?.length;
  return <View style={{height:88,borderRadius:10,overflow:"hidden",justifyContent:"center",backgroundColor:"#101013"}}>
    <Canvas testID="wave" accessibilityLabel="Đỉnh tín hiệu theo thời gian"
      style={{position:"absolute",left:0,top:0,right:0,bottom:0}}
      onLayout={e=>{width=e.bounds.size.width;}}
      onPress={e=>{ if(m.preview() && width>0) m.seek(e.position.x/width*m.duration()); }}
      draw={(c,s)=>{
        const w=s.width, h=s.height, bars=m.project()?.bars||4;
        const elapsed=m.duration()?m.position()/m.duration():0;
        // The beat grid is derived from the score. Only measured sample peaks
        // from the last render can fill its cells; no synthesized placeholders.
        for(let i=1;i<bars*4;i++) {
          c.fillStyle=i%4?"#1b1b21":"#2b2b35";
          c.fillRect(Math.floor(i*w/(bars*4)),0,1,h);
        }
        const peaks=m.report()?.peaks || [], stride=w/peaks.length;
        for(let i=0;i<peaks.length;i++) {
          const x=i*stride+1;
          const amplitude=Math.max(0,Math.min(1,peaks[i]));
          const blocks=Math.round(Math.sqrt(amplitude)*9);
          c.fillStyle=i/peaks.length<elapsed?accent:"#ac9ce7";
          for(let k=0;k<blocks;k++) {
            c.fillRect(x,h/2-4*(k+1),Math.max(1,stride-2),3);
            c.fillRect(x,h/2+1+4*k,Math.max(1,stride-2),3);
          }
        }
        if(loaded()) {
          c.fillStyle="#43434c"; c.fillRect(0,h/2-.5,w,1);
          if(m.preview()) {
            c.fillStyle=ink; c.fillRect(Math.floor(elapsed*(w-2)),0,2,h);
          }
        }
      }}/>
    <If when={!loaded()}>
      <Text style={{textAlign:"center",color:soft,fontSize:13,fontWeight:520}}>
        {m.running()?"Đang dựng âm thanh…":"Dựng thử để xem dạng sóng và nghe bản phối."}
      </Text>
    </If>
  </View>;
}

function Stepper(p:{title:string;id:string;value:number;low:number;high:number;disabled:boolean;apply:(n:number)=>void}) {
  return <View style={{...row,gap:5}}>
    <Action id={p.id+"-down"} icon="back" title={"Giảm "+p.title} hiddenLabel
      run={()=>p.apply(p.value-1)} disabled={p.disabled||p.value<=p.low}/>
    <Text testID={p.id+"-value"} style={{...mono,minWidth:58,textAlign:"center"}}>{p.value+" "+p.title}</Text>
    <Action id={p.id+"-up"} icon="next" title={"Tăng "+p.title} hiddenLabel
      run={()=>p.apply(p.value+1)} disabled={p.disabled||p.value>=p.high}/>
  </View>;
}

function Transport(p:{m:Session}) {
  const m=p.m;
  return <View style={{...card,padding:15,gap:12}}>
    <View style={{...row,gap:8}}>
      <Action id="play" title={m.playing()?"Tạm dừng":"Phát"} icon={m.playing()?"pause":"play"} primary
        disabled={!m.preview() || m.starting() || (m.locked()&&!m.playing())} run={()=>{void m.toggle();}}/>
      <Action id="stop" title="Dừng" icon="stop" hiddenLabel run={m.stop} disabled={!m.preview()}/>
      <Action id="loop" title="Lặp lại" icon="loop" hiddenLabel selected={m.loop()} run={m.repeat}/>
      <Text testID="clock" style={{...number,fontSize:18,letterSpacing:-.4,color:ink,marginLeft:7}}>
        {time(m.position())+" / "+time(m.duration())}
      </Text>
      <View style={{flex:1}}/>
      <Stepper id="bpm" title="BPM" value={m.project()?.bpm||96} low={60} high={200} disabled={m.locked()}
        apply={bpm=>{void m.mix("master",{bpm});}}/>
      <Stepper id="bars" title="ô nhịp" value={m.project()?.bars||4} low={1} high={16} disabled={m.locked()}
        apply={bars=>{void m.mix("master",{bars});}}/>
    </View>
    <Waveform m={m}/>
    <View style={{...row,gap:12}}>
      <Text style={{...mono,color:soft,flex:1}}>
        {m.preview()?"Nghe thử · r"+m.state()!.revision+"   /   Nhấn dạng sóng để tua":
          m.running()?"Đang xử lý…":"Chưa có bản nghe thử cho r"+(m.state()?.revision??0)}
      </Text>
      <Text style={{...mono,color:soft}}>{"Đỉnh  "+db(m.report()?.peakDb)+" dBFS"}</Text>
      <Text style={{...mono,color:soft}}>{"Giảm  "+db(m.report()?.reductionDb)+" dB"}</Text>
    </View>
  </View>;
}

function Strip(p:{m:Session;t:Track}) {
  const m=p.m;
  const t=()=>p.t, id=()=>t().id;
  const picked=()=>id()===m.current()?.id;
  const color=()=>tint(t().instrument);
  const active=()=>!t().mute && (t().solo || !m.tracks().some(x=>x.solo));
  const peak=()=>m.report()?.tracks.find(x=>x.id===id())?.peakDb;
  return <View testID={"row-"+id()} style={{...row,height:77,gap:10,paddingHorizontal:13,borderBottomWidth:1,
    borderColor:edge,backgroundColor:picked()?"#242429":"#17171b"}}>
    <Button testID={"select-"+id()} accessibilityLabel={"Chỉnh "+t().name} selected={picked()}
      onPress={()=>m.selected.set(id())} focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#303038"}}
      style={{...row,width:143,gap:10,paddingVertical:4,borderRadius:9}}>
      <Capsule title={t().instrument} color={color()}/>
      <View style={{gap:3,flex:1}}>
        <Text style={{fontSize:15,fontWeight:620,color:picked()?color():ink,numberOfLines:1}}>{t().name}</Text>
        <Text style={{fontSize:11,color:active()?soft:faint,numberOfLines:1}}>
          {!active()?"Đang tắt":(t().instrument==="wav"?"WAV":"Synth")+"  ·  "+panText(t().pan)}
        </Text>
      </View>
    </Button>
    <Action id={"mute-"+id()} title="M" hint={"Tắt tiếng "+t().name} selected={t().mute} disabled={m.locked()}
      color="#ff947b" run={()=>{void m.mix(id(),{mute:!t().mute});}}/>
    <Action id={"solo-"+id()} title="S" hint={"Solo "+t().name} selected={t().solo} disabled={m.locked()}
      color="#ffcd70" run={()=>{void m.mix(id(),{solo:!t().solo});}}/>
    <Fader compact id={"gain-"+id()} title={"Âm lượng "+t().name} min={-60} max={12} step={.5} value={t().gainDb}
      color={active()?color():faint} format={v=>db(v)+" dB"} disabled={m.locked()}
      commit={gainDb=>{void m.mix(id(),{gainDb});}}/>
    <Text style={{...mono,width:51,textAlign:"right",color:soft}}>{db(peak())}</Text>
  </View>;
}

function Inspector(p:{m:Session;t:Track}) {
  const m=p.m;
  const t=()=>p.t, color=()=>tint(t().instrument);
  const edit=(key:string,v:number)=>{ void m.mix(t().id,{[key]:v}); };
  return <View style={{...card,padding:15,gap:13}}>
    <View style={{...row,gap:10}}>
      <Capsule title={t().instrument} color={color()}/>
      <Text testID="channel-name" style={{flex:1,fontWeight:650,fontSize:17,color:ink,numberOfLines:1}}>{t().name}</Text>
    </View>
    <View style={{height:1,backgroundColor:edge}}/>
    <Fader id="pan" title="Trái / phải" min={-1} max={1} step={.01} value={t().pan}
      color={color()} format={panText} disabled={m.locked()} commit={n=>edit("pan",n)}/>
    <Fader id="low" title="Âm trầm" min={-12} max={12} step={.5} value={t().lowDb}
      color={color()} format={v=>db(v)+" dB"} disabled={m.locked()} commit={n=>edit("lowDb",n)}/>
    <Fader id="high" title="Âm cao" min={-12} max={12} step={.5} value={t().highDb}
      color={color()} format={v=>db(v)+" dB"} disabled={m.locked()} commit={n=>edit("highDb",n)}/>
    <Fader id="send" title="Độ vang" min={0} max={1} step={.01} value={t().send}
      color={color()} format={percent} disabled={m.locked()} commit={n=>edit("send",n)}/>
    <Action id="flat" title="Đặt lại pan, EQ và vang" disabled={m.locked()}
      run={()=>{void m.mix(t().id,{pan:0,lowDb:0,highDb:0,send:0});}}/>
  </View>;
}

export function Mixer(p:{m:Session}) {
  const m=p.m;
  return <Scroll testID="mix-scroll" style={{flex:1}} contentStyle={{gap:19,paddingBottom:24}}>
    <Transport m={m}/>
    <View style={{flexDirection:"row",gap:15}}>
      <View style={{flex:1,gap:11}}>
        <View style={{...row,gap:8,height:24}}>
          <Text style={{fontSize:17,fontWeight:620,color:ink}}>{"Kênh âm thanh · "+m.tracks().length}</Text>
          <View style={{flex:1}}/>
          <Text style={{...label,letterSpacing:.2,marginRight:14}}>ĐỈNH · dBFS</Text>
        </View>
        <View style={{...card,overflow:"hidden"}}>
          <Each of={m.tracks()} key={t=>t.id}>{t=><Strip m={m} t={t()}/>}</Each>
        </View>
        <Text style={{color:soft,fontSize:12,marginLeft:4}}>Chọn tên kênh để chỉnh âm sắc.   M · Tắt tiếng     S · Solo</Text>
      </View>
      <View style={{width:229,gap:11}}>
        <View style={{...row,height:24,gap:7}}>
          <Mark name="mix" color={green} size={17}/>
          <Text style={{fontSize:17,fontWeight:620,color:ink}}>Chỉnh kênh</Text>
        </View>
        <If when={!!m.current()}><Inspector m={m} t={m.current()!}/></If>
      </View>
    </View>
  </Scroll>;
}
