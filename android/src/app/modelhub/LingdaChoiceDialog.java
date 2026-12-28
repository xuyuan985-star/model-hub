package app.modelhub;

import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.CheckBox;
import android.widget.CompoundButton;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.regex.Pattern;

/** Pure-Java rounded dialog (LinearLayout + GradientDrawable, no XML). Mode A: phone approval; Mode B: general prompt. */
public final class LingdaChoiceDialog {
    private static final Pattern HEX6 = Pattern.compile("^#[0-9A-Fa-f]{6}$");
    private static volatile JSONObject sPalette = new JSONObject();

    public interface ApprovalListener { void onApply(String mode, ApprovalChoiceModel model); }
    public interface OnSelectListener { void onSelect(int index); }

    private static final class Colors {
        final boolean dark;
        final int surface, surface2, ink, inkSecondary, brand, brandSolid, onBrand, brandSoftFill, stroke, warnBg;
        Colors(boolean darkHint) {
            dark = paletteDark(darkHint);
            surface = colorOf("surface", dark ? 0xFF1A1E25 : 0xFFFFFFFF);
            surface2 = colorOf("surface2", dark ? 0xFF232933 : 0xFFF6F7F9);
            ink = colorOf("ink", dark ? 0xFFECEEF2 : 0xFF1C2026);
            inkSecondary = colorOf("inkSecondary", dark ? 0xFFB3BAC5 : 0xFF535C68);
            brand = colorOf("brand", dark ? 0xFFE05259 : 0xFFC0282E);
            int solidFallback = paletteColor("brand") != null ? brand : (dark ? 0xFFC13038 : 0xFFC0282E);
            brandSolid = colorOf("brandSolid", solidFallback);
            onBrand = colorOf("onBrand", 0xFFFFFFFF);
            brandSoftFill = blendOver(colorOf("brandSoft", 0x22000000 | (brand & 0x00FFFFFF)), surface);
            stroke = blendOver(dark ? 0x2EFFFFFF : 0x1F000000, surface);
            warnBg = blendOver(colorOf("warnSoft", colorOf("brandSoft", 0x22000000 | (brand & 0x00FFFFFF))), surface);
        }
    }

    private static final class Row {
        final LinearLayout view;
        final TextView label;
        final View radio;
        Row(LinearLayout view, TextView label, View radio) { this.view = view; this.label = label; this.radio = radio; }
    }

    private final Activity activity;
    private final Dialog dialog;
    private final Colors colors;
    private final float density;
    private volatile long lastDialogTouchAt = 0L;
    private volatile boolean applying = false;
    private ApprovalChoiceModel model;
    private ApprovalListener approvalApplyListener;
    private String positiveText, negativeText;
    private Runnable positiveRunnable, negativeRunnable, dismissRunnable;
    private OnSelectListener onSelect;
    private List<String> items;
    private int selectedIndex = -1;
    private TextView warnText, positiveButton;
    private CheckBox ackBox;
    private final List<Row> rows = new ArrayList<Row>();

    private final View.OnTouchListener touchTracker = (v, e) -> {
        if (e != null && e.getActionMasked() == MotionEvent.ACTION_DOWN) lastDialogTouchAt = System.currentTimeMillis();
        return false;
    };

    public static void setPalette(JSONObject palette) {
        sPalette = copyJson(palette);
    }

    public static JSONObject getPalette() { return copyJson(sPalette); }

    private static JSONObject copyJson(JSONObject src) {
        JSONObject out = new JSONObject();
        if (src == null) return out;
        try {
            Iterator<String> it = src.keys();
            while (it != null && it.hasNext()) {
                String k = it.next();
                Object v = k == null ? null : src.opt(k);
                if (k != null && v != null && v != JSONObject.NULL) {
                    try { out.put(k, v); } catch (Exception ignored) { }
                }
            }
        } catch (Exception ignored) { }
        return out;
    }

