import { AudioPlayer, Clipboard, cleanup, computed, signal } from "nsh";
import { bridgePort, bridgeToken } from "./connection";
import { mixHistory, sameRevisionProjectChanged, type MixCommand } from "./history";
import { waveZoom } from "./wave";
import type { TimeView } from "./arrangement-view";
import { barFrame, clipSpan } from "./arrangement-geometry";
import { sourceDisplay } from "./clip-wave";

export type Track = {
  id:string; name:string; instrument:string; gainDb:number; pan:number;
  mute:boolean; solo:boolean; lowDb:number; highDb:number; send:number; file?:string; startFrame?:number;
  fadeInFrames?:number; fadeOutFrames?:number; trimInFrame?:number; trimOutFrame?:number;
};
export type Project = { name:string; bpm:number; bars:number; masterDb:number; masterComp?:boolean; tracks:Track[] };
type TrimDraft = {baseIn:number; baseOut:number; unit?:"seconds"|"samples"; inText?:string; outText?:string};
export type Report = {
  frames:number; duration:number; sampleRate:number; channels:number; bits:number;
  peakDb:number|null; peaks:number[]; overSamples:number; clippedSamples:number; reductionDb:number; masterCompReductionDb?:number;
  tracks:{id:string; peakDb:number|null; active?:boolean; sourceFrames?:number;
    sourceSampleRate?:number; convertedFrames?:number; startFrame?:number;
    trimInFrame?:number; trimOutFrame?:number; fadeInFrames?:number; fadeOutFrames?:number;
    placedFrames?:number; paddedFrames?:number}[];
};
export type SourcePeaks = {id:string;frames:number;bins:number[]};
export type SampleSpan={firstSample:number;endSample:number;total:number;revision:number;previewId:string};
export type BarSpan={fromBar:number;throughBar:number;revision:number;previewId:string;bars:number;bpm:number};
type RangeRequest={previewId:string;startFrame:number;endFrame:number};
type State = {
  revision:number; project:Project; inputs:string[];
  job:{state:"idle"|"running"|"done"|"error"; kind:"preview"|"export"|"measure"|"export-range"|null; message:string;
    code?:"missing-wav-source"};
  previewUrl:string|null; exportPath:string|null; report:Report|null;
  rangeExportAvailable?:boolean; rangePreviewId?:string|null;
  rangeExport?:(RangeRequest & {path:string})|null;
  preflightEmptyTrims?:{id:string;sourceFrames48:number}[];
  preflightTails?:{id:string;frames:number}[];
  sourcePeaksAvailable?:boolean; sourcePeaks?:SourcePeaks;
  measurementAvailable?:boolean; exportId?:string|null;
  measurement?:{exportId:string;integratedLufs:number|null;truePeakDbtp:number|null}|null;
};
const origin = "http://127.0.0.1:" + bridgePort;

function errorText(error:unknown) {
  return String(error instanceof Error ? error.message : error)
    .split(bridgeToken).join("…").replace(/https?:\/\/\S+/g,"…").slice(0,260);
}

function missingStemJob(job:State["job"]|undefined) {
  return job?.state==="error" && (job.kind==="preview" || job.kind==="export") && job.code==="missing-wav-source";
}

const playbackSyncWarning="Chưa xác minh được bản nghe thử. Nhấn Đồng bộ, rồi nhấn Phát nếu nút này đã bật.";
const checkingMix="Chưa xác nhận được lần lưu. Đang đồng bộ dự án…";
const unverifiedMix="Chưa xác nhận được lần lưu. Nhấn Đồng bộ trước khi chỉnh tiếp.";
const checkedMix="Đã đồng bộ. Kiểm tra thiết lập hiện tại trước khi chỉnh tiếp.";
const unchangedMix="Đã đồng bộ. Thiết lập chưa thay đổi.";
class MixRejected extends Error {}
const uncertainRange="Chưa xác nhận được đoạn đã xuất hay chưa. Kiểm tra Exports/ trước khi xuất lại.";
class RangeRejected extends Error {}
const uncertainBatch="Chưa xác nhận được kết quả nhập. Nhấn Làm mới để kiểm tra.";
class BatchValidation extends Error {}
// A known HTTP rejection is not a lost acknowledgement.
class BatchResponseFailure extends Error {}
class ExportResponseFailure extends Error {}
type ExportArtifact={id:string;path:string};
type ExportReadback={
  revision:number; project:string; previewUrl:string|null; previewId:string|null;
  previous:ExportArtifact|null; found?:ExportArtifact;
};
type BatchReadback={ revision:number; name:string; anchors:{id:string;instrument:string;file?:string}[]; names:string[] };
class BatchWavRejected extends Error {
  constructor(readonly filename:string) { super(); }
}
function listedWavName(n:unknown):n is string {
  return typeof n==="string" && Array.from(n).length<=180 &&
    !n.startsWith(".") && /\.wav$/i.test(n) && !!n.slice(0,-4).trim() &&
    !/[\/\\:\p{C}\p{Zl}\p{Zp}]/u.test(n) && !n.includes(bridgeToken);
}
class Conflict extends Error {
  staleRange=false;
  staleExport=false;
  batchSource=false;
}
// An old export ID can also mean a newer master exists. Keep the bridge's
// advice only when refresh revoked this completed job's own receipt.
function revokedMaster(before:State,next:State,id:string) {
  return before.exportId===id && before.revision===next.revision &&
    before.job.state==="done" && before.job.message==="" &&
    (before.job.kind==="export" && before.measurement===null ||
     before.job.kind==="measure" && before.measurement?.exportId===id) &&
    next.job.kind===before.job.kind && next.job.state==="error" &&
    next.job.message==="Bản xuất đã thay đổi. Hãy xuất lại trước khi đo." &&
    next.measurementAvailable===true && next.measurement===null && next.exportId===null && next.exportPath===null &&
    next.previewUrl===before.previewUrl && next.rangePreviewId===before.rangePreviewId &&
    Array.isArray(next.inputs) && JSON.stringify(next.project)===JSON.stringify(before.project) &&
    !!next.report && JSON.stringify(next.report)===JSON.stringify(before.report);
}
// A failed import can involve an existing stem, not necessarily a chosen one.
// Only the refreshed list can establish that a particular basename is absent.
function batchSnapshot(s:State) {
  return Number.isSafeInteger(s.revision) && s.revision>=0 &&
    typeof s.project.name==="string" && Number.isInteger(s.project.bpm) &&
    Number.isInteger(s.project.bars) && Number.isFinite(s.project.masterDb) &&
    Array.isArray(s.project.tracks) && s.project.tracks.length<=16 &&
    s.project.tracks.every(t=>t && typeof t.id==="string" && typeof t.instrument==="string" &&
      (t.instrument!=="wav" || typeof t.file==="string")) &&
    Array.isArray(s.inputs) && s.inputs.length<=256 && new Set(s.inputs).size===s.inputs.length &&
    s.inputs.every(listedWavName);
}
function batchReadback(before:State|null,names:unknown):BatchReadback|null {
  if(!before || !batchSnapshot(before) || !Array.isArray(names) || !names.length || names.length>16 ||
     new Set(names).size!==names.length || !names.every(n=>listedWavName(n) && before.inputs.includes(n) &&
     !before.project.tracks.some(t=>t.file==="Inputs/"+n))) return null;
  return {revision:before.revision,name:before.project.name,
    anchors:before.project.tracks.map(({id,instrument,file})=>({id,instrument,file})),names:[...names]};
}
const sameChannel=(a:Pick<Track,"id"|"instrument"|"file">,b:Pick<Track,"id"|"instrument"|"file">)=>
  a.id===b.id && a.instrument===b.instrument && a.file===b.file;
