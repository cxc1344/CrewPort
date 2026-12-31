import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {createInterface} from 'node:readline'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
const home=mkdtempSync(join(tmpdir(),'crewport-tests-')), addr='127.0.0.1'
let calls=0
const mock=createServer(async(req,res)=>{
  const chunks=[]
  for await(const chunk of req)chunks.push(chunk)
  const model='crew-smoke'
  if(req.url.endsWith('/models')){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({data:[{id:model}]}))}
  const body=JSON.parse(Buffer.concat(chunks).toString())
  calls++
  const answer='CREWPORT_OK'
  const usage={prompt_tokens:200,prompt_tokens_details:{cached_tokens:120},completion_tokens:8,total_tokens:208}
  if(body.stream){
    res.writeHead(200,{'content-type':'text/event-stream'})
    for(const message of [{role:'assistant',content:answer},{}]){
      res.write('data: '+JSON.stringify({id:'smoke',model,object:'chat.completion.chunk',created:Math.floor(Date.now()/1000),...(message.content?{}:{usage}),choices:[{index:0,delta:message,finish_reason:message.content?null:'stop'}]})+'\n\n')
    }
    res.end('data: [DONE]\n\n')
  }else{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({id:'smoke',model,usage,choices:[{index:0,message:{role:'assistant',content:answer},finish_reason:'stop'}]}))}
})
mock.listen(0,addr);await once(mock,'listening')
const temp=createServer();temp.listen(0,addr);await once(temp,'listening')
const port=temp.address().port;temp.close();await once(temp,'close')
const env={HOME:home,USERPROFILE:home,DSH_HOME:join(home,'team'),DSH_TELEMETRY_DISABLED:'1',PATH:process.env.PATH,LANG:'C.UTF-8',SystemRoot:process.env.SystemRoot}
const proc=spawn(process.execPath,[fileURLToPath(new URL('phone.mjs',import.meta.url)),String(port)],{env,stdio:['ignore','pipe','inherit']})
const guard=setTimeout(()=>proc.kill(),160000)
try{
 const lines=createInterface({input:proc.stdout})
 let link
 for await(const line of lines){
   const match=line.match(/dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+)/)
   if(match){link=match[1];break}
 }
 assert.ok(link,'DSH not listening')
 const origin=new URL(link).origin
 const auth=await fetch(link,{redirect:'manual'})
 assert.equal(auth.status,303)
 const cookie=auth.headers.get('set-cookie').split(';')[0]
 async function rpc(endpoint,payload={}){
   const r=await fetch(origin+'/api/bot',{method:'POST',headers:{cookie,origin,'content-type':'application/json'},body:JSON.stringify({endpoint,payload})})
   const result=await r.json()
   assert.ok(result.ok,endpoint+': '+result.error?.message)
   return result.value
 }
 const start=await rpc('state',{locale:'zh'})
 assert.ok(start.mainBotId)
 const member=await rpc('create-bot',{name:'信鸥',role:'测试成员'})
 await rpc('update-bot',{id:member.id,name:'领航员'})
 const room=await rpc('create-room',{name:'栖港测试组',members:[start.mainBotId,member.id]})
 assert.ok((await rpc('state')).rooms.some(r=>r.id===room.id))
 assert.ok((await rpc('memory-add',{botId:member.id,text:'测试记忆',scope:'own'})).entries.some(r=>r.text==='测试记忆'))
 await rpc('room-chat',{roomId:room.id})
 const accountView=await rpc('local-agent-accounts')
 assert.ok(Array.isArray(accountView.accounts))
 if(process.env.CREWPORT_TEST_ROUTES==='1'){
   for(const cli of ['local-codex-cli','local-claude-code']){
     const account=accountView.accounts.find(a=>a.route===cli)
     assert.equal(account?.loginState,'signed-in')
     const model=cli+'/default'
     assert.ok(start.models.some(m=>m.ref===model))
     const temp=await rpc('create-bot',{name:'测试 '+cli,model})
     assert.equal((await rpc('state')).bots.find(b=>b.id===temp.id).model,model)
   }
   console.log('OK  mock CLI account discovery / Codex and Claude Code route selection')
 }
 console.log('OK  DSH auth / team / edit / group / long-term memory / CLI inventory')
 await rpc('provider-add',{provider:'crew-test',custom:true,api:'openai-completions',models:['crew-smoke'],baseURL:'http://127.0.0.1:'+mock.address().port+'/v1',key:'offline-test'})
 await rpc('models')
 const ref='crew-test/crew-smoke'
 const models=(await rpc('state')).models
 assert.ok(models.some(m=>m.ref===ref),'model register failed')
 await rpc('update-bot',{id:member.id,model:ref})
 const bot=(await rpc('state')).bots.find(b=>b.id===member.id)
 assert.equal(bot.model,ref)
 const id=crypto.randomUUID()
 const file=await rpc('stage-file',{name:'demo.txt',mediaType:'text/plain',data:Buffer.from('crewport smoke').toString('base64')})
 assert.ok(file.id)
 const body={sessionId:bot.sessionId,files:[file.id],text:'测试消息',mode:'queue',requestId:id,fresh:true}
 assert.equal(await rpc('send',body),true)
 let page
 for(let i=0;i<35;i++){
   await wait(650);page=await rpc('chat',{botId:bot.id})
   if(page.items.some(i=>i.text==='测试消息')&&page.items.some(i=>i.text?.includes('CREWPORT_OK')))break
 }
 assert.ok(page.items.some(i=>i.text==='测试消息'),'user turn missing')
 assert.ok(page.items.some(i=>i.text?.includes('CREWPORT_OK')),'assistant turn missing, mock calls '+calls)
 const usage=await rpc('usage-summary',{botId:bot.id,timeZone:'Asia/Shanghai'})
 assert.equal(usage.botId,bot.id)
 for(const k of ['day','week','month'])assert.ok(Number.isFinite(usage[k].cacheRead))
 console.log('OK  local mock provider / select DSH route / text file / send / receive / usage')
 if(process.env.CREWPORT_BROWSER_TEST)await (await import(process.env.CREWPORT_BROWSER_TEST)).run({origin,cookie})
}finally{
 clearTimeout(guard);mock.closeAllConnections();mock.close()
 if(proc.exitCode===null&&proc.signalCode===null){proc.kill();await once(proc,'exit')}
 rmSync(home,{recursive:true,force:true,maxRetries:3})
}
