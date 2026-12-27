import { Canvas, Text, View, cleanup, effect, keymap, platform, signal, type KeyEvent, type ViewRef } from "nsh";
import { Button, Slider } from "nsh/base";

export const ink="#f4f4f5", soft="#a8a8b3", faint="#868692", edge="#303037";
export const accent="#ff925c", green="#6ddcaa";
export const row={flexDirection:"row",alignItems:"center"} as const;
export const card={backgroundColor:"#191a1e",borderRadius:5,borderWidth:1,borderColor:"#303136"} as const;
export const focus={outlineWidth:2,outlineOffset:2,outlineColor:accent} as const;
export const number={fontVariant:"tabular-nums",fontWeight:560} as const;
export const label={color:soft,fontSize:11,fontWeight:630,letterSpacing:1.1} as const;
export const mono={...number,color:ink,fontSize:13} as const;
export function tint(voice:string) {
  return ({guitar:"#ff9a69",piano:"#b5a0ff",drums:"#67d7bd",bass:"#78afff"} as Record<string,string>)[voice] || "#e790be";
}
export const db=(n?:number|null)=>n===undefined?"—":n===null?"−∞":(n>0?"+":"")+n.toFixed(1);
export const panText=(n:number)=>!n?"Giữa":(n<0?"L ":"R ")+Math.round(Math.abs(n)*100);
// Keep the same channel identity across Timeline, Mixer and the inspector.
export function channelLabel(index:number,name:string,action?:string) {
  return (action?action+" kênh ":"Kênh ")+(index+1)+" · "+name;
}
export const percent=(n:number)=>Math.round(n*100)+"%";
export const time=(s:number)=>String(Math.floor(s/60)).padStart(2,"0")+":"+String(Math.floor(s%60)).padStart(2,"0");

// Each workspace gets one opportunity to reveal its selected row. Native
// reveal runs after layout and does not move focus, unlike selecting again.
export function revealOnEntry(opening:string|undefined) {
  return (id:string,view:ViewRef)=>{
    if(opening!==id) return;
    opening=undefined;
    view.reveal({vertical:"nearest",animated:false});
  };
}

// Original line icons, drawn on native canvases. Coordinates share a 24 pt artboard.
export function Mark(p:{name:string; color:string; size?:number}) {
  return <Canvas style={{width:p.size||19,height:p.size||19}} draw={(c,size)=>{
    c.scale(size.width/24,size.height/24);
    c.lineJoin="round"; c.lineCap="round"; c.lineWidth=1.75;
    c.strokeStyle=p.color; c.fillStyle=p.color;
    function path(...xy:number[]) {
      c.beginPath(); c.moveTo(xy[0],xy[1]);
      for(let i=2;i<xy.length;i+=2) c.lineTo(xy[i],xy[i+1]);
      c.stroke();
    }
    function circle(x:number,y:number,r:number) { c.beginPath(); c.arc(x,y,r,0,2*Math.PI); c.stroke(); }
    switch(p.name) {
      case "arrange":
        path(3,4,3,20); c.fillRect(6,4,12,4); c.fillRect(10,10,11,4); c.fillRect(6,16,9,4); break;
      case "panel":
        c.strokeRect(3,4,18,16); path(14,4,14,20); break;
      case "undo": path(9,4,3,10,9,16); path(3,10,16,10,20,14,20,20); break;
      case "redo": path(15,4,21,10,15,16); path(21,10,8,10,4,14,4,20); break;
      case "add": path(5,12,19,12); path(12,5,12,19); break;
      case "mix":
        for(const [x,y] of [[4,8],[12,16],[20,10]]) {
          path(x,3,x,y-2); path(x,y+2,x,21); circle(x,y,2);
        } break;
      case "sources":
        path(2,6,10,6,12,8,22,8,22,20,2,20,2,6); path(7,14,9,14,11,11,13,17,15,14,17,14); break;
      case "output":
        path(12,2,12,15); path(7,10,12,15,17,10); path(3,14,3,20,21,20,21,14); break;
      case "prd":
        path(5,2,14,2,19,7,19,22,5,22,5,2); path(14,2,14,7,19,7); path(9,12,15,12); path(9,16,13,16); break;
      case "journal":
        circle(12,12,9); path(12,6,12,12,16,14); break;
      case "tasks":
        path(3,6,5,8,8,4); path(3,15,5,17,8,13); path(12,6,21,6); path(12,15,21,15); break;
      case "guitar":
        circle(8,16,5); circle(9,15,1.5); path(11,12,18,4,21,3,20,6,12,13); break;
      case "piano":
        c.strokeRect(2,4,20,16); path(9,4,9,20); path(15,4,15,20); c.fillRect(7.5,4,3,9); c.fillRect(13.5,4,3,9); break;
      case "drums":
        c.strokeRect(3,10,18,10); path(3,10,8,20,12,10,16,20,21,10); path(5,3,11,7); path(18,2,14,7); break;
      case "bass":
        path(8,17,8,5,20,2,20,15); path(8,9,20,6); circle(5,18,3); circle(17,16,3); break;
      case "play":
        c.beginPath(); c.moveTo(6,3); c.lineTo(21,12); c.lineTo(6,21); c.closePath(); c.fill(); break;
      case "pause": c.fillRect(5,4,5,16); c.fillRect(14,4,5,16); break;
      case "stop": c.fillRect(5,5,14,14); break;
      case "edit":
        path(4,16,15,5,19,9,8,20,3,21,4,16);
        path(13,7,17,11); break;
      case "refresh":
        c.beginPath(); c.arc(12,12,8,0,1.76*Math.PI); c.stroke(); path(14,7,19,7,19,2); break;
      case "loop":
        path(3,11,3,6,20,6,17,3); path(21,13,21,18,4,18,7,21); break;
      case "back": path(15,6,9,12,15,18); break;
      case "next": path(9,6,15,12,9,18); break;
      default:
        c.lineWidth=2.7;
        for(const [x,h] of [[3,5],[7.5,13],[12,20],[16.5,11],[21,6]]) path(x,12-h/2,x,12+h/2);
    }
  }}/>;
}

