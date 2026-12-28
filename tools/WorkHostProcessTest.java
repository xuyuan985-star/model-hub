package app.modelhub;

import java.io.File;
import java.util.*;

/** Synthetic proc table only. Never starts a PRoot process or sends an OS signal. */
public final class WorkHostProcessTest {
    static final class Fake extends WorkHost.Processes {
        final Map<Integer,WorkHost.Owned> entries=new LinkedHashMap<>();
        final Map<Integer,String> commands=new HashMap<>();
        final List<Integer> signals=new ArrayList<>();
        void put(int pid,int parent,int started,String argv)throws Exception{
            String stat=pid+" (process ) name) S "+parent+String.join("",Collections.nCopies(17," 0"))+" "+started+" 0 0";
            entries.put(pid,new WorkHost.Owned(pid,stat));
            commands.put(pid,argv);
        }
        @Override WorkHost.Owned current(int pid){return entries.get(pid);}
        @Override String[] pids(){return entries.keySet().stream().map(String::valueOf).toArray(String[]::new);}
        @Override String command(int pid){return commands.get(pid);}
        @Override void signal(int pid,int value){signals.add(pid);}
    }
    private static final File PID=new File("rootfs/tmp/dsh-web.pid");
    private static final String WEB="/lib/libproot.so\0--rootfs="+PID.getParentFile().getParent()+
            "\0/bin/sh\0-c\0echo $$ > /tmp/dsh-web.pid; exec /usr/local/bin/dsh web "+
            "--patch /etc/dsh-app/dsh-web.patch.yml --host 127.0.0.1 --port 3300 --no-open";
    private static void check(boolean ok,String why){if(!ok)throw new AssertionError(why);}

    public static void main(String[] args)throws Exception{
        Fake proc=new Fake();
        proc.put(21,10,101,WEB.replace("3300","33001"));
        proc.put(22,21,102,"dsh web");
        proc.put(23,10,103,WEB.replace("rootfs=rootfs","rootfs=rootfs-other"));
        proc.put(24,10,104,"/lib/libproot.so\0--rootfs=rootfs\0/tmp/lingda-remote");
        proc.put(25,12,105,WEB);
        proc.put(26,10,106,"/bin/other\0"+WEB);
        WorkHost.EngineChildren run=new WorkHost.EngineChildren(proc,PID,10,3300);
        run.capture(22,true);
        check(run.parent==null&&run.guest==null,"another launch, root, relay, parent or executable");

        proc.put(31,10,107,WEB);
        proc.put(32,31,108,"/usr/local/bin/node\0/usr/local/bin/dsh\0web");
        run.capture(32,false);
        check(run.parent.pid==31&&run.guest.pid==32,"exact process pair");
        run.capture(22,true);
        check(run.signal(run.guest,15)&&run.signal(run.parent,3),"pid file replacement cannot redirect a signal");
        proc.put(31,10,109,WEB);
        check(!run.signal(run.parent,3),"launcher pid reused");
        proc.put(32,1,108,"dsh web");
        check(run.signal(run.guest,9),"re-parented guest with original start time");
        proc.put(32,31,110,"dsh web");
        check(!run.signal(run.guest,9),"guest pid reused");
        proc.entries.remove(32);
        check(!run.signal(run.guest,9),"guest disappeared");
        check(proc.signals.equals(Arrays.asList(32,31,32)),"unexpected signals");

        WorkHost.EngineChildren early=new WorkHost.EngineChildren(proc,PID,10,3300);
        early.capture(-1,false);
        check(early.parent==null,"no broad lookup on startup");
        early.capture(-1,true);
        check(early.parent.pid==31&&early.guest==null,"missing pid file still allows targeted PRoot quit");
        check(early.signal(early.parent,3),"fallback verified");
        try {
            new WorkHost.Owned(42,"42 (node) Z 1");
            throw new AssertionError("zombie or invalid stat");
        } catch (java.io.IOException expected) {}
        System.out.println("PASS WorkHost PRoot identity, missing and replaced pid, reparenting and PID reuse");
    }
}
