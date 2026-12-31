package com.circlo.server.search;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * One kind of thing search looks through: a query whose `mine` and `where` let through only what the person searching
 * may see, with the words added to that same query, so nothing is ever found first and hidden afterwards. Version 1.6 (field
 * encryption) can replace this class with one that decrypts those same rows and matches in memory.
 *
 * <p>In `select`, `from`, `mine` and `where`, every "?" is the person searching: there is no way to pass anyone else.
 *
 * @param tab the tab it's in
 * @param filter its chip; null when `kinds` has several
 * @param kinds the column whose values are its chips (Shelf), or null
 * @param select what `mapper` reads; `{any:x}` is true when x has any of the words
 * @param mine whose rows to look through: simple, so the database can use an index
 * @param where the whole rule on who may see one, checked on every row that has the words
 * @param match true when a row has a word: `{w}` stands for "LIKE that word"
 * @param name for things found by name (best match first, then A–Z); null for things sorted by time
 * @param at when it's from, newest first; null for things found by name
 */
record SearchSource(String tab, String filter, String kinds, String select, String from, String mine, String where, String match, String name, String at,
        String id, Mapper mapper) {

    /** Ignores capitals and accents, tells emoji apart, and is the same on MySQL and MariaDB whatever the database's default. */
    static final String CI = " COLLATE utf8mb4_unicode_520_ci ";

    /** A row before its person's name and photo are added. */
    record Found(Hit hit, UUID person, Timestamp at, byte[] id) {}

    @FunctionalInterface
    interface Mapper {
        Found map(ResultSet rs, SearchQuery q) throws SQLException;
    }

    /** Something found, before it's read in full. */
    record Key(SearchSource source, Timestamp at, byte[] id) {}

    /** Where a page of things sorted by time ended. */
    record After(Timestamp at, byte[] id) {}

    boolean byName() {
        return name != null;
    }

    private static final String LIKE = "LIKE ? ESCAPE '!'";

    private static final class Sql {
        final StringBuilder text = new StringBuilder();
        final List<Object> args = new ArrayList<>();

        /** Adds `part`, binding each "?" to `me` and each `{any:x}` to the words. */
        Sql add(String part, byte[] me, List<String> words) {
            int i = 0;
            while (i < part.length()) {
                if (part.charAt(i) == '?') {
                    text.append('?');
                    args.add(me);
                    i++;
                } else if (part.startsWith("{any:", i)) {
                    int end = part.indexOf('}', i);
                    String x = part.substring(i + 5, end);
                    text.append('(');
                    for (int w = 0; w < words.size(); w++) {
                        text.append(w == 0 ? "" : " OR ").append(x).append(CI).append(LIKE);
                        args.add(words.get(w));
                    }
                    text.append(')');
                    i = end + 1;
                } else {
                    text.append(part.charAt(i++));
                }
            }
            return this;
        }

        Sql raw(String part, Object... values) {
            text.append(part);
            args.addAll(List.of(values));
            return this;
        }
    }

    /** What I may see that has every word, only of `kind` when given. */
    private Sql query(String columns, byte[] me, SearchQuery q, String kind) {
        List<String> words = q.anywhere();
        Sql sql = new Sql().raw("SELECT ").add(columns, me, words).raw(" FROM ").add(from, me, words).raw(" WHERE (").add(mine, me, words);
        // The words are cheap and the rule isn't: IF looks at them in this order, and without the rule there's no row.
        sql.raw(") AND IF(");
        for (int i = 0; i < words.size(); i++) {
            int times = match.split("\\{w}", -1).length - 1;
            sql.raw((i == 0 ? "(" : " AND (") + match.replace("{w}", LIKE) + ")", java.util.Collections.nCopies(times, words.get(i)).toArray());
        }
        sql.raw(", (").add(where, me, words).raw("), FALSE)");
        if (kind != null) {
            sql.raw(" AND " + kinds + " = ?", kind);
        }
        return sql;
    }

    private SearchQuery words(SearchQuery q) {
        return "people".equals(tab) ? q.withoutAt() : q;
    }

    /** Things found by name: best match first, then A–Z. */
    List<Found> named(JdbcTemplate jdbc, byte[] me, SearchQuery asked, int limit) {
        SearchQuery q = words(asked);
        Sql sql = query(select, me, q, null).raw(" ORDER BY (" + name + CI + LIKE + ") DESC, " + name + ", " + id + " LIMIT ?", q.atStart(), limit);
        return jdbc.query(sql.text.toString(), (rs, i) -> mapper.map(rs, q), sql.args.toArray());
    }

    /** The newest things, only which and when: one look through what I may see, however much each row needs to be shown. */
    List<Key> keys(JdbcTemplate jdbc, byte[] me, SearchQuery asked, String kind, After after, int limit) {
        Sql sql = query(at + ", " + id, me, words(asked), kind);
        if (after != null) {
            sql.raw(" AND (" + at + " < ? OR (" + at + " = ? AND " + id + " < ?))", after.at(), after.at(), after.id());
        }
        sql.raw(" ORDER BY " + at + " DESC, " + id + " DESC LIMIT ?", limit);
        return jdbc.query(sql.text.toString(), (rs, i) -> new Key(this, rs.getTimestamp(1), rs.getBytes(2)), sql.args.toArray());
    }

    /** The rows for these keys, each checked again as it's read. */
    List<Found> rows(JdbcTemplate jdbc, byte[] me, SearchQuery asked, List<Key> keys) {
        SearchQuery q = words(asked);
        Sql sql = query(select, me, q, null).raw(" AND " + id + " IN (" + String.join(",", java.util.Collections.nCopies(keys.size(), "?")) + ")",
                keys.stream().map(Key::id).toArray());
        return jdbc.query(sql.text.toString(), (rs, i) -> mapper.map(rs, q), sql.args.toArray());
    }

    /** The chips there are results for. */
    List<String> filters(JdbcTemplate jdbc, byte[] me, SearchQuery q) {
        if (kinds == null) {
            Sql one = query("1", me, words(q), null).raw(" LIMIT 1");
            return jdbc.queryForList(one.text.toString(), Integer.class, one.args.toArray()).isEmpty() ? List.of() : List.of(filter);
        }
        Sql sql = query("DISTINCT " + kinds, me, words(q), null);
        return jdbc.queryForList(sql.text.toString(), String.class, sql.args.toArray());
    }
}
