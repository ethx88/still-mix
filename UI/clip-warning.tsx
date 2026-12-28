import { Text, View, computed, signal } from "nsh";
import { Action, accent, row, soft } from "./controls";
import { barFrame } from "./arrangement-geometry";
import type { Project, Report, Session } from "./session";

type Tail={id:string;name:string;frames:number;movable:boolean};
const rate=48_000;
const whole=(x:unknown):x is number=>typeof x==="number" && Number.isSafeInteger(x) && x>=0;

// Only placement beyond the arrangement matters here. trimmedFrames also
// includes material the user deliberately excluded, so it cannot tell us this.
// Keep everything on the 48 kHz project clock, including converted sources.
export function clipTails(project:Project,report:Report):Tail[] {
  const rows:Tail[]=[];
  if(report.sampleRate!==rate || !whole(report.frames) || !report.frames ||
    Math.abs(report.frames-rate*240*project.bars/project.bpm)>.5) return rows;
  const solo=project.tracks.some(t=>t.solo);
  for(const t of project.tracks) {
    if(t.instrument!=="wav" || t.mute || (solo && !t.solo)) continue;
    const r=report.tracks.find(x=>x.id===t.id);
    if(r?.active!==true || (r.sourceSampleRate && r.sourceSampleRate!==rate && !whole(r.convertedFrames))) continue;
    const start=t.startFrame??0, first=t.trimInFrame??0, last=t.trimOutFrame??0;
    // Ignore a report that does not describe the current saved edit. Draft
    // fields in the trim inspector do not change the rendered span.
    if(start!==(r.startFrame??0) || first!==(r.trimInFrame??0) || last!==(r.trimOutFrame??0)) continue;
    const end=r.convertedFrames??r.sourceFrames;
    const placed=r.placedFrames??(whole(r.paddedFrames)?report.frames-r.paddedFrames:null);
    if(!whole(end) || !whole(placed) || !placed || start+placed!==report.frames) continue;
    const length=Math.max(0,Math.min(end,last||end)-first);
    if(placed<length) rows.push({id:t.id,name:t.name,frames:length-placed,movable:start>0});
  }
  return rows;
}

// Metadata is an optional, ordered snapshot, not a partial render report.
// Reject the whole estimate if it disagrees with the active project. The WAV
// can exceed the song length or the trim control's 180 s limit: its ceiling
// here is a 32-bit RIFF chunk at 16-bit mono and the lowest supported rate.
const maxSource=Math.ceil(Math.floor(0xffffffff/2)*rate/44_100);
export function estimatedTails(project:Project,raw:unknown):Tail[] {
  if(!Array.isArray(raw) || !raw.length || raw.length>project.tracks.length) return [];
  const rows:Tail[]=[], solo=project.tracks.some(t=>t.solo);
  const song=Math.round(rate*240*project.bars/project.bpm);
  let previous=-1;
  for(const value of raw) {
    if(!value || typeof value.id!=="string" || !whole(value.frames) || !value.frames) return [];
    const index=project.tracks.findIndex(t=>t.id===value.id);
    if(index<=previous) return []; // Unknown ID, repeated ID or stale order.
    previous=index;
    const t=project.tracks[index];
    if(t.instrument!=="wav" || t.mute || (solo && !t.solo)) return [];
    const start=t.startFrame??0, remaining=song-start;
    const longest=(t.trimOutFrame||maxSource)-(t.trimInFrame??0);
    if(remaining<=0 || value.frames>longest-remaining) return [];
    rows.push({id:t.id,name:t.name,frames:value.frames,movable:start>0});
  }
  return rows;
}

// An empty saved cut is not the same as a silent peak or a partial tail.
// The bridge supplies the converted length on the 48 kHz project clock,
// including after a render. Unknown or contradictory snapshots are not advice.
export function emptyTrims(project:Project,raw:unknown) {
  if(!Array.isArray(raw) || !raw.length || raw.length>project.tracks.length) return [];
  const rows:{id:string;name:string;number:number}[]=[];
  const total=barFrame(project,project.bars), solo=project.tracks.some(t=>t.solo);
  let last=-1;
  for(const item of raw) {
    if(!item || typeof item.id!=="string" || !whole(item.sourceFrames48) || !item.sourceFrames48) return [];
    const index=project.tracks.findIndex(t=>t.id===item.id);
    if(index<=last) return []; // Missing, repeated or out of project order.
    last=index;
    const t=project.tracks[index], start=t.startFrame??0, first=t.trimInFrame??0;
    if(t.instrument!=="wav" || t.mute || (solo && !t.solo) || !whole(start) || start>=total ||
       !whole(first) || first>180*rate || first<item.sourceFrames48) return [];
    rows.push({id:t.id,name:t.name,number:index+1});
  }
  return rows;
}

