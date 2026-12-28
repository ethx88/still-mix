// Only the parameters of an acknowledged mix edit belong to history. Never
// retain the project, a file, a render report, preview URL or credentials.
import { signal } from "nsh";
import type { Project } from "./session";

type Patch=Record<string,number|boolean|string>;
type Entry={trackId:string; before:Patch; after:Patch};
type Snapshot={revision:number;project:Project};
type Direction="undo"|"redo";
export type MixCommand={trackId:string;changes:Patch;direction?:Direction};

const limit=20;
const optional=new Set(["startFrame","fadeInFrames","fadeOutFrames","trimInFrame","trimOutFrame"]);
const pairs=[["trimInFrame","trimOutFrame"],["fadeInFrames","fadeOutFrames"]];

function read(project:Project,trackId:string,keys:string[]):Patch|null {
  const target=trackId==="master"?project:project.tracks.find(t=>t.id===trackId);
  if(!target) return null;
  const values:Patch={};
  for(const key of keys) {
    const value=(target as Record<string,unknown>)[key];
    if(trackId==="master" && key==="masterComp") {
      // Legacy sessions and canonical 'off' snapshots both omit this key.
      if(value!==undefined && typeof value!=="boolean") return null;
      values[key]=value===true;
    } else if(value===undefined && optional.has(key)) values[key]=0;
    else if(key==="name" && trackId!=="master" && typeof value==="string") values[key]=value;
    else if(typeof value==="number" || typeof value==="boolean") values[key]=value;
    else return null;
  }
  return values;
}

// Authenticated project responses are immutable JSON snapshots. Object
// property order is not content; track array order (and every field) is.
// Compare only after other idle-poll fields have not already changed.
function sameProject(a:unknown,b:unknown):boolean {
  if(a===b) return true;
  if(!a || !b || typeof a!=="object" || typeof b!=="object") return false;
  if(Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && a.length===b.length &&
      a.every((value,i)=>sameProject(value,b[i]));
  const left=Object.keys(a), right=Object.keys(b);
  return left.length===right.length && left.every(key=>
    Object.prototype.hasOwnProperty.call(b,key) &&
    sameProject((a as Record<string,unknown>)[key],(b as Record<string,unknown>)[key]));
}

// A same-revision semantic readback is important even with empty history:
// the next edit must use the newly confirmed project as its before value.
export function sameRevisionProjectChanged(previous:Snapshot|null,next:Snapshot) {
  return !!previous && next.revision===previous.revision && !sameProject(previous.project,next.project);
}

export function mixHistory() {
  const past=signal<Entry[]>([]), future=signal<Entry[]>([]);
  const reset=()=>{ if(past().length) past.set([]); if(future().length) future.set([]); };
  const top=(dir:Direction)=>(dir==="undo"?past():future()).at(-1);
  function replay(direction:Direction):MixCommand|undefined {
    const item=top(direction);
    if(item) return {trackId:item.trackId,direction,changes:direction==="undo"?item.before:item.after};
  }

  function observe(previous:Snapshot|null,next:Snapshot,command?:MixCommand) {
    if(!previous) return;
    if(next.revision===previous.revision) {
      if((past().length || future().length) && sameRevisionProjectChanged(previous,next)) reset();
      return;
    }
    // GETs, structural edits and revision jumps are never our single mix edit.
    // This also catches a concurrent commit between service write and readback.
    if(!command || next.revision!==previous.revision+1) return reset();
    const {trackId,changes,direction}=command, keys=Object.keys(changes);
    const before=read(previous.project,trackId,keys), after=read(next.project,trackId,keys);
    if(!before || !after || keys.some(k=>after[k]!==changes[k])) return reset();
    const changed=new Set(keys.filter(k=>before[k]!==after[k]));
    if(!changed.size) return;
    if(direction) {
      const item=top(direction), undo=direction==="undo";
      if(!item || item.trackId!==trackId || keys.some(k=>before[k]!== (undo?item.after:item.before)[k])) return reset();
      // Move an existing entry only after the server confirms this reversal.
      const from=undo?past:future, to=undo?future:past;
      from.set(from().slice(0,-1));
      to.set([...to(),item]);
      return;
    }
    // Preserve a paired endpoint supplied by the same atomic command even if
    // only the other endpoint moved. Exclude unrelated unchanged fields.
    for(const [a,b] of pairs) {
      if(keys.includes(a) && keys.includes(b) && (changed.has(a)||changed.has(b))) {
        changed.add(a); changed.add(b);
      }
    }
    for(const k of keys) if(!changed.has(k)) {delete before[k]; delete after[k];}
    past.set([...past().slice(1-limit),{trackId,before,after}]);
    future.set([]);
  }
  return {observe,replay,has:(direction:Direction)=>!!top(direction)};
}
