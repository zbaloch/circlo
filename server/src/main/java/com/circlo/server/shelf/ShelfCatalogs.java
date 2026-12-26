package com.circlo.server.shelf;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.io.IOException;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.jsoup.Jsoup;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Searches the catalogues Shelf uses: Open Library for books, TMDB for films and IGDB for games (back since 2026-12-26,
 * for their posters and covers), Wikidata (CC0) for albums, songs and things, with photos from Wikimedia Commons
 * (credited), and TVmaze (CC BY-SA, credited in Settings → About) for series. TMDB and IGDB are free only while Circlo
 * takes no money: before the first sale they need a licence, or their keys taken out, when films and games come from
 * Wikidata instead (as between 2026-12-12 and 2026-12-26), without posters. Circlo's server asks, never the phone, with a user agent that says nothing about who asked, so the catalogues
 * never learn who searches for what; queries are never logged. Answers are kept for a day and shared by everyone. What
 * was answered is remembered for a day so adding an entry takes its title and cover from the catalogue, not from the app.
 */
@Component
public class ShelfCatalogs {

    /**
     * One catalogue entry. {@code cover} is the catalogue's image address (shown only through signed links); {@code credit}
     * the photo's credit where its licence asks for one (Wikimedia Commons), else null.
     */
    public record Found(String kind, String source, String sourceId, String title, String byline, Integer year, String cover, String credit) {
        public Found(String kind, String source, String sourceId, String title, String byline, Integer year, String cover) {
            this(kind, source, sourceId, title, byline, year, cover, null);
        }
    }

    /** {@code searchable}: false when this kind's catalogue didn't answer (add by name instead). */
    public record Search(boolean searchable, List<Found> results) {}

    /**
     * What people want to know before picking something up (owner 2026-12-02): a film's, series' or game's age rating
     * in my country (US when mine has none; {@code ratingCountry} says whose), how much people liked it, and whether an
     * album or song is explicit (no free source says since 2026-12-12, so always null). Any of them null when the
     * catalogue doesn't say. {@code score} is a book's readers' or a film's TMDB rating; other scores are in
     * {@code scores} (owner 2026-12-12: IMDb, Rotten Tomatoes, Metacritic, else TVmaze), which apps from before 1.4.2
     * don't read, so they never label one as another's.
     */
    public record Facts(String ageRating, String ratingCountry, Score score, Boolean explicit, List<Score> scores) {
        static final Facts NONE = new Facts(null, null, null, null, List.of());
    }

    /**
     * A rating: {@code value} out of {@code outOf} from {@code votes} people or reviews (0 when the catalogue doesn't
     * say), on {@code source}: openlibrary (readers), imdb (users), rottentomatoes (the share of critics' reviews that
     * are positive, out of 100), metacritic (critics' average, out of 100), tvmaze (users), tmdb (users).
     */
    public record Score(double value, int outOf, int votes, String source) {}

    /** An entry's age ratings by country (ISO 3166-1, upper case), and its review scores. */
    record Screen(Map<String, String> ratings, List<Score> scores) {
        static final Screen NONE = new Screen(Map.of(), List.of());
    }

    /** Fewer votes or reviews than this say little: no score is shown. */
    static final int MIN_OPEN_LIBRARY_VOTES = 3;
    static final int MIN_IMDB_VOTES = 10;
    static final int MIN_TMDB_VOTES = 10;
    static final int MIN_CRITIC_REVIEWS = 5;

    static final int MAX_RESULTS = 10;
    private static final String USER_AGENT = "Circlo/1 (+https://www.hellocirclo.com)";
    private static final Duration TIMEOUT = Duration.ofSeconds(8);
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final ShelfProperties props;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(TIMEOUT).followRedirects(HttpClient.Redirect.NEVER).build();
    private final Cache<String, Search> searches = Caffeine.newBuilder().maximumSize(10_000).expireAfterWrite(Duration.ofDays(1)).build();
    private final Cache<String, Found> answered = Caffeine.newBuilder().maximumSize(100_000).expireAfterWrite(Duration.ofDays(1)).build();
    // Facts by catalogue entry, kept a day and shared by everyone like searches (empty when the catalogue doesn't say).
    private final Cache<String, Optional<?>> facts = Caffeine.newBuilder().maximumSize(50_000).expireAfterWrite(Duration.ofDays(1)).build();

    private volatile String twitchToken;
    private volatile Instant twitchExpires = Instant.EPOCH;

    public ShelfCatalogs(ShelfProperties props) {
        this.props = props;
    }

    /** Whether this kind can be searched at all. Bookmarks are links, not catalogue entries. */
    public boolean searchable(String kind) {
        return !kind.equals("bookmark");
    }

    public Search search(String kind, String query) {
        String q = query.strip().replaceAll("\\s+", " ");
        if (!searchable(kind)) {
            return new Search(false, List.of());
        }
        String key = kind + "\n" + q.toLowerCase(Locale.ROOT);
        Search cached = searches.getIfPresent(key);
        if (cached != null) {
            return cached;
        }
        List<Found> found;
        boolean complete = true;
        try {
            found = switch (kind) {
                case "book" -> openLibrary(get(props.openLibraryUrl() + "/search.json?q=" + enc(q)
                        + "&fields=key,title,author_name,first_publish_year,cover_i&limit=" + MAX_RESULTS, null));
                case "film", "game", "album", "song" -> {
                    if (kind.equals("film") && props.tmdb()) {
                        yield tmdb(tmdbSearch(q));
                    }
                    if (kind.equals("game") && props.igdb()) {
                        yield igdb(igdbGames(igdbBody(q)));
                    }
                    Works w = wikidataWorks(WikiKind.of(kind), q);
                    complete = w.complete();
                    yield w.found();
                }
                case "series" -> tvmaze(get(props.tvmazeUrl() + "/search/shows?q=" + enc(q), null));
                case "thing" -> wikidataSearch(q);
                default -> throw new IllegalArgumentException(kind);
            };
        } catch (Unavailable e) {
            return new Search(false, List.of()); // not kept: the next search tries again
        }
        Search result = new Search(true, found.stream().limit(MAX_RESULTS).toList());
        if (complete) {
            searches.put(key, result); // what came from descriptions alone isn't kept: the next search asks again
        }
        result.results().forEach(f -> answered.put(f.source() + ":" + f.sourceId(), f));
        return result;
    }

    /** An entry this server handed out in the last day, as the catalogue described it. */
    public Optional<Found> remembered(String source, String sourceId) {
        return Optional.ofNullable(answered.getIfPresent(source + ":" + sourceId));
    }

    private static final Pattern WIKIDATA_WORK = Pattern.compile("(film|game|album|song):Q\\d{1,12}");

    /**
     * The kind a catalogue entry is, or null when the source or id isn't one Shelf uses. A Wikidata film, game, album or
     * song is "film:Q…" (and so on), so it can't be mistaken for a thing. TMDB has films only ("movie:603"); its series
     * and MusicBrainz's entries (until 2026-12-12) are none of these: {@link ShelfCatalogMove} moves them.
     */
    public static String kindOf(String source, String sourceId) {
        if (source == null || sourceId == null) {
            return null;
        }
        return switch (source) {
            case "openlibrary" -> "book";
            case "wikidata" -> sourceId.matches("Q\\d{1,12}") ? "thing"
                    : WIKIDATA_WORK.matcher(sourceId).matches() ? sourceId.substring(0, sourceId.indexOf(':')) : null;
            case "tvmaze" -> sourceId.matches("\\d{1,12}") ? "series" : null;
            case "tmdb" -> sourceId.matches("movie:\\d{1,12}") ? "film" : null;
            case "igdb" -> sourceId.matches("\\d{1,12}") ? "game" : null;
            default -> null;
        };
    }

