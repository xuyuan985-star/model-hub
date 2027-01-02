package app.modelhub.phone.a11y;

import android.graphics.Bitmap;
import app.modelhub.PhoneContracts.Box;
import app.modelhub.PhoneContracts.Action;
import app.modelhub.PhoneContracts.ScreenSnapshot;

/** Local, single-line vivo calculator readout. Only pass an authorized formula or result box. */
final class NumberReadout {
    private NumberReadout() {}

    // Store only the identity of the authorized foreground, never a screen.
    // A single mismatch is terminal, including a switch away and back.
    static final class Grant {
        private final String pkg;
        private final int window,width,height;
        private final long epoch;
        private final Action.Live owner;
        private volatile boolean revoked;
        Grant(ScreenSnapshot approved,Action.Live owner) {
            pkg=approved.packageName;window=approved.visionWindowId;
            width=approved.screenWidth;height=approved.screenHeight;
            epoch=approved.visionWindowEpoch;this.owner=owner;
        }
        boolean permits(ScreenSnapshot s,long foreground) {
            if (!revoked && s!=null && window>=0 && width>0 && height>0 && pkg!=null &&
                    s.visionWindowId==window && s.visionWindowEpoch==epoch && epoch==foreground &&
                    width==s.screenWidth && height==s.screenHeight && pkg.equals(s.packageName) &&
                    !s.secure && !s.keyboardShown && !s.unreadable && !s.hidden &&
                    s.captureComplete && s.contentToken==0 && owner.allowed()) return !revoked;
            revoked=true;
            return false;
        }
    }

    // Coarse binary occupancy of 12 x 16 cells, in the calculator's own numeric typeface.
    // No character model, external font, network, cache or screen image is needed.
    private static final String ALPHABET = "0123456789+*";
    private static final String[] SHAPES = {
        "1f83fc78ee07e07e03e03e03e03e03e03e07e0770e3fe1f8",
        "01f0ff7fff8fc0f00f00f00f00f00f00f00f00f00f00f00f",
        "1f83fc70ee07e0700700600e01c0380700e01c0780ffffff",
        "1f83fe70ee07e0700600e0fc0fe007007c03e0770f7fe1f8",
        "0180380380780f80d8198398318618e18ffffff018018018",
        "7fe7fe7006006006007fcffe60f007007007e0770e3fc1f8",
        "0380780700e01c03803f87fef0fe07e03e03e0770e3fc1f8",
        "ffffff00700e00e01c01c0380380700700e00e01c01c0380",
        "1f83fc78e70660670e3fc1fc78ee07e03e03e0770e3fe1f8",
        "1f83fe70ee07e03e03e07f077fe3fe01c0380700700e01c0",
        "060060060060060060060ffffff070060060060060060060",
        "402607f0770e39e3fc1f80f00f01f81fc39c78ef07e07402"
    };

    static String read(Bitmap bitmap, Box bounds) {
        if (bitmap == null || bitmap.isRecycled() || bounds == null || bounds.isEmpty() ||
                bounds.left < 0 || bounds.top < 0 || bounds.right > bitmap.getWidth() ||
                bounds.bottom > bitmap.getHeight() || bounds.area() > 2000000L) return null;
        int w = bounds.width(), h = bounds.height();
        int[] pixels = new int[w * h];
        try {
            bitmap.getPixels(pixels, 0, w, bounds.left, bounds.top, w, h);
            return recognize(pixels, w, h);
        } catch (IllegalArgumentException | IllegalStateException e) {
            return null;
        } finally {
            java.util.Arrays.fill(pixels, 0);
        }
    }