export function Action(p:{id:string; title:string; run:()=>void; icon?:string; primary?:boolean;
  selected?:boolean; color?:string; hiddenLabel?:boolean; disabled?:boolean; hint?:string; shortcut?:string; webToggle?:boolean; compact?:boolean}) {
  // An opted-in Web toggle is a button with pressed state, not a selected item.
  const webToggle=platform.name==="web" && p.webToggle===true;
  const color=()=>p.primary?"#21140e":p.selected?(p.color||accent):ink;
  const name=()=>p.hint||p.title;
  return <Button testID={p.id} accessibilityLabel={p.shortcut?name()+" · "+p.shortcut:name()}
    tooltip={p.shortcut?<View style={{padding:6,borderRadius:5,backgroundColor:"#303138"}}>
      <Text style={{color:ink,fontSize:12}}>{name()+" · "+p.shortcut}</Text>
    </View>:undefined} onPress={()=>p.run()}
    disabled={!!p.disabled} selected={!webToggle && !!p.selected}
    accessibilityState={webToggle?{pressed:!!p.selected}:undefined} focusVisibleStyle={focus}
    hoverStyle={{backgroundColor:p.primary?"#ffab82":"#404047"}} activeStyle={{opacity:.74}} disabledStyle={{opacity:.44}}
    style={{...row,gap:7,justifyContent:"center",height:32,borderRadius:5,
      paddingHorizontal:p.hiddenLabel?8:p.compact?6:10,backgroundColor:p.primary?accent:p.selected?"#40362f":"#2b2b31"}}>
    <If when={!!p.icon}><Mark name={p.icon!} color={color()} size={16}/></If>
    <If when={!p.hiddenLabel}><Text style={{fontSize:13,fontWeight:620,color:color(),numberOfLines:1}}>{p.title}</Text></If>
  </Button>;
}

// Mix switches retain their own Web keyboard stop without requesting focus.
export function TrackToggle(p:{id:string; title:string; hint:string; selected:boolean; color:string;
  locked:boolean; scope:string; revision:number|undefined; commit:()=>Promise<boolean>}) {
  if(platform.name!=="web") return <Action id={p.id} title={p.title} hint={p.hint} selected={p.selected}
    color={p.color} disabled={p.locked} run={()=>{void p.commit();}}/>;
  type Epoch={scope:string;revision:number|undefined};
  const saving=signal<Epoch|null>(null);
  // NSH removes disabled views from Web focus. Keep just the current keyboard
  // writer busy (not disabled); the handlers still respect the same write lock.
  const retain=()=>p.locked && saving()?.scope===p.scope;
  let space:Epoch|undefined, disposed=false;
  const epoch=()=>({scope:p.scope,revision:p.revision});
  const keyOK=(e:KeyEvent)=>e.defaultPrevented && !e.cancelled && !e.repeat &&
    !e.modifiers.alt && !e.modifiers.control && !e.modifiers.platform && !e.modifiers.altGraph;
  function commit(keyboard:boolean) {
    if(disposed || p.locked || saving() || p.revision===undefined) return;
    const own=epoch();
    if(keyboard) saving.set(own);
    const finish=()=>{if(!disposed && saving()===own) saving.set(null);};
    void p.commit().then(finish,finish);
  }
  function leave() {
    space=undefined;
    saving.set(null);
  }
  effect(()=>{
    const scope=p.scope, rev=p.revision, locked=p.locked;
    if(space && (locked || scope!==space.scope || rev!==space.revision)) space=undefined;
    if(saving() && saving()?.scope!==scope) saving.set(null);
  });
  cleanup(()=>{disposed=true;space=undefined;});
  return <View testID={p.id} role="button" accessibilityLabel={p.hint}
    accessibilityState={{pressed:p.selected,busy:retain()}}
    disabled={p.locked && !retain()} focusable={!p.locked || retain()}
    captureKeys={["enter","space","shift+enter","shift+space"]}
    onKeyDown={e=>{
      if(e.key==="Tab") {space=undefined;return;}
      if(!keyOK(e) || p.locked || saving()) return;
      if(e.key==="Enter") {space=undefined;commit(true);}
      else if(e.key===" ") space=epoch();
    }}
    onKeyUp={e=>{
      if(e.key!==" ") return;
      const held=space;
      space=undefined;
      if(held && keyOK(e) && held.scope===p.scope && held.revision===p.revision) commit(true);
    }}
    onBlur={leave}
    onPress={()=>{space=undefined;commit(false);}}
    focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#404047"}} activeStyle={{opacity:.74}}
    disabledStyle={{opacity:.44}} style={{...row,justifyContent:"center",height:32,borderRadius:5,paddingHorizontal:10,
      backgroundColor:p.selected?"#40362f":"#2b2b31",...(retain()?{opacity:.55}:{})}}>
    <Text style={{fontSize:13,fontWeight:620,color:p.selected?p.color:ink}}>{p.title}</Text>
  </View>;
}

