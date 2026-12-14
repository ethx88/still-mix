// The 48 kHz project clock, not the source sample clock or the visible slice.
const rate=48_000;
export const seconds=(n:number)=>String(Number((n/rate).toFixed(5))).replace(".",",")+" s";

type Measure={font:string;measureText:(s:string)=>{width:number}};

// One slot per lane Canvas, never shared. Panning, dragging, changing
// selection and zooming only change the space available to the label.
export function clipTimeLabel() {
  let first=-1,length=0,scale=0,density=0,font="";
  let span="",width=0,compact="",shortWidth:number|undefined;
  return (c:Measure,start:number,count:number|null,room:number,fontScale:number,pixelRatio=1)=>{
    if(count===null || !Number.isSafeInteger(count) || count<1 || !Number.isSafeInteger(start) ||
       start<0 || !Number.isFinite(room) || room<=0) return "";
    if(start!==first || count!==length || fontScale!==scale || pixelRatio!==density || c.font!==font) {
      first=start; length=count; scale=fontScale; density=pixelRatio; font=c.font;
      span=seconds(start)+" → "+seconds(start+count);
      width=c.measureText(span).width;
      compact=count<48?count+" mẫu":count<rate && count%48===0?count/48+" ms":seconds(count);
      shortWidth=undefined;
    }
    if(width>0 && width<=room) return span;
    shortWidth??=c.measureText(compact).width;
    return shortWidth>0 && shortWidth<=room?compact:"";
  };
}
