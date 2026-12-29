import { Canvas, Scroll, Text, View, cleanup, computed, effect, keymap, mount, signal } from "nsh";
import { Button, Dialog, Input } from "nsh/base";
import { Window } from "nsh/desktop";
import { Action, Capsule, Fader, Mark, TrackToggle, accent, card, db, edge, focus, green, ink,
  label, mono, number, row, soft } from "./controls";
import { session, type BarSpan, type SampleSpan, type Session, type Project } from "./session";
import { Mixer, Inspector, InspectorHeading, Transport } from "./mixer";
import { Arrangement, SelectionInfo } from "./arrangement";
import { ClipWarning } from "./clip-warning";
import { rangeFrames, rangeText } from "./arrangement-navigation";
import { projectDocuments } from "./project-docs";

const pages=[
  {id:"arrange",title:"Dòng thời gian"},{id:"mix",title:"Bàn mix"},
  {id:"sources",title:"Nguồn WAV"},{id:"output",title:"Bản xuất"}
];
function Nav(p:{id:string;title:string;active:boolean;open:()=>void;minor?:boolean}) {
  return <Button testID={"nav-"+p.id} selected={p.active} accessibilityLabel={p.title}
    onPress={()=>p.open()} focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#313238"}}
    style={{...row,gap:6,height:p.minor?26:33,paddingHorizontal:p.minor?6:7,borderRadius:5,
      backgroundColor:p.active?"#38393f":"transparent"}}>
    <Mark name={p.id} color={p.active?accent:soft} size={p.minor?14:17}/>
    <Text style={{fontSize:p.minor?12:13,color:p.active?ink:"#bcbdc7",fontWeight:p.active?620:520}}>{p.title}</Text>
  </Button>;
}

// This is peak dynamic attenuation measured on the last bounce, not the
// uniform sample-peak protection gain. Silence can legitimately report 0 dB.
function compReduction(m:Session) {
  const value=m.report()?.masterCompReductionDb;
  return m.project()?.masterComp===true && typeof value==="number" && Number.isFinite(value) && value>=0?
    value.toFixed(1)+" dB":null;
}

function Master(p:{m:Session;scope:string}) {
  const m=p.m;
  const enabled=()=>m.project()?.masterComp===true;
  const peak=()=>m.currentBounce()?m.report()?.peakDb:undefined;
  // Master is the output gain, not the measured sample peak or a selected
  // channel. Retain the exact acknowledged value when opening, even if the
  // fader's display/grid is coarser. No write or rounding on open/cancel.
  type Draft={scope:string;project:string;revision:number;base:number;text:string};
  const draft=signal<Draft|null>(null);
  const own=(d:Draft)=>p.scope===d.scope && m.project()?.name===d.project;
  const stale=()=>{
    const d=draft();return !!d && (!own(d) || m.state()?.revision!==d.revision || m.project()?.masterDb!==d.base);
  };
  function parseMasterDb(text:string):number|null {
    const raw=text.trim();
    // Accept a finite decimal on the same range as the existing service.
    // Don't quantize to the slider grid, or turn an empty/nonzero-underflow
    // string into a new zero setting.
    const match=/^([+\-−]?)([0-9]+)(?:[.,]([0-9]+))?$/.exec(raw);
    if(!match) return null;
    const negative=match[1]==="-" || match[1]==="−";
    const whole=Number(match[2]), limit=negative?60:12;
    // Check the written limit before binary64 conversion: a fraction
    // just past +12/−60 must not round inward and be accepted.
    if(whole>limit || (whole===limit && /[1-9]/.test(match[3]??""))) return null;
    const v=Number(raw.replace("−","-").replace(",","."));
    if(!Number.isFinite(v) || v< -60 || v>12 || (v===0 && /[1-9]/.test(raw))) return null;
    return v===0?0:v;
  }
  const proposed=()=>parseMasterDb(draft()?.text??"");
  const valid=()=>!stale() && proposed()!==null;
  const busy=()=>m.locked() || m.starting();
  let focused=false, composing=false, escape:(()=>void)|undefined;
  function releaseEscape() {escape?.();escape=undefined;}
  function cancel() {if(!m.pending()) draft.set(null);}
  function bindEscape() {
    releaseEscape();
    if(focused && !composing) escape=keymap.bind("escape",cancel,{when:"always",forFocus:true,overFocused:true});
  }
  function blur() {focused=false;composing=false;releaseEscape();}
  effect(()=>{
    const d=draft();
    if(d && !own(d)) draft.set(null);
    if(!d) blur();
  });
  cleanup(releaseEscape);
  function open() {
    const s=m.state();
    if(!s || busy() || draft()) return;
    const base=s.project.masterDb;
    draft.set({scope:p.scope,project:s.project.name,revision:s.revision,base,text:String(base).replace(".",",")});
  }
  async function save() {
    const d=draft(), v=proposed();
    if(!d || !own(d) || composing || busy() || stale()) return;
    if(d.text===String(d.base).replace(".",",") || v===d.base) {draft.set(null);return;}
    if(v!==null && await m.mix("master",{masterDb:v}) && draft()===d) draft.set(null);
  }
  return <View style={{paddingHorizontal:15,paddingVertical:12,gap:6,backgroundColor:"#18191e",borderTopWidth:1,borderColor:edge}}>
    <View style={{...row,justifyContent:"space-between"}}>
      <Text style={{fontSize:15,color:ink,fontWeight:660}}>Master</Text>
      <Text style={{...number,color:soft,fontSize:11}}>Stereo</Text>
    </View>
    <If when={!m.empty()}>
    <Canvas testID="peak" role="image" accessibilityLabel="Đỉnh mẫu PCM của toàn bản dựng hiện hành, cao nhất giữa hai kênh. Đơn vị dBFS. Không đo trực tiếp và không phải true peak." style={{height:11}}
      draw={(c,s)=>{
        const n=28, stride=s.width/n, value=peak();
        const count=value==null?0:Math.max(0,Math.round(n*(value+60)/60));
        for(let i=0;i<n;i++) {
          c.fillStyle=i>=count?"#303038":i>25?"#f98265":i>21?"#f1c574":green;
          c.fillRect(i*stride,3,stride-1.5,5);
        }
      }}/>
    <View style={{...row,justifyContent:"space-between",gap:5}}>
      <Text testID="master-sample-peak" style={{fontSize:12,color:soft}}>{"Đỉnh mẫu "+db(peak())+" dBFS"}</Text>
      <Text testID="master-peak-mode" style={{fontSize:11,color:soft}}>Cả bản dựng · L/R</Text>
    </View>
    </If>
    <Fader keepKeyFocus title="Âm lượng" id="master" scope={p.scope} revision={m.state()?.revision} min={-60} max={12} step={.5} value={m.project()?.masterDb||0}
      color={accent} format={n=>db(n)+" dB"} disabled={m.locked() || !!draft()} commit={masterDb=>!draft()?m.mix("master",{masterDb}):Promise.resolve(false)}/>
    <View style={{...row,gap:6}}>
      <View style={{flex:1}}>
        <TrackToggle id="master-comp" title={enabled()?"Nén nhẹ · Bật":"Nén nhẹ · Tắt"}
          hint={enabled()?"Tắt nén nhẹ khi dựng bản phối":"Bật nén nhẹ khi dựng bản phối"}
          selected={enabled()} color={accent} locked={m.locked() || !!draft()} scope={p.scope} revision={m.state()?.revision}
          commit={()=>!draft()?m.mix("master",{masterComp:!enabled()}):Promise.resolve(false)}/>
      </View>
      <Action id="master-db-exact" title="dB" icon="edit" hint="Nhập âm lượng chính xác của Master"
        disabled={busy() || !!draft()} run={open}/>
    </View>
    <If when={!!draft()}>
      <View captureKeys={["escape"]} onKeyDown={e=>{
        if(e.key==="Escape" && !e.cancelled && !e.repeat && !e.isComposing && !composing) cancel();
      }} style={{gap:5,paddingTop:2}}>
        <Text style={{color:soft,fontSize:12}}>Âm lượng Master · dB</Text>
        <Input testID="master-db-entry" accessibilityLabel="Âm lượng chính xác của Master (dB)"
          accessibilityHint="Từ −60 đến +12 dB. Dấu phẩy hoặc chấm. Enter lưu, Esc hủy."
          autoFocus selectTextOnFocus autoCorrect={false} autoCapitalize="none"
          value={draft()?.text??""} readonly={busy() || stale()} submitBehavior="submit"
          onSubmit={()=>{void save();}} onChange={e=>{
            const d=draft();if(d && own(d) && !busy() && !stale()) draft.set({...d,text:e.value});
          }}
          onFocus={()=>{focused=true;bindEscape();}} onBlur={blur}
          onCompositionChange={e=>{composing=e.composing;bindEscape();}}
          style={{...mono,height:28,borderRadius:5,paddingHorizontal:8,backgroundColor:"#101013",
            borderWidth:1,borderColor:edge,caretColor:accent}} focusStyle={{borderColor:accent}}/>
        <Text testID="master-db-hint" accessibilityLiveRegion="polite"
          style={{fontSize:11,lineHeight:14,color:valid()?soft:accent}}>
          {stale()?"Dự án đã thay đổi. Hủy rồi nhập lại.":"−60 đến +12 dB. Dấu phẩy hoặc chấm."}
        </Text>
        <View style={{...row,gap:6,justifyContent:"flex-end"}}>
          <Action id="master-db-save" title="Lưu" hint="Lưu âm lượng Master" primary
            disabled={busy() || !valid() || proposed()===draft()?.base} run={()=>{void save();}}/>
          <Action id="master-db-cancel" title="Hủy" hint="Hủy nhập âm lượng Master" disabled={m.pending()} run={cancel}/>
        </View>
      </View>
    </If>
    <If when={!!compReduction(m)}>
      <Text testID="master-comp-reduction" style={{...number,fontSize:12,color:soft}}>
        {"Nén tối đa "+compReduction(m)}
      </Text>
    </If>
  </View>;
}