    // Consumes a caller-owned scratch buffer. Channel distance works for both themes and colored operators.
    static String recognize(int[] pixels, int w, int h) {
        if (pixels == null || w < 16 || h < 16 || (long) w * h != pixels.length) return null;
        int bg = pixels[0], peak = 0;
        for (int i = 0; i < pixels.length; i++) {
            int p = pixels[i];
            int r = Math.abs((p >> 16 & 255) - (bg >> 16 & 255));
            int g = Math.abs((p >> 8 & 255) - (bg >> 8 & 255));
            int b = Math.abs((p & 255) - (bg & 255));
            pixels[i] = Math.max(r, Math.max(g, b));
            peak = Math.max(peak, pixels[i]);
        }
        if (peak < 6) return "";
        if (peak < 32) return null;
        int threshold = Math.max(20, peak / 5);
        int[] tops = new int[w], bottoms = new int[w];
        java.util.Arrays.fill(tops, h);
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
            if (pixels[y * w + x] < threshold) continue;
            if (x == 0 || y == 0 || x == w-1 || y == h-1) return null; // clipped
            tops[x] = Math.min(tops[x], y);
            bottoms[x] = y + 1;
        }
        StringBuilder value = new StringBuilder();
        int digitHeight = 0, baseline = 0;
        for (int x = 0; x < w;) {
            if (tops[x] == h) { x++; continue; }
            int left = x, top = h, bottom = 0;
            while (x < w && tops[x] < h) {
                top = Math.min(top, tops[x]);
                bottom = Math.max(bottom, bottoms[x++]);
            }
            int width = x - left, height = bottom - top;
            char c = glyph(pixels, w, threshold, left, top, width, height);
            if (c == 0 || value.length() >= 64) return null;
            if (c >= '0' && c <= '9') {
                if (digitHeight == 0) { digitHeight = height; baseline = bottom; }
                if (Math.abs(height - digitHeight) > digitHeight / 8 ||
                        Math.abs(bottom - baseline) > digitHeight / 10) return null;
            }
            if (c == '.' || c == ',') {
                if (digitHeight == 0 || width * 3 > digitHeight || Math.abs(top - baseline + digitHeight / 6) > digitHeight / 8)
                    return null;
                if (c == ',' && bottom <= baseline + digitHeight / 12) return null;
                if (c == '.' && Math.abs(bottom - baseline) > digitHeight / 10) return null;
            }
            value.append(c);
        }
        String s = value.toString();
        // Intermediate observations can end just after pressing an operator or decimal point.
        return s.matches("=?[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\\.[0-9]*)?(?:[+*=-](?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\\.[0-9]*)?)*[+*=-]?") ? s : null;
    }

    private static char glyph(int[] px, int step, int threshold, int x, int y, int w, int h) {
        if (w < 3 || h < 3) return 0;
        if (w * 4 >= 5 * h) {
            int stripes = 0, inkRows = 0;
            boolean last = false;
            for (int row = 0; row < h; row++) {
                int ink = 0;
                for (int i = 0; i < w; i++) if (px[(y+row)*step+x+i] >= threshold) ink++;
                if (ink != 0 && ink < w * 0.8) return 0;
                if (ink != 0) { if (!last) stripes++; inkRows++; }
                last = ink != 0;
            }
            if (stripes == 1 && w >= h * 3 && w <= h * 10) return '-';
            return stripes == 2 && inkRows < h * 0.85 ? '=' : 0;
        }
        double aspect = (double) w / h;
        if (h < 16 || w < 12 || (aspect > 0.45 && aspect < 0.64 && h < 48)) {
            if (aspect > 0.7 && aspect < 1.3) return '.';
            if (aspect >= 0.35 && aspect <= 0.7) return ',';
            return 0;
        }
        int[] errors = new int[SHAPES.length];
        for (int row = 0; row < 16; row++) {
            int bits = 0;
            for (int col = 0; col < 12; col++) {
                int count = 0, total = 0;
                for (int j = row*h/16; j < (row+1)*h/16; j++)
                    for (int i = col*w/12; i < (col+1)*w/12; i++) {
                        total++;
                        if (px[(y+j)*step+x+i] >= threshold) count++;
                    }
                bits = (bits << 1) | (count * 20 > total * 9 ? 1 : 0);
            }
            for (int n = 0; n < errors.length; n++) {
                int template = Integer.parseInt(SHAPES[n].substring(3*row, 3*row+3), 16);
                errors[n] += Integer.bitCount(bits ^ template);
            }
        }
        int best = 193, second = 193;
        char candidate = 0;
        for (int n = 0; n < errors.length; n++) {
            double expected = n == 1 ? 0.39 : n == 4 ? 0.78 : n >= 10 ? 1.0 : 0.68;
            if (Math.abs(aspect - expected) > 0.10) continue;
            if (errors[n] < best) { second = best; best = errors[n]; candidate = ALPHABET.charAt(n); }
            else second = Math.min(second, errors[n]);
        }
        if (best <= 30 && second - best >= 7) return candidate;
        return h < 32 && aspect >= 0.8 && aspect <= 1.2 ? '.' : 0;
    }
}
