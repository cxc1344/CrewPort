package dev.crewport;

import java.util.regex.Pattern;
import java.util.Locale;

final class Pairing {
    final String ip, fingerprint, password;
    final int port;
    Pairing(String input) {
        String[] f=input.trim().split(Pattern.quote("|"),-1);
        if (f.length!=5 || !"CP1".equals(f[0]) || !f[1].matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}") ||
                !f[2].matches("[0-9]{1,5}") || !f[3].matches("[0-9a-f]{64}") || !f[4].matches("[0-9a-f]{48}"))
            throw new IllegalArgumentException("请扫描栖港电脑端生成的配对码");
        for(String octet:f[1].split("\\.")) if(Integer.parseInt(octet)>255)throw new IllegalArgumentException("地址无效");
        ip=f[1]; port=Integer.parseInt(f[2]); fingerprint=f[3]; password=f[4];
        if(port<1||port>65535)throw new IllegalArgumentException("端口无效");
    }
    static String hex(byte[] bytes) {
        StringBuilder out=new StringBuilder();
        for(byte b:bytes)out.append(String.format(Locale.US,"%02x",b&255));
        return out.toString();
    }
}