function EmptyWorkspace(p:{m:Session;open:()=>void}) {
  const count=()=>p.m.state()?.inputs.length||0;
  return <View testID="empty-workspace" style={{...card,flex:1,justifyContent:"center",alignItems:"center",gap:14,marginBottom:18}}>
    <View style={{padding:14,backgroundColor:"#382a24",borderRadius:18}}>
      <Mark name="sources" color={accent} size={36}/>
    </View>
    <Text role="header" style={{color:ink,fontSize:23,fontWeight:640}}>Thêm kênh đầu tiên</Text>
    <Text testID="empty-hint" style={{color:soft,fontSize:14,lineHeight:22,textAlign:"center",maxWidth:440}}>
      {count()?"Có "+count()+" tệp WAV trong Inputs/. Chọn tệp để thêm vào bản phối.":
        "Chưa thấy WAV phù hợp trong Inputs/. Kiểm tra tên tệp rồi nhấn Làm mới trong Nguồn WAV."}
    </Text>
    <Action id="empty-sources" icon="sources" title="Mở Nguồn WAV" primary run={p.open}/>
  </View>;
}

// Keep the actual basename on the row and in the accessibility tree. NSH
// Web truncates a single line at the end even with ellipsis-middle. Reserve
// the final part separately so take numbers and L/R survive a narrow list.
function SourceName(p:{name:string}) {
  // The source list is keyed by the complete, case-sensitive filename.
  const name=p.name, chars=Array.from(name);
  const text={color:ink,fontSize:15,numberOfLines:1};
  if(chars.length<=32) return <Text style={{...text,flex:1}}>{name}</Text>;
  let split=chars.length-18;
  // Prefer a word boundary, and avoid breaking marks, joined emoji or flags.
  const boundary=chars.slice(split,split+9).findIndex(ch=>/[ _-]/.test(ch));
  if(boundary>=0) split+=boundary;
  while(split>0 && (/[\p{M}\p{Sk}\u200d\u{1f1e6}-\u{1f1ff}\u{e0020}-\u{e007f}]/u.test(chars[split]) || chars[split-1]==="\u200d")) split--;
  return <View accessible accessibilityLabel={name} style={{...row,flex:1}}>
    <Text style={{...text,flexShrink:1}}>{chars.slice(0,split).join("")}</Text>
    <Text style={{...text,flexShrink:0,maxWidth:"75%"}}>{chars.slice(split).join("")}</Text>
  </View>;
}

const inputWavFormat="WAV PCM số nguyên 16/24/32-bit · mono/stereo · 44,1 / 48 / 96 kHz. Không hỗ trợ 32-bit float. Extensible 24 bit trong ô 32 bit: 8 bit đệm thấp bằng 0 (kiểm khi đọc mẫu).";
const removeChannelWarning="Gỡ kênh sẽ mất các chỉnh sửa của kênh. Thao tác này không xóa tệp WAV gốc; Hoàn tác không khôi phục kênh.";
const removeChannelSuffix=" khỏi bản phối. Không xóa tệp WAV gốc; mất các chỉnh sửa của kênh. Hoàn tác không khôi phục kênh.";

