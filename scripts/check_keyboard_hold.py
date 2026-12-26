#!/usr/bin/env python3
"""Exercise the real NSH Web keyboard focus/save path with held loopback replies."""
from argparse import ArgumentParser
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import secrets
import select
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import unquote, urlsplit
import wave

from session import ROOT, require_nsh, stage_ui
sys.path.insert(0, str(ROOT))
from service.httpd import Handler, Session
from service.project import Store


class NavigationContext(RuntimeError):
    pass


class CDP:
    """Chromium's NUL-delimited debugging pipe, with no external listener."""
    def __init__(self, browser, profile):
        child_in, self.send = os.pipe()
        self.recv, child_out = os.pipe()
        try:
            self.proc = subprocess.Popen(
                ["sh", "-c", 'exec 3<&"$1"; exec 4>&"$2"; shift 2; exec "$@"',
                 "stillmix-cdp", str(child_in), str(child_out), str(browser),
                 "--headless", "--remote-debugging-pipe", "--no-first-run",
                 "--disable-background-networking", "--disable-dev-shm-usage",
                 "--mute-audio", f"--user-data-dir={profile}", "about:blank"],
                pass_fds=(child_in, child_out), stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
        finally:
            os.close(child_in)
            os.close(child_out)
        self.buf = b""
        self.seq = 0
        self.page = None
        self.errors = []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        try:
            self.proc.terminate()
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait(timeout=5)
        finally:
            os.close(self.send)
            os.close(self.recv)

    def call(self, method, **params):
        self.seq += 1
        request = dict(id=self.seq, method=method, params=params)
        if self.page:
            request["sessionId"] = self.page
        with os.fdopen(os.dup(self.send), "wb") as stream:
            stream.write(json.dumps(request, ensure_ascii=True).encode() + b"\0")
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if b"\0" not in self.buf:
                readable, _, _ = select.select([self.recv], [], [], max(0, deadline - time.monotonic()))
                if not readable:
                    break
                chunk = os.read(self.recv, 65536)
                if not chunk:
                    raise RuntimeError("Chromium debugging pipe closed")
                self.buf += chunk
                continue
            packet, self.buf = self.buf.split(b"\0", 1)
            reply = json.loads(packet)
            if reply.get("method") == "Runtime.exceptionThrown":
                self.errors.append(reply["params"]["exceptionDetails"].get("text"))
            if reply.get("id") == self.seq:
                if "error" in reply:
                    message = reply["error"].get("message","")
                    if method=="Runtime.evaluate" and ("context" in message.lower() or "navigat" in message.lower()):
                        raise NavigationContext(message)
                    raise AssertionError((method,message))
                return reply.get("result", {})
        raise TimeoutError("Chromium call timed out: " + method)

    def go(self, url):
        target = self.call("Target.createTarget", url="about:blank")["targetId"]
        self.call("Target.activateTarget", targetId=target)
        self.page = self.call("Target.attachToTarget", targetId=target, flatten=True)["sessionId"]
        self.call("Page.bringToFront")
        self.call("Runtime.enable")
        self.call("Accessibility.enable")
        self.call("Emulation.setDeviceMetricsOverride", width=1024, height=660,
                  deviceScaleFactor=1, mobile=False)
        self.call("Emulation.setEmulatedMedia", features=[{"name": "prefers-color-scheme", "value": "dark"}])
        self.call("Page.navigate", url=url)

    def js(self, expression, by_value=True):
        response = self.call("Runtime.evaluate", expression=expression, returnByValue=by_value)
        if "exceptionDetails" in response:
            raise AssertionError("Chromium fixture expression failed")
        result = response["result"]
        return result.get("value") if by_value else result.get("objectId")

    def wait(self, condition, why, *, startup=False):
        end = time.monotonic() + (20 if startup else 7)
        while time.monotonic() < end:
            try:
                result = condition()
            except NavigationContext:
                if not startup:
                    raise
                result = None
            if result:
                return result
            time.sleep(.04)
        raise AssertionError((why, self.active(), self.errors))

    def rect(self, testid):
        return self.js("""(()=>{const e=document.querySelector(%s); if(!e)return null;
            const r=e.getBoundingClientRect(); return r.width&&r.height?[r.x+r.width/2,r.y+r.height/2]:null;
        })()""" % json.dumps('[data-testid="'+testid+'"]'))

    def click(self, testid):
        x, y = self.wait(lambda: self.rect(testid), "Missing " + testid)
        self.call("Input.dispatchMouseEvent", type="mousePressed", x=x, y=y, button="left", clickCount=1)
        self.call("Input.dispatchMouseEvent", type="mouseReleased", x=x, y=y, button="left", clickCount=1)

    def key(self, key):
        code, vk = {"Tab": ("Tab", 9), "ArrowRight": ("ArrowRight", 39)}[key]
        args = dict(key=key, code=code, windowsVirtualKeyCode=vk, nativeVirtualKeyCode=vk)
        self.call("Input.dispatchKeyEvent", type="rawKeyDown", **args)
        self.call("Input.dispatchKeyEvent", type="keyUp", **args)

    def active(self):
        return self.js("""(()=>{const e=document.activeElement;
            return [e?.getAttribute('aria-label'),e?.getAttribute('aria-valuenow'),
                    e?.getAttribute('aria-busy'),e?.getAttribute('role')];
        })()""")

    def assert_ax(self, label):
        node = self.js("document.activeElement", by_value=False)
        backend = self.call("DOM.describeNode", objectId=node)["node"]["backendNodeId"]
        ax = next(x for x in self.call("Accessibility.getPartialAXTree", backendNodeId=backend,
                                      fetchRelatives=False)["nodes"] if x.get("backendDOMNodeId")==backend)
        props = {p["name"]:p["value"]["value"] for p in ax.get("properties",()) if "value" in p["value"]}
        assert (ax.get("role",{}).get("value"),ax.get("name",{}).get("value"))==("slider",label),(label,ax)
        assert props.get("focused") is True,(label,props)
        assert not props.get("disabled"),(label,props)


class HeldSession(Session):
    def __init__(self, *args):
        super().__init__(*args)
        self.gate = threading.Lock()
        self.calls = []
        self.pending = None
        self.releases = 0

    def api(self, op=None, body=None):
        if op != "mix":
            return super().api(op, body)
        with self.gate:
            self.calls.append(body)
            assert self.pending is None, "unexpected concurrent mix request"
            pending = self.pending = threading.Event()
        try:
            if not pending.wait(10):
                raise ValueError("Keyboard test did not release the held mix")
            reply = super().api(op, body)
            with self.gate:
                self.releases += 1
            return reply
        finally:
            with self.gate:
                self.pending = None

    def witness(self):
        with self.gate:
            return list(self.calls), self.pending, self.releases


class FixtureHandler(Handler):
    def send_response(self, code, message=None):
        path=urlsplit(self.path).path
        label=path if path.startswith("/api/") else ("entry" if path=="/" else "asset:"+Path(path).suffix)
        self.server.events.append((self.command,label,code))
        super().send_response(code,message)

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path.startswith(("/api/", "/media/")):
            return super().do_GET()
        f = self.server.assets.get("/index.html" if path == "/" else path)
        if not f or self.headers.get("Host") != self.server.session.host:
            return self.send_error(404)
        raw = f.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(f.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        try:
            self.wfile.write(raw)
        except (BrokenPipeError,ConnectionResetError):
            pass  # A navigation or Chrome shutdown can abandon an asset.


def project(root, kind):
    inputs=root/"Inputs"
    inputs.mkdir(parents=True)
    tracks=[]
    for i,file in enumerate(("Jazz.wav","Jazz .wav"),1):
        with wave.open(str(inputs/file),"wb") as out:
            out.setparams((1,2,48000,0,"NONE",""));out.writeframes(b"\x00\x10"*20000)
        t=dict(id=f"stem{i}",name="Jazz",instrument="wav",file="Inputs/"+file,
            gainDb=0,pan=0,solo=False,mute=False,lowDb=0,highDb=0,send=0)
        t.update(fadeInFrames=13807,fadeOutFrames=13219) if kind=="fade" else t.update(startFrame=4807)
        tracks.append(t)
    (root/"project.json").write_text(json.dumps({"revision":7,"project":{
        "name":"Held keyboard fixture","bpm":120,"bars":1,"masterDb":0,"tracks":tracks}}))
    return Store(root, initialize=True)


def run(nsh, browser, work, kind):
    work.mkdir()
    store=project(work/"project",kind)
    state_test_track=store.read().project["tracks"][0]
    token=secrets.token_hex(32)
    with ThreadingHTTPServer(("127.0.0.1",0),FixtureHandler) as http:
        state=http.session=HeldSession(store,token,http.server_port)
        http.events=[]
        try:
            ui=stage_ui(ROOT,work,http.server_port,token)
            subprocess.run([nsh,"package","--target","web","-o",str(work/"dist")],
                           cwd=ui,check=True,timeout=120)
            index,=list((work/"dist").rglob("index.html"))
            http.assets={"/"+f.relative_to(index.parent).as_posix():f for f in index.parent.rglob("*")
                         if f.is_file() and not f.is_symlink()}
            thread=threading.Thread(target=http.serve_forever,daemon=True)
            thread.start()
            try:
                with CDP(browser,work/"chrome") as tab:
                    tab.go("http://"+state.host)
                    try:
                        tab.wait(lambda:tab.js("""(()=>{
                            const h=document.querySelector('[data-testid=heading]');
                            return h?.getAttribute('aria-label')==='Held keyboard fixture'&&h.getBoundingClientRect().height>0;
                        })()"""),"app did not load fixture",startup=True)
                        assert ("GET","/api/state",200) in http.events
                    except Exception:
                        print("Startup:",json.dumps({
                            "httpEvents":http.events[-32:],
                            "ui":tab.js("""(()=>({
                                navigation:location.protocol,ready:document.readyState,visible:document.visibilityState,
                                title:document.title,heading:document.querySelector('[data-testid=heading]')?.getAttribute('aria-label'),
                                bodyPrefix:document.body?.innerText?.slice(0,210),
                                buttons:[...document.querySelectorAll('[data-testid]')].slice(0,10).map(e=>e.dataset.testid),
                                bootScripts:[...document.scripts].map(s=>s.type)
                            }))()"""),
                            "runtimeExceptions":tab.errors},ensure_ascii=False),flush=True)
                        raise
                    tab.click("nav-mix")
                    tab.click("select-stem2")
                    if kind=="fade":
                        tab.click("wav-fades")
                        tab.click("select-stem2")
                        # The heading has two explicit keyboard stops:
                        # precise gain and rename, before the inspector fields.
                        count=9
                        steps=(("Fade vào","fadeInFrames",(13824,13872)),
                               ("Fade ra","fadeOutFrames",(13248,13296)))
                    else:
                        # Two one-sample nudge buttons and the exact sample
                        # entry sit after the coarse placement controls.
                        count=17
                        steps=(("Âm trầm","lowDb",(.5,1)),
                               ("Âm cao","highDb",(.5,1)),
                               ("Độ vang","send",(.01,.02)))
                    gain_entry_stop=False
                    for _ in range(count):
                        tab.key("Tab")
                        gain_entry_stop |= tab.active()[0]=="Nhập âm lượng chính xác của Kênh 2 · Jazz"
                    assert gain_entry_stop, "skipped the new exact-gain keyboard stop"
                    expected=[]
                    for group,(label,field,values) in enumerate(steps):
                        if group:
                            tab.key("Tab")
                        for value in values:
                            revision=7+len(expected)
                            tab.wait(lambda:tab.active()[0]==label,"selected wrong slider")
                            tab.key("ArrowRight")
                            expected.append({"revision":revision,"trackId":"stem2","changes":{field:value}})
                            busy=label+" · Đang lưu"
                            hold=tab.wait(lambda:state.witness()[1],"mix did not enter hold")
                            try:
                                tab.wait(lambda:tab.active()[0]==busy and
                                    tab.js("document.body.innerText.includes('Đang đồng bộ…')"),"missing pending state")
                                tab.assert_ax(busy)
                                assert state.snap.revision==revision and state.witness()==(expected,hold,len(expected)-1)
                                tab.key("ArrowRight")
                                assert state.witness()==(expected,hold,len(expected)-1),"extra key queued a save"
                                tab.assert_ax(busy)
                                assert tab.js("document.body.innerText.includes('Đang đồng bộ…')")
                            finally:
                                hold.set()
                            def settled():
                                current, raw, _, _ = tab.active()
                                return (current==label and raw is not None and float(raw)==value and
                                        not tab.js("document.body.innerText.includes('Đang đồng bộ…')"))
                            tab.wait(settled,"wrong committed control/value")
                            tab.assert_ax(label)
                            assert state.witness()==(expected,None,len(expected))
                            assert state.snap.revision==revision+1
                    assert tab.js("document.querySelector('[data-testid=channel-name]')?.getAttribute('aria-label')")=="Kênh 2 · Jazz"
                    assert not tab.errors,tab.errors
                    checked=store.read()
                    assert checked.revision==7+len(expected)
                    assert all(checked.project["tracks"][1][f]==v[-1] for _,f,v in steps)
                    assert checked.project["tracks"][0]==state_test_track
            finally:
                http.shutdown()
                thread.join()
        finally:
            state.close()
    return len(expected)


def check(nsh, browser, work):
    for kind in ("fade","inspector"):
        n=run(nsh,browser,work/kind,kind)
        print(f"✓ {kind} keyboard on real packed NSH Chromium: {n} exact saves and held extra keys rejected",flush=True)


def browser_path(explicit):
    p=explicit or next((shutil.which(x) for x in ("google-chrome","chromium","chromium-browser","microsoft-edge") if shutil.which(x)),None)
    if not p:
        raise SystemExit("Cần đường dẫn Chrome/Chromium/Edge qua --browser để kiểm tra phím trên Web.")
    return Path(p).resolve()


if __name__=="__main__":
    p=ArgumentParser(description=__doc__)
    p.add_argument("--browser")
    a=p.parse_args()
    with tempfile.TemporaryDirectory(prefix="Stillmix-held-keyboard-") as temp:
        check(require_nsh(),browser_path(a.browser),Path(temp))
