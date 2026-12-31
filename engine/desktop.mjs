import {spawn} from 'node:child_process'
import {networkInterfaces,homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {createServer} from 'node:net'
import {createServer as http} from 'node:http'
import {createInterface} from 'node:readline'
import qr from 'qrcode'
import {prepare,bin,args} from './profile.mjs'
import {startTunnel} from './tunnel.mjs'

let ips=[]
try{ips=Object.values(networkInterfaces()).flat().filter(i=>!i.internal&&i.family==='IPv4').map(i=>i.address)}catch{}
if(process.env.CREWPORT_IP==='127.0.0.1')ips.push('127.0.0.1')
const address=process.env.CREWPORT_IP||ips.find(ip=>/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
if(!address||!ips.includes(address))throw Error('没有可用的局域网地址 请连接 WiFi 或把 CREWPORT_IP 设为电脑的 VPN / 局域网 IPv4')
const home=resolve(process.env.CREWPORT_HOME||join(homedir(),'.crewport'))
const port=await new Promise((ok,no)=>{const s=createServer();s.on('error',no);s.listen(0,'127.0.0.1',()=>{let p=s.address().port;s.close(()=>ok(p))})})
const child=spawn(process.execPath,[bin,...args(port)],{cwd:prepare(home),env:{...process.env,DSH_HOME:home,DSH_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','inherit']})
let tunnel,viewer
function close(){viewer?.close();tunnel?.close();child.kill()}
process.once('SIGTERM',close);process.once('SIGINT',close)
child.on('exit',code=>{viewer?.close();tunnel?.close();process.exitCode=code||0})
console.log('正在启动栖港团队引擎  数据目录 '+home)
try{
  for await(const line of createInterface({input:child.stdout})){
    const m=line.match(/^dsh web: http:\/\/127\.0\.0\.1:\d+\/\?token=([\w-]+)/)
    if(!m){if(!line.includes('token='))console.log(line);continue}
    tunnel=await startTunnel({address,port:Number(process.env.CREWPORT_PORT||33841),webPort:port,token:m[1]})
    const svg=await qr.toString(tunnel.code,{type:'svg',margin:3})
    const key=(await import('node:crypto')).randomBytes(18).toString('hex')
    viewer=http((req,res)=>{
      if(req.url!=='/'+key||req.headers.host!=='127.0.0.1:'+viewer.address().port){res.writeHead(404);return res.end()}
      res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"})
      res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>栖港 · 电脑配对</title><style>body{font:17px system-ui;max-width:480px;margin:7vh auto;padding:20px;background:#10182d;color:white}svg{width:min(100%,350px);border-radius:22px}p{line-height:1.7;color:#bfcae5}textarea{width:96%;height:80px;background:#17243c;border:0;color:white;padding:10px}</style><h1>栖港 · CrewPort</h1><p>手机打开 连接电脑  扫描配对码<br>仅向你信任的设备展示  退出程序后失效</p>${svg}<p>也可以复制以下配对串</p><textarea readonly>${tunnel.code}</textarea><p><a style="color:#9ed5ff" href="http://127.0.0.1:${port}/?token=${m[1]}">在这台电脑上打开团队工作台</a></p>`)
    })
    viewer.listen(0,'127.0.0.1',()=>{
      console.log('监听 '+address+':'+tunnel.code.split('|')[2]+'  电脑浏览器打开以下私密地址扫码配对\nhttp://127.0.0.1:'+viewer.address().port+'/'+key+'\n请保持此窗口运行  Ctrl+C 关闭  不要分享配对页或地址')
    })
  }
}catch(e){close();throw e}