    /**
     * Facts about a catalogue entry for someone in {@code country} (two letters, or null). Films', series' and games'
     * age ratings and review scores come from Wikidata (a series found by the IMDb id TVmaze gives, a TMDB film by TMDB's,
     * with TMDB's own age ratings and score, an IGDB game by IGDB's name for it). Every catalogue is asked by the
     * server; my country never leaves Circlo (each answers for all countries at once). {@code title}
     * and {@code byline} are no longer needed (they found music on Deezer, until 2026-12-12).
     */
    public Facts facts(String source, String sourceId, String title, String byline, String country) {
        String kind = kindOf(source, sourceId);
        if (kind == null) {
            return Facts.NONE;
        }
        try {
            return switch (kind) {
                case "film", "game" -> {
                    if (source.equals("tmdb")) {
                        yield props.tmdb() ? tmdbFacts(sourceId, country) : Facts.NONE;
                    }
                    if (source.equals("igdb")) {
                        Screen s = props.igdb() ? remember("igdb:" + sourceId, () -> igdbScreen(sourceId)) : Screen.NONE;
                        String[] rating = ratingFor(s.ratings(), country);
                        yield new Facts(rating[0], rating[1], null, null, s.scores());
                    }
                    String qid = sourceId.substring(sourceId.indexOf(':') + 1);
                    Screen s = remember("wikidata:" + sourceId, () -> wikidataScreen(sparql(screenQuery(qid, null, kind)), kind));
                    String[] rating = ratingFor(s.ratings(), country);
                    yield new Facts(rating[0], rating[1], null, null, s.scores());
                }
                case "series" -> {
                    Screen s = remember("tvmaze:" + sourceId, () -> seriesScreen(sourceId));
                    String[] rating = ratingFor(s.ratings(), country);
                    yield new Facts(rating[0], rating[1], null, null, s.scores());
                }
                case "book" -> {
                    if (!sourceId.matches("OL\\d{1,12}W")) {
                        yield Facts.NONE;
                    }
                    yield new Facts(null, null, remember("openlibrary:" + sourceId,
                            () -> openLibraryRating(get(props.openLibraryUrl() + "/works/" + sourceId + "/ratings.json", null))), null, List.of());
                }
                default -> Facts.NONE;
            };
        } catch (Unavailable e) {
            return Facts.NONE; // not kept: the next look tries again
        }
    }

    private interface Fetch<T> {
        T get() throws Unavailable;
    }

    @SuppressWarnings("unchecked")
    private <T> T remember(String key, Fetch<T> fetch) throws Unavailable {
        Optional<?> hit = facts.getIfPresent(key);
        if (hit != null) {
            return (T) hit.orElse(null);
        }
        T value = fetch.get();
        facts.put(key, Optional.ofNullable(value));
        return value;
    }

    // ---------- facts ----------

    /**
     * Wikidata's film age-rating properties and the country each is for (owner 2026-12-12: "ratings like PG"). Kijkwijzer
     * is also Belgium's, and Hong Kong's is its own; the rest are one country's.
     */
    static final Map<String, List<String>> FILM_RATINGS = Map.ofEntries(Map.entry("P1657", List.of("US")), Map.entry("P2629", List.of("GB")),
            Map.entry("P1981", List.of("DE")), Map.entry("P2756", List.of("JP")), Map.entry("P2758", List.of("FR")), Map.entry("P3156", List.of("AU")),
            Map.entry("P3216", List.of("BR")), Map.entry("P3402", List.of("RO")), Map.entry("P3650", List.of("AT")), Map.entry("P3834", List.of("MX")),
            Map.entry("P4437", List.of("ZA")), Map.entry("P5970", List.of("DK")), Map.entry("P9086", List.of("TW")), Map.entry("P6452", List.of("IN")),
            Map.entry("P9028", List.of("CL")), Map.entry("P6657", List.of("CA")), Map.entry("P2363", List.of("HU")), Map.entry("P3306", List.of("ES")),
            Map.entry("P7573", List.of("IE")), Map.entry("P5150", List.of("PT")), Map.entry("P5201", List.of("SG")), Map.entry("P3428", List.of("AR")),
            Map.entry("P5152", List.of("FI")), Map.entry("P3818", List.of("KR")), Map.entry("P2684", List.of("NL", "BE")),
            Map.entry("P14869", List.of("MY")), Map.entry("P8889", List.of("PH")), Map.entry("P11611", List.of("NO")), Map.entry("P7327", List.of("NZ")),
            Map.entry("P2637", List.of("RU")), Map.entry("P8874", List.of("HK")));

    /**
     * Games' age-rating properties: ESRB (North America), PEGI (most of Europe, and the UK and Israel), USK (Germany,
     * which doesn't use PEGI), CERO, the Australian classification, ClassInd, GRAC, GSRR.
     */
    static final Map<String, List<String>> GAME_RATINGS = Map.of("P852", List.of("US", "CA", "MX"),
            "P908", List.of("GB", "IE", "FR", "ES", "PT", "IT", "NL", "BE", "LU", "AT", "CH", "DK", "SE", "NO", "FI", "IS", "PL", "CZ", "SK",
                    "HU", "RO", "BG", "GR", "CY", "MT", "SI", "HR", "EE", "LV", "LT", "IL"),
            "P914", List.of("DE"), "P853", List.of("JP"), "P3156", List.of("AU"), "P3216", List.of("BR"), "P9866", List.of("KR"), "P916", List.of("TW"));

    /** Who gave a review score (Wikidata's "review score by", P447). */
    private static final Map<String, String> SCORED_BY = Map.of("Q37312", "imdb", "Q105584", "rottentomatoes", "Q150248", "metacritic");

    /**
     * A SPARQL query for an entry's age ratings (each with its country and since when it applies) and its review scores
     * (each with when it was taken and from how many): IMDb and Rotten Tomatoes for films and series, Metacritic for
     * games. The entry is a Wikidata item ({@code qid}) or the item with IMDb id {@code imdb}; both are checked before
     * they get here.
     */
    static String screenQuery(String qid, String imdb, String kind) {
        return screenQuery(qid != null ? "VALUES ?item { wd:" + qid + " }" : "?item wdt:P345 \"" + imdb + "\" .", kind);
    }

    private static String screenQuery(String item, String kind) {
        boolean game = kind.equals("game");
        StringBuilder props = new StringBuilder();
        (game ? GAME_RATINGS : FILM_RATINGS).forEach((p, countries) -> countries.forEach(country ->
                props.append("(p:").append(p).append(" ps:").append(p).append(" \"").append(country).append("\") ")));
        return "SELECT ?country ?rating ?since ?score ?by ?when ?n WHERE { " + item
                + " { VALUES (?p ?ps ?country) { " + props + "} ?item ?p ?rs . ?rs ?ps ?v ; wikibase:rank ?rank ."
                + " FILTER(?rank != wikibase:DeprecatedRank) OPTIONAL { ?rs pq:P580 ?since }"
                + " ?v rdfs:label ?rating FILTER(LANG(?rating) IN (\"en\", \"mul\")) }"
                + " UNION { ?item p:P444 ?st . ?st ps:P444 ?score ; pq:P447 ?by . FILTER(?by IN ("
                + (game ? "wd:Q150248" : "wd:Q37312, wd:Q105584") + "))"
                + " OPTIONAL { ?st pq:P585 ?when } OPTIONAL { ?st pq:P7887 ?n } } }";
    }