const faderKeys={ArrowLeft:"left",ArrowRight:"right",ArrowUp:"up",ArrowDown:"down",Home:"home",End:"end",PageUp:"pageup",PageDown:"pagedown"} as const;
const captureFaderKeys=Object.values(faderKeys);
const passFaderKeys=Object.fromEntries(captureFaderKeys.map(k=>[k,()=>{}]));

// Linear NSH Slider key steps: the first step from an off-grid value
// lands on the grid in its direction; Page moves one tenth of the range.
export function faderKeyValue(key:string,v:number,min:number,max:number,step:number) {
  if(key==="Home") return min;
  if(key==="End") return max;
  const clamp=(n:number)=>Math.max(min,Math.min(max,n));
  const snap=(n:number)=>n>=max?max:clamp(Number((min+Math.round((n-min)/step)*step).toFixed(6)));
  const from=clamp(v), grid=snap(from), up=key==="ArrowRight" || key==="ArrowUp" || key==="PageUp";
  const one=()=>{
    const at=(from-min)/step, whole=Math.abs(at-Math.round(at))<1e-9;
    const next=whole?Math.round(at)+(up?1:-1):up?Math.ceil(at):Math.floor(at);
    return clamp(Number((min+next*step).toFixed(6)));
  };
  if(key==="PageUp" || key==="PageDown") {
    const next=snap(from+(up?1:-1)*(max-min)/10);
    if(next!==grid) return next;
  }
  return one();
}