// Fold only the *display search key*. Never normalize a filename or a
// selection before using its original identity for a project operation.
const sourceSearchKey=(name:string)=>name.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/đ/g,"d");
function Sources(p:{m:Session;back:()=>void;arrange:()=>void}) {
  const m=p.m;
  const multi=signal(false), chosen=signal<string[]>([]), query=signal("");
  let mounted=true;
  cleanup(()=>{mounted=false;});
  const missing=signal<string[]|null>(null);
  const inputs=()=>m.state()?.inputs||[];
  const imported=(name:string)=>m.tracks().find(t=>t.file==="Inputs/"+name);
  // One file row can own several channel IDs in an existing project.
  type ListedLink={id:string;number:number;name:string};
  const linksByFile=computed(()=>{
    const map=new Map<string,ListedLink[]>();
    m.tracks().forEach((t,i)=>{
      if(t.instrument!=="wav" || !t.file?.startsWith("Inputs/")) return;
      const file=t.file.slice(7), links=map.get(file)??[];
      links.push({id:t.id,number:i+1,name:t.name});
      map.set(file,links);
    });
    return map;
  });
  const listedLinks=(name:string)=>linksByFile().get(name)??[];
  function unlinkListed(id:string,name:string) {
    beginRemove(id,name,true);
  }
  const available=computed(()=>inputs().filter(name=>!imported(name)));
  // Inputs is a capped snapshot, not proof of deletion. Match exact names
  // (including case and Unicode) and keep separate references by track ID.
  const unlisted=computed(()=>{
    const files=new Set(inputs().map(name=>"Inputs/"+name));
    return m.tracks().flatMap((t,i)=>t.instrument==="wav" && t.file?.startsWith("Inputs/") && !files.has(t.file)
      ?[{id:t.id,number:i+1,name:t.name,file:t.file.slice(7)}]:[]);
  });
  // A remove is structural and cannot be restored by mix history. The
  // review is local, never a pending edit or a reusable remove command.
  type Removal={id:string;number:number;name:string;file:string;listed:boolean;
    revision:number;project:Project;stamp:string};
  const removal=signal<Removal|null>(null), removalStale=signal(false);
  function rowFor(id:string,file:string,listed:boolean) {
    if(listed) return inputs().includes(file) && visible().includes(file)?
      listedLinks(file).find(t=>t.id===id):undefined;
    return unlisted().find(t=>t.id===id && t.file===file);
  }
  function reviewCurrent(d:Removal) {
    const s=m.state(), r=rowFor(d.id,d.file,d.listed);
    const t=s?.project.tracks.find(t=>t.id===d.id);
    return mounted && !multi() && !m.locked() && !!s && s.revision===d.revision &&
      (s.project===d.project || JSON.stringify(s.project)===d.stamp) &&
      t?.instrument==="wav" && t.file==="Inputs/"+d.file && t.name===d.name &&
      r?.number===d.number && r.name===d.name;
  }
  function beginRemove(id:string,file:string,listed:boolean) {
    const s=m.state(), r=rowFor(id,file,listed);
    if(removal() || !s || !r) return;
    const d:Removal={id,number:r.number,name:r.name,file,listed,revision:s.revision,
      project:s.project,stamp:JSON.stringify(s.project)};
    if(!reviewCurrent(d)) return;
    removalStale.set(false); removal.set(d);
  }
  // Do not re-arm an acknowledgement after any observed invalidation,
  // including a failed read. Confirm also checks synchronously.
  effect(()=>{const d=removal();if(d && !reviewCurrent(d)) removalStale.set(true);});
  const removalValid=()=>{const d=removal();return !!d && !removalStale() && reviewCurrent(d);};
  const cancelRemove=()=>removal.set(null);
  const removalTitle=()=>{const d=removal();return d?"Kênh "+d.number+" · "+d.name:"";};
  function confirmRemove() {
    const d=removal();
    if(!d || !removalValid()) return;
    // Close before submitting; a held or repeated press cannot submit a second removal.
    cancelRemove();
    void m.run("remove",{trackId:d.id});
  }
  function unlink(id:string,file:string) {
    beginRemove(id,file,false);
  }
  const listed=()=>multi()?available():inputs();
  const needle=()=>sourceSearchKey(query().trim());
  const visible=computed(()=>{
    const q=needle(), files=listed();
    return q?files.filter(name=>sourceSearchKey(name).includes(q)):files;
  });
  // Filtering is only a view. Preserve the exact chosen names and their
  // click order; an explicit clear/review is required before hidden import.
  const hidden=()=>chosen().filter(name=>!visible().includes(name)).length;
  const slots=()=>Math.max(0,16-m.tracks().length);
  async function addOne(name:string) {
    if(multi() || m.locked() || !slots() || imported(name) || !visible().includes(name)) return;
    const ok=await m.run("import",{name});
    // The session applies the confirmed import even if this view is gone.
    // Only the view which sent it may make the new lane the active one.
    if(!ok || !mounted) return;
    const lane=imported(name);
    if(lane) m.selected.set(lane.id);
  }
  const numberOf=(name:string)=>chosen().indexOf(name)+1;
  const full=()=>chosen().length>=slots();
  const over=()=>chosen().length>slots();
  const canSubmit=()=>multi() && chosen().length>0 && !over() && !hidden() && !m.locked();
  const invalidWav=()=>multi() && chosen().includes(m.batchInvalidWav()??"") ? m.batchInvalidWav() : null;
  const batchNotice=()=>{
    const lost=missing();
    if(!lost || !m.batchSourceChanged() || m.locked() || over()) return "";
    if(!lost.length) return "Nguồn WAV đã thay đổi. Kiểm tra lại nhóm trước khi thêm.";
    const subject=lost.length===1?lost[0]:lost.length+" tệp đã chọn";
    return subject+" không còn trong danh sách. "+
      (chosen().length?"Còn "+chosen().length+" tệp đang chọn.":"Không còn tệp nào được chọn.");
  };

  // Refresh and MCP edits can invalidate a choice. Drop only unavailable names;
  // keep click order and let the user resolve any reduced capacity explicitly.
  effect(()=>{
    const files=available(), current=chosen();
    const next=current.filter(name=>files.includes(name));
    if(next.length!==current.length) {
      chosen.set(next);
      if(!next.includes(m.batchInvalidWav()??"")) m.batchInvalidWav.set(null);
    }
  });
  function toggle(name:string) {
    if(!multi() || m.pending() || !available().includes(name) || !visible().includes(name)) return;
    missing.set(null);
    m.dismissBatchPresent();
    if(numberOf(name)) {
      chosen.set(chosen().filter(item=>item!==name));
      if(m.batchInvalidWav()===name) m.batchInvalidWav.set(null);
    }
    else if(!full()) chosen.set([...chosen(),name]);
  }
  function close() {
    m.endBatchReadback();
    m.batchInvalidWav.set(null);
    missing.set(null);
    chosen.set([]);
    multi.set(false);
  }
  async function submit() {
    if(!canSubmit()) return;
    const names=[...chosen()];
    if(!names.every(name=>available().includes(name))) return;
    missing.set(null);
    const ok=await m.run("import-batch",{names});
    // The request still updates the session. Only the same Sources view
    // may pick the first imported lane or clear its local batch controls.
    if(!mounted) return;
    if(ok) {
      const first=imported(names[0]);
      if(first) m.selected.set(first.id);
      close();
    } else if(m.batchSourceChanged()) {
      // Do not infer deletion or rename: inputs may be capped at 256 names.
      missing.set(names.filter(name=>!inputs().includes(name)));
    }
  }

  return <View style={{flex:1,gap:13}}>
    <If when={!multi()} else={
      <Text testID="wav-input-format" style={{color:soft,fontSize:13,lineHeight:19}}>{inputWavFormat}</Text>
    }>
      <View style={{...card,padding:18,gap:8}}>
        <Text style={{color:ink,fontSize:18,fontWeight:630}}>Nhập kênh từ Inputs/</Text>
        <Text testID="wav-input-format" style={{color:soft,fontSize:14,lineHeight:21}}>
          {"Đặt WAV vào Inputs/ rồi nhấn Làm mới. Tên tệp tối đa 180 ký tự. "+inputWavFormat+" Bản dựng luôn ở 48 kHz."}
        </Text>
        <Text style={{color:soft,fontSize:14,lineHeight:21}}>
          Mặc định kênh vào từ đầu bản phối. Chọn kênh WAV trên dòng thời gian để chỉnh thời điểm vào, cắt clip hoặc đặt fade.
        </Text>
        <If when={m.tracks().some(t=>t.instrument==="wav" && t.file?.startsWith("Inputs/"))}>
          <Text testID="remove-warning" style={{color:accent,fontSize:13,lineHeight:19}}>{removeChannelWarning}</Text>
        </If>
      </View>
    </If>
    <View style={{...row,gap:8}}>
      <If when={multi()} else={
        <Text style={{fontWeight:630,fontSize:15,color:ink}}>Tệp trong dự án</Text>}>
        <Text testID="batch-count" accessibilityLiveRegion="polite" style={{...mono,color:over()?accent:ink}}>
          {"Đã chọn "+chosen().length+" · Còn "+slots()+"/16 chỗ"}
        </Text>
      </If>
      <View style={{flex:1}}/>
      <If when={!multi()}>
        <Text style={{...mono,color:slots()?soft:accent}}>{m.tracks().length+"/16 kênh"}</Text>
        <If when={m.tracks().length>0}>
          <Action title="Dòng thời gian" id="sources-arrange" icon="arrange" run={p.arrange}/>
          <Action title="Bàn mix" id="sources-mix" icon="mix" run={p.back}/>
        </If>
        <Action id="batch-start" title="Chọn nhiều" disabled={m.locked() || !slots() || !available().length}
          run={()=>{m.batchInvalidWav.set(null);multi.set(true);}}/>
      </If>
      <Action title="Làm mới" id="scan" icon="refresh" disabled={m.pending()} run={()=>{void m.run("state");}}/>
      <If when={multi()}>
        <Action id="batch-cancel" title="Hủy" disabled={m.pending()} run={close}/>
        <Action id="batch-submit" title={chosen().length?"Thêm "+chosen().length+" kênh":"Thêm kênh"} primary
          disabled={!canSubmit()} run={()=>{void submit();}}/>
      </If>
    </View>
    <If when={multi()}>
      <Text testID="batch-hint" accessibilityLiveRegion="polite" style={{color:over() || batchNotice()?accent:soft,fontSize:13}}>{over()?
        "Số chỗ trống đã thay đổi. Bỏ bớt "+(chosen().length-slots())+" tệp để tiếp tục.":
        batchNotice() || "Các kênh sẽ được thêm theo thứ tự chọn. Nhấn lại tệp đã chọn để bỏ chọn."}</Text>
      <If when={m.batchPresent()}>
        <View style={{...row,gap:12}}>
          <Text testID="batch-present" accessibilityLiveRegion="polite" style={{color:ink,fontSize:13,flex:1}}>
            Các tệp đã có trong dự án.
          </Text>
          <Action id="batch-present-arrange" title="Về Dòng thời gian" icon="arrange" disabled={m.pending()}
            run={()=>{close();p.arrange();}}/>
        </View>
      </If>
      <If when={!!invalidWav()}>
        <Text testID="batch-invalid-wav" accessibilityLiveRegion="polite" style={{color:"#ffab9d",fontSize:13}}>
          {invalidWav()+": Không đọc được WAV. Bỏ chọn tệp này hoặc xuất thành tệp WAV mới (PCM 24-bit, 48 kHz)."}
        </Text>
      </If>
    </If>
    <View style={{...row,gap:8}}>
      <Input testID="source-filter" accessibilityLabel="Lọc tên WAV trong danh sách hiện có"
        placeholder="Lọc tên WAV…" value={query()} maxLength={180}
        autoCorrect={false} autoCapitalize="none" readonly={m.pending()}
        onChange={e=>{if(!m.pending()) query.set(e.value);}}
        style={{flex:1,minWidth:0,height:32,paddingHorizontal:8,borderRadius:5,borderWidth:1,
          borderColor:edge,backgroundColor:"#101013",color:ink,fontSize:13,placeholderColor:soft,caretColor:accent}}
        focusStyle={{borderColor:accent}}/>
      <Text testID="source-filter-count" accessibilityLiveRegion="polite" style={{...mono,color:soft}}>
        {visible().length+"/"+listed().length+" tệp"}
      </Text>
      <Action id="source-filter-clear" title="Xóa lọc" disabled={!query() || m.pending()}
        hint="Xóa bộ lọc tên WAV" run={()=>{if(!m.pending()) query.set("");}}/>
    </View>
    <If when={multi() && hidden()>0}>
      <Text testID="batch-filter-hidden" accessibilityLiveRegion="polite" style={{color:accent,fontSize:13,lineHeight:18}}>
        {hidden()+" tệp đã chọn ngoài bộ lọc. Xóa lọc để xem lại trước khi thêm nhóm."}
      </Text>
    </If>
    <Scroll testID="sources-list" style={{flex:1}} contentStyle={{gap:10,paddingBottom:24}}>
      <If when={!multi() && unlisted().length>0}>
        <View testID="unlisted" style={{...card,padding:14,gap:8,borderColor:"#684838",backgroundColor:"#221e1c"}}>
          <Text role="header" accessibilityLiveRegion="polite" style={{fontWeight:640,fontSize:15,color:accent}}>
            {"Chưa thấy tệp của "+unlisted().length+" kênh trong danh sách"}
          </Text>
          <Text style={{color:ink,fontSize:13,lineHeight:19}}>
            Danh sách có thể chưa đầy đủ. Nếu đã đổi tên tệp, hãy khôi phục tên cũ trong Inputs/ rồi nhấn Làm mới để giữ thiết lập kênh.
          </Text>
          <Each of={unlisted()} key={t=>t.id+":"+t.file}>{t=>
            <View style={{...row,gap:12,borderTopWidth:1,borderColor:"#493830",paddingTop:8}}>
              <Text style={{...mono,color:soft}}>{"Kênh "+t().number}</Text>
              <Text testID={"unlisted-file-"+t().id} style={{flex:1,color:ink,fontSize:14,userSelect:"text"}}>{t().file}</Text>
              <Action id={"unlisted-remove-"+t().id} title="Gỡ kênh" disabled={m.locked()}
                hint={"Gỡ kênh "+t().number+" · "+t().name+" · "+t().file+removeChannelSuffix}
                run={()=>unlink(t().id,t().file)}/>
            </View>
          }</Each>
        </View>
      </If>
      <If when={!visible().length && (!!needle() || multi() || !unlisted().length)}>
        <Text style={{color:soft}}>{needle()?"Không có tên WAV khớp bộ lọc trong danh sách hiện có.":multi()?"Không còn WAV phù hợp để thêm trong danh sách.":"Chưa thấy WAV phù hợp trong Inputs/."}</Text>
      </If>
      <Each of={visible()} key={name=>name}>{name=>
        <If when={!multi() && listedLinks(name()).length>1} else={
          <View style={{...card,...row,padding:12,gap:12,borderColor:numberOf(name())?"#a55d41":card.borderColor}}>
            <Capsule title="wav" color="#e790be"/>
            <SourceName name={name()}/>
            <If when={multi()} else={
              <If when={!!imported(name())} else={
                <Action title="Thêm kênh" id={"import-"+name()} primary disabled={m.locked() || !slots()}
                  hint={"Thêm kênh từ "+name()}
                  run={()=>{void addOne(name());}}/>}>
                <Each of={listedLinks(name())} key={t=>t.id}>{t=>
                  <Action title="Gỡ kênh" id={"remove-"+name()} disabled={m.locked()}
                    hint={"Gỡ kênh "+t().number+" · "+name()+removeChannelSuffix}
                    run={()=>unlinkListed(t().id,name())}/>
                }</Each>
              </If>}>
              <Action id={"batch-toggle-"+name()} selected={!!numberOf(name())}
                hint={(numberOf(name())?"Bỏ chọn ":"Chọn ")+name()}
                title={numberOf(name())?numberOf(name())+" · Đã chọn":"Chọn"}
                disabled={m.pending() || (!numberOf(name()) && full())} run={()=>toggle(name())}/>
            </If>
          </View>}>
          <View testID={"shared-source-"+name()} style={{...card,padding:12,gap:8}}>
            <View style={{...row,gap:12}}>
              <Capsule title="wav" color="#e790be"/>
              <SourceName name={name()}/>
              <Text style={{...mono,color:soft}}>{listedLinks(name()).length+" kênh"}</Text>
            </View>
            <Each of={listedLinks(name())} key={t=>t.id}>{t=>
              <View style={{...row,gap:12,borderTopWidth:1,borderColor:edge,paddingTop:7}}>
                <Text style={{flex:1,fontSize:14,color:ink}}>{"Kênh "+t().number+" · "+t().name}</Text>
                <Action id={"listed-remove-"+t().id} title="Gỡ kênh" disabled={m.locked()}
                  hint={"Gỡ kênh "+t().number+" · "+t().name+" · "+name()+removeChannelSuffix}
                  run={()=>unlinkListed(t().id,name())}/>
              </View>
            }</Each>
          </View>
        </If>
      }</Each>
    </Scroll>
    <Dialog testID="remove-review" open={!!removal()} role="alertdialog" animation="none"
      accessibilityLabel={"Xác nhận gỡ "+removalTitle()}
      accessibilityDescription={(removal()?.file||"")+". "+removeChannelWarning}
      onOpenChange={e=>{if(!e.open) cancelRemove();}}
      closeOnEscape closeOnBackdropPress
      backdropTestID="remove-backdrop" backdropStyle={{backgroundColor:"#00000099"}}
      class="m-auto" style={{...card,width:480,padding:18,gap:12}}>
      <Text role="header" style={{fontSize:19,fontWeight:650,color:ink}}>Gỡ kênh khỏi bản phối?</Text>
      <Scroll style={{maxHeight:280,flexShrink:1}} contentStyle={{gap:6}}>
        <Text testID="remove-review-target" style={{fontSize:16,fontWeight:630,color:ink}}>{removalTitle()}</Text>
        <Text testID="remove-review-file" style={{fontSize:14,color:soft}}>{removal()?.file||""}</Text>
        <Text style={{fontSize:14,lineHeight:20,color:accent}}>{removeChannelWarning}</Text>
        <If when={removalStale() || !removalValid()}>
          <Text testID="remove-review-stale" accessibilityLiveRegion="polite" style={{fontSize:13,color:accent}}>
            Dự án hoặc danh sách nguồn đã thay đổi. Hủy rồi kiểm tra kênh trước khi gỡ.
          </Text>
        </If>
      </Scroll>
      <View style={{...row,justifyContent:"flex-end",gap:8}}>
        <Action id="remove-cancel" title="Hủy" hint="Giữ nguyên kênh" run={cancelRemove}/>
        <Action id="remove-confirm" title="Xác nhận gỡ kênh" hint={"Xác nhận gỡ "+removalTitle()+" · "+(removal()?.file||"")}
          primary disabled={!removalValid()} run={confirmRemove}/>
      </View>
    </Dialog>
  </View>;
}

