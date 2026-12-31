package dev.crewport;

import android.app.*;
import android.content.*;
import android.os.*;
import java.io.IOException;
import java.util.concurrent.*;

public final class EngineService extends Service {
    static final String LOCAL="local", REMOTE="remote", STOP="stop";
    static volatile String mode="", status="尚未连接", url="";
    static volatile boolean starting=false;
    static volatile int generation=0;
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    final Handler main=new Handler(Looper.getMainLooper());
    volatile LocalRuntime local;
    volatile Tunnel tunnel;
    int run=0;
    private Notification notification(String text){
        PendingIntent open=PendingIntent.getActivity(this,1,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop=PendingIntent.getService(this,2,new Intent(this,EngineService.class).setAction(STOP),PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this,"engine").setSmallIcon(R.drawable.notice).setContentTitle("栖港 CrewPort")
            .setContentText(text).setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null,"停止",stop).build()).build();
    }
    @Override public void onCreate(){
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("engine","团队引擎",NotificationManager.IMPORTANCE_LOW));
    }
    @Override public int onStartCommand(Intent i,int flags,int id){
        if(i==null||STOP.equals(i.getAction())){finish("已停止");return START_NOT_STICKY;}
        if(starting||!url.isEmpty())return START_NOT_STICKY;
        final int ticket=run=++generation;
        mode=i.getAction();status=LOCAL.equals(mode)?"准备本机环境":"正在验证电脑身份";
        starting=true;
        startForeground(37,notification(status));
        String code=i.getStringExtra("pair");
        final boolean onPhone=LOCAL.equals(mode);
        if(onPhone)local=new LocalRuntime(this,s->{if(generation==ticket)status=s;});
        else tunnel=new Tunnel();
        final LocalRuntime host=local;final Tunnel ssh=tunnel;
        worker.submit(()->{
            String reason="连接中断 请重新连接";
            try{
                if(onPhone)host.run(link->ready(ticket,link));
                else {
                    String link=ssh.connect(new Pairing(code));
                    ready(ticket,link);
                    while(generation==ticket&&ssh.alive())Thread.sleep(2000);
                }
            }catch(IllegalArgumentException e){reason="配对串格式有误 请重新扫码";}
            catch(Exception e){
                if(onPhone)reason=e instanceof IOException?"启动失败  "+e.getMessage():"本机环境初始化失败  "+e.getClass().getSimpleName();
                else reason="无法连接电脑 请核对配对码 网络和防火墙";
            }finally{
                if(host!=null)host.close();
                if(ssh!=null)ssh.close();
                final String msg=reason;
                main.post(()->{if(ticket==generation)finish(msg);});
            }
        });
        main.postDelayed(()->{if(ticket==generation&&starting)finish("启动超时 请检查设备存储和网络");},onPhone?360000:35000);
        return START_NOT_STICKY;
    }
    private void ready(int ticket,String link){
        main.post(()->{
            if(ticket!=generation)return;
            url=link;starting=false;status=LOCAL.equals(mode)?"本机引擎运行中":"电脑已连接";
            startForeground(37,notification(status));
        });
    }
    private void finish(String message){
        if(run==generation){generation++;url="";starting=false;status=message;mode="";}
        stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
    }
    @Override public void onDestroy(){
        if(run==generation){generation++;url="";starting=false;mode="";status="服务已退出";}
        LocalRuntime host=local;Tunnel ssh=tunnel;
        if(host!=null)host.cancelled=true;
        worker.shutdownNow();
        new Thread(()->{if(host!=null)host.close();if(ssh!=null)ssh.close();},"CrewPort-stop").start();
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent i){return null;}
}