    public static int colorOf(String key, int fallback) {
        if (key == null) return fallback;
        Integer c = paletteColor(key);
        if (c != null) return c.intValue();
        String alias = null;
        if ("surface".equals(key)) alias = "elevated"; else if ("elevated".equals(key)) alias = "surface";
        else if ("ink".equals(key)) alias = "text"; else if ("text".equals(key)) alias = "ink";
        else if ("inkSecondary".equals(key)) alias = "textSecondary"; else if ("textSecondary".equals(key)) alias = "inkSecondary";
        else if ("bg".equals(key)) alias = "background"; else if ("background".equals(key)) alias = "bg";
        if (alias != null) { c = paletteColor(alias); if (c != null) return c.intValue(); }
        if ("brandSoft".equals(key)) {
            Integer b = paletteColor("brand");
            int br = b != null ? b.intValue() : (paletteDark(false) ? 0xFFE05259 : 0xFFC0282E);
            return 0x22000000 | (br & 0x00FFFFFF);
        }
        return fallback;
    }

    public static boolean paletteDark(boolean fallbackDark) {
        Object d = sPalette.opt("dark");
        if (d instanceof Boolean) return ((Boolean) d).booleanValue();
        if (d instanceof String) {
            String s = ((String) d).trim();
            if ("true".equalsIgnoreCase(s)) return true;
            if ("false".equalsIgnoreCase(s)) return false;
        }
        return fallbackDark;
    }

    private static Integer paletteColor(String key) {
        Object v = key == null ? null : sPalette.opt(key);
        if (!(v instanceof String)) return null;
        String s = ((String) v).trim();
        if (!HEX6.matcher(s).matches()) return null;
        try { return 0xFF000000 | Integer.parseInt(s.substring(1), 16); } catch (NumberFormatException e) { return null; }
    }

    private static int blendOver(int fg, int bg) {
        int a = Color.alpha(fg);
        if (a >= 255) return 0xFF000000 | (fg & 0x00FFFFFF);
        if (a <= 0) return 0xFF000000 | (bg & 0x00FFFFFF);
        int ia = 255 - a;
        int r = (Color.red(fg) * a + Color.red(bg) * ia) / 255;
        int g = (Color.green(fg) * a + Color.green(bg) * ia) / 255;
        int b = (Color.blue(fg) * a + Color.blue(bg) * ia) / 255;
        return 0xFF000000 | (r << 16) | (g << 8) | b;
    }

    private LingdaChoiceDialog(Activity activity, boolean darkHint, boolean cancelable) {
        this.activity = activity;
        this.density = activity.getResources().getDisplayMetrics().density;
        this.colors = new Colors(darkHint);
        this.dialog = new Dialog(activity, colors.dark ? android.R.style.Theme_Material_Dialog : android.R.style.Theme_Material_Light_Dialog);
        this.dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        this.dialog.setCancelable(cancelable);
        this.dialog.setCanceledOnTouchOutside(cancelable);
        Window w = this.dialog.getWindow();
        if (w != null) {
            w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            w.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            w.setDimAmount(0.48f);
        }
        this.dialog.setOnDismissListener(d -> handleDismissed());
    }

    public static LingdaChoiceDialog createApproval(Activity activity, ApprovalChoiceModel model, boolean dark,
                                                     ApprovalListener onApply, Runnable onDismiss) {
        return createApproval(activity, model, dark, "应用", "取消", onApply, onDismiss);
    }

    public static LingdaChoiceDialog createApproval(Activity activity, ApprovalChoiceModel model, boolean dark,
                                                     String positiveLabel, String negativeLabel,
                                                     ApprovalListener onApply, Runnable onDismiss) {
        LingdaChoiceDialog d = new LingdaChoiceDialog(activity, dark, true);
        d.model = model;
        d.approvalApplyListener = onApply;
        d.positiveText = positiveLabel == null ? "应用" : positiveLabel;
        d.negativeText = negativeLabel == null ? "取消" : negativeLabel;
        d.dismissRunnable = onDismiss;
        d.buildApproval();
        d.refreshApprovalUi();
        return d;
    }

