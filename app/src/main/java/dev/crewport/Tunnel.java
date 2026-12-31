package dev.crewport;

import com.jcraft.jsch.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

// Only the key pinned by the physical pairing page can authenticate this server.
final class Tunnel implements AutoCloseable {
    private volatile Session session;
    String connect(Pairing pair) throws Exception {
        JSch ssh=new JSch();
        ssh.setHostKeyRepository(new HostKeyRepository(){
            public int check(String host,byte[] key) {
                try {return pair.fingerprint.equals(Pairing.hex(MessageDigest.getInstance("SHA-256").digest(key)))?OK:CHANGED;}
                catch(Exception e){return CHANGED;}
            }
            public void add(HostKey key,UserInfo ui){}
            public void remove(String host,String type){}
            public void remove(String host,String type,byte[] key){}
            public String getKnownHostsRepositoryID(){return "CrewPort";}
            public HostKey[] getHostKey(){return new HostKey[0];}
            public HostKey[] getHostKey(String host,String type){return getHostKey();}
        });
        Session s=session=ssh.getSession("crewport",pair.ip,pair.port);
        s.setConfig("StrictHostKeyChecking","yes");
        s.setConfig("PreferredAuthentications","password");
        s.setConfig("server_host_key","ecdsa-sha2-nistp256");
        s.setConfig("kex","ecdh-sha2-nistp256,diffie-hellman-group14-sha256");
        s.setConfig("cipher.c2s","aes128-ctr,aes256-ctr");
        s.setConfig("cipher.s2c","aes128-ctr,aes256-ctr");
        s.setPassword(pair.password);
        s.setServerAliveInterval(15000);
        s.setServerAliveCountMax(3);
        s.connect(13000);
        ChannelExec channel=(ChannelExec)s.openChannel("exec");
        channel.setCommand("crewport-session");
        InputStream in=channel.getInputStream();
        channel.connect(8000);
        StringBuilder response=new StringBuilder();
        try {
            long end=System.nanoTime()+10_000_000_000L;
            while(response.length()<200 && System.nanoTime()<end){
                if(in.available()==0){if(channel.isClosed())break;Thread.sleep(25);continue;}
                int b=in.read();if(b==-1||b==10)break;response.append((char)b);
            }
        } finally {channel.disconnect();}
        String[] fields=response.toString().split("[|]",-1);
        if(fields.length!=2||!fields[0].matches("[0-9]{1,5}")||!fields[1].matches("[a-zA-Z0-9_-]{20,160}"))throw new IOException("电脑未返回有效会话");
        int local=s.setPortForwardingL("127.0.0.1",0,"127.0.0.1",Integer.parseInt(fields[0]));
        return "http://127.0.0.1:"+local+"/?token="+fields[1];
    }
    boolean alive(){return session!=null&&session.isConnected();}
    public void close(){if(session!=null)session.disconnect();}
}
