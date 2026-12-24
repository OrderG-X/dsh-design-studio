// Run from a checkout with Chrome/Edge installed: node e2e/issue58-measure.mjs
// Drives the shipped preview_page and check_design tools, using an isolated real store and browser.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createSessionStore, createTracker } from '../lib/core.js'
import { createHub } from '../lib/serve.js'
import { createBrowser } from '../lib/browser.js'
import { previewTool } from '../lib/tools/preview.js'
import { checkTool } from '../lib/tools/inspect.js'
import { studio } from '../lib/tools/shared.js'
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'studio-58-'))
const root = path.join(tmp,'mixed'); fs.mkdirSync(root)
const html = (title,meta) => '<!doctype html><meta charset="utf-8"><meta name="dsh-design" content="'+meta+'"><title>'+title+'</title><style>*{box-sizing:border-box}body{margin:0;background:#172437;color:white;font:20px sans-serif}main{padding:40px}h1{font-size:34px}.grid{display:flex;gap:16px}.grid article{flex:1;padding:20px;background:#283e58;border:1px solid #6084a0}</style><main><h1>'+title+'</h1><div class="grid"><article>Design overview</article><article>Preview workspace</article></div></main>'
fs.writeFileSync(path.join(root,'a.html'),html('Desktop workspace','desktop windows'))
fs.writeFileSync(path.join(root,'b.html'),html('Setup window','desktop 640x440'))
fs.writeFileSync(path.join(root,'old.html'),html('Legacy',''))
fs.writeFileSync(path.join(root,'saved.html'),html('Saved',''))
fs.writeFileSync(path.join(root,'page-settings.json'),JSON.stringify({screens:{'saved.html':{original:{kind:'desktop',size:'1100x700'}}}}))
const hub = createHub()
const store = createSessionStore(path.join(tmp,'sessions.json'))
const fresh = () => createTracker({open:hub.open,store,transactionBase:path.join(tmp,'tx')})
const chrome = createBrowser()
const log = []
const out = process.env.ISSUE58_EVIDENCE
if(out)fs.mkdirSync(out,{recursive:true})
let stage=''
studio.browser = {available:()=>chrome.available(), withPage:(opt,fn)=>chrome.withPage(opt,async page=>{
  const wh = await page.eval('[innerWidth,innerHeight]')
  log.push([path.basename(new URL(opt.url).pathname),...wh])
  if(out && ['switched-a','switched-b','reopened-a'].includes(stage))fs.writeFileSync(path.join(out,stage+'-'+log.length+'.png'),await page.shot({format:'png'}))
  return fn(page)
})}
studio.log = e=>console.error(e.message)
const ex = {agent:{session:{id:'s58'}}}
async function check(name,screens,sizes,expect){
 stage=name;log.length=0
 const r = await checkTool.execute({screens,sizes,images:false},ex)
 console.log(name,JSON.stringify(log),r.text.split('\n')[0])
 assert.ok(r.text.includes('用无头浏览器按真实尺寸量了'), r.text)
 assert.ok(log.length, 'expected a real browser measurement')
 assert.deepEqual(log.map(x=>x.join('/')).sort(),expect.slice().sort())
}
try{
 assert.ok(chrome.available(),'Install Chrome to run this test')
 studio.tracker=fresh()
 await previewTool.execute({target:path.join(root,'b.html'),kind:'desktop',size:'640x440',devices:['640x440']},ex)
 for (const pass of ['switched','reopened']) {
   if(pass==='reopened') { studio.tracker=fresh(); await studio.tracker.readySnapshot('s58') }
   const key=studio.tracker.snapshot('s58').targetKey
   await studio.tracker.setView('s58',{targetKey:key,focus:'a.html',view:'canvas'})
   await check(pass+'-a',['a.html'],undefined,['a.html/1280/800'])
   await check(pass+'-b',['b.html'],undefined,['b.html/640/440'])
   await check(pass+'-explicit',['a.html'],['640x440'],['a.html/640/440'])
   await check(pass+'-again',['a.html'],undefined,['a.html/1280/800'])
 }
 // Pre-existing projects: no HTML declaration, but a saved original, an explicit override,
 // reset-to-source, an undeclared legacy page, and an intentional responsive matrix.
 const targetKey=studio.tracker.snapshot('s58').targetKey
 const set=async settings => studio.tracker.setView('s58',{targetKey,settings:{target:targetKey,...settings}})
 await set({originals:{'a.html':{kind:'desktop',size:'1280x800'}}})
 await set({page:'a.html',current:{kind:'desktop',size:'900x600'}})
 await check('user-override',['a.html'],undefined,['a.html/900/600'])
 await set({page:'a.html',current:{kind:'desktop',size:'1280x800'},followSource:true})
 await check('reset-source',['a.html'],undefined,['a.html/1280/800'])
 await set({devices:[]})
 await check('no-devices',['a.html'],undefined,['a.html/1280/800'])
 // No original and no declaration: a historical session with a size still works.
 await check('legacy-fallback',['old.html'],undefined,['old.html/640/440'])
 await check('saved-original',['saved.html'],undefined,['saved.html/1100/700'])
}finally{chrome.stop();hub.closeAll();fs.rmSync(tmp,{recursive:true,force:true})}
