package app.modelhub.phone.a11y;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** 翻页收集时的去重与停止判定。纯 Java。 */
public final class CollectedItems {
    public final List<String> items = new ArrayList<String>();
    /** 精确去重走集合（翻页时绝大多数重复就是整条相同），包含关系才回落到线性扫。 */
    private final Set<String> exact = new LinkedHashSet<String>();
    private int chars = 0;

    public boolean add(String text) {
        if (text == null || text.isEmpty()) return false;
        if (exact.contains(text)) return false;
        for (int i = 0; i < items.size(); i++) {
            if (text.length() >= 4 && items.get(i).contains(text)) return false;
        }
        for (int i = 0; i < items.size(); i++) {
            String it = items.get(i);
            if (it.length() >= 4 && text.contains(it)) {
                chars += text.length() - it.length();
                exact.remove(it);
                exact.add(text);
                items.set(i, text);
                return true;
            }
        }
        items.add(text);
        exact.add(text);
        chars += text.length();
        return true;
    }

    public int chars() { return chars; }

    public static final class Page {
        public int added;
        public boolean found;
        public String stopReason;
    }

    /** 读一页：返回新增条数、是否命中 until、以及页面不完整时的停止原因。 */
    public Page readPage(List<String> texts, String until, boolean incomplete) {
        Page page = new Page();
        if (texts != null) {
            for (int i = 0; i < texts.size(); i++) {
                String text = texts.get(i);
                if (add(text)) page.added++;
                if (until != null && !until.isEmpty() && text != null && text.contains(until)) page.found = true;
            }
        }
        if (incomplete) page.stopReason = "页面只读了一部分，无法确认列表是否到底";
        return page;
    }
}
