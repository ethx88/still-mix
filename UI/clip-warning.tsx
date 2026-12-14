import { Text, View, computed, signal } from "nsh";
import { Action, accent, row, soft } from "./controls";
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

function lengthText(frames:number,spoken=false) {
  if(frames<48) return spoken?"dưới 1 mili giây":"<1 ms";
  const ms=frames<rate;
  const n=Number((frames/(ms?48:rate)).toFixed(ms?2:3));
  return String(n).replace(".",",")+(ms?(spoken?" mili giây":" ms"):(spoken?" giây":" s"));
}

export function ClipWarning(p:{m:Session}) {
  const m=p.m, expanded=signal(false);
  const tails=computed(()=>{
    const s=m.state();
    // Reuse the session's current revision/preview identity, not a cached
    // warning from an earlier render. No PCM read or zoom is requested here.
    if(!s?.report || !m.currentBounce()) return [];
    return clipTails(s.project,s.report);
  });
  const title=(spoken=false)=>{
    const rows=tails(), first=rows[0];
    if(!first) return "";
    return rows.length===1?first.name+": "+lengthText(first.frames,spoken)+" cuối clip nằm ngoài bản phối.":
      rows.length+" clip WAV có phần cuối nằm ngoài bản phối.";
  };
  const advice=()=>tails().some(t=>t.movable)?
    "Có thể thêm ô nhịp hoặc đưa clip vào sớm hơn.":"Có thể thêm ô nhịp để giữ trọn phần đã chọn.";
  return <If when={tails().length>0}>
    <View style={{gap:6,borderRadius:9,backgroundColor:"#30251f",paddingHorizontal:12,paddingVertical:8}}>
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
            accessibilityLabel={item().name+": "+lengthText(item().frames,true)+" cuối clip nằm ngoài bản phối."}
            style={{fontSize:13,lineHeight:17,color:accent}}>
            {item().name+" · "+lengthText(item().frames)}
          </Text>
        }</Each>
      </If>
    </View>
  </If>;
}