    /**
     * Age ratings by country and review scores from {@link #screenQuery}'s answer. A country with several ratings keeps
     * the one given most recently (The Godfather: the UK's 15 from 2008, not its X from 1972), then the English label;
     * each score is the latest taken, then the one from most reviews (a game's on its biggest platform).
     */
    static Screen wikidataScreen(JsonNode root, String kind) {
        Map<String, String[]> best = new HashMap<>(); // country → {since, "1" when English, rating}
        Map<String, Score> scores = new HashMap<>();
        Map<String, String> taken = new HashMap<>();
        for (JsonNode b : root.path("results").path("bindings")) {
            String country = binding(b, "country");
            String label = binding(b, "rating");
            if (country != null && label != null && country.matches("[A-Z]{2}")) {
                String rating = shortRating(label);
                if (rating != null) {
                    String since = binding(b, "since");
                    String[] mine = {since == null ? "" : since, "en".equals(b.path("rating").path("xml:lang").asString("")) ? "1" : "0", rating};
                    best.merge(country, mine, (a, c) -> Arrays.compare(a, c) >= 0 ? a : c);
                }
            }
            String by = binding(b, "by");
            String source = by == null ? null : SCORED_BY.get(by.substring(by.lastIndexOf('/') + 1));
            Score score = source == null ? null : score(source, binding(b, "score"), binding(b, "n"));
            if (score != null) {
                String when = binding(b, "when") == null ? "" : binding(b, "when");
                Score had = scores.get(source);
                int newer = had == null ? 1 : when.compareTo(taken.get(source));
                if (newer > 0 || (newer == 0 && score.votes() > had.votes())) {
                    scores.put(source, score);
                    taken.put(source, when);
                }
            }
        }
        Map<String, String> ratings = new HashMap<>();
        best.forEach((country, r) -> ratings.put(country, r[2]));
        List<Score> ordered = new ArrayList<>();
        for (String s : kind.equals("game") ? List.of("metacritic") : List.of("imdb", "rottentomatoes")) {
            if (scores.containsKey(s)) {
                ordered.add(scores.get(s));
            }
        }
        return new Screen(Map.copyOf(ratings), List.copyOf(ordered));
    }

    private static final Pattern OUT_OF_TEN = Pattern.compile("(\\d{1,2}(?:[.,]\\d{1,2})?) ?/ ?10");
    private static final Pattern OUT_OF_HUNDRED = Pattern.compile("(\\d{1,3}) ?/ ?100");
    private static final Pattern PERCENT = Pattern.compile("(\\d{1,3}) ?%");

    /**
     * IMDb's "8.8/10", Rotten Tomatoes' "94%" or Metacritic's "96/100", with how many gave it; null when it's another
     * form (Rotten Tomatoes' average rating, "8.4/10") or from too few.
     */
    static Score score(String source, String value, String count) {
        if (value == null) {
            return null;
        }
        int votes = 0;
        if (count != null) {
            try {
                votes = new java.math.BigDecimal(count.strip()).min(java.math.BigDecimal.valueOf(Integer.MAX_VALUE)).intValue();
            } catch (NumberFormatException e) {
                votes = 0;
            }
        }
        String v = value.strip();
        switch (source) {
            case "imdb" -> {
                Matcher m = OUT_OF_TEN.matcher(v);
                if (!m.matches() || (votes > 0 && votes < MIN_IMDB_VOTES)) {
                    return null;
                }
                double d = Double.parseDouble(m.group(1).replace(',', '.'));
                return d > 0 && d <= 10 ? new Score(Math.round(d * 10) / 10.0, 10, votes, source) : null;
            }
            case "rottentomatoes", "metacritic" -> {
                Matcher m = (source.equals("metacritic") ? OUT_OF_HUNDRED : PERCENT).matcher(v);
                if (!m.matches() || (votes > 0 && votes < MIN_CRITIC_REVIEWS)) {
                    return null;
                }
                int n = Integer.parseInt(m.group(1));
                return n > 0 && n <= 100 ? new Score(n, 100, votes, source) : null;
            }
            default -> {
                return null;
            }
        }
    }

    private static final Map<String, Integer> NUMBER_WORDS = Map.ofEntries(Map.entry("six", 6), Map.entry("seven", 7),
            Map.entry("ten", 10), Map.entry("eleven", 11), Map.entry("twelve", 12), Map.entry("thirteen", 13), Map.entry("fourteen", 14),
            Map.entry("fifteen", 15), Map.entry("sixteen", 16), Map.entry("seventeen", 17), Map.entry("eighteen", 18));
    private static final Pattern AGE = Pattern.compile("\\b(\\d{1,2})\\b");
    private static final Pattern ALL_AGES = Pattern.compile("\\b(general|all ages|no age restriction|everyone)\\b");

    /**
     * A rating as people know it: "PG-13", "12A" (not "12A certificate"), "FSK 12", "PEGI 16"; a description ("not
     * recommended for children under 12", "free for all ages") becomes "12+" or "All ages"; anything else is left out.
     */
    static String shortRating(String label) {
        String s = label.strip().replaceFirst("(?i)\\s+certificate$", "").replaceFirst("(?i)^(rated|mpaa?|bbfc)\\s+", "").strip();
        if (s.isEmpty()) {
            return null;
        }
        if (s.length() <= 12 && !s.matches("[a-z ]+")) {
            return s;
        }
        String lower = s.toLowerCase(Locale.ROOT);
        Matcher age = AGE.matcher(lower);
        if (age.find()) {
            return age.group(1) + "+";
        }
        for (String word : lower.split("[^a-z]+")) {
            if (NUMBER_WORDS.containsKey(word)) {
                return NUMBER_WORDS.get(word) + "+";
            }
        }
        return ALL_AGES.matcher(lower).find() ? "All ages" : null;
    }

    /** {rating, its country}: mine when the catalogue has one, else the US one, else none. */
    static String[] ratingFor(Map<String, String> ratings, String country) {
        String mine = country == null ? null : country.toUpperCase(Locale.ROOT);
        if (mine != null && ratings.containsKey(mine)) {
            return new String[] {ratings.get(mine), mine};
        }
        return ratings.containsKey("US") ? new String[] {ratings.get("US"), "US"} : new String[] {null, null};
    }

    /**
     * A series' facts: TVmaze says which it is on IMDb, and Wikidata has the item with that IMDb id. TVmaze's own users'
     * rating stands in when Wikidata has no IMDb score.
     */
    private Screen seriesScreen(String tvmazeId) throws Unavailable {
        JsonNode show = get(props.tvmazeUrl() + "/shows/" + tvmazeId, null);
        String imdb = string(show.path("externals"), "imdb");
        Screen s = imdb != null && imdb.matches("tt\\d{1,12}") ? wikidataScreen(sparql(screenQuery(null, imdb, "series")), "series") : Screen.NONE;
        return withTvmazeScore(s, show);
    }

    /** {@code s} with TVmaze's users' rating last, when there's no IMDb score (TVmaze doesn't say from how many). */
    static Screen withTvmazeScore(Screen s, JsonNode show) {
        JsonNode average = show.path("rating").path("average");
        if (s.scores().stream().anyMatch(x -> x.source().equals("imdb")) || !average.isNumber() || average.asDouble() <= 0
                || average.asDouble() > 10) {
            return s;
        }
        List<Score> scores = new ArrayList<>(s.scores());
        scores.add(new Score(Math.round(average.asDouble() * 10) / 10.0, 10, 0, "tvmaze"));
        return new Screen(s.ratings(), List.copyOf(scores));
    }

    /** What TMDB says about a film: its age ratings by country, its audience score, and which it is on IMDb. */
    record TmdbFilm(Map<String, String> ratings, Score score, String imdb) {}

    /**
     * A TMDB film's facts: TMDB's age ratings (Wikidata's where TMDB has none) and audience score, with the IMDb and
     * Rotten Tomatoes scores of the Wikidata item with its IMDb id. When only Wikidata doesn't answer, TMDB's stand alone.
     */
    private Facts tmdbFacts(String sourceId, String country) throws Unavailable {
        TmdbFilm film = remember("tmdb:" + sourceId, () -> tmdbFilm(get(props.tmdbUrl() + "/3/movie/" + sourceId.substring("movie:".length())
                + "?append_to_response=release_dates", tmdbAuth())));
        Screen s = Screen.NONE;
        if (film.imdb() != null) {
            try {
                s = remember("imdb:" + film.imdb(), () -> wikidataScreen(sparql(screenQuery(null, film.imdb(), "film"), DETAILS_WAIT), "film"));
            } catch (Unavailable e) {
                s = Screen.NONE; // not kept: the next look tries again
            }
        }
        Map<String, String> ratings = new HashMap<>(s.ratings());
        ratings.putAll(film.ratings());
        String[] rating = ratingFor(ratings, country);
        return new Facts(rating[0], rating[1], film.score(), null, s.scores());
    }

