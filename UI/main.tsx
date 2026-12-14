import { Canvas, Scroll, Text, View, mount, signal } from "nsh";
import { Button } from "nsh/base";
import { Window } from "nsh/desktop";
import { Action, Capsule, Fader, Mark, accent, card, db, edge, focus, green, ink,
  label, mono, number, row, soft } from "./controls";
import { session, type Session } from "./session";
import { Mixer } from "./mixer";
import { projectDocuments } from "./project-docs";

const pages=[
  {id:"mix",title:"Bàn mix"}, {id:"sources",title:"Nguồn WAV"}, {id:"output",title:"Bản xuất"}
];
function Nav(p:{id:string;title:string;active:boolean;open:()=>void}) {
  return <Button testID={"nav-"+p.id} selected={p.active} accessibilityLabel={p.title}
    onPress={()=>p.open()} focusVisibleStyle={focus} hoverStyle={{backgroundColor:"#414146"}}
    style={{...row,gap:11,height:38,paddingHorizontal:11,borderRadius:10,
      backgroundColor:p.active?"#505056":"#252529"}}>
    <Mark name={p.id} color={p.active?accent:"#d4d4d9"}/>
    <Text style={{fontSize:14,color:ink,fontWeight:p.active?640:510}}>{p.title}</Text>
  </Button>;
}

function Master(p:{m:Session}) {
  const m=p.m;
  return <View style={{...card,padding:12,gap:9,backgroundColor:"#121215",borderColor:"#414147"}}>
    <View style={{...row,justifyContent:"space-between"}}>
      <Text style={{fontSize:15,color:ink,fontWeight:660}}>Master</Text>
      <Text style={{...number,color:soft,fontSize:11}}>Stereo</Text>
    </View>
    <Canvas testID="peak" accessibilityLabel="Đỉnh cao nhất của bản dựng" style={{height:18}}
      draw={(c,s)=>{
        const n=28, stride=s.width/n, peak=m.report()?.peakDb;
        const count=peak==null?0:Math.max(0,Math.round(n*(peak+60)/60));
        for(let i=0;i<n;i++) {
          c.fillStyle=i>=count?"#303038":i>25?"#f98265":i>21?"#f1c574":green;
          for(let j=0;j<3;j++) c.fillRect(i*stride,j*6,stride-1.5,4.5);
        }
      }}/>
    <Text style={{fontSize:12,color:soft}}>{"Đỉnh  "+db(m.report()?.peakDb)+" dBFS"}</Text>
    <View style={{height:1,backgroundColor:edge}}/>
    <Fader title="Âm lượng" id="master" min={-60} max={12} step={.5} value={m.project()?.masterDb||0}
      color={accent} format={n=>db(n)+" dB"} disabled={m.locked()} commit={masterDb=>{void m.mix("master",{masterDb});}}/>
  </View>;
}

