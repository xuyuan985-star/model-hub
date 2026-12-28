package app.modelhub.phone.a11y;

/** Pure placement rules, with synthetic dimensions. No window, device or task needed. */
public final class PhoneOverlayTest {
    private static void check(boolean ok, String why) {
        if (!ok) throw new AssertionError(why);
    }

    public static void main(String[] args) {
        ControlOverlay.BallDock dock = new ControlOverlay.BallDock();
        check(dock.side(1) == 1 && dock.centerY(90, 2340, 2400, .3f) == 720, "normal default");
        check(dock.side(-1) == -1 && dock.centerY(90, 2340, 2400, .8f) == 1920, "normal custom");
        dock.setCalculator(true);
        // 432 x 921 visible calculator, 56 px ball. The last result digit is on
        // the right at y=220–248. History starts on the left around y=350.
        int center = dock.centerY(0, 921, 921, .3f);
        check(dock.side(1) == -1 && center - 28 > 248 && center + 28 < 350, "clear readout and history");
        int inset = dock.centerY(90, 2340, 2400, .8f);
        check(inset == 90 + 720 && dock.side(-1) == -1, "use safe height");
        dock.manual = true;
        dock.setCalculator(true);
        check(dock.side(1) == 1 && dock.centerY(90, 2340, 2400, .6f) == 1440, "drag wins over progress");
        dock.setCalculator(false);
        check(dock.side(1) == 1 && dock.centerY(90, 2340, 2400, .6f) == 1440, "restore preferences on exit");
        dock.setCalculator(true);
        check(dock.side(1) == -1, "re-enter calculator");
        dock.setCalculator(false);
        check(dock.side(1) == 1 && dock.centerY(90, 2340, 2400, .3f) == 720, "no persistent override");
        System.out.println("PASS phone overlay: regular and custom dock, calculator gap, drag priority, restore on exit");
    }
}
