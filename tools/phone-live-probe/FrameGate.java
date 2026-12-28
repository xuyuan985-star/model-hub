/*
 * Android adaptation of Freefall capture/gate.py (f5e19abac1d4).
 * Copyright (c) 2026 Freefall contributors. MIT, see LICENSE.freefall.
 * Only for comparing already-authorized image samples. A KEEP result is
 * neither permission to send an image nor proof a proposed touch is safe.
 */
package app.modelhub.probe;

import android.graphics.Bitmap;
import java.util.Arrays;

final class FrameGate {
    enum Decision { CHANGE, HEARTBEAT, SKIP }
    private static final int W = 96, H = 60, CELL = 4, LOCAL = 6;
    private static final long HEARTBEAT_MS = 2000;
    private int width, height;
    private int[] pixels;
    private byte[] last, gray;
    private final int[] previous = new int[W*H], thumb = new int[W*H];
    private long keptAt, lastTime = -1;

    // Use one instance per window and task. The caller owns and releases bitmaps.
    Decision check(Bitmap frame, long timeMs) {
        int w = frame.getWidth(), h = frame.getHeight();
        if (timeMs < 0 || timeMs < lastTime || w > 1300 || h > 1300 || w < W || h < H)
            throw new IllegalArgumentException("unexpected frame size or timestamp");
        lastTime = timeMs;
        boolean resized = width != w || height != h;
        if (resized) {
            width = w;
            height = h;
            pixels = new int[w*h];
            gray = new byte[w*h];
            last = new byte[w*h];
        }
        frame.getPixels(pixels, 0, w, 0, 0, w, h);
        for (int i = 0; i < pixels.length; ++i) {
            int c = pixels[i];
            gray[i] = (byte)((19595*((c >>> 16)&255) + 38470*((c >>> 8)&255) + 7471*(c&255) + 32768) >>> 16);
        }
        boolean heartbeat = timeMs - keptAt >= HEARTBEAT_MS;
        if (!resized && Arrays.equals(last, gray)) {
            if (!heartbeat) return Decision.SKIP;
            keptAt = timeMs;
            return Decision.HEARTBEAT;
        }
        // Area means approximate Pillow's bilinear thumbnail on downscaled images.
        int diff = 0;
        for (int row = 0; row < H; ++row) {
            int top = row*h/H, bottom = (row+1)*h/H;
            for (int col = 0; col < W; ++col) {
                int left = col*w/W, right = (col+1)*w/W;
                int sum = 0, count = (bottom-top)*(right-left);
                for (int y = top; y < bottom; ++y)
                    for (int p = y*w+left; p < y*w+right; ++p) sum += gray[p]&255;
                int i = row*W+col;
                thumb[i] = (sum+count/2)/count;
                diff += Math.abs(thumb[i]-previous[i]);
            }
        }
        if (resized || diff >= 1.5*W*H || localChange()) {
            remember(timeMs);
            return Decision.CHANGE;
        }
        if (!heartbeat) return Decision.SKIP;
        remember(timeMs);
        return Decision.HEARTBEAT;
    }

    private void remember(long timeMs) {
        byte[] scratch = last;
        last = gray;
        gray = scratch;
        System.arraycopy(thumb, 0, previous, 0, thumb.length);
        keptAt = timeMs;
    }

    private boolean localChange() {
        int left = width, top = height, right = -1, bottom = -1;
        boolean cellChanged = false;
        for (int y = 0; y < height; y += CELL) {
            int y2 = Math.min(y + CELL, height);
            for (int x = 0; x < width; x += CELL) {
                int x2 = Math.min(x + CELL, width), n = (x2-x)*(y2-y), a = 0, b = 0;
                for (int j = y; j < y2; ++j) {
                    for (int i = x; i < x2; ++i) {
                        int index = j*width + i;
                        int p = last[index]&255, q = gray[index]&255;
                        a += p;
                        b += q;
                        if (Math.abs(q-p) > LOCAL) {
                            left = Math.min(i,left);
                            right = Math.max(i,right);
                            top = Math.min(j,top);
                            bottom = Math.max(j,bottom);
                        }
                    }
                }
                if (Math.abs((a+n/2)/n - (b+n/2)/n) > LOCAL) cellChanged = true;
                // A narrow blinking text cursor should not wake the planner.
                if (cellChanged && (right-left >= 4 || bottom-top >= 48)) return true;
            }
        }
        return false;
    }
}