// Keep the optional FFmpeg estimates distinct from the engine's PCM dBFS
// report. Neither an unknown reading nor a positive true peak is a verdict.
function reading(value:number|null|undefined,unit:string) {
  if(typeof value!=="number" || !Number.isFinite(value)) return "Chưa xác minh";
  const text=value.toFixed(1), rounded=Number(text);
  return (rounded>0?"+":"")+(rounded===0?"0.0":text)+" "+unit;
}

function savedRange(m:Session) {
  const r=m.rangeResult();
  return r?rangeText({first:r.startFrame,end:r.endFrame})+" · "+rangeFrames(r.startFrame,r.endFrame):"";
}

function RangeExportForm(p:{m:Session;samples?:boolean}) {
  const m=p.m, empty={from:"",through:"",key:""};
  const samples=p.samples===true, prefix=samples?"sample-excerpt":"excerpt";
  const draft=signal(empty);
  // Keep only local text across a temporary suspension of the zoom reader.
  // This identity is never permission to export: rangeReady/rangeTarget still
  // gate the controls and the request. Compare only on applied snapshots.
  const owner=computed(()=>{
    const s=m.state(), r=s?.report;
    if(!s || m.offline() || !s.previewUrl || !s.rangePreviewId || !r || s.rangeExportAvailable!==true) return null;
    return {url:s.previewUrl,job:s.job,key:JSON.stringify([s.revision,s.rangePreviewId,s.project,
      r.frames,r.duration,r.sampleRate,r.channels,r.bits,r.peaks?.length])};
  });
  let previous=owner();
  effect(()=>{
    const old=previous, now=owner();
    previous=now;
    // Erase on a break, not just hide: A → B → A must not recover A's text.
    if(!old || !now || old.url!==now.url || old.key!==now.key) { draft.set(empty); return; }
    const {kind,state}=now.job;
    const waiting=old.job.state==="running" && (old.job.kind==="export" || old.job.kind==="measure");
    if((waiting && (kind!==old.job.kind || (state!=="running" && state!=="done"))) ||
       (state==="running" && kind!=="export" && kind!=="measure" && kind!=="export-range") ||
       (state==="error" && kind!=="export-range" && (state!==old.job.state || kind!==old.job.kind))) draft.set(empty);
  });
  const key=()=>owner()?.key||"";
  const fields=()=>draft().key===key()?draft():empty;
  const busy=()=>m.locked() || m.starting() || m.peaksBusy();
  const bars=()=>m.project()!.bars;
  function type(field:"from"|"through",value:string) {
    if(!busy() && m.rangeReady()) draft.set({...fields(),key:key(),[field]:value});
  }
  const number=(s:string)=>/^[0-9]{1,2}$/.test(s)?Number(s):0;
  const sampleNumber=(s:string)=>/^[0-9]{1,8}$/.test(s)?Number(s):NaN;
  const total=()=>m.report()?.frames??0;
  const span=():BarSpan|SampleSpan=>{
    const identity={revision:m.state()!.revision,previewId:m.state()!.rangePreviewId!};
    return samples?{...identity,firstSample:sampleNumber(fields().from),endSample:sampleNumber(fields().through),total:total()}:
      {...identity,fromBar:number(fields().from),throughBar:number(fields().through),bpm:m.project()!.bpm,bars:bars()};
  };
  const target=()=>m.rangeTarget(span());
  function submitRange() {
    if(busy() || !m.rangeReady()) return;
    const requested=span();
    if(m.rangeTarget(requested)) void m.run("export-range",requested);
  }
  // An Enter from either numeric field is the same explicit action as the
  // button. A focus-owned non-repeating binding is important here: unlike a
  // mix edit, the same valid excerpt can intentionally be exported again.
  type Field="from"|"through";
  let focusedField:Field|undefined, composing=false, unbindEnter:(()=>void)|undefined;
  function releaseEnter() {unbindEnter?.();unbindEnter=undefined;}
  function bindEnter() {
    releaseEnter();
    const field=focusedField;
    if(field && !composing && m.rangeReady())
      unbindEnter=keymap.bind("enter",()=>{
        if(focusedField===field && !composing) submitRange();
      },{when:"always",forFocus:true,overFocused:true,repeat:false});
  }
  function fieldFocus(field:Field) {focusedField=field;composing=false;bindEnter();}
  function fieldBlur(field:Field) {
    if(focusedField!==field) return;
    focusedField=undefined;composing=false;releaseEnter();
  }
  function fieldComposition(field:Field,active:boolean) {
    if(focusedField!==field) return;
    composing=active;bindEnter();
  }
  effect(()=>{
    if(!m.rangeReady()) {focusedField=undefined;composing=false;releaseEnter();}
  });
  cleanup(()=>{focusedField=undefined;releaseEnter();});
  const detail=()=>{
    const t=target();
    if(t) {
      // Sub-ms excerpts may share both formatted millisecond endpoints.
      // Lead with exact sample positions/count and label the finer time as approximate.
      const seconds=(frame:number)=>(frame/48_000).toFixed(6).replace(".",",");
      return samples?rangeFrames(t.startFrame,t.endFrame)+" · "+(t.endFrame-t.startFrame)+" mẫu/kênh · ≈ "+
        seconds(t.startFrame)+" – "+seconds(t.endFrame)+" s":
        rangeText({first:t.startFrame,end:t.endFrame})+" · "+rangeFrames(t.startFrame,t.endFrame);
    }
    const selection=span();
    if("firstSample" in selection) {
      const a=selection.firstSample, b=selection.endSample, n=selection.total;
      if(a===0 && b===n) return "Để xuất toàn bài, dùng Xuất WAV.";
      if(!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a<0 || b>n || a>=n)
        return "Nhập hai số nguyên từ 0 đến "+n+". Không lấy mẫu ở mốc đến.";
      if(b<=a) return "Mốc đến phải sau mốc từ.";
      return "Chưa xác minh được khoảng mẫu.";
    }
    const {fromBar:a,throughBar:b}=selection;
    if(bars()===1 || (a===1 && b===bars())) return "Để xuất toàn bài, dùng Xuất WAV.";
    if(!a || !b || a>bars() || b>bars()) return "Nhập số ô từ 1 đến "+bars()+". Tính cả ô cuối.";
    return "Ô cuối phải bằng hoặc sau ô đầu.";
  };
  const field={...mono,width:samples?108:56,height:32,paddingHorizontal:8,borderRadius:5,borderWidth:1,
    borderColor:edge,backgroundColor:"#101013",placeholderColor:soft,caretColor:accent};
  return <If when={m.rangeReady()} else={
    <Text testID={prefix+"-unavailable"} style={{fontSize:13,color:soft}}>
      {m.locked()?"Chờ đồng bộ bản nghe thử.":"Nhấn Dựng thử ở Dòng thời gian để xuất theo "+(samples?"mẫu.":"ô nhịp.")}
    </Text>}>
  <View style={{gap:9,padding:12,borderRadius:6,backgroundColor:"#16171b"}}>
    <View style={{...row,gap:10}}>
      <Text style={{fontSize:13,color:ink}}>{samples?"Từ mẫu":"Từ ô"}</Text>
      <Input testID={prefix+"-from"} accessibilityLabel={samples?"Từ mẫu trên bản phối 48 kHz":"Từ ô nhịp"} value={fields().from} placeholder={samples?"0":"1"}
        onChange={e=>type("from",e.value)} autoCorrect={false} autoCapitalize="none" selectTextOnFocus
        accessibilityHint="Enter xuất đoạn khi cả hai mốc hợp lệ."
        onFocus={()=>fieldFocus("from")} onBlur={()=>fieldBlur("from")}
        onCompositionChange={e=>fieldComposition("from",e.composing)}
        readonly={busy()} style={field} focusStyle={{borderColor:accent}}/>
      <Text style={{fontSize:13,color:ink}}>{samples?"Đến trước mẫu":"Đến hết ô"}</Text>
      <Input testID={prefix+"-through"} accessibilityLabel={samples?"Đến trước mẫu trên bản phối 48 kHz":"Đến hết ô nhịp"} value={fields().through} placeholder={String(samples?total():bars())}
        onChange={e=>type("through",e.value)} autoCorrect={false} autoCapitalize="none" selectTextOnFocus
        accessibilityHint="Enter xuất đoạn khi cả hai mốc hợp lệ."
        onFocus={()=>fieldFocus("through")} onBlur={()=>fieldBlur("through")}
        onCompositionChange={e=>fieldComposition("through",e.composing)}
        readonly={busy()} style={field} focusStyle={{borderColor:accent}}/>
      <View style={{flex:1}}/>
      <Action id={prefix+"-export"} title="Xuất đoạn bản phối" primary icon="output"
        disabled={busy() || !target()} hint={"Xuất đoạn WAV của bản phối. Giữ nguyên Tắt tiếng và Solo. "+detail()}
        run={submitRange}/>
    </View>
    <Text testID={prefix+"-info"} accessibilityLiveRegion="polite"
      style={{...mono,color:target()?accent:soft,fontSize:12}}>{detail()}</Text>
    <Text testID={prefix+"-note"} style={{fontSize:12,color:soft}}>Lấy từ bản nghe thử hiện tại, giữ nguyên Tắt tiếng và Solo. Enter để xuất khoảng hợp lệ.</Text>
    <If when={samples}><Text style={{fontSize:12,color:soft}}>Mốc 48 kHz tuyệt đối từ 0; không lấy mẫu ở mốc đến. Không phụ thuộc Bám phách hay mức phóng.</Text></If>
  </View>
  </If>;
}

