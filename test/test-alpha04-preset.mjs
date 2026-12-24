import test from 'node:test'
import assert from 'node:assert/strict'
import { forHost } from '../lib/preset.js'

const alpha='0.4.0-alpha.1'
const persona={id:'persona',name:'@deepseek-ai/dsh-persona'}
const native={id:'tool-subagent',name:'@deepseek-ai/dsh-tool-subagent',config:{modelSelection:true,modelSelectionSettings:true}}
const removed={id:'workflow-ptc',name:'@deepseek-ai/dsh-workflow-ptc'}
const group={id:'delegation',name:'cordis:group',config:[native,removed,{id:'tool-workflow',name:'@deepseek-ai/dsh-tool-workflow'}]}
const base={id:'design',plugins:[persona,group,{id:'design-tool',name:'dsh-design-studio/tool'}]}
test('only compiled for the exact lab host; no mutation of persisted or stable config',()=>{
 for(const v of ['0.3.0-rc.4','0.3.0-rc.5','0.4.0-alpha.2','0.4.0',''])assert.equal(forHost(base,v),base)
 const original=JSON.stringify(base), result=forHost(base,alpha)
 assert.deepEqual(result.plugins.map(p=>p.id),['persona','progress-updates','tool-subagent','design-tool'])
 assert.deepEqual(result.plugins[2].config,{modelSelection:true})
 assert.equal(JSON.stringify(base),original)
 assert.deepEqual(forHost(result,alpha),result)
})
test('preserve explicit user file-tool overrides and unrelated rows',()=>{
 const extra={id:'hello',name:'independent'}
 const cfg={plugins:[persona,{id:'progress-updates',name:'custom-progress'},extra,{id:'tool-fs',config:{applyPatch:false,extra:1}},{id:'tool-fs',config:{applyPatch:{expression:true},extra:1}}]}
 const r=forHost(cfg,alpha);assert.equal(r.plugins.filter(x=>x.id==='progress-updates').length,1);assert.equal(r.plugins[2],extra);assert.equal(r.plugins[3],cfg.plugins[3]);assert.deepEqual(r.plugins[4].config,{extra:1})
})

test('a disabled or guarded delegation group is never activated by flattening',()=>{
 for(const disabled of [true,{expr:'settings.enabled'}]){const guarded={...group,disabled};assert.equal(forHost({plugins:[guarded]},alpha).plugins[0],guarded)}
})
