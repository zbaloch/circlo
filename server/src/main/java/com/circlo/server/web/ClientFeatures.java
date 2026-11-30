package com.circlo.server.web;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Arrays;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * What the calling app understands, from {@code X-Circlo-Features} (comma-separated, e.g. "shelf"): a fixed list per app
 * version, the same for every copy, so it says nothing about the person. Older apps don't send it; responses keep
 * them working (a Shelf post's line goes into its text, for example). Never logged.
 */
public final class ClientFeatures {

    public static final String HEADER = "X-Circlo-Features";

    private ClientFeatures() {}

    /** Whether the app making the current request said it understands `feature`. False outside a request. */
    public static boolean has(String feature) {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes a)) {
            return false;
        }
        HttpServletRequest request = a.getRequest();
        String header = request.getHeader(HEADER);
        return header != null && Arrays.stream(header.split(",")).map(String::strip).anyMatch(feature::equalsIgnoreCase);
    }
}
