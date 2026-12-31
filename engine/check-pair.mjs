import {startTunnel} from './tunnel.mjs'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
const home=mkdtempSync(join(tmpdir(),'crewport-check-'))
const child=spawn(process.execPath,[fileURLToPath(new URL('phone.mjs',import.meta.url)),'35679'],{env:{...process.env,HOME:home,DSH_HOME:join(home,'team'),DSH_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','inherit']})
let tunnel
try{
for await(const line of createInterface({input:child.stdout})){
  const match=line.match(/127\.0\.0\.1:35679\/\?token=([\w-]+)/)
  if(!match)continue
  tunnel=await startTunnel({address:'127.0.0.1',port:0,webPort:35679,token:match[1]})
  const test=spawn('java',['-cp',process.argv[2],'dev.crewport.PairProbe'],{stdio:['pipe','inherit','inherit']})
  test.stdin.end(tunnel.code+'\n')
  process.exitCode=await new Promise(resolve=>test.once('exit',resolve))
  break
}
if(!tunnel)throw Error('DSH failed to start')
}finally{
tunnel?.close();child.kill()
if(child.exitCode===null)await new Promise(resolve=>child.once('exit',resolve))
rmSync(home,{recursive:true,force:true})
}