function Sources(p:{m:Session}) {
  const m=p.m;
  const imported=(name:string)=>m.tracks().find(t=>t.file==="Inputs/"+name);
  return <Scroll style={{flex:1}} contentStyle={{gap:16,paddingBottom:24}}>
    <View style={{...card,padding:20,gap:9}}>
      <Text style={{color:ink,fontSize:18,fontWeight:630}}>Nhập kênh từ Inputs/</Text>
      <Text style={{color:soft,fontSize:14,lineHeight:21}}>
        Đặt tệp WAV PCM 48 kHz vào thư mục Inputs/ của dự án rồi nhấn Làm mới. Hỗ trợ mono hoặc stereo, 16/24/32-bit.
      </Text>
      <Text style={{color:soft,fontSize:14,lineHeight:21}}>
        Mỗi tệp bắt đầu từ đầu bản phối. Độ dài phụ thuộc BPM và số ô nhịp. Gỡ kênh không xoá tệp gốc.
      </Text>
    </View>
    <View style={{...row,justifyContent:"space-between"}}>
      <Text style={{fontWeight:630,fontSize:16,color:ink}}>Tệp trong dự án</Text>
      <Action title="Làm mới" id="scan" icon="refresh" disabled={m.pending()} run={()=>{ void m.run("state"); }}/>
    </View>
    <If when={!m.state()?.inputs.length}><Text style={{color:soft}}>Chưa có tệp WAV trong Inputs/.</Text></If>
    <Each of={m.state()?.inputs||[]}>{name=>
      <View style={{...card,...row,padding:14,gap:12}}>
        <Capsule title="wav" color="#e790be"/>
        <Text style={{color:ink,fontSize:15,flex:1,numberOfLines:1}}>{name()}</Text>
        <If when={!!imported(name())} else={
          <Action title="Thêm kênh" id={"import-"+name()} primary disabled={m.locked()}
            run={()=>{void m.run("import",{name:name()});}}/>}>
          <Action title="Gỡ kênh" id={"remove-"+name()} disabled={m.locked()}
            run={()=>{void m.run("remove",{trackId:imported(name())?.id});}}/>
        </If>
      </View>
    }</Each>
  </Scroll>;
}

