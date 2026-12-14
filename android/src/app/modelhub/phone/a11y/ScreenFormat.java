package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 模型读的紧凑屏幕文本 + 元素表。规则照抄 dsh-Go 的 ScreenFormat.kt：
 * <pre>
 *   屏幕 s7·高德地图·竖屏·键盘收起·共 12 项（歧义原文加引号）
 *   顶部
 *    [1] 按钮 返回
 *    [2] 输入框 "" = "瑞幸咖啡" · 已聚焦
 *   列表 [4] "" · 可下滑
 *    [5] 瑞幸咖啡(科技园店) · 4.6分 · 320m · 营业中
 *      [6] 按钮 路线   [7] 按钮 电话
 *   底部
 *    [11] 标签 综合排序 · 已选   [12] 标签 距离优先
 * </pre>
 * 每个「可交互或有文字」的节点一行；布局节点折叠；可点行吸收其非交互后代的文字；
 * 标签取 text → contentDescription → hint → viewId 尾部；每标签 60 字、每页约 3000 字，
 * 超出写「…另有 N 项」；按位置分顶部 / 中部 / 底部，每个可滚容器一层缩进；
 * ⚠ 标安全闸会问的地方；+ 标相对上一快照的新增；密码内容永不渲染。纯 Java。
 */
public final class ScreenFormat {
    private ScreenFormat() {}

    public static final int LABEL_CAP = 60;
    public static final int FULL_CAP = 300;
    public static final int POOR_TREE = 5;
    private static final int ROW_CAP = 64;
    private static final int MERGE_LABEL = 16;
    private static final double NEW_RATIO_LIMIT = 0.6;

    public static final String QUOTED_LABELS = "（歧义原文加引号）";
    public static final String POOR_TREE_NOTE =
            "提示：本页文字很少（游戏、自绘界面常见）。能看图的模型可以 screen 加 image；否则请用户协助。";

    public static final String KIND_ITEM = "item";
    public static final String KIND_INPUT = "input";
    public static final String KIND_LIST = "list";

    /** 原始标签会伪装成角色（含带括号的输入框说明），命中就得加引号。 */
    private static final Pattern ROLE_PREFIX = Pattern.compile(
            "^(?:输入框\\(|(?:输入框|列表|按钮|开关|勾选框|单选|滑块|下拉框|链接|标签|文本|标题|图片)(?: |（|$))");
    private static final Pattern COORDINATE_SUFFIX = Pattern.compile(" @-?\\d+,-?\\d+$");

    // ------------------------------------------------------------------ 输入

    /** 一次格式化的输入。 */
    public static final class Input {
        public String screenId;
        public String appLabel;
        public String packageName;
        public int screenWidth;
        public int screenHeight;
        /** null = 键盘状态未知。 */
        public Boolean keyboardShown;
        /** 最上层在前；最后一个是主窗口，其余渲染成「弹窗」。 */
        public List<PhoneContracts.UiWindow> windows = new ArrayList<PhoneContracts.UiWindow>();
        public boolean detail;
        /** 同应用上一屏的元素 key（+ 标记用）；null = 不标。 */
        public Set<String> previousKeys;
        /** 头行下面的提示行。 */
        public List<String> notes = new ArrayList<String>();
        /** 前台窗口完全读不到内容（多半被敏感视图策略挡了），与「文字少」不是一回事。 */
        public boolean unreadable;
        public int charBudget = 3000;
        /** 所有原生内容窗口与节点都读完了；与文本预算无关。 */
        public boolean captureComplete;
    }

    /** 格式化结果。 */
    public static final class Formatted {
        public String text = "";
        public List<PhoneContracts.Element> elements = new ArrayList<PhoneContracts.Element>();
        /** 有文字或描述的节点数。 */
        public int textNodes;
        public boolean poorTree;
        public Set<String> keys = new LinkedHashSet<String>();
        /** 被页面预算裁掉的元素数。 */
        public int hidden;
        /** elements 的平行表：复核动作用。 */
        public List<String> fingerprints = new ArrayList<String>();
        /** 编号 → 指纹。 */
        public Map<Integer, String> fingerprintById = new HashMap<Integer, String>();
    }

    /** 不受预算限制的全量元素（复核、collect 用）。 */
    public static final class Indexed {
        public String fingerprint;
        public int ref;
        public int windowId;
        public String kind;
        public String role;
        public PhoneContracts.Box bounds;
        public String fullText;
        /** 列表：其条目文字，按屏幕顺序。 */
        public List<String> itemTexts = new ArrayList<String>();
        public PhoneContracts.Element element;
        Item item;
    }

    // ------------------------------------------------------------------ Item

    /** 一个可编号的元素。 */
    static final class Item {
        final PhoneContracts.UiNode node;
        final PhoneContracts.UiWindow window;
        final String kind;
        final String role;
        /** 已遮罩、单行、未截断。输入框是它的名字（永远不是内容）。 */
        final String label;
        final List<String> states;
        /** 输入框内容（已遮罩）；空 / 密码 / 机密时为 null。 */
        final String content;
        final List<Item> subs;
        final Boolean checkedState;
        final boolean secret;
        final boolean horizontal;
        /** 让点击这个目标要先问的那个词（⚠），没有则 null。 */
        final String sensitive;

