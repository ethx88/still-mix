// Run with scripts/check_ui.py only, inside a newly created synthetic project.
// Headless NSH verifies AudioPlayer actions, not decoded sound on speakers.
import { expect, open, test } from "nsh/test";
import { bridgePort } from "./connection";
import { synthetic } from "./fixture-marker";

test("NSH → local API → mixer → preview transport and master export",async()=>{
  expect(synthetic).toBe(true);
  const app=await open("./main.tsx",{platform:"macos",network:"live",width:1192,height:776,colorScheme:"dark"});
  await app.waitFor("Afterglow");
  expect(app.shows("id:arrangement")).toBe(true);
  expect(app.shows("id:region-piano")).toBe(true);
  expect(app.texts()).toContain("Chưa có bản nghe thử cho r0");
  await app.drag("label:Âm lượng kênh 1 · Guitar",{x:-30});
  await app.waitFor("Chưa có bản nghe thử cho r1");
  expect(Number(app.accessibility("label:Âm lượng kênh 1 · Guitar")!.value)).toBeLessThan(-4);
  await app.press("id:select-piano");
  await app.drag("label:Trái / phải",{x:-38});
  await app.waitFor("Chưa có bản nghe thử cho r2");
  expect(Number(app.accessibility("label:Trái / phải")!.value)).toBeLessThan(.28);
  await app.press("id:mute-drums");
  await app.waitFor("Chưa có bản nghe thử cho r3");
  expect(app.accessibility("id:mute-drums")?.selected).toBe(true);
  await app.press("id:solo-guitar");
  await app.waitFor("Chưa có bản nghe thử cho r4");
  expect(app.accessibility("id:solo-guitar")?.selected).toBe(true);
  await app.press("id:preview");
  await app.waitFor("Dựng lại",{timeout:45000});
  expect(app.enabled("id:play")).toBe(true);
  await app.press("id:nav-mix");
  expect(app.enabled("id:play")).toBe(true);
  // Only an explicit zoom reads WAV bytes. The overview still uses the
  // existing report, and inspection does not open the audio device.
  const reads=()=>app.requests().filter(q=>q.url.includes("/media/"));
  const ranges=()=>reads().map(q=>q.headers.range??q.headers.Range);
  expect(reads().length).toBe(0);
  await app.press("id:wave-250");
  await app.waitFor("0,000 – 0,250 s");
  expect(ranges()).toEqual(["bytes=0-43","bytes=44-72043"]);
  expect(app.enabled("id:wave-prev")).toBe(false);
  expect(app.audio().length).toBe(0);
  await app.press("id:wave-next");
  await app.waitFor("0,250 – 0,500 s");
  expect(ranges().at(-1)).toBe("bytes=72044-144043");
  await app.press("id:wave");
  expect(app.audio().some(a=>a.command==="seek" && Math.abs((a.position??0)-.375)<.001)).toBe(true);
  await app.press("id:wave-all");
  await app.press("id:wave");
  await app.press("id:wave-500");
  await app.waitFor("id:wave-window");
  expect(Math.abs(parseInt(ranges().at(-1)!.split("=")[1])-1368044)).toBeLessThan(2000);
  expect(reads().length).toBe(4);
  expect(reads().every(q=>q.method==="GET" && !Object.keys(q.headers).some(k=>k.toLowerCase()==="x-stillmix"))).toBe(true);
  await app.press("id:wave-all");
  await app.press("id:nav-arrange");
  expect(app.shows("id:overview")).toBe(true);
  expect(app.shows("id:wave-window")).toBe(false);
  await app.press("id:ruler");
  expect(app.audio().at(-1)?.command).toBe("seek");
  expect(Math.abs((app.audio().at(-1)?.position??0)-5)).toBeLessThan(.05);
  const commands=app.audio().length;
  await app.press("id:overview-mix");
  expect(app.audio().length).toBe(commands);
  expect(app.enabled("id:play")).toBe(true);
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  const audio=app.audio();
  expect(audio.some(a=>a.command==="open" && a.src.startsWith("http://127.0.0.1:"+bridgePort+"/media/"))).toBe(true);
  expect(audio.some(a=>a.command==="resume")).toBe(true);
  await app.press("id:wave");
  expect(app.audio().some(a=>a.command==="seek" && Math.abs((a.position??0)-5)<.05)).toBe(true);
  await app.press("id:play");
  expect(app.audio().some(a=>a.command==="pause")).toBe(true);
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  await app.endAudio();
  expect(app.shows("Phát")).toBe(true);
  await app.press("id:export");
  await app.waitFor("id:view-output",{timeout:45000});
  await app.press("id:view-output");
  expect(app.texts().some(t=>t.includes("Exports/") && t.endsWith(".wav"))).toBe(true);
  expect(app.texts()).toContain("Mẫu bị cắt đỉnh khi ghi WAV: 0");
  await app.press("id:nav-mix");
  await app.press("id:play");
  await app.waitFor("Tạm dừng");
  await app.press("id:solo-guitar");
  await app.waitFor("Chưa có bản nghe thử cho r5");
  expect(app.audio().at(-1)?.command).toBe("close");
  expect(app.enabled("id:play")).toBe(false);
  expect(app.shows("id:view-output")).toBe(false);
  await app.press("id:undo");
  await app.waitFor("Chưa có bản nghe thử cho r6");
  expect(app.accessibility("id:solo-guitar")?.selected).toBe(true);
  await app.press("id:redo");
  await app.waitFor("Chưa có bản nghe thử cho r7");
  expect(app.accessibility("id:solo-guitar")?.selected).toBe(false);
  expect(app.enabled("id:redo")).toBe(false);

  // Deliberately drive this synthetic master so the measured peak gain
  // reduction is nonzero. The preset itself adds no makeup gain.
  expect(app.texts()).toContain("Nén nhẹ · Tắt");
  await app.drag("label:Âm lượng",{x:90});
  await app.waitFor("Chưa có bản nghe thử cho r8");
  const preset=async(id:string,r:number,enabled:boolean)=>{
    await app.press("id:"+id);
    await app.waitUntil(()=>app.shows("Chưa có bản nghe thử cho r"+r) && app.enabled("id:master-comp"));
    expect(app.accessibility("id:master-comp")?.selected).toBe(enabled);
    const post=app.requests().filter(q=>q.url.endsWith("/api/mix")).at(-1);
    expect(JSON.parse(post!.body!)).toEqual({revision:r-1,trackId:"master",changes:{masterComp:enabled}});
  };
  await preset("master-comp",9,true);
  await preset("undo",10,false);
  await preset("redo",11,true);
  expect(app.shows("id:master-comp-reduction")).toBe(false);
  await app.press("id:preview");
  await app.waitFor("id:master-comp-reduction",{timeout:45000});
  const gain=app.texts().find(t=>t.startsWith("Nén tối đa "))!.slice("Nén tối đa ".length);
  expect(parseFloat(gain)).toBeGreaterThan(0);
  await app.press("id:export");
  await app.waitFor("id:view-output",{timeout:45000});
  await app.press("id:view-output");
  expect(app.texts()).toContain("Nén nhẹ · Mức giảm tối đa: "+gain);
  expect(app.shows("id:sample-reduction")).toBe(true);

  // No implicit measurement on either export. When a supported local
  // FFmpeg is installed, measure only this disposable fixture by export ID.
  const measures=()=>app.requests().filter(q=>q.url.endsWith("/api/measure"));
  expect(measures().length).toBe(0);
  const path=app.texts().find(t=>t.includes("Exports/") && t.endsWith(".wav"))!;
  if(app.shows("id:measure")) {
    await app.press("id:measure");
    await app.waitFor("id:measure-lufs",{timeout:45000});
    expect(measures().length).toBe(1);
    const request=JSON.parse(measures()[0].body!);
    expect(Object.keys(request).sort()).toEqual(["exportId","revision"]);
    expect(request.revision).toBe(11);
    expect(request.exportId).toMatch(/^[a-f0-9]{32}$/);
    expect(app.texts().some(t=>/^Độ lớn tích hợp: [+-]?[0-9.]+ LUFS$/.test(t))).toBe(true);
    expect(app.texts().some(t=>/^True peak ước tính: [+-]?[0-9.]+ dBTP$/.test(t))).toBe(true);
    expect(app.texts()).toContain(path);
    expect(app.shows("id:sample-peaks")).toBe(true);
  } else {
    expect(app.shows("id:measure-unavailable")).toBe(true);
  }
  await app.press("id:nav-mix");
  expect(app.enabled("id:play")).toBe(true);
  await preset("undo",12,false);
  expect(app.shows("id:master-comp-reduction")).toBe(false);
  expect(app.enabled("id:play")).toBe(false);
  expect(app.shows("id:view-output")).toBe(false);
  await app.press("id:nav-output");
  expect(app.shows("id:measure")).toBe(false);
  expect(app.shows("id:measure-lufs")).toBe(false);
},90_000);
