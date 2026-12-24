import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { forHost, hostCapabilities } from '../lib/preset.js'

const alpha='0.4.0-alpha.1'
const persona={id:'persona',name:'@deepseek-ai/dsh-persona'}
const native={id:'tool-subagent',name:'@deepseek-ai/dsh-tool-subagent',config:{modelSelection:true,modelSelectionSettings:true}}
const removed={id:'workflow-ptc',name:'@deepseek-ai/dsh-workflow-ptc'}
const group={id:'delegation',name:'cordis:group',config:[native,removed,{id:'tool-workflow',name:'@deepseek-ai/dsh-tool-workflow'}]}
const base={id:'design',plugins:[persona,group,{id:'design-tool',name:'dsh-design-studio/tool'}]}
test('0.4.x compilation is isolated from neighboring series and persisted config',()=>{
 for(const v of ['0.3.0-rc.4','0.3.0-rc.5','0.5.0-alpha.1','0.5.0',''])assert.equal(forHost(base,v),base)
 const original=JSON.stringify(base), result=forHost(base,alpha)
 assert.deepEqual(result.plugins.map(p=>p.id),['persona','progress-updates','tool-subagent','design-tool'])
 assert.deepEqual(result.plugins[2].config,{modelSelection:true})
 assert.equal(JSON.stringify(base),original)
 assert.deepEqual(forHost(result,alpha),result)
 for(const v of ['0.4.0-alpha.2','0.4.0-rc.1','0.4.0','0.4.1-alpha.1','0.4.1','0.4.99'])assert.deepEqual(forHost(base,v),result,v)
})
test('preserve explicit user file-tool overrides and unrelated rows',()=>{
 const extra={id:'hello',name:'independent'}
 const cfg={plugins:[persona,{id:'progress-updates',name:'custom-progress'},extra,{id:'tool-fs',config:{applyPatch:false,extra:1}},{id:'tool-fs',config:{applyPatch:{expression:true},extra:1}}]}
 const r=forHost(cfg,alpha);assert.equal(r.plugins.filter(x=>x.id==='progress-updates').length,1);assert.equal(r.plugins[2],extra);assert.equal(r.plugins[3],cfg.plugins[3]);assert.deepEqual(r.plugins[4].config,{extra:1})
})

test('a disabled or guarded delegation group is never activated by flattening',()=>{
 for(const disabled of [true,{expr:'settings.enabled'}]){const guarded={...group,disabled};assert.equal(forHost({plugins:[guarded]},alpha).plugins[0],guarded)}
})

test('detect optional 0.4 capabilities without presuming future packages exist',()=>{
 const noProgress=forHost(base,alpha,{progressUpdates:false,legacyWorkflow:false})
 assert.deepEqual(noProgress.plugins.map(p=>p.id),['persona','tool-subagent','design-tool'])
 const retained=forHost(base,'0.4.1',{progressUpdates:true,legacyWorkflow:true})
 assert.equal(retained.plugins.find(p=>p.id==='delegation'),group)
})

test('resolve concrete capabilities from the host profile and reject stale 0.3 package copies',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-host-caps-'))
 const pkg=(name,version)=>{const p=path.join(dir,'node_modules','@deepseek-ai',name);fs.mkdirSync(p,{recursive:true});fs.writeFileSync(path.join(p,'package.json'),JSON.stringify({name:`@deepseek-ai/${name}`,version,exports:{'./package.json':'./package.json'}}))}
 const fresh=()=>hostCapabilities(path.join(dir,'noop.js'))
 try{
   assert.deepEqual(fresh(),{progressUpdates:false,legacyWorkflow:false})
   pkg('dsh-progress-updates','0.4.0-alpha.1')
   pkg('dsh-workflow-ptc','0.4.1');pkg('dsh-tool-workflow','0.3.0-rc.5')
   assert.deepEqual(fresh(),{progressUpdates:true,legacyWorkflow:false})
   // Separate profile since Node caches JSON package loads.
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
})
