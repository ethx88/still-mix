import { expect, open, test } from "nsh/test";
import { faderKeyValue } from "./controls";

test("linear keyboard steps keep exact bounds and settle off-grid sources in the intended direction",()=>{
  expect(faderKeyValue("ArrowRight",491,0,1475,480)).toBe(960);
  expect(faderKeyValue("ArrowLeft",959,0,1475,480)).toBe(480);
  expect(faderKeyValue("ArrowRight",1440,0,1475,480)).toBe(1475);
  expect(faderKeyValue("ArrowLeft",1475,0,1475,480)).toBe(1440);
  expect(faderKeyValue("Home",900,0,1475,480)).toBe(0);
  expect(faderKeyValue("End",0,0,1475,480)).toBe(1475);
  expect(faderKeyValue("PageUp",-6,-60,12,.5)).toBe(1);
  expect(faderKeyValue("PageDown",.012,-1,1,.01)).toBe(-.19);
});


test("placement on Web: consecutive keyboard steps preserve focus through their own save",async()=>{
  const track=(id:string,file:string,startFrame:number)=>({id,name:"Jazz",instrument:"wav",file,startFrame,
    gainDb:0,pan:0,solo:false,mute:false,lowDb:0,highDb:0,send:0});
  const data={revision:7,project:{name:"Headless",bpm:120,bars:1,masterDb:0,
    tracks:[track("stem1","Inputs/Jazz.wav",1440),track("stem2","Inputs/Jazz .wav",0)]},
    inputs:["Jazz.wav","Jazz .wav"],job:{state:"idle",kind:null,message:""},previewUrl:null,exportPath:null,report:null};
  const edits:unknown[]=[];
  const app=await open("./main.tsx",{platform:"web",width:1024,height:660,colorScheme:"dark",network:{
    "GET */api/state":()=>({body:data}),
    "POST */api/mix":q=>{
      const command=JSON.parse(q.body!);
      expect(command.revision).toBe(data.revision);
      edits.push(command);
      Object.assign(data.project.tracks.find(t=>t.id===command.trackId)!,command.changes);
      data.revision++;
      return {body:data,delay:220};
    }
  }});
  await app.press("id:nav-mix");
  await app.press("id:select-stem2");
  // The new precise-gain button and the existing rename button precede the placement controls.
  expect(app.accessibility("id:gain-exact")?.name).toBe("Nhập âm lượng chính xác của Kênh 2 · Jazz");
  for(let i=0;i<9;i++) await app.keyboard.press("tab");
  await app.keyboard.press("left"); // At the lower bound: no write.
  expect(edits).toEqual([]);
  for(const value of ["0,01 s","0,02 s"]) {
    await app.keyboard.press("right");
    await app.waitFor("Đang đồng bộ…");
    expect(app.accessibility("label:Vào lúc · Đang lưu")?.name).toBe("Vào lúc · Đang lưu");
    await app.keyboard.press("right");
    await app.waitFor(value);
    await app.waitFor("label:Vào lúc");
  }
  await app.press("id:undo");
  await app.waitFor("0,01 s");
  await app.press("id:undo");
  await app.waitFor("0,00 s");
  expect(data.project.tracks.map(t=>t.startFrame)).toEqual([1440,0]);
  expect(edits).toEqual([
    {revision:7,trackId:"stem2",changes:{startFrame:480}},
    {revision:8,trackId:"stem2",changes:{startFrame:960}},
    {revision:9,trackId:"stem2",changes:{startFrame:480}},
    {revision:10,trackId:"stem2",changes:{startFrame:0}},
  ]);
});
