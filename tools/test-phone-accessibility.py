"""Run the Android accessibility bridge branches on a desktop JDK, without a device."""
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
source = (root / "android/src/app/modelhub/MainActivity.java").read_text(encoding="utf-8")


def block(header):
    # Compile the real branch, substituting only Android dependencies.
    match = re.search(r"(?ms)^([ \t]*)" + re.escape(header) + r" \{.*?^\1\}", source)
    assert match, header
    return match[0]


fixture = r'''
class MainActivity {
    static boolean toggle, service, driver, fail;
    static class AgentAccService { static boolean isConnected() { return service; } }
    static class PhoneRegistry { static boolean available() { return driver; } }
    static class AppLanguage { static String text(String zh,String en) { return en; } }
    static class Toast {
        static final int LENGTH_LONG=1;
        static Toast makeText(MainActivity app,String hint,int duration) { return new Toast(); }
        void show() {}
    }
    static class Settings { static final String ACTION_ACCESSIBILITY_SETTINGS="settings"; }
    static class Intent { Intent(String action) { assert "settings".equals(action); } }
    boolean isAccEnabled() { return toggle; }
    String pendingPermissionName, result="";
    int launches;
    void startActivity(Intent intent) { launches++; if(fail) throw new IllegalStateException(); }
    void warn(String message) {}
    void js(String callback) { result=callback; }
''' + block("private boolean phoneConnected()") + '''
    void resume() {
''' + block('if ("accessibility".equals(pendingPermissionName))') + '''
    }
    class Bridge {
''' + block("public boolean phoneAvailable()") + '''
        boolean granted(String name) {
''' + block('if ("accessibility".equals(name))') + '''
            throw new AssertionError();
        }
        void request(String safeName) {
''' + block('if ("accessibility".equals(safeName))') + '''
            throw new AssertionError();
        }
    }
    public static void main(String[] args) {
        for (int mask=0; mask<8; mask++) {
            toggle=(mask&1)!=0; service=(mask&2)!=0; driver=(mask&4)!=0;
            MainActivity a=new MainActivity();
            Bridge b=a.new Bridge();
            boolean ready=service && driver;
            assert b.phoneAvailable()==ready && b.granted("accessibility")==ready;
            b.request("accessibility");
            assert a.launches==(ready?0:1);
            if (!ready) {
                assert a.result.isEmpty();
                a.resume();
                assert a.result.endsWith(",false)") && a.pendingPermissionName==null;
                b.request("accessibility");
                service=driver=true;
                a.resume();
            }
            assert a.result.endsWith(",true)") && a.pendingPermissionName==null;
        }
        MainActivity a=new MainActivity();
        service=false; toggle=fail=true;
        a.new Bridge().request("accessibility");
        assert a.launches==1 && a.result.endsWith(",false)") && a.pendingPermissionName==null;
    }
}
'''

with tempfile.TemporaryDirectory() as tmp:
    javac = Path(shutil.which("javac"))
    java = javac.with_name("java" + javac.suffix)
    path = Path(tmp) / "MainActivity.java"
    path.write_text(fixture, encoding="utf-8")
    subprocess.run([javac, "-encoding", "UTF-8", path], check=True)
    subprocess.run([java, "-ea", "-cp", tmp, "MainActivity"], check=True)
print("PASS accessibility toggle, driver connection, settings return and launch failure")
