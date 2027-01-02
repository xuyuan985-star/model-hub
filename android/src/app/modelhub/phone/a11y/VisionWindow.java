package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts.Box;
import app.modelhub.PhoneContracts.Capture;
import app.modelhub.PhoneContracts.UiNode;
import app.modelhub.PhoneContracts.UiWindow;
import app.modelhub.phone.core.PhonePolicies;
import java.util.ArrayList;
import java.util.List;

/** A single foreground window, in display pixels. Same exclusion list for masking and gestures. */
final class VisionWindow {
    final Box screen, window;
    final int id;
    final long contentToken;
    Box contentBounds;
    final List<Box> masks = new ArrayList<Box>();
    private int overlayEnd;
    private final List<String> page = new ArrayList<String>();

    static VisionWindow from(Capture c, List<Box> covered, boolean complete) {
        return from(c, covered, complete, 0L);
    }

    // The predicates below depend solely on these five strings. A running
    // gesture can reuse a negative match for identical labels, never a past
    // tree, a past box, an unchecked node or an old accessibility permission.
    static final class MaskIndex {
        final long token;
        final java.util.Set<List<String>> clear=new java.util.HashSet<>();
        MaskIndex(long token) { this.token=token; }
    }

    static VisionWindow from(Capture c, List<Box> covered, boolean complete, long token) {
        return from(c,covered,complete,token,null);
    }

    static VisionWindow from(Capture c, List<Box> covered, boolean complete, long token,MaskIndex index) {
        if (!complete || c.windows.size() != 1 || c.hiddenWindowTitle || c.unreadableWindowTitle ||
                c.systemInFront || c.ownAppInFront != (token > 0) || c.keyboardShown || c.truncated || c.partial ||
                c.screen == null || c.screen.isEmpty() || c.packageName == null || c.packageName.isEmpty() ||
                PhonePolicies.deniedNow(c.packageName) || PhonePolicies.isSystemPackage(c.packageName)) return null;
        UiWindow app = c.windows.get(0);
        if (app.system || app.root == null || app.bounds == null || app.id < 0 ||
                !c.packageName.equals(app.packageName) ||
                ProtectedPages.isProtected(c.packageName, ProtectedPages.titleTexts(app.root, c.screen.height()))) return null;
        Box visible = c.screen.intersect(app.bounds);
        if (visible.area() < c.screen.area() * 0.8) return null;
        VisionWindow v = new VisionWindow(c, app, visible, token);
        for (Box box : covered) {
            if (box.area() >= c.screen.area() * 0.5) return null;
            v.masks.add(box);
        }
        v.overlayEnd=v.masks.size();
        return v.scan(app.root,token>0 && index!=null && token==index.token ? index : null) ? v : null;
    }

    private VisionWindow(Capture c, UiWindow app, Box visible, long token) {
        contentToken = token;
        id = app.id;
        screen = c.screen;
        window = app.bounds;
        page.add(c.packageName);
        page.add(window.toString());
        page.add(app.title);
        // Always exclude screen edges as well as the exact system window rectangles.
        int width = screen.width(), height = screen.height();
        int margin = Math.min(width, height) / 25;
        masks.add(new Box(0, 0, width, Math.max(visible.top, 2 * margin)));
        masks.add(new Box(0, Math.min(visible.bottom, height - 2 * margin), width, height));
        masks.add(new Box(0, 0, Math.max(visible.left, margin), height));
        masks.add(new Box(Math.min(visible.right, width - margin), 0, width, height));
    }

    private static boolean shouldMask(UiNode node,MaskIndex index) {
        if (node.password || node.editable) return true;
        List<String> key=null;
        if (index!=null) {
            key=java.util.Arrays.asList(node.text,node.desc,node.viewId,node.hint,node.stateDesc);
            if (index.clear.contains(key)) return false;
        }
        if (SensitiveWords.secretHit(node.text, node.desc, node.viewId) != null ||
                SensitiveWords.secretHit(node.hint, node.stateDesc, null) != null ||
                privateText(node.text) || privateText(node.desc) || privateText(node.stateDesc) ||
                sensitiveAction(node.text, node.viewId) || sensitiveAction(node.desc, null)) return true;
        if (key!=null && index.clear.size()<192) {
            for (String field:key) if (field!=null && field.length()>160) return false;
            index.clear.add(key);
        }
        return false;
    }

    private boolean scan(UiNode node,MaskIndex index) {
        if (shouldMask(node,index)) {
            if (node.bounds == null || node.bounds.isEmpty()) return false;
            masks.add(node.bounds);
        }
        // A registered surface can animate continuously. Keep every action target
        // and all masks stable, without treating a changing readout as navigation.
        if (contentToken == 0 || node.clickable || node.actionClick || node.longClickable
                || node.editable || node.checkable || node.scrollable) {
            page.add(node.className);
            page.add(node.viewId);
            page.add(node.bounds == null ? "" : node.bounds.toString());
            page.add(node.editable || node.password ? null : node.text);
            page.add(node.desc);
            page.add(node.checked ? "1" : "0");
            if (contentToken > 0) page.add(node.enabled ? "1" : "0");
        }
        for (UiNode child : node.children) if (!scan(child,index)) return false;
        return true;
    }

    String obstruction(int x,int y,int x2,int y2) {
        for(int i=0;i<masks.size();i++) if(masks.get(i).intersectsSegment(x,y,x2,y2))
            return i<4?"屏幕边缘":i<overlayEnd?"悬浮遮挡":"敏感区域";
        return null;
    }

    private static boolean privateText(String text) {
        return text != null && !text.equals(ScreenMask.mask(text));
    }

    private static boolean sensitiveAction(String label, String id) {
        String reason = SensitiveWords.confirmHit(label, id);
        // Empty layout nodes and icons have no action label. Coordinate taps still require approval.
        return reason != null && !SensitiveWords.ICON_BUTTON_REASON.equals(reason);
    }

    boolean samePage(VisionWindow other) {
        return other != null && contentToken == other.contentToken && id == other.id && screen.width() == other.screen.width() &&
                screen.height() == other.screen.height() && page.equals(other.page);
    }

    boolean sameCapture(VisionWindow other) {
        if (!samePage(other) || masks.size() != other.masks.size()) return false;
        for (int i = 0; i < masks.size(); ++i) {
            if (!masks.get(i).toString().equals(other.masks.get(i).toString())) return false;
        }
        return true;
    }
}
