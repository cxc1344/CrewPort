import ssh2 from 'ssh2'
import {generateKeyPairSync, randomBytes, timingSafeEqual,createHash} from 'node:crypto'
import net from 'node:net'
const {Server,utils}=ssh2

// A short-lived SSH server, not an OS login. Only loopback:DSH_PORT can be
// forwarded. No shell, environment, filesystem, agent or arbitrary exec access.
export async function startTunnel({address,port=33841,webPort,token}) {
  const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1',privateKeyEncoding:{type:'sec1',format:'pem'}})
  const pin=createHash('sha256').update(utils.parseKey(privateKey).getPublicSSH()).digest('hex')
  const password=randomBytes(24).toString('hex')
  const clients=new Set()
  const server=new Server({hostKeys:[privateKey]},client=>{
    clients.add(client)
    const timer=setTimeout(()=>client.end(),16000)
    client.on('close',()=>{clients.delete(client);clearTimeout(timer)})
    client.on('error',()=>{})
    client.on('authentication',ctx=>{
      const bytes=Buffer.from(ctx.password??'')
      if(ctx.method==='password'&&ctx.username==='crewport'&&bytes.length===password.length&&timingSafeEqual(bytes,Buffer.from(password)))ctx.accept()
      else ctx.reject(['password'])
    })
    client.on('ready',()=>{
      clearTimeout(timer)
      client.on('session',accept=>{
        const session=accept()
        session.on('exec',(accept,reject,info)=>{
          if(info.command!=='crewport-session')return reject()
          const io=accept()
          io.on('error',()=>{})
          io.write(webPort+'|'+token+'\n')
          io.exit(0);io.end()
        })
      })
      client.on('tcpip',(accept,reject,info)=>{
        if(info.destIP!=='127.0.0.1'||info.destPort!==webPort)return reject()
        let stream
        const conn=net.connect(webPort,'127.0.0.1',()=>{
          stream=accept()
          if(!stream){conn.destroy();return}
          stream.on('error',()=>conn.destroy()).on('close',()=>conn.destroy())
          stream.pipe(conn).pipe(stream)
        })
        conn.on('error',()=>{if(stream)stream.destroy();else reject()})
        conn.on('close',()=>stream?.end())
      })
    })
  })
  await new Promise((ok,no)=>{server.once('error',no);server.listen(port,address,ok)})
  const code=['CP1',address,server.address().port,pin,password].join('|')
  return {code,close(){for(const c of clients)c.end();server.close()}}
}
