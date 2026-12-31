const {chromium}=require('playwright')
const path=require('node:path'),assert=require('node:assert/strict')
exports.run=async({origin,cookie})=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
 try{
 const c=await browser.newContext({viewport:{width:390,height:844},locale:'zh-CN',colorScheme:'light'})
 const [name,...value]=cookie.split('=')
 await c.addCookies([{name,value:value.join('='),url:origin,httpOnly:true}])
 const p=await c.newPage();p.setDefaultTimeout(20000)
 const errors=[];p.on('pageerror',e=>errors.push(e.message))
 p.on('response',r=>{if(r.status()>=400)console.log('FETCH FAILED',r.status(),new URL(r.url()).pathname.substring(0,70))})
 await p.route('**/_crewport/*',r=>{
 const file=new URL(r.request().url()).pathname.split('/').pop()
 return r.fulfill({path:path.join(__dirname,'../app/src/main/assets/',file)})
 })
 await p.goto(origin+'/_crewport/team.html')
 await p.getByText('领航员',{exact:true}).click()
 await p.locator('article').filter({hasText:'测试消息'}).first().waitFor()
 await p.locator('#message').fill('来自栖港的第二次测试')
 await p.locator('#send').click()
 await p.getByText('来自栖港的第二次测试',{exact:true}).first().waitFor()
 await p.locator('#more').click();await p.getByText('用量与缓存',{exact:true}).click()
 await p.getByText('24 小时',{exact:true}).waitFor()
 if(process.env.CREWPORT_QA)await p.screenshot({path:'cache.png'})
 await p.locator('#close').click()
 await p.locator('#more').click();await p.getByText('长期记忆',{exact:true}).click()
 await p.getByText('测试记忆',{exact:true}).waitFor()
 await p.locator('#close').click();await p.locator('#back').click()
 await p.locator('#accounts').click();await p.getByText('刷新模型列表',{exact:true}).waitFor()
 if(process.env.CREWPORT_QA)await p.screenshot({path:'accounts.png'})
 await p.locator('#close').click()
 await p.locator('#new').click();await p.getByText('添加成员',{exact:true}).click()
 await p.locator('#panel input').first().fill('蓝帆');await p.getByText('创建成员',{exact:true}).click()
 await p.locator('#name').filter({hasText:'蓝帆'}).waitFor()
 await p.locator('#back').click()
 for(const [width,height] of [[360,800],[390,844],[768,1024],[1440,900]]){
  await p.setViewportSize({width,height})
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),String(width))
 if(process.env.CREWPORT_QA)await p.screenshot({path:'team'+width+'.png'})
 }
 await p.setViewportSize({width:390,height:844})
 await p.goto(origin+'/')
 try{
   await p.waitForFunction(()=>document.title.includes('DS Bot') && /Chief|帮助改进 DS Bot|Help improve DS Bot|管理模型/.test(document.body.innerText),null,{timeout:30000})
 }catch(e){
   if(process.env.CREWPORT_QA)await p.screenshot({path:'studio-failed.png'})
   throw e
 }
 assert.deepEqual(errors,[])
 console.log('OK  team UI, bot creation, chat, memory, usage, account panel, four viewport widths and DS Bot workbench')
 if(process.env.CREWPORT_QA)await p.screenshot({path:'studio.png'})
 } finally{await browser.close()}
}
