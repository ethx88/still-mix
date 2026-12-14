import { signal } from "nsh";
import { bridgePort } from "./connection";

// Only the bridge's own immutable, revision-bound preview. Imported sources
// can have other rates and layouts and are never opened by the UI.
const rate=48_000, stride=6, headerSize=44;
const prefix="http://127.0.0.1:"+bridgePort+"/media/";
type Source={url:string;revision:number;frames:number};
type Span=12_000|24_000;
type Window={first:number;count:Span};
type Overview={
  frames:number;duration:number;channels:number;sampleRate:number;bits:number;peaks:number[]
};

function source(url:string|null|undefined,revision:number,report?:Overview|null):Source|null {
  if(!url?.startsWith(prefix) || !Number.isSafeInteger(revision) || revision<0) return null;
  const match=/^Stillmix-preview-r(\d+)-[a-f0-9]{12}\.wav\?token=[a-f0-9]{64}$/.exec(url.slice(prefix.length));
  if(!match || match[1]!==String(revision) || !report) return null;
  const {frames,duration,channels,sampleRate,bits,peaks}=report;
  if(!Number.isSafeInteger(frames) || frames<24_000 || frames>256*rate || duration!==frames/rate ||
      channels!==2 || sampleRate!==rate || bits!==24 || peaks?.length!==96) return null;
  return {url,revision,frames};
}

// Deliberately not a generic WAV parser: require the canonical PCM24 RIFF
// header produced by _encode. Never infer a data offset or fetch a whole file.
export function validHeader(bytes:Uint8Array,frames:number) {
  if(bytes.length!==headerSize) return false;
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const tag=(i:number)=>String.fromCharCode(bytes[i],bytes[i+1],bytes[i+2],bytes[i+3]);
  return tag(0)==="RIFF" && v.getUint32(4,true)===36+stride*frames &&
    tag(8)==="WAVE" && tag(12)==="fmt " && v.getUint32(16,true)===16 &&
    v.getUint16(20,true)===1 && v.getUint16(22,true)===2 &&
    v.getUint32(24,true)===rate && v.getUint32(28,true)===rate*stride &&
    v.getUint16(32,true)===stride && v.getUint16(34,true)===24 &&
    tag(36)==="data" && v.getUint32(40,true)===stride*frames;
}

async function range(s:Source,first:number,length:number,signal:AbortSignal) {
  const last=first+length-1, size=headerSize+stride*s.frames;
  if(first<0 || length<1 || length>144_000 || last>=size) throw Error();
  const response=await fetch(s.url,{headers:{Range:"bytes="+first+"-"+last},
    signal,redirect:"error",credentials:"omit",cache:"no-store"});
  const h=response.headers;
  if(response.status!==206 || response.redirected || response.url!==s.url || !response.body ||
    h.get("Content-Type")!=="audio/wav" || h.get("Content-Length")!==String(length) ||
    h.get("Content-Range")!=="bytes "+first+"-"+last+"/"+size) {
    await response.body?.cancel();
    throw Error();
  }
  const data=new Uint8Array(length), reader=response.body.getReader();
  let offset=0;
  for(;;) {
    const step=await reader.read();
    if(step.done) break;
    if(offset+step.value.length>length) { await reader.cancel(); throw Error(); }
    data.set(step.value,offset);
    offset+=step.value.length;
  }
  if(offset!==length) throw Error();
  return data;
}

// Each channel has its own absolute sample peaks. Each frame contributes to
// exactly floor(frame*192/count), including the last one. Yield every 16 bins
// (at most 2,000 frames); no work here runs from draw or AudioPlayer progress.
export async function stereoPeaks(bytes:Uint8Array,current:()=>boolean) {
  if(bytes.length!==72_000 && bytes.length!==144_000) throw Error();
  const count=bytes.length/stride, bins=192;
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const left:number[]=[], right:number[]=[];
  let i=0;
  for(let k=0;k<bins;k++) {
    if(k && k%16===0) await new Promise<void>(resolve=>setTimeout(resolve,0));
    if(!current()) throw Error();
    const end=stride*Math.ceil((k+1)*count/bins);
    let l=0,r=0;
    for(;i<end;i+=stride) {
      // Sign-extend packed little-endian 24-bit samples without reading
      // beyond the six bytes of this stereo frame, even on the last frame.
      const a=Math.abs(v.getInt32(i,true)<<8>>8);
      const b=Math.abs(v.getInt32(i+2,true)>>8);
      if(a>l) l=a;
      if(b>r) r=b;
    }
    left.push(l/8_388_608);
    right.push(r/8_388_608);
  }
  const peak=(values:number[])=>{const n=Math.max(...values);return n?20*Math.log10(n):null;};
  return {left,right,leftDb:peak(left),rightDb:peak(right)};
}
type Detail=Window & Awaited<ReturnType<typeof stereoPeaks>>;

export function seekFrame(area:Window,x:number,width:number) {
  return area.first+Math.max(0,Math.min(area.count-1,Math.floor(x*area.count/width)));
}

// One reader per session, not per view. Navigation and source replacement
// discard pending work. Rapid clicks replace the one queued window; a single
// pump serializes the header, PCM read and decode, never retaining PCM.
export function waveZoom() {
  const file=signal<Source|null>(null), wanted=signal<Window|null>(null);
  const detail=signal<Detail|null>(null), failed=signal(false);
  let reading=false, verified=false, controller:AbortController|undefined;
  function clear() {
    wanted.set(null); detail.set(null); failed.set(false);
    controller?.abort();
  }
  function follow(url:string|null|undefined,revision:number,report?:Overview|null) {
    const next=source(url,revision,report), old=file();
    if(old?.revision===next?.revision && old?.url===next?.url && old?.frames===next?.frames) return;
    clear();
    verified=false;
    file.set(next);
  }
  async function pump() {
    if(reading) return;
    reading=true;
    try {
      while(wanted()) {
        const s=file()!, region=wanted()!;
        const current=()=>region===wanted() && s===file();
        const abort=new AbortController();
        controller=abort;
        const timeout=setTimeout(()=>abort.abort(),5000);
        try {
          if(!verified) {
            const header=await range(s,0,headerSize,abort.signal);
            if(s!==file() || abort.signal.aborted) throw Error();
            if(!validHeader(header,s.frames)) throw Error();
            verified=true;
          }
          if(!current()) continue;
          const data=await range(s,headerSize+stride*region.first,stride*region.count,abort.signal);
          if(!current()) continue;
          const peaks=await stereoPeaks(data,()=>current() && !abort.signal.aborted);
          if(!current()) continue;
          detail.set({...region,...peaks});
          wanted.set(null);
        } catch {
          if(current()) { wanted.set(null); failed.set(true); }
        } finally {
          clearTimeout(timeout);
          controller=undefined;
        }
      }
    } finally { reading=false; }
  }
  function show(count:Span,centerSeconds:number) {
    const s=file();
    if(!s || !Number.isFinite(centerSeconds)) return;
    const first=Math.max(0,Math.min(s.frames-count,Math.round(centerSeconds*rate)-count/2));
    const last=wanted() || detail();
    if(last?.first===first && last.count===count) return;
    failed.set(false); detail.set(null);
    wanted.set({first,count});
    void pump();
  }
  const area=()=>wanted() || detail();
  function move(step:-1|1) {
    const a=area();
    if(a) show(a.count,(a.first+(.5+step)*a.count)/rate);
  }
  return {follow,show,move,clear,area,detail,failed,available:()=>!!file(),
    loading:()=>!!wanted(),hasNext:()=>!!area() && area()!.first+area()!.count<file()!.frames};
}
