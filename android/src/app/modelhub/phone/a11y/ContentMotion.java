package app.modelhub.phone.a11y;

/** Low resolution motion hint only. Never a positive authorization for touch. */
final class ContentMotion {
    static final int EDGE = 96;
    private final int[] reference = new int[EDGE*EDGE];
    private final int[] previous = new int[EDGE*EDGE];
    private int samples, changes, quiet;
    private boolean cut;

    // 96x96 pixels cover the registered view, independently of display rotation.
    // Compare channel differences as well as luminance so equal-luma changes count.
    void accept(int[] pixels) {
        if (pixels.length != previous.length) throw new IllegalArgumentException();
        if (samples++ == 0) {
            System.arraycopy(pixels,0,reference,0,pixels.length);
        } else {
            int changed = 0, broad = 0;
            for (int i=0; i<pixels.length; ++i) {
                int a = pixels[i], b = previous[i];
                if (a == b) continue;
                int difference = Math.abs((a & 255) - (b & 255))
                        + Math.abs(((a >> 8) & 255) - ((b >> 8) & 255))
                        + Math.abs(((a >> 16) & 255) - ((b >> 16) & 255));
                if (difference >= 48) changed++;
                if (difference >= 150) broad++;
            }
            if (changed >= 9) { changes++; quiet = 0; }
            else quiet++;
            if (broad > pixels.length/3) cut = true;
        }
        System.arraycopy(pixels,0,previous,0,pixels.length);
    }

    // Ignore a moving background. After a big transition that has settled,
    // discard a pending command if the start area no longer matches.
    boolean moved(int x, int y) {
        if (!cut || quiet < 2 || x < 0 || x >= EDGE || y < 0 || y >= EDGE) return false;
        return contactChanged(x,y);
    }

    boolean contactChanged(int x,int y) {
        if (samples<2 || x<0 || y<0 || x>=EDGE || y>=EDGE) return false;
        int different = 0;
        for (int j=Math.max(0,y-2); j<=Math.min(EDGE-1,y+2); ++j) {
            for (int i=Math.max(0,x-2); i<=Math.min(EDGE-1,x+2); ++i) {
                int p=j*EDGE+i;
                if (Math.abs((previous[p]&255)-(reference[p]&255))>36 ||
                    Math.abs((previous[p]>>8&255)-(reference[p]>>8&255))>36 ||
                    Math.abs((previous[p]>>16&255)-(reference[p]>>16&255))>36) different++;
            }
        }
        return different >= 12;
    }

    int samples() { return samples; }
    int changes() { return changes; }
    boolean quietFor(int frames) { return quiet >= frames; }
    void erase() {
        java.util.Arrays.fill(reference,0);
        java.util.Arrays.fill(previous,0);
        cut=false;
        quiet=samples=changes=0;
    }
}
