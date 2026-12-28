package app.modelhub.phone.a11y;

import app.modelhub.phone.a11y.LocalePreference.Row;

/** Pure JVM fixtures for the selector. No accessibility service or gesture dispatch. */
public final class LocalePreferenceTest {
    private static final int TOP = 0x7f0a0031, UP = TOP+1, OTHER = TOP+2;
    private static Row row(String number) {
        Row r = new Row();
        r.label("English (United States)");
        r.handle();
        r.position(number);
        return r;
    }
    private static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    public static void main(String[] args) {
        check(LocalePreference.moveToTop(null) == 0 && LocalePreference.rowTitle(null) == null);
        for (String word : new String[]{"移至顶部", "移到顶部", "置顶", "Move to top", "MOVE TO THE TOP"}) {
            Row r = row("3");
            r.action(OTHER, "删除");
            r.action(TOP, word);
            check(r.choice() == TOP);
        }
        for (String word : new String[]{"上移", "向上移动", "Move up"}) {
            Row r = row("2");
            r.action(UP, word);
            check(r.choice() == UP);
            r.action(TOP, "移至顶部");
            check(r.choice() == TOP);
            Row third = row("3");
            third.action(UP, word);
            check(third.choice() == 0);
        }
        Row second = row("2");
        check("English (United States)".equals(second.title()));
        second.action(TOP, "Move to top");
        second.action(UP, "上移");
        check(second.choice() == TOP);
        second.action(OTHER, "置顶");
        check(second.choice() == 0);
        for (String n : new String[]{"1", "", null, "-2", "02", "2.0", "2 or 3"}) {
            Row r = row(n);
            r.action(TOP, "置顶");
            check(r.choice() == 0);
        }
        for (String word : new String[]{null, "点击", "取消置顶", "移至底部", "Move to top and remove", "Delete"}) {
            Row r = row("2");
            r.action(16, "Move to top"); // ACTION_CLICK with misleading text
            r.action(TOP, word);
            check(r.choice() == 0);
        }
        Row missing = new Row();
        missing.label("English"); missing.position("2"); missing.action(TOP, "置顶");
        check(missing.choice() == 0 && missing.title() == null);
        Row duplicate = row("2");
        duplicate.action(TOP, "置顶"); duplicate.action(TOP, "删除");
        check(duplicate.choice() == 0);
        Row labels = row("2");
        labels.label("中文（中国）"); labels.action(TOP, "置顶");
        check(labels.choice() == 0 && labels.title() == null);
        System.out.println("PASS locale row, exact action labels, priority, first row, malformed and duplicate actions");
    }
}
