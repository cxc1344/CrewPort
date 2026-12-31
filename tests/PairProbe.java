package dev.crewport;
import java.io.*;
import java.net.*;
public class PairProbe {
    public static void main(String[] args) throws Exception {
        Pairing p=new Pairing(new BufferedReader(new InputStreamReader(System.in)).readLine());
        try(Tunnel t=new Tunnel()){
            String url=t.connect(p);
            HttpURLConnection auth=(HttpURLConnection)new URL(url).openConnection();
            auth.setInstanceFollowRedirects(false);
            if(auth.getResponseCode()!=303)throw new IOException("expected token exchange");
            String cookie=auth.getHeaderField("Set-Cookie").split(";")[0];
            String origin=url.split("/[?]")[0];
            HttpURLConnection rpc=(HttpURLConnection)new URL(origin+"/api/bot").openConnection();
            rpc.setRequestProperty("Origin",origin);
            rpc.setRequestProperty("Cookie",cookie);
            rpc.setRequestProperty("Content-Type","application/json");
            rpc.setDoOutput(true);
            rpc.getOutputStream().write("{\"endpoint\":\"state\",\"payload\":{}}".getBytes());
            String text=new String(rpc.getInputStream().readAllBytes());
            if(!text.contains("\"bots\":")||!text.contains("\"ok\":true")) throw new IOException("team unavailable");
            System.out.println("SSH pinned key + token + state OK");
        }
    }
}
