// Only in the separate disposable --new-empty fixture made by check_ui.py.
// Guard writes with the test-only marker, a fresh project and two synthetic WAVs.
import { expect, open, test } from "nsh/test";
import { synthetic } from "./fixture-marker";

test("empty local project → one real WAV → 10 ms placement + fades → export → reset → remove → batch → trim → 64 bars → drag + replay → both trim edges",async()=>{
  expect(synthetic).toBe(true);
  const app=await open("./main.tsx",{platform:"macos",network:"live",width:1024,height:660,colorScheme:"dark"});
  await app.waitFor("id:empty-workspace");
  expect(app.shows("Untitled")).toBe(true);
  expect(app.texts().some(t=>t.endsWith("·     r0"))).toBe(true);
  expect(app.shows("id:wave")).toBe(false);
  expect(app.enabled("id:preview")).toBe(false);
  expect(app.enabled("id:export")).toBe(false);
  await app.press("id:empty-sources");
  await app.waitFor("id:import-Stem.wav");
  expect(app.requests().every(q=>q.method==="GET")).toBe(true);
  await app.press("id:import-Stem.wav");
  await app.waitFor("id:sources-mix");
  await app.press("id:sources-mix");
  await app.waitFor("Chưa có bản nghe thử cho r1");
  expect(app.shows("Kênh âm thanh · 1")).toBe(true);
  expect(app.shows("label:Âm lượng kênh 1 · Stem")).toBe(true);
  expect(app.enabled("id:preview")).toBe(true);
  expect(app.enabled("id:export")).toBe(true);
  await app.press("id:start-later");
  await app.waitFor("Chưa có bản nghe thử cho r2");
  const edits=()=>app.requests().filter(q=>q.url.endsWith("/api/mix")).map(q=>JSON.parse(q.body!));
  expect(edits().length).toBe(1);
  expect(edits()[0]).toMatchObject({revision:1,changes:{startFrame:480}});
  await app.press("id:wav-fades");
  await app.drag("label:Fade vào",{x:9});
  await app.waitFor("Chưa có bản nghe thử cho r3");
  await app.drag("label:Fade ra",{x:13});
  await app.waitFor("Chưa có bản nghe thử cho r4");
  expect(edits().length).toBe(3);
  const incoming=edits()[1].changes.fadeInFrames;
  const outgoing=edits()[2].changes.fadeOutFrames;
  for(const frames of [incoming,outgoing]) {
    expect(frames).toBeGreaterThan(0);
    expect(frames).toBeLessThan(4800);
    expect(frames%48).toBe(0);
  }
  // Explicitly read the saved project, not just the drag label.
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:export"));
  expect(app.texts()).toContain((incoming/48)+" ms");
  expect(app.texts()).toContain((outgoing/48)+" ms");
  await app.press("id:wav-position");
  expect(app.texts()).toContain("0,01 s");
  await app.press("id:export");
  await app.waitFor("id:view-output",{timeout:45000});
  await app.press("id:view-output");
  expect(app.texts().some(t=>t.includes("Exports/") && t.endsWith(".wav"))).toBe(true);
  expect(app.texts()).toContain("Mẫu bị cắt đỉnh khi ghi WAV: 0");
  expect(app.texts().some(t=>t.includes("Đỉnh mẫu trước bảo vệ:") && t.includes("Đỉnh mẫu WAV:") && !t.includes("—"))).toBe(true);
  expect(app.layout("id:peak-guidance")?.clipped).toBe(false);
  await app.press("id:nav-mix");
  await app.press("id:wav-fades");
  await app.press("id:fade-reset");
  await app.waitFor("Chưa có bản nghe thử cho r5");
  expect(edits()[3]).toMatchObject({revision:4,changes:{fadeInFrames:0,fadeOutFrames:0}});
  expect(app.enabled("id:fade-reset")).toBe(false);
  await app.press("id:wav-position");
  expect(app.texts()).toContain("0,01 s");
  await app.press("id:start-zero");
  await app.waitFor("Chưa có bản nghe thử cho r6");
  expect(edits()[4]).toMatchObject({revision:5,changes:{startFrame:0}});
  expect(app.texts()).toContain("0,00 s");
  expect(app.shows("id:view-output")).toBe(false);
  await app.press("id:nav-sources");
  await app.press("id:remove-Stem.wav");await app.press("id:remove-confirm");
  await app.waitFor("id:import-Stem.wav");
  await app.press("id:nav-mix");
  expect(app.shows("id:empty-workspace")).toBe(true);
  expect(app.shows("id:view-output")).toBe(false);
  expect(app.enabled("id:export")).toBe(false);
  expect(app.enabled("id:preview")).toBe(false);
  expect(app.audio().length).toBe(0);

  // Original path above stays a single import. Now add both stems in reverse
  // alphabetical order to the same empty project, with one revisioned request.
  await app.press("id:empty-sources");
  await app.press("id:batch-start");
  await app.press("id:batch-toggle-Stem.wav");
  await app.press("id:batch-toggle-Second.wav");
  expect(app.texts()).toContain("Đã chọn 2 · Còn 16/16 chỗ");
  expect(app.requests().filter(q=>q.url.endsWith("/api/import-batch")).length).toBe(0);
  await app.press("id:batch-submit");
  await app.waitFor("id:remove-Second.wav");
  await app.press("id:scan");
  await app.waitUntil(()=>app.enabled("id:remove-Stem.wav"));
  const batches=app.requests().filter(q=>q.url.endsWith("/api/import-batch"));
  expect(batches.length).toBe(1);
  expect(JSON.parse(batches[0].body!)).toEqual({revision:7,names:["Stem.wav","Second.wav"]});
  expect(app.requests().filter(q=>q.url.endsWith("/api/import")).length).toBe(1);
  await app.press("id:sources-mix");
  await app.waitFor("Chưa có bản nghe thử cho r8");
  expect(app.enabled("id:undo")).toBe(false);
  expect(app.enabled("id:redo")).toBe(false);
  expect(app.shows("Kênh âm thanh · 2")).toBe(true);
  expect(app.layout("label:Âm lượng kênh 1 · Stem")!.y).toBeLessThan(app.layout("label:Âm lượng kênh 2 · Second")!.y);

  // The 200 ms fixture cannot supply a 500 ms endpoint. The service must
  // reject it without advancing r8, and the editor must retain both fields.
  await app.press("id:wav-trim");
  await app.clear("id:trim-in");
  await app.type("id:trim-in","0,025");
  await app.type("id:trim-out","0.5");
  expect(edits().length).toBe(5);
  await app.press("id:trim-save");
  await app.waitUntil(()=>app.texts().some(t=>t.includes("9600") && t.includes("48 kHz")));
  expect(app.value("id:trim-in")).toBe("0,025");
  expect(app.value("id:trim-out")).toBe("0.5");
  await app.clear("id:trim-out");
  await app.type("id:trim-out","0.125");
  await app.press("id:trim-save");
  await app.waitFor("Chưa có bản nghe thử cho r9");
  expect(edits()[6]).toMatchObject({revision:8,changes:{trimInFrame:1200,trimOutFrame:6000}});
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:trim-reset"));
  expect(app.value("id:trim-out")).toBe("0,125");
  await app.press("id:trim-reset");
  await app.waitFor("Chưa có bản nghe thử cho r10");
  expect(edits()[7]).toMatchObject({revision:9,changes:{trimInFrame:0,trimOutFrame:0}});
  expect(app.value("id:trim-out")).toBe("");

  // The same session can now place an imported clip past the old 64 s cap.
  // No long render is necessary to verify the saved project clock and position.
  await app.press("id:wav-position");
  await app.press("id:bars-edit");
  await app.type("id:bars-input","65");
  expect(app.enabled("id:bars-apply")).toBe(false);
  await app.clear("id:bars-input");
  await app.type("id:bars-input","64");
  expect(edits().length).toBe(8);
  await app.press("id:bars-apply");
  await app.waitFor("Chưa có bản nghe thử cho r11");
  expect(edits()[8]).toEqual({revision:10,trackId:"master",changes:{bars:64}});
  expect(app.shows("00:00 / 02:40")).toBe(true);
  await app.drag("label:Vào lúc",{x:220});
  await app.waitFor("Chưa có bản nghe thử cho r12");
  expect(edits()[9]).toMatchObject({revision:11,changes:{startFrame:7_679_999}});
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:bars-edit"));
  expect(app.shows("159,99998 s")).toBe(true);
  await app.press("id:bars-edit");
  await app.type("id:bars-input","4");
  await app.press("id:bars-apply");
  await app.waitFor("Chưa có bản nghe thử cho r13");
  expect(app.shows("00:00 / 00:10")).toBe(true);
  expect(app.shows("id:start-warning")).toBe(true);
  expect(app.shows("159,99998 s")).toBe(true);

  // Reverse the five confirmed edits after the batch. No history entry is
  // created for the failed trim, the batch itself, or anything before it.
  const undo=async(revision:number)=>{
    await app.press("id:undo");
    await app.waitFor("Chưa có bản nghe thử cho r"+revision);
  };
  await undo(14);
  expect(app.shows("64 ô nhịp")).toBe(true);
  expect(app.shows("id:start-warning")).toBe(false);
  await undo(15);
  expect(app.shows("0,00 s")).toBe(true);
  expect(edits().at(-1)).toMatchObject({revision:14,changes:{startFrame:0}});
  await undo(16);
  expect(app.shows("4 ô nhịp")).toBe(true);
  await app.press("id:wav-trim");
  await undo(17);
  expect(app.value("id:trim-in")).toBe("0,025");
  expect(app.value("id:trim-out")).toBe("0,125");
  await undo(18);
  expect(edits().at(-1)).toMatchObject({revision:17,changes:{trimInFrame:0,trimOutFrame:0}});
  expect(app.value("id:trim-out")).toBe("");
  expect(app.enabled("id:undo")).toBe(false);
  await app.press("id:redo");
  await app.waitFor("Chưa có bản nghe thử cho r19");
  expect(edits().at(-1)).toMatchObject({revision:18,changes:{trimInFrame:1200,trimOutFrame:6000}});
  await app.press("id:refresh");
  await app.waitUntil(()=>app.enabled("id:redo"));
  expect(app.value("id:trim-out")).toBe("0,125");
  await app.press("id:bars-up");
  await app.waitFor("Chưa có bản nghe thử cho r20");
  expect(app.enabled("id:redo")).toBe(false);

  // A real mono sine, trimmed to 100 ms, hard-panned through the engine.
  // 12,000/32,768 at -6 dB stem, -3 dB master: -17.7 dBFS on one side
  // and exact digital silence on the other. All padding is silent too.
  await app.press("id:wav-position");
  await app.press("id:bars-edit");
  await app.type("id:bars-input","1");
  await app.press("id:bars-apply");
  await app.waitFor("Chưa có bản nghe thử cho r21");
  await app.press("id:solo-"+edits()[6].trackId);
  await app.waitFor("Chưa có bản nghe thử cho r22");
  await app.drag("label:Trái / phải",{x:-220});
  await app.waitFor("Chưa có bản nghe thử cho r23");
  expect(edits().at(-1).changes.pan).toBe(-1);
  await app.press("id:preview");
  await app.waitFor("id:wave-250",{timeout:45000});
  expect(app.layout("id:mix-reduction")?.clipped).toBe(false);
  await app.press("id:wave-250");
  await app.waitFor("0,000 – 0,250 s");
  expect(app.texts()).toContain("L -17.7   R −∞ dBFS");
  for(const id of ["wave-250","wave-all","wave-next","wave-window","wave-stereo"]) {
    expect(app.layout("id:"+id)?.clipped).toBe(false);
  }
  await app.press("id:wave-next");
  await app.waitFor("0,250 – 0,500 s");
  expect(app.texts()).toContain("L −∞   R −∞ dBFS");
  await app.press("id:wave-prev");
  await app.waitFor("0,000 – 0,250 s");
  expect(app.texts()).toContain("L -17.7   R −∞ dBFS");
  await app.press("id:wave-all");
  const width=app.layout("id:wave")!.width;
  await app.press("id:wave",{position:{x:width-2,y:42}});
  await app.press("id:wave-500");
  await app.waitFor("2,000 – 2,500 s");
  expect(app.enabled("id:wave-next")).toBe(false);
  expect(app.texts()).toContain("L −∞   R −∞ dBFS");
  const ranges=()=>app.requests().filter(q=>q.url.includes("/media/")).map(q=>q.headers.range??q.headers.Range);
  expect(ranges().at(-1)).toBe("bytes=576044-720043");
  await app.drag("label:Trái / phải",{x:220});
  await app.waitFor("Chưa có bản nghe thử cho r24");
  expect(edits().at(-1).changes.pan).toBe(1);
  expect(app.shows("id:wave-window")).toBe(false);
  expect(app.shows("id:wave-250")).toBe(false);
  await app.press("id:preview");
  await app.waitFor("id:wave-250",{timeout:45000});
  await app.press("id:wave-250");
  await app.waitFor("0,000 – 0,250 s");
  expect(ranges().slice(-2)).toEqual(["bytes=0-43","bytes=44-72043"]);
  expect(app.texts()).toContain("L −∞   R -17.7 dBFS");

  // Leave only the last project frame for this 4,800-frame selected clip.
  // The two deliberately excluded source intervals must not be counted.
  await app.press("id:wave-all");
  await app.drag("label:Vào lúc",{x:220});
  await app.waitFor("Chưa có bản nghe thử cho r25");
  expect(edits().at(-1).changes.startFrame).toBe(119_999);
  const forecast="Ước tính trước khi dựng · Stem: 99,98 ms cuối clip nằm ngoài bản phối.";
  await app.waitFor(forecast);
  expect(app.layout("id:clip-warning")?.clipped).toBe(false);
  expect(app.enabled("id:preview")).toBe(true);
  expect(app.enabled("id:export")).toBe(true);
  const beforeWarning=edits().length;
  await app.press("id:preview");
  await app.waitFor("Stem: 99,98 ms cuối clip nằm ngoài bản phối.",{timeout:45000});
  expect(app.shows(forecast)).toBe(false);
  expect(app.layout("id:clip-advice")?.clipped).toBe(false);
  expect(app.enabled("id:play")).toBe(true);
  expect(app.enabled("id:export")).toBe(true);
  await app.press("id:export");
  await app.waitFor("id:view-output",{timeout:45000});
  await app.press("id:view-output");
  expect(app.shows("Stem: 99,98 ms cuối clip nằm ngoài bản phối.")).toBe(true);
  expect(app.layout("id:clip-warning")?.clipped).toBe(false);
  expect(app.enabled("id:copy")).toBe(true);
  expect(edits().length).toBe(beforeWarning);
  await app.press("id:nav-mix");
  await app.press("id:start-zero");
  await app.waitFor("Chưa có bản nghe thử cho r26");
  expect(app.shows("id:clip-warning")).toBe(false);

  // The same real 100 ms selection is narrower than the lane. Press inside
  // it, not at the center of empty space. At 96 BPM a beat is 30,000 frames.
  await app.press("id:nav-arrange");
  await app.press("id:preview");
  await app.waitFor("Dựng lại",{timeout:45000});
  const trackId=edits()[6].trackId, region="id:region-"+trackId;
  expect(app.accessibility(region)?.label).toContain("Trong bản phối 0,1 s");
  const lane=app.layout(region)!;
  const before=edits().length;
  await app.press("id:snap");
  expect(app.accessibility("id:snap")?.selected).toBe(true);
  await app.touch([{id:1,actions:[
    {type:"down",target:region,position:{x:6,y:20}},
    {type:"move",position:{x:6+lane.width*.24,y:20}}
  ]}]);
  expect(app.shows("id:ghost-"+trackId)).toBe(true);
  expect(app.shows("Vào 0,625 s  ·  Bám phách")).toBe(true);
  expect(edits().length).toBe(before);
  await app.touch([{id:1,actions:[{type:"up"}]}]);
  await app.waitFor("Chưa có bản nghe thử cho r27");
  expect(app.enabled("id:play")).toBe(false);
  expect(edits().slice(before)).toEqual([{revision:26,trackId,changes:{startFrame:30_000}}]);
  await undo(28);
  await app.press("id:redo");
  await app.waitFor("Chưa có bản nghe thử cho r29");
  expect(edits().slice(before+1)).toEqual([
    {revision:27,trackId,changes:{startFrame:0}},{revision:28,trackId,changes:{startFrame:30_000}}
  ]);
  await app.press("id:preview");
  await app.waitFor("Dựng lại",{timeout:45000});
  expect(app.accessibility(region)?.label).toContain("Vào 0,625 s · Trong bản phối 0,1 s");
  expect(app.enabled("id:play")).toBe(true);

  // At 1024 pt this short clip is a body-only target (<32 pt). Use a
  // wider real window, not a different audio file or a simulated report.
  const left="id:edge-left-"+trackId, right="id:edge-right-"+trackId;
  expect(app.shows(left)).toBe(false);
  await app.setViewport(1440,960);
  await app.waitFor(right);
  await app.press("id:snap"); // Both free drags use a cumulative integer point delta.
  expect(app.accessibility("id:snap")?.selected).toBe(false);
  const w=app.layout(region)!.width;
  const cut=edits().length;
  const endFrame=6_000+Math.round(18*120_000/w);
  const oldRange={trimInFrame:1_200,trimOutFrame:6_000};
  const rightRange={trimInFrame:1_200,trimOutFrame:endFrame};
  await app.dragAndHold(right,{x:18});
  expect(app.shows("id:ghost-"+trackId)).toBe(true);
  expect(edits().length).toBe(cut);
  await app.drop();
  await app.waitFor("Chưa có bản nghe thử cho r30");
  expect(app.shows(left)).toBe(false);
  await undo(31);
  await app.press("id:redo");
  await app.waitFor("Chưa có bản nghe thử cho r32");
  expect(edits().slice(cut)).toEqual([
    {revision:29,trackId,changes:rightRange},{revision:30,trackId,changes:oldRange},
    {revision:31,trackId,changes:rightRange}
  ]);
  await app.press("id:preview");
  await app.waitFor(left,{timeout:45000});
  const delta=Math.round(10*120_000/w);
  const moved={startFrame:30_000+delta,trimInFrame:1_200+delta,trimOutFrame:endFrame};
  await app.drag(left,{x:10});
  await app.waitFor("Chưa có bản nghe thử cho r33");
  await undo(34);
  await app.press("id:redo");
  await app.waitFor("Chưa có bản nghe thử cho r35");
  expect(edits().slice(cut+3)).toEqual([
    {revision:32,trackId,changes:moved},{revision:33,trackId,changes:{startFrame:30_000,...rightRange}},
    {revision:34,trackId,changes:moved}
  ]);
  await app.press("id:preview");
  await app.waitFor(right,{timeout:45000});
  const sec=(f:number)=>String(Number((f/48_000).toFixed(5))).replace(".",",")+" s";
  expect(app.accessibility(region)?.label).toContain("Vào "+sec(moved.startFrame)+" · Trong bản phối "+
    sec(endFrame-moved.trimInFrame));
  expect(app.texts()).toContain(sec(30_000+endFrame-1_200)); // Left trim kept the right endpoint fixed.
  expect(app.enabled("id:play")).toBe(true);

  // Both requested 1 s fades exceed this short, twice-trimmed sample.
  // Display the actual overlap only after the new engine report arrives.
  const beforeFades=edits().length;
  await app.press("id:wav-fades");
  await app.drag("label:Fade vào",{x:220});
  await app.waitFor("Chưa có bản nghe thử cho r36");
  await app.drag("label:Fade ra",{x:220});
  await app.waitFor("Chưa có bản nghe thử cho r37");
  expect(edits().slice(beforeFades)).toEqual([
    {revision:35,trackId,changes:{fadeInFrames:48000}},
    {revision:36,trackId,changes:{fadeOutFrames:48000}}
  ]);
  await app.scroll("id:inspector-scroll",600);
  await app.press("id:load-source-peaks");
  await app.waitUntil(()=>app.accessibility(region)?.label?.includes("Dạng sóng nguồn")===true);
  expect(app.shows("id:fade-effective")).toBe(false);
  await app.press("id:zoom-clip");
  await app.press("id:preview");
  await app.waitFor("id:fade-effective",{timeout:45000});
  const ms=String(Number(((endFrame-moved.trimInFrame)/48).toFixed(3))).replace(".",",")+" ms";
  expect(app.texts()).toContain("Vào "+ms+" · Ra "+ms);
  expect(app.accessibility(region)?.label).toContain("Dạng sóng nguồn trước hiệu ứng");
  expect(app.accessibility(region)?.label).toContain("Fade clip trước EQ và vang");
  expect(edits().length).toBe(beforeFades+2);
  expect(app.shows(left)).toBe(true);
  expect(app.shows(right)).toBe(true);
},90_000);
