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
 * Searches the catalogues Shelf uses (owner decisions 2026-11-30): Open Library for books, TMDB for films and series,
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
     * country (US when mine has none; {@code ratingCountry} says whose), how much people liked it ({@code score}), and
     * whether an album or song is explicit. Any of them null when the catalogue doesn't say.
     */
    public record Facts(String ageRating, String ratingCountry, Score score, Boolean explicit) {
        static final Facts NONE = new Facts(null, null, null, null);
    }

    /** An average rating: {@code value} out of {@code outOf} from {@code votes} people, on {@code source} (tmdb, openlibrary). */
    public record Score(double value, int outOf, int votes, String source) {}

    /** A film's or series' age ratings by country (ISO 3166-1, upper case), and its audience score. */
    record Screen(Map<String, String> ratings, Score score) {}

    /** Fewer votes than this say little: no score is shown. */
    static final int MIN_TMDB_VOTES = 10;
    static final int MIN_OPEN_LIBRARY_VOTES = 3;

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
            case "film", "series" -> !props.tmdbToken().isEmpty();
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
                case "film" -> tmdb(get(props.tmdbUrl() + "/3/search/movie?include_adult=false&page=1&query=" + enc(q), tmdbAuth()), "film");
                case "series" -> tmdb(get(props.tmdbUrl() + "/3/search/tv?include_adult=false&page=1&query=" + enc(q), tmdbAuth()), "series");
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
            case "tmdb" -> sourceId.startsWith("movie:") ? "film" : sourceId.startsWith("tv:") ? "series" : null;
            case "musicbrainz" -> sourceId.startsWith("recording:") ? "song" : "album";
            case "igdb" -> "game";
            case "wikidata" -> sourceId.matches("Q\\d{1,12}") ? "thing" : null;
            default -> null;
        };
    }

    /**
     * Facts about a catalogue entry for someone in {@code country} (two letters, or null). Albums and songs are looked up
     * on Deezer by {@code title} and {@code byline}, as MusicBrainz doesn't say whether they're explicit. Every catalogue
     * is asked by the server; my country never leaves Circlo (TMDB answers for all countries at once).
     */
    public Facts facts(String source, String sourceId, String title, String byline, String country) {
        String kind = kindOf(source, sourceId);
        if (kind == null) {
            return Facts.NONE;
        }
        try {
            return switch (kind) {
                case "film", "series" -> {
                    String id = sourceId.substring(sourceId.indexOf(':') + 1);
                    if (props.tmdbToken().isEmpty() || !id.matches("\\d{1,12}")) {
                        yield Facts.NONE;
                    }
                    boolean film = kind.equals("film");
                    Screen s = remember("tmdb:" + sourceId, () -> tmdbFacts(get(props.tmdbUrl() + (film ? "/3/movie/" : "/3/tv/") + id
                            + "?append_to_response=" + (film ? "release_dates" : "content_ratings"), tmdbAuth()), film));
                    String[] rating = ratingFor(s.ratings(), country);
                    yield new Facts(rating[0], rating[1], s.score(), null);
                }
                case "book" -> {
                    if (!sourceId.matches("OL\\d{1,12}W")) {
                        yield Facts.NONE;
                    }
                    yield new Facts(null, null, remember("openlibrary:" + sourceId,
                            () -> openLibraryRating(get(props.openLibraryUrl() + "/works/" + sourceId + "/ratings.json", null))), null);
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
                    yield new Facts(null, null, null, explicit);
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

    /** TMDB's age ratings by country and its audience score, from a film's release dates or a series' content ratings. */
    static Screen tmdbFacts(JsonNode root, boolean film) {
        Map<String, String> ratings = new HashMap<>();
        for (JsonNode c : root.path(film ? "release_dates" : "content_ratings").path("results")) {
            String country = string(c, "iso_3166_1");
            if (country == null || !country.matches("[A-Za-z]{2}")) {
                continue;
            }
            String best = null;
            if (film) {
                // A film has a certification per release: the cinema one (type 3) if there is one, else the first given.
                for (JsonNode d : c.path("release_dates")) {
                    String cert = string(d, "certification");
                    if (cert != null && (best == null || d.path("type").asInt(0) == 3)) {
                        best = cert;
                    }
                }
            } else {
                best = string(c, "rating");
            }
            if (best != null && best.length() <= 12) {
                ratings.put(country.toUpperCase(Locale.ROOT), best);
            }
        }
        JsonNode average = root.path("vote_average");
        JsonNode votes = root.path("vote_count");
        Score score = average.isNumber() && votes.isNumber() && votes.asInt() >= MIN_TMDB_VOTES && average.asDouble() > 0
                ? new Score(Math.round(average.asDouble() * 10) / 10.0, 10, votes.asInt(), "tmdb") : null;
        return new Screen(Map.copyOf(ratings), score);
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

    static List<Found> tmdb(JsonNode root, String kind) {
        boolean film = kind.equals("film");
        List<Found> out = new ArrayList<>();
        for (JsonNode r : root.path("results")) {
            JsonNode id = r.path("id");
            String title = string(r, film ? "title" : "name");
            if (!id.isNumber() || title == null) {
                continue;
            }
            String poster = string(r, "poster_path");
            out.add(new Found(kind, "tmdb", (film ? "movie:" : "tv:") + id.asLong(), title, null, year(string(r, film ? "release_date" : "first_air_date")),
                    poster != null && poster.matches("/[A-Za-z0-9._-]+") ? "https://image.tmdb.org/t/p/w342" + poster : null));
        }
        return out;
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

    private String[] tmdbAuth() {
        return new String[] {"Authorization", "Bearer " + props.tmdbToken()};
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
