package com.circlo.server.search;

import com.circlo.server.auth.TokenService;
import com.circlo.server.search.SearchSource.After;
import com.circlo.server.search.SearchSource.Found;
import com.circlo.server.search.SearchSource.Key;
import com.circlo.server.social.People;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.Ids;
import com.circlo.server.web.RateLimiter;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.nio.ByteBuffer;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import javax.sql.DataSource;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * Search (owner 2026-12-31): what I may already see in Circlo, by its words. It never finds anyone I'm not connected
 * with. Who may see what is in {@link SearchSources}; the person searching is always the one in the sign-in token. A
 * POST, so the words are in no address; they're never logged, kept or counted.
 */
@RestController
class SearchController {

    static final String TABS = "posts|people|messages|shelf|rolodex|todos|feeds";
    private static final int PAGE = 20;
    /** Of each kind in All. */
    private static final int FEW = 3;
    private static final int MAX_COUNT = 100;
    private static final int MAX_OFFSET = 20_000;
    private static final int PER_MINUTE = 60;
    private static final int TIMEOUT_SECONDS = 2;

    private final JdbcTemplate jdbc;
    private final SearchSources sources;
    private final People people;
    private final RateLimiter limiter;

    SearchController(DataSource dataSource, SearchSources sources, People people, RateLimiter limiter) {
        // Its own template: a search gives up after two seconds, and nothing else does.
        this.jdbc = new JdbcTemplate(dataSource);
        this.jdbc.setQueryTimeout(TIMEOUT_SECONDS);
        this.sources = sources;
        this.people = people;
        this.limiter = limiter;
    }

    /** `tab`: one kind of thing (null: the first few of each); `filter`: one of the chips `filters` gave; `cursor`: a page's `next`. */
    record Search(@NotNull @Size(max = 400) String q, @Pattern(regexp = TABS) String tab, @Pattern(regexp = "[a-z]{1,20}") String filter,
            @Size(max = 100) String cursor) {}

    /**
     * @param next asks for the rest (null: that's all)
     * @param count how many I may see, up to 100 (null in All and on later pages); `countMore`: there are more than that
     * @param filters the chips there are results for (null in All and on later pages)
     * @param failed this kind couldn't be searched just now
     */
    record Section(String tab, List<Hit> hits, String next, Integer count, boolean countMore, List<String> filters, boolean failed) {}

    record Results(List<Section> sections) {}

    @PostMapping("/v1/search")
    Results search(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Search r) {
        byte[] me = Ids.bytes(TokenService.userOf(jwt));
        SearchQuery q = SearchQuery.parse(r.q());
        if (r.tab() == null && (r.filter() != null || r.cursor() != null)) {
            throw ApiException.badRequest("invalid_tab");
        }
        Cursor cursor = r.cursor() == null ? null : Cursor.parse(r.cursor());
        if (!limiter.tryAcquire("search", me, PER_MINUTE, 60_000)) {
            throw ApiException.rateLimited();
        }
        List<SearchSource> all = sources.all();
        List<String> tabs = r.tab() == null ? Arrays.asList(TABS.split("\\|")) : List.of(r.tab());
        List<Section> out = new ArrayList<>();
        for (String tab : tabs) {
            List<SearchSource> in = all.stream().filter(s -> s.tab().equals(tab)).toList();
            try {
                out.add(section(me, q, tab, in, r, cursor));
            } catch (DataAccessException e) {
                // Too slow or a database hiccup: the other kinds still show. Nothing is logged: the query has the words in it.
                out.add(new Section(tab, List.of(), null, null, false, null, true));
            }
        }
        return new Results(out);
    }

