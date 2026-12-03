package com.circlo.server.shelf;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Reading each catalogue's answer into Shelf results, and building the queries Circlo sends them. */
class ShelfCatalogsTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static JsonNode json(String s) {
        return JSON.readTree(s);
    }

    @Test
    void readsOpenLibraryWorks() {
        List<ShelfCatalogs.Found> found = ShelfCatalogs.openLibrary(json("""
                {"docs": [
                  {"key": "/works/OL21745884W", "title": "Project Hail Mary", "author_name": ["Andy Weir"], "first_publish_year": 2021, "cover_i": 11200092},
                  {"key": "/works/OL1W", "title": "No cover", "author_name": ["A", "B", "C"]},
                  {"title": "No key is skipped"}
                ]}"""));
        assertThat(found).containsExactly(
                new ShelfCatalogs.Found("book", "openlibrary", "OL21745884W", "Project Hail Mary", "Andy Weir", 2021,
                        "https://covers.openlibrary.org/b/id/11200092-M.jpg"),
                new ShelfCatalogs.Found("book", "openlibrary", "OL1W", "No cover", "A, B", null, null));
    }

    @Test
    void readsTmdbFilmsAndSeries() {
        assertThat(ShelfCatalogs.tmdb(json("""
                {"results": [
                  {"id": 687163, "title": "Project Hail Mary", "release_date": "2026-03-20", "poster_path": "/abc.jpg"},
                  {"id": 2, "title": "Undated", "release_date": "", "poster_path": null}
                ]}"""), "film")).containsExactly(
                new ShelfCatalogs.Found("film", "tmdb", "movie:687163", "Project Hail Mary", null, 2026, "https://image.tmdb.org/t/p/w342/abc.jpg"),
                new ShelfCatalogs.Found("film", "tmdb", "movie:2", "Undated", null, null, null));
        assertThat(ShelfCatalogs.tmdb(json("""
                {"results": [{"id": 1399, "name": "Game of Thrones", "first_air_date": "2011-04-17", "poster_path": "/got.jpg"}]}"""), "series"))
                .containsExactly(new ShelfCatalogs.Found("series", "tmdb", "tv:1399", "Game of Thrones", null, 2011,
                        "https://image.tmdb.org/t/p/w342/got.jpg"));
    }

    @Test
    void readsMusicBrainzReleaseGroups() {
        assertThat(ShelfCatalogs.musicBrainz(json("""
                {"release-groups": [{"id": "9162580e-5df4-32de-80cc-f45a8d8a9b1d", "title": "Abbey Road", "first-release-date": "1969-09-26",
                  "artist-credit": [{"name": "The Beatles", "joinphrase": ""}]},
                  {"id": "b2", "title": "Duet", "first-release-date": "2001",
                  "artist-credit": [{"name": "A", "joinphrase": " & "}, {"name": "B"}]}]}""")))
                .containsExactly(
                        new ShelfCatalogs.Found("album", "musicbrainz", "9162580e-5df4-32de-80cc-f45a8d8a9b1d", "Abbey Road", "The Beatles", 1969,
                                "https://coverartarchive.org/release-group/9162580e-5df4-32de-80cc-f45a8d8a9b1d/front-250"),
                        new ShelfCatalogs.Found("album", "musicbrainz", "b2", "Duet", "A & B", 2001,
                                "https://coverartarchive.org/release-group/b2/front-250"));
    }

    @Test
    void readsMusicBrainzSongsOncePerTitleAndArtistWithTheirAlbumsCover() {
        assertThat(ShelfCatalogs.musicBrainzSongs(json("""
                {"recordings": [
                  {"id": "r1", "title": "Something", "first-release-date": "1969-09-26", "artist-credit": [{"name": "The Beatles"}],
                   "releases": [{"id": "rel1", "release-group": {"id": "rg-abbey"}}]},
                  {"id": "r2", "title": "Something", "first-release-date": "1970", "artist-credit": [{"name": "The Beatles"}],
                   "releases": [{"id": "rel2", "release-group": {"id": "rg-live"}}]},
                  {"id": "r3", "title": "Something", "artist-credit": [{"name": "Shirley Bassey"}]}
                ]}""")))
                .containsExactly(
                        new ShelfCatalogs.Found("song", "musicbrainz", "recording:r1", "Something", "The Beatles", 1969,
                                "https://coverartarchive.org/release-group/rg-abbey/front-250"),
                        new ShelfCatalogs.Found("song", "musicbrainz", "recording:r3", "Something", "Shirley Bassey", null, null));
    }

    @Test
    void readsWikidataThingsWithTheirCommonsPhotosAndCredits() {
        JsonNode search = json("""
                {"search": [{"id": "Q1", "label": "Leica M6", "description": "35 mm rangefinder camera"},
                            {"id": "Q2", "label": "Bag", "description": "flexible container"},
                            {"id": "P31", "label": "instance of"}, {"id": "Q3"}]}""");
        assertThat(ShelfCatalogs.wikidataIds(search)).containsExactly("Q1", "Q2");
        JsonNode entities = json("""
                {"entities": {"Q1": {"claims": {"P18": [{"mainsnak": {"datavalue": {"value": "Leica M6 (front).jpg"}}}]}},
                              "Q2": {"claims": {}}}}""");
        Map<String, String> files = ShelfCatalogs.wikidataImages(entities);
        assertThat(files).containsExactly(Map.entry("Q1", "Leica M6 (front).jpg"));
        JsonNode commons = json("""
                {"query": {"pages": {"-1": {"title": "File:Leica M6 (front).jpg", "imageinfo": [{"extmetadata": {
                  "Artist": {"value": "<a href=\\"https://example.test\\">Jane <b>Doe</b></a>"}, "LicenseShortName": {"value": "CC BY-SA 4.0"}}}]}}}}""");
        Map<String, String> credits = ShelfCatalogs.commonsCredits(commons);
        assertThat(credits).containsExactly(Map.entry("Leica M6 (front).jpg", "Photo: Jane Doe, CC BY-SA 4.0 (Wikimedia Commons)"));

        assertThat(ShelfCatalogs.wikidata(search, files, credits)).containsExactly(
                new ShelfCatalogs.Found("thing", "wikidata", "Q1", "Leica M6", "35 mm rangefinder camera", null,
                        "https://commons.wikimedia.org/wiki/Special:FilePath/Leica_M6_%28front%29.jpg?width=400",
                        "Photo: Jane Doe, CC BY-SA 4.0 (Wikimedia Commons)"),
                new ShelfCatalogs.Found("thing", "wikidata", "Q2", "Bag", "flexible container", null, null, null));
        assertThat(ShelfCatalogs.kindOf("wikidata", "Q1")).isEqualTo("thing");
        assertThat(ShelfCatalogs.kindOf("wikidata", "P31")).isNull();
    }

    @Test
    void readsIgdbGames() {
        assertThat(ShelfCatalogs.igdb(json("""
                [{"id": 119133, "name": "Elden Ring", "first_release_date": 1645747200, "cover": {"id": 1, "image_id": "co4jni"},
                  "involved_companies": [{"company": {"name": "Bandai Namco"}, "developer": false}, {"company": {"name": "FromSoftware"}, "developer": true}]},
                 {"id": 2, "name": "Bare"}]""")))
                .containsExactly(
                        new ShelfCatalogs.Found("game", "igdb", "119133", "Elden Ring", "FromSoftware", 2022,
                                "https://images.igdb.com/igdb/image/upload/t_cover_big/co4jni.jpg"),
                        new ShelfCatalogs.Found("game", "igdb", "2", "Bare", null, null, null));
    }

    @Test
    void keepsSearchWordsFromBecomingQuerySyntax() {
        assertThat(ShelfCatalogs.musicBrainzQuery("AC/DC: Back in Black (Live)"))
                .isEqualTo("(AC\\/DC\\: Back in Black \\(Live\\)) AND (primarytype:album OR primarytype:ep)");
        assertThat(ShelfCatalogs.igdbBody("Baldur's \"Gate\" 3\\"))
                .isEqualTo("search \"Baldur's Gate 3\"; fields name,first_release_date,cover.image_id,involved_companies.company.name,"
                        + "involved_companies.developer; where version_parent = null; limit 10;");
    }

    // Owner 2026-12-02: "show the rating like PG, PG13, 18+… for music can there be explicit indicator… for books…
    // some sort of ratings to show if people have generally liked it".

    @Test
    void readsAFilmsAgeRatingsAndAudienceScore() {
        ShelfCatalogs.Screen s = ShelfCatalogs.tmdbFacts(json("""
                {"vote_average": 8.234, "vote_count": 2104, "release_dates": {"results": [
                  {"iso_3166_1": "US", "release_dates": [{"certification": "", "type": 1}, {"certification": "PG-13", "type": 3}]},
                  {"iso_3166_1": "GB", "release_dates": [{"certification": "12A", "type": 3}, {"certification": "12", "type": 5}]},
                  {"iso_3166_1": "DE", "release_dates": [{"certification": "", "type": 3}]}
                ]}}"""), true);
        assertThat(s.ratings()).isEqualTo(Map.of("US", "PG-13", "GB", "12A"));
        assertThat(s.score()).isEqualTo(new ShelfCatalogs.Score(8.2, 10, 2104, "tmdb"));
        // Mine when there is one, else the US one, saying whose it is.
        assertThat(ShelfCatalogs.ratingFor(s.ratings(), "gb")).containsExactly("12A", "GB");
        assertThat(ShelfCatalogs.ratingFor(s.ratings(), "DE")).containsExactly("PG-13", "US");
        assertThat(ShelfCatalogs.ratingFor(s.ratings(), null)).containsExactly("PG-13", "US");
        assertThat(ShelfCatalogs.ratingFor(Map.of("GB", "15"), "FR")).containsExactly(null, null);
    }

    @Test
    void readsASeriesRatingsAndLeavesOutAScoreFromAFewVotes() {
        ShelfCatalogs.Screen s = ShelfCatalogs.tmdbFacts(json("""
                {"vote_average": 9.9, "vote_count": 4, "content_ratings": {"results": [
                  {"iso_3166_1": "US", "rating": "TV-MA"}, {"iso_3166_1": "AU", "rating": "MA 15+"}
                ]}}"""), false);
        assertThat(s.ratings()).isEqualTo(Map.of("US", "TV-MA", "AU", "MA 15+"));
        assertThat(s.score()).isNull();
    }

    @Test
    void readsOpenLibraryReadersRatings() {
        assertThat(ShelfCatalogs.openLibraryRating(json("""
                {"summary": {"average": 4.4375, "count": 48}, "counts": {"1": 1}}""")))
                .isEqualTo(new ShelfCatalogs.Score(4.4, 5, 48, "openlibrary"));
        assertThat(ShelfCatalogs.openLibraryRating(json("""
                {"summary": {"average": 5.0, "count": 1}}"""))).isNull();
        assertThat(ShelfCatalogs.openLibraryRating(json("""
                {"summary": {"average": null, "count": 0}}"""))).isNull();
    }

    @Test
    void findsWhetherDeezerMarksAnAlbumOrSongExplicit() {
        String answer = """
                {"data": [
                  {"title": "My Beautiful Dark Twisted Fantasy", "explicit_lyrics": false, "artist": {"name": "Kanye West"}},
                  {"title": "My Beautiful Dark Twisted Fantasy (Deluxe)", "explicit_lyrics": true, "artist": {"name": "Kanye West"}},
                  {"title": "My Beautiful Dark Twisted Fantasy", "explicit_lyrics": true, "artist": {"name": "Tribute Band"}}
                ]}""";
        // Any version by the same artist with the same title that's explicit makes it explicit.
        assertThat(ShelfCatalogs.deezerExplicit(json(answer), "My Beautiful Dark Twisted Fantasy", "Kanye West")).isTrue();
        assertThat(ShelfCatalogs.deezerExplicit(json("""
                {"data": [{"title": "Abbey Road (Remastered)", "explicit_lyrics": false, "artist": {"name": "The Beatles"}}]}"""),
                "Abbey Road", "The Beatles")).isFalse();
        // Not there (another artist's song of the same name): unknown, not "clean".
        assertThat(ShelfCatalogs.deezerExplicit(json(answer), "My Beautiful Dark Twisted Fantasy", "Someone Else")).isNull();
        assertThat(ShelfCatalogs.deezerExplicit(json("{\"data\": []}"), "x", null)).isNull();
    }

    @Test
    void matchesArtistsTheWayDeezerNamesThem() {
        assertThat(ShelfCatalogs.firstArtist("Jay-Z & Kanye West")).isEqualTo("Jay-Z");
        assertThat(ShelfCatalogs.firstArtist("Drake feat. Rihanna")).isEqualTo("Drake");
        assertThat(ShelfCatalogs.firstArtist(" ")).isNull();
        assertThat(ShelfCatalogs.sameArtist("Simon & Garfunkel", "Simon & Garfunkel")).isTrue();
        assertThat(ShelfCatalogs.sameArtist("JAY-Z", "Jay-Z & Kanye West")).isTrue();
        assertThat(ShelfCatalogs.sameArtist("Beyoncé", "Beyoncé")).isTrue();
        assertThat(ShelfCatalogs.sameArtist("Jay", "Kanye West")).isFalse();
        assertThat(ShelfCatalogs.sameArtist(null, "Kanye West")).isFalse();
        assertThat(ShelfCatalogs.matchKey("Something - 2019 Mix")).isEqualTo("something");
        assertThat(ShelfCatalogs.matchKey("Abbey Road [Super Deluxe]")).isEqualTo("abbeyroad");
        assertThat(ShelfCatalogs.matchKey("Help! (Remastered) (Live) - 2009 Remaster")).isEqualTo("help");
        assertThat(ShelfCatalogs.matchKey("Open (bracket never closed")).isEqualTo("openbracketneverclosed");
        assertThat(ShelfCatalogs.matchKey("Up-Tempo - Edit")).isEqualTo("uptempo");
        assertThat(ShelfCatalogs.firstArtist("Kanye West x Jay-Z")).isEqualTo("Kanye West");
        assertThat(ShelfCatalogs.firstArtist("A, B; C")).isEqualTo("A");
    }

    // CodeQL (PR #95): titles and bylines come from people and catalogues, so no pattern may take quadratic time.
    @Test
    void longOddTitlesAreQuick() {
        String tabs = "\t".repeat(200_000);
        String opens = "(".repeat(200_000);
        assertTimeoutPreemptively(Duration.ofSeconds(2), () -> {
            assertThat(ShelfCatalogs.matchKey("a" + tabs + "b")).isEqualTo("ab");
            assertThat(ShelfCatalogs.matchKey("\t-\t" + tabs)).isEqualTo("-");
            assertThat(ShelfCatalogs.matchKey(opens + "x")).isEqualTo("x");
            assertThat(ShelfCatalogs.firstArtist("a" + tabs + "b")).isEqualTo("a" + tabs + "b");
            assertThat(ShelfCatalogs.sameArtist("y", tabs + " x " + tabs)).isFalse();
        });
    }

    @Test
    void sourcesBelongToOneKind() {
        assertThat(ShelfCatalogs.kindOf("openlibrary", "OL1W")).isEqualTo("book");
        assertThat(ShelfCatalogs.kindOf("tmdb", "movie:1")).isEqualTo("film");
        assertThat(ShelfCatalogs.kindOf("tmdb", "tv:1")).isEqualTo("series");
        assertThat(ShelfCatalogs.kindOf("tmdb", "person:1")).isNull();
        assertThat(ShelfCatalogs.kindOf("musicbrainz", "x")).isEqualTo("album");
        assertThat(ShelfCatalogs.kindOf("musicbrainz", "recording:x")).isEqualTo("song");
        assertThat(ShelfCatalogs.kindOf("igdb", "1")).isEqualTo("game");
        assertThat(ShelfCatalogs.kindOf("steam", "1")).isNull();
    }
}
