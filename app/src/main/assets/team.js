'use strict'
const $=id=>document.getElementById(id)
const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cls)x.className=cls;return x}
const actions=(x,fn)=>{x.onclick=async()=>{
  if(x.disabled)return
  x.disabled=true
  try{await fn()}catch(e){notice(e.message)}finally{x.disabled=false}
};return x}
const button=(text,fn,cls='action')=>actions(el('button',text,cls),fn)
const studio=()=>{const a=el('a','打开完整工作台');a.href='crewport://studio';return a}
let snapshot=null,selected='',query='',reading=false,historyRequest=0,login=null,epoch=0,poll=0,tipTimer
let older=[],cursor=null,steer=false,posting=false,attachments=[],lastBody='',lastRows='',lastId='',drafts=new Map()
const botList=()=>snapshot?.bots||[],rooms=()=>snapshot?.rooms||[]
const entity=()=>[...botList(),...rooms()].find(r=>r.id===selected)
const isRoom=r=>Array.isArray(r?.members)
const ref=r=>isRoom(r)?{roomId:r.id}:{botId:r.id}
function notice(msg){
  const node=$('sheet').open?$('panel'):$('toast')
  if(node===$('panel')){
    node.querySelector('.warning')?.remove()
    const note=el('p',msg,'warning');node.prepend(note);note.scrollIntoView({block:'nearest'});return
  }
  node.hidden=false;node.textContent=msg;clearTimeout(tipTimer);tipTimer=setTimeout(()=>node.hidden=true,4900)
}
async function rpc(endpoint,payload={}){
  const timer=new AbortController(),expiry=setTimeout(()=>timer.abort(),45000)
  try{
    const res=await fetch('/api/bot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint,payload}),signal:timer.signal})
    if(!res.ok)throw Error('引擎返回 '+res.status+' 请检查连接')
    const r=await res.json()
    if(!r.ok)throw Error(r.error?.message||'引擎拒绝了这项操作')
    return r.value
  }catch(e){if(e.name==='AbortError'||e instanceof TypeError)throw Error('连接超时 请核对最新会话状态后再试');throw e}
  finally{clearTimeout(expiry)}
}
function openPanel(name,...children){
  epoch++;$('panel').replaceChildren(...children);$('sheetName').textContent=name
  if(!$('sheet').open)$('sheet').showModal()
  $('sheet').scrollTop=0
}
function closePanel(){
  epoch++;$('sheet').close();$('panel').replaceChildren()
  if(login){const route=login;login=null;rpc('local-agent-login-cancel',{route}).catch(()=>{})}
}
$('close').onclick=closePanel;$('sheet').oncancel=e=>{e.preventDefault();closePanel()}
function field(label,value='',kind='text',placeholder=''){
  const wrap=el('label',label),input=el(kind==='textarea'?'textarea':'input')
  if(kind==='textarea')input.rows=3;else input.type=kind
  input.autocomplete='off';input.value=value??'';input.placeholder=placeholder
  wrap.append(input);wrap.val=()=>input.value.trim();return wrap
}
function select(label,options,value){
  const wrap=el('label',label),input=el('select')
  for(const [title,id] of options)input.add(new Option(title,id,false,id===value))
  wrap.append(input);wrap.val=()=>input.value;return wrap
}
function live(r){
  const w=snapshot?.work
  return !!(w?.bots?.[r.id]||w?.rooms?.[r.id]||w?.activeRooms?.includes(r.id))
}
function roster(){
  const groups=[['成员',botList()],['群聊',rooms()]]
  const key=JSON.stringify([query,selected,groups.map(([,a])=>a.map(x=>[x.id,x.name,x.preview,x.role,x.members,x.model,live(x)]))])
  if(key===lastRows)return
  lastRows=key
  const list=$('rows');list.replaceChildren()
  for(const [title,items] of groups){
    const shown=items.filter(r=>(r.name+' '+(r.role||'')).toLowerCase().includes(query))
    if(!shown.length)continue
    list.append(el('h3',title+'   '+shown.length))
    for(const r of shown){
      const b=button('',()=>openChat(r.id),'row'+(r.id===selected?' active':''))
      const color=[...r.id].reduce((v,c)=>v+c.codePointAt(0),0)%5
      const avatar=el('div',isRoom(r)?'群':Array.from(r.name||'?')[0],'avatar c'+color)
      const title=el('span')
      title.append(el('strong',r.name),el('small',r.preview||(isRoom(r)?r.members.length+' 位成员':r.role||r.model||'尚未选定模型')))
      b.append(avatar,title)
      if(live(r))b.append(el('em','工作中'))
      else if(snapshot.mainBotIds?.includes(r.id))b.append(el('em','主理人'))
      list.append(b)
    }
  }
  if(!list.children.length)list.append(el('p',query?'没有匹配的成员或群聊':'还没有成员 点击右上角新建'))
}
function drawHeader(){
  const r=entity();if(!r)return
  $('name').textContent=r.name;$('route').textContent=isRoom(r)?r.members.length+' 位成员':r.model||'点按选择模型'
  const attention=(snapshot.work?.approvals?.length||0)+(snapshot.userQuestions?.length||0)
  $('activity').hidden=!attention&&!live(r)
  $('activity').textContent=attention?'有待确认事项 请在完整工作台处理':live(r)?'正在工作…':''
  $('stopWork').hidden=!live(r)
}
async function refresh(force=false){
  const n=++poll
  const patch=await rpc('state',{locale:'zh',avatars:'ref',...(!force&&snapshot?{since:snapshot.revision,models:snapshot.modelsKey,live:snapshot.liveKey}:{})})
  if(n!==poll)return
  snapshot=patch.unchanged?{...snapshot,...patch}:patch
  if(selected&&!entity())leave()
  roster();drawHeader()
  if(selected)await historyPage()
}
const historyFor=(r,cursor)=>rpc(isRoom(r)?'room-chat':'chat',{...ref(r),cursor,steps:false})
function messageNode(item,r){
  let mine=item.kind==='user'
  const a=el('article',null,mine?'me':'')
  const stamp=item.time?new Date(item.time).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):''
  a.append(el('small',(mine?'我':item.name||botList().find(b=>b.id===item.botId)?.name||r.name)+'  '+stamp))
  const body=item.text||item.texts?.join('\n')||item.reply?.text||item.title||item.event||''
  const files=[...(item.files||[]),...(item.fileRefs||[])].map(f=>f.name).filter(Boolean).join('  ')
  const content=[body,files,item.images?'图片 × '+item.images:''].filter(Boolean).join('\n')
  a.append(el('div',content||'请在完整工作台查看此记录'))
  return a
}
async function historyPage(force=false){
  const r=entity();if(!r)return
  const id=++historyRequest,page=await historyFor(r)
  if(id!==historyRequest||selected!==r.id)return
  const hash=JSON.stringify([r.id,page.items,page.cursor])
  if(hash===lastBody&&!force)return
  const h=$('history'),atEnd=force||h.scrollHeight-h.scrollTop-h.clientHeight<92
  lastBody=hash
  if(!older.length)cursor=page.cursor
  h.replaceChildren()
  if(cursor)h.append(button('更早的消息',async()=>{
    const before=h.scrollHeight,more=await historyFor(r,cursor)
    if(r.id!==selected)return
    older=[...more.items,...older];cursor=more.cursor
    await historyPage(true);h.scrollTop=h.scrollHeight-before
  }))
  const items=[...older,...page.items]
  for(const entry of items)h.append(messageNode(entry,r))
  if(!items.length){
    h.append(el('p',isRoom(r)?'在这里向整个团队发消息':r.instructions||r.role||'开始对话'))
    if(!isRoom(r)&&!r.model)h.append(button('选择模型或连接账号',()=>editor(r)))
  }
  if(atEnd)h.scrollTop=h.scrollHeight
}
function saveDraft(){if(selected)drafts.set(selected,{text:$('message').value,files:attachments})}
async function openChat(id){
  saveDraft();selected=id
  older=[];cursor=null;lastBody='';historyRequest++
  const saved=drafts.get(id);$('message').value=saved?.text||'';attachments=saved?.files||[]
  updateFiles();resizeMessage();$('chat').hidden=false;$('welcome').hidden=true
  document.body.classList.add('inchat');$('history').replaceChildren(el('p','读取会话中'))
  roster();drawHeader();await historyPage(true)
}
function leave(){
  saveDraft();selected='';historyRequest++;$('chat').hidden=true;$('welcome').hidden=false;document.body.classList.remove('inchat');roster()
}
window.goBackTeam=()=>{if($('sheet').open){closePanel();return true}if(selected){leave();return true}return false}
$('back').onclick=leave
$('search').oninput=e=>{query=e.target.value.trim().toLowerCase();roster()}
function updateFiles(){
  const u=$('upload');u.hidden=!attachments.length;u.replaceChildren()
  for(const f of attachments)u.append(button(f.name+'  ×',()=>{attachments=attachments.filter(a=>a!==f);updateFiles()},''))
}
$('file').onchange=e=>{
  for(const file of e.target.files)if(file.size<=16*1024*1024)attachments.push(file);else notice('单个文件不能超过 16 MB')
  e.target.value='';updateFiles()
}
$('attach').onclick=()=>$('file').click()
const resizeMessage=()=>{const m=$('message');m.style.height='auto';m.style.height=Math.min(m.scrollHeight,130)+'px'}
$('message').oninput=resizeMessage
$('message').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing&&(e.ctrlKey||e.metaKey)){$('send').click();e.preventDefault()}}
$('steer').onclick=()=>{steer=!steer;$('steer').textContent=steer?'忙时插话':'忙时排队';$('steer').setAttribute('aria-pressed',String(steer))}
actions($('stopWork'),async()=>{const r=entity();if(!r)return;await rpc(isRoom(r)?'stop-room-work':'stop-chat',ref(r));await refresh(true)})
async function encodeFile(f){
  const url=await new Promise((ok,no)=>{const reader=new FileReader();reader.onerror=()=>no(Error('文件读取失败'));reader.onload=()=>ok(reader.result);reader.readAsDataURL(f)})
  return url.split(',')[1]
}
actions($('send'),async()=>{
  const r=entity(),m=$('message'),text=m.value.trim(),attached=[...attachments]
  if(!r||posting||(!text&&!attached.length))return
  if(!isRoom(r)&&!r.model&&!snapshot.defaultModel){editor(r);return}
  posting=true
  try{
    const images=[],files=[]
    for(const f of attached){
      const image=/^image\/(png|webp|jpeg|gif)$/.test(f.type)
      const file=await rpc(image?'stage-image':'stage-file',{name:f.name,data:await encodeFile(f),mediaType:f.type})
      ;(image?images:files).push(file.id)
    }
    const sent=await rpc('send',{sessionId:r.sessionId||r.id,text,files,images,mode:steer?'steer':'queue',fresh:true,requestId:crypto.randomUUID()})
    if(sent!==true)throw Error('未确认送达 请先查看会话')
    if(selected===r.id){
      if(m.value.trim()===text)m.value=''
      attachments=attachments.filter(f=>!attached.includes(f));updateFiles();resizeMessage();saveDraft()
    }else if(drafts.get(r.id)?.text.trim()===text)drafts.delete(r.id)
    await refresh(true)
  }finally{posting=false}
})
function createMenu(){
  openPanel('新建',button('添加成员',()=>editor()),button('组建群聊',()=>roomEditor()))
}
function editor(r){
  if(isRoom(r))return roomEditor(r)
  const name=field('名称',r?.name),role=field('职责',r?.role),instructions=field('长期指令',r?.instructions,'textarea','例如 负责审查代码并报告测试结果')
  let opts=(snapshot.models||[]).map(m=>[(m.providerName||m.provider)+' / '+m.name,m.ref])
  if(r?.model&&!opts.some(x=>x[1]===r.model))opts.push([r.model,r.model])
  const model=select('模型',r?.model?opts:[['沿用默认配置',''],...opts],r?.model||'')
  const save=button(r?'保存':'创建成员',async()=>{
    if(!name.val())throw Error('请填写名称')
    const change={name:name.val(),role:role.val(),instructions:instructions.val()}
    if(model.val()&&model.val()!==r?.model)change.model=model.val()
    const result=await rpc(r?'update-bot':'create-bot',{...change,...(r?{id:r.id}:{})})
    closePanel();await refresh(true);await openChat(r?.id||result.id)
  },'primary')
  openPanel(r?'成员设置':'新成员',name,role,instructions,model,save,button('账号与模型',accountPanel))
}
function roomEditor(r){
  const name=field('群名称',r?.name)
  const checks=botList().map(b=>{const l=el('label',null,'check'),c=el('input');c.type='checkbox';c.value=b.id;c.checked=r?r.members.includes(b.id):true;l.append(c,document.createTextNode(b.name));return l})
  openPanel(r?'群设置':'组建群聊',name,...checks,button(r?'保存':'创建群聊',async()=>{
    const members=checks.map(l=>l.firstChild).filter(c=>c.checked).map(c=>c.value)
    if(!name.val()||!members.length)throw Error('请填写群名称并选择成员')
    const result=await rpc(r?'update-room':'create-room',{name:name.val(),members,...(r?{id:r.id}:{})})
    closePanel();await refresh(true);await openChat(r?.id||result.id)
  },'primary'))
}
$('new').onclick=()=>snapshot?createMenu():notice('请等待引擎就绪')
$('edit').onclick=()=>editor(entity())
$('more').onclick=()=>{const r=entity();openPanel(r.name,button('会话设置',()=>editor(r)),button('长期记忆',()=>memory(r)),...(isRoom(r)?[]:[button('用量与缓存',()=>showUsage(r))]),button('任务动态',workPanel),studio())}
async function memory(r){
  const mem=await rpc('memory-view',ref(r))
  const text=field('新增记忆','','textarea'),scope=select('范围',isRoom(r)?[['群聊','group']]:[['仅此成员','own'],['团队共享','team']])
  const rows=mem.entries.map(x=>el('p',(x.topic?x.topic+' · ':'')+x.text,'item'))
  openPanel('长期记忆',text,scope,button('保存记忆',async()=>{
    if(!text.val())throw Error('请填写记忆内容')
    await rpc('memory-add',{...ref(r),scope:scope.val(),text:text.val()});await memory(r)
  },'primary'),...(rows.length?rows:[el('p','暂无记忆')]))
}
async function showUsage(r){
  openPanel('用量与缓存',el('p','正在读取 '+r.name+' 的用量'))
  const ver=epoch
  const result=await rpc('usage-summary',{botId:r.id,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone})
  if(epoch!==ver)return
  const fmt=n=>Number(n||0).toLocaleString('zh-CN')
  const stats=(title,x)=>{
    const reads=x.cacheRead||0
    const tokens=(x.input||0)+(x.cacheWrite||0)+reads
    const card=el('div',null,'usage')
    const headline=el('div',null,'item')
    headline.append(el('strong',title),el('strong',tokens?(reads/tokens*100).toFixed(1)+'%':'暂无数据'))
    card.append(headline)
    if(tokens){
      const bar=el('progress');bar.max=tokens;bar.value=reads;bar.setAttribute('aria-label','缓存命中率');card.append(bar)
    }
    card.append(el('small','缓存读取 '+fmt(reads)+' / 总输入 '+fmt(tokens)+'  ·  输出 '+fmt(x.output)+'  ·  '+fmt(x.calls)+' 次调用'))
    return card
  }
  openPanel('用量与缓存',el('p',r.name+'  ·  按输入 Token 计算命中率'),
    stats('24 小时',result.day),stats('7 天',result.week),stats('30 天',result.month),
    ...(result.models?.length?[el('strong','近 30 天按模型'),...result.models.map(m=>stats(m.name||m.key,m))]:[]),
    el('p',result.scanning?'正在整理历史记录 稍后可刷新':'以引擎记录为准  部分模型或 CLI 不提供缓存明细'),
    button('刷新统计',()=>showUsage(r)),studio())
}
function workPanel(){
  const work=[...botList(),...rooms()].filter(live)
  const count=(snapshot.work?.approvals?.length||0)+(snapshot.userQuestions?.length||0)
  openPanel('任务动态',el('p',work.length?'正在执行任务的会话':'当前没有运行中的会话'),
    ...work.map(r=>button(r.name,async()=>{closePanel();await openChat(r.id)})),
    el('p',count?count+' 项请求等待处理 请在工作台确认':'工作台可查看详细步骤 定时任务和审批记录'),studio())
}
$('work').onclick=()=>{if(snapshot)workPanel()}
function apiPanel(){
  const route=field('连接标识','my-api','text','英文小写与短横线')
  const url=field('服务地址','','url','https://example.org/v1')
  const key=field('API 密钥','','password','仅保存在当前引擎')
  const protocol=select('协议',[['OpenAI Chat Completions','openai-completions'],['OpenAI Responses','openai-responses'],['Anthropic Messages','anthropic-messages']])
  const name=field('模型 ID','','text','多个 ID 用英文逗号分隔')
  openPanel('自定义模型',route,url,key,protocol,name,button('添加到 DSH',async()=>{
    if(!name.val()||!url.val())throw Error('服务地址和模型 ID 不能为空')
    const dest=new URL(url.val())
    if(dest.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(dest.hostname))throw Error('远程服务请使用 HTTPS')
    await rpc('provider-add',{custom:true,api:protocol.val(),baseURL:url.val(),provider:route.val(),models:name.val().split(',').map(s=>s.trim()).filter(Boolean),...(key.val()?{key:key.val()}:{})})
    await catalog()
  },'primary'),studio())
}
async function catalog(){
  await rpc('models')
  closePanel();await refresh(true)
  if(entity()&&!isRoom(entity()))editor(entity());else notice('模型已刷新 请在成员设置中选择')
}
function deepseek(){
  const key=field('DeepSeek API 密钥','','password')
  openPanel('DeepSeek',key,el('p','将更新此引擎使用的 DeepSeek 密钥  由服务商按 API 用量计费'),button('保存并刷新模型',async()=>{
    if(!key.val())throw Error('请填写密钥')
    await rpc('provider-key',{provider:'deepseek',value:key.val()});await catalog()
  },'primary'),studio())
}
async function useAccount(a,bot){
  const ref=a.route+'/default'
  openPanel('确认切换',el('p','将 '+bot.name+' 切换到 '+a.cli+' 的默认模型  新请求会使用这个 CLI 当前的账号与权限'),
    button('确认使用 '+a.cli,async()=>{
      await rpc('models');await refresh(true)
      if(!snapshot.models.some(m=>m.ref===ref))throw Error('CLI 尚未就绪  请在完整工作台检查账号')
      await rpc('update-bot',{id:bot.id,model:ref})
      closePanel();await refresh(true);notice('已切换到 '+a.cli)
    },'primary'),button('返回账号',accountPanel))
}
async function quota(a){
  const data=await rpc('local-agent-quota',{route:a.route,refresh:true})
  const windows=(data.groups||[]).flatMap(g=>g.windows||[]).filter(w=>Number.isFinite(w.remainingFraction))
  openPanel(a.cli+' 额度',el('p',data.planType||a.plan||'由官方 CLI 提供'),...windows.map(w=>el('p',(w.label||w.name||'当前周期')+' · 剩余 '+Math.round(w.remainingFraction*100)+'%','item')),
    el('p',windows.length?'以服务商账户页面为准':'当前 CLI 没有返回可用的额度信息'),button('返回账号',accountPanel))
}
async function accountPanel(){
  openPanel('账号与模型',button('DeepSeek API 密钥',deepseek),button('自定义 API 服务',apiPanel),el('p','正在检测当前引擎中的 Codex 和 Claude Code …'))
  const ver=epoch,view=await rpc('local-agent-accounts')
  if(ver!==epoch)return
  const items=[]
  for(const [id,label] of [['codex-cli','Codex'],['claude-code','Claude Code']]){
    const list=view.accounts.filter(a=>a.cliId===id)
    if(!list.length)items.push(el('p',label+' · 当前引擎未检测到此 CLI','item'))
    for(const a of list){
      const row=el('div',null,'item'),desc=el('span',label+(a.isGlobal?'':' / '+a.label))
      const signed=a.loginState==='signed-in'
      desc.append(el('small',signed?'已登录':a.available?'未登录':'当前不可用'))
      row.append(desc)
      if(signed){
        if(entity()&&!isRoom(entity()))row.append(button('选择',()=>useAccount(a,entity()),''))
        row.append(button('额度',()=>quota(a),''))
      }
      else if(a.available&&a.capabilities?.loginFlows?.length)row.append(button('登录',()=>signIn(a),''))
      items.push(row)
    }
  }
  openPanel('账号与模型',button('DeepSeek API 密钥',deepseek),button('自定义 API 服务',apiPanel),...items,el('p','登录使用当前引擎的官方 CLI  在成员设置里选择对应模型  可用额度和权限由账号方案决定'),button('刷新模型列表',async()=>{await rpc('local-agent-refresh');await catalog()}),studio())
}
async function signIn(a){
  const route=a.route
  openPanel(a.cli+' 登录',el('p','正在启动官方登录流程'))
  const generation=epoch;login=route
  const adopt=async state=>{
    if(epoch!==generation||login!==route)return
    const step=state.state
    if(['complete','completed','success','signed-in','done'].includes(step)){
      login=null;await rpc('local-agent-refresh');await catalog();return
    }
    if(!['starting','waiting','pending','submitting'].includes(step)){
      login=null;openPanel('登录已结束',el('p',state.error||'请刷新账号状态或重新登录'),button('检查账号',accountPanel));return
    }
    if(state.url&&!$('authLink')){
      const url=new URL(state.url)
      if(url.protocol!=='https:'||!/(^|\.)(auth\.openai\.com|claude\.ai|console\.anthropic\.com)$/.test(url.hostname))throw Error('请在完整工作台确认登录地址')
      const link=el('a','在浏览器中授权');link.id='authLink';link.href=url.href;link.rel='noreferrer'
      $('panel').replaceChildren(el('p',state.acceptsCode?'完成授权后将官方返回的代码粘贴到这里':'仅在你本人打开的官方页面输入设备码'),link)
      if(state.userCode)$('panel').append(el('code',state.userCode))
      if(state.acceptsCode){
        const code=field('授权码','','password')
        $('panel').append(code,button('提交授权码',async()=>{
          if(!code.val())return
          await rpc('local-agent-login-submit',{route,code:code.val()});code.firstChild.nextSibling.value=''
        },'primary'))
      }
    }
    setTimeout(check,2100)
  }
  async function check(){
    if(epoch!==generation||login!==route)return
    try{await adopt(await rpc('local-agent-login-status',{route}))}catch(e){notice(e.message)}
  }
  await adopt(await rpc('local-agent-login-begin',{route}))
}
actions($('accounts'),accountPanel)
async function loop(){
  if(!document.hidden&&!reading){
    reading=true
    try{await refresh()}catch(e){
      if(!snapshot)$('rows').replaceChildren(el('p',e.message),button('重新连接',()=>refresh(true)),studio())
      else if(!$('sheet').open)notice(e.message)
    }finally{reading=false}
  }
  setTimeout(loop,selected&&live(entity()||{})?1300:3800)
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(true).catch(e=>notice(e.message))})
loop()
