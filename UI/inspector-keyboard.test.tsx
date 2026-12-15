import { expect, open, test } from "nsh/test";

test("inspector on Web: EQ and room faders accept consecutive keys without queuing while saving",async()=>{
  const track=(id:string,file:string)=>({id,name:"Jazz",instrument:"wav",file,startFrame:4807,
    gainDb:0,pan:0,solo:false,mute:false,lowDb:0,highDb:0,send:0});
  const data={revision:7,project:{name:"Headless",bpm:120,bars:1,masterDb:0,
    tracks:[track("stem1","Inputs/Jazz.wav"),track("stem2","Inputs/Jazz .wav")]},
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
  // Traverse this second channel's row and source placement controls to the EQ.
  for(let i=0;i<12;i++) await app.keyboard.press("tab");
  for(const label of ["Âm trầm","Âm cao","Độ vang"]) {
    for(let j=0;j<2;j++) {
      await app.keyboard.press("right");
      await app.waitFor("Đang đồng bộ…");
      expect(app.accessibility("label:"+label+" · Đang lưu")?.name).toBe(label+" · Đang lưu");
      await app.keyboard.press("right");
      await app.waitFor("label:"+label);
    }
    await app.keyboard.press("tab");
  }
  expect(app.texts()).toContain("Kênh 2 · Jazz");
  expect(edits).toEqual([
    {revision:7,trackId:"stem2",changes:{lowDb:.5}},
    {revision:8,trackId:"stem2",changes:{lowDb:1}},
    {revision:9,trackId:"stem2",changes:{highDb:.5}},
    {revision:10,trackId:"stem2",changes:{highDb:1}},
    {revision:11,trackId:"stem2",changes:{send:.01}},
    {revision:12,trackId:"stem2",changes:{send:.02}},
  ]);
});
