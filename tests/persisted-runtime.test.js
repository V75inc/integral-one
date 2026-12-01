"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { adoptPersistedRuntime } = require("../desktop/runtime-updates/persisted-runtime");
function fixture(t, version = "0.1.1rc63+local10") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "one-persisted-runtime-"));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const root = path.join(dir,"runtime-updates"), home = path.join(dir,"core"), wheel = path.join(dir,"integral_core-0.1.1rc68-py3-none-any.whl");
  for(const p of [root,home,path.join(home,"one-account")]) fs.mkdirSync(p);
  fs.writeFileSync(wheel,"fixture reviewed wheel");
  const file = path.join(home,"installation.json"), original = {installation_id:"fixture",deployment_profile:"desktop_single_user",runtime_python:path.join(dir,"prior/bin/python"),encryption_key:"fixture key"};
  fs.writeFileSync(file,JSON.stringify(original)); fs.writeFileSync(path.join(home,"record"),"retained record"); fs.writeFileSync(path.join(home,"one-account/setup-key.json"),"fixture account");
  const commands=[];let current=version,running=false,failure=false;
  const config=()=>JSON.parse(fs.readFileSync(file,"utf8"));
  const identity=h=>({keys:{key:JSON.parse(fs.readFileSync(path.join(h,"installation.json"),"utf8")).encryption_key},accounts:{key:fs.readFileSync(path.join(h,"one-account/setup-key.json"),"utf8")}});
  const cliRunner=async (_cli,args)=>{
    commands.push(args[0]);
    if(args[0]==="status") return {state:running?"ready":"stopped",version:current,installation_id:"fixture",pid:running?123:null,process_created:running?10:null};
    if(args[0]==="upgrade"){
      assert.equal(running,false);assert.deepEqual(args,["upgrade","--home",home,"--wheel",wheel,"--json"]);
      fs.writeFileSync(file,JSON.stringify({...config(),runtime_python:path.join(dir,"next/bin/python")}));
      if(failure){fs.writeFileSync(path.join(home,"record"),"partial trial");throw Error("synthetic upgrade failed");}
      current="0.1.1rc68";running=true;return {state:"ready",version:current,started:true,installation_id:"fixture",pid:123,process_created:10};
    }
    assert.deepEqual(args,["stop","--home",home,"--json","--if-pid","123","--if-created","10"]);running=false;return {state:"stopped"};
  };
  const args={root,home,cli:{file:"uv",args:["tool","run","--from",wheel,"integral"]},version:"0.1.1rc68",cliRunner,copyHome:(from,to)=>fs.cpSync(from,to,{recursive:true}),identity};
  return {args,commands,config,original,home,root,fail:()=>failure=true,startForeign:()=>running=true};
}
test("old RC63 persisted interpreter adopts exact RC68 once, retains identity and data",async t=>{
  const f=fixture(t);await adoptPersistedRuntime(f.args);await adoptPersistedRuntime(f.args);
  assert.equal(f.commands.filter(x=>x==="upgrade").length,1);assert.equal(f.commands.filter(x=>x==="stop").length,1);
  assert.notEqual(f.config().runtime_python,f.original.runtime_python);assert.equal(f.config().encryption_key,f.original.encryption_key);assert.equal(fs.readFileSync(path.join(f.home,"record"),"utf8"),"retained record");
  const journal=JSON.parse(fs.readFileSync(path.join(f.root,"persisted-runtime.json")));assert.equal(journal.phase,"complete");assert.equal(JSON.parse(fs.readFileSync(path.join(journal.snapshot,"installation.json"))).runtime_python,f.original.runtime_python);
});
test("a live workspace is not stopped to adopt a selected installer",async t=>{const f=fixture(t);f.startForeign();await assert.rejects(adoptPersistedRuntime(f.args),/Close the existing workspace/);assert.ok(!f.commands.includes("upgrade"));assert.deepEqual(f.config(),f.original);});
test("a newer persisted runtime is not downgraded by an older installer",async t=>{const f=fixture(t,"0.1.1rc69");await assert.rejects(adoptPersistedRuntime(f.args),/newer Core/);assert.ok(!f.commands.includes("upgrade"));assert.deepEqual(f.config(),f.original);});
test("failed cold trial restores original workspace and retains partial copy",async t=>{const f=fixture(t);f.fail();await assert.rejects(adoptPersistedRuntime(f.args),/previous workspace was restored/);assert.deepEqual(f.config(),f.original);assert.equal(fs.readFileSync(path.join(f.home,"record"),"utf8"),"retained record");const j=JSON.parse(fs.readFileSync(path.join(f.root,"persisted-runtime.json")));assert.equal(j.phase,"restored");assert.equal(fs.readFileSync(path.join(j.retained,"record"),"utf8"),"partial trial");});
test("an interrupted adoption preserves a still-running workspace and its cold snapshot",async t=>{
  const f=fixture(t);const snapshot=path.join(path.dirname(f.home),".one-selection-snapshot-12345678-1234-1234-1234-123456789abc");fs.cpSync(f.home,snapshot,{recursive:true});
  fs.writeFileSync(path.join(f.root,"persisted-runtime.json"),JSON.stringify({schemaVersion:1,phase:"trial",home:f.home,snapshot,identity:f.args.identity(f.home),version:"0.1.1rc68",installationId:"fixture"}));
  f.startForeign();await assert.rejects(adoptPersistedRuntime(f.args),/Close the existing workspace/);assert.ok(!f.commands.includes("stop"));assert.ok(fs.existsSync(snapshot));assert.deepEqual(f.config(),f.original);
});
test("a fresh home without a persisted interpreter keeps the normal launcher path",async t=>{const f=fixture(t);delete f.original.runtime_python;fs.writeFileSync(path.join(f.home,"installation.json"),JSON.stringify(f.original));await adoptPersistedRuntime(f.args);assert.deepEqual(f.commands,[]);assert.deepEqual(f.config(),f.original);});