// Placement alone can establish that no retained frame is inside the
// project's half-open [0,total) interval. No source/report is required and
// this is not a statement that the WAV exists, has audio or has a known length.
export function outsideClips(project:Project) {
  const rows:{id:string;name:string;number:number}[]=[];
  if(!project || !whole(project.bars) || project.bars<1 || project.bars>64 ||
     !whole(project.bpm) || project.bpm<60 || project.bpm>200 ||
     !Array.isArray(project.tracks) || project.tracks.length>16 ||
     project.tracks.some(t=>!t || typeof t.id!=="string" || !/^[A-Za-z0-9_-]{1,64}$/.test(t.id) || t.id==="master" ||
       typeof t.name!=="string" || !t.name.trim() || Array.from(t.name).length>96 ||
       typeof t.mute!=="boolean" || typeof t.solo!=="boolean" ||
       (t.instrument==="wav" && t.startFrame!==undefined &&
         (!whole(t.startFrame) || t.startFrame>64*4*rate-1))) ||
     new Set(project.tracks.map(t=>t.id)).size!==project.tracks.length) return rows;
  const total=barFrame(project,project.bars), solo=project.tracks.some(t=>t.solo);
  if(!whole(total) || !total) return rows;
  project.tracks.forEach((t,index)=>{
    const start=t.startFrame??0;
    if(t.instrument==="wav" && !t.mute && (!solo || t.solo) && whole(start) && start>=total)
      rows.push({id:t.id,name:t.name,number:index+1});
  });
  return rows;
}

function lengthText(frames:number,spoken=false) {
  if(frames<48) return spoken?"dưới 1 mili giây":"<1 ms";
  const ms=frames<rate;
  const n=Number((frames/(ms?48:rate)).toFixed(ms?2:3));
  return String(n).replace(".",",")+(ms?(spoken?" mili giây":" ms"):(spoken?" giây":" s"));
}