    /** From a TMDB film with its release dates: a country's cinema certification (type 3) if it has one, else its first. */
    static TmdbFilm tmdbFilm(JsonNode root) {
        Map<String, String> ratings = new HashMap<>();
        for (JsonNode c : root.path("release_dates").path("results")) {
            String country = string(c, "iso_3166_1");
            if (country == null || !country.matches("[A-Za-z]{2}")) {
                continue;
            }
            String best = null;
            for (JsonNode d : c.path("release_dates")) {
                String cert = string(d, "certification");
                if (cert != null && (best == null || d.path("type").asInt(0) == 3)) {
                    best = cert;
                }
            }
            if (best != null && best.length() <= 12) {
                ratings.put(country.toUpperCase(Locale.ROOT), best);
            }
        }
        JsonNode average = root.path("vote_average");
        JsonNode votes = root.path("vote_count");
        Score score = average.isNumber() && votes.isNumber() && votes.asInt() >= MIN_TMDB_VOTES && average.asDouble() > 0
                ? new Score(Math.round(average.asDouble() * 10) / 10.0, 10, votes.asInt(), "tmdb") : null;
        String imdb = string(root, "imdb_id");
        return new TmdbFilm(Map.copyOf(ratings), score, imdb != null && imdb.matches("tt\\d{1,12}") ? imdb : null);
    }

    private static final Pattern IGDB_SLUG = Pattern.compile("[a-z0-9-]{1,200}");

    /** An IGDB game's age ratings and Metacritic score, from the Wikidata item with IGDB's name (slug) for it (P5794). */
    private Screen igdbScreen(String id) throws Unavailable {
        String slug = string(igdbGames("fields slug; where id = " + id + ";").path(0), "slug");
        return slug == null || !IGDB_SLUG.matcher(slug).matches() ? Screen.NONE
                : wikidataScreen(sparql(screenQuery("?item wdt:P5794 \"" + slug + "\" .", "game")), "game");
    }

    /** Open Library readers' star rating (out of 5) for a work. */
    static Score openLibraryRating(JsonNode root) {
        JsonNode summary = root.path("summary");
        JsonNode average = summary.path("average");
        JsonNode count = summary.path("count");
        if (!average.isNumber() || !count.isNumber() || count.asInt() < MIN_OPEN_LIBRARY_VOTES || average.asDouble() <= 0) {
            return null;
        }
        return new Score(Math.round(average.asDouble() * 10) / 10.0, 5, count.asInt(), "openlibrary");
    }

    // ---------- answers ----------

    static List<Found> openLibrary(JsonNode root) {
        List<Found> out = new ArrayList<>();
        for (JsonNode d : root.path("docs")) {
            String key = string(d, "key");
            String title = string(d, "title");
            if (key == null || title == null) {
                continue;
            }
            List<String> authors = new ArrayList<>();
            for (JsonNode a : d.path("author_name")) {
                if (a.isString() && authors.size() < 2) {
                    authors.add(a.asString());
                }
            }
            JsonNode cover = d.path("cover_i");
            out.add(new Found("book", "openlibrary", key.replaceFirst("^/works/", ""), title, authors.isEmpty() ? null : String.join(", ", authors),
                    number(d, "first_publish_year"),
                    cover.isNumber() && cover.asLong() > 0 ? "https://covers.openlibrary.org/b/id/" + cover.asLong() + "-M.jpg" : null));
        }
        return out;
    }

    /** Series from a TVmaze search ({@code [{score, show}]}). */
    static List<Found> tvmaze(JsonNode root) {
        List<Found> out = new ArrayList<>();
        for (JsonNode r : root) {
            Found f = tvmazeShow(r.path("show"));
            if (f != null) {
                out.add(f);
            }
        }
        return out;
    }

    /** One TVmaze show: its name, who shows it (the network, else the streaming service), the year it began, its poster. */
    static Found tvmazeShow(JsonNode show) {
        JsonNode id = show.path("id");
        String name = string(show, "name");
        if (!id.isNumber() || name == null) {
            return null;
        }
        String byline = string(show.path("network"), "name");
        if (byline == null) {
            byline = string(show.path("webChannel"), "name");
        }
        String poster = string(show.path("image"), "medium");
        return new Found("series", "tvmaze", Long.toString(id.asLong()), name, byline, year(string(show, "premiered")),
                poster != null && poster.matches("https://static\\.tvmaze\\.com/[A-Za-z0-9/._-]+") ? poster : null);
    }

    /** Films from a TMDB search. TMDB's search doesn't say who directed them. */
    static List<Found> tmdb(JsonNode root) {
        List<Found> out = new ArrayList<>();
        for (JsonNode r : root.path("results")) {
            Found f = tmdbFound(r);
            if (f != null) {
                out.add(f);
            }
        }
        return out;
    }

    /** One TMDB film, from a search or its own page: "movie:603", its title, year and poster. */
    static Found tmdbFound(JsonNode film) {
        JsonNode id = film.path("id");
        String title = string(film, "title");
        if (!id.isNumber() || title == null) {
            return null;
        }
        String poster = string(film, "poster_path");
        return new Found("film", "tmdb", "movie:" + id.asLong(), title, null, year(string(film, "release_date")),
                poster != null && poster.matches("/[A-Za-z0-9._-]+") ? "https://image.tmdb.org/t/p/w342" + poster : null);
    }

    /** Games from IGDB: name, developer, the year first released, cover. */
    static List<Found> igdb(JsonNode root) {
        List<Found> out = new ArrayList<>();
        for (JsonNode g : root) {
            JsonNode id = g.path("id");
            String name = string(g, "name");
            if (!id.isNumber() || name == null) {
                continue;
            }
            String developer = null;
            for (JsonNode c : g.path("involved_companies")) {
                if (c.path("developer").asBoolean(false) && string(c.path("company"), "name") != null) {
                    developer = string(c.path("company"), "name");
                    break;
                }
            }
            JsonNode released = g.path("first_release_date");
            Integer year = released.isNumber() ? Instant.ofEpochSecond(released.asLong()).atZone(ZoneOffset.UTC).getYear() : null;
            String image = string(g.path("cover"), "image_id");
            out.add(new Found("game", "igdb", Long.toString(id.asLong()), name, developer, year,
                    image != null && image.matches("[A-Za-z0-9]+") ? "https://images.igdb.com/igdb/image/upload/t_cover_big/" + image + ".jpg" : null));
        }
        return out;
    }

    private static String string(JsonNode node, String field) {
        JsonNode v = node.path(field);
        if (!v.isString() || v.asString().isBlank()) {
            return null;
        }
        String s = v.asString().strip();
        return s.length() > 300 ? s.substring(0, 300) : s;
    }

    private static Integer number(JsonNode node, String field) {
        JsonNode v = node.path(field);
        return v.isNumber() && v.asInt() > 0 && v.asInt() <= 2100 ? v.asInt() : null;
    }

    private static final Pattern YEAR = Pattern.compile("^(\\d{4})");

    private static Integer year(String date) {
        if (date == null) {
            return null;
        }
        Matcher m = YEAR.matcher(date);
        return m.find() ? Integer.parseInt(m.group(1)) : null;
    }

    /** A SPARQL answer's value for {@code name}, or null. */
    private static String binding(JsonNode b, String name) {
        JsonNode v = b.path(name).path("value");
        return v.isString() && !v.asString().isBlank() ? v.asString().strip() : null;
    }

    // ---------- Wikidata (films, games, albums, songs) ----------

