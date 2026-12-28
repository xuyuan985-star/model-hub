package app.modelhub.phone.a11y;

import android.content.Context;

import app.modelhub.PhoneContracts;
import app.modelhub.phone.core.PhoneSystemActions;

import java.util.List;

/**
 * 系统动作实现：复用工具层的 PhoneSystemActions，无障碍层只负责在服务连上时把它挂进 PhoneRegistry。
 */
public final class PhoneA11ySystem implements PhoneContracts.SystemApi {
    private final PhoneContracts.SystemApi delegate;

    public PhoneA11ySystem(Context context) {
        this.delegate = new PhoneSystemActions(context.getApplicationContext());
    }

    @Override
    public List<String[]> apps() {
        return delegate.apps();
    }

    @Override
    public boolean openApp(String appOrPackage, boolean background) {
        return delegate.openApp(appOrPackage, background);
    }

    @Override
    public boolean openUrl(String url, boolean background) {
        return delegate.openUrl(url, background);
    }

    @Override
    public String intent(String kind, String argsJson) {
        return delegate.intent(kind, argsJson);
    }

    @Override
    public PhoneContracts.SettingsLaunch settings(String page, String app) {
        return delegate.settings(page, app);
    }

    @Override
    public String systemLocales() {
        return delegate.systemLocales();
    }

    @Override
    public String calendarList(String startDate, String endDate) {
        return delegate.calendarList(startDate, endDate);
    }

    @Override
    public boolean notify(String title, String text) {
        return delegate.notify(title, text);
    }

    @Override
    public String clipboard(String op, String text) {
        return delegate.clipboard(op, text);
    }

    @Override
    public String shell(String command, long timeoutMs) {
        return delegate.shell(command, timeoutMs);
    }
}
