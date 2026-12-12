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

    // Owner 2026-12-12: films and series from free catalogues (Wikidata, TVmaze) instead of TMDB.

    @Test
    void readsTvmazeSeriesWithWhoShowsThem() {
        assertThat(ShelfCatalogs.tvmaze(json("""
                [{"score": 0.9, "show": {"id": 82, "name": "Game of Thrones", "premiered": "2011-04-17", "network": {"name": "HBO"},
                   "image": {"medium": "https://static.tvmaze.com/uploads/images/medium_portrait/498/1245274.jpg"}}},
                 {"score": 0.8, "show": {"id": 44933, "name": "Severance", "premiered": "2022-02-18", "network": null,
                   "webChannel": {"name": "Apple TV"}, "image": {"medium": "http://elsewhere.example/x.jpg"}}},
                 {"score": 0.1, "show": {"name": "No id is skipped"}}]""")))
                .containsExactly(
                        new ShelfCatalogs.Found("series", "tvmaze", "82", "Game of Thrones", "HBO", 2011,
                                "https://static.tvmaze.com/uploads/images/medium_portrait/498/1245274.jpg"),
                        // Only TVmaze's own image addresses are kept.
                        new ShelfCatalogs.Found("series", "tvmaze", "44933", "Severance", "Apple TV", 2022, null));
    }

    @Test
    void picksFilmsFromAWikidataSearchByTheirDescriptions() {
        assertThat(ShelfCatalogs.filmCandidates(json("""
                {"search": [
                  {"id": "Q47703", "label": "The Godfather", "description": "1972 film directed by Francis Ford Coppola"},
                  {"id": "Q1", "label": "The Godfather", "description": "novel by Mario Puzo"},
                  {"id": "Q2", "label": "The Godfather", "description": "film series"},
                  {"id": "Q3", "label": "Godfather Soundtrack", "description": "film score soundtrack"},
                  {"id": "Q4", "label": "No description"},
                  {"id": "Q20382729", "label": "Spirited Away", "description": "2001 anime film directed by Hayao Miyazaki"}
                ]}"""))).extracting(c -> c[0] + " " + c[1]).containsExactly("Q47703 The Godfather", "Q20382729 Spirited Away");
    }

    @Test
    void readsFilmsDetailsFromWikidataInEnglishFirst() {
        Map<String, ShelfCatalogs.FilmDetails> d = ShelfCatalogs.filmDetails(json("""
                {"results": {"bindings": [
                  {"item": {"value": "http://www.wikidata.org/entity/Q83495"}, "tmdb": {"value": "603"},
                   "date": {"value": "1999-03-31T00:00:00Z"}, "dir": {"value": "http://www.wikidata.org/entity/Q9545711"},
                   "dirName": {"value": "Lana Wachowski", "xml:lang": "en"}, "label": {"value": "The Matrix", "xml:lang": "mul"}},
                  {"item": {"value": "http://www.wikidata.org/entity/Q83495"}, "date": {"value": "1999-06-11T00:00:00Z"},
                   "dir": {"value": "http://www.wikidata.org/entity/Q9545711"}, "dirName": {"value": "Lana W.", "xml:lang": "mul"},
                   "label": {"value": "The Matrix", "xml:lang": "en"}},
                  {"item": {"value": "http://www.wikidata.org/entity/Q83495"}, "dir": {"value": "http://www.wikidata.org/entity/Q1"},
                   "dirName": {"value": "Lilly Wachowski", "xml:lang": "en"}},
                  {"item": {"value": "http://www.wikidata.org/entity/Q151904"}, "date": {"value": "1925-01-01T00:00:00Z"},
                   "dir": {"value": "http://www.wikidata.org/entity/Q2"}, "dirName": {"value": "Sergei Eisenstein", "xml:lang": "en"},
                   "poster": {"value": "http://commons.wikimedia.org/wiki/Special:FilePath/Battleship%20Potemkin%20poster.jpg"},
                   "label": {"value": "Battleship Potemkin", "xml:lang": "en"}},
                  {"item": {"value": "http://www.wikidata.org/entity/Q24856"}, "label": {"value": "Film series", "xml:lang": "en"}}
                ]}}"""));
        assertThat(d.get("Q83495")).isEqualTo(new ShelfCatalogs.FilmDetails("The Matrix", 1999, List.of("Lana Wachowski", "Lilly Wachowski"), null, true));
        assertThat(d.get("Q151904")).isEqualTo(new ShelfCatalogs.FilmDetails("Battleship Potemkin", 1925, List.of("Sergei Eisenstein"),
                "Battleship Potemkin poster.jpg", true));
        // Neither a TMDB film id nor a director and a date: not a film.
        assertThat(d.get("Q24856").film()).isFalse();

        ShelfCatalogs.Found potemkin = ShelfCatalogs.film("Q151904", "Battleship Potemkin", d.get("Q151904"),
                Map.of("Battleship Potemkin poster.jpg", "Photo: Goskino, Public domain (Wikimedia Commons)"));
        assertThat(potemkin).isEqualTo(new ShelfCatalogs.Found("film", "wikidata", "film:Q151904", "Battleship Potemkin", "Sergei Eisenstein",
                1925, "https://commons.wikimedia.org/wiki/Special:FilePath/Battleship_Potemkin_poster.jpg?width=400",
                "Photo: Goskino, Public domain (Wikimedia Commons)"));
    }

    @Test
    void findsWhereTmdbEntriesAreNow() {
        String query = ShelfCatalogs.tmdbQuery(List.of("movie:603", "tv:1399"));
        assertThat(query).contains("VALUES ?tmdb { \"603\" } ?item wdt:P4947").contains("VALUES ?tmdb { \"1399\" } ?item wdt:P4983");
        assertThat(ShelfCatalogs.tmdbMatches(json("""
                {"results": {"bindings": [
                  {"kind": {"value": "movie"}, "tmdb": {"value": "603"}, "item": {"value": "http://www.wikidata.org/entity/Q83495"}},
                  {"kind": {"value": "tv"}, "tmdb": {"value": "1399"}, "item": {"value": "http://www.wikidata.org/entity/Q23572"},
                   "tvmaze": {"value": "82"}, "imdb": {"value": "tt0944947"}}
                ]}}"""))).satisfies(m -> {
                    assertThat(m.get("movie:603")).containsExactly("Q83495", null, null);
                    assertThat(m.get("tv:1399")).containsExactly("Q23572", "82", "tt0944947");
                });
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

    // Owner 2026-12-12: "would i get ratings like pg and the rotten tomatoes or imdb as well? ensure those ratings are
    // shown too from free resources." Wikidata (CC0) has both, and each country's age ratings.

    @Test
    void readsAFilmsAgeRatingsAndReviewScoresFromWikidata() {
        ShelfCatalogs.Screen s = ShelfCatalogs.wikidataScreen(json("""
                {"results": {"bindings": [
                  {"country": {"value": "US"}, "rating": {"value": "PG-13", "xml:lang": "en"}},
                  {"country": {"value": "GB"}, "rating": {"value": "12A certificate", "xml:lang": "en"}},
                  {"country": {"value": "GB"}, "rating": {"value": "12 certificate", "xml:lang": "en"}},
                  {"country": {"value": "DE"}, "rating": {"value": "FSK 12", "xml:lang": "mul"}},
                  {"country": {"value": "ES"}, "rating": {"value": "not recommended for children under 12", "xml:lang": "en"}},
                  {"country": {"value": "FR"}, "rating": {"value": "warning", "xml:lang": "en"}},
                  {"country": {"value": "IE"}, "rating": {"value": "18", "xml:lang": "en"}, "since": {"value": "1987-11-30T00:00:00Z"}},
                  {"country": {"value": "IE"}, "rating": {"value": "15A", "xml:lang": "en"}, "since": {"value": "2008-02-06T00:00:00Z"}},
                  {"score": {"value": "8.7/10"}, "by": {"value": "http://www.wikidata.org/entity/Q37312"}, "when": {"value": "2025-01-01T00:00:00Z"},
                   "n": {"value": "2000000"}},
                  {"score": {"value": "8.8/10"}, "by": {"value": "http://www.wikidata.org/entity/Q37312"}, "when": {"value": "2026-02-21T00:00:00Z"},
                   "n": {"value": "+2800000"}},
                  {"score": {"value": "8.1/10"}, "by": {"value": "http://www.wikidata.org/entity/Q105584"}, "when": {"value": "2021-09-04T00:00:00Z"}},
                  {"score": {"value": "87%"}, "by": {"value": "http://www.wikidata.org/entity/Q105584"}, "when": {"value": "2022-11-29T00:00:00Z"},
                   "n": {"value": "364"}},
                  {"score": {"value": "74/100"}, "by": {"value": "http://www.wikidata.org/entity/Q150248"}}
                ]}}"""));
        // The latest rating given (IE); the cinema certificate over the home one; a description made short; what isn't
        // an age left out.
        assertThat(s.ratings()).isEqualTo(Map.of("US", "PG-13", "GB", "12A", "DE", "FSK 12", "ES", "12+", "IE", "15A"));
        // IMDb's latest score, then Rotten Tomatoes' Tomatometer (not its average rating); Metacritic isn't shown.
        assertThat(s.scores()).containsExactly(new ShelfCatalogs.Score(8.8, 10, 2_800_000, "imdb"),
                new ShelfCatalogs.Score(87, 100, 364, "rottentomatoes"));
        // Mine when there is one, else the US one, saying whose it is.
        assertThat(ShelfCatalogs.ratingFor(s.ratings(), "gb")).containsExactly("12A", "GB");
        assertThat(ShelfCatalogs.ratingFor(s.ratings(), "PK")).containsExactly("PG-13", "US");
        assertThat(ShelfCatalogs.ratingFor(s.ratings(), null)).containsExactly("PG-13", "US");
        assertThat(ShelfCatalogs.ratingFor(Map.of("GB", "15"), "FR")).containsExactly(null, null);
    }

    @Test
    void shortensRatingsTheWayPeopleSayThem() {
        assertThat(ShelfCatalogs.shortRating("R")).isEqualTo("R");
        assertThat(ShelfCatalogs.shortRating("MA 15+")).isEqualTo("MA 15+");
        assertThat(ShelfCatalogs.shortRating("15 certificate")).isEqualTo("15");
        assertThat(ShelfCatalogs.shortRating("For ages 15 and up")).isEqualTo("15+");
        assertThat(ShelfCatalogs.shortRating("no minors under twelve")).isEqualTo("12+");
        assertThat(ShelfCatalogs.shortRating("free for all ages")).isEqualTo("All ages");
        assertThat(ShelfCatalogs.shortRating("general audiences")).isEqualTo("All ages");
        assertThat(ShelfCatalogs.shortRating("Suitable for a general audience, but not recommended for children under 7")).isEqualTo("7+");
        assertThat(ShelfCatalogs.shortRating("Some long description with no age")).isNull();
    }

    @Test
    void leavesOutScoresFromAFewAndUsesTvmazesOnlyWithoutImdbs() {
        assertThat(ShelfCatalogs.score("imdb", "9.9/10", "4")).isNull();
        assertThat(ShelfCatalogs.score("rottentomatoes", "100%", "3")).isNull();
        assertThat(ShelfCatalogs.score("rottentomatoes", "89%", null)).isEqualTo(new ShelfCatalogs.Score(89, 100, 0, "rottentomatoes"));
        assertThat(ShelfCatalogs.score("imdb", "B+", null)).isNull();

        JsonNode show = json("""
                {"rating": {"average": 7.66}, "externals": {"imdb": "tt11280740"}}""");
        assertThat(ShelfCatalogs.withTvmazeScore(ShelfCatalogs.Screen.NONE, show).scores())
                .containsExactly(new ShelfCatalogs.Score(7.7, 10, 0, "tvmaze"));
        ShelfCatalogs.Screen withImdb = new ShelfCatalogs.Screen(Map.of(), List.of(new ShelfCatalogs.Score(8.7, 10, 1_000, "imdb")));
        assertThat(ShelfCatalogs.withTvmazeScore(withImdb, show)).isEqualTo(withImdb);
    }

    @Test
    void asksWikidataOnlyAboutCheckedIds() {
        assertThat(ShelfCatalogs.screenQuery("Q25188", null)).contains("VALUES ?item { wd:Q25188 }").contains("(p:P1657 ps:P1657 \"US\")")
                .contains("wd:Q37312, wd:Q105584");
        assertThat(ShelfCatalogs.screenQuery(null, "tt0944947")).contains("?item wdt:P345 \"tt0944947\" .");
        assertThat(ShelfCatalogs.filmQuery(List.of("Q1", "Q2"))).contains("VALUES ?item { wd:Q1 wd:Q2 }");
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
        assertThat(ShelfCatalogs.kindOf("wikidata", "film:Q25188")).isEqualTo("film");
        assertThat(ShelfCatalogs.kindOf("wikidata", "Q25188")).isEqualTo("thing");
        assertThat(ShelfCatalogs.kindOf("wikidata", "film:25188")).isNull();
        assertThat(ShelfCatalogs.kindOf("tvmaze", "82")).isEqualTo("series");
        assertThat(ShelfCatalogs.kindOf("tvmaze", "tv:82")).isNull();
        // TMDB entries are moved off (ShelfTmdbMove); none is taken any more.
        assertThat(ShelfCatalogs.kindOf("tmdb", "movie:1")).isNull();
        assertThat(ShelfCatalogs.kindOf("musicbrainz", "x")).isEqualTo("album");
        assertThat(ShelfCatalogs.kindOf("musicbrainz", "recording:x")).isEqualTo("song");
        assertThat(ShelfCatalogs.kindOf("igdb", "1")).isEqualTo("game");
        assertThat(ShelfCatalogs.kindOf("steam", "1")).isNull();
    }
}