export function Fader(p:{id:string; title:string; value:number; min:number; max:number; step:number;
  color:string; format:(n:number)=>string; commit:(n:number)=>void|Promise<boolean>; disabled:boolean; compact?:boolean; keepKeyFocus?:boolean;
  revision:number|undefined; scope:string}) {
  type Gesture={scope:string;revision:number|undefined;cancelled:boolean;pointer:boolean};
  const drag=signal<number|null>(null);
  const live=()=>drag() ?? p.value;
  let gesture:Gesture|undefined, pointer:number|undefined, disposed=false;
  const begin=(pointer=false)=>({scope:p.scope,revision:p.revision,cancelled:p.disabled,pointer});
  const keySave=signal<Gesture|null>(null);
  const busy=()=>p.disabled && keySave()?.scope===p.scope;
  function commit(n:number,g:Gesture) {
    if(platform.name!=="web" || !p.keepKeyFocus || g.pointer) {void p.commit(n); return;}
    // Keep only this thumb focusable while its own non-pointer edit is
    // saving. We never request focus, and the revision and write locks
    // still reject every pointer, key or accessibility step while pending.
    keySave.set(g);
    const finish=()=>{if(!disposed && keySave()===g) keySave.set(null);};
    void Promise.resolve(p.commit(n)).then(finish,finish);
  }
  const fresh=(g:Gesture)=>!disposed && !p.disabled && g.revision!==undefined &&
    g.revision===p.revision && g.scope===p.scope;
  function cancel() {
    if(gesture) gesture.cancelled=true;
    drag.set(null);
  }
  effect(()=>{
    // Subscribe while idle too. A trip away and back is still a cancellation.
    const scope=p.scope, revision=p.revision, locked=p.disabled;
    if(gesture && (locked || gesture.scope!==scope || gesture.revision!==revision)) cancel();
    const saving=keySave();
    if(saving && saving.scope!==scope) keySave.set(null);
  });
  const webKeys=platform.name==="web" && p.keepKeyFocus===true;
  let key:string|undefined, unbind:(()=>void)|undefined;
  function dropKey() {
    if(key!==undefined) {key=undefined;gesture=undefined;drag.set(null);}
  }
  function blurKey() {dropKey();unbind?.();unbind=undefined;}
  function focusKey() {
    if(!webKeys || unbind) return;
    // The v0.10 Slider's own arrow binding can yield ChangeEnd without
    // Change. Pass through a higher-priority scoped binding to the raw
    // events on this wrapper and own one controlled keyboard gesture.
    unbind=keymap.bind(passFaderKeys,
      {forFocus:true,overFocused:true,passThrough:true,repeat:true,when:"notEditing"});
  }
  function keyDown(e:KeyEvent) {
    const adjustment=Object.hasOwn(faderKeys,e.key);
    if(!webKeys) {
      if(adjustment && pointer===undefined && gesture?.cancelled) gesture=undefined;
      return;
    }
    if(e.key==="Tab") {dropKey();return;}
    if(!adjustment || !e.defaultPrevented || e.cancelled || e.isComposing || e.modifiers.alt ||
       e.modifiers.control || e.modifiers.platform || e.modifiers.altGraph || e.modifiers.shift ||
       pointer!==undefined) return;
    if(!e.repeat) {
      dropKey();
      key=e.key;
      gesture=begin();
      if(p.disabled || keySave()) cancel();
    }
    const g=gesture;
    if(key!==e.key || !g || g.cancelled || !fresh(g)) return;
    drag.set(faderKeyValue(e.key,live(),p.min,p.max,p.step));
  }
  function finish(value:unknown) {
    if(pointer!==undefined) return;
    const g=gesture;
    gesture=undefined;
    drag.set(null);
    if(g && !g.cancelled && fresh(g) && typeof value==="number" && value!==p.value)
      commit(Number(value.toFixed(3)),g);
  }
  cleanup(()=>{disposed=true;blurKey();});
  return <View style={p.compact?{...row,flex:1,gap:12}:{gap:5}}
    onFocusIn={webKeys?focusKey:undefined} onFocusOut={webKeys?blurKey:undefined}
    captureKeys={webKeys?captureFaderKeys:undefined}
    onTouchStartCapture={e=>{
      dropKey();
      if(e.touches.length>1) {cancel(); return;}
      // Capture before the first movement, including a press on an unchanged thumb.
      pointer=e.identifier;
      gesture=begin(true);
    }}
    onTouchEndCapture={e=>{if(pointer===e.identifier) pointer=undefined;}}
    onTouchCancelCapture={e=>{if(pointer===e.identifier) {pointer=undefined; cancel();}}}
    onKeyDown={keyDown}
    onKeyUp={e=>{
      if(!webKeys || key!==e.key) return;
      if(e.cancelled || e.isComposing) {dropKey();return;}
      key=undefined;
      finish(drag());
    }}>
    <If when={!p.compact}>
      <View style={{...row,justifyContent:"space-between"}}>
        <Text style={{fontSize:13,color:soft}}>{p.title}</Text>
        <Text testID={p.id+"-value"} style={mono}>{p.format(live())}</Text>
      </View>
    </If>
    <Slider testID={p.id} accessibilityLabel={p.title+(busy()?" · Đang lưu":"")} value={live()} min={p.min} max={p.max}
      step={p.step} disabled={p.disabled && !busy()} accessibilityState={busy()?{busy:true}:undefined}
      style={{...(p.compact?{flex:1}:{width:"100%"}),...(busy()?{pointerEvents:"none" as const,opacity:.55}:{})}}
      trackStyle={{height:24,justifyContent:"center",paddingHorizontal:5}}
      indicatorStyle={{height:5,borderRadius:3,backgroundColor:"#35353e"}}
      rangeStyle={{borderRadius:3,backgroundColor:p.color}}
      thumbStyle={{height:13,width:13,borderRadius:7,backgroundColor:ink}}
      onChange={e=>{
        if(disposed || key!==undefined || p.disabled || typeof e.value!=="number") return;
        const g=gesture??=begin(); // Keyboard and assistive steps have no pointer.
        if(!g.cancelled && fresh(g)) drag.set(e.value);
      }}
      onChangeEnd={e=>{if(key===undefined) finish(e.value);}}/>
    <If when={!!p.compact}>
      <Text testID={p.id+"-value"} style={{...mono,width:70,textAlign:"right"}}>{p.format(live())}</Text>
    </If>
  </View>;
}

export function Capsule(p:{title:string;color:string}) {
  return <View style={{padding:7,borderRadius:5,backgroundColor:p.color+"1a"}}>
    <Mark name={p.title} color={p.color} size={20}/>
  </View>;
}