function exportArtifact(s:State):ExportArtifact|null|undefined {
  if(s.exportId===null && s.exportPath===null) return null;
  const path=s.exportPath, id=s.exportId;
  if(typeof id!=="string" || !/^[a-f0-9]{32}$/.test(id) || typeof path!=="string" ||
     !path.startsWith("/") || /[\\\p{C}]/u.test(path) || path.includes(bridgeToken) ||
     !new RegExp("/Exports/Stillmix-export-r"+s.revision+"-[a-f0-9]{12}\\.wav$").test(path)) return undefined;
  return {id,path};
}
const exportFolder=(path:string)=>path.slice(0,path.lastIndexOf("/"));
function exportReadback(s:State|null):ExportReadback|null {
  if(!s || !batchSnapshot(s) || s.rangeExportAvailable!==true ||
     (s.previewUrl===null ? s.rangePreviewId!==null :
       typeof s.previewUrl!=="string" || typeof s.rangePreviewId!=="string" || !/^[a-f0-9]{32}$/.test(s.rangePreviewId))) return null;
  const previous=exportArtifact(s);
  if(previous===undefined) return null;
  return {revision:s.revision,project:JSON.stringify(s.project),previewUrl:s.previewUrl,previewId:s.rangePreviewId??null,previous};
}
async function request(path:string, body?:object):Promise<State> {
  const response = await fetch(origin+"/api/"+path,{
    method:body ? "POST" : "GET",
    headers:{"X-Stillmix":bridgeToken, "Content-Type":"application/json"},
    ...(body && {body:JSON.stringify(body)}),
    signal:AbortSignal.timeout(12000)
  });
  if(response.status===409) {
    const conflict=new Conflict("Dự án đã thay đổi hoặc đang bận. Kiểm tra rồi thử lại.");
    if(path==="export-range" || path==="import-batch" || path==="measure") {
      // A busy job can finish and lose its preview before our refresh.
      // Require the current bridge's exact rejection too. Never display
      // the response body; unfamiliar/legacy messages stay generic.
      try {
        const detail=await response.json() as {error?:unknown};
        conflict.staleRange=path==="export-range" && detail?.error==="Hãy chọn bản nghe thử hiện tại trước khi xuất đoạn.";
        conflict.staleExport=path==="measure" && detail?.error==="Hãy chọn bản xuất mới nhất của phiên hiện tại." &&
          Object.keys(detail).length===1;
        conflict.batchSource=path==="import-batch" &&
          detail?.error==="Tệp nguồn đã thay đổi. Hãy kiểm tra lại trước khi lưu." && Object.keys(detail).length===1;
      } catch { /* Still refresh once even if the 409 has no JSON body. */ }
    }
    throw conflict;
  }
  if(path==="export-range" && [400,401,403,404,413].includes(response.status))
    throw new RangeRejected("Yêu cầu xuất đoạn bị từ chối. Kiểm tra lại trước khi thử.");
  if(path==="import-batch" && !response.ok && response.status!==400) throw new BatchResponseFailure();
  let data:State & {error?:string;code?:unknown;filename?:unknown};
  try { data=await response.json(); }
  catch(e) {
    if(path==="import-batch" && !response.ok) throw new BatchResponseFailure();
    if(path==="export" && !response.ok) throw new ExportResponseFailure("Không xuất được WAV.");
    throw e;
  }
  // Preserve ordinary local WAV validation hints, never show paths, URLs
  // or transport/server details as evidence about a chosen file.
  if(path==="import-batch" && response.status===400) {
    if(data?.code==="invalid-import-wav") {
      const names=(body as {names?:unknown}|undefined)?.names;
      if(Object.keys(data).length===3 && typeof data.error==="string" &&
         listedWavName(data.filename) && Array.isArray(names) && names.includes(data.filename))
        throw new BatchWavRejected(data.filename);
      throw new BatchValidation("Không thể thêm nhóm WAV. Kiểm tra lại lựa chọn.");
    }
    const detail=typeof data?.error==="string"?data.error:"";
    throw new BatchValidation(detail && !/[\/\\\r\n]/.test(detail.replace("RIFF/WAVE",""))?
      detail:"Không thể thêm nhóm WAV. Kiểm tra lại lựa chọn.");
  }
  if (!response.ok) {
    if(path==="export") throw new ExportResponseFailure(data?.error || "Không xuất được WAV.");
    if(path==="mix" && [400,401,403,404,413].includes(response.status))
      throw new MixRejected(data?.error || "Không thể lưu thay đổi.");
    throw new Error(data.error || "Không thể lưu thay đổi.");
  }
  if (!data.project || !Number.isInteger(data.revision) || !data.job) throw new Error("Dữ liệu phiên không hợp lệ.");
  if (data.previewUrl && !data.previewUrl.startsWith(origin+"/media/")) throw new Error("Nguồn nghe thử không hợp lệ.");
  return data;
}

