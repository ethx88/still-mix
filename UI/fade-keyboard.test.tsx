import { expect, open, test } from "nsh/test";

test("clip fades on Web: same control and channel receive consecutive keyboard changes after each save",async()=>{
  const track=(id:string,file:string)=>({id,name:"Jazz",instrument:"wav",file,
    gainDb:0,pan:0,solo:false,mute:false,lowDb:0,highDb:0,send:0,fadeInFrames:13807,fadeOutFrames:13219});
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
  await app.press("id:wav-fades");
  await app.press("id:select-stem2");
  for(let i=0;i<7;i++) await app.keyboard.press("tab");
  await app.keyboard.press("right");
  await app.waitFor("Đang đồng bộ…");
  expect(app.accessibility("label:Fade vào · Đang lưu")?.name).toBe("Fade vào · Đang lưu");
  await app.keyboard.press("right");
  await app.waitFor("288 ms");
  await app.keyboard.press("right");
  await app.waitFor("289 ms");
  await app.keyboard.press("tab");
  await app.keyboard.press("right");
  await app.waitFor("Đang đồng bộ…");
  expect(app.accessibility("label:Fade ra · Đang lưu")?.name).toBe("Fade ra · Đang lưu");
  await app.waitFor("276 ms");
  await app.keyboard.press("right");
  await app.waitFor("277 ms");
  expect(app.texts()).toContain("Kênh 2 · Jazz");
  expect(edits).toEqual([
    {revision:7,trackId:"stem2",changes:{fadeInFrames:13824}},
    {revision:8,trackId:"stem2",changes:{fadeInFrames:13872}},
    {revision:9,trackId:"stem2",changes:{fadeOutFrames:13248}},
    {revision:10,trackId:"stem2",changes:{fadeOutFrames:13296}},
  ]);
});
