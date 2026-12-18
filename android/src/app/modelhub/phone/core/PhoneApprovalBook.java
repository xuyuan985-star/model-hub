package app.modelhub.phone.core;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.LinkedHashSet;

/**
 * The Full preference alone never grants access to a new application.
 * Receipts are local, conversation-specific digests. They contain no screen text, goals or keys.
 * The caller holds the same PhoneTasks lock for a mode change and a receipt read/write.
 */
public final class PhoneApprovalBook {
    private PhoneApprovalBook() {}
    public static boolean valid(String id) {return id!=null&&id.matches("c[a-zA-Z0-9_-]{1,80}");}
    public static String slot(String id) {return "repeat-v1:"+id;}
    public static String fingerprint(String type,String target,String identity,String context) {
        if(type==null||!type.matches("apps|open|number|find")||target==null||
                !target.matches("[\\p{L}\\p{N}._+ -]{2,60}")||target.trim().isEmpty()||
                identity==null||identity.isEmpty()||identity.length()>240||
                context==null||context.length()<4||context.length()>1800)return null;
        try {
            MessageDigest hash=MessageDigest.getInstance("SHA-256");
            for(String value:new String[]{"phone-v1",type,target,identity,context}){
                byte[] bytes=value.getBytes(StandardCharsets.UTF_8);
                hash.update((byte)(bytes.length>>8));hash.update((byte)bytes.length);hash.update(bytes);
            }
            StringBuilder s=new StringBuilder(64);
            for(byte b:hash.digest())s.append(Integer.toHexString((b&255)+256).substring(1));
            return s.toString();
        }catch(Exception unavailable){return null;}
    }
    public static boolean permits(boolean full,String stored,String fingerprint) {
        if(!full||stored==null||fingerprint==null||!fingerprint.matches("[0-9a-f]{64}"))return false;
        for(String digest:stored.split(","))if(fingerprint.equals(digest))return true;
        return false;
    }
    public static String remember(String stored,String fingerprint) {
        if(fingerprint==null||!fingerprint.matches("[0-9a-f]{64}"))return "";
        LinkedHashSet<String> digests=new LinkedHashSet<>();
        digests.add(fingerprint);
        if(stored!=null)for(String digest:stored.split(",")){
            if(digests.size()==24)break;
            if(digest.matches("[0-9a-f]{64}"))digests.add(digest);
        }
        StringBuilder s=new StringBuilder();
        for(String digest:digests){if(s.length()!=0)s.append(',');s.append(digest);}
        return s.toString();
    }
}