        Item list;
        Item parent;

        Item(PhoneContracts.UiNode node, PhoneContracts.UiWindow window, String kind, String role, String label,
             List<String> states, String content, List<Item> subs, Boolean checkedState, boolean secret,
             boolean horizontal) {
            this.node = node;
            this.window = window;
            this.kind = kind;
            this.role = role == null ? "" : role;
            this.label = label == null ? "" : label;
            this.states = states == null ? new ArrayList<String>() : states;
            this.content = content;
            this.subs = subs == null ? new ArrayList<Item>() : subs;
            this.checkedState = checkedState;
            this.secret = secret;
            this.horizontal = horizontal;
            this.sensitive = (KIND_ITEM.equals(kind)
                    && (node.clickable || node.longClickable || node.checkable)
                    && !"文本".equals(this.role))
                    ? SensitiveWords.confirmHit(this.label, node.viewId)
                    : null;
        }

        String fingerprint() {
            String identity;
            if (KIND_LIST.equals(kind)) {
                identity = field(node.className) + "|" + field(node.viewId) + "|" + field(label);
            } else if (KIND_INPUT.equals(kind)) {
                identity = field(label) + "|" + field(node.viewId) + "|" + node.password;
            } else {
                identity = field(label) + "|" + field(node.viewId);
            }
            // R3-N06：指纹带包名，别 App 里同位置同标签的控件不再被当成同一个目标。
            return field(window.packageName) + "|w" + window.id + "|" + boundsOf(node) + "|" + role
                    + "|" + identity + (checkedState != null ? "|c=" + checkedState : "");
        }

        private static String field(String value) {
            return value == null ? "-1:" : value.length() + ":" + value;
        }

        String key(int labelCap) {
            return role + "|" + ScreenText.clip(label, labelCap);
        }

        String fullText() {
            List<String> parts = new ArrayList<String>();
            if (!label.isEmpty()) parts.add(label);
            if (KIND_INPUT.equals(kind) && content != null) parts.add("\"" + content + "\"");
            if (!KIND_LIST.equals(kind)) {
                for (int i = 0; i < subs.size(); i++) {
                    Item sub = subs.get(i);
                    if (KIND_LIST.equals(sub.kind)) {
                        for (int k = 0; k < sub.subs.size(); k++) {
                            String subLabel = sub.subs.get(k).label;
                            if (!subLabel.isEmpty()) parts.add(subLabel);
                        }
                    } else if ("文本".equals(sub.role) || "图片".equals(sub.role)
                            || "标题".equals(sub.role) || sub.role.isEmpty()) {
                        if (!sub.label.isEmpty()) parts.add(sub.label);
                    }
                }
            }
            return ScreenText.clip(joinDistinct(parts, " · "), FULL_CAP);
        }

        PhoneContracts.Element toElement(int id, Integer listId, Integer parentId, String key, int labelCap) {
            PhoneContracts.Element e = new PhoneContracts.Element();
            e.id = id;
            e.windowId = window.id;
            e.packageName = window.packageName;
            e.ref = node.ref;
            e.kind = kind;
            e.role = role;
            e.label = ScreenText.clip(label, labelCap);
            e.fullText = fullText();
            e.bounds = boundsOf(node);
            e.clickable = node.clickable;
            e.longClickable = node.longClickable;
            e.editable = KIND_INPUT.equals(kind);
            e.password = node.password;
            e.secret = secret;
            e.checkable = node.checkable;
            e.scroll = node.scroll;
            e.horizontal = horizontal;
            e.viewId = node.viewId;
            e.sensitiveWord = sensitive;
            e.listId = listId;
            e.parentId = parentId;
            e.key = key;
            if (!KIND_INPUT.equals(kind) || node.password || secret) {
                e.value = null;
            } else if (node.showingHint) {
                e.value = "";
            } else {
                e.value = content;
            }
            e.focused = KIND_INPUT.equals(kind) && node.focused;
            e.enabled = node.enabled;
            e.checked = node.checked;
            e.selected = node.selected;
            return e;
        }
    }

    // ------------------------------------------------------------------ Line

    private static final int LINE_HEADER = 0;
    private static final int LINE_MORE = 1;
    private static final int LINE_ROW = 2;
    private static final int LINE_LIST_HEAD = 3;

    private static final class Line {
        final int type;
        final int indent;
        final boolean reserved;
        String text;
        boolean toolHints;
        int count;
        List<Item> row;
        Item list;

        private Line(int type, int indent, boolean reserved) {
            this.type = type;
            this.indent = indent;
            this.reserved = reserved;
        }

        static Line header(String text, boolean reserved) {
            Line line = new Line(LINE_HEADER, 0, reserved);
            line.text = text;
            return line;
        }

        static Line more(int indent, boolean toolHints) {
            Line line = new Line(LINE_MORE, indent, false);
            line.toolHints = toolHints;
            return line;
        }

        static Line row(int indent, boolean reserved, List<Item> row) {
            Line line = new Line(LINE_ROW, indent, reserved);
            line.row = row;
            return line;
        }

