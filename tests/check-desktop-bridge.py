"""Exercise the actual authorized loopback bridge and independently decode mix WAV."""
from hashlib import sha256
import io
import json
import math
import os
import struct
from pathlib import Path
import secrets
import subprocess as sp
import sys
from tempfile import TemporaryDirectory
from time import monotonic, sleep
import unittest
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, ProxyHandler, build_opener
import wave

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
from session import await_port, start_service, stop

OPENER=build_opener(ProxyHandler({}))


class BridgeWorkflow(unittest.TestCase):
    def json_request(self, path, body=None, *, token=True):
        request=Request(self.base + path, data=None if body is None else json.dumps(body).encode(),
            headers={"Content-Type":"application/json", **({"X-Stillmix":self.token} if token else {})})
        with OPENER.open(request,timeout=10) as res:
            return json.load(res)

    def done(self, kind):
        end=monotonic()+35
        while monotonic()<end:
            state=self.json_request("/api/state")
            job=state["job"]
            if job["state"]=="error":
                self.fail(f'{kind} failed: {job["message"]}')
            if job["kind"]==kind and job["state"]=="done":
                return state
            sleep(.075)
        self.fail(f"{kind} did not finish")

    def media(self, uri):
        self.assertTrue(uri.startswith(self.base+"/media/"))
        with OPENER.open(Request(uri,headers={"Range":"bytes=0-43"}),timeout=10) as part:
            self.assertEqual(part.status,206)
            self.assertEqual(len(part.read()),44)
        with OPENER.open(uri,timeout=10) as res:
            self.assertEqual(res.headers.get_content_type(),"audio/wav")
            return res.read(12_000_000)

    def check_mix(self, wav):
        with wave.open(io.BytesIO(wav),"rb") as f:
            self.assertEqual((f.getframerate(),f.getsampwidth(),f.getnchannels()),(48000,3,2))
            n=f.getnframes()
            self.assertGreater(n,48000)
            self.assertLess(n,2_000_000)
            data=f.readframes(n)
        # Independent signed PCM decoder; sample at a prime-ish stride through the clip.
        peak=[0,0]
        for i in range(0,len(data),6*71):
            for ch in range(2):
                val=int.from_bytes(data[i+3*ch:i+3*ch+3],"little",signed=True)
                peak[ch]=max(peak[ch],abs(val))
        self.assertGreater(peak[0],1000)
        self.assertEqual(peak[1],0)
        self.assertLess(peak[0],8388607)

    def test_bridge_edits_bounces_and_downloads_real_stereo_file(self):
        with TemporaryDirectory(prefix="Stillmix-bridge-qa-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                with self.assertRaises(HTTPError) as denied:
                    self.json_request("/api/state",token=False)
                self.assertIn(denied.exception.code,(401,403))
                state=self.json_request("/api/state")
                names={t["instrument"] for t in state["project"]["tracks"]}
                self.assertTrue({"guitar","piano","drums","bass"}<=names)
                previous=state["revision"]
                state=self.json_request("/api/mix",{"revision":previous,"trackId":"guitar",
                    "changes":{"solo":True,"pan":-1,"gainDb":-9,"send":0}})
                self.assertGreater(state["revision"],previous)
                with self.assertRaises(HTTPError) as stale:
                    self.json_request("/api/mix",{"revision":previous,"trackId":"drums",
                        "changes":{"gainDb":-12}})
                self.assertEqual(stale.exception.code,409)
                rev=state["revision"]
                self.json_request("/api/preview",{"revision":rev})
                done=self.done("preview")
                uri=done["previewUrl"]
                with self.assertRaises(HTTPError):
                    OPENER.open(uri.partition("?")[0],timeout=4)
                preview=self.media(uri)
                self.check_mix(preview)
                self.json_request("/api/export",{"revision":rev})
                exported=self.done("export")
                p=Path(exported["exportPath"])
                self.assertEqual(p.resolve().parent,(project/"Exports").resolve())
                self.assertEqual(sha256(preview).digest(),sha256(p.read_bytes()).digest())
                self.assertEqual(p.stat().st_mode & 0o777,0o600)
            finally:
                stop(service)

    def stdio(self, project, flags, calls):
        rows=[
            {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18",
              "capabilities":{},"clientInfo":{"name":"Stillmix QA","version":"1"}}},
            {"jsonrpc":"2.0","method":"notifications/initialized"},
        ]
        rows += [{"jsonrpc":"2.0","id":i,"method":method,"params":params}
                 for i,(method,params) in enumerate(calls,2)]
        out=sp.run([sys.executable,"-B","-m","service.mcp","--project-dir",str(project),*flags],cwd=ROOT,
                   input="".join(json.dumps(r)+"\n" for r in rows),text=True,
                   capture_output=True,timeout=25,check=True)
        return {r["id"]:r for r in map(json.loads,out.stdout.splitlines())}

    def test_mcp_is_readonly_by_default_and_shares_revisions_with_nsh(self):
        with TemporaryDirectory(prefix="Stillmix-shared-qa-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                state=self.json_request("/api/state")
                rev=state["revision"]
                change={"name":"set_mix","arguments":{"revision":rev,"trackId":"piano",
                                                     "changes":{"gainDb":-13}}}
                read=self.stdio(project,[],[("tools/list",{}),("tools/call",change)])
                self.assertEqual([t["name"] for t in read[2]["result"]["tools"]],["inspect_project"])
                self.assertIn("error",read[3])
                self.assertEqual(self.json_request("/api/state")["revision"],rev)
                edited=self.stdio(project,["--allow-edits"],[
                    ("tools/call",change),("tools/call",{"name":"inspect_project","arguments":{}})])
                status=edited[3]["result"]["structuredContent"]
                self.assertEqual(status["revision"],rev+1)
                self.assertEqual(self.json_request("/api/state")["revision"],rev+1)
                piano=next(t for t in self.json_request("/api/state")["project"]["tracks"] if t["id"]=="piano")
                self.assertEqual(piano["gainDb"],-13)
            finally:
                stop(service)

    def test_real_input_stem_is_imported_and_preserved(self):
        with TemporaryDirectory(prefix="Stillmix-input-qa-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                initial=self.json_request("/api/state")
                wav=project/"Inputs"/"Reference.wav"
                # One bounded second of stereo PCM with right-channel digital silence.
                with wave.open(str(wav),"wb") as f:
                    f.setparams((2,2,48000,48000,"NONE","not compressed"))
                    frame=bytes.fromhex("00100000")
                    f.writeframes(frame*48000)
                digest=sha256(wav.read_bytes()).hexdigest()
                state=self.json_request("/api/import",{"revision":initial["revision"],"name":wav.name})
                stem=next(t for t in state["project"]["tracks"] if t["instrument"]=="wav")
                self.assertEqual(stem["name"],"Reference")
                state=self.json_request("/api/mix",{"revision":state["revision"],"trackId":stem["id"],
                    "changes":{"solo":True}})
                revision=state["revision"]
                self.json_request("/api/export",{"revision":revision})
                out=self.done("export")
                self.check_mix(Path(out["exportPath"]).read_bytes())
                removed=self.json_request("/api/remove",{"revision":revision,"trackId":stem["id"]})
                self.assertEqual(len(removed["project"]["tracks"]),len(initial["project"]["tracks"]))
                self.assertEqual(sha256(wav.read_bytes()).hexdigest(),digest)
            finally:
                stop(service)

    def test_bridge_imports_converts_and_preserves_44100_and_96000_stems(self):
        for rate in (44100,96000):
            with self.subTest(rate=rate), TemporaryDirectory(prefix="Stillmix-conversion-qa-") as d:
                project=Path(d)/"project"
                self.token=secrets.token_hex(32)
                service=start_service(project,self.token)
                try:
                    self.base=f"http://127.0.0.1:{await_port(service)}"
                    state=self.json_request("/api/state")
                    wav=project/"Inputs"/f"Reference-{rate}.wav"
                    # Odd length exercises both delay-free alignment and fractional duration.
                    n=rate//2+1
                    with wave.open(str(wav),"wb") as f:
                        f.setparams((2,2,rate,n,"NONE","not compressed"))
                        f.writeframes(b"".join(struct.pack("<hh",round(8000*math.sin(
                            2*math.pi*750*i/rate)),0) for i in range(n)))
                    original=sha256(wav.read_bytes()).digest()
                    state=self.json_request("/api/import",{"revision":state["revision"],"name":wav.name})
                    stem=next(t for t in state["project"]["tracks"] if t["instrument"]=="wav")
                    state=self.json_request("/api/mix",{"revision":state["revision"],
                        "trackId":stem["id"],"changes":{"solo":True,"send":0}})
                    self.json_request("/api/preview",{"revision":state["revision"]})
                    result=self.done("preview")
                    data=self.media(result["previewUrl"])
                    self.check_mix(data)
                    with wave.open(io.BytesIO(data),"rb") as f:
                        f.setpos(4800)
                        stable=f.readframes(14400)
                    left=[int.from_bytes(stable[i:i+3],"little",signed=True)
                          for i in range(0,len(stable),6)]
                    right=[int.from_bytes(stable[i:i+3],"little",signed=True)
                           for i in range(3,len(stable),6)]
                    self.assertEqual(set(right),{0})
                    crossings=sum(a<=0<b for a,b in zip(left,left[1:]))
                    self.assertLessEqual(abs(crossings-225),1) # 0.3 s at 750 Hz.
                    self.assertGreater(max(left),400000)
                    info=next(t for t in result["report"]["tracks"] if t["id"]==stem["id"])
                    converted=(n*48000+rate-1)//rate
                    self.assertEqual((info["sourceSampleRate"],info["sourceFrames"],
                        info["convertedFrames"]),(rate,n,converted))
                    self.assertEqual(info["paddedFrames"],result["report"]["frames"]-converted)
                    self.json_request("/api/export",{"revision":state["revision"]})
                    export=self.done("export")
                    self.assertEqual(sha256(Path(export["exportPath"]).read_bytes()).digest(),
                                     sha256(data).digest())
                    self.assertEqual(sha256(wav.read_bytes()).digest(),original)
                finally:
                    stop(service)

    def test_wav_placement_across_bridges_preserves_source_and_other_stem(self):
        with TemporaryDirectory(prefix="Stillmix-place-qa-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token,new_empty=True)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                state=self.json_request("/api/state")
                self.assertEqual(state["project"]["tracks"],[])
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":"master","changes":{"bpm":200,"bars":1}})
                sources={}
                for name,rate,signal in (
                    ("Left.wav",44100,struct.pack("<hh",1000,0)*401),
                    ("Right.wav",48000,b"\0"*(4*18000)+struct.pack("<hh",0,-1000)*193),
                ):
                    source=project/"Inputs"/name
                    with wave.open(str(source),"wb") as wav:
                        wav.setparams((2,2,rate,0,"NONE","not compressed"))
                        wav.writeframes(signal)
                    sources[source]=sha256(source.read_bytes()).digest()
                    state=self.json_request("/api/import",{"revision":state["revision"],"name":name})
                stem=next(t for t in state["project"]["tracks"] if t["file"]=="Inputs/Left.wav")
                self.assertNotIn("startFrame",stem)
                before_rev=state["revision"]
                self.json_request("/api/preview",{"revision":before_rev})
                baseline=self.done("preview")
                before=self.media(baseline["previewUrl"])
                offset=8191  # One frame before the engine's internal 8192-frame boundary.
                change={"name":"set_mix","arguments":{"revision":before_rev,"trackId":stem["id"],
                    "changes":{"startFrame":offset}}}
                readonly=self.stdio(project,[],[("tools/call",change)])
                self.assertIn("error",readonly[2])
                result=self.stdio(project,["--allow-edits"],[("tools/call",change)])
                self.assertNotIn("error",result[2],result)
                state=self.json_request("/api/state")
                self.assertEqual(state["revision"],before_rev+1)
                edited=next(t for t in state["project"]["tracks"] if t["id"]==stem["id"])
                self.assertEqual(edited["startFrame"],offset)
                self.assertIsNone(state["previewUrl"])
                with self.assertRaises(HTTPError):
                    OPENER.open(baseline["previewUrl"],timeout=4)
                with self.assertRaises(HTTPError) as stale:
                    self.json_request("/api/mix",{"revision":before_rev,"trackId":stem["id"],
                        "changes":{"startFrame":0}})
                self.assertEqual(stale.exception.code,409)
                self.json_request("/api/preview",{"revision":state["revision"]})
                moved=self.done("preview")
                after=self.media(moved["previewUrl"])

                def separate(data):
                    with wave.open(io.BytesIO(data),"rb") as wav:
                        self.assertEqual((wav.getframerate(),wav.getnchannels(),wav.getsampwidth(),
                            wav.getnframes()),(48000,2,3,57600))
                        frames=wav.readframes(wav.getnframes())
                    return tuple(b"".join(frames[i:i+3] for i in range(channel,len(frames),6))
                        for channel in (0,3))

                left,right=separate(before)
                moved_left,moved_right=separate(after)
                self.assertNotEqual(left[:3],b"\0"*3)
                self.assertNotEqual(right[3*18000:3*18001],b"\0"*3)
                self.assertEqual(moved_left,b"\0"*(3*offset)+left[:-3*offset])
                self.assertEqual(moved_right,right)
                self.json_request("/api/export",{"revision":state["revision"]})
                exported=self.done("export")
                self.assertEqual(Path(exported["exportPath"]).read_bytes(),after)
                reset=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":stem["id"],"changes":{"startFrame":0}})
                self.assertNotIn("startFrame",next(t for t in reset["project"]["tracks"]
                    if t["id"]==stem["id"]))
                no_op=self.json_request("/api/mix",{"revision":reset["revision"],
                    "trackId":stem["id"],"changes":{"startFrame":0}})
                self.assertEqual(no_op["revision"],reset["revision"])
                self.assertEqual({p:sha256(p.read_bytes()).digest() for p in sources},sources)
            finally:
                stop(service)

    def test_wav_edge_fades_reduce_discontinuities_without_changing_middle(self):
        with TemporaryDirectory(prefix="Stillmix-fade-qa-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token,new_empty=True)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                state=self.json_request("/api/state")
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":"master","changes":{"bpm":200,"bars":1}})
                path=project/"Inputs"/"Edge.wav"
                length=12000
                with wave.open(str(path),"wb") as wav:
                    wav.setparams((2,2,48000,0,"NONE","not compressed"))
                    # Deliberately abrupt synthetic stereo fixture, no effects.
                    wav.writeframes(struct.pack("<hh",3000,-1800)*length)
                original=sha256(path.read_bytes()).digest()
                state=self.json_request("/api/import",{"revision":state["revision"],"name":path.name})
                track=state["project"]["tracks"][0]["id"]
                offset,fi,fo=4800,480,960
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":track,"changes":{"startFrame":offset}})

                def preview(rev):
                    self.json_request("/api/preview",{"revision":rev})
                    done=self.done("preview")
                    return done,self.media(done["previewUrl"])

                def samples(data):
                    with wave.open(io.BytesIO(data),"rb") as wav:
                        self.assertEqual((wav.getframerate(),wav.getnchannels(),wav.getsampwidth(),
                            wav.getnframes()),(48000,2,3,57600))
                        raw=wav.readframes(wav.getnframes())
                    return [tuple(int.from_bytes(raw[k:k+3],"little",signed=True)
                        for k in (i,i+3)) for i in range(0,len(raw),6)]

                original_state,without=preview(state["revision"])
                edit={"name":"set_mix","arguments":{"revision":state["revision"],"trackId":track,
                      "changes":{"fadeInFrames":fi,"fadeOutFrames":fo}}}
                result=self.stdio(project,["--allow-edits"],[("tools/call",edit)])
                self.assertNotIn("error",result[2],result)
                changed=self.json_request("/api/state")
                self.assertEqual(changed["revision"],state["revision"]+1)
                self.assertIsNone(changed["previewUrl"])
                with self.assertRaises(HTTPError):
                    OPENER.open(original_state["previewUrl"],timeout=4)
                _,faded=preview(changed["revision"])
                old,new=samples(without),samples(faded)
                self.assertEqual(new[offset-1:offset+1],[(0,0),(0,0)])
                self.assertEqual(new[offset+length-1:offset+length+1],[(0,0),(0,0)])
                self.assertGreater(abs(old[offset][0]),100000)
                self.assertGreater(abs(old[offset+length-1][0]),100000)
                for index,weight in ((1,1/(fi-1)),(fi//2,(fi//2)/(fi-1)),(fi-1,1),
                    (length//2,1),(length-fo,1),(length-fo//2,(fo//2-1)/(fo-1)),
                    (length-2,1/(fo-1))):
                    for channel in range(2):
                        self.assertAlmostEqual(new[offset+index][channel],
                            old[offset+index][channel]*weight,delta=2)
                self.json_request("/api/export",{"revision":changed["revision"]})
                exported=self.done("export")
                self.assertEqual(Path(exported["exportPath"]).read_bytes(),faded)
                reset=self.json_request("/api/mix",{"revision":changed["revision"],
                    "trackId":track,"changes":{"fadeInFrames":0,"fadeOutFrames":0}})
                self.assertFalse({"fadeInFrames","fadeOutFrames"}&reset["project"]["tracks"][0].keys())
                _,restored=preview(reset["revision"])
                self.assertEqual(restored,without)
                self.assertEqual(sha256(path.read_bytes()).digest(),original)
            finally:
                stop(service)

    def test_export_after_preview_keeps_independent_bytes_and_rechecks_content(self):
        with TemporaryDirectory(prefix="Stillmix-reuse-qa-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token,new_empty=True)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                state=self.json_request("/api/state")
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":"master","changes":{"bpm":200,"bars":1}})
                source=project/"Inputs"/"Comparison.wav"

                def write_wav(path,value):
                    with wave.open(str(path),"wb") as wav:
                        wav.setparams((2,2,48000,0,"NONE","not compressed"))
                        wav.writeframes(struct.pack("<hh",value,-value)*4800)

                write_wav(source,4000)
                state=self.json_request("/api/import",{"revision":state["revision"],"name":source.name})
                rev=state["revision"]

                def bounce(kind):
                    self.json_request("/api/"+kind,{"revision":rev})
                    return self.done(kind)

                preview=bounce("preview")
                clip=self.media(preview["previewUrl"])
                staging=project/"Previews"/Path(urlsplit(preview["previewUrl"]).path).name
                initial=bounce("export")
                first=Path(initial["exportPath"])
                self.assertEqual(initial["previewUrl"],preview["previewUrl"])
                self.assertEqual(initial["report"],preview["report"])
                self.assertEqual(first.stat().st_mode & 0o777,0o600)
                self.assertFalse(os.path.samefile(first,staging))
                self.assertEqual(first.read_bytes(),clip)

                # Even if length and mtime match, ctime detects rewriting the preview.
                old=staging.stat()
                with staging.open("r+b") as tamper:
                    tamper.seek(60)
                    tamper.write(bytes([clip[60]^255]))
                os.utime(staging,ns=(old.st_atime_ns,old.st_mtime_ns))
                restored=bounce("export")
                self.assertIsNone(restored["previewUrl"])
                second=Path(restored["exportPath"])
                self.assertNotEqual(second,first)
                self.assertEqual(second.read_bytes(),clip)
                self.assertEqual(first.read_bytes(),clip)

                # Changing asset content without editing project revision invalidates both previews and reuse.
                newer=bounce("preview")
                self.assertEqual(self.media(newer["previewUrl"]),clip)
                old=source.stat()
                replacement=source.with_name(".next.wav")
                write_wav(replacement,8000)
                self.assertEqual(replacement.stat().st_size,old.st_size)
                os.utime(replacement,ns=(old.st_atime_ns,old.st_mtime_ns))
                os.replace(replacement,source)
                output=bounce("export")
                self.assertEqual(output["revision"],rev)
                self.assertIsNone(output["previewUrl"])
                self.assertNotEqual(output["report"],preview["report"])
                self.assertNotEqual(Path(output["exportPath"]).read_bytes(),clip)
                self.assertEqual(first.read_bytes(),clip)
                self.assertEqual(second.read_bytes(),clip)
            finally:
                stop(service)

    def test_batch_import_is_ordered_atomic_and_renders_both_distinct_channels(self):
        with TemporaryDirectory(prefix="Stillmix-batch-qa-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token,new_empty=True)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                state=self.json_request("/api/state")
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":"master","changes":{"bpm":200,"bars":1}})
                payloads=(('Guide.wav',48000,0,0),('Guitar.wav',44100,4000,0),('Piano.wav',96000,0,-6000))
                inputs={}
                for name,rate,left,right in payloads:
                    src=project/"Inputs"/name
                    with wave.open(str(src),"wb") as wav:
                        wav.setparams((2,2,rate,0,"NONE","not compressed"))
                        wav.writeframes(struct.pack("<hh",left,right)*(rate//5))
                    inputs[src]=sha256(src.read_bytes()).digest()
                corrupt=project/"Inputs"/"Broken.wav"
                corrupt.write_bytes(b"synthetic, intentionally not a WAV")
                inputs[corrupt]=sha256(corrupt.read_bytes()).digest()
                state=self.json_request("/api/import",{"revision":state["revision"],"name":"Guide.wav"})
                rev=state["revision"]
                self.json_request("/api/preview",{"revision":rev})
                before=self.done("preview")
                preview_before=self.media(before["previewUrl"])

                def batch(names, revision=rev):
                    return self.json_request("/api/import-batch",{"revision":revision,"names":names})

                for names in (["Guitar.wav","Broken.wav"],["Guitar.wav","Guide.wav"],
                              ["Piano.wav","Piano.wav"],["Guitar.wav","../Piano.wav"]):
                    with self.subTest(names=names),self.assertRaises(HTTPError) as rejected:
                        batch(names)
                    self.assertEqual(rejected.exception.code,400)
                    with rejected.exception as error:
                        detail=json.load(error)
                    if names[-1]=="Broken.wav":
                        self.assertEqual(detail.get("code"),"invalid-import-wav")
                        self.assertEqual(detail.get("filename"),"Broken.wav")
                    else:
                        self.assertEqual(set(detail),{"error"})
                    unchanged=self.json_request("/api/state")
                    self.assertEqual((unchanged["revision"], unchanged["project"], unchanged["previewUrl"]),
                        (rev,before["project"],before["previewUrl"]))
                self.assertEqual(self.media(before["previewUrl"]),preview_before)
                applied=batch(["Piano.wav","Guitar.wav"])
                self.assertEqual(applied["revision"],rev+1)
                self.assertEqual([t["file"] for t in applied["project"]["tracks"]],
                    ["Inputs/Guide.wav","Inputs/Piano.wav","Inputs/Guitar.wav"])
                self.assertIsNone(applied["previewUrl"])
                with self.assertRaises(HTTPError):
                    OPENER.open(before["previewUrl"],timeout=4)
                with self.assertRaises(HTTPError) as stale:
                    batch(["Piano.wav"])
                self.assertEqual(stale.exception.code,409)

                self.json_request("/api/preview",{"revision":rev+1})
                preview=self.done("preview")
                new=self.media(preview["previewUrl"])
                self.json_request("/api/export",{"revision":rev+1})
                out=self.done("export")
                self.assertEqual(Path(out["exportPath"]).read_bytes(),new)
                with wave.open(io.BytesIO(new),"rb") as wav:
                    self.assertEqual((wav.getframerate(),wav.getnchannels(),wav.getsampwidth()),(48000,2,3))
                    wav.setpos(500)
                    word=wav.readframes(1)
                    l,r=tuple(int.from_bytes(word[i:i+3],"little",signed=True) for i in (0,3))
                    self.assertGreater(l,100000)
                    self.assertLess(r,-100000)
                self.assertEqual({p:sha256(p.read_bytes()).digest() for p in inputs},inputs)
            finally:
                stop(service)

    def test_trim_keeps_only_selected_audio_with_placement_and_fades(self):
        with TemporaryDirectory(prefix="Stillmix-trim-qa-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token,new_empty=True)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                state=self.json_request("/api/state")
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":"master","changes":{"bpm":200,"bars":1}})
                rate=44100
                src=project/"Inputs"/"Marked clip.wav"
                with wave.open(str(src),"wb") as wav:
                    wav.setparams((2,2,rate,0,"NONE","not compressed"))
                    wav.writeframes(struct.pack("<hh",8000,0)*(rate//5)
                                   +struct.pack("<hh",0,-4500)*(rate//10)
                                   +struct.pack("<hh",-6000,0)*(rate//10))
                original=sha256(src.read_bytes()).digest()
                state=self.json_request("/api/import",{"revision":state["revision"],"name":src.name})
                stem=state["project"]["tracks"][0]["id"]
                placement, tin, tout=4800,9600,14400

                def mix(revision, **changes):
                    return self.json_request("/api/mix",{"revision":revision,"trackId":stem,"changes":changes})

                def bounced(kind,revision):
                    self.json_request("/api/"+kind,{"revision":revision})
                    return self.done(kind)

                positioned=mix(state["revision"],startFrame=placement,fadeInFrames=480,fadeOutFrames=480)
                old=bounced("preview",positioned["revision"])
                baseline=self.media(old["previewUrl"])
                for changes in ({"trimInFrame":14400,"trimOutFrame":9600},
                                {"trimInFrame":19200},{"trimOutFrame":19201}):
                    with self.subTest(changes=changes):
                        with self.assertRaises(HTTPError) as wrong:
                            mix(old["revision"],**changes)
                        self.assertEqual(wrong.exception.code,400)
                        again=self.json_request("/api/state")
                        self.assertEqual((again["revision"],again["previewUrl"]),
                            (old["revision"],old["previewUrl"]))
                edit={"name":"set_mix","arguments":{"revision":old["revision"],"trackId":stem,
                      "changes":{"trimInFrame":tin,"trimOutFrame":tout}}}
                denied=self.stdio(project,[],[("tools/call",edit)])
                self.assertIn("error",denied[2])
                result=self.stdio(project,["--allow-edits"],[("tools/call",edit)])
                self.assertNotIn("error",result[2],result)
                changed=self.json_request("/api/state")
                rev=changed["revision"]
                track=changed["project"]["tracks"][0]
                self.assertEqual(rev,old["revision"]+1)
                self.assertEqual((track["startFrame"],track["trimInFrame"],track["trimOutFrame"],
                    track["fadeInFrames"],track["fadeOutFrames"]),(placement,tin,tout,480,480))
                self.assertIsNone(changed["previewUrl"])
                result=bounced("preview",rev)
                self.assertEqual(result["report"]["tracks"][0]["placedFrames"],tout-tin)
                audio=self.media(result["previewUrl"])
                with wave.open(io.BytesIO(audio),"rb") as wav:
                    self.assertEqual((wav.getframerate(),wav.getnchannels(),wav.getsampwidth(),
                                      wav.getnframes()),(48000,2,3,57600))
                    raw=wav.readframes(wav.getnframes())
                kept=raw[placement*6:(placement+tout-tin)*6]
                self.assertFalse(any(raw[:placement*6])); self.assertFalse(any(raw[(placement+tout-tin)*6:]))
                # Left PCM opposite markers were intentionally confined outside the trim.
                self.assertFalse(any(kept[i+j] for i in range(0,len(kept),6) for j in range(3)))
                i=6*1000+3
                self.assertLess(int.from_bytes(kept[i:i+3],"little",signed=True),-100000)
                self.assertEqual(kept[:6]+kept[-6:],b"\0"*12)  # Existing fades still apply.
                out=bounced("export",rev)
                self.assertEqual(Path(out["exportPath"]).read_bytes(),audio)
                reset=mix(rev,trimInFrame=0,trimOutFrame=0)
                track=reset["project"]["tracks"][0]
                self.assertFalse({"trimInFrame","trimOutFrame"}&track.keys())
                self.assertEqual(self.media(bounced("preview",reset["revision"])["previewUrl"]),baseline)
                self.assertEqual(sha256(src.read_bytes()).digest(),original)
            finally:
                stop(service)

    def test_service_shutdown_stops_active_render_without_publishing_partial_wav(self):
        with TemporaryDirectory(prefix="Stillmix-quit-smoke-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token,new_empty=True)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                state=self.json_request("/api/state")
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":"master","changes":{"bpm":200,"bars":1}})
                short=project/"Inputs"/"First take.wav"
                with wave.open(str(short),"wb") as wav:
                    wav.setparams((2,2,48000,0,"NONE","not compressed"))
                    wav.writeframes(struct.pack("<hh",1000,-700)*4800)
                state=self.json_request("/api/import",{"revision":state["revision"],"name":short.name})
                self.json_request("/api/export",{"revision":state["revision"]})
                good=Path(self.done("export")["exportPath"])
                clean=good.read_bytes()

                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":"master","changes":{"bpm":60,"bars":16}})
                long=project/"Inputs"/"Long take.wav"
                # Long deterministic 96 kHz audio, written a second at a time.
                # The 64s mix can't complete between staging and the signal.
                with wave.open(str(long),"wb") as wav:
                    wav.setparams((2,2,96000,64*96000,"NONE","not compressed"))
                    block=struct.pack("<hh",2000,-1500)*96000
                    for _ in range(64): wav.writeframesraw(block)
                state=self.json_request("/api/import",{"revision":state["revision"],"name":long.name})
                before=(sha256(short.read_bytes()).digest(),sha256(long.read_bytes()).digest(),
                    (project/"project.json").read_bytes())
                self.json_request("/api/export",{"revision":state["revision"]})
                deadline=monotonic()+4
                while not list(good.parent.glob(".mix-*")):
                    if monotonic() >= deadline:
                        self.fail("A real export was never observed staging")
                    sleep(.01)
                began=monotonic()
                service.terminate()
                service.wait(timeout=5)
                elapsed=monotonic()-began
                self.assertEqual(service.returncode,0)
                self.assertLess(elapsed,5)
                print(f"Stopped active mix and removed stage in {elapsed:.3f} s",flush=True)
                self.assertEqual(list(good.parent.iterdir()),[good])
                self.assertEqual(good.read_bytes(),clean)
                self.assertEqual((sha256(short.read_bytes()).digest(),sha256(long.read_bytes()).digest(),
                    (project/"project.json").read_bytes()),before)
            finally:
                stop(service)

    def test_low_space_refuses_export_and_preserves_preview_for_retry(self):
        with TemporaryDirectory(prefix="Stillmix-budget-qa-") as d:
            project=Path(d)/"project"
            flag=Path(d)/"pretend-low-space"
            self.token=secrets.token_hex(32)
            # Simulate the OS's free-space report in a disposable service.
            # Never fill the actual disk, tmpfs or a project directory.
            child='''import os,runpy,shutil
from pathlib import Path
actual=shutil.disk_usage
flag=Path(os.environ["STILLMIX_TEST_LOW_SPACE_FLAG"])
def capacity(path):
    x=actual(path)
    return type(x)(x.total,x.total-1,1) if flag.exists() else x
shutil.disk_usage=capacity
runpy.run_module("service.httpd",run_name="__main__")
'''
            env=dict(os.environ,STILLMIX_TOKEN=self.token,STILLMIX_TEST_LOW_SPACE_FLAG=str(flag),
                     PYTHONDONTWRITEBYTECODE="1")
            service=sp.Popen([sys.executable,"-B","-c",child,"--project-dir",str(project),
                "--port","0","--new-empty"],cwd=ROOT,env=env,stdin=sp.DEVNULL,stdout=sp.PIPE)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                state=self.json_request("/api/state")
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":"master","changes":{"bpm":200,"bars":1}})
                src=project/"Inputs"/"Independent.wav"
                with wave.open(str(src),"wb") as wav:
                    wav.setparams((2,2,48000,0,"NONE","not compressed"))
                    wav.writeframes(struct.pack("<hh",1600,-2700)*4800)
                digest=sha256(src.read_bytes()).digest()
                state=self.json_request("/api/import",{"revision":state["revision"],"name":src.name})
                rev=state["revision"]
                self.json_request("/api/export",{"revision":rev})
                older=Path(self.done("export")["exportPath"])
                original=older.read_bytes()
                flag.touch()

                def no_space(kind):
                    self.json_request("/api/"+kind,{"revision":rev})
                    deadline=monotonic()+8
                    while monotonic()<deadline:
                        status=self.json_request("/api/state")
                        if status["job"]["state"] == "error":
                            self.assertIn("dung lượng",status["job"]["message"].casefold())
                            self.assertEqual(status["revision"],rev)
                            break
                        self.assertEqual(status["job"]["state"],"running",status["job"])
                        sleep(.03)
                    else:
                        self.fail("The low-space render failed to stop")
                    self.assertEqual(list(older.parent.iterdir()),[older])
                    return status

                self.assertIsNone(no_space("preview")["previewUrl"])
                flag.unlink()
                self.json_request("/api/preview",{"revision":rev})
                ready=self.done("preview")
                self.assertEqual(self.media(ready["previewUrl"]),original)
                flag.touch()
                self.assertEqual(no_space("export")["previewUrl"],ready["previewUrl"])
                self.assertEqual(self.media(ready["previewUrl"]),original)
                flag.unlink()
                self.json_request("/api/export",{"revision":rev})
                new=Path(self.done("export")["exportPath"])
                self.assertNotEqual(new,older)
                self.assertEqual(new.read_bytes(),original)
                self.assertEqual(older.read_bytes(),original)
                self.assertEqual(sha256(src.read_bytes()).digest(),digest)
            finally:
                stop(service)

    def test_max_duration_keeps_late_stem_and_final_pcm_frames(self):
        with TemporaryDirectory(prefix="Stillmix-long-arrangement-qa-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token,new_empty=True)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                state=self.json_request("/api/state")
                with self.assertRaises(HTTPError) as invalid:
                    self.json_request("/api/mix",{"revision":state["revision"],
                        "trackId":"master","changes":{"bpm":60,"bars":65}})
                self.assertEqual(invalid.exception.code,400)
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":"master","changes":{"bpm":60,"bars":64}})
                path=project/"Inputs"/"Late marker.wav"
                length=4800
                with wave.open(str(path),"wb") as f:
                    f.setparams((2,2,48000,0,"NONE","not compressed"))
                    f.writeframes(struct.pack("<hh",2000,-3500)*length)
                before=sha256(path.read_bytes()).digest()
                state=self.json_request("/api/import",{"revision":state["revision"],"name":path.name})
                track=state["project"]["tracks"][0]["id"]
                frames=256*48000
                onset=frames-length
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":track,"changes":{"startFrame":onset}})
                self.json_request("/api/preview",{"revision":state["revision"]})
                result=self.done("preview")
                self.assertEqual((result["report"]["frames"],result["report"]["duration"]),(frames,256.0))
                self.assertEqual(result["report"]["tracks"][0]["placedFrames"],length)
                request=Request(result["previewUrl"],headers={"Range":"bytes=-6"})
                with OPENER.open(request,timeout=10) as r:
                    self.assertEqual(r.status,206)
                    self.assertEqual(int(r.headers["Content-Length"]),6)
                    self.assertTrue(r.headers["Content-Range"].endswith("/"+str(44+6*frames)))
                    tail=r.read()
                self.json_request("/api/export",{"revision":state["revision"]})
                out=self.done("export")
                self.assertEqual(out["report"],result["report"])
                with wave.open(out["exportPath"],"rb") as f:
                    self.assertEqual((f.getframerate(),f.getnchannels(),f.getsampwidth(),f.getnframes()),
                        (48000,2,3,frames))
                    self.assertEqual(f.readframes(1),bytes(6))
                    f.setpos(onset-1)
                    self.assertEqual(f.readframes(1),bytes(6))
                    word=f.readframes(1)
                    self.assertGreater(int.from_bytes(word[:3],"little",signed=True),100000)
                    self.assertLess(int.from_bytes(word[3:],"little",signed=True),-100000)
                    f.setpos(frames-1)
                    self.assertEqual(f.readframes(1),tail)
                self.assertEqual(sha256(path.read_bytes()).digest(),before)
            finally:
                stop(service)

    def test_reversing_mix_edit_restores_exact_wav_and_honors_mcp_revision(self):
        with TemporaryDirectory(prefix="Stillmix-history-qa-") as d:
            project=Path(d)/"project"
            self.token=secrets.token_hex(32)
            service=start_service(project,self.token,new_empty=True)
            try:
                self.base=f"http://127.0.0.1:{await_port(service)}"
                state=self.json_request("/api/state")
                state=self.json_request("/api/mix",{"revision":state["revision"],
                    "trackId":"master","changes":{"bpm":200,"bars":1}})
                src=project/"Inputs"/"Take.wav"
                with wave.open(str(src),"wb") as f:
                    f.setparams((2,2,48000,0,"NONE","not compressed"))
                    f.writeframes(struct.pack("<hh",1200,4200)*4800)
                original=sha256(src.read_bytes()).digest()
                state=self.json_request("/api/import",{"revision":state["revision"],"name":src.name})
                clip=state["project"]["tracks"][0]
                stem=clip["id"]
                old={k:clip[k] for k in ("pan","gainDb")}
                edit={"pan":-1,"gainDb":-13}

                def mix(revision, changes):
                    return self.json_request("/api/mix",{"revision":revision,"trackId":stem,"changes":changes})

                def wav_at(revision):
                    self.json_request("/api/preview",{"revision":revision})
                    result=self.done("preview")
                    return result,self.media(result["previewUrl"])

                before,wav=wav_at(state["revision"])
                applied=mix(before["revision"],edit)
                self.assertEqual(applied["revision"],before["revision"]+1)
                self.assertIsNone(applied["previewUrl"])
                changed,other=wav_at(applied["revision"])
                self.assertNotEqual(wav,other)
                with wave.open(io.BytesIO(other),"rb") as f:
                    f.setpos(240)
                    one=f.readframes(1)
                    self.assertNotEqual(one[:3],bytes(3))
                    self.assertEqual(one[3:],bytes(3))
                reverted=mix(changed["revision"],old)
                self.assertEqual(reverted["revision"],changed["revision"]+1)
                restored,again=wav_at(reverted["revision"])
                self.assertEqual(again,wav)
                self.assertEqual(restored["report"],before["report"])
                repeat=mix(restored["revision"],edit)
                self.assertEqual(wav_at(repeat["revision"])[1],other)
                peer=self.stdio(project,["--allow-edits"],[("tools/call",{"name":"set_mix",
                    "arguments":{"trackId":stem,"revision":repeat["revision"],"changes":{"gainDb":-2}}})])
                self.assertNotIn("error",peer[2],peer)
                with self.assertRaises(HTTPError) as conflict:
                    mix(repeat["revision"],old)
                self.assertEqual(conflict.exception.code,409)
                now=self.json_request("/api/state")
                self.assertEqual(now["project"]["tracks"][0]["gainDb"],-2)
                self.assertEqual(now["revision"],repeat["revision"]+1)
                self.assertEqual(sha256(src.read_bytes()).digest(),original)
            finally:
                stop(service)

if __name__=="__main__":
    unittest.main()
