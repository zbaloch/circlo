package com.circlo.server.search;

import com.circlo.server.web.ApiException;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * What someone typed, as words that must all be there. The words are only ever bound as SQL parameters, with LIKE's own
 * characters escaped, and are never logged or kept.
 */
record SearchQuery(List<String> words) {

    static final int MIN = 2;
    static final int MAX = 100;
    static final int MAX_WORDS = 8;
    static final int EXCERPT = 160;

    static SearchQuery parse(String q) {
        String s = q == null ? "" : q.strip();
        int n = s.codePointCount(0, s.length());
        List<String> words = Arrays.stream(s.split("[\\s\\p{Z}]+")).filter(w -> !w.isEmpty()).distinct().toList();
        if (n < MIN || n > MAX || words.isEmpty() || words.size() > MAX_WORDS) {
            throw ApiException.badRequest("invalid_query");
        }
        return new SearchQuery(words);
    }

    /** For people: "@ana" looks for "ana". */
    SearchQuery withoutAt() {
        return new SearchQuery(words.stream().map(w -> w.length() > 1 && w.startsWith("@") ? w.substring(1) : w).toList());
    }

    /** `word` for LIKE ... ESCAPE '!'. */
    static String escape(String word) {
        return word.replace("!", "!!").replace("%", "!%").replace("_", "!_");
    }

    List<String> anywhere() {
        return words.stream().map(w -> "%" + escape(w) + "%").toList();
    }

    String atStart() {
        return escape(words.get(0)) + "%";
    }

    /** The part of `text` around the first word found in it, on one line, with "…" where it's cut. */
    String excerpt(String text) {
        if (text == null) {
            return null;
        }
        String t = text.strip().replaceAll("\\s+", " ");
        int length = t.codePointCount(0, t.length());
        if (length <= EXCERPT) {
            return t;
        }
        String lower = t.toLowerCase(Locale.ROOT);
        int found = 0;
        // Lower-casing can change a text's length in a few languages; then it's simply cut from the start.
        if (lower.length() == t.length()) {
            found = words.stream().mapToInt(w -> lower.indexOf(w.toLowerCase(Locale.ROOT))).filter(i -> i >= 0).min().orElse(0);
        }
        int start = Math.max(0, Math.min(t.codePointCount(0, found) - 40, length - EXCERPT));
        String cut = t.substring(t.offsetByCodePoints(0, start), t.offsetByCodePoints(0, start + EXCERPT)).strip();
        return (start > 0 ? "…" : "") + cut + (start + EXCERPT < length ? "…" : "");
    }
}