// Single writer: a completed gesture produces exactly one revisioned command.
// A conflict refreshes from disk, never replays the edit over a concurrent MCP edit.
export function session() {
  const state=signal<State|null>(null), pending=signal(false), offline=signal(false);
  // The last confirmed state is not a current receipt while a mix reply is unverified.
  const mixReadback=signal<State|null>(null);
  const playSyncRequired=signal(false);
  const needsPlaybackSync=()=>offline() && playSyncRequired();
  const batchSourceChanged=signal(false), batchInvalidWav=signal<string|null>(null);
  const batchPresent=signal(false), batchReadbackBlocked=signal(false);
  let awaitingBatch:BatchReadback|null=null, batchReadbackEpoch=0;
  const fullExportReadback=signal<"checking"|"uncertain"|"found"|null>(null);
  let awaitingFullExport:ExportReadback|null=null;
  function clearFullExportReadback() {
    awaitingFullExport=null;
    fullExportReadback.set(null);
  }
  function clearBatchReadback() {
    awaitingBatch=null;
    batchPresent.set(false);
    batchReadbackBlocked.set(false);
  }
  const dismissBatchPresent=()=>{if(batchPresent()) clearBatchReadback();};
  function endBatchReadback() {
    // Canceling the picker stops observation, not the submitted transaction.
    // If a read was blocked, require a normal refresh before the next write.
    if(batchReadbackBlocked()) {
      ++serial;
      clearTimeout(timer);
      offline.set(true);
    }
    ++batchReadbackEpoch;
    clearBatchReadback();
  }
  const problem=signal(""), selected=signal("");
  const copyingPath=signal(false), copyingRangePath=signal(false);
  const copyNotice=signal<{text:string;error:boolean;isCurrent:()=>boolean}|null>(null);
  const copyFeedback=()=>{
    const notice=copyNotice();
    return notice?.isCurrent()?notice:null;
  };
  const rangeCopyNotice=signal<{text:string;error:boolean;isCurrent:()=>boolean}|null>(null);
  const rangeCopyFeedback=()=>{
    const notice=rangeCopyNotice();
    return notice?.isCurrent()?notice:null;
  };
  let copyEpoch=0;
  // Keep only the sample boundaries and scale, never a grant to seek/export.
  // This belongs to the editor session, not a mounted Arrangement or a file.
  const timelineView=signal<TimeView|null>(null);
  const peaksBusy=signal(false), peaksError=signal<{id:string;revision:number;message:string}|null>(null);
  const playing=signal(false), starting=signal(false), position=signal(0), loop=signal(false);
  // Keep unsubmitted text local and isolated per imported clip, including
  // while navigating away from the inspector or resolving a rejected edit.
  const drafts=signal(new Map<string,TrimDraft>());
  const trimDraft=(id:string)=>drafts().get(id);
  function setTrimDraft(id:string,value?:TrimDraft) {
    const next=new Map(drafts());
    if(value) next.set(id,value);
    else next.delete(id);
    drafts.set(next);
  }
  const project=()=>state()?.project;
  // This message belongs to a bridge job, not to a local action or to the
  // app's history of errors. Polling an idle job does not validate WAV bytes.
  const missingStemProblem=()=>{
    const job=state()?.job;
    return !pending() && !offline() && missingStemJob(job) ? errorText(job?.message??"") : "";
  };
  const tracks=()=>project()?.tracks ?? [];
  const empty=()=>!!project() && tracks().length===0;
  const current=()=>tracks().find(t=>t.id===selected()) ?? tracks()[0];
  // Keep the last acknowledged snapshot for readback/history, but never
  // present its render measurements as current while the bridge is offline.
  const report=()=>offline() || mixReadback()?null:state()?.report;
  // The source read only covers samples placed in the song. An off-song
  // request has no useful row and would replace unrelated cached waveforms.
  const sourcePeaksOutside=()=>{
    const p=project(), t=current();
    return !!p && t?.instrument==="wav" && (t.startFrame??0)>=barFrame(p,p.bars);
  };
  const sourcePeaksNote=()=>{
    const error=peaksError();
    return error && error.id===current()?.id && error.revision===state()?.revision?error.message:"";
  };
  const duration=()=>report()?.duration ?? 240*(project()?.bars || 0)/(project()?.bpm || 96);
  const running=()=>state()?.job.state==="running";
  const locked=()=>pending() || running() || offline() || batchReadbackBlocked() || !state();
  const history=mixHistory(), zoom=waveZoom();
  const canUndo=()=>!locked() && !starting() && history.has("undo");
  const canRedo=()=>!locked() && !starting() && history.has("redo");
  const canRender=()=>!locked() && tracks().length>0;
  const canExport=()=>canRender() && fullExportReadback()!=="checking";
  // A cached master path is not a current receipt while the bridge is
  // unavailable or checking whether an unacknowledged export replaced it.
  const exportUnverified=()=>offline() || fullExportReadback()==="checking";
  const exportPath=()=>!exportUnverified()?state()?.exportPath:null;
  const preview=()=>offline() || empty() || mixReadback()?null:state()?.previewUrl;
  // A successful export owns a fresh opaque ID. A path alone (including a
  // legacy bridge's path) must never authorize, or be submitted for, a scan.
  let exportOwner:{id:string;revision:number;path:string}|undefined;
  const currentExportId=()=>{
    const s=state();
    return s && exportOwner &&
      s.exportId===exportOwner.id && s.exportPath===exportOwner.path &&
      s.revision===exportOwner.revision?exportOwner.id:null;
  };
  // Only the current immutable preview can authorize an excerpt. An export
  // path, selected track or rounded time label is never a source or a region.
  let rangeOwner:{id:string;url:string;revision:number}|undefined;
  let issued:(RangeRequest & {path?:string})|undefined;
  // A new excerpt write hides the displayed older receipt until a reply or
  // authenticated state read verifies it again. A lost acknowledgement does
  // not prove a file was absent, nor authorize adopting a different receipt.
  const rangeReadbackPending=signal(false);
  const rangeAckUnknown=signal(false);
  const rangeBusy=()=>running() && state()?.job.kind==="export-range";
  const samePreview=(s:State)=>s.rangeExportAvailable===true && !!rangeOwner &&
    rangeOwner.id===s.rangePreviewId && s.revision===rangeOwner.revision &&
    s.previewUrl===rangeOwner.url && s.report?.frames===barFrame(s.project,s.project.bars);
  const rangeReady=()=>{
    const s=state();
    return !!s && !offline() && zoom.available() && samePreview(s);
  };
  // Retain at most four explicitly read summaries, never PCM. The verified
  // preview owns ALL source identities; replacing one WAV also revokes this
  // preview even when the project revision and file name have not changed.
  const summaries=new Map<string,SourcePeaks>();
  function observeSources(s:State) {
    const row=s.sourcePeaks;
    if(!row || s.sourcePeaksAvailable!==true || !s.report || !samePreview(s)) {
      summaries.clear();
      return;
    }
    if(s.rangePreviewId!==state()?.rangePreviewId) summaries.clear();
    const t=s.project.tracks.find(k=>k.id===row.id);
    const matches=s.report.tracks.filter(r=>r.id===row.id);
    if(!t || matches.length!==1 || matches[0].active!==true || row.frames>40*48_000 ||
       !sourceDisplay(row,t,clipSpan(s.project,t,s.report),false)) {
      summaries.clear();
      return;
    }
    summaries.delete(row.id);
    if(summaries.size>=4) summaries.delete(summaries.keys().next().value!);
    summaries.set(row.id,row);
  }
  // Without an authenticated preview only the selected, current bridge row
  // is eligible for the read-only marker. Selection never initiates I/O.
  const sourcePeaks=(otherId?:string)=>{
    const s=state(), id=otherId??current()?.id;
    if(!s || !id || offline()) return null;
    if(!otherId && s.sourcePeaks?.id===id) return s.sourcePeaks;
    return rangeReady()?summaries.get(id)??null:null;
  };
  // Read-only cue identity: a verified clip may cover the whole mix.
  // The excerpt writer below still rejects the entire render.
  const clipCueTarget=(v:SampleSpan)=>{
    if(!rangeReady() || !rangeOwner) return null;
    const a=v.firstSample, b=v.endSample, total=report()?.frames;
    if(v.previewId!==rangeOwner.id || v.revision!==rangeOwner.revision || v.total!==total ||
       !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || total===undefined ||
       a<0 || b<=a || b>total) return null;
    return {previewId:rangeOwner.id,startFrame:a,endFrame:b};
  };
  const rangeTarget=(v:TimeView|BarSpan|SampleSpan)=>{
    if("firstSample" in v) {
      const target=clipCueTarget(v);
      return target && !(target.startFrame===0 && target.endFrame===v.total)?target:null;
    }
    if(!rangeReady() || !rangeOwner) return null;
    if("fromBar" in v) {
      // Bar numbers are one-based and inclusive. Compute both absolute
      // boundaries independently; never multiply a rounded bar duration.
      const p=project()!, a=v.fromBar, b=v.throughBar;
      if(v.previewId!==rangeOwner.id || v.revision!==rangeOwner.revision || v.bars!==p.bars || v.bpm!==p.bpm ||
         !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a<1 || b<a || b>p.bars ||
         (a===1 && b===p.bars)) return null;
      return {previewId:rangeOwner.id,startFrame:barFrame(p,a-1),endFrame:barFrame(p,b)};
    }
    if(v.total!==report()?.frames ||
       !Number.isSafeInteger(v.first) || !Number.isSafeInteger(v.end) ||
       v.first<0 || v.end>v.total || v.first>=v.end || v.end-v.first!==v.count ||
       v.count>=v.total || v.scale<=1 || Math.round(v.total/v.scale)!==v.count) return null;
    return {previewId:rangeOwner.id,startFrame:v.first,endFrame:v.end};
  };
  const rangeResult=()=>!rangeReadbackPending() && rangeReady() && issued?.path?state()?.rangeExport??null:null;
  // A selectable path is not enough to authorize clipboard handoff. Require
  // the very receipt issued by our own successful range write, not history
  // after an uncertain acknowledgement or a subsequently observed range.
  const rangeCopyArtifact=()=>{
    const s=state(), r=rangeResult();
    if(!s || !r || rangeAckUnknown() || !issued?.path ||
       r.path!==issued.path || r.previewId!==issued.previewId ||
       r.startFrame!==issued.startFrame || r.endFrame!==issued.endFrame ||
       !Number.isSafeInteger(s.revision) || s.revision<0 ||
       !clipCueTarget({firstSample:r.startFrame,endSample:r.endFrame,
         total:s.report?.frames??0,revision:s.revision,previewId:r.previewId}) ||
       (r.startFrame===0 && r.endFrame===s.report?.frames) ||
       !r.path.startsWith("/") || /[\\\p{C}]/u.test(r.path) || r.path.includes(bridgeToken) ||
       r.path.includes("/../") || r.path.includes("/./") || r.path===s.exportPath ||
       !new RegExp("/Exports/Stillmix-range-r"+s.revision+"-"+r.startFrame+"-"+r.endFrame+"-[a-f0-9]{12}\\.wav$").test(r.path)) return null;
    return r;
  };
  function observeRange(s:State,submitted?:RangeRequest) {
    const id=s.rangePreviewId, result=s.rangeExport;
    if(typeof id==="string" && /^[a-f0-9]{32}$/.test(id) && s.previewUrl && id!==rangeOwner?.id)
      rangeOwner={id,url:s.previewUrl,revision:s.revision};
    if(submitted) issued=submitted;
    // A reply can arrive after a pan. Match the original request, not the
    // current viewport. Do not adopt an unrelated file or a later replacement.
    if(!issued) return;
    if(!samePreview(s) || id!==issued.previewId) { issued=undefined; return; }
    const job=s.job.kind==="export-range";
    if(job && s.job.state==="running" && !result && !issued.path) return;
    if(!result || result.previewId!==id || result.startFrame!==issued.startFrame ||
       result.endFrame!==issued.endFrame || typeof result.path!=="string" ||
       !/^\/(?:[^\/\r\n]+\/)*Exports\/[^\/\r\n]+\.wav$/.test(result.path) ||
       result.path.includes("/../") || result.path===s.exportPath ||
       (job && s.job.state!=="done") || (issued.path?issued.path!==result.path:!job)) {
      issued=undefined;
    } else issued={...issued,path:result.path};
  }
  const measureId=()=>!exportUnverified() && state()?.measurementAvailable===true?currentExportId():null;
  const measuring=()=>running() && state()?.job.kind==="measure";
  // A preview or an export can own the current report, independently of
  // FFmpeg. Legacy exports have a path but no ID field at all.
  const currentBounce=()=>{
    const s=state();
    return !offline() && (!running() || measuring() || rangeBusy()) &&
      (zoom.available() || !!currentExportId() || (!!s?.exportPath && s.exportId===undefined));
  };
  // Visible legacy output paths are not stable identities for source edits.
  const trimEpoch=()=>!locked() && !starting() && !!report() && (zoom.available() || !!currentExportId());
  const measurement=()=>{
    const id=measureId(), s=state();
    if(!id || !s || measuring() || (running() && s.job.kind==="export") ||
       (s.job.kind==="measure" && s.job.state==="error")) return null;
    return s.measurement?.exportId===id?s.measurement:null;
  };
  let disposed=false, serial=0, transportEpoch=0, timer:ReturnType<typeof setTimeout>|undefined;
  let player:AudioPlayer|undefined;

  function stop() {
    ++transportEpoch;
    const old=player;
    player=undefined;
    old?.dispose();
    playerRequest.set(null);
    playing.set(false);
    starting.set(false);
    position.set(0);
  }
  function failAudio() {
    stop();
    problem.set("Chưa phát được bản nghe thử. Nhấn Phát để thử lại, hoặc xuất WAV để nghe bằng trình phát khác.");
  }
  // AudioPlayer and its callbacks belong to the NSH owner that creates
  // them. A ruler press can create the first player before Play, so own it
  // here in the session, not in the Timeline or Mixer view being pressed.
  const playerRequest=signal<{url:string;loop:boolean}|null>(null);
  const sessionPlayer=computed(()=>{
    const request=playerRequest();
    if(!request) return;
    const item=new AudioPlayer(request.url,{loop:request.loop});
    player=item;
    item.on("progress",e=>{ if(player===item) position.set(Math.min(duration(),e.currentTime)); });
    item.on("end",()=>{ if(player===item) stop(); });
    item.on("error",()=>{ if(player===item) failAudio(); });
    return item;
  });
  function getPlayer(url:string):AudioPlayer {
    if(player) return player;
    playerRequest.set({url,loop:loop()});
    return sessionPlayer()!;
  }
  function seek(value:number) {
    const url=preview();
    if (!url || locked()) return;
    try {
      const next=Math.max(0,Math.min(value,duration()));
      getPlayer(url).seek(next);
      position.set(next);
    } catch { failAudio(); }
  }
  type Cue={view:TimeView|SampleSpan;frame:number;previewId:string;epoch:number;active:boolean;stillHere:()=>boolean};
  let checkingCue:Cue|undefined;
  const cueTarget=(view:TimeView|SampleSpan)=>"firstSample" in view?clipCueTarget(view):rangeTarget(view);
  const currentCue=(cue:Cue)=>checkingCue===cue && !disposed && cue.epoch===transportEpoch &&
    cue.active===playing() && cue.stillHere() && cue.previewId===cueTarget(cue.view)?.previewId;

  function seekRuler(view:TimeView,frame:number) {
    if(!Number.isSafeInteger(frame) || frame<view.first || frame>=view.end) return;
    const cue=checkingCue;
    if(cue && cue.view===view && currentCue(cue)) cue.frame=frame;
    else {
      // A newer manual ruler action cancels a pending clip-start cue. The
      // pending read can still finish, but must not later seek the old clip.
      if(cue && "firstSample" in cue.view) checkingCue=undefined;
      seek(frame/48_000);
    }
  }
  // Recheck once before seeking. Only the same open *window* can replace
  // its target during this read. A selected clip is independent of the
  // visible range and must keep its own confirmed interval and identity.
  async function cueRange(v:TimeView|SampleSpan,stillHere:()=>boolean) {
    const target=cueTarget(v);
    if(!target || locked() || starting() || peaksBusy()) return;
    const cue:Cue={view:v,frame:target.startFrame,previewId:target.previewId,
      epoch:transportEpoch,active:playing(),stillHere};
    checkingCue=cue;
    try {
      if(await run("state") && currentCue(cue)) seek(cue.frame/48_000);
    } finally {
      if(checkingCue===cue) checkingCue=undefined;
    }
  }
  const cueWindow=(v:TimeView,stillHere:()=>boolean)=>cueRange(v,stillHere);
  const cueClip=(v:SampleSpan,stillHere:()=>boolean)=>cueRange(v,stillHere);
  function repeat() {
    loop.set(!loop());
    if(player) player.loop=loop();
  }
  async function toggle() {
    if (starting()) return;
    if (playing() && player) {
      player.pause();
      playing.set(false);
      return;
    }
    const url=preview();
    if (!url || locked()) return;
    const epoch=++transportEpoch;
    starting.set(true);
    problem.set("");
    let item:AudioPlayer|undefined;
    try {
      // Check for e.g. an MCP edit before resuming cached audio.
      if (!(await run("state",{},undefined,"verify-playback")) || epoch!==transportEpoch || url!==preview() || locked() || disposed) return;
      item=getPlayer(url);
      await item.play();
      if(player===item && epoch===transportEpoch) { playing.set(true); schedule(); }
    } catch { if(player===item && epoch===transportEpoch) failAudio(); }
    finally { if(epoch===transportEpoch) starting.set(false); }
  }
  function apply(next:State,command?:MixCommand,submitted?:RangeRequest) {
    batchSourceChanged.set(false);
    const before=project(), after=next.project;
    if(timelineView() && (!before || before.name!==after.name || next.revision<(state()?.revision??0) ||
       before.bars!==after.bars || before.bpm!==after.bpm ||
       !after.tracks.some(t=>before.tracks.some(old=>old.id===t.id)))) timelineView.set(null);
    observeRange(next,submitted);
    observeSources(next);
    history.observe(state(),next,command);
    if (next.previewUrl!==preview() || next.revision!==state()?.revision) stop();
    for(const id of drafts().keys()) {
      if(!next.project.tracks.some(t=>t.id===id && t.instrument==="wav")) setTrimDraft(id);
    }
    if(typeof next.exportId==="string" && /^[a-f0-9]{32}$/.test(next.exportId) &&
       next.exportPath && next.exportId!==exportOwner?.id) {
      exportOwner={id:next.exportId,revision:next.revision,path:next.exportPath};
    }
    state.set(next);
    offline.set(false);
    rangeReadbackPending.set(false);
    playSyncRequired.set(false);
    zoom.follow(running() && !rangeBusy()?null:preview(),next.revision,next.report);
    if(!tracks().some(t=>t.id===selected())) selected.set(tracks()[0]?.id || "");
    if(next.job.state==="error" && !missingStemJob(next.job)) problem.set(errorText(next.job.message||
      (next.job.kind==="export-range"?"Không xuất được đoạn WAV. Hãy thử lại.":
       next.job.kind==="measure"?"Không đo được bản xuất. Hãy thử lại.":"Không dựng được âm thanh.")));
    else if(next.job.state!=="error" && rangeAckUnknown()) problem.set(uncertainRange);
  }
  function inspectBatchReadback(next:State) {
    const waiting=awaitingBatch;
    if(!waiting) return true;
    // This authenticated loopback bridge stays bound to one opened Store.
    // Reject stale/foreign snapshots before treating them as the current project.
    const last=state();
    if(!batchSnapshot(next) || next.revision<Math.max(waiting.revision,last?.revision??0) ||
       (last && next.revision===last.revision && JSON.stringify(next.project)!==JSON.stringify(last.project)) ||
       next.project.name!==waiting.name || new Set(next.project.tracks.map(t=>t.id)).size!==next.project.tracks.length) {
      batchReadbackBlocked.set(true);
      batchPresent.set(false);
      problem.set(uncertainBatch);
      return false;
    }
    batchReadbackBlocked.set(false);
    const now=next.project.tracks;
    // Removing original channels does not invalidate this same-Store state,
    // but does invalidate our conservative evidence for tying it to the batch.
    const present=next.revision>waiting.revision &&
      waiting.anchors.every(a=>now.some(t=>sameChannel(a,t))) &&
      waiting.names.every(n=>next.inputs.includes(n) && now.filter(t=>t.instrument==="wav" &&
        t.file==="Inputs/"+n && !!t.id && !waiting.anchors.some(a=>a.id===t.id)).length===1);
    batchPresent.set(present);
    // This proves membership now, not which client added the channels.
    if(present) {
      if(problem()===uncertainBatch) problem.set("");
    } else problem.set(uncertainBatch);
    return true;
  }
  function inspectFullExport(next:State) {
    const waiting=awaitingFullExport;
    if(!waiting) return true;
    const snapshot=exportReadback(next);
    if(!snapshot || next.revision<(state()?.revision??0)) {
      // Don't apply a stale or malformed verification response. Release the
      // observation and use the existing manual refresh after a read failure.
      awaitingFullExport=null;
      fullExportReadback.set("uncertain");
      stop(); zoom.follow(null,0); offline.set(true);
      return false;
    }
    const same=snapshot.revision===waiting.revision && snapshot.project===waiting.project &&
      snapshot.previewId===waiting.previewId && snapshot.previewUrl===waiting.previewUrl;
    if(!same) {
      const hadEvidence=fullExportReadback()==="found";
      clearFullExportReadback();
      if(!hadEvidence) fullExportReadback.set("uncertain");
      return true;
    }
    const now=snapshot.previous, old=waiting.previous;
    if(waiting.found) {
      if(!now || now.id!==waiting.found.id || now.path!==waiting.found.path) clearFullExportReadback();
      else fullExportReadback.set("found");
      return true;
    }
    if(next.job.state==="done" && next.job.kind==="export" && next.job.message==="" && now &&
       (!old || now.id!==old.id && now.path!==old.path && exportFolder(now.path)===exportFolder(old.path))) {
      waiting.found=now;
      // This is a newly visible artifact of this mix, not proof of which
      // operation produced it. Don’t replay a write on missing acknowledgement.
      fullExportReadback.set("found");
    } else {
      fullExportReadback.set(next.job.state==="running" && next.job.kind==="export"?"checking":"uncertain");
    }
    return true;
  }
  function schedule() {
    clearTimeout(timer);
    if(disposed || !state() || offline()) return;
    // Never overlap an edit with a stale poll. Frequent polls only during a render.
    timer=setTimeout(()=>{ void refreshBackground(); },running() || fullExportReadback()==="checking"?180:playing()?1200:5500);
  }
  async function refreshBackground() {
    if(disposed || pending()) return;
    const ticket=++serial, awaitingRange=rangeBusy();
    try {
      const next=await request("state");
      if(ticket!==serial || disposed || !inspectBatchReadback(next) || !inspectFullExport(next)) return;
      if(rangeReadbackPending() || running() || next.revision!==state()?.revision || next.previewUrl!==preview() ||
         next.job.state!==state()?.job.state || next.job.kind!==state()?.job.kind ||
         next.job.code!==state()?.job.code ||
         (missingStemJob(next.job) && next.job.message!==state()?.job.message) ||
         next.exportPath!==state()?.exportPath || next.exportId!==state()?.exportId ||
         next.rangeExportAvailable!==state()?.rangeExportAvailable ||
         next.rangePreviewId!==state()?.rangePreviewId ||
         JSON.stringify(next.rangeExport)!==JSON.stringify(state()?.rangeExport) ||
         next.measurementAvailable!==state()?.measurementAvailable ||
         next.sourcePeaksAvailable!==state()?.sourcePeaksAvailable ||
         JSON.stringify(next.sourcePeaks)!==JSON.stringify(state()?.sourcePeaks) ||
         // Replacing a WAV does not necessarily change the project revision.
         JSON.stringify(next.preflightEmptyTrims)!==JSON.stringify(state()?.preflightEmptyTrims) ||
         JSON.stringify(next.preflightTails)!==JSON.stringify(state()?.preflightTails) ||
         JSON.stringify(next.measurement)!==JSON.stringify(state()?.measurement) ||
         JSON.stringify(next.inputs)!==JSON.stringify(state()?.inputs) ||
         // Even an empty history needs the accepted current project for
         // the first edit's before value. No extra request or equal-state apply.
         sameRevisionProjectChanged(state(),next)) apply(next);
    } catch(e) {
      if(ticket!==serial || disposed) return;
      stop(); zoom.follow(null,0); offline.set(true);
      if(awaitingBatch) batchPresent.set(false);
      if(awaitingFullExport) fullExportReadback.set("uncertain");
      problem.set(awaitingRange || rangeAckUnknown()?uncertainRange:awaitingBatch?uncertainBatch:awaitingFullExport?"":errorText(e));
    } finally { if(ticket===serial) schedule(); }
  }
  function restoreMix(before:State,next:State) {
    // The authenticated read may be newer than our write (e.g. an MCP edit).
    // It establishes current settings, not ownership of any revision or Undo entry.
    const snap=exportReadback(next);
    if(!snap || next.project.name!==before.project.name || next.revision<before.revision ||
       !["idle","running","done","error"].includes(next.job.state) ||
       next.revision===before.revision && snap.project!==JSON.stringify(before.project))
      throw new Error(unverifiedMix);
    mixReadback.set(null);
    apply(next);
    if(next.job.state!=="error") problem.set(next.revision===before.revision?unchangedMix:checkedMix);
  }
  async function reconcileMix(before:State) {
    mixReadback.set(before);
    stop(); zoom.follow(null,0); offline.set(true); playSyncRequired.set(true);
    problem.set(checkingMix);
    try {
      const next=await request("state");
      if(!disposed) restoreMix(before,next);
    } catch {
      if(!disposed) problem.set(unverifiedMix);
    }
  }
  async function run(path:string, params:object={}, command?:MixCommand, readFor?:"verify-playback") {
    if(pending() || disposed || (path!=="state" && locked())) return false;
    if(path==="preview" && !canRender() || path==="export" && !canExport()) return false;
    const slice=path==="export-range"?rangeTarget(params as TimeView|BarSpan|SampleSpan):null;
    if(path==="export-range" && (!slice || starting() || peaksBusy())) return false;
    const revision=state()?.revision;
    const exportId=path==="measure"?measureId():null;
    if(path==="measure" && !exportId) return false;
    const batchReadbackTicket=batchReadbackEpoch;
    const submittedBatch=path==="import-batch"?batchReadback(state(),(params as {names?:unknown}).names):null;
    const submittedExport=path==="export"?exportReadback(state()):null;
    if(path!=="state") { clearBatchReadback(); clearFullExportReadback(); rangeAckUnknown.set(false); }
    if(slice) rangeReadbackPending.set(true);
    ++serial;
    clearTimeout(timer);
    ++copyEpoch;
    copyNotice.set(null); rangeCopyNotice.set(null);
    pending.set(true); problem.set(""); batchSourceChanged.set(false); batchInvalidWav.set(null);
    try {
      const payload=slice??(exportId?{exportId}:command?{trackId:command.trackId,changes:command.changes}:params);
      const next=await request(path,path==="state"?undefined:{revision,...payload});
      if(disposed || path==="state" && (!inspectBatchReadback(next) || !inspectFullExport(next))) return false;
      if(slice && (next.job.kind!=="export-range" || !["running","done","error"].includes(next.job.state) ||
         !Array.isArray(next.project.tracks) || !Array.isArray(next.inputs) ||
         (next.job.state!=="error" && (!samePreview(next) || next.revision!==revision))))
        throw new Error(uncertainRange);
      if(path==="mix" && (!Array.isArray(next.project.tracks) ||
         !["idle","running","done","error"].includes(next.job.state)))
        throw new Error(unverifiedMix);
      const unconfirmed=mixReadback();
      if(path==="state" && unconfirmed) restoreMix(unconfirmed,next);
      else apply(next,command,slice??undefined);
      if(slice && next.job.state==="done" && !rangeResult()) {
        rangeAckUnknown.set(true);
        rangeReadbackPending.set(true);
        problem.set(uncertainRange);
      }
      return true;
    } catch(e) {
      if(disposed) return false;
      if(path==="state" && mixReadback()) {
        problem.set(unverifiedMix);
        return false;
      }
      if(e instanceof Conflict) {
        try {
          const next=await request("state");
          if(disposed) return false;
          const before=state();
          if(path==="import-batch" && !batchSnapshot(next)) throw new Error("Invalid batch refresh");
          apply(next);
          // A worker may already have committed a file. Preserve the
          // verified job error (including the Exports/ warning) from apply.
          if(slice && next.job.state==="error") return false;
          if(e.staleExport && exportId && before && before.revision===revision &&
             revokedMaster(before,next,exportId)) return false;
          if(e.batchSource && before && batchSnapshot(before) && before.revision===revision && next.revision===revision &&
             next.job.message==="" && (next.job.state==="idle" && next.job.kind===null ||
               next.job.state==="done" && ["preview","export","export-range","measure"].includes(next.job.kind??"")) &&
             JSON.stringify(next.project)===JSON.stringify(before.project)) {
            batchSourceChanged.set(true);
            return false;
          }
          if(slice && e.staleRange && next.revision===revision && next.rangeExportAvailable===true &&
             next.rangePreviewId===null && next.previewUrl===null && next.rangeExport===null &&
             next.job.state==="idle" && next.job.kind===null && next.project.tracks.length>0) {
            problem.set("Bản nghe thử đã hết hiệu lực. Nhấn Dựng thử để xuất đoạn.");
            return false;
          }
        }
        catch { stop(); zoom.follow(null,0); offline.set(true); }
      } else if(path==="mix" && !(e instanceof MixRejected)) {
        // Even a 500 can arrive after a local write. Read once; never replay
        // a setting or history command whose acknowledgement is missing.
        const before=state();
        if(before) await reconcileMix(before);
        return false;
      } else if(e instanceof BatchWavRejected) {
        batchInvalidWav.set(e.filename);
        return false;
      } else if(path==="import-batch" && !(e instanceof BatchValidation)) {
        if(!(e instanceof BatchResponseFailure) && batchReadbackTicket===batchReadbackEpoch) awaitingBatch=submittedBatch;
        problem.set(uncertainBatch);
        return false;
      } else if(path==="export" && !(e instanceof ExportResponseFailure)) {
        awaitingFullExport=submittedExport;
        fullExportReadback.set(submittedExport?"checking":"uncertain");
        return false;
      } else if(slice && !(e instanceof RangeRejected)) {
        // A lost or malformed acknowledgement cannot prove that no file
        // was written. Keep the prior receipt hidden for verified readback,
        // and preserve the check-Exports advice across state-only reads.
        // Do not replay or adopt an unacknowledged new result.
        rangeAckUnknown.set(true);
        rangeReadbackPending.set(true);
        problem.set(uncertainRange);
        return false;
      } else if(path==="state") {
        stop(); zoom.follow(null,0); offline.set(true);
        if(awaitingBatch) {
          batchPresent.set(false);
          problem.set(uncertainBatch);
          return false;
        }
        if(awaitingFullExport) {
          fullExportReadback.set("uncertain");
          return false;
        }
        if(readFor==="verify-playback" || needsPlaybackSync()) {
          playSyncRequired.set(true);
          problem.set(playbackSyncWarning);
          return false;
        }
        if(rangeAckUnknown()) {
          problem.set(uncertainRange);
          return false;
        }
      }
      problem.set(errorText(e));
      return false;
    } finally {
      pending.set(false);
      schedule();
    }
  }
  async function loadSourcePeaks() {
    const initial=state(), track=current();
    if(!initial?.sourcePeaksAvailable || !track || track.instrument!=="wav" ||
       locked() || disposed || peaksBusy() || track.mute || sourcePeaksOutside() ||
       (tracks().some(t=>t.solo) && !track.solo)) return;
    const expected=serial;
    const stillCurrent=()=>!disposed && serial===expected && !locked() &&
      current()?.id===track.id && state()?.revision===initial.revision;
    peaksError.set(null); peaksBusy.set(true);
    // Server computes without holding the edit lock. Read back the current
    // state rather than displaying an old request payload directly.
    try {
      const response=await fetch(origin+"/api/clip-peaks",{
        method:"POST", headers:{"X-Stillmix":bridgeToken, "Content-Type":"application/json"},
        body:JSON.stringify({revision:initial.revision,trackId:track.id}),
        signal:AbortSignal.timeout(5000)
      });
      if(!stillCurrent()) return;
      if(!response.ok) throw Error();
      const next=await request("state");
      if(!stillCurrent()) return;
      apply(next);
      // A declined read can leave a different track's last verified row.
      if(next.revision===initial.revision && next.sourcePeaks?.id!==track.id)
        peaksError.set({id:track.id,revision:initial.revision,message:"Chỉ đọc clip có mẫu nguồn, dài tối đa 40 giây."});
    } catch {
      if(stillCurrent()) peaksError.set({id:track.id,revision:initial.revision,message:"Chưa đọc được dạng sóng. Thử lại khi phiên rảnh."});
    } finally { if(!disposed) peaksBusy.set(false); }
  }
  const mix=(trackId:string,changes:Record<string,number|boolean|string>)=>run("mix",{},{trackId,changes});
  function replay(direction:"undo"|"redo") {
    if(locked() || starting()) return;
    const command=history.replay(direction);
    if(command) void run("mix",{},command);
  }
  async function copyPath(inOutput:()=>boolean) {
    const before=state(), path=exportPath();
    if(disposed || copyingPath() || copyingRangePath() || pending() || !before || !path) return;
    const artifact=exportArtifact(before);
    copyNotice.set(null);
    function tell(text:string,error=false) {
      const target=state(), shown=exportPath();
      if(disposed || !inOutput() || !target) return;
      // Keep this result on the Output mount and the receipt it described.
      // A background poll may replace the master without a new revision.
      copyNotice.set({text,error,isCurrent:()=>{
        const current=state();
        return inOutput() && current?.revision===target.revision &&
          current.project.name===target.project.name && current.exportId===target.exportId && exportPath()===shown;
      }});
    }
    if(!artifact) {
      tell("Chưa xác minh được tệp WAV. Nhấn Đồng bộ trước khi sao chép.",true);
      return;
    }
    const same=()=>{
      const next=state(), current=next && exportArtifact(next);
      return !disposed && next?.revision===before.revision && next.project.name===before.project.name &&
        current?.id===artifact.id && current.path===path && exportPath()===path;
    };
    copyingPath.set(true);
    let ticket=copyEpoch;
    try {
      // Recheck once, without substituting a later export. A newer explicit
      // operation owns the UI even before its successful receipt arrives.
      const verification=run("state");
      ticket=copyEpoch;
      if(!await verification || disposed || ticket!==copyEpoch) return;
      if(!same()) {
        tell(exportPath()?
          "Bản xuất đã đổi. Kiểm tra tệp hiện tại rồi bấm Sao chép lại.":
          "Tệp WAV không còn khả dụng ở vị trí cũ. Kiểm tra Exports/ trước khi sao chép.",true);
        return;
      }
      const outcome=await Clipboard.writeText(path);
      if(ticket!==copyEpoch || !same()) return;
      if(outcome==="failed") throw Error();
      tell(outcome==="written"?"Đã sao chép đường dẫn.":"Đã gửi yêu cầu sao chép.");
    } catch {
      if(ticket===copyEpoch && same()) tell("Không sao chép được đường dẫn.",true);
    } finally {
      if(!disposed) copyingPath.set(false);
    }
  }
  async function copyRangePath(inOutput:()=>boolean) {
    const before=state(), artifact=rangeCopyArtifact();
    if(disposed || !inOutput() || locked() || copyingPath() || copyingRangePath() || !before || !artifact) return;
    const {path,previewId,startFrame,endFrame}=artifact, stamp=JSON.stringify(before.project);
    const same=()=>{
      const current=state(), r=rangeCopyArtifact();
      return !disposed && inOutput() && !locked() && current?.revision===before.revision &&
        current.previewUrl===before.previewUrl &&
        (current.project===before.project || JSON.stringify(current.project)===stamp) &&
        r?.path===path && r.previewId===previewId && r.startFrame===startFrame && r.endFrame===endFrame;
    };
    copyingRangePath.set(true);
    rangeCopyNotice.set(null);
    let ticket=copyEpoch;
    try {
      // One authenticated readback. A change to the receipt or Output visit
      // cancels before the clipboard write; never copy a replacement path.
      const verification=run("state");
      ticket=copyEpoch;
      if(!await verification || ticket!==copyEpoch || !same()) return;
      const outcome=await Clipboard.writeText(path);
      if(ticket!==copyEpoch || !same()) return;
      if(outcome==="failed") throw Error();
      rangeCopyNotice.set({text:outcome==="written"?"Đã sao chép đường dẫn đoạn WAV.":
        "Đã gửi yêu cầu sao chép đường dẫn đoạn WAV.",error:false,isCurrent:same});
    } catch {
      if(ticket===copyEpoch && same()) rangeCopyNotice.set({text:"Không sao chép được đường dẫn đoạn WAV.",error:true,isCurrent:same});
    } finally {
      if(!disposed) copyingRangePath.set(false);
    }
  }
  cleanup(()=>{ summaries.clear(); disposed=true; ++serial; clearTimeout(timer); zoom.follow(null,0); stop(); });
  void run("state");
  return {state,project,tracks,zoom,timelineView,currentBounce,trimEpoch,empty,canRender,canExport,exportUnverified,exportPath,fullExportReadback,canUndo,canRedo,replay,current,trimDraft,setTrimDraft,selected,preview,duration,report,pending,locked,offline,
    running,rangeBusy,rangeReady,rangeTarget,clipCueTarget,rangeResult,rangeAckUnknown,rangeCopyArtifact,rangeCopyFeedback,measureId,measuring,measurement,loadSourcePeaks,sourcePeaks,sourcePeaksOutside,sourcePeaksNote,peaksBusy,needsPlaybackSync,batchSourceChanged,batchInvalidWav,batchPresent,dismissBatchPresent,endBatchReadback,problem,missingStemProblem,copyFeedback,playing,starting,position,loop,run,mix,toggle,stop,seek,seekRuler,cueWindow,cueClip,repeat,copyPath,copyingPath,copyRangePath,copyingRangePath};
}
export type Session=ReturnType<typeof session>;
