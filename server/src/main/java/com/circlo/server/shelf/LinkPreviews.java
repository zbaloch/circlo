package com.circlo.server.shelf;

import com.circlo.server.reading.FeedHttp;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Locale;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.springframework.stereotype.Component;

/**
 * A bookmark's preview (owner 2026-12-09): the page's title, a line about it and its picture, read from its Open Graph
 * tags (else Twitter's, else its own title and description), so a bookmark is easy to recognise without its address.
 * Circlo's server reads the page through {@link FeedHttp} (public addresses only, redirects checked, at most its first
 * megabyte), so the site sees Circlo, never who saved it. Previews are public pages' own words, kept in memory for a
 * day so saving right after previewing doesn't read the page again. Nothing about who asked, or the address, is logged.
 */
@Component
public class LinkPreviews {

    static final int MAX_TITLE = ShelfItems.MAX_TITLE;
    static final int MAX_DESCRIPTION = 500;
    private static final int MAX_IMAGE_URL = 1000;

    /**
     * What a page says about itself. `image` is the picture's address (signed before it's handed out); `found` is false
     * when the page couldn't be read, and the title is then its site's name.
     */
    public record Preview(String title, String description, String image, boolean found) {}

    private final FeedHttp http;
    private final Cache<String, Preview> recent = Caffeine.newBuilder().maximumSize(10_000).expireAfterWrite(Duration.ofDays(1)).build();

    public LinkPreviews(FeedHttp http) {
        this.http = http;
    }

    /** The preview of `url` (an address {@link com.circlo.server.reading.UrlGuard#parseInput} made), from memory or read now. */
    public Preview of(URI url) {
        Preview known = recent.getIfPresent(url.toString());
        if (known != null) {
            return known;
        }
        Preview p;
        try {
            FeedHttp.Response page = http.page(url);
            String type = page.contentType() == null ? "" : page.contentType().toLowerCase(Locale.ROOT);
            p = type.isEmpty() || type.contains("html") ? parse(page.body(), page.url(), url) : notFound(url);
        } catch (FeedHttp.Failed e) {
            p = notFound(url);
        }
        // A page that didn't answer may next time; only what was read is remembered.
        if (p.found()) {
            recent.put(url.toString(), p);
        }
        return p;
    }

    /** "tweakcn.com" for https://www.tweakcn.com/editor. Pure. */
    static String siteName(URI url) {
        String host = url.getHost() == null ? "" : url.getHost().toLowerCase(Locale.ROOT);
        return host.startsWith("www.") ? host.substring(4) : host;
    }

    /** A page that couldn't be read: named after its site. Pure. */
    static Preview notFound(URI url) {
        return new Preview(cut(siteName(url), MAX_TITLE), null, null, false);
    }

    /** Reads a page's preview; `page` is where it was served from (for relative pictures), `asked` the address saved. Pure. */
    static Preview parse(byte[] body, URI page, URI asked) {
        Document doc = Jsoup.parse(new String(body, StandardCharsets.UTF_8), page.toString());
        String title = first(meta(doc, "og:title"), meta(doc, "twitter:title"), doc.title());
        String description = first(meta(doc, "og:description"), meta(doc, "twitter:description"), meta(doc, "description"));
        String image = picture(first(meta(doc, "og:image"), meta(doc, "og:image:url"), meta(doc, "twitter:image")), page);
        return new Preview(cut(title == null ? siteName(asked) : title, MAX_TITLE), cut(description, MAX_DESCRIPTION), image, true);
    }

    /** A meta tag's content, by property or name. */
    private static String meta(Document doc, String key) {
        for (Element e : doc.select("meta[property=" + key + "], meta[name=" + key + "]")) {
            String v = e.attr("content");
            if (!v.isBlank()) {
                return v;
            }
        }
        return null;
    }

    private static String first(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) {
                return v;
            }
        }
        return null;
    }

    /** A picture's absolute http(s) address, or null (another scheme, or too long). */
    private static String picture(String src, URI page) {
        if (src == null) {
            return null;
        }
        try {
            URI u = page.resolve(src.strip());
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
            String s = u.toString();
            return (scheme.equals("http") || scheme.equals("https")) && u.getHost() != null && s.length() <= MAX_IMAGE_URL ? s : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** Spaces made one, trimmed, and at most `max` characters; null when empty. */
    private static String cut(String s, int max) {
        if (s == null) {
            return null;
        }
        String t = s.strip().replaceAll("\\s+", " ");
        if (t.codePointCount(0, t.length()) > max) {
            t = t.substring(0, t.offsetByCodePoints(0, max));
        }
        return t.isEmpty() ? null : t;
    }
}