    /**
     * How each kind is found on Wikidata: what its description says ("1972 film directed by…", "2022 video game
     * developed by…", "1969 studio album by the Beatles", "2003 song by OutKast"), what it mustn't say, who its byline is
     * (director P57, developer P178, performer P175), where a free poster is (films only, P3383: game boxes and album
     * covers on Commons are almost never free), and the id that marks it as one (TMDB film P4947, IGDB P5794,
     * MusicBrainz release group P436); without that id it needs a byline and a date.
     */
    enum WikiKind {
        FILM("film", "\\b(film|movie)\\b", "\\bfilm (series|director|producer|actor|actress|festival|studio|company|franchise|score|award|critic"
                + "|editor|composer|character)|soundtrack|novel|\\bcharacter\\b|\\bvideo game\\b", "P57", "P3383", "P4947"),
        GAME("game", "\\bvideo game\\b", "\\b(bundle|edition|universe|setting|board game|card game|franchise|series|character|soundtrack"
                + "|engine|tournament|company|developer|publisher)\\b", "P178", null, "P5794"),
        ALBUM("album", "\\b(album|EP|mixtape)\\b", "\\b(discography|series|tour|song|single|video|film)\\b", "P175", null, "P436"),
        SONG("song", "\\b(song|single)\\b", "\\b(album|discography|series|tour|contest|festival|award|music video)\\b", "P175", null, "P436");

        final String kind;
        final Pattern is;
        final Pattern isNot;
        final String byline;
        final String poster;
        final String mark;

        WikiKind(String kind, String is, String isNot, String byline, String poster, String mark) {
            this.kind = kind;
            this.is = Pattern.compile(is, Pattern.CASE_INSENSITIVE);
            this.isNot = Pattern.compile(isNot, Pattern.CASE_INSENSITIVE);
            this.byline = byline;
            this.poster = poster;
            this.mark = mark;
        }

        static WikiKind of(String kind) {
            for (WikiKind k : values()) {
                if (k.kind.equals(kind)) {
                    return k;
                }
            }
            throw new IllegalArgumentException(kind);
        }
    }

    static final int CANDIDATES = 15;

    /**
     * What a Wikidata label search found that its description says is this kind, in its order: {id, label, description}. Wikidata's
     * own ranking puts the best-known first; its full-text search with a type filter doesn't (owner 2026-12-12 tests:
     * The Godfather came fifth).
     */
    static List<String[]> candidates(JsonNode search, WikiKind k) {
        List<String[]> out = new ArrayList<>();
        for (JsonNode r : search.path("search")) {
            String id = string(r, "id");
            String label = string(r, "label");
            String description = string(r, "description");
            if (id == null || label == null || description == null || !id.matches("Q\\d{1,12}") || !k.is.matcher(description).find()
                    || k.isNot.matcher(description).find()) {
                continue;
            }
            out.add(new String[] {id, label, description});
            if (out.size() == CANDIDATES) {
                break;
            }
        }
        return out;
    }

    /** An entry's details from Wikidata: its label, year, byline names, free poster (a Commons file name) and whether it's one. */
    record Details(String label, Integer year, List<String> names, String poster, boolean isOne) {}

    /**
     * A SPARQL query for each item's marking id, dates, byline names, poster (films) and label, one fact a row: a UNION,
     * not OPTIONALs side by side, whose rows multiply (Minecraft's dozens of release dates times its developers ran
     * past the time limit, 2026-12-12).
     */
    static String detailsQuery(List<String> ids, WikiKind k) {
        StringBuilder values = new StringBuilder();
        for (String id : ids) {
            values.append("wd:").append(id).append(' ');
        }
        return "SELECT ?item ?mark ?date ?by ?byName ?poster ?label WHERE { VALUES ?item { " + values + "}"
                + " { ?item wdt:" + k.mark + " ?mark } UNION { ?item wdt:P577 ?date }"
                + " UNION { ?item wdt:" + k.byline + " ?by . ?by rdfs:label ?byName FILTER(LANG(?byName) IN (\"en\", \"mul\")) }"
                + (k.poster == null ? "" : " UNION { ?item wdt:" + k.poster + " ?poster }")
                + " UNION { ?item rdfs:label ?label FILTER(LANG(?label) IN (\"en\", \"mul\")) } }";
    }

    /**
     * Each item's details from {@link #detailsQuery}'s answer, by id. An item is one when it has the kind's marking id,
     * or both a byline and a date (a film series or a festival has neither). Names in English come before "mul" ones.
     */
    static Map<String, Details> details(JsonNode root) {
        Map<String, String[]> labels = new HashMap<>();
        Map<String, Integer> years = new HashMap<>();
        Map<String, Map<String, String[]>> names = new HashMap<>();
        Map<String, String> posters = new HashMap<>();
        Set<String> marked = new HashSet<>();
        Set<String> seen = new LinkedHashSet<>();
        for (JsonNode b : root.path("results").path("bindings")) {
            String item = binding(b, "item");
            if (item == null) {
                continue;
            }
            String id = item.substring(item.lastIndexOf('/') + 1);
            if (!id.matches("Q\\d{1,12}")) {
                continue;
            }
            seen.add(id);
            if (binding(b, "mark") != null) {
                marked.add(id);
            }
            Integer y = year(binding(b, "date"));
            if (y != null && y > 1870 && y <= 2100) {
                years.merge(id, y, (a, c) -> Math.min(a, c));
            }
            preferEnglish(labels, id, b, "label");
            String by = binding(b, "by");
            if (by != null && binding(b, "byName") != null) {
                preferEnglish(names.computeIfAbsent(id, x -> new LinkedHashMap<>()), by, b, "byName");
            }
            String poster = binding(b, "poster");
            if (poster != null && poster.contains("/Special:FilePath/")) {
                String file = URLDecoder.decode(poster.substring(poster.lastIndexOf('/') + 1), StandardCharsets.UTF_8);
                posters.merge(id, file, (a, c) -> a.compareTo(c) <= 0 ? a : c);
            }
        }
        Map<String, Details> out = new HashMap<>();
        for (String id : seen) {
            List<String> list = new ArrayList<>();
            names.getOrDefault(id, Map.of()).values().forEach(n -> {
                if (!list.contains(n[0])) {
                    list.add(n[0]);
                }
            });
            list.sort(null); // the query's order isn't steady; A to Z is
            String[] label = labels.get(id);
            out.put(id, new Details(label == null ? null : label[0], years.get(id), List.copyOf(list), posters.get(id),
                    marked.contains(id) || (!list.isEmpty() && years.containsKey(id))));
        }
        return out;
    }

    /** Keeps {name, language} under {@code key}: an English name replaces a "mul" one, never the other way. */
    private static void preferEnglish(Map<String, String[]> into, String key, JsonNode b, String field) {
        String name = binding(b, field);
        if (name == null) {
            return;
        }
        String lang = b.path(field).path("xml:lang").asString("");
        String[] had = into.get(key);
        if (had == null || (!had[1].equals("en") && lang.equals("en"))) {
            into.put(key, new String[] {name.length() > 300 ? name.substring(0, 300) : name, lang});
        }
    }

    /** A Commons file as a 400 px wide image. */
    private static String commonsImage(String file) {
        return "https://commons.wikimedia.org/wiki/Special:FilePath/" + URLEncoder.encode(file.replace(' ', '_'), StandardCharsets.UTF_8)
                .replace("+", "%20") + "?width=400";
    }

    /**
     * A Found entry: "film:Q…" (and so on), titled as the search named it (else Wikidata's label), by up to two names,
     * with its poster only when its credit is known.
     */
    static Found found(WikiKind k, String id, String title, Details d, Map<String, String> credits) {
        String byline = d.names().isEmpty() ? null : String.join(", ", d.names().subList(0, Math.min(2, d.names().size())));
        String credit = d.poster() == null ? null : credits.get(d.poster());
        return new Found(k.kind, "wikidata", k.kind + ":" + id, title, byline, d.year(), credit == null ? null : commonsImage(d.poster()), credit);
    }

    /** A search's entries, and whether they're complete (else they came from Wikidata's descriptions alone). */
    record Works(List<Found> found, boolean complete) {}

    /** How long a search waits for the Query Service's details before using the descriptions instead. */
    static final Duration DETAILS_WAIT = Duration.ofSeconds(4);

