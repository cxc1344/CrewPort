// CrewPort owns one isolated DSH profile. The package lock supplies the plugin, even offline.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, symlinkSync, lstatSync, readlinkSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { initProfile } from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'

export const base = fileURLToPath(new URL('.', import.meta.url))
export const bin = join(base,'node_modules/@deepseek-ai/dsh/lib/bin.js')
export function prepare(home) {
  const dir = join(home,'profiles/web')
  const workspace = join(home,'workspace')
  mkdirSync(workspace,{recursive:true,mode:0o700})
  initProfile(dir, [...PROFILE_TEMPLATES.web.bundles, 'ds-bot'])
  const manifest = join(dir,'package.json')
  const pkg = JSON.parse(readFileSync(manifest))
  const version = JSON.parse(readFileSync(join(base,'node_modules/ds-bot/package.json'))).version
  if (!pkg.dsh.profile.bundles.includes('ds-bot')) throw Error('当前配置已移除 ds-bot 请恢复配置后重试')
  if (pkg.dependencies?.['ds-bot'] !== version) {
    pkg.dependencies = {...pkg.dependencies, 'ds-bot':version}
    writeFileSync(manifest+'.new',JSON.stringify(pkg,null,2)+'\n')
    renameSync(manifest+'.new',manifest)
  }
  const mod = join(dir,'node_modules')
  mkdirSync(mod,{recursive:true})
  const dest = join(mod,'ds-bot'), src=join(base,'node_modules/ds-bot')
  if (lstatSync(dest,{throwIfNoEntry:false})?.isSymbolicLink() && resolve(mod,readlinkSync(dest)) !== resolve(src)) unlinkSync(dest)
  if (!existsSync(dest)) symlinkSync(src,dest,process.platform==='win32'?'junction':'dir')
  return workspace
}
export function args(port) {
  return ['--profile','web','--host','127.0.0.1','--port',String(port),'--no-open','--trusted-host','127.0.0.1']
}