function Output(p:{m:Session;visit:()=>number;active:()=>boolean}) {
  const expanded=signal<"bars"|"samples"|null>(null);
  const m=p.m;
  let mounted=true;
  const visit=p.visit();
  const inRangeVisit=()=>mounted && p.active() && p.visit()===visit;
  cleanup(()=>{mounted=false;});
  const aboveTruePeak=()=>{
    const value=m.measurement()?.truePeakDbtp;
    // Warn for the value we display, not a value that would read 0.0 dBTP.
    return typeof value==="number" && Number.isFinite(value) && Number(value.toFixed(1))>0;
  };
  // A current measured WAV with an all-zero PCM peak has no finite meter
  // readings. Missing or under-gate readings alone do not prove silence.
  const measuredSilence=()=>{
    const values=m.measurement();
    return values?.integratedLufs===null && values?.truePeakDbtp===null &&
      m.currentBounce() && m.report()?.peakDb===null;
  };
  // Read the measured pre-protection peak, not the rounded WAV peak plus gain.
  const before=()=>{
    const r=m.report();
    if(!r || !("prePeakDb" in r)) return undefined;
    return r.prePeakDb===null || typeof r.prePeakDb==="number"?r.prePeakDb:undefined;
  };
  return <Scroll style={{flex:1}} contentStyle={{gap:15,paddingBottom:20}}>
    <View style={{...card,padding:20,gap:12}}>
      <View style={{...row,justifyContent:"space-between"}}>
        <Text style={{fontWeight:640,color:ink,fontSize:19}}>Master WAV</Text>
        <If when={m.state()?.rangeExportAvailable===true}>
          <View style={{...row,gap:8}}>
            <Action id="excerpt-open" title="Xuất theo ô nhịp" selected={expanded()==="bars"}
              run={()=>expanded.set(expanded()==="bars"?null:"bars")}/>
            <Action id="sample-excerpt-open" title="Xuất theo mẫu" selected={expanded()==="samples"}
              run={()=>expanded.set(expanded()==="samples"?null:"samples")}/>
          </View>
        </If>
      </View>
      <If when={expanded()==="bars" && m.state()?.rangeExportAvailable===true}>
        <RangeExportForm m={m}/>
      </If>
      <If when={expanded()==="samples" && m.state()?.rangeExportAvailable===true}>
        <RangeExportForm m={m} samples/>
      </If>
      <Text style={{fontSize:14,color:soft}}>PCM stereo · 48 kHz · 24-bit · Tạo tệp mới trong Exports/</Text>
      <If when={!!m.exportPath()} else={
        <Text testID="export-status" accessibilityLiveRegion="polite" style={{color:m.exportUnverified()?accent:soft,fontSize:14}}>
          {m.offline()?"Chưa xác minh được bản xuất. Nhấn Đồng bộ để kiểm tra.":
            m.exportUnverified()?"Đang xác minh bản xuất WAV…":
            m.rangeResult()?"Chưa xuất WAV toàn bài.":"Chưa có bản xuất khả dụng cho phiên bản này."}
        </Text>}>
        <Text testID="export-path" style={{...mono,userSelect:"text"}}>{m.exportPath()||""}</Text>
        <View style={{...row,gap:10}}>
          <Action title={m.copyingPath()?"Đang kiểm tra…":"Sao chép đường dẫn"} hint="Sao chép đường dẫn" id="copy"
            disabled={m.copyingPath() || m.copyingRangePath() || m.pending()} run={()=>{void m.copyPath(()=>mounted);}}/>
          <If when={!!m.measureId()}>
            <Action title={m.measuring()?"Đang đo…":"Đo LUFS & true peak"} id="measure"
              hint="Đo LUFS và true peak của tệp WAV đã xuất bằng FFmpeg trên máy"
              disabled={m.locked()} run={()=>{void m.run("measure");}}/>
          </If>
        </View>
        <If when={m.state()?.measurementAvailable===false}>
          <Text testID="measure-unavailable" style={{color:soft,fontSize:13}}>
            Cần FFmpeg trên máy để đo LUFS và true peak. Tệp WAV vẫn dùng được.
          </Text>
        </If>
        <If when={!!m.measurement()}>
          <View accessibilityLiveRegion="polite" style={{...row,gap:18,backgroundColor:"#101013",
            borderRadius:8,paddingHorizontal:12,paddingVertical:9}}>
            <If when={measuredSilence()} else={
              <>
                <Text testID="measure-lufs" style={{...mono,flex:1}}>
                  {"Độ lớn tích hợp: "+reading(m.measurement()?.integratedLufs,"LUFS")}
                </Text>
                <Text testID="measure-truepeak" style={{...mono,flex:1}}>
                  {"True peak ước tính: "+reading(m.measurement()?.truePeakDbtp,"dBTP")}
                </Text>
              </>
            }>
              <Text testID="measure-silence" style={{...mono,flex:1}}>
                WAV im lặng số: mọi mẫu bằng 0. Không có mức LUFS hay true peak hữu hạn.
              </Text>
            </If>
          </View>
          <If when={aboveTruePeak()}>
            <Text testID="true-peak-guidance" accessibilityLiveRegion="polite"
              style={{fontSize:13,lineHeight:19,color:accent}}>
              True peak trên 0 dBTP có thể gây méo khi phát. Bảo vệ đỉnh mẫu không chặn đỉnh giữa các mẫu.
              Hạ âm lượng Master, xuất WAV mới rồi đo lại. Nếu đỉnh WAV không đổi, hãy hạ thêm Master.
            </Text>
          </If>
        </If>
      </If>
      <If when={!!m.copyFeedback()}>
        <Text testID="copy-feedback" accessibilityLiveRegion="polite"
          style={{color:m.copyFeedback()?.error?accent:green,fontSize:13,lineHeight:19}}>{m.copyFeedback()?.text}</Text>
      </If>
      <ClipWarning m={m} includeOutside/>
    </View>
    <If when={!!m.rangeResult()}>
      <View style={{...card,padding:20,gap:10}}>
        <Text testID="range-title" style={{fontWeight:640,color:ink,fontSize:17}}>
          {m.rangeAckUnknown()?"Đoạn WAV đã xác minh trước đó":"Đoạn WAV của bản phối"}
        </Text>
        <Text testID="range-saved" style={{...mono,color:green}}>{savedRange(m)}</Text>
        <Text style={{fontSize:13,color:soft}}>Trích từ bản nghe thử, giữ nguyên tắt tiếng và solo. Không bao gồm mốc kết thúc.</Text>
        <Text testID="range-path" style={{...mono,userSelect:"text"}}>{m.rangeResult()?.path||""}</Text>
        <If when={!!m.rangeCopyArtifact()}>
          <View style={{gap:6,alignItems:"flex-start"}}>
            <Action id="copy-range" title={m.copyingRangePath()?"Đang kiểm tra…":"Sao chép đường dẫn đoạn WAV"}
              hint="Sao chép đường dẫn đoạn WAV đã xác minh"
              disabled={m.locked() || m.copyingRangePath() || m.copyingPath()} run={()=>{void m.copyRangePath(inRangeVisit);}}/>
            <If when={!!m.rangeCopyFeedback()}>
              <Text testID="range-copy-feedback" accessibilityLiveRegion="polite"
                style={{fontSize:13,color:m.rangeCopyFeedback()?.error?accent:green}}>
                {m.rangeCopyFeedback()?.text}
              </Text>
            </If>
          </View>
        </If>
      </View>
    </If>
    <If when={!!m.report()}>
      <View style={{...card,padding:20,gap:12}}>
        <Text style={{fontWeight:640,color:ink,fontSize:17}}>Số đo lần dựng gần nhất</Text>
        <Text style={mono}>{(m.report()!.sampleRate/1000)+" kHz  ·  "+m.report()!.bits+"-bit  ·  "+m.report()!.channels+
          " kênh  ·  "+m.report()!.duration.toFixed(3)+" giây"}</Text>
        <Text testID="sample-peaks" style={mono}>
          {"Đỉnh mẫu trước bảo vệ: "+db(before())+" dBFS    ·    Đỉnh mẫu WAV: "+db(m.report()?.peakDb)+" dBFS"}
        </Text>
        <If when={!!compReduction(m)}>
          <Text testID="sample-compression" style={mono}>
            {"Nén nhẹ · Mức giảm tối đa: "+compReduction(m)}
          </Text>
        </If>
        <Text testID="sample-reduction" style={mono}>{"Giảm đều toàn bản phối: "+m.report()!.reductionDb.toFixed(1)+" dB"}</Text>
        <Text style={mono}>{"Mẫu vượt 0 dBFS trước bảo vệ: "+m.report()?.overSamples}</Text>
        <Text style={{...mono,color:m.report()?.clippedSamples?"#ff9077":green}}>
          {"Mẫu bị cắt đỉnh khi ghi WAV: "+m.report()?.clippedSamples}
        </Text>
        <Text testID="peak-guidance" style={{fontSize:13,lineHeight:19,color:soft}}>
          Đỉnh mẫu không tính các đỉnh nằm giữa hai mẫu. Không thể suy ra true peak từ số đo này.
        </Text>
      </View>
    </If>
  </Scroll>;
}