    /**
     * Entries for {@code q}: a label search, then one query for the candidates' details, then any posters' credits. The
     * Query Service is often slow or down (2026-12-12: the same query took 0.7 s, then 14 s, then failed), while the
     * label search is quick, so when the details don't come within {@link #DETAILS_WAIT} the entries are made from the
     * descriptions ("1972 film directed by Francis Ford Coppola"), without a poster.
     */
    private Works wikidataWorks(WikiKind k, String q) throws Unavailable {
        List<String[]> found = candidates(get(props.wikidataUrl() + "/w/api.php?action=wbsearchentities&format=json&type=item"
                + "&language=en&uselang=en&limit=50&search=" + enc(q), null), k);
        if (found.isEmpty()) {
            return new Works(List.of(), true);
        }
        Map<String, Details> details;
        try {
            details = details(sparql(detailsQuery(found.stream().map(c -> c[0]).toList(), k), DETAILS_WAIT));
        } catch (Unavailable e) {
            details = Map.of();
        }
        if (details.isEmpty()) { // every asked item has a row, so none is a hiccup (seen 2026-12-12)
            // Those with a year and a byline first, as the details would have kept (the 1972 Godfather, not a 1911 one).
            List<Found> described = found.stream().map(c -> fromDescription(k, c[0], c[1], c[2])).toList();
            List<Found> out = new ArrayList<>(described.stream().filter(f -> f.year() != null && f.byline() != null).toList());
            described.stream().filter(f -> !out.contains(f)).forEach(out::add);
            return new Works(out, false);
        }
        Map<String, String> credits;
        try {
            credits = posterCredits(details.values());
        } catch (Unavailable e) {
            credits = Map.of(); // no credit, no poster
        }
        List<Found> out = new ArrayList<>();
        for (String[] c : found) {
            Details d = details.get(c[0]);
            if (d != null && d.isOne()) {
                out.add(found(k, c[0], c[1], d, credits));
            }
        }
        return new Works(out, true);
    }

    private static final Pattern DESCRIBED_YEAR = Pattern.compile("^(\\d{4})\\b");
    private static final Pattern DESCRIBED_BY = Pattern.compile("\\bby ([^(),;]{1,120})");

    /** An entry from its search result alone: the year its description starts with and the name after its first "by". */
    static Found fromDescription(WikiKind k, String id, String label, String description) {
        Matcher year = DESCRIBED_YEAR.matcher(description);
        Integer y = year.find() ? Integer.valueOf(year.group(1)) : null;
        Matcher by = DESCRIBED_BY.matcher(description.strip());
        String byline = null;
        if (by.find()) {
            String name = by.group(1).strip();
            byline = name.isEmpty() ? null : Character.toUpperCase(name.charAt(0)) + name.substring(1);
        }
        return new Found(k.kind, "wikidata", k.kind + ":" + id, label, byline, y != null && y > 1870 && y <= 2100 ? y : null, null, null);
    }

    /** The credits of the entries' Commons posters, by file name (none asked when there are none, as usual). */
    private Map<String, String> posterCredits(Collection<Details> entries) throws Unavailable {
        List<String> files = entries.stream().map(Details::poster).filter(Objects::nonNull).distinct().toList();
        return files.isEmpty() ? Map.of() : commonsCredits(get(props.commonsUrl() + "/w/api.php?action=query&format=json&prop=imageinfo"
                + "&iiprop=extmetadata&titles=" + enc(files.stream().map(f -> "File:" + f).collect(Collectors.joining("|"))), null));
    }

    // ---------- Wikidata (things) ----------

    /** The items a Wikidata search found (ids like Q123), in its order. */
    static List<String> wikidataIds(JsonNode root) {
        List<String> out = new ArrayList<>();
        for (JsonNode r : root.path("search")) {
            String id = string(r, "id");
            if (id != null && id.matches("Q\\d{1,12}") && string(r, "label") != null) {
                out.add(id);
            }
        }
        return out;
    }

    /** Each item's photo on Wikimedia Commons (its first "image", P18), by item id. */
    static Map<String, String> wikidataImages(JsonNode root) {
        Map<String, String> out = new LinkedHashMap<>();
        root.path("entities").properties().forEach(e -> {
            String file = string(e.getValue().path("claims").path("P18").path(0).path("mainsnak").path("datavalue"), "value");
            if (file != null) {
                out.put(e.getKey(), file);
            }
        });
        return out;
    }

    /** "Photo: Jane Doe, CC BY-SA 4.0 (Wikimedia Commons)" for each file, from Commons' own record of it. */
    static Map<String, String> commonsCredits(JsonNode root) {
        Map<String, String> out = new HashMap<>();
        for (JsonNode page : root.path("query").path("pages")) {
            String title = string(page, "title");
            if (title == null || !title.startsWith("File:")) {
                continue;
            }
            JsonNode meta = page.path("imageinfo").path(0).path("extmetadata");
            String artist = string(meta.path("Artist"), "value");
            String who = artist == null ? null : Jsoup.parse(artist).text().strip();
            String licence = string(meta.path("LicenseShortName"), "value");
            String credit = "Photo: " + (who == null || who.isEmpty() ? "unknown" : who) + (licence == null ? "" : ", " + licence)
                    + " (Wikimedia Commons)";
            out.put(title.substring("File:".length()), credit.length() > 300 ? credit.substring(0, 300) : credit);
        }
        return out;
    }

    /** Things from a Wikidata search, each with its Commons photo (as a 400 px wide image) and that photo's credit. */
    static List<Found> wikidata(JsonNode search, Map<String, String> files, Map<String, String> credits) {
        List<Found> out = new ArrayList<>();
        for (JsonNode r : search.path("search")) {
            String id = string(r, "id");
            String label = string(r, "label");
            if (id == null || label == null || !id.matches("Q\\d{1,12}")) {
                continue;
            }
            String file = files.get(id);
            out.add(new Found("thing", "wikidata", id, label, string(r, "description"), null, file == null ? null : commonsImage(file),
                    file == null ? null : credits.get(file)));
        }
        return out;
    }

    /** A Wikidata search, then the items' photos, then those photos' credits: three requests, kept a day like any search. */
    private List<Found> wikidataSearch(String q) throws Unavailable {
        JsonNode search = get(props.wikidataUrl() + "/w/api.php?action=wbsearchentities&format=json&type=item&language=en&uselang=en&limit="
                + MAX_RESULTS + "&search=" + enc(q), null);
        List<String> ids = wikidataIds(search);
        if (ids.isEmpty()) {
            return List.of();
        }
        Map<String, String> files = wikidataImages(get(props.wikidataUrl() + "/w/api.php?action=wbgetentities&format=json&props=claims&ids="
                + enc(String.join("|", ids)), null));
        Map<String, String> credits = files.isEmpty() ? Map.of()
                : commonsCredits(get(props.commonsUrl() + "/w/api.php?action=query&format=json&prop=imageinfo&iiprop=extmetadata&titles="
                        + enc(files.values().stream().distinct().map(f -> "File:" + f).collect(Collectors.joining("|"))), null));
        return wikidata(search, files, credits);
    }

    // ---------- back to TMDB and IGDB (owner 2026-12-26) ----------

    /**
     * Where Wikidata's films and games are on TMDB and IGDB, by "source:sourceId": by the id Wikidata records (P4947,
     * P5794), else by title when the year agrees. Only those found are in it, and only of a kind whose catalogue has a
     * key; the rest stay as they are. Used only by {@link ShelfCatalogMove}.
     */
    Map<String, Found> returned(Collection<Old> olds) throws Unavailable {
        Map<String, Found> out = new HashMap<>();
        for (WikiKind k : List.of(WikiKind.FILM, WikiKind.GAME)) {
            if (!(k == WikiKind.FILM ? props.tmdb() : props.igdb())) {
                continue;
            }
            List<Old> mine = olds.stream().filter(o -> k.kind.equals(kindOf(o.source(), o.sourceId()))).toList();
            for (int i = 0; i < mine.size(); i += 50) {
                List<Old> chunk = mine.subList(i, Math.min(mine.size(), i + 50));
                Map<String, String> ids = marks(sparql(marksQuery(chunk.stream().map(o -> qid(o.sourceId())).distinct().toList(), k)));
                for (Old o : chunk) {
                    String id = ids.get(qid(o.sourceId()));
                    try {
                        Optional<Found> f = id == null ? Optional.empty() : byMark(k, id);
                        if (f.isEmpty()) {
                            f = withCover(o);
                        }
                        f.ifPresent(x -> out.put(o.source() + ":" + o.sourceId(), x));
                    } catch (Unavailable e) {
                        // left out: tried again next time
                    }
                }
            }
        }
        return out;
    }

