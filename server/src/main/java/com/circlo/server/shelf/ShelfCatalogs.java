package com.circlo.server.shelf;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.jsoup.Jsoup;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Searches the catalogues Shelf uses (owner decisions 2026-11-30): Open Library for books, Wikidata for films (owner
 * 2026-12-12, replacing TMDB, whose terms need a paid licence once Circlo earns anything; CC0, posters from Wikimedia
 * Commons where there's a free one), TVmaze for series (same day; CC BY-SA, credited in Settings → About),
 * MusicBrainz for albums and songs (covers from the Cover Art Archive), IGDB for games, and Wikidata for things (photos
 * from Wikimedia Commons, with their credit). Circlo's server asks, never the phone,
 * with a user agent that says nothing about who asked, so the catalogues never learn who searches for what; queries
 * are never logged. Answers are kept for a day and shared by everyone, which also keeps Circlo well inside each
 * catalogue's limits (MusicBrainz: one request a second). What was answered is remembered for a day so adding an entry
 * takes its title and cover from the catalogue, not from the app.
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

    /** {@code searchable}: false when this kind's catalogue has no key or didn't answer (add by name instead). */
    public record Search(boolean searchable, List<Found> results) {}

    /**
     * What people want to know before picking something up (owner 2026-12-02): a film's or series' age rating in my
     * country (US when mine has none; {@code ratingCountry} says whose), how much people liked it, and whether an album
     * or song is explicit. Any of them null when the catalogue doesn't say. {@code score} is a book's readers' rating
     * only; films' and series' scores are in {@code scores} (owner 2026-12-12: IMDb, Rotten Tomatoes, else TVmaze), which
     * apps from before 1.5 don't read, so they never label one as another's.
     */
    public record Facts(String ageRating, String ratingCountry, Score score, Boolean explicit, List<Score> scores) {
        static final Facts NONE = new Facts(null, null, null, null, List.of());
    }

    /**
     * A rating: {@code value} out of {@code outOf} from {@code votes} people or reviews (0 when the catalogue doesn't
     * say), on {@code source}: openlibrary (readers), imdb (users), rottentomatoes (the share of critics' reviews that
     * are positive, out of 100), tvmaze (users).
     */
    public record Score(double value, int outOf, int votes, String source) {}

    /** A film's or series' age ratings by country (ISO 3166-1, upper case), and its review scores. */
    record Screen(Map<String, String> ratings, List<Score> scores) {
        static final Screen NONE = new Screen(Map.of(), List.of());
    }

    /** Fewer votes or reviews than this say little: no score is shown. */
    static final int MIN_OPEN_LIBRARY_VOTES = 3;
    static final int MIN_IMDB_VOTES = 10;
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
    /** One MusicBrainz request at a time; waiting for a turn gives up after {@link #TURN_WAIT_MS} (security audit 2026-12-03). */
    private final java.util.concurrent.locks.ReentrantLock musicBrainzTurn = new java.util.concurrent.locks.ReentrantLock(true);
    static final long TURN_WAIT_MS = 3000;
    private long musicBrainzLast;
    private volatile String twitchToken;
    private volatile Instant twitchExpires = Instant.EPOCH;

    public ShelfCatalogs(ShelfProperties props) {
        this.props = props;
    }

    /** Whether this kind can be searched at all (its catalogue needs no key, or has one). */
    public boolean searchable(String kind) {
        return switch (kind) {
            case "game" -> !props.igdbClientId().isEmpty() && !props.igdbClientSecret().isEmpty();
            // Bookmarks are links, not catalogue entries.
            case "bookmark" -> false;
            default -> true;
        };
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
        try {
            found = switch (kind) {
                case "book" -> openLibrary(get(props.openLibraryUrl() + "/search.json?q=" + enc(q)
                        + "&fields=key,title,author_name,first_publish_year,cover_i&limit=" + MAX_RESULTS, null));
                case "film" -> wikidataFilms(q);
                case "series" -> tvmaze(get(props.tvmazeUrl() + "/search/shows?q=" + enc(q), null));
                case "album" -> musicBrainz(musicBrainzGet(props.musicBrainzUrl() + "/ws/2/release-group?fmt=json&limit=" + MAX_RESULTS
                        + "&query=" + enc(musicBrainzQuery(q))));
                // A song is recorded many times (live, remasters, compilations): ask for more and keep one of each.
                case "song" -> musicBrainzSongs(musicBrainzGet(props.musicBrainzUrl() + "/ws/2/recording?fmt=json&limit=50&query="
                        + enc(songQuery(q))));
                case "game" -> igdb(igdbSearch(q));
                case "thing" -> wikidataSearch(q);
                default -> throw new IllegalArgumentException(kind);
            };
        } catch (Unavailable e) {
            return new Search(false, List.of()); // not kept: the next search tries again
        }
        Search result = new Search(true, found.stream().limit(MAX_RESULTS).toList());
        searches.put(key, result);
        result.results().forEach(f -> answered.put(f.source() + ":" + f.sourceId(), f));
        return result;
    }

    /** An entry this server handed out in the last day, as the catalogue described it. */
    public Optional<Found> remembered(String source, String sourceId) {
        return Optional.ofNullable(answered.getIfPresent(source + ":" + sourceId));
    }

    /** The kind a catalogue entry is, or null when the source or id isn't one Shelf uses. */
    public static String kindOf(String source, String sourceId) {
        if (source == null || sourceId == null) {
            return null;
        }
        return switch (source) {
            case "openlibrary" -> "book";
            case "musicbrainz" -> sourceId.startsWith("recording:") ? "song" : "album";
            case "igdb" -> "game";
            // A film is "film:Q…", so it can't be mistaken for a thing. TMDB entries (until 2026-12-12) are none of these:
            // ShelfTmdbMove moves them to these catalogues.
            case "wikidata" -> sourceId.matches("Q\\d{1,12}") ? "thing" : sourceId.matches("film:Q\\d{1,12}") ? "film" : null;
            case "tvmaze" -> sourceId.matches("\\d{1,12}") ? "series" : null;
            default -> null;
        };
    }

    /**
     * Facts about a catalogue entry for someone in {@code country} (two letters, or null). Albums and songs are looked up
     * on Deezer by {@code title} and {@code byline}, as MusicBrainz doesn't say whether they're explicit. Films' and
     * series' age ratings and review scores come from Wikidata (a series found by the IMDb id TVmaze gives). Every
     * catalogue is asked by the server; my country never leaves Circlo (Wikidata answers for all countries at once).
     */
    public Facts facts(String source, String sourceId, String title, String byline, String country) {
        String kind = kindOf(source, sourceId);
        if (kind == null) {
            return Facts.NONE;
        }
        try {
            return switch (kind) {
                case "film", "series" -> {
                    Screen s = kind.equals("film")
                            ? remember("wikidata:" + sourceId, () -> wikidataScreen(sparql(screenQuery(sourceId.substring("film:".length()), null))))
                            : remember("tvmaze:" + sourceId, () -> seriesScreen(sourceId));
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
                case "album", "song" -> {
                    if (title == null || title.isBlank()) {
                        yield Facts.NONE;
                    }
                    String artist = firstArtist(byline);
                    String path = kind.equals("album") ? "/search/album" : "/search/track";
                    // Plain words (Deezer's own search is forgiving); the answer is then matched on title and artist.
                    String q = title.strip() + (artist == null ? "" : " " + artist);
                    Boolean explicit = remember("deezer:" + kind + ":" + matchKey(title) + "|" + (byline == null ? "" : matchKey(byline)), () -> {
                        JsonNode root = get(props.deezerUrl() + path + "?limit=25&q=" + enc(q), null);
                        if (root.path("error").isObject()) {
                            throw new Unavailable(); // Deezer answers its errors (and its limits) with a 200
                        }
                        return deezerExplicit(root, title, byline);
                    });
                    yield new Facts(null, null, null, explicit, List.of());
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
    static final Map<String, String> RATING_PROPERTIES = Map.ofEntries(Map.entry("P1657", "US"), Map.entry("P2629", "GB"),
            Map.entry("P1981", "DE"), Map.entry("P2756", "JP"), Map.entry("P2758", "FR"), Map.entry("P3156", "AU"), Map.entry("P3216", "BR"),
            Map.entry("P3402", "RO"), Map.entry("P3650", "AT"), Map.entry("P3834", "MX"), Map.entry("P4437", "ZA"), Map.entry("P5970", "DK"),
            Map.entry("P9086", "TW"), Map.entry("P6452", "IN"), Map.entry("P9028", "CL"), Map.entry("P6657", "CA"), Map.entry("P2363", "HU"),
            Map.entry("P3306", "ES"), Map.entry("P7573", "IE"), Map.entry("P5150", "PT"), Map.entry("P5201", "SG"), Map.entry("P3428", "AR"),
            Map.entry("P5152", "FI"), Map.entry("P3818", "KR"), Map.entry("P2684", "NL"), Map.entry("P14869", "MY"), Map.entry("P8889", "PH"),
            Map.entry("P11611", "NO"), Map.entry("P7327", "NZ"), Map.entry("P2637", "RU"), Map.entry("P8874", "HK"));

    /** Who gave a review score (Wikidata's "review score by", P447): IMDb's users and Rotten Tomatoes' critics. */
    private static final Map<String, String> SCORED_BY = Map.of("Q37312", "imdb", "Q105584", "rottentomatoes");

    /**
     * A SPARQL query for an entry's age ratings (each with its country and since when it applies) and its IMDb and
     * Rotten Tomatoes scores (each with when it was taken and from how many). The entry is a Wikidata item ({@code qid})
     * or the item with IMDb id {@code imdb}; both are checked before they get here.
     */
    static String screenQuery(String qid, String imdb) {
        String item = qid != null ? "VALUES ?item { wd:" + qid + " }" : "?item wdt:P345 \"" + imdb + "\" .";
        StringBuilder props = new StringBuilder();
        RATING_PROPERTIES.forEach((p, country) -> props.append("(p:").append(p).append(" ps:").append(p).append(" \"").append(country).append("\") "));
        return "SELECT ?country ?rating ?since ?score ?by ?when ?n WHERE { " + item
                + " { VALUES (?p ?ps ?country) { " + props + "} ?item ?p ?rs . ?rs ?ps ?v ; wikibase:rank ?rank ."
                + " FILTER(?rank != wikibase:DeprecatedRank) OPTIONAL { ?rs pq:P580 ?since }"
                + " ?v rdfs:label ?rating FILTER(LANG(?rating) IN (\"en\", \"mul\")) }"
                + " UNION { ?item p:P444 ?st . ?st ps:P444 ?score ; pq:P447 ?by . FILTER(?by IN (wd:Q37312, wd:Q105584))"
                + " OPTIONAL { ?st pq:P585 ?when } OPTIONAL { ?st pq:P7887 ?n } } }";
    }

    /**
     * Age ratings by country and review scores from {@link #screenQuery}'s answer. A country with several ratings keeps
     * the one given most recently (The Godfather: the UK's 15 from 2008, not its X from 1972), then the English label;
     * each score is the latest taken.
     */
    static Screen wikidataScreen(JsonNode root) {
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
                    best.merge(country, mine, (a, c) -> java.util.Arrays.compare(a, c) >= 0 ? a : c);
                }
            }
            String by = binding(b, "by");
            String source = by == null ? null : SCORED_BY.get(by.substring(by.lastIndexOf('/') + 1));
            Score score = source == null ? null : score(source, binding(b, "score"), binding(b, "n"));
            if (score != null) {
                String when = binding(b, "when") == null ? "" : binding(b, "when");
                if (!scores.containsKey(source) || when.compareTo(taken.get(source)) > 0) {
                    scores.put(source, score);
                    taken.put(source, when);
                }
            }
        }
        Map<String, String> ratings = new HashMap<>();
        best.forEach((country, r) -> ratings.put(country, r[2]));
        List<Score> ordered = new ArrayList<>();
        for (String s : List.of("imdb", "rottentomatoes")) {
            if (scores.containsKey(s)) {
                ordered.add(scores.get(s));
            }
        }
        return new Screen(Map.copyOf(ratings), List.copyOf(ordered));
    }

    private static final Pattern OUT_OF_TEN = Pattern.compile("(\\d{1,2}(?:[.,]\\d{1,2})?) ?/ ?10");
    private static final Pattern PERCENT = Pattern.compile("(\\d{1,3}) ?%");

    /** IMDb's "8.8/10" or Rotten Tomatoes' "94%", with how many gave it; null when it's another form or too few. */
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
        if (source.equals("imdb")) {
            Matcher m = OUT_OF_TEN.matcher(value.strip());
            if (!m.matches() || (votes > 0 && votes < MIN_IMDB_VOTES)) {
                return null;
            }
            double v = Double.parseDouble(m.group(1).replace(',', '.'));
            return v > 0 && v <= 10 ? new Score(Math.round(v * 10) / 10.0, 10, votes, source) : null;
        }
        // Rotten Tomatoes: the Tomatometer (a share of reviews), not its average rating ("8.4/10").
        Matcher m = PERCENT.matcher(value.strip());
        if (!m.matches() || (votes > 0 && votes < MIN_CRITIC_REVIEWS)) {
            return null;
        }
        int v = Integer.parseInt(m.group(1));
        return v <= 100 ? new Score(v, 100, votes, source) : null;
    }

    private static final Map<String, Integer> NUMBER_WORDS = Map.ofEntries(Map.entry("six", 6), Map.entry("seven", 7),
            Map.entry("ten", 10), Map.entry("eleven", 11), Map.entry("twelve", 12), Map.entry("thirteen", 13), Map.entry("fourteen", 14),
            Map.entry("fifteen", 15), Map.entry("sixteen", 16), Map.entry("seventeen", 17), Map.entry("eighteen", 18));
    private static final Pattern AGE = Pattern.compile("\\b(\\d{1,2})\\b");
    private static final Pattern ALL_AGES = Pattern.compile("\\b(general|all ages|no age restriction|everyone)\\b");

    /**
     * A rating as people know it: "PG-13", "12A" (not "12A certificate"), "FSK 12"; a description ("not recommended for
     * children under 12", "free for all ages") becomes "12+" or "All ages"; anything else is left out.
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

    /**
     * A series' facts: TVmaze says which it is on IMDb, and Wikidata has the item with that IMDb id. TVmaze's own users'
     * rating stands in when Wikidata has no IMDb score.
     */
    private Screen seriesScreen(String tvmazeId) throws Unavailable {
        JsonNode show = get(props.tvmazeUrl() + "/shows/" + tvmazeId, null);
        String imdb = string(show.path("externals"), "imdb");
        Screen s = imdb != null && imdb.matches("tt\\d{1,12}") ? wikidataScreen(sparql(screenQuery(null, imdb))) : Screen.NONE;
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

    /** A SPARQL answer's value for {@code name}, or null. */
    private static String binding(JsonNode b, String name) {
        JsonNode v = b.path(name).path("value");
        return v.isString() && !v.asString().isBlank() ? v.asString().strip() : null;
    }

    /** {rating, its country}: mine when the catalogue has one, else the US one, else none. */
    static String[] ratingFor(Map<String, String> ratings, String country) {
        String mine = country == null ? null : country.toUpperCase(Locale.ROOT);
        if (mine != null && ratings.containsKey(mine)) {
            return new String[] {ratings.get(mine), mine};
        }
        return ratings.containsKey("US") ? new String[] {ratings.get("US"), "US"} : new String[] {null, null};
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

    /**
     * Whether Deezer marks this album or song explicit: true when any version with the same title by the same artist
     * is, false when versions were found and none is, null when Deezer doesn't have it.
     */
    static Boolean deezerExplicit(JsonNode root, String title, String byline) {
        Boolean found = null;
        String want = matchKey(title);
        for (JsonNode d : root.path("data")) {
            String t = string(d, "title");
            if (t == null || !matchKey(t).equals(want) || !sameArtist(string(d.path("artist"), "name"), byline)) {
                continue;
            }
            if (d.path("explicit_lyrics").asBoolean(false)) {
                return true;
            }
            found = false;
        }
        return found;
    }

    /** The first artist of a byline ("Jay-Z & Kanye West" → "Jay-Z"), or null. */
    static String firstArtist(String byline) {
        if (byline == null || byline.isBlank()) {
            return null;
        }
        // No quantifiers, so it's linear on any byline (CodeQL); the first piece is stripped below.
        String first = byline.split("(?i)&|,|;|\\bfeat\\.|\\bft\\.| x ")[0].strip();
        return first.isEmpty() ? byline.strip() : first;
    }

    /**
     * Whether Deezer's artist is the byline's: the whole of it ("Simon & Garfunkel"), its first artist, or the start of
     * it ("JAY-Z" for "Jay-Z & Kanye West"). Without a byline any artist will do.
     */
    static boolean sameArtist(String deezer, String byline) {
        if (byline == null || byline.isBlank()) {
            return true;
        }
        if (deezer == null) {
            return false;
        }
        String d = matchKey(deezer);
        String all = matchKey(byline);
        return d.equals(all) || d.equals(matchKey(firstArtist(byline))) || (d.length() >= 3 && all.startsWith(d));
    }

    /** Title or name for matching: lower case, without "(Remastered)"-style notes or a " - 2009 Remaster" tail, letters and digits only. */
    static String matchKey(String s) {
        String plain = beforeDashTail(withoutNotes(s.toLowerCase(Locale.ROOT)));
        String key = plain.replaceAll("[^\\p{L}\\p{N}]", "");
        return key.isEmpty() ? s.toLowerCase(Locale.ROOT).strip() : key;
    }

    /** Without "(…)" and "[…]" notes; an unclosed bracket stays. One pass, linear on any title (CodeQL: no regex). */
    private static String withoutNotes(String s) {
        StringBuilder out = new StringBuilder(s.length());
        int i = 0;
        while (i < s.length()) {
            char c = s.charAt(i);
            if (c == '(' || c == '[') {
                int close = i + 1;
                while (close < s.length() && s.charAt(close) != ')' && s.charAt(close) != ']') {
                    close++;
                }
                if (close == s.length()) {
                    out.append(s, i, s.length());
                    break;
                }
                i = close + 1;
                continue;
            }
            out.append(c);
            i++;
        }
        return out.toString();
    }

    /** Up to the first " - " (space, hyphen, space: "Song - 2009 Remaster"), or all of it. */
    private static String beforeDashTail(String s) {
        for (int i = 1; i + 1 < s.length(); i++) {
            if (s.charAt(i) == '-' && Character.isWhitespace(s.charAt(i - 1)) && Character.isWhitespace(s.charAt(i + 1))) {
                return s.substring(0, i);
            }
        }
        return s;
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

    // ---------- Wikidata (films) ----------

    private static final Pattern FILM_WORDS = Pattern.compile("\\b(film|movie)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern NOT_A_FILM = Pattern.compile("\\bfilm (series|director|producer|actor|actress|festival|studio|company|"
            + "franchise|score|award|critic|editor|composer|character)|soundtrack|novel|\\bcharacter\\b", Pattern.CASE_INSENSITIVE);
    static final int FILM_CANDIDATES = 15;

    /**
     * What a Wikidata label search found that its description says is a film ("1972 film directed by Francis Ford
     * Coppola"), in its order: {id, label}. Wikidata's own ranking puts the best-known first; its full-text search with
     * a "film" filter doesn't (owner 2026-12-12 tests: The Godfather came fifth).
     */
    static List<String[]> filmCandidates(JsonNode search) {
        List<String[]> out = new ArrayList<>();
        for (JsonNode r : search.path("search")) {
            String id = string(r, "id");
            String label = string(r, "label");
            String description = string(r, "description");
            if (id == null || label == null || description == null || !id.matches("Q\\d{1,12}") || !FILM_WORDS.matcher(description).find()
                    || NOT_A_FILM.matcher(description).find()) {
                continue;
            }
            out.add(new String[] {id, label});
            if (out.size() == FILM_CANDIDATES) {
                break;
            }
        }
        return out;
    }

    /** A film's details from Wikidata: its label, release year, directors and free poster (a Commons file name), if any. */
    record FilmDetails(String label, Integer year, List<String> directors, String poster, boolean film) {}

    /** A SPARQL query for each item's TMDB id (a film's mark), release dates, directors' names, poster and label. */
    static String filmQuery(List<String> ids) {
        StringBuilder values = new StringBuilder();
        for (String id : ids) {
            values.append("wd:").append(id).append(' ');
        }
        return "SELECT ?item ?tmdb ?date ?dir ?dirName ?poster ?label WHERE { VALUES ?item { " + values + "}"
                + " OPTIONAL { ?item wdt:P4947 ?tmdb } OPTIONAL { ?item wdt:P577 ?date }"
                + " OPTIONAL { ?item wdt:P57 ?dir . ?dir rdfs:label ?dirName FILTER(LANG(?dirName) IN (\"en\", \"mul\")) }"
                + " OPTIONAL { ?item wdt:P3383 ?poster }"
                + " OPTIONAL { ?item rdfs:label ?label FILTER(LANG(?label) IN (\"en\", \"mul\")) } }";
    }

    /**
     * Each item's details from {@link #filmQuery}'s answer, by id. An item is a film when it has a TMDB film id or both a
     * director and a release date (a film series or a festival has neither). Names in English come before "mul" ones.
     */
    static Map<String, FilmDetails> filmDetails(JsonNode root) {
        Map<String, String[]> labels = new HashMap<>();
        Map<String, Integer> years = new HashMap<>();
        Map<String, Map<String, String[]>> directors = new HashMap<>();
        Map<String, String> posters = new HashMap<>();
        Set<String> withTmdb = new HashSet<>();
        Set<String> seen = new java.util.LinkedHashSet<>();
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
            if (binding(b, "tmdb") != null) {
                withTmdb.add(id);
            }
            Integer y = year(binding(b, "date"));
            if (y != null && y > 1870 && y <= 2100) {
                years.merge(id, y, Math::min);
            }
            preferEnglish(labels, id, b, "label");
            String dir = binding(b, "dir");
            if (dir != null && binding(b, "dirName") != null) {
                preferEnglish(directors.computeIfAbsent(id, k -> new LinkedHashMap<>()), dir, b, "dirName");
            }
            String poster = binding(b, "poster");
            if (poster != null && poster.contains("/Special:FilePath/")) {
                String file = java.net.URLDecoder.decode(poster.substring(poster.lastIndexOf('/') + 1), StandardCharsets.UTF_8);
                posters.merge(id, file, (a, c) -> a.compareTo(c) <= 0 ? a : c);
            }
        }
        Map<String, FilmDetails> out = new HashMap<>();
        for (String id : seen) {
            List<String> names = new ArrayList<>();
            directors.getOrDefault(id, Map.of()).values().forEach(n -> {
                if (!names.contains(n[0])) {
                    names.add(n[0]);
                }
            });
            names.sort(null); // the query's order isn't steady; A to Z is
            String[] label = labels.get(id);
            out.put(id, new FilmDetails(label == null ? null : label[0], years.get(id), List.copyOf(names), posters.get(id),
                    withTmdb.contains(id) || (!names.isEmpty() && years.containsKey(id))));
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

    /** A Found film: "film:Q…", titled as the search named it (else Wikidata's label), by up to two directors. */
    static Found film(String id, String title, FilmDetails d, Map<String, String> credits) {
        String byline = d.directors().isEmpty() ? null : String.join(", ", d.directors().subList(0, Math.min(2, d.directors().size())));
        return new Found("film", "wikidata", "film:" + id, title, byline, d.year(), d.poster() == null ? null : commonsImage(d.poster()),
                d.poster() == null ? null : credits.get(d.poster()));
    }

    /** Films for {@code q}: a label search, then one query for the candidates' details, then any posters' credits. */
    private List<Found> wikidataFilms(String q) throws Unavailable {
        List<String[]> candidates = filmCandidates(get(props.wikidataUrl() + "/w/api.php?action=wbsearchentities&format=json&type=item"
                + "&language=en&uselang=en&limit=50&search=" + enc(q), null));
        if (candidates.isEmpty()) {
            return List.of();
        }
        Map<String, FilmDetails> details = filmDetails(sparql(filmQuery(candidates.stream().map(c -> c[0]).toList())));
        if (details.isEmpty()) {
            throw new Unavailable(); // every asked item has a row, so none is a hiccup: not kept for a day (seen 2026-12-12)
        }
        Map<String, String> credits = posterCredits(details.values());
        List<Found> out = new ArrayList<>();
        for (String[] c : candidates) {
            FilmDetails d = details.get(c[0]);
            if (d != null && d.film()) {
                out.add(film(c[0], c[1], d, credits));
            }
        }
        return out;
    }

    /** The credits of the films' Commons posters, by file name (none asked when there are none, as usual). */
    private Map<String, String> posterCredits(java.util.Collection<FilmDetails> films) throws Unavailable {
        List<String> files = films.stream().map(FilmDetails::poster).filter(java.util.Objects::nonNull).distinct().toList();
        return files.isEmpty() ? Map.of() : commonsCredits(get(props.commonsUrl() + "/w/api.php?action=query&format=json&prop=imageinfo"
                + "&iiprop=extmetadata&titles=" + enc(files.stream().map(f -> "File:" + f).collect(java.util.stream.Collectors.joining("|"))), null));
    }

    // ---------- leaving TMDB (owner 2026-12-12) ----------

    /**
     * Where TMDB entries ("movie:603", "tv:1399") are now: a film on Wikidata (by its TMDB id, P4947), a series on TVmaze
     * (by the TVmaze id Wikidata has for it, P8600, else its IMDb id). An empty answer means the free catalogues don't
     * have it; an entry left out couldn't be looked up now (try again later). Used only by {@link ShelfTmdbMove}.
     */
    Map<String, Optional<Found>> fromTmdb(java.util.Collection<String> sourceIds) throws Unavailable {
        Map<String, Optional<Found>> out = new HashMap<>();
        List<String> ids = new ArrayList<>();
        for (String s : sourceIds) {
            if (s != null && s.matches("(movie|tv):\\d{1,12}")) {
                ids.add(s);
            } else {
                out.put(s, Optional.empty());
            }
        }
        for (int i = 0; i < ids.size(); i += 50) {
            List<String> chunk = ids.subList(i, Math.min(ids.size(), i + 50));
            Map<String, String[]> where = tmdbMatches(sparql(tmdbQuery(chunk)));
            List<String> films = chunk.stream().filter(s -> s.startsWith("movie:") && where.containsKey(s)).map(s -> where.get(s)[0]).distinct().toList();
            Map<String, FilmDetails> details = films.isEmpty() ? Map.of() : filmDetails(sparql(filmQuery(films)));
            Map<String, String> credits = posterCredits(details.values());
            for (String s : chunk) {
                String[] w = where.get(s);
                if (w == null) {
                    out.put(s, Optional.empty());
                } else if (s.startsWith("movie:")) {
                    FilmDetails d = details.get(w[0]);
                    out.put(s, d == null || d.label() == null ? Optional.empty() : Optional.of(film(w[0], d.label(), d, credits)));
                } else {
                    try {
                        out.put(s, tvmazeFor(w[1], w[2]));
                    } catch (Unavailable e) {
                        // left out: tried again next time
                    }
                }
            }
        }
        return out;
    }

    /** A SPARQL query for the Wikidata items with these TMDB film or series ids, and each series' TVmaze and IMDb ids. */
    static String tmdbQuery(List<String> sourceIds) {
        StringBuilder movies = new StringBuilder();
        StringBuilder tv = new StringBuilder();
        for (String s : sourceIds) {
            (s.startsWith("movie:") ? movies : tv).append('"').append(s.substring(s.indexOf(':') + 1)).append("\" ");
        }
        return "SELECT ?kind ?tmdb ?item ?tvmaze ?imdb WHERE {"
                + " { VALUES ?tmdb { " + movies + "} ?item wdt:P4947 ?tmdb . BIND(\"movie\" AS ?kind) }"
                + " UNION { VALUES ?tmdb { " + tv + "} ?item wdt:P4983 ?tmdb . BIND(\"tv\" AS ?kind)"
                + " OPTIONAL { ?item wdt:P8600 ?tvmaze } OPTIONAL { ?item wdt:P345 ?imdb } } }";
    }

    /** "movie:603" → {Wikidata id, TVmaze id or null, IMDb id or null}, from {@link #tmdbQuery}'s answer. */
    static Map<String, String[]> tmdbMatches(JsonNode root) {
        Map<String, String[]> out = new HashMap<>();
        for (JsonNode b : root.path("results").path("bindings")) {
            String kind = binding(b, "kind");
            String tmdb = binding(b, "tmdb");
            String item = binding(b, "item");
            if (kind == null || tmdb == null || item == null) {
                continue;
            }
            String id = item.substring(item.lastIndexOf('/') + 1);
            String tvmaze = binding(b, "tvmaze");
            String imdb = binding(b, "imdb");
            if (id.matches("Q\\d{1,12}")) {
                out.putIfAbsent(kind + ":" + tmdb, new String[] {id, tvmaze != null && tvmaze.matches("\\d{1,12}") ? tvmaze : null,
                        imdb != null && imdb.matches("tt\\d{1,12}") ? imdb : null});
            }
        }
        return out;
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
        pauseForTvmaze();
        return Optional.ofNullable(tvmazeShow(get(props.tvmazeUrl() + "/shows/" + id, null)));
    }

    private String tvmazeIdFor(String imdb) throws Unavailable {
        pauseForTvmaze();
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

    /** TVmaze allows about 20 requests in 10 seconds; moving TMDB's series stays well under that. */
    private static void pauseForTvmaze() throws Unavailable {
        try {
            Thread.sleep(600);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Unavailable();
        }
    }

    static List<Found> musicBrainz(JsonNode root) {
        List<Found> out = new ArrayList<>();
        for (JsonNode g : root.path("release-groups")) {
            String id = string(g, "id");
            String title = string(g, "title");
            if (id == null || title == null || !id.matches("[A-Za-z0-9-]+")) {
                continue;
            }
            out.add(new Found("album", "musicbrainz", id, title, artists(g), year(string(g, "first-release-date")),
                    "https://coverartarchive.org/release-group/" + id + "/front-250"));
        }
        return out;
    }

    /**
     * Songs: MusicBrainz recordings, one per title and artist (the first, as MusicBrainz ranks them), with the cover of
     * the album it came out on. Ids are "recording:<id>", so they can't be mistaken for albums.
     */
    static List<Found> musicBrainzSongs(JsonNode root) {
        List<Found> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (JsonNode r : root.path("recordings")) {
            String id = string(r, "id");
            String title = string(r, "title");
            if (id == null || title == null || !id.matches("[A-Za-z0-9-]+")) {
                continue;
            }
            String byline = artists(r);
            if (!seen.add((title + "|" + (byline == null ? "" : byline)).toLowerCase(Locale.ROOT))) {
                continue;
            }
            String album = null;
            for (JsonNode release : r.path("releases")) {
                String group = string(release.path("release-group"), "id");
                if (group != null && group.matches("[A-Za-z0-9-]+")) {
                    album = group;
                    break;
                }
            }
            out.add(new Found("song", "musicbrainz", "recording:" + id, title, byline, year(string(r, "first-release-date")),
                    album == null ? null : "https://coverartarchive.org/release-group/" + album + "/front-250"));
            if (out.size() == MAX_RESULTS) {
                break;
            }
        }
        return out;
    }

    /** "A & B" from a MusicBrainz artist credit, or null. */
    private static String artists(JsonNode node) {
        StringBuilder artists = new StringBuilder();
        for (JsonNode c : node.path("artist-credit")) {
            String name = string(c, "name");
            if (name != null) {
                artists.append(name).append(c.path("joinphrase").isString() ? c.path("joinphrase").asString() : "");
            }
        }
        String s = artists.toString().strip();
        return s.isEmpty() ? null : s;
    }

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
            String cover = file == null ? null : "https://commons.wikimedia.org/wiki/Special:FilePath/"
                    + URLEncoder.encode(file.replace(' ', '_'), StandardCharsets.UTF_8).replace("+", "%20") + "?width=400";
            out.add(new Found("thing", "wikidata", id, label, string(r, "description"), null, cover, file == null ? null : credits.get(file)));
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
                        + enc(files.values().stream().distinct().map(f -> "File:" + f).collect(java.util.stream.Collectors.joining("|"))), null));
        return wikidata(search, files, credits);
    }

    // ---------- queries ----------

    /** A MusicBrainz search for albums and EPs: the words as words, never as Lucene syntax. */
    static String musicBrainzQuery(String q) {
        return "(" + luceneWords(q) + ") AND (primarytype:album OR primarytype:ep)";
    }

    /** A MusicBrainz search for songs (recordings). */
    static String songQuery(String q) {
        return "(" + luceneWords(q) + ")";
    }

    private static String luceneWords(String q) {
        return q.replaceAll("([+\\-&|!(){}\\[\\]^\"~*?:\\\\/])", "\\\\$1");
    }

    /** An IGDB search: the words inside quotes, with quotes and backslashes taken out so they can't end the string. */
    static String igdbBody(String q) {
        return "search \"" + q.replace("\"", "").replace("\\", "").strip() + "\"; fields name,first_release_date,cover.image_id,"
                + "involved_companies.company.name,involved_companies.developer; where version_parent = null; limit " + MAX_RESULTS + ";";
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }

    // ---------- fetching ----------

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
        return get(props.wikidataQueryUrl() + "/sparql?format=json&query=" + enc(query), null);
    }

    private JsonNode get(String url, String[] headers) throws Unavailable {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url)).timeout(TIMEOUT).header("User-Agent", USER_AGENT)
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

    /**
     * MusicBrainz asks for at most one request a second from each application. A search that can't get a turn within
     * a few seconds answers "not searchable now" instead of queueing, so a burst of searches can't hold every request
     * thread (security audit 2026-12-03).
     */
    private JsonNode musicBrainzGet(String url) throws Unavailable {
        try {
            if (!musicBrainzTurn.tryLock(TURN_WAIT_MS, java.util.concurrent.TimeUnit.MILLISECONDS)) {
                throw new Unavailable();
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Unavailable();
        }
        try {
            long wait = musicBrainzLast + 1100 - System.currentTimeMillis();
            if (wait > 0) {
                Thread.sleep(wait);
            }
            return get(url, null);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Unavailable();
        } finally {
            musicBrainzLast = System.currentTimeMillis();
            musicBrainzTurn.unlock();
        }
    }

    private JsonNode igdbSearch(String q) throws Unavailable {
        HttpRequest request = HttpRequest.newBuilder(URI.create(props.igdbUrl() + "/v4/games")).timeout(TIMEOUT)
                .header("User-Agent", USER_AGENT).header("Accept", "application/json").header("Client-ID", props.igdbClientId())
                .header("Authorization", "Bearer " + twitchToken()).POST(HttpRequest.BodyPublishers.ofString(igdbBody(q))).build();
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
}