        static Line listHead(int indent, boolean reserved, Item list) {
            Line line = new Line(LINE_LIST_HEAD, indent, reserved);
            line.list = list;
            return line;
        }

        List<Item> items() {
            if (type == LINE_ROW) return row;
            if (type == LINE_LIST_HEAD) return Collections.singletonList(list);
            return Collections.emptyList();
        }

        int elementCount() {
            return items().size();
        }

        int estimate(boolean detail, int labelCap) {
            if (type == LINE_HEADER) return text.length() + 1;
            if (type == LINE_MORE) return 30;
            if (type == LINE_ROW) {
                int sum = indent;
                for (int i = 0; i < row.size(); i++) {
                    sum += body(row.get(i), 99, detail, false, labelCap).length() + 3;
                }
                return sum;
            }
            return indent + body(list, 99, detail, false, labelCap).length() + 1;
        }

        String render(Map<Item, Integer> ids, boolean detail, int labelCap, Set<Item> newItems) {
            if (type == LINE_HEADER) return text;
            if (type == LINE_MORE) {
                return spaces(indent / 2) + (toolHints
                        ? "…另有 " + count + " 项，用 collect 或 scroll"
                        : "…另有 " + count + " 项");
            }
            if (type == LINE_ROW) {
                StringBuilder sb = new StringBuilder(spaces(indent / 2));
                for (int i = 0; i < row.size(); i++) {
                    Item item = row.get(i);
                    if (i > 0) sb.append("   ");
                    Integer id = ids.get(item);
                    sb.append(body(item, id == null ? 99 : id.intValue(), detail,
                            newItems != null && newItems.contains(item), labelCap));
                }
                return sb.toString();
            }
            Integer id = ids.get(list);
            return spaces(indent / 2) + body(list, id == null ? 99 : id.intValue(), detail, false, labelCap);
        }
    }

