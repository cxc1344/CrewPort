// Cache successful installs by lock file, Node version and platform.
// Exit 1 asks the launcher to run npm ci before the desktop host starts.
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
const stamp='node_modules/.crewport-deps'
const digest=createHash('sha256').update(readFileSync('package-lock.json')).update(readFileSync('package.json'))
  .update([process.platform,process.arch,process.versions.node].join('-')).digest('hex')
if(process.argv[2]==='ready'){
  await import('./node_modules/@deepseek-ai/dsh-subprocess-local/scripts/ensure-spawn-helper.mjs')
  writeFileSync(stamp,digest)
}else{
  const complete=['ds-bot/index.js','@deepseek-ai/dsh/lib/bin.js','ssh2/package.json','qrcode/package.json'].every(p=>existsSync('node_modules/'+p))
  if(!complete||!existsSync(stamp)||readFileSync(stamp,'utf8')!==digest)process.exitCode=1
}