    public static final class Builder {
        final Activity activity;
        String title, subtitle, message, positiveText, negativeText = "取消";
        List<String> items;
        int selectedIndex = -1;
        OnSelectListener onSelect;
        Runnable positiveRunnable, negativeRunnable, onDismiss;
        boolean dark, cancelable = true;
        public Builder(Activity activity) { this.activity = activity; }
        public Builder setTitle(String title) { this.title = title; return this; }
        public Builder setSubtitle(String subtitle) { this.subtitle = subtitle; return this; }
        public Builder setMessage(String message) { this.message = message; return this; }
        public Builder setItems(List<String> items) { this.items = items == null ? null : new ArrayList<String>(items); return this; }
        public Builder setOnSelect(OnSelectListener onSelect) { this.onSelect = onSelect; return this; }
        public Builder setSelectedIndex(int index) { this.selectedIndex = index; return this; }
        public Builder setPositiveButton(String text, Runnable onClick) { this.positiveText = text; this.positiveRunnable = onClick; return this; }
        public Builder setNegativeButton(String text, Runnable onClick) { this.negativeText = text; this.negativeRunnable = onClick; return this; }
        public Builder setDark(boolean dark) { this.dark = dark; return this; }
        public Builder setCancelable(boolean cancelable) { this.cancelable = cancelable; return this; }
        public Builder setOnDismiss(Runnable onDismiss) { this.onDismiss = onDismiss; return this; }
        public LingdaChoiceDialog build() {
            LingdaChoiceDialog d = new LingdaChoiceDialog(activity, dark, cancelable);
            d.positiveText = positiveText; d.negativeText = negativeText;
            d.positiveRunnable = positiveRunnable; d.negativeRunnable = negativeRunnable;
            d.dismissRunnable = onDismiss; d.onSelect = onSelect;
            d.items = items == null ? null : new ArrayList<String>(items);
            d.selectedIndex = selectedIndex;
            d.buildGeneral(title, subtitle, message);
            d.refreshGeneralUi();
            return d;
        }
        public LingdaChoiceDialog show() { LingdaChoiceDialog d = build(); d.show(); return d; }
    }

    public boolean show() {
        try {
            if (activity == null || activity.isFinishing() || activity.isDestroyed()) return false;
            if (!dialog.isShowing()) dialog.show();
            Window w = dialog.getWindow();
            if (w != null) {
                int sw = activity.getResources().getDisplayMetrics().widthPixels;
                int width = Math.min(sw - dp(32), dp(420));
                if (width < dp(240)) width = Math.max(sw - dp(16), dp(200));
                w.setLayout(width, WindowManager.LayoutParams.WRAP_CONTENT);
                w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            }
            return dialog.isShowing();
        } catch (Throwable t) {
            try { dialog.dismiss(); } catch (Throwable ignored) { }
            return false;
        }
    }

    public void dismiss() { try { dialog.dismiss(); } catch (Throwable ignored) { } }
    public boolean isShowing() { return dialog.isShowing(); }
    public Dialog getDialog() { return dialog; }
    public ApprovalChoiceModel getModel() { return model; }

    /** True when a real ACTION_DOWN happened inside this dialog window within ms. */
    public boolean dialogTouchWithin(long ms) {
        return ApprovalChoiceModel.isRecentTouch(System.currentTimeMillis(), lastDialogTouchAt, ms);
    }

    private void handleDismissed() {
        Runnable cb = dismissRunnable;
        dismissRunnable = null;
        approvalApplyListener = null;
        positiveRunnable = null;
        negativeRunnable = null;
        onSelect = null;
        if (cb != null) { try { cb.run(); } catch (Throwable ignored) { } }
    }