    private static String spaces(int count) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < count; i++) sb.append(' ');
        return sb.toString();
    }

    // ------------------------------------------------------------------ format

    public static Formatted format(Input input) {
        return format(input, LABEL_CAP, true);
    }

    /** 只读伴随采样：保留更长的标签，不给手机工具建议。 */
    public static Formatted formatCompanion(Input input) {
        return format(input, 200, false);
    }

    private static Formatted format(Input input, int labelCap, boolean toolHints) {
        Formatted out = new Formatted();

        List<PhoneContracts.UiWindow> windows = new ArrayList<PhoneContracts.UiWindow>();
        for (int i = 0; i < input.windows.size(); i++) {
            PhoneContracts.UiWindow window = input.windows.get(i);
            if (window != null && window.root != null) windows.add(window);
        }

        int textNodes = 0;
        for (int i = 0; i < windows.size(); i++) textNodes += countText(windows.get(i).root);

        List<Line> lines = new ArrayList<Line>();
        for (int index = 0; index < windows.size(); index++) {
            PhoneContracts.UiWindow window = windows.get(index);
            List<Item> items = flatten(window.root, window, null);
            Collections.sort(items, new Comparator<Item>() {
                @Override public int compare(Item a, Item b) {
                    int byTop = boundsOf(a.node).top - boundsOf(b.node).top;
                    return byTop != 0 ? byTop : boundsOf(a.node).left - boundsOf(b.node).left;
                }
            });
            if (index < windows.size() - 1) {
                if (items.isEmpty()) continue;
                String title = ScreenText.clean(window.title);
                lines.add(Line.header(ScreenText.isBlank(window.title) ? "弹窗"
                        : "弹窗 · " + ScreenText.clip(title == null ? "" : title, 20), false));
                emit(items, 2, lines, false, null, null);
            } else {
                zones(items, input.screenHeight, lines);
            }
        }

        List<String> notes = new ArrayList<String>(input.notes);
        boolean poor = textNodes < POOR_TREE && !windows.isEmpty();
        // 读不到内容（大概率被敏感视图策略挡了）不能说成「游戏、自绘界面」，那会把模型带到另一个方向。
        if (poor && !input.unreadable && toolHints) notes.add(POOR_TREE_NOTE);

        // 页面预算：保留底部（导航），中间裁掉并给提示。
        int notesLen = 0;
        for (int i = 0; i < notes.size(); i++) notesLen += notes.get(i).length() + 1;
        int headerLen = 40 + QUOTED_LABELS.length() + (input.appLabel == null ? 0 : input.appLabel.length()) + notesLen;
        int[] lengths = new int[lines.size()];
        int total = headerLen;
        for (int i = 0; i < lines.size(); i++) {
            lengths[i] = lines.get(i).estimate(input.detail, labelCap);
            total += lengths[i];
        }

        List<Line> kept = lines;
        int hidden = 0;
        if (total > input.charBudget) {
            int reservedLen = 0;
            for (int i = 0; i < lines.size(); i++) {
                if (lines.get(i).reserved) reservedLen += lengths[i];
            }
            boolean keepReserved = headerLen + reservedLen + 60 < input.charBudget * 2 / 3;
            int available = input.charBudget - headerLen - 40 - (keepReserved ? reservedLen : 0);
            List<Line> cut = new ArrayList<Line>();
            boolean cutStarted = false;
            for (int i = 0; i < lines.size(); i++) {
                Line line = lines.get(i);
                if (keepReserved && line.reserved) {
                    cut.add(line);
                    continue;
                }
                if (!cutStarted && lengths[i] <= available) {
                    cut.add(line);
                    available -= lengths[i];
                    continue;
                }
                if (!cutStarted) {
                    cutStarted = true;
                    cut.add(Line.more(line.indent, toolHints));
                }
                hidden += line.elementCount();
            }
            if (hidden > 0) {
                for (int i = 0; i < cut.size(); i++) {
                    if (cut.get(i).type == LINE_MORE) cut.get(i).count = hidden;
                }
            }
            kept = cut;
        }

        // 编号按阅读顺序。
        Map<Item, Integer> ids = new LinkedHashMap<Item, Integer>();
        int next = 1;
        for (int i = 0; i < kept.size(); i++) {
            List<Item> items = kept.get(i).items();
            for (int k = 0; k < items.size(); k++) ids.put(items.get(k), Integer.valueOf(next++));
        }
        int count = next - 1;

        Set<String> prev = input.previousKeys;
        Map<Item, String> keyOf = new IdentityHashMap<Item, String>();
        for (Map.Entry<Item, Integer> entry : ids.entrySet()) {
            keyOf.put(entry.getKey(), entry.getKey().key(labelCap));
        }
        boolean markNew = false;
        if (prev != null && count > 0) {
            int fresh = 0;
            for (Map.Entry<Item, Integer> entry : ids.entrySet()) {
                Item item = entry.getKey();
                if (!KIND_LIST.equals(item.kind) && !prev.contains(keyOf.get(item))) fresh++;
            }
            markNew = ((double) fresh / count) <= NEW_RATIO_LIMIT;
        }
        Set<Item> newItems = null;
        if (markNew) {
            newItems = Collections.newSetFromMap(new IdentityHashMap<Item, Boolean>());
            for (Map.Entry<Item, Integer> entry : ids.entrySet()) {
                Item item = entry.getKey();
                if (!KIND_LIST.equals(item.kind) && !prev.contains(keyOf.get(item))) newItems.add(item);
            }
        }

        String orientation = input.screenWidth > input.screenHeight ? "横屏" : "竖屏";
        String keyboard = input.keyboardShown == null ? "键盘状态未知"
                : (input.keyboardShown.booleanValue() ? "键盘弹出" : "键盘收起");
        String cleanedApp = ScreenText.clean(input.appLabel);
        String app = cleanedApp != null ? cleanedApp
                : (input.packageName != null ? input.packageName : "未知应用");

        StringBuilder header = new StringBuilder();
        header.append("屏幕 ").append(input.screenId).append('·').append(app).append('·')
                .append(orientation).append('·').append(keyboard).append("·共 ").append(count)
                .append(" 项").append(QUOTED_LABELS);
        for (int i = 0; i < notes.size(); i++) header.append('\n').append(notes.get(i));
        if (count == 0) header.append('\n').append("（没有可读的元素）");
        for (int i = 0; i < kept.size(); i++) {
            header.append('\n');
            header.append(kept.get(i).render(ids, input.detail, labelCap, newItems));
        }

        for (Map.Entry<Item, Integer> entry : ids.entrySet()) {
            Item item = entry.getKey();
            int id = entry.getValue().intValue();
            Integer listId = item.list == null ? null : ids.get(item.list);
            Integer parentId = item.parent == null ? null : ids.get(item.parent);
            PhoneContracts.Element element = item.toElement(id, listId, parentId, keyOf.get(item), labelCap);
            out.elements.add(element);
            String fingerprint = item.fingerprint();
            out.fingerprints.add(fingerprint);
            out.fingerprintById.put(Integer.valueOf(id), fingerprint);
            out.keys.add(keyOf.get(item));
        }

        out.text = header.toString();
        out.textNodes = textNodes;
        out.poorTree = poor;
        out.hidden = hidden;
        return out;
    }

    /** [windows] 的全部元素（无预算、无编号），用于匹配指纹或读列表。 */
    public static List<Indexed> index(List<PhoneContracts.UiWindow> windows) {
        List<Indexed> out = new ArrayList<Indexed>();
        if (windows == null) return out;
        for (int i = 0; i < windows.size(); i++) {
            PhoneContracts.UiWindow window = windows.get(i);
            if (window == null || window.root == null) continue;
            walkIndex(flatten(window.root, window, null), out);
        }
        return out;
    }

    private static void walkIndex(List<Item> items, List<Indexed> out) {
        for (int i = 0; i < items.size(); i++) {
            Item item = items.get(i);
            Indexed indexed = new Indexed();
            indexed.fingerprint = item.fingerprint();
            indexed.ref = item.node.ref;
            indexed.windowId = item.window.id;
            indexed.kind = item.kind;
            indexed.role = item.role;
            indexed.bounds = boundsOf(item.node);
            indexed.fullText = item.fullText();
            if (KIND_LIST.equals(item.kind)) {
                for (int k = 0; k < item.subs.size(); k++) {
                    String text = item.subs.get(k).fullText();
                    if (!ScreenText.isBlank(text)) indexed.itemTexts.add(text);
                }
            }
            indexed.element = item.toElement(0, null, null, item.key(LABEL_CAP), LABEL_CAP);
            indexed.item = item;
            out.add(indexed);
            walkIndex(item.subs, out);
        }
    }

    // ------------------------------------------------------------------ flatten

    private static boolean actionable(PhoneContracts.UiNode n) {
        return n.clickable || n.longClickable || n.checkable;
    }

    private static boolean isList(PhoneContracts.UiNode n) {
        return n.scrollable && !n.children.isEmpty() && !n.editable;
    }

    private static List<Item> flatten(PhoneContracts.UiNode node, PhoneContracts.UiWindow window, String parentClass) {
        List<Item> out = new ArrayList<Item>();
        if (node == null) return out;
        if (node.editable) {
            out.add(input(node, window));
            return out;
        }
        if (isList(node)) {
            out.add(list(node, window));
            return out;
        }
        if (actionable(node)) return action(node, window, parentClass);

        String own = ScreenText.clean(node.text);
        if (own == null) own = ScreenText.clean(node.desc);
        List<Item> children = new ArrayList<Item>();
        for (int i = 0; i < node.children.size(); i++) {
            children.addAll(flatten(node.children.get(i), window, node.className));
        }
        if (own == null) return children;
        out.add(text(node, window, own, parentClass));
        for (int i = 0; i < children.size(); i++) {
            Item child = children.get(i);
            boolean duplicate = KIND_ITEM.equals(child.kind) && child.subs.isEmpty()
                    && "文本".equals(child.role) && child.label.equals(own);
            if (!duplicate) out.add(child);
        }
        return out;
    }

    private static Item text(PhoneContracts.UiNode node, PhoneContracts.UiWindow window, String label, String parentClass) {
        String role;
        if (node.heading) {
            role = "标题";
        } else if ("标签".equals(role(node, true, parentClass))) {
            role = "标签"; // 选中的底部 tab，通常不可点
        } else if (ScreenText.isBlank(node.text) && isImage(node)) {
            role = "图片";
        } else {
            role = "文本";
        }
        List<String> states = new ArrayList<String>();
        if (node.selected) states.add("已选");
        return new Item(node, window, KIND_ITEM, role, label, states, null, null, null, false, false);
    }

    private static Item input(PhoneContracts.UiNode node, PhoneContracts.UiWindow window) {
        String hint = ScreenText.clean(node.hint);
        if (hint == null && node.showingHint) hint = ScreenText.clean(node.text);
        String secretWord = SensitiveWords.secretHit(hint, node.desc, node.viewId);
        String name = ScreenText.clean(node.desc);
        if (name == null) name = hint;
        if (name == null) name = ScreenText.idTail(node.viewId);
        if (name == null) name = "";
        boolean secret = secretWord != null && !node.password;
        String role;
        if (node.password) {
            role = "输入框(密码，不可代填)";
        } else if (secret) {
            role = "输入框(" + secretLabel(secretWord) + "，不可代填)";
        } else {
            role = "输入框";
        }
        String content = (node.password || secret || node.showingHint) ? null : ScreenText.clean(node.text);
        List<String> states = new ArrayList<String>();
        // 只有显示了 hint 才能证明输入框是空的：有些应用从不暴露输入框文字，
        // 在那里写「空」会被读成「我的点击没反应」。
        if (content == null && !node.password && !secret && node.showingHint) states.add("空");
        if (node.focused) states.add("已聚焦");
        if (!node.enabled) states.add("不可用");
        return new Item(node, window, KIND_INPUT, role, name, states, content, null, null, secret, false);
    }

    private static Item list(PhoneContracts.UiNode node, PhoneContracts.UiWindow window) {
        List<Item> subs = new ArrayList<Item>();
        for (int i = 0; i < node.children.size(); i++) {
            subs.addAll(flatten(node.children.get(i), window, node.className));
        }
        String className = node.className == null ? "" : node.className;
        boolean horizontal = (node.scroll & (PhoneContracts.Scroll.LEFT | PhoneContracts.Scroll.RIGHT)) != 0
                || className.contains("Horizontal") || className.contains("ViewPager")
                || (node.children.size() >= 2
                    && boundsOf(node.children.get(0)).rowOverlap(boundsOf(node.children.get(1))) > 0.5
                    && boundsOf(node.children.get(1)).left >= boundsOf(node.children.get(0)).right - 2);
        boolean forward = (node.scroll & PhoneContracts.Scroll.FORWARD) != 0;
        boolean backward = (node.scroll & PhoneContracts.Scroll.BACKWARD) != 0;
        List<String> states = new ArrayList<String>();
        if (horizontal) {
            boolean right = (node.scroll & PhoneContracts.Scroll.RIGHT) != 0 || forward;
            boolean left = (node.scroll & PhoneContracts.Scroll.LEFT) != 0 || backward;
            if (left && right) states.add("可左右滑");
            else if (right) states.add("可右滑");
            else if (left) states.add("可左滑");
        } else {
            boolean down = (node.scroll & PhoneContracts.Scroll.DOWN) != 0 || forward;
            boolean up = (node.scroll & PhoneContracts.Scroll.UP) != 0 || backward;
            if (up && down) states.add("可上下滑");
            else if (down) states.add("可下滑");
            else if (up) states.add("可上滑");
        }
        String label = ScreenText.clean(node.desc);
        if (label == null) label = "";
        return new Item(node, window, KIND_LIST, "列表", label, states, null, subs, null, false, horizontal);
    }

    private static List<Item> action(PhoneContracts.UiNode node, PhoneContracts.UiWindow window, String parentClass) {
        final List<String> texts = new ArrayList<String>();
        final List<Item> subs = new ArrayList<Item>();
        gather(node, window, texts, subs);

        // 一行里只有一个不可点的开关 / 勾选框时，整行读成那个开关（设置页常见）。
        PhoneContracts.UiNode checkNode = node.checkable ? node : null;
        String checkRole = null;
        Item absorbed = null;
        int checkCount = 0;
        for (int i = 0; i < subs.size(); i++) {
            Item sub = subs.get(i);
            if (KIND_ITEM.equals(sub.kind) && sub.node.checkable && !sub.node.clickable && sub.subs.isEmpty()) {
                checkCount++;
                absorbed = sub;
            }
        }
        if (checkCount == 1 && absorbed != null) {
            subs.remove(absorbed);
            if (checkNode == null) checkNode = absorbed.node;
            checkRole = absorbed.role;
            if (!absorbed.label.isEmpty() && !texts.contains(absorbed.label)) texts.add(absorbed.label);
        }

        String own = ScreenText.clean(node.text);
        if (own == null) own = ScreenText.clean(node.desc);
        List<String> merged = new ArrayList<String>();
        Set<String> seen = new HashSet<String>();
        for (int i = 0; i < texts.size(); i++) {
            String text = texts.get(i);
            if (!text.equals(own) && seen.add(text)) merged.add(text);
        }
        String readable = own;
        if (readable == null) {
            String joined = join(merged, " · ");
            if (!joined.isEmpty()) readable = joined;
        }
        if (readable == null) readable = ScreenText.clean(node.hint);
        if (readable == null && !subs.isEmpty() && checkNode == null) return subs; // 纯包裹：控件自己说话
        String label = readable != null ? readable : ScreenText.idTail(node.viewId);

        String role = role(node, own != null, parentClass);
        if (checkRole != null && (role.isEmpty() || "按钮".equals(role) || "勾选框".equals(role))) role = checkRole;
        if (label == null && role.isEmpty()) role = "按钮";

        List<String> states = new ArrayList<String>();
        if (checkNode != null) {
            if ("开关".equals(role)) states.add(checkNode.checked ? "开" : "关");
            else if ("勾选框".equals(role) || "单选".equals(role)) states.add(checkNode.checked ? "✓" : "空");
            else if (checkNode.checked) states.add("已勾选");
        }
        if (node.selected) states.add("已选");
        if ("滑块".equals(role) && node.rangeCurrent != null) {
            Double current = ScreenText.parseDouble(node.rangeCurrent);
            Double max = ScreenText.parseDouble(node.rangeMax);
            if (current != null) {
                boolean showMax = max != null && max.doubleValue() > 0 && max.doubleValue() <= 1000
                        && max.doubleValue() != 100;
                states.add(showMax
                        ? ScreenText.fmt(current.doubleValue()) + "/" + ScreenText.fmt(max.doubleValue())
                        : ScreenText.fmt(current.doubleValue()));
            }
        }
        String stateDesc = ScreenText.clean(node.stateDesc);
        if (stateDesc != null && !"开关".equals(role) && !"勾选框".equals(role) && !"单选".equals(role)
                && stateDesc.length() <= 10 && !stateDesc.equals(label) && !states.contains(stateDesc)) {
            states.add(stateDesc);
        }
        if (!node.enabled) states.add("不可用");

        List<Item> out = new ArrayList<Item>();
        out.add(new Item(node, window, KIND_ITEM, role, label == null ? "" : label, states, null, subs,
                checkNode == null ? null : Boolean.valueOf(checkNode.checked), false, false));
        return out;
    }

    private static void gather(PhoneContracts.UiNode n, PhoneContracts.UiWindow window,
                               List<String> texts, List<Item> subs) {
        for (int i = 0; i < n.children.size(); i++) {
            PhoneContracts.UiNode c = n.children.get(i);
            if (c.editable) {
                subs.add(input(c, window));
            } else if (isList(c)) {
                subs.add(list(c, window));
            } else if (actionable(c)) {
                subs.addAll(action(c, window, n.className));
            } else {
                String text = ScreenText.clean(c.text);
                if (text == null) text = ScreenText.clean(c.desc);
                if (text != null) texts.add(text);
                gather(c, window, texts, subs);
            }
        }
    }

    private static String role(PhoneContracts.UiNode node, boolean ownText, String parentClass) {
        String className = node.className == null ? "" : node.className;
        String cls = className.substring(className.lastIndexOf('.') + 1);
        String hint = node.roleHint == null ? "" : node.roleHint;
        if (cls.contains("Switch") || "ToggleButton".equals(cls) || "switch".equals(hint) || "开关".equals(hint)) return "开关";
        if ("CheckBox".equals(cls) || "CheckedTextView".equals(cls) || "checkbox".equals(hint) || "复选框".equals(hint)) return "勾选框";
        if ("RadioButton".equals(cls) || "radio".equals(hint) || "radiobutton".equals(hint) || "单选按钮".equals(hint)) return "单选";
        if ("SeekBar".equals(cls) || "RatingBar".equals(cls) || cls.contains("Slider")
                || "slider".equals(hint) || "滑块".equals(hint)) return "滑块";
        if ("Spinner".equals(cls) || "combobox".equals(hint) || "popupbutton".equals(hint) || "下拉列表".equals(hint)) return "下拉框";
        if ("link".equals(hint) || "链接".equals(hint)) return "链接";
        if (cls.contains("TabView") || cls.endsWith("$Tab") || "Tab".equals(cls)
                || "tab".equals(hint) || "标签".equals(hint)
                || cls.contains("NavigationItemView") || cls.contains("NavigationBarItemView")
                || (parentClass != null && (parentClass.contains("TabWidget")
                    || parentClass.contains("TabLayout") || parentClass.contains("BottomNavigation")))) {
            return "标签";
        }
        if (node.checkable) return "勾选框";
        if ("Button".equals(cls) || "ImageButton".equals(cls) || cls.endsWith("Button")
                || "button".equals(hint) || "按钮".equals(hint)) return "按钮";
        if (isImage(node)) return "按钮";
        if (ownText && node.children.isEmpty()) return "按钮";
        return "";
    }

    // ------------------------------------------------------------------ 行与分区

    private static final int ZONE_TOP = 0;
    private static final int ZONE_MIDDLE = 1;
    private static final int ZONE_BOTTOM = 2;

    private static int zoneOf(Item item, int screenHeight) {
        int h = Math.max(screenHeight, 1);
        int centerY = boundsOf(item.node).centerY();
        if (centerY < h * 0.2) return ZONE_TOP;
        if (centerY > h * 0.86) return ZONE_BOTTOM;
        return ZONE_MIDDLE;
    }

    private static void zones(List<Item> items, int screenHeight, List<Line> out) {
        List<Item> top = new ArrayList<Item>();
        List<Item> middle = new ArrayList<Item>();
        List<Item> bottom = new ArrayList<Item>();
        for (int i = 0; i < items.size(); i++) {
            int zone = zoneOf(items.get(i), screenHeight);
            if (zone == ZONE_TOP) top.add(items.get(i));
            else if (zone == ZONE_BOTTOM) bottom.add(items.get(i));
            else middle.add(items.get(i));
        }
        if (!top.isEmpty()) {
            out.add(Line.header("顶部", false));
            emit(top, 2, out, false, null, null);
        }
        if (!middle.isEmpty()) {
            // 中部的列表自己当头（示例里的「列表 [4] 可下滑」）。
            boolean needHeader = true;
            List<Item> run = new ArrayList<Item>();
            for (int i = 0; i < middle.size(); i++) {
                Item item = middle.get(i);
                if (KIND_LIST.equals(item.kind)) {
                    if (!run.isEmpty()) {
                        if (needHeader) out.add(Line.header("中部", false));
                        needHeader = false;
                        emit(run, 2, out, false, null, null);
                        run = new ArrayList<Item>();
                    }
                    List<Item> single = new ArrayList<Item>();
                    single.add(item);
                    emit(single, 0, out, false, null, null);
                    needHeader = true;
                } else {
                    run.add(item);
                }
            }
            if (!run.isEmpty()) {
                if (needHeader) out.add(Line.header("中部", false));
                emit(run, 2, out, false, null, null);
            }
        }
        if (!bottom.isEmpty()) {
            out.add(Line.header("底部", true));
            emit(bottom, 2, out, true, null, null);
        }
    }

    private static void emit(List<Item> items, int indent, List<Line> out, boolean reserved, Item list, Item parent) {
        int i = 0;
        while (i < items.size()) {
            Item item = items.get(i);
            item.list = list;
            item.parent = parent;
            if (KIND_LIST.equals(item.kind)) {
                out.add(Line.listHead(indent, reserved, item));
                emit(item.subs, indent + 2, out, reserved, item, null);
                i++;
                continue;
            }
            List<Item> row = new ArrayList<Item>();
            row.add(item);
            int length = body(item, 99, false, false, LABEL_CAP).length();
            while (i + 1 < items.size() && mergeable(row.get(row.size() - 1), items.get(i + 1))) {
                Item next = items.get(i + 1);
                int add = body(next, 99, false, false, LABEL_CAP).length() + 3;
                if (indent + length + add > ROW_CAP) break;
                next.list = list;
                next.parent = parent;
                row.add(next);
                length += add;
                i++;
            }
            out.add(Line.row(indent, reserved, row));
            for (int k = 0; k < row.size(); k++) {
                Item member = row.get(k);
                if (!member.subs.isEmpty()) emit(member.subs, indent + 4, out, reserved, list, member);
            }
            i++;
        }
    }

    private static boolean mergeable(Item a, Item b) {
        return KIND_ITEM.equals(a.kind) && KIND_ITEM.equals(b.kind)
                && a.subs.isEmpty() && b.subs.isEmpty()
                && !a.role.isEmpty() && a.role.equals(b.role)
                && a.label.length() <= MERGE_LABEL && b.label.length() <= MERGE_LABEL
                && boundsOf(a.node).rowOverlap(boundsOf(b.node)) >= 0.5
                && boundsOf(b.node).left >= boundsOf(a.node).left;
    }

    private static String body(Item item, int id, boolean detail, boolean isNew, int labelCap) {
        StringBuilder sb = new StringBuilder();
        if (KIND_LIST.equals(item.kind)) {
            sb.append("列表 [").append(id).append(']');
        } else {
            if (isNew) sb.append('+');
            if (item.sensitive != null) sb.append('⚠');
            sb.append('[').append(id).append(']');
            if (!item.role.isEmpty()) sb.append(' ').append(item.role);
        }
        // 只给有歧义的原始标签加引号；原生标签 / 值与选择器身份保持不变。
        sb.append(' ').append(displayLabel(ScreenText.clip(item.label, labelCap)));
        if (KIND_INPUT.equals(item.kind) && item.content != null) {
            sb.append(" = ").append(ScreenText.jsonQuote(ScreenText.clip(item.content, labelCap)));
        }
        if (!item.states.isEmpty()) sb.append(" · ").append(join(item.states, " · "));
        if (detail) {
            PhoneContracts.Box bounds = boundsOf(item.node);
            sb.append(" @").append(bounds.centerX()).append(',').append(bounds.centerY());
        }
        return sb.toString();
    }

    private static String displayLabel(String label) {
        boolean quote = label.isEmpty() || "(无文字)".equals(label)
                || ROLE_PREFIX.matcher(label).find()
                || !label.equals(ScreenText.trimWs(label))
                || label.contains("  ")
                || label.contains(" · ") || label.endsWith(" ·")
                || label.contains(" = ") || label.endsWith(" =")
                || COORDINATE_SUFFIX.matcher(label).find()
                || hasAmbiguousChar(label);
        // 保留 idTail 回退里精确的空格，但不制造「已拼接控件」的分隔符。
        return quote ? ScreenText.jsonQuote(label).replace("  ", " \\u0020") : label;
    }

    private static boolean hasAmbiguousChar(String label) {
        for (int i = 0; i < label.length(); i++) {
            char c = label.charAt(i);
            if (c == '"' || c == '\\' || c < ' ') return true;
            if (c != ' ' && Character.isWhitespace(c)) return true;
        }
        return false;
    }

    // ------------------------------------------------------------------ 文本工具

    private static PhoneContracts.Box boundsOf(PhoneContracts.UiNode node) {
        return node.bounds == null ? new PhoneContracts.Box(0, 0, 0, 0) : node.bounds;
    }

    private static String join(List<String> values, String separator) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < values.size(); i++) {
            if (i > 0) sb.append(separator);
            sb.append(values.get(i));
        }
        return sb.toString();
    }

    private static String joinDistinct(List<String> values, String separator) {
        List<String> unique = new ArrayList<String>();
        Set<String> seen = new HashSet<String>();
        for (int i = 0; i < values.size(); i++) {
            if (seen.add(values.get(i))) unique.add(values.get(i));
        }
        return join(unique, separator);
    }

    private static boolean isImage(PhoneContracts.UiNode node) {
        String className = node.className == null ? "" : node.className;
        String hint = node.roleHint == null ? "" : node.roleHint;
        return className.endsWith("ImageView") || className.endsWith("Image")
                || "image".equals(hint) || "img".equals(hint);
    }

    private static String secretLabel(String word) {
        if ("支付密码".equals(word)) return "支付密码";
        if ("密码".equals(word) || "password".equals(word) || "passcode".equals(word)
                || "passwd".equals(word) || "pwd".equals(word)) return "密码";
        if ("安全码".equals(word) || "cvv".equals(word) || "cvc".equals(word)) return "安全码";
        return "验证码";
    }

    /** [windows] 里有文字或描述的节点数；低于 POOR_TREE 就算「文字很少」。 */
    public static int textCount(List<PhoneContracts.UiWindow> windows) {
        if (windows == null) return 0;
        int count = 0;
        for (int i = 0; i < windows.size(); i++) {
            PhoneContracts.UiWindow window = windows.get(i);
            if (window != null) count += countText(window.root);
        }
        return count;
    }

    private static int countText(PhoneContracts.UiNode node) {
        if (node == null) return 0;
        int count = (!ScreenText.isBlank(node.text) || !ScreenText.isBlank(node.desc)) ? 1 : 0;
        for (int i = 0; i < node.children.size(); i++) count += countText(node.children.get(i));
        return count;
    }
}