    /** Things found by name first, then the rest, newest first. */
    private Section section(byte[] me, SearchQuery q, String tab, List<SearchSource> all, Search r, Cursor cursor) {
        List<SearchSource> in = all.stream().filter(s -> r.filter() == null || s.kinds() != null || r.filter().equals(s.filter())).toList();
        int limit = r.tab() == null ? FEW : PAGE;
        // A tab's first page also says how many there are, from the same look through them.
        boolean counting = r.tab() != null && cursor == null;
        int offset = cursor == null ? 0 : cursor.offset();
        int look = counting ? MAX_COUNT + 1 : offset + limit + 1;
        Set<String> filters = new LinkedHashSet<>();
        List<Found> named = new ArrayList<>();
        if (cursor == null || cursor.after() == null) {
            for (SearchSource s : in) {
                if (s.byName()) {
                    List<Found> f = s.named(jdbc, me, q, look);
                    if (!f.isEmpty()) {
                        filters.add(s.filter());
                    }
                    named.addAll(f);
                }
            }
        }
        List<Found> found = new ArrayList<>(named.stream().skip(offset).limit(limit).toList());
        int room = limit - found.size();
        List<Key> keys = new ArrayList<>();
        // All the names on this page and more to come: the rest waits, unless it's being counted.
        if (counting || named.size() <= offset + limit) {
            for (SearchSource s : in) {
                if (!s.byName()) {
                    List<Key> k = s.keys(jdbc, me, q, s.kinds() == null ? null : r.filter(), cursor == null ? null : cursor.after(),
                            counting ? MAX_COUNT + 1 : room + 1);
                    if (!k.isEmpty() && s.kinds() == null) {
                        filters.add(s.filter());
                    }
                    keys.addAll(k);
                }
            }
            keys.sort((a, b) -> {
                int byTime = b.at().compareTo(a.at());
                return byTime != 0 ? byTime : Arrays.compareUnsigned(b.id(), a.id());
            });
        }
        String next = null;
        if (named.size() > offset + limit || (room == 0 && !keys.isEmpty())) {
            next = "n:" + (offset + limit);
        } else if (keys.size() > room) {
            next = Cursor.after(keys.get(room - 1));
        }
        found.addAll(rows(me, q, keys.subList(0, Math.min(room, keys.size()))));
        if (!counting) {
            return new Section(tab, withPeople(found), next, null, false, null, false);
        }
        for (SearchSource s : all) {
            if (s.kinds() != null || !in.contains(s)) {
                filters.addAll(s.filters(jdbc, me, q));
            }
        }
        int count = named.size() + keys.size();
        return new Section(tab, withPeople(found), next, Math.min(count, MAX_COUNT), count > MAX_COUNT, List.copyOf(filters), false);
    }

    /** These things in full, in the same order; any that went meanwhile are left out. */
    private List<Found> rows(byte[] me, SearchQuery q, List<Key> page) {
        Map<ByteBuffer, Found> rows = new HashMap<>();
        page.stream().collect(Collectors.groupingBy(Key::source)).forEach((source, keys) -> source.rows(jdbc, me, q, keys)
                .forEach(f -> rows.put(ByteBuffer.wrap(f.id()), f)));
        return page.stream().map(k -> rows.get(ByteBuffer.wrap(k.id()))).filter(Objects::nonNull).toList();
    }

    private List<Hit> withPeople(List<Found> found) {
        Map<UUID, People.Person> persons = people.persons(found.stream().map(Found::person).filter(Objects::nonNull).toList());
        return found.stream().map(f -> f.person() == null ? f.hit() : f.hit().with(persons.get(f.person()))).toList();
    }

    /**
     * Where to continue, and nothing else: what may be seen is checked again on every page, whatever the cursor says.
     * `n:` how many found by name were shown, or `t:` the time (microseconds) and id of the last one shown.
     */
    record Cursor(int offset, After after) {
        static Cursor parse(String s) {
            try {
                if (s.startsWith("n:")) {
                    int n = Integer.parseInt(s.substring(2));
                    if (n < 0 || n > MAX_OFFSET) {
                        throw ApiException.badRequest("invalid_cursor");
                    }
                    return new Cursor(n, null);
                }
                String[] p = s.split(":", -1);
                byte[] id = HexFormat.of().parseHex(p[2]);
                if (p.length != 3 || !p[0].equals("t") || id.length != 16) {
                    throw ApiException.badRequest("invalid_cursor");
                }
                long micros = Long.parseLong(p[1]);
                if (micros < 0 || micros > 253_402_300_799_000_000L) {
                    throw ApiException.badRequest("invalid_cursor");
                }
                return new Cursor(0, new After(Timestamp.from(Instant.ofEpochSecond(micros / 1_000_000, micros % 1_000_000 * 1000)), id));
            } catch (IllegalArgumentException | IndexOutOfBoundsException e) {
                throw ApiException.badRequest("invalid_cursor");
            }
        }

        static String after(Key f) {
            Instant at = f.at().toInstant();
            return "t:" + (at.getEpochSecond() * 1_000_000 + at.getNano() / 1000) + ":" + HexFormat.of().formatHex(f.id());
        }
    }
}