    private int dp(float v) { return Math.round(v * density); }
    private LinearLayout.LayoutParams lp() { return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT); }
    private LinearLayout.LayoutParams lpWeight() { return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f); }
    private LinearLayout.LayoutParams lpMargin(float top, float bottom) {
        LinearLayout.LayoutParams p = lp(); p.topMargin = dp(top); p.bottomMargin = dp(bottom); return p;
    }

    private GradientDrawable roundRect(int fill, int strokeColor, float strokeDp, float radiusDp) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.RECTANGLE);
        g.setColor(fill);
        if (strokeDp > 0f) g.setStroke(Math.max(1, dp(strokeDp)), strokeColor);
        g.setCornerRadius(dp(radiusDp));
        return g;
    }

    private GradientDrawable oval(int fill, int strokeColor, float strokeDp) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        g.setColor(fill);
        if (strokeDp > 0f) g.setStroke(Math.max(1, dp(strokeDp)), strokeColor);
        return g;
    }

    private TextView text(CharSequence s, float sp, int color, boolean bold) {
        TextView tv = new TextView(activity);
        tv.setText(s == null ? "" : s);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        tv.setTextColor(color);
        if (bold) tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setLineSpacing(dp(2), 1.0f);
        return tv;
    }

    private LinearLayout vertical() {
        LinearLayout l = new LinearLayout(activity);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    private LinearLayout newRoot() {
        LinearLayout root = vertical();
        root.setBackground(roundRect(colors.surface, 0, 0, 22));
        root.setPadding(dp(20), dp(20), dp(20), dp(12));
        root.setOnTouchListener(touchTracker);
        return root;
    }

    private MaxHeightScrollView newScroll(LinearLayout body, float topPad) {
        body.setPadding(0, dp(topPad), 0, 0);
        MaxHeightScrollView sv = new MaxHeightScrollView(activity, Math.round(activity.getResources().getDisplayMetrics().heightPixels * 0.52f));
        sv.setOnTouchListener(touchTracker);
        sv.addView(body, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return sv;
    }

    private Row newRow(String title, String desc, boolean boldTitle) {
        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setMinimumHeight(dp(56));
        card.setPadding(dp(14), dp(10), dp(14), dp(10));
        card.setClickable(true); card.setFocusable(true); card.setOnTouchListener(touchTracker);
        LinearLayout col = vertical();
        TextView label = text(title, 15, colors.ink, boldTitle);
        col.addView(label, lp());
        if (desc != null && desc.length() > 0) col.addView(text(desc, 12, colors.inkSecondary, false), lpMargin(3, 0));
        card.addView(col, lpWeight());
        FrameLayout radio = new FrameLayout(activity);
        View ring = new View(activity);
        ring.setLayoutParams(new FrameLayout.LayoutParams(dp(20), dp(20)));
        radio.addView(ring);
        View dot = new View(activity);
        dot.setBackground(oval(colors.brand, 0, 0));
        FrameLayout.LayoutParams dlp = new FrameLayout.LayoutParams(dp(10), dp(10), Gravity.CENTER);
        radio.addView(dot, dlp);
        radio.setTag(new View[]{ring, dot});
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(dp(20), dp(20));
        rlp.leftMargin = dp(10);
        card.addView(radio, rlp);
        return new Row(card, label, radio);
    }

    private void styleRow(Row r, boolean sel) {
        r.view.setBackground(roundRect(sel ? colors.brandSoftFill : colors.surface, sel ? colors.brand : colors.stroke, sel ? 1.5f : 1f, 14));
        r.view.setSelected(sel);
        r.label.setTextColor(sel ? colors.brand : colors.ink);
        r.label.setTypeface(sel ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        View[] parts = (View[]) r.radio.getTag();
        parts[0].setBackground(oval(Color.TRANSPARENT, sel ? colors.brand : colors.inkSecondary, sel ? 2f : 1.5f));
        parts[1].setVisibility(sel ? View.VISIBLE : View.GONE);
    }

    private void buildBottom(LinearLayout root, View.OnClickListener negClick, View.OnClickListener posClick) {
        LinearLayout bar = new LinearLayout(activity);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        if (negativeText != null && negativeText.length() > 0) {
            TextView neg = button(AppLanguage.approval(negativeText), colors.surface2, colors.ink, false, negClick);
            bar.addView(neg);
        }
        if (positiveText != null && positiveText.length() > 0) {
            positiveButton = button(AppLanguage.approval(positiveText), colors.brandSolid, colors.onBrand, true, posClick);
            LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            if (negativeText != null && negativeText.length() > 0) plp.leftMargin = dp(10);
            bar.addView(positiveButton, plp);
        }
        root.addView(bar, lpMargin(12, 0));
    }

    private TextView button(String label, int bg, int fg, boolean bold, View.OnClickListener click) {
        TextView b = text(label, 15, fg, bold);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(dp(48)); b.setMinWidth(dp(80));
        b.setPadding(dp(18), dp(10), dp(18), dp(10));
        b.setBackground(roundRect(bg, 0, 0, 14));
        b.setOnTouchListener(touchTracker);
        b.setOnClickListener(click);
        return b;
    }

    private void buildApproval() {
        LinearLayout root = newRoot();
        LinearLayout header = new LinearLayout(activity);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.addView(text(AppLanguage.text("手机审批 · 当前会话", "Phone approvals"), 17, colors.ink, true), lpWeight());
        TextView capsule = text(AppLanguage.text("当前 · ", "Now · ") + AppLanguage.approval(labelForMode(model.getCurrentMode(), model)), 12, colors.brand, true);
        capsule.setGravity(Gravity.CENTER);
        capsule.setBackground(roundRect(colors.brandSoftFill, 0, 0, 12));
        capsule.setPadding(dp(9), dp(4), dp(9), dp(4));
        capsule.setContentDescription(AppLanguage.text("当前模式：", "Current mode: ") + AppLanguage.approval(labelForMode(model.getCurrentMode(), model)));
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.leftMargin = dp(8);
        header.addView(capsule, clp);
        root.addView(header, lp());
        root.addView(text(model.isActive() ? AppLanguage.text("选择 Full 或只允许本轮并应用，将继续当前等待的普通步骤。", "Apply Full or This task only to resume the pending routine step.") : AppLanguage.text("选择本机手机操作的审批方式，仅对当前会话生效。", "Choose how to approve phone actions in this chat."), 13, colors.inkSecondary, false), lpMargin(6, 0));

        LinearLayout body = vertical();
        List<ApprovalChoiceModel.Option> opts = model.getOptions();
        for (int i = 0; i < opts.size(); i++) {
            final ApprovalChoiceModel.Option opt = opts.get(i);
            Row r = newRow(AppLanguage.approval(opt.label), AppLanguage.approval(opt.desc), true);
            r.view.setOnClickListener(v -> { model.setSelectedMode(opt.mode); refreshApprovalUi(); });
            body.addView(r.view, lpMargin(0, 8));
            rows.add(r);
        }
        warnText = text("", 13, colors.ink, false);
        warnText.setBackground(roundRect(colors.warnBg, 0, 0, 14));
        warnText.setPadding(dp(12), dp(10), dp(12), dp(10));
        warnText.setOnTouchListener(touchTracker);
        body.addView(warnText, lpMargin(2, 0));
        ackBox = new CheckBox(activity);
        ackBox.setText(AppLanguage.text("我已了解风险", "I understand the risks"));
        ackBox.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        ackBox.setTextColor(colors.ink);
        ackBox.setMinHeight(dp(48));
        ackBox.setGravity(Gravity.CENTER_VERTICAL);
        ackBox.setButtonTintList(new ColorStateList(new int[][]{new int[]{android.R.attr.state_checked}, new int[]{}},
                new int[]{colors.brandSolid, colors.inkSecondary}));
        ackBox.setOnTouchListener(touchTracker);
        ackBox.setOnCheckedChangeListener((CompoundButton b, boolean checked) -> { model.setFullAcknowledged(checked); refreshApprovalUi(); });
        body.addView(ackBox, lpMargin(2, 0));
        root.addView(newScroll(body, 12), lpMargin(0, 2));

        buildBottom(root, v -> dismiss(), v -> {
            ApprovalChoiceModel m = model;
            if (m == null || !m.isConfirmEnabled() || applying) return;
            applying = true;
            ApprovalListener cb = approvalApplyListener;
            try { if (cb != null) cb.onApply(m.getSelectedMode(), m); } catch (Throwable ignored) { } finally { dismiss(); }
        });
        dialog.setContentView(root);
    }

    private void refreshApprovalUi() {
        ApprovalChoiceModel m = model;
        if (m == null || warnText == null) return;
        List<ApprovalChoiceModel.Option> opts = m.getOptions();
        for (int i = 0; i < rows.size() && i < opts.size(); i++) {
            boolean sel = opts.get(i).mode.equals(m.getSelectedMode());
            styleRow(rows.get(i), sel);
            rows.get(i).view.setContentDescription(AppLanguage.approval(opts.get(i).label) + AppLanguage.text("，", ", ") + AppLanguage.approval(opts.get(i).desc) + (sel ? AppLanguage.text("，已选中", ", selected") : AppLanguage.text("，未选中", ", not selected")));
        }
        String warning = ApprovalChoiceModel.MODE_FULL.equals(m.getSelectedMode())
                ? "Routine steps in this chat won’t prompt. Sensitive actions, coordinate taps and system keys still require approval. Switching back clears remembered approvals."
                : ApprovalChoiceModel.MODE_TASK.equals(m.getSelectedMode())
                    ? "Allow routine actions until this task ends. Sensitive actions still require approval."
                    : "You will be asked before each sensitive action.";
        warnText.setText(AppLanguage.text(m.warningText(), warning + "\nFull applies to this chat only. Previously approved queries, app launches, local searches and number taps can be reused."));
        boolean needAck = m.requiresFullAck();
        ackBox.setVisibility(needAck ? View.VISIBLE : View.GONE);
        if (ackBox.isChecked() != m.isFullAcknowledged()) ackBox.setChecked(m.isFullAcknowledged());
        if (positiveButton != null) {
            boolean en = m.isConfirmEnabled();
            positiveButton.setEnabled(en);
            positiveButton.setAlpha(en ? 1.0f : 0.45f);
            positiveButton.setContentDescription(AppLanguage.approval(positiveText) + (en ? "" : AppLanguage.text("，请先勾选我已了解风险", ", acknowledge the risks first")));
        }
    }

    private static String labelForMode(String mode, ApprovalChoiceModel model) {
        if (mode != null) {
            List<ApprovalChoiceModel.Option> opts = model.getOptions();
            for (int i = 0; i < opts.size(); i++) if (mode.equals(opts.get(i).mode)) return opts.get(i).label;
            if (ApprovalChoiceModel.MODE_TASK.equals(mode)) return "只允许本轮";
            if (ApprovalChoiceModel.MODE_FULL.equals(mode)) return "Full · 本会话";
        }
        return "每步询问";
    }

    private void buildGeneral(String titleStr, String subtitleStr, String messageStr) {
        LinearLayout root = newRoot();
        boolean header = false;
        if (titleStr != null && titleStr.length() > 0) { root.addView(text(titleStr, 17, colors.ink, true), lp()); header = true; }
        if (subtitleStr != null && subtitleStr.length() > 0) { root.addView(text(subtitleStr, 13, colors.inkSecondary, false), lpMargin(4, 0)); header = true; }
        boolean hasItems = items != null && !items.isEmpty();
        boolean hasMsg = messageStr != null && messageStr.length() > 0;
        if (hasItems || hasMsg) {
            LinearLayout body = vertical();
            if (hasMsg) body.addView(text(messageStr, 14, colors.ink, false), lp());
            for (int i = 0; hasItems && i < items.size(); i++) {
                final int idx = i;
                Row r = newRow(items.get(i), null, false);
                r.view.setOnClickListener(v -> {
                    selectedIndex = idx;
                    refreshGeneralUi();
                    OnSelectListener cb = onSelect;
                    if (cb != null) { try { cb.onSelect(idx); } catch (Throwable ignored) { } }
                });
                body.addView(r.view, lpMargin(hasMsg || i > 0 ? 8 : 0, 0));
                rows.add(r);
            }
            root.addView(newScroll(body, header ? 10 : 0), lpMargin(0, 4));
        }
        buildBottom(root, v -> {
            Runnable cb = negativeRunnable;
            try { if (cb != null) cb.run(); } catch (Throwable ignored) { } finally { dismiss(); }
        }, v -> {
            Runnable cb = positiveRunnable;
            try { if (cb != null) cb.run(); } catch (Throwable ignored) { } finally { dismiss(); }
        });
        dialog.setContentView(root);
    }

    private void refreshGeneralUi() {
        for (int i = 0; i < rows.size() && (items == null || i < items.size()); i++) {
            styleRow(rows.get(i), i == selectedIndex);
        }
    }

    private static final class MaxHeightScrollView extends ScrollView {
        private final int maxHeightPx;
        MaxHeightScrollView(Context context, int maxHeightPx) {
            super(context); this.maxHeightPx = maxHeightPx; setVerticalScrollBarEnabled(false);
        }
        @Override protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(maxHeightPx, MeasureSpec.AT_MOST));
        }
    }
}