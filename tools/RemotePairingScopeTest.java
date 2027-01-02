package app.modelhub;

/** Local ownership checks, without Android or a live remote. */
public final class RemotePairingScopeTest {
    static void require(boolean ok){if(!ok)throw new AssertionError();}
    public static void main(String[] args){
        String a="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", b="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        RemotePairingScope p=new RemotePairingScope();
        require(!p.begin("",a)&&!p.begin("A","")&&!p.begin("A","bad"));
        require(!p.visible(false,false,true));
        require(p.begin("A",a)&&!p.begin("B",b)&&p.owns("A",a));
        require(!p.owns("B",a)&&!p.owns("A",b));
        require(!p.visible(false,false,true)&&!p.visible(false,false,false));
        require(p.visible(p.owns("A",a),false,true));
        p.clear();
        require(!p.active()&&!p.owns("A",a)&&p.begin("A",b));
        require(!p.owns("A",a)&&p.owns("A",b));
        require(p.visible(false,true,true));
        p.clear();
        require(p.begin("B",a)&&!p.owns("A",a));
        System.out.println("PASS local pairing scope ownership, late generation, status isolation and saved visibility");
    }
}
