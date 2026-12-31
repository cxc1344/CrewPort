package dev.crewport;

import android.app.*;
import android.os.*;
import android.content.*;
import android.graphics.Color;
import android.net.Uri;
import android.view.*;
import android.widget.*;
import android.webkit.*;
import androidx.webkit.WebViewAssetLoader;
import com.google.zxing.integration.android.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.*;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private final Handler ui=new Handler(Looper.getMainLooper());
    private WebView landing,team;
    private LinearLayout frame,bar;
    private String origin="",last="",problem="";
    private int connected=-1;
    private boolean autoOpen=false,full=false,studio=false,authenticating=false;
    private ValueCallback<Uri[]> files;
    private static final String HOME="https://appassets.androidplatform.net/assets/index.html";
    private int dp(float n){return (int)(n*getResources().getDisplayMetrics().density+.5f);}
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        if(Build.VERSION.SDK_INT>=30)getWindow().setDecorFitsSystemWindows(false);
        frame=new LinearLayout(this);frame.setOrientation(LinearLayout.VERTICAL);frame.setBackgroundColor(0xff101931);
        if(Build.VERSION.SDK_INT>=30)frame.setOnApplyWindowInsetsListener((v,w)->{
            android.graphics.Insets i=w.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
            frame.setPadding(i.left,i.top,i.right,i.bottom);return WindowInsets.CONSUMED;
        });
        setContentView(frame);
        try(InputStream in=getAssets().open("runtime/engine.json")){full=in.read()!=-1;}catch(IOException ignored){}
        bar=new LinearLayout(this);
        bar.setPadding(dp(10),0,dp(10),0);
        nav("栖港",v->showHome());nav("团队",v->openTeam(false));nav("完整工作台",v->openTeam(true));
        frame.addView(bar,new LinearLayout.LayoutParams(-1,dp(45)));bar.setVisibility(View.GONE);
        landing=browser();
        WebViewAssetLoader loader=new WebViewAssetLoader.Builder().addPathHandler("/assets/",new WebViewAssetLoader.AssetsPathHandler(this)).build();
        landing.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                Uri u=r.getUrl();
                if(u.toString().equals(HOME)||u.getPath()!=null&&u.getPath().startsWith("/assets/fonts/"))return loader.shouldInterceptRequest(u);
                return blocked();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
            @Override public void onPageFinished(WebView v,String url){last="";update();}
        });
        // This interface belongs exclusively to the packaged offline launcher.
        landing.addJavascriptInterface(new Controls(),"Port");
        landing.loadUrl(HOME);
        ui.post(tick);
    }
    private void nav(String text,View.OnClickListener click){
        TextView t=new TextView(this);t.setGravity(Gravity.CENTER);t.setText(text);t.setTextSize(14);
        t.setTextColor(0xffe8edff);t.setOnClickListener(click);t.setFocusable(true);
        bar.addView(t,new LinearLayout.LayoutParams(0,-1,1));
    }
    private WebView browser(){
        WebView w=new WebView(this);
        WebSettings s=w.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUseWideViewPort(true);s.setLoadWithOverviewMode(true);
        w.setBackgroundColor(0xff101931);w.setOverScrollMode(View.OVER_SCROLL_NEVER);
        frame.addView(w,new LinearLayout.LayoutParams(-1,0,1));return w;
    }
    private static WebResourceResponse blocked(){return new WebResourceResponse("text/plain","utf-8",403,"Denied",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
    public final class Controls{
        @JavascriptInterface public void start(){ui.post(()->{if(full)begin(null);});}
        @JavascriptInterface public void scan(){ui.post(()->new IntentIntegrator(MainActivity.this).setPrompt("扫描栖港电脑端配对码").setBeepEnabled(false).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE).initiateScan());}
        @JavascriptInterface public void pair(String data){ui.post(()->begin(data));}
        @JavascriptInterface public void resume(){ui.post(()->enter());}
        @JavascriptInterface public void stop(){ui.post(()->new AlertDialog.Builder(MainActivity.this).setTitle("断开当前引擎").setMessage("本机任务会中断  电脑上的任务会继续运行").setPositiveButton("断开",(d,i)->{autoOpen=false;problem="";stopService(new Intent(MainActivity.this,EngineService.class));}).setNegativeButton("取消",null).show());}
    }
    private void begin(String code){
        if(EngineService.starting||!EngineService.url.isEmpty())return;
        if(code!=null){
            try{new Pairing(code);}catch(Exception e){problem="无法识别配对码 请使用电脑端生成的栖港配对码";update();return;}
        }
        problem="";autoOpen=true;
        Intent i=new Intent(this,EngineService.class).setAction(code==null?EngineService.LOCAL:EngineService.REMOTE);
        if(code!=null)i.putExtra("pair",code);
        startForegroundService(i);
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0&&!getPreferences(0).getBoolean("asked",false)){
            getPreferences(0).edit().putBoolean("asked",true).apply();
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},70);
        }
    }
    private final Runnable tick=new Runnable(){public void run(){update();ui.postDelayed(this,450);}};
    private void update(){
        if(connected!=-1&&connected!=EngineService.generation)clearTeam();
        boolean ready=!EngineService.url.isEmpty();
        String text=problem.isEmpty()?EngineService.status:problem;
        String args=JSONObject.quote(text)+","+full+","+EngineService.starting+","+ready+","+JSONObject.quote(EngineService.mode);
        if(!args.equals(last)){last=args;landing.evaluateJavascript("window.statusUpdate&&statusUpdate("+args+")",null);}
        if(autoOpen&&ready&&!authenticating){autoOpen=false;enter();}
    }
    private void clearTeam(){
        showHome();connected=-1;origin="";
        if(team!=null){frame.removeView(team);team.destroy();team=null;}
        if(files!=null){files.onReceiveValue(null);files=null;}
        CookieManager.getInstance().removeAllCookies(null);
    }
    private void showHome(){if(team!=null)team.setVisibility(View.GONE);bar.setVisibility(View.GONE);landing.setVisibility(View.VISIBLE);}
    private void enter(){
        if(team!=null&&connected==EngineService.generation){showTeam();return;}
        if(authenticating||EngineService.url.isEmpty())return;
        final int gen=EngineService.generation;final String link=EngineService.url;
        authenticating=true;problem="正在载入团队";
        new Thread(()->{
            try{
                HttpURLConnection c=(HttpURLConnection)new URL(link).openConnection(java.net.Proxy.NO_PROXY);
                c.setConnectTimeout(8000);c.setReadTimeout(8000);c.setInstanceFollowRedirects(false);
                String cookie;
                try{if(c.getResponseCode()!=303)throw new IOException();cookie=c.getHeaderField("Set-Cookie");if(cookie==null)throw new IOException();}
                finally{c.disconnect();}
                ui.post(()->{
                    if(isDestroyed()||gen!=EngineService.generation){authenticating=false;problem="";return;}
                    origin=link.substring(0,link.indexOf("/?"));
                    CookieManager jar=CookieManager.getInstance();
                    jar.removeAllCookies(ignored->jar.setCookie(origin+"/",cookie,ok->{
                        authenticating=false;problem="";
                        if(isDestroyed()||gen!=EngineService.generation)return;
                        if(!ok){problem="登录会话无法保存 请更新系统 WebView";return;}
                        connected=gen;createTeam();openTeam(false);
                    }));
                });
            }catch(Exception ex){ui.post(()->{authenticating=false;problem="会话连接失败 请重试或断开后重新连接";});}
        },"CrewPort-auth").start();
    }
    private void showTeam(){
        landing.setVisibility(View.GONE);team.setVisibility(View.VISIBLE);bar.setVisibility(View.VISIBLE);
        for(int n=0;n<3;n++)((TextView)bar.getChildAt(n)).setTextColor(n==(studio?2:1)?0xff85dfd5:0xffb5bfd8);
    }
    private void openTeam(boolean detailed){
        if(team==null)return;
        studio=detailed;showTeam();
        team.loadUrl(origin+(studio?"/":"/_crewport/team.html"));
    }
    private void createTeam(){
        team=browser();
        CookieManager.getInstance().setAcceptThirdPartyCookies(team,false);
        final String base=origin;
        team.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params){
                if(files!=null)files.onReceiveValue(null);
                files=callback;
                Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                try{startActivityForResult(i,91);}catch(Exception e){files=null;callback.onReceiveValue(null);}
                return true;
            }
        });
        team.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                String url=req.getUrl().toString();
                if(url.startsWith(base+"/_crewport/")){
                    String f=req.getUrl().getLastPathSegment();
                    if(!Arrays.asList("team.html","team.js","team.css").contains(f))return blocked();
                    try{return new WebResourceResponse(f.endsWith(".html")?"text/html":f.endsWith(".js")?"application/javascript":"text/css","UTF-8",getAssets().open(f));}catch(Exception e){return blocked();}
                }
                return null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req){
                Uri u=req.getUrl();
                if(u.toString().startsWith(base+"/"))return false;
                if("crewport://studio".equals(u.toString())&&req.isForMainFrame()){openTeam(true);return true;}
                if("https".equals(u.getScheme())&&req.isForMainFrame()&&req.hasGesture()){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,u).addCategory(Intent.CATEGORY_BROWSABLE));}catch(Exception e){toast("未找到浏览器");}
                }
                return true;
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError error){
                if(req.isForMainFrame())ui.post(()->{if(!isDestroyed()&&v==team){problem="页面连接中断 请检查引擎后重新连接";clearTeam();}});
            }
        });
        team.getSettings().setSupportZoom(true);team.getSettings().setBuiltInZoomControls(true);team.getSettings().setDisplayZoomControls(false);
    }
    private void toast(String s){Toast.makeText(this,s,Toast.LENGTH_SHORT).show();}
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code==91&&files!=null){
            ArrayList<Uri> list=new ArrayList<>();
            if(result==RESULT_OK&&data!=null){
                if(data.getClipData()!=null){for(int i=0;i<data.getClipData().getItemCount();i++)list.add(data.getClipData().getItemAt(i).getUri());}
                else if(data.getData()!=null)list.add(data.getData());
            }
            list.removeIf(u->u==null||!"content".equals(u.getScheme()));
            files.onReceiveValue(list.isEmpty()?null:list.toArray(new Uri[0]));files=null;return;
        }
        IntentResult r=IntentIntegrator.parseActivityResult(code,result,data);
        if(r!=null&&r.getContents()!=null)begin(r.getContents());
    }
    @Override public void onBackPressed(){
        if(team!=null&&team.getVisibility()==View.VISIBLE){
            if(studio){openTeam(false);return;}
            team.evaluateJavascript("window.goBackTeam?goBackTeam():false",result->{if(!"true".equals(result))showHome();});
        }else landing.evaluateJavascript("window.dismissPanel?dismissPanel():false",result->{if(!"true".equals(result))moveTaskToBack(true);});
    }
    @Override protected void onDestroy(){
        ui.removeCallbacks(tick);
        frame.removeAllViews();if(team!=null)team.destroy();landing.destroy();super.onDestroy();
    }
}
