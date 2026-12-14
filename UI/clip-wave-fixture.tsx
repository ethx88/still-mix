// A test-only entry point, excluded from the launcher. It supplies a row as
// a plain input prop; no production session schema, route or permission change.
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { Arrangement } from "./arrangement";
import { Action } from "./controls";
import { session } from "./session";
import type { SourcePeaks } from "./clip-wave";

function Fixture() {
  const m=session();
  const source=()=>(m.state() as {testRow?:SourcePeaks}|null)?.testRow;
  const ignore=()=>{};
  return <Window id="main" title="Arrangement">
    <View style={{flex:1,backgroundColor:"#111216"}}>
      <Action id="refresh" title="Đồng bộ" disabled={m.pending()} run={()=>{void m.run("state");}}/>
      <Action id="draft" title="Nhập mốc" run={()=>m.setTrimDraft("keys",
        m.trimDraft("keys")?undefined:{baseIn:0,baseOut:0,inText:"0,3"})}/>
      <If when={m.tracks().length>0}>
        <Arrangement m={m} sourcePeaks={source()} snap={false} panel={false}
          choose={id=>m.selected.set(id)} toggleSnap={ignore} add={ignore} mixer={ignore}/>
      </If>
    </View>
  </Window>;
}
mount(Fixture);