    private static String qid(String sourceId) {
        return sourceId.substring(sourceId.indexOf(':') + 1);
    }

    /** A SPARQL query for these items' TMDB or IGDB ids. */
    static String marksQuery(List<String> qids, WikiKind k) {
        return "SELECT ?item ?mark WHERE { VALUES ?item { " + qids.stream().map(q -> "wd:" + q).collect(Collectors.joining(" "))
                + " } ?item wdt:" + k.mark + " ?mark }";
    }

    /** Wikidata id → TMDB or IGDB id, from {@link #marksQuery}'s answer. */
    static Map<String, String> marks(JsonNode root) {
        Map<String, String> out = new HashMap<>();
        for (JsonNode b : root.path("results").path("bindings")) {
            String item = binding(b, "item");
            String mark = binding(b, "mark");
            if (item != null && mark != null) {
                out.putIfAbsent(item.substring(item.lastIndexOf('/') + 1), mark);
            }
        }
        return out;
    }

    private Optional<Found> byMark(WikiKind k, String id) throws Unavailable {
        pause();
        if (k == WikiKind.FILM) {
            return id.matches("\\d{1,12}") ? Optional.ofNullable(tmdbFound(get(props.tmdbUrl() + "/3/movie/" + id, tmdbAuth()))) : Optional.empty();
        }
        return IGDB_SLUG.matcher(id).matches()
                ? igdb(igdbGames(IGDB_FIELDS + "where slug = \"" + id + "\"; limit 1;")).stream().findFirst() : Optional.empty();
    }

    /**
     * A film or game found on TMDB or IGDB by its title: the first with the same title and the same year, a cover, and
     * the same developer when both say. Without a year nothing is taken: too many share a title.
     */
    Optional<Found> withCover(Old o) throws Unavailable {
        boolean film = o.kind().equals("film");
        if (o.title() == null || o.title().isBlank() || o.year() == null || !(film ? props.tmdb() : o.kind().equals("game") && props.igdb())) {
            return Optional.empty();
        }
        pause();
        String q = o.title().length() > 100 ? o.title().substring(0, 100) : o.title();
        return (film ? tmdb(tmdbSearch(q)) : igdb(igdbGames(igdbBody(q)))).stream()
                .filter(f -> f.cover() != null && f.year() != null
                        && sameWork(f.byline() == null ? new Old(null, null, o.kind(), o.title(), null, o.year()) : o, f))
                .findFirst();
    }

    // ---------- leaving TMDB, IGDB and MusicBrainz (owner 2026-12-12) ----------

    /** A Shelf entry from a catalogue Circlo no longer uses, as it's stored: where to find it again. */
    record Old(String source, String sourceId, String kind, String title, String byline, Integer year) {}

    /**
     * Where old catalogue entries are now, by "source:sourceId". Found by their old id on Wikidata where it records it:
     * a TMDB film (P4947) or series (P4983, then to TVmaze by its TVmaze id P8600 or IMDb id), a MusicBrainz album or
     * single (release group, P436). Songs (MusicBrainz recordings) and IGDB games (Wikidata keeps IGDB's names, not its
     * numbers) are looked up by title, and taken only when the year (and the byline, when there is one) agree. An empty
     * answer means the free catalogues don't have it; one left out couldn't be looked up now (try again later). Used
     * only by {@link ShelfCatalogMove}.
     */
    Map<String, Optional<Found>> moved(Collection<Old> olds) throws Unavailable {
        Map<String, Optional<Found>> out = new HashMap<>();
        List<Old> byId = new ArrayList<>();
        List<Old> byTitle = new ArrayList<>();
        for (Old o : olds) {
            String key = o.source() + ":" + o.sourceId();
            if (o.sourceId() == null) {
                out.put(key, Optional.empty());
            } else if (o.source().equals("tmdb") && o.sourceId().matches("(movie|tv):\\d{1,12}")) {
                byId.add(o);
            } else if (o.source().equals("musicbrainz") && o.sourceId().matches("[0-9a-f-]{36}")) {
                byId.add(o);
            } else if ((o.source().equals("musicbrainz") && o.sourceId().matches("recording:[0-9a-f-]{36}")) || o.source().equals("igdb")) {
                byTitle.add(o);
            } else {
                out.put(key, Optional.empty());
            }
        }
        for (int i = 0; i < byId.size(); i += 50) {
            List<Old> chunk = byId.subList(i, Math.min(byId.size(), i + 50));
            Map<String, String[]> where = oldMatches(sparql(oldQuery(chunk)));
            Map<WikiKind, List<String>> wanted = new HashMap<>();
            for (Old o : chunk) {
                String[] w = where.get(o.source() + ":" + o.sourceId());
                if (w != null && !o.sourceId().startsWith("tv:")) {
                    wanted.computeIfAbsent(WikiKind.of(o.kind()), x -> new ArrayList<>()).add(w[0]);
                }
            }
            Map<String, Details> details = new HashMap<>();
            for (Map.Entry<WikiKind, List<String>> e : wanted.entrySet()) {
                details.putAll(details(sparql(detailsQuery(e.getValue().stream().distinct().toList(), e.getKey()))));
            }
            Map<String, String> credits = posterCredits(details.values());
            for (Old o : chunk) {
                String key = o.source() + ":" + o.sourceId();
                String[] w = where.get(key);
                if (w == null) {
                    if (o.source().equals("musicbrainz")) {
                        byTitle.add(o); // not recorded by its id: try its title
                    } else {
                        out.put(key, Optional.empty());
                    }
                } else if (o.sourceId().startsWith("tv:")) {
                    try {
                        out.put(key, tvmazeFor(w[1], w[2]));
                    } catch (Unavailable e) {
                        // left out: tried again next time
                    }
                } else {
                    Details d = details.get(w[0]);
                    out.put(key, d == null || d.label() == null ? Optional.empty()
                            : Optional.of(found(WikiKind.of(o.kind()), w[0], d.label(), d, credits)));
                }
            }
        }
        for (Old o : byTitle) {
            try {
                out.put(o.source() + ":" + o.sourceId(), byTitle(o));
            } catch (Unavailable e) {
                // left out: tried again next time
            }
        }
        return out;
    }

    /** A SPARQL query for the Wikidata items with these old ids: TMDB films and series (with TVmaze and IMDb ids), MusicBrainz release groups. */
    static String oldQuery(List<Old> olds) {
        StringBuilder movies = new StringBuilder();
        StringBuilder tv = new StringBuilder();
        StringBuilder groups = new StringBuilder();
        for (Old o : olds) {
            String id = o.sourceId().substring(o.sourceId().indexOf(':') + 1);
            (o.source().equals("musicbrainz") ? groups : o.sourceId().startsWith("movie:") ? movies : tv).append('"').append(id).append("\" ");
        }
        return "SELECT ?kind ?old ?item ?tvmaze ?imdb WHERE {"
                + " { VALUES ?old { " + movies + "} ?item wdt:P4947 ?old . BIND(\"tmdb:movie\" AS ?kind) }"
                + " UNION { VALUES ?old { " + tv + "} ?item wdt:P4983 ?old . BIND(\"tmdb:tv\" AS ?kind)"
                + " OPTIONAL { ?item wdt:P8600 ?tvmaze } OPTIONAL { ?item wdt:P345 ?imdb } }"
                + " UNION { VALUES ?old { " + groups + "} ?item wdt:P436 ?old . BIND(\"musicbrainz\" AS ?kind) } }";
    }

