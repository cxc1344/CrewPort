package dev.crewport;

import android.content.Context;
import android.net.*;
import android.system.Os;
import android.system.OsConstants;
import android.os.Build;
import org.apache.commons.compress.archivers.tar.*;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.regex.*;
import java.util.zip.GZIPInputStream;

// PRoot environment and mount layout adapted from DSH Go 8d197d8, AGPL-3.0.
// The guest's home lives outside of the versioned, replaceable Linux tree.
final class LocalRuntime implements AutoCloseable {
    final Context app;
    final File home,base;
    volatile Process process;
    volatile int pid;
    volatile boolean cancelled;
    private final Consumer<String> progress;
    static String read(InputStream in) throws IOException {
        try(InputStream src=in; ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192]; int n;
            while((n=src.read(buf))!=-1)out.write(buf,0,n);
            return out.toString("UTF-8");
        }
    }
    LocalRuntime(Context app,Consumer<String> progress){
        this.app=app; this.progress=progress;
        base=new File(app.getNoBackupFilesDir(),"linux");home=new File(app.getNoBackupFilesDir(),"home");
    }
    void check() throws InterruptedException {if(cancelled||Thread.interrupted())throw new InterruptedException();}
    static void erase(File f) throws IOException {
        if(!Files.isSymbolicLink(f.toPath())&&f.isDirectory()){
            File[] entries=f.listFiles();
            if(entries==null)throw new IOException("无法读取旧引擎目录");
            for(File sub:entries)erase(sub);
        }
        Files.deleteIfExists(f.toPath());
    }
    private InputStream slices(int parts) throws IOException {
        if(parts<1||parts>512)throw new IOException("无效的分片数");
        List<InputStream> files=new ArrayList<>();
        try {
            for(int i=0;i<parts;i++)files.add(app.getAssets().open(String.format(Locale.ROOT,"runtime/rootfs-%03d.cpbin",i)));
            return new SequenceInputStream(Collections.enumeration(files));
        }catch(IOException e){for(InputStream stream:files)stream.close();throw e;}
    }
    private void extract(File dir,String hash,long bytes,int parts) throws Exception {
        if(dir.getUsableSpace()<bytes+384L*1024*1024)throw new IOException("空间不足 请清理存储后重试");
        Path root=dir.toPath();
        MessageDigest md=MessageDigest.getInstance("SHA-256");
        byte[] buf=new byte[131072];
        List<String[]> links=new ArrayList<>();
        int pct=-1;long done=0;
        try (DigestInputStream raw=new DigestInputStream(new BufferedInputStream(slices(parts),262144),md);
             GZIPInputStream gzip=new GZIPInputStream(raw,131072);
             TarArchiveInputStream tar=new TarArchiveInputStream(gzip)){
            TarArchiveEntry e;
            while((e=tar.getNextEntry())!=null){
                check();
                Path dest=root.resolve(e.getName()).normalize();
                if(!dest.startsWith(root)||dest.equals(root))throw new IOException("非法归档路径");
                if(e.isDirectory()){Files.createDirectories(dest);continue;}
                if(e.isSymbolicLink()){
                    if(!dest.getParent().resolve(e.getLinkName()).normalize().startsWith(root))throw new IOException("非法链接");
                    links.add(new String[]{e.getLinkName(),dest.toString()});continue;
                }
                if(!e.isFile()||e.isLink())throw new IOException("不支持的归档类型");
                try(OutputStream out=new FileOutputStream(dest.toFile())){
                    int n;
                    while((n=tar.read(buf))!=-1){check();out.write(buf,0,n);done+=n;}
                }
                Os.chmod(dest.toString(),(e.getMode()&0777)|0600);
                int percent=(int)(done*100/Math.max(1,bytes));
                if(pct!=percent){pct=percent;progress.accept("正在安装本机引擎  "+pct+"%");}
            }
            while(gzip.read(buf)!=-1)check();
            while(raw.read(buf)!=-1)check();
        }
        if(!hash.equals(Pairing.hex(md.digest()))||bytes!=done)throw new IOException("引擎完整性校验失败");
        for(String[] link:links)Os.symlink(link[0],link[1]);
    }
    File install() throws Exception {
        JSONObject m=new JSONObject(read(app.getAssets().open("runtime/engine.json")));
        if(!Arrays.asList(Build.SUPPORTED_ABIS).contains(m.getString("abi")))throw new IOException("安装包与设备架构不匹配");
        String hash=m.getString("sha256");
        if(!hash.matches("[0-9a-f]{64}"))throw new IOException("无效的引擎清单");
        File root=new File(base,hash),stage=new File(base,"installing");
        base.mkdirs();home.mkdirs();
        if(!root.isDirectory()){
            progress.accept("正在准备本机引擎");
            erase(stage); Files.createDirectories(stage.toPath());
            extract(stage,hash,m.getLong("bytes"),m.getInt("parts"));check();
            Files.move(stage.toPath(),root.toPath(),StandardCopyOption.ATOMIC_MOVE);
        }
        File[] old=base.listFiles();
        if(old!=null)for(File file:old)if(!file.equals(root))erase(file);
        return root;
    }
    private void dns(File root) throws Exception {
        ConnectivityManager cm=app.getSystemService(ConnectivityManager.class);
        LinkProperties p=cm.getLinkProperties(cm.getActiveNetwork());
        StringBuilder text=new StringBuilder();
        if(p!=null)for(InetAddress address:p.getDnsServers())text.append("nameserver ").append(address.getHostAddress()).append("\n");
        if(text.length()>0){
            File file=new File(root,"etc/resolv.conf");
            Files.write(file.toPath(),text.append("options timeout:3 attempts:2\n").toString().getBytes(StandardCharsets.UTF_8),StandardOpenOption.WRITE,StandardOpenOption.TRUNCATE_EXISTING,LinkOption.NOFOLLOW_LINKS);
        }
    }
    void run(Consumer<String> ready) throws Exception {
        File root=install();check();dns(root);
        String libs=app.getApplicationInfo().nativeLibraryDir;
        File temp=new File(app.getCacheDir(),"proot"),links=new File(home,".l2s");
        temp.mkdirs();links.mkdirs();
        int port;
        try(ServerSocket s=new ServerSocket(0,1,InetAddress.getByName("127.0.0.1"))){port=s.getLocalPort();}
        progress.accept("正在启动 DSH 和团队插件");
        List<String> cmd=new ArrayList<>(Arrays.asList("/system/bin/sh","-c","echo CREWPORT_PID=$$; exec \"$@\"","crewport",
            libs+"/libproot.so","--kill-on-exit","--link2symlink","--sysvipc","-L","-0","--rootfs="+root,"--cwd=/root"));
        for(String b:new String[]{"/dev","/dev/urandom:/dev/random","/proc","/proc/self/fd:/dev/fd","/proc/self/fd/0:/dev/stdin","/proc/self/fd/1:/dev/stdout","/proc/self/fd/2:/dev/stderr","/sys",root+"/var/lib/dsh-app/empty:/sys/fs/selinux",root+"/var/lib/dsh-app/shm:/dev/shm","/system","/apex",home+":/root"}){
            if(b.equals("/apex")&&!new File(b).exists())continue;
            cmd.add("-b");cmd.add(b);
        }
        Collections.addAll(cmd,"/usr/bin/env","-i","HOME=/root","USER=root","LOGNAME=root","SHELL=/bin/bash",
            "PATH=/opt/dsh/cli/node_modules/.bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            "LANG=C.UTF-8","TERM=xterm-256color","TMPDIR=/tmp","TZ="+TimeZone.getDefault().getID(),
            "DSH_HOME=/root/.dsh","DSH_TELEMETRY_DISABLED=1","XDG_DATA_DIRS=/usr/local/share:/usr/share:/system",
            "UV_USE_IO_URING=0","NARB_DISABLE_NATIVE_CACHE=1","NODE_OPTIONS=--dns-result-order=ipv4first --import=/opt/dsh-go/direct/proot-dns.mjs",
            "/opt/node/bin/node","--import=/opt/dsh-go/boot-cache.mjs","/opt/dsh/phone.mjs",""+port);
        ProcessBuilder pb=new ProcessBuilder(cmd).directory(root).redirectErrorStream(true);
        Map<String,String> env=pb.environment();env.clear();
        env.put("HOME",app.getFilesDir().getPath());env.put("PATH","/system/bin:/system/xbin");
        env.put("ANDROID_ROOT","/system");env.put("ANDROID_DATA","/data");
        env.put("TMPDIR",temp.getPath());env.put("PROOT_TMP_DIR",temp.getPath());env.put("PROOT_LOADER",libs+"/libproot-loader.so");
        env.put("PROOT_L2S_DIR",links.getPath());env.put("LD_LIBRARY_PATH",libs);
        Pattern url=Pattern.compile("^dsh web: (http://127[.]0[.]0[.]1:"+port+"/[?]token=[A-Za-z0-9_-]+)");
        synchronized(this){check();process=pb.start();}
        String reason="请确认系统允许 PRoot 子进程";
        try(BufferedReader log=new BufferedReader(new InputStreamReader(process.getInputStream()))){
            String line;
            while((line=log.readLine())!=null){
                if(line.matches("CREWPORT_PID=[0-9]+")){pid=Integer.parseInt(line.substring(13));check();continue;}
                Matcher m=url.matcher(line);
                if(m.find()){check();ready.accept(m.group(1));}
                if(line.contains("Permission denied"))reason="系统拒绝启动 Linux 子进程";
                if(line.contains("MODULE_NOT_FOUND"))reason="运行依赖缺失 请检查构建日志";
                if(line.contains("EADDRINUSE"))reason="本地端口已占用 请重试";
                if(line.contains("ENOSPC"))reason="可用空间不足";
            }
        }
        int exit=process.waitFor();check();
        throw new IOException("引擎退出 "+exit+"  "+reason);
    }
    public synchronized void close(){
        cancelled=true;
        if(process!=null&&process.isAlive()){
            try{
                if(pid>1)Os.kill(pid,OsConstants.SIGQUIT);
                if(!process.waitFor(3,TimeUnit.SECONDS))process.destroyForcibly();
            }catch(Exception ignored){process.destroyForcibly();}
        }
    }
}