function Document(p:{id:string}) {
  const blocks=()=>projectDocuments.find(x=>x.id===p.id)?.body.split("\n")
    .filter(line=>line.trim()&&!line.startsWith("# "))
    .map(line=>({
      heading:line.startsWith("## "),done:line.startsWith("- [x] "),
      text:line.replace(/^## /,"").replace(/^- \[x\] /,"✓  ").replace(/^- \[ \] /,"□  ")
        .replace(/^- /,"•  ").replace(/\[([^\]]+)\]\(([^)]+)\)/g,"$1 ($2)").replace(/\*\*|`/g,"")
    })) || [];
  return <Scroll testID={"doc-"+p.id} style={{flex:1}} contentStyle={{paddingBottom:22}}>
    <View style={{...card,gap:10,paddingHorizontal:25,paddingTop:8,paddingBottom:30}}>
      <Each of={blocks()}>{b=>
        <Text style={{userSelect:"text",color:b().heading?ink:b().done?green:"#c5c5ce",fontSize:b().heading?18:14,
          fontWeight:b().heading?630:420,marginTop:b().heading?13:0,lineHeight:b().heading?25:22}}>{b().text}</Text>
      }</Each>
    </View>
  </Scroll>;
}

// The hardware shortcut and the existing buttons use the same confirmed
// session history. Never take text editing/IME keys or auto-repeat a save.
function HistoryControls(p:{m:Session;active:()=>boolean}) {
  const m=p.m;
  let disposed=false;
  const undo=()=>{if(!disposed && p.active() && m.canUndo()) m.replay("undo");};
  const redo=()=>{if(!disposed && p.active() && m.canRedo()) m.replay("redo");};
  const unbind=keymap.bind({"mod+z":undo,"mod+shift+z":redo},{when:"notEditing",repeat:false});
  cleanup(()=>{disposed=true;unbind();});
  return <View style={{...row,gap:3}}>
    <Action id="undo" title="Hoàn tác" shortcut={keymap.label("mod+z")} icon="undo"
      hiddenLabel disabled={!m.canUndo()} run={undo}/>
    <Action id="redo" title="Làm lại" shortcut={keymap.label("mod+shift+z")} icon="redo"
      hiddenLabel disabled={!m.canRedo()} run={redo}/>
  </View>;
}

function App() {
  const m=session(), page=signal("arrange"), panel=signal(true), compact=signal(false);
  const snap=signal(false); // Local option, never a project edit.
  const editing=()=>page()==="mix" || page()==="arrange";
  const workspace=()=>editing() && m.tracks().length>0;
  // Solo affects a new full export, not just monitoring or a prior receipt.
  const exportKeepsSolo=()=>!m.offline() && m.tracks().some(track=>track.solo);
  // This advisory describes routing of the next full mix, not the
  // amplitude of any rendered or previously exported file. Keep it local
  // to a confirmed project and never change Mute/Solo or block an export.
  const exportNoRoutes=computed(()=>{
    const s=m.state(), tracks=s?.project.tracks;
    if(!s || !m.canExport() || m.problem() || s.job.state==="error" ||
       !Array.isArray(tracks) || !tracks.length ||
       tracks.some(t=>!t || typeof t.mute!=="boolean" || typeof t.solo!=="boolean")) return false;
    const solo=tracks.some(t=>t.solo);
    return !tracks.some(t=>!t.mute && (!solo || t.solo));
  });
  const exportHint=()=>{
    const solo=exportKeepsSolo();
    const label=solo?"Xuất WAV · Giữ trạng thái Solo của bản phối":"Xuất WAV";
    return exportNoRoutes()?label+" · Không có kênh được định tuyến. Kiểm tra Tắt tiếng/Solo.":solo?label:undefined;
  };
  const sourcePeaksRoutingNote=()=>{
    const t=m.current();
    if(!t || m.locked() || m.peaksBusy() || m.sourcePeaksOutside()) return "";
    if(t.mute) return "Kênh đang tắt tiếng. Bật tiếng để đọc dạng sóng.";
    return !t.solo && m.tracks().some(track=>track.solo)?
      "Kênh không nằm trong nhóm Solo. Bật Solo cho kênh hoặc tắt Solo ở các kênh khác.":"";
  };
  let outputVisit=0;
  function navigate(id:string) {
    if(id!==page() && (id==="output" || page()==="output")) ++outputVisit;
    if(page()==="sources" && id!=="sources") m.endBatchReadback();
    // The arrangement and mixer are two views of the same transport.
    if(id!=="mix" && id!=="arrange") { m.stop(); m.timelineView.set(null); }
    page.set(id);
  }
  function choose(id:string) {
    m.selected.set(id);
    panel.set(true);
  }
  const statusProblem=()=>m.problem() || m.missingStemProblem();
  const status=()=>statusProblem() || (m.pending()?"Đang đồng bộ…":
    m.offline() && m.fullExportReadback()==="uncertain"?"Chưa xác nhận được bản WAV. Nhấn Đồng bộ để kiểm tra.":
    m.running()?
    (m.rangeBusy()?"Đang xuất đoạn WAV từ bản nghe thử…":m.measuring()?"Đang đo LUFS và true peak của bản xuất…":
      m.state()?.job.kind==="export"?"Đang xuất WAV…":"Đang dựng bản nghe thử…"):
    m.fullExportReadback()==="found"?"Có bản WAV mới trong dự án. Mở Bản xuất để xem.":
    m.fullExportReadback()==="checking"?"Mất phản hồi. Đang kiểm tra bản xuất WAV…":
    m.fullExportReadback()==="uncertain"?"Chưa xác nhận được bản WAV. Kiểm tra Bản xuất trước khi thử lại.":
    m.empty()?"Cần ít nhất một kênh để dựng thử hoặc xuất WAV.":
    m.state()?.job.kind==="export-range" && m.state()?.job.state==="done"?
      (m.rangeResult()?"Đã xuất đoạn bản phối · "+savedRange(m):"Chưa xác minh được tệp WAV của đoạn này."):
    m.exportPath()?"Đã xuất WAV · 48 kHz / 24-bit":
    m.preview()?"Bản nghe thử khớp với thiết lập đang mở.":"Sau khi chỉnh kênh, nhấn Dựng thử rồi Phát để nghe.");
  return <Window id="main" title="Stillmix" defaultSize={{width:1192,height:776}} minSize={{width:1024,height:660}}>
    <View style={{flex:1,backgroundColor:"#111216"}}>
      <View style={{...row,height:55,paddingHorizontal:14,gap:10,backgroundColor:"#17181c",borderBottomWidth:1,borderColor:edge}}>
        <View style={{...row,gap:7}}>
          <Mark name="logo" color={accent} size={25}/>
          <Text style={{fontSize:18,fontWeight:690,color:ink,letterSpacing:-.6}}>Stillmix</Text>
        </View>
        <View style={{width:1,height:26,backgroundColor:"#38393e"}}/>
        <View style={{flex:1,minWidth:86,gap:2}} onLayout={e=>compact.set(e.bounds.size.width<139)}>
          <Text role="header" testID="heading" style={{fontSize:15,fontWeight:620,color:ink,numberOfLines:1}}>
            {m.project()?.name||"Dự án"}
          </Text>
          <Text style={{...number,color:soft,fontSize:11,numberOfLines:1}}>
            {(compact()?"48 kHz":"48 kHz  /  24-bit")+"  ·     r"+(m.state()?.revision??"…")}
          </Text>
        </View>
        <View style={{...row,gap:1}}>
          <Each of={pages}>{x=><Nav id={x().id} title={x().title} active={page()===x().id} open={()=>navigate(x().id)}/>}</Each>
        </View>
        <View style={{flex:1}}/>
        <View style={{...row,justifyContent:"flex-end",width:294,gap:9}}>
          <If when={editing()}>
            <HistoryControls m={m} active={editing}/>
            <Action id="preview" title={m.preview()?"Dựng lại":"Dựng thử"} icon="refresh" disabled={!m.canRender()}
              run={()=>{m.stop();void m.run("preview");}}/>
          </If>
          <If when={editing() || page()==="output"}>
            <View style={{alignItems:"stretch",gap:1}}>
              <Action id="export" title="Xuất WAV" icon="output" primary
                hint={exportHint()}
                disabled={!m.canExport()} run={()=>{void m.run("export");}}/>
              <If when={exportKeepsSolo()}>
                <Text testID="export-solo-cue" accessibilityElementsHidden
                  style={{textAlign:"center",color:accent,fontSize:11,lineHeight:13}}>
                  {exportNoRoutes()?"Solo · 0 kênh mix":"WAV giữ Solo"}
                </Text>
              </If>
              <If when={!exportKeepsSolo() && exportNoRoutes()}>
                <Text testID="export-route-cue" accessibilityElementsHidden
                  style={{textAlign:"center",color:accent,fontSize:11,lineHeight:13}}>0 kênh vào mix</Text>
              </If>
            </View>
          </If>
        </View>
      </View>
      <If when={workspace()}><Transport m={m} panel={panel()} toggle={()=>panel.set(!panel())}/></If>
      <View style={{flexDirection:"row",flex:1}}>
        <View style={{flex:1,padding:workspace()?0:16}}>
          <If when={pages.some(x=>x.id===page()) && !m.project()}>
            <View style={{flex:1,justifyContent:"center",alignItems:"center",gap:14}}>
              <Text style={{color:soft,fontSize:15}}>{m.pending()?"Đang mở dự án…":"Không kết nối được với dự án."}</Text>
              <If when={!m.pending()}><Action id="retry" title="Thử lại" icon="refresh" run={()=>{void m.run("state");}}/></If>
            </View>
          </If>
          <If when={m.empty() && (editing() || page()==="output")}>
            <EmptyWorkspace m={m} open={()=>navigate("sources")}/>
          </If>
          <If when={page()==="arrange" && m.tracks().length>0}>
            <Arrangement m={m} sourcePeaks={m.sourcePeaks()} snap={snap()} toggleSnap={()=>snap.set(!snap())} panel={panel()} choose={choose} add={()=>navigate("sources")} mixer={()=>navigate("mix")}/>
          </If>
          <If when={page()==="mix" && m.tracks().length>0}><Mixer m={m} choose={choose}/></If>
          <If when={page()==="sources" && !!m.project()}>
            <Sources m={m} back={()=>navigate("mix")} arrange={()=>navigate("arrange")}/>
          </If>
          <If when={page()==="output" && m.tracks().length>0}><Output m={m} visit={()=>outputVisit} active={()=>page()==="output"}/></If>
          <Each of={projectDocuments}>{d=><If when={page()===d().id}><Document id={d().id}/></If>}</Each>
        </View>
        <If when={!!m.project() && (workspace()?panel():page()==="output" || m.empty())}>
          <View testID="side-panel" style={{width:246,borderLeftWidth:1,borderColor:edge,backgroundColor:"#1b1c21"}}>
            <If when={workspace() && !!m.current()}>
              <InspectorHeading m={m} scope={page()}/>
              <Scroll testID="inspector-scroll" style={{flex:1}} contentStyle={{paddingBottom:14}}>
                <Inspector m={m} t={m.current()!} scope={page()}/>
                <If when={page()==="arrange"}>
                  <SelectionInfo m={m} t={m.current()!}/>
                  <If when={m.current()?.instrument==="wav" && m.state()?.sourcePeaksAvailable===true}>
                    <View style={{paddingHorizontal:15,gap:5}}>
                      <Action id="load-source-peaks" title={m.peaksBusy()?"Đang đọc…":"Đọc dạng sóng nguồn"}
                        disabled={m.locked() || m.peaksBusy() || m.sourcePeaksOutside() || !!m.current()?.mute ||
                          (m.tracks().some(t=>t.solo) && !m.current()?.solo)}
                        run={()=>{void m.loadSourcePeaks();}}/>
                      <If when={m.sourcePeaksOutside()}>
                        <Text testID="source-peaks-outside" style={{color:soft,fontSize:11}}>
                          Đưa clip vào bản phối để đọc dạng sóng.
                        </Text>
                      </If>
                      <If when={sourcePeaksRoutingNote()}>
                        <Text testID="source-peaks-routing" accessibilityLiveRegion="polite"
                          style={{color:soft,fontSize:11,lineHeight:16}}>{sourcePeaksRoutingNote()}</Text>
                      </If>
                      <If when={m.sourcePeaksNote()}>
                        <Text testID="source-peaks-note" accessibilityLiveRegion="polite"
                          style={{color:soft,fontSize:11}}>{m.sourcePeaksNote()}</Text>
                      </If>
                    </View>
                  </If>
                </If>
              </Scroll>
            </If>
            <Master m={m} scope={page()}/>
          </View>
        </If>
      </View>
      <View style={{...row,gap:8,height:38,paddingHorizontal:12,borderTopWidth:1,borderColor:edge,backgroundColor:"#17181c"}}>
        <View style={{width:7,height:7,borderRadius:4,backgroundColor:statusProblem()?"#ff8172":m.locked()?accent:green}}/>
        <Text testID="status" accessibilityLiveRegion="polite"
          style={{color:statusProblem()?"#ffab9d":soft,fontSize:12,flex:1,numberOfLines:2,userSelect:"text"}}>{status()}</Text>
        <If when={(!!m.exportPath() || !!m.rangeResult()) && page()!=="output"}>
          <Action title="Xem tệp" id="view-output" run={()=>navigate("output")}/>
        </If>
        <Action title="Đồng bộ" id="refresh" icon="refresh" hiddenLabel={!m.needsPlaybackSync() && !m.offline()} disabled={m.pending()} run={()=>{void m.run("state");}}/>
        <View style={{height:16,width:1,backgroundColor:edge}}/>
        <Each of={projectDocuments}>{x=><Nav id={x().id} title={x().title} minor active={page()===x().id} open={()=>navigate(x().id)}/>}</Each>
      </View>
    </View>
  </Window>;
}
mount(App);
