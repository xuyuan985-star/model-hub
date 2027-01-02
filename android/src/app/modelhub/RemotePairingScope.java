package app.modelhub;

/** One unfinished Remote scan per local client. Consumed only by the serialized relay worker. */
final class RemotePairingScope {
    private String thread, attempt;
    boolean begin(String owner,String id) {
        if(thread!=null || owner==null || owner.trim().isEmpty() || owner.length()>128 ||
                id==null || !id.matches("[0-9a-f]{32}"))return false;
        thread=owner;
        attempt=id;
        return true;
    }
    boolean owns(String owner,String id) {
        return thread!=null && thread.equals(owner) && attempt.equals(id);
    }
    boolean visible(boolean owns,boolean saved,boolean details) {
        return saved || owns || (thread==null && !details);
    }
    boolean active(){return thread!=null;}
    void clear(){thread=null;attempt=null;}
}