    /** "tmdb:movie:603" → {Wikidata id, TVmaze id or null, IMDb id or null}, from {@link #oldQuery}'s answer. */
    static Map<String, String[]> oldMatches(JsonNode root) {
        Map<String, String[]> out = new HashMap<>();
        for (JsonNode b : root.path("results").path("bindings")) {
            String kind = binding(b, "kind");
            String old = binding(b, "old");
            String item = binding(b, "item");
            if (kind == null || old == null || item == null) {
                continue;
            }
            String id = item.substring(item.lastIndexOf('/') + 1);
            String tvmaze = binding(b, "tvmaze");
            String imdb = binding(b, "imdb");
            if (id.matches("Q\\d{1,12}")) {
                out.putIfAbsent(kind + ":" + old, new String[] {id, tvmaze != null && tvmaze.matches("\\d{1,12}") ? tvmaze : null,
                        imdb != null && imdb.matches("tt\\d{1,12}") ? imdb : null});
            }
        }
        return out;
    }

    /** An old entry found again by its title: the first of its kind whose year (and byline, when it has one) agree. */
    private Optional<Found> byTitle(Old o) throws Unavailable {
        if (o.title() == null || o.title().isBlank()) {
            return Optional.empty();
        }
        pause();
        WikiKind k = WikiKind.of(o.kind());
        Works w = wikidataWorks(k, o.title().length() > 100 ? o.title().substring(0, 100) : o.title());
        if (!w.complete()) {
            throw new Unavailable(); // only the descriptions: tried again next time, for the full details
        }
        return w.found().stream().filter(f -> sameWork(o, f)).findFirst();
    }

    /** Whether a found entry is the old one: the same title, the same year when both have one, the same byline when the old one has one. */
    static boolean sameWork(Old o, Found f) {
        if (!plain(o.title()).equals(plain(f.title()))) {
            return false;
        }
        if (o.year() != null && f.year() != null && !o.year().equals(f.year())) {
            return false;
        }
        if (o.byline() == null || o.byline().isBlank()) {
            return true;
        }
        if (f.byline() == null) {
            return false;
        }
        String had = plain(o.byline());
        String now = plain(f.byline());
        return had.contains(now) || now.contains(had);
    }

    /** Letters and digits only, in lower case, for comparing titles and names. */
    private static String plain(String s) {
        return s == null ? "" : s.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]", "");
    }

    /** The TVmaze show with this TVmaze id, else this IMDb id (TVmaze answers that with a redirect to the show). */
    private Optional<Found> tvmazeFor(String tvmazeId, String imdb) throws Unavailable {
        String id = tvmazeId;
        if (id == null && imdb != null) {
            id = tvmazeIdFor(imdb);
        }
        if (id == null) {
            return Optional.empty();
        }
        pause();
        return Optional.ofNullable(tvmazeShow(get(props.tvmazeUrl() + "/shows/" + id, null)));
    }

    private String tvmazeIdFor(String imdb) throws Unavailable {
        pause();
        HttpRequest request = HttpRequest.newBuilder(URI.create(props.tvmazeUrl() + "/lookup/shows?imdb=" + enc(imdb))).timeout(TIMEOUT)
                .header("User-Agent", USER_AGENT).GET().build();
        try {
            HttpResponse<Void> res = http.send(request, HttpResponse.BodyHandlers.discarding());
            if (res.statusCode() == 404) {
                return null;
            }
            Matcher m = Pattern.compile("/shows/(\\d{1,12})$").matcher(res.headers().firstValue("Location").orElse(""));
            if (res.statusCode() / 100 != 3 || !m.find()) {
                throw new Unavailable();
            }
            return m.group(1);
        } catch (IOException | IllegalArgumentException e) {
            throw new Unavailable();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Unavailable();
        }
    }

    /** Moving old entries asks one catalogue after another; this keeps it well inside TVmaze's 20 in 10 seconds and Wikidata's manners. */
    private static void pause() throws Unavailable {
        try {
            Thread.sleep(600);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Unavailable();
        }
    }

    // ---------- fetching ----------

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }

    private static final String IGDB_FIELDS = "fields name,first_release_date,cover.image_id,involved_companies.company.name,"
            + "involved_companies.developer; ";

    /** An IGDB search: the words inside quotes, with quotes and backslashes taken out so they can't end the string. */
    static String igdbBody(String q) {
        return "search \"" + q.replace("\"", "").replace("\\", "").strip() + "\"; " + IGDB_FIELDS + "where version_parent = null; limit "
                + MAX_RESULTS + ";";
    }

    private JsonNode igdbGames(String body) throws Unavailable {
        HttpRequest request = HttpRequest.newBuilder(URI.create(props.igdbUrl() + "/v4/games")).timeout(TIMEOUT)
                .header("User-Agent", USER_AGENT).header("Accept", "application/json").header("Client-ID", props.igdbClientId())
                .header("Authorization", "Bearer " + twitchToken()).POST(HttpRequest.BodyPublishers.ofString(body)).build();
        return send(request);
    }

    /** IGDB's access token from Twitch (client credentials), kept until shortly before it expires. */
    private synchronized String twitchToken() throws Unavailable {
        if (twitchToken != null && Instant.now().isBefore(twitchExpires)) {
            return twitchToken;
        }
        HttpRequest request = HttpRequest.newBuilder(URI.create(props.twitchUrl() + "/oauth2/token?client_id=" + enc(props.igdbClientId())
                + "&client_secret=" + enc(props.igdbClientSecret()) + "&grant_type=client_credentials")).timeout(TIMEOUT)
                .header("User-Agent", USER_AGENT).POST(HttpRequest.BodyPublishers.noBody()).build();
        JsonNode res = send(request);
        String token = string(res, "access_token");
        if (token == null) {
            throw new Unavailable();
        }
        long seconds = res.path("expires_in").isNumber() ? res.path("expires_in").asLong() : 3600;
        twitchToken = token;
        twitchExpires = Instant.now().plusSeconds(Math.max(60, seconds - 600));
        return token;
    }

    private JsonNode tmdbSearch(String q) throws Unavailable {
        return get(props.tmdbUrl() + "/3/search/movie?include_adult=false&page=1&query=" + enc(q), tmdbAuth());
    }

    private String[] tmdbAuth() {
        return new String[] {"Authorization", "Bearer " + props.tmdbToken()};
    }

    /** A catalogue that couldn't be asked or didn't answer properly. */
    static final class Unavailable extends Exception {
        Unavailable() {
            super("unavailable", null, false, false);
        }
    }

    /**
     * A question to the Wikidata Query Service. Every query is built here from fixed text and checked ids, never from
     * what someone typed.
     */
    private JsonNode sparql(String query) throws Unavailable {
        return sparql(query, TIMEOUT);
    }

    private JsonNode sparql(String query, Duration wait) throws Unavailable {
        return get(props.wikidataQueryUrl() + "/sparql?format=json&query=" + enc(query), null, wait);
    }

    private JsonNode get(String url, String[] headers) throws Unavailable {
        return get(url, headers, TIMEOUT);
    }

    private JsonNode get(String url, String[] headers, Duration wait) throws Unavailable {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url)).timeout(wait).header("User-Agent", USER_AGENT)
                .header("Accept", "application/json").GET();
        if (headers != null) {
            b.header(headers[0], headers[1]);
        }
        return send(b.build());
    }

    private JsonNode send(HttpRequest request) throws Unavailable {
        try {
            HttpResponse<java.io.InputStream> res = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
            try (java.io.InputStream in = res.body()) {
                // Read at most 4 MB (security audit 2026-12-03: not the whole answer first).
                byte[] body = res.statusCode() == 200 ? in.readNBytes(4 * 1024 * 1024 + 1) : new byte[0];
                if (res.statusCode() != 200 || body.length > 4 * 1024 * 1024) {
                    throw new Unavailable();
                }
                return JSON.readTree(body);
            }
        } catch (IOException | JacksonException | IllegalArgumentException e) {
            throw new Unavailable();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Unavailable();
        }
    }
}
