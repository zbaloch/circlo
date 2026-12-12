package com.circlo.server.billing;

import java.util.ArrayList;
import java.util.List;

/**
 * Circlo's paid plans (owner 2026-12-12, docs/PLAN.md "Version 1.5.0"): Free is 500 MB, photos up to 2048 px and videos
 * up to 3 minutes; Plus (100 GB) and Family (250 GB shared by up to 6 people) add original-quality photos and videos up
 * to 10 minutes, monthly or yearly, with the first month free for first-time subscribers. This is the list
 * {@link PaddleCatalog} makes in Paddle; the App Store and Google Play products must match it.
 */
public final class Plans {

    private Plans() {}

    public static final long FREE_BYTES = 500L * 1024 * 1024;
    public static final long PLUS_BYTES = 100L * 1024 * 1024 * 1024;
    public static final long FAMILY_BYTES = 250L * 1024 * 1024 * 1024;
    public static final int FAMILY_PEOPLE = 6;
    public static final int FREE_VIDEO_SECONDS = 3 * 60;
    public static final int PAID_VIDEO_SECONDS = 10 * 60;
    public static final int FREE_PHOTO_EDGE = 2048;

    /** A product: its key (Paddle's {@code custom_data.circlo}), name and description, as buyers see them. */
    public record Product(String key, String name, String description) {}

    /**
     * A price of a product: its key ("plus.yearly.trial"), the amount in US cents, billed every month or year, and whether
     * the first month is free (a trial; the server offers it only to an account that has never had a plan).
     */
    public record Price(String key, String product, String name, int cents, String interval, boolean trial) {}

    public static final List<Product> PRODUCTS = List.of(
            new Product("plus", "Circlo Plus", "100 GB of storage, original-quality photos and videos up to 10 minutes."),
            new Product("family", "Circlo Family", "250 GB of storage shared by up to 6 people, original-quality photos and videos up to 10 minutes."));

    public static final List<Price> PRICES = prices();

    private static List<Price> prices() {
        List<Price> out = new ArrayList<>();
        for (Object[] p : new Object[][] {{"plus", "Plus", 399, 3999}, {"family", "Family", 799, 7999}}) {
            for (boolean trial : new boolean[] {false, true}) {
                String again = trial ? " (first month free)" : "";
                String suffix = trial ? ".trial" : "";
                out.add(new Price(p[0] + ".monthly" + suffix, (String) p[0], p[1] + " monthly" + again, (int) p[2], "month", trial));
                out.add(new Price(p[0] + ".yearly" + suffix, (String) p[0], p[1] + " yearly" + again, (int) p[3], "year", trial));
            }
        }
        return List.copyOf(out);
    }
}
