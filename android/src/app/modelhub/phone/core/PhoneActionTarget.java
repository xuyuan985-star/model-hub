package app.modelhub.phone.core;

import app.modelhub.PhoneContracts.Action;
import app.modelhub.PhoneContracts.Element;
import app.modelhub.PhoneContracts.ScreenSnapshot;

/** Resolve single-action tools against the same filtered snapshot the model received. */
public final class PhoneActionTarget {
    private PhoneActionTarget() {}

    public static String bind(Action act, ScreenSnapshot frame) {
        if (frame == null || frame.id == null || frame.elements == null || frame.hidden || frame.secure || frame.unreadable
                || (act.screenId != null && !act.screenId.equals(frame.id))) {
            return "屏幕已过期或不可读取，请先重新读屏。";
        }
        act.screenId = frame.id;
        boolean type = "type".equals(act.kind);
        boolean scroll = "scroll".equals(act.kind);
        String text = act.targetText;
        if (text != null && text.trim().isEmpty()) return "目标文字为空，请指定元素编号。";
        if (scroll && act.elementId < 0 && text == null) return null;
        Element found = null;
        for (Element item : frame.elements) {
            if (item == null || item.id <= 0 || !item.enabled) continue;
            if (act.elementId >= 0 && item.id != act.elementId) continue;
            if (type && !item.editable) continue;
            if (text != null && !text.equals(item.label) && !text.equals(item.fullText)
                    && !(type && text.equals(item.value))) continue;
            if (act.elementId < 0) {
                if (text == null && !(type && item.focused)) continue;
                if (!type && !scroll && !(act.longPress ? item.longClickable : item.clickable)) continue;
            }
            if (found != null) return "当前屏幕有多个匹配项，请重新读屏后指定元素编号。";
            found = item;
        }
        if (found == null) return "未找到匹配的可用控件，请重新读屏后指定元素编号。";
        // Reject known non-targets before the user is asked to authorize them.
        // The accessibility driver still verifies the current node at dispatch.
        if ("tap".equals(act.kind) && "list".equals(found.kind) && !found.clickable && !found.longClickable)
            return "列表容器不可点击，未触摸。请核对列表内可操作的控件。";
        act.elementId = found.id;
        return null;
    }
}