function Output(p:{m:Session}) {
  const m=p.m;
  return <Scroll style={{flex:1}} contentStyle={{gap:15,paddingBottom:20}}>
    <View style={{...card,padding:20,gap:12}}>
      <Text style={{fontWeight:640,color:ink,fontSize:19}}>Master WAV</Text>
      <Text style={{fontSize:14,color:soft}}>PCM stereo · 48 kHz · 24-bit · Tạo tệp mới trong Exports/</Text>
      <If when={!!m.state()?.exportPath} else={
        <Text style={{color:soft,fontSize:14}}>Chưa xuất phiên bản này trong phiên làm việc hiện tại.</Text>}>
        <Text testID="export-path" style={{...mono,userSelect:"text"}}>{m.state()?.exportPath||""}</Text>
        <View style={{...row,gap:10}}>
          <Action title="Sao chép đường dẫn" id="copy" run={()=>{void m.copyPath();}}/>
          <Text style={{color:green,fontSize:13}}>{m.note()}</Text>
        </View>
      </If>
    </View>
    <If when={!!m.report()}>
      <View style={{...card,padding:20,gap:12}}>
        <Text style={{fontWeight:640,color:ink,fontSize:17}}>Số đo lần dựng gần nhất</Text>
        <Text style={mono}>{(m.report()!.sampleRate/1000)+" kHz  ·  "+m.report()!.bits+"-bit  ·  "+m.report()!.channels+
          " kênh  ·  "+m.report()!.duration.toFixed(3)+" giây"}</Text>
        <Text style={mono}>{"Đỉnh "+db(m.report()?.peakDb)+" dBFS  ·  Giảm "+db(m.report()?.reductionDb)+" dB"}</Text>
        <Text style={mono}>{"Mẫu vượt ngưỡng trước bảo vệ: "+m.report()?.overSamples}</Text>
        <Text style={{...mono,color:m.report()?.clippedSamples?"#ff9077":green}}>
          {"Mẫu bị cắt đỉnh sau bảo vệ: "+m.report()?.clippedSamples}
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

function App() {
  const m=session(), page=signal("mix");
  function navigate(id:string) {
    if(id!=="mix") m.stop();
    page.set(id);
  }
  const title=()=>page()==="mix"?(m.project()?.name||"Bàn mix"):
    [...pages,...projectDocuments].find(item=>item.id===page())?.title||"";
  const status=()=>m.problem() || (m.pending()?"Đang đồng bộ…":m.running()?
    (m.state()?.job.kind==="export"?"Đang xuất WAV…":"Đang dựng bản nghe thử…"):
    m.state()?.exportPath?"Đã xuất WAV · "+m.state()?.exportPath:
    m.preview()?"Bản nghe thử khớp với thiết lập đang mở.":"Sau khi chỉnh kênh, nhấn Dựng thử rồi Phát để nghe.");
  return <Window id="main" title="Stillmix" defaultSize={{width:1192,height:776}} minSize={{width:1024,height:660}}>
    <View style={{flex:1,flexDirection:"row",backgroundColor:"#0c0c0f",padding:10,gap:23}}>
      <View style={{width:189,padding:10,backgroundColor:"#252529",borderRadius:20,borderWidth:1,borderColor:"#45454a",gap:5}}>
        <View style={{...row,gap:9,paddingHorizontal:10,height:53}}>
          <Mark name="logo" color={accent} size={27}/>
          <Text style={{fontSize:21,fontWeight:690,color:ink,letterSpacing:-.6}}>Stillmix</Text>
        </View>
        <Text style={{...label,marginLeft:11,marginTop:9,marginBottom:4}}>PHÒNG THU</Text>
        <Each of={pages}>{x=><Nav id={x().id} title={x().title} active={page()===x().id} open={()=>navigate(x().id)}/>}</Each>
        <View style={{height:1,backgroundColor:"#434347",marginVertical:10}}/>
        <Text style={{...label,marginLeft:11,marginBottom:4}}>TÀI LIỆU</Text>
        <Each of={projectDocuments}>{x=><Nav id={x().id} title={x().title} active={page()===x().id} open={()=>navigate(x().id)}/>}</Each>
        <View style={{flex:1}}/>
        <Master m={m}/>
      </View>
      <View style={{flex:1,paddingRight:13,paddingTop:10}}>
        <View style={{...row,gap:10,paddingBottom:18}}>
          <View style={{flex:1,gap:5}}>
            <Text role="header" testID="heading" style={{fontSize:26,fontWeight:650,color:ink,letterSpacing:-.6,numberOfLines:1}}>{title()}</Text>
            <Text style={{...number,color:soft,fontSize:13}}>{page()==="mix"?
              ("48 kHz   /   24-bit   /   Stereo     ·     r"+(m.state()?.revision??"…")):
              (pages.some(x=>x.id===page())?m.project()?.name||"Stillmix":"Stillmix   /   Chỉ đọc")}</Text>
          </View>
          <If when={page()==="mix"}>
            <Action id="preview" title={m.preview()?"Dựng lại":"Dựng thử"} icon="refresh" disabled={m.locked()}
              run={()=>{m.stop();void m.run("preview");}}/>
          </If>
          <If when={page()==="mix" || page()==="output"}>
            <Action id="export" title="Xuất WAV" icon="output" primary disabled={m.locked()} run={()=>{void m.run("export");}}/>
          </If>
        </View>
        <If when={page()==="mix"}><Mixer m={m}/></If>
        <If when={page()==="sources"}><Sources m={m}/></If>
        <If when={page()==="output"}><Output m={m}/></If>
        <Each of={projectDocuments}>{d=><If when={page()===d().id}><Document id={d().id}/></If>}</Each>
        <View style={{...row,gap:9,minHeight:43,borderTopWidth:1,borderColor:edge}}>
          <View style={{width:7,height:7,borderRadius:4,backgroundColor:m.problem()?"#ff8172":m.locked()?accent:green}}/>
          <Text testID="status" accessibilityLiveRegion="polite"
            style={{color:m.problem()?"#ffab9d":soft,fontSize:12,flex:1,numberOfLines:2,userSelect:"text"}}>{status()}</Text>
          <If when={!!m.state()?.exportPath && page()!=="output"}>
            <Action title="Xem tệp" id="view-output" run={()=>navigate("output")}/>
          </If>
          <Action title="Đồng bộ" id="refresh" icon="refresh" hiddenLabel disabled={m.pending()} run={()=>{void m.run("state");}}/>
        </View>
      </View>
    </View>
  </Window>;
}
mount(App);
