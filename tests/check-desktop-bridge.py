"""Exercise the actual authorized loopback bridge and independently decode mix WAV."""
from hashlib import sha256
import io
import json
from pathlib import Path
import secrets
import subprocess as sp
import sys
from tempfile import TemporaryDirectory
from time import monotonic, sleep
import unittest
from urllib.error import HTTPError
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

if __name__=="__main__":
    unittest.main()