export function ClipWarning(p:{m:Session;includeOutside?:boolean}) {
  const m=p.m, expanded=signal(false);
  const notice=computed(()=>{
    const s=m.state();
    if(!s || m.locked()) return null;
    // A current report is authoritative, even when no tracks overflow.
    // Otherwise use only metadata from the same confirmed state response.
    if(s.report && m.currentBounce()) return {estimated:false,rows:clipTails(s.project,s.report)};
    return {estimated:true,rows:estimatedTails(s.project,s.preflightTails)};
  });
  const tails=()=>notice()?.rows??[];
  const empty=computed(()=>{
    const s=m.state();
    if(!s || m.locked() || m.problem() || s.job.state==="error") return [];
    return emptyTrims(s.project,s.preflightEmptyTrims).filter(t=>!tails().some(r=>r.id===t.id));
  });
  // Output has no channel lanes or selected clip inspector. Keep its separate
  // placement advisory local to this view; editor notices remain as before.
  const outside=computed(()=>{
    const s=m.state();
    return p.includeOutside && s && !m.locked() && !m.problem() && s.job.state!=="error"?outsideClips(s.project):[];
  });
  const outsideTitle=(spoken=false)=>{
    const labels=outside().map(t=>{
      const chars=Array.from(t.name);
      const name=!spoken && chars.length>24?chars.slice(0,23).join("")+"…":t.name;
      return "Kênh "+t.number+" · "+name;
    });
    return labels.length?labels.join("; ")+": Vị trí bắt đầu clip WAV ở hoặc sau cuối bản phối.":"";
  };
  const emptyTitle=(spoken=false)=>{
    const rows=empty(), first=rows[0];
    if(!first) return "";
    // Project order disambiguates duplicate track names. Keep the visual
    // title short; screen readers still get the entire single-track name.
    let who="Kênh "+rows.map(t=>t.number).join(", ");
    if(rows.length===1) {
      const chars=Array.from(first.name);
      who+=" · "+(!spoken && chars.length>24?chars.slice(0,23).join("")+"…":first.name);
    }
    return who+": Điểm bắt đầu cắt đã tới hoặc vượt cuối WAV.";
  };
  const emptyAdvice=()=>{
    const rows=empty(), first=rows[0];
    if(!first) return "";
    if(rows.length>1) return "Chọn từng kênh nêu trên ở Dòng thời gian rồi mở Cắt clip.";
    return m.current()?.id===first.id?"Mở Cắt clip để sửa hoặc chọn Bỏ cắt.":
      "Chọn kênh "+first.number+" trên Dòng thời gian rồi mở Cắt clip.";
  };
  function tailName(t:Tail,spoken=false) {
    const tracks=m.state()?.project.tracks??[];
    const index=tracks.findIndex(track=>track.id===t.id);
    if(index<0 || !tracks.some((track,i)=>i!==index && track.name===t.name)) return t.name;
    const chars=Array.from(t.name);
    const name=!spoken && chars.length>24?chars.slice(0,23).join("")+"…":t.name;
    return "Kênh "+(index+1)+" · "+name;
  }
  const prefix=()=>notice()?.estimated?"Ước tính trước khi dựng · ":"";
  const title=(spoken=false)=>{
    const rows=tails(), first=rows[0];
    if(!first) return "";
    return prefix()+(rows.length===1?tailName(first,spoken)+": "+lengthText(first.frames,spoken)+" cuối clip nằm ngoài bản phối.":
      rows.length+" clip WAV có phần cuối nằm ngoài bản phối.");
  };
  const advice=()=>tails().some(t=>t.movable)?
    "Có thể thêm ô nhịp hoặc đưa clip vào sớm hơn.":"Có thể thêm ô nhịp để giữ trọn phần đã chọn.";
  return <If when={outside().length>0 || empty().length>0 || tails().length>0}>
    <View style={{gap:6,borderRadius:9,backgroundColor:"#30251f",paddingHorizontal:12,paddingVertical:8}}>
      <If when={outside().length>0}>
        <View style={{gap:3}}>
          <Text testID="outside-clip-warning" accessibilityLiveRegion="polite" accessibilityLabel={outsideTitle(true)}
            style={{fontSize:13,lineHeight:17,fontWeight:620,color:accent}}>{outsideTitle()}</Text>
          <Text testID="outside-clip-advice" accessibilityLiveRegion="polite" style={{fontSize:12,lineHeight:16,color:soft}}>
            Các vị trí này nằm ngoài khoảng WAV toàn bài. Ở Dòng thời gian, chỉnh Vị trí hoặc tăng số ô nhịp nếu muốn đưa clip vào bản phối.
          </Text>
        </View>
      </If>
      <If when={empty().length>0}>
        <View style={{gap:3}}>
          <Text testID="empty-trim-warning" accessibilityLiveRegion="polite" accessibilityLabel={emptyTitle(true)}
            style={{fontSize:13,lineHeight:17,fontWeight:620,color:accent}}>{emptyTitle()}</Text>
          <Text testID="empty-trim-advice" accessibilityLiveRegion="polite" style={{fontSize:12,lineHeight:16,color:soft}}>
            {emptyAdvice()}
          </Text>
        </View>
      </If>
      <If when={tails().length>0}>
        <View style={{...row,gap:10}}>
          <View style={{flex:1,gap:3}}>
            <Text testID="clip-warning" accessibilityLiveRegion="polite" accessibilityLabel={title(true)}
              style={{fontSize:13,lineHeight:17,fontWeight:620,color:accent}}>{title()}</Text>
            <Text testID="clip-advice" style={{fontSize:12,lineHeight:16,color:soft}}>{advice()}</Text>
          </View>
          <If when={tails().length>1}>
            <Action id="clip-details" title={expanded()?"Thu gọn":"Xem từng clip"} selected={expanded()}
              run={()=>expanded.set(!expanded())}/>
          </If>
        </View>
        <If when={tails().length>1 && expanded()}>
          <Each of={tails()} key={item=>item.id}>{item=>
            <Text testID={"clip-tail-"+item().id}
              accessibilityLabel={prefix()+tailName(item(),true)+": "+lengthText(item().frames,true)+" cuối clip nằm ngoài bản phối."}
              style={{fontSize:13,lineHeight:17,color:accent}}>
              {tailName(item())+" · "+lengthText(item().frames)}
            </Text>
          }</Each>
        </If>
      </If>
    </View>
  </If>;
}
