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

    // Owner 2026-12-12: films, games, albums and songs from Wikidata (CC0) instead of TMDB, IGDB and MusicBrainz.

    @Test
    void picksEachKindFromAWikidataSearchByItsDescription() {
        assertThat(ShelfCatalogs.candidates(json("""
                {"search": [
                  {"id": "Q47703", "label": "The Godfather", "description": "1972 film directed by Francis Ford Coppola"},
                  {"id": "Q1", "label": "The Godfather", "description": "novel by Mario Puzo"},
                  {"id": "Q2", "label": "The Godfather", "description": "film series"},
                  {"id": "Q3", "label": "Godfather Soundtrack", "description": "film score soundtrack"},
                  {"id": "Q4", "label": "No description"},
                  {"id": "Q4051101", "label": "The Godfather", "description": "1991 video game based on the Godfather movie trilogy"},
                  {"id": "Q20382729", "label": "Spirited Away", "description": "2001 anime film directed by Hayao Miyazaki"}
                ]}"""), ShelfCatalogs.WikiKind.FILM)).extracting(c -> c[0] + " " + c[1])
                .containsExactly("Q47703 The Godfather", "Q20382729 Spirited Away");
        assertThat(ShelfCatalogs.candidates(json("""
                {"search": [
                  {"id": "Q64826862", "label": "Elden Ring", "description": "2022 video game developed by FromSoftware"},
                  {"id": "Q5", "label": "Elden Ring", "description": "video game franchise"},
                  {"id": "Q6", "label": "Elden Ring: Nightreign", "description": "2025 action role-playing video game"},
                  {"id": "Q7", "label": "Elden Ring", "description": "board game based on the video game"}
                ]}"""), ShelfCatalogs.WikiKind.GAME)).extracting(c -> c[0]).containsExactly("Q64826862", "Q6");
        JsonNode music = json("""
                {"search": [
                  {"id": "Q173643", "label": "Abbey Road", "description": "1969 studio album by the Beatles"},
                  {"id": "Q8", "label": "Abbey Road", "description": "street in London"},
                  {"id": "Q9", "label": "Something", "description": "1969 single by the Beatles"},
                  {"id": "Q10", "label": "Hey Ya!", "description": "2003 song by OutKast"},
                  {"id": "Q11", "label": "The Beatles discography", "description": "discography of albums and singles"},
                  {"id": "Q12", "label": "Live EP", "description": "EP by a band"}
                ]}""");
        assertThat(ShelfCatalogs.candidates(music, ShelfCatalogs.WikiKind.ALBUM)).extracting(c -> c[0]).containsExactly("Q173643", "Q12");
        assertThat(ShelfCatalogs.candidates(music, ShelfCatalogs.WikiKind.SONG)).extracting(c -> c[0]).containsExactly("Q9", "Q10");
    }

    @Test
    void readsDetailsFromWikidataInEnglishFirst() {
        Map<String, ShelfCatalogs.Details> d = ShelfCatalogs.details(json("""
                {"results": {"bindings": [
                  {"item": {"value": "http://www.wikidata.org/entity/Q83495"}, "mark": {"value": "603"},
                   "date": {"value": "1999-03-31T00:00:00Z"}, "by": {"value": "http://www.wikidata.org/entity/Q9545711"},
                   "byName": {"value": "Lana Wachowski", "xml:lang": "en"}, "label": {"value": "The Matrix", "xml:lang": "mul"}},
                  {"item": {"value": "http://www.wikidata.org/entity/Q83495"}, "date": {"value": "1999-06-11T00:00:00Z"},
                   "by": {"value": "http://www.wikidata.org/entity/Q9545711"}, "byName": {"value": "Lana W.", "xml:lang": "mul"},
                   "label": {"value": "The Matrix", "xml:lang": "en"}},
                  {"item": {"value": "http://www.wikidata.org/entity/Q83495"}, "by": {"value": "http://www.wikidata.org/entity/Q1"},
                   "byName": {"value": "Lilly Wachowski", "xml:lang": "en"}},
                  {"item": {"value": "http://www.wikidata.org/entity/Q151904"}, "date": {"value": "1925-01-01T00:00:00Z"},
                   "by": {"value": "http://www.wikidata.org/entity/Q2"}, "byName": {"value": "Sergei Eisenstein", "xml:lang": "en"},
                   "poster": {"value": "http://commons.wikimedia.org/wiki/Special:FilePath/Battleship%20Potemkin%20poster.jpg"},
                   "label": {"value": "Battleship Potemkin", "xml:lang": "en"}},
                  {"item": {"value": "http://www.wikidata.org/entity/Q24856"}, "label": {"value": "Film series", "xml:lang": "en"}}
                ]}}"""));
        assertThat(d.get("Q83495")).isEqualTo(new ShelfCatalogs.Details("The Matrix", 1999, List.of("Lana Wachowski", "Lilly Wachowski"), null, true));
        assertThat(d.get("Q151904")).isEqualTo(new ShelfCatalogs.Details("Battleship Potemkin", 1925, List.of("Sergei Eisenstein"),
                "Battleship Potemkin poster.jpg", true));
        // Neither a marking id nor a byline and a date: not one.
        assertThat(d.get("Q24856").isOne()).isFalse();

        ShelfCatalogs.Found potemkin = ShelfCatalogs.found(ShelfCatalogs.WikiKind.FILM, "Q151904", "Battleship Potemkin", d.get("Q151904"),
                Map.of("Battleship Potemkin poster.jpg", "Photo: Goskino, Public domain (Wikimedia Commons)"));
        assertThat(potemkin).isEqualTo(new ShelfCatalogs.Found("film", "wikidata", "film:Q151904", "Battleship Potemkin", "Sergei Eisenstein",
                1925, "https://commons.wikimedia.org/wiki/Special:FilePath/Battleship_Potemkin_poster.jpg?width=400",
                "Photo: Goskino, Public domain (Wikimedia Commons)"));
        ShelfCatalogs.Found album = ShelfCatalogs.found(ShelfCatalogs.WikiKind.ALBUM, "Q173643", "Abbey Road",
                new ShelfCatalogs.Details("Abbey Road", 1969, List.of("The Beatles"), null, true), Map.of());
        assertThat(album).isEqualTo(new ShelfCatalogs.Found("album", "wikidata", "album:Q173643", "Abbey Road", "The Beatles", 1969, null, null));
    }

    // The Query Service is often slow or down (2026-12-12); a search then uses what the label search said.
    @Test
    void makesAnEntryFromItsDescriptionWhenTheDetailsDontCome() {
        assertThat(ShelfCatalogs.fromDescription(ShelfCatalogs.WikiKind.FILM, "Q47703", "The Godfather", "1972 film directed by Francis Ford Coppola"))
                .isEqualTo(new ShelfCatalogs.Found("film", "wikidata", "film:Q47703", "The Godfather", "Francis Ford Coppola", 1972, null, null));
        assertThat(ShelfCatalogs.fromDescription(ShelfCatalogs.WikiKind.ALBUM, "Q173643", "Abbey Road", "1969 studio album by the Beatles"))
                .isEqualTo(new ShelfCatalogs.Found("album", "wikidata", "album:Q173643", "Abbey Road", "The Beatles", 1969, null, null));
        assertThat(ShelfCatalogs.fromDescription(ShelfCatalogs.WikiKind.FILM, "Q1", "Dune", "film by Denis Villeneuve, based on the novel by Frank Herbert")
                .byline()).isEqualTo("Denis Villeneuve");
        ShelfCatalogs.Found bare = ShelfCatalogs.fromDescription(ShelfCatalogs.WikiKind.GAME, "Q2", "Tetris", "puzzle video game");
        assertThat(bare.year()).isNull();
        assertThat(bare.byline()).isNull();
        assertTimeoutPreemptively(Duration.ofSeconds(2), () ->
                ShelfCatalogs.fromDescription(ShelfCatalogs.WikiKind.SONG, "Q3", "x", "by " + "by ".repeat(100_000)));
    }

    @Test
    void asksForEachKindsBylineAndMarkingId() {
        assertThat(ShelfCatalogs.detailsQuery(List.of("Q1", "Q2"), ShelfCatalogs.WikiKind.FILM)).contains("VALUES ?item { wd:Q1 wd:Q2 }")
                .contains("wdt:P4947 ?mark").contains("wdt:P57 ?by").contains("wdt:P3383 ?poster");
        assertThat(ShelfCatalogs.detailsQuery(List.of("Q1"), ShelfCatalogs.WikiKind.GAME)).contains("wdt:P5794 ?mark").contains("wdt:P178 ?by")
                .doesNotContain("?poster }");
        assertThat(ShelfCatalogs.detailsQuery(List.of("Q1"), ShelfCatalogs.WikiKind.SONG)).contains("wdt:P436 ?mark").contains("wdt:P175 ?by");
    }

    @Test
    void findsWhereOldCatalogueEntriesAreNow() {
        String query = ShelfCatalogs.oldQuery(List.of(new ShelfCatalogs.Old("tmdb", "movie:603", "film", "The Matrix", null, 1999),
                new ShelfCatalogs.Old("tmdb", "tv:1399", "series", "Game of Thrones", "HBO", 2011),
                new ShelfCatalogs.Old("musicbrainz", "9162580e-5df4-32de-80cc-f45a8d8a9b1d", "album", "Abbey Road", "The Beatles", 1969)));
        assertThat(query).contains("VALUES ?old { \"603\" } ?item wdt:P4947").contains("VALUES ?old { \"1399\" } ?item wdt:P4983")
                .contains("VALUES ?old { \"9162580e-5df4-32de-80cc-f45a8d8a9b1d\" } ?item wdt:P436");
        assertThat(ShelfCatalogs.oldMatches(json("""
                {"results": {"bindings": [
                  {"kind": {"value": "tmdb:movie"}, "old": {"value": "603"}, "item": {"value": "http://www.wikidata.org/entity/Q83495"}},
                  {"kind": {"value": "tmdb:tv"}, "old": {"value": "1399"}, "item": {"value": "http://www.wikidata.org/entity/Q23572"},
                   "tvmaze": {"value": "82"}, "imdb": {"value": "tt0944947"}},
                  {"kind": {"value": "musicbrainz"}, "old": {"value": "rg1"}, "item": {"value": "http://www.wikidata.org/entity/Q173643"}}
                ]}}"""))).satisfies(m -> {
                    assertThat(m.get("tmdb:movie:603")).containsExactly("Q83495", null, null);
                    assertThat(m.get("tmdb:tv:1399")).containsExactly("Q23572", "82", "tt0944947");
                    assertThat(m.get("musicbrainz:rg1")).containsExactly("Q173643", null, null);
                });
    }

    @Test
    void takesAnEntryFoundByTitleOnlyWhenYearAndBylineAgree() {
        ShelfCatalogs.Old song = new ShelfCatalogs.Old("musicbrainz", "recording:r1", "song", "Hey Ya!", "OutKast", 2003);
        assertThat(ShelfCatalogs.sameWork(song, new ShelfCatalogs.Found("song", "wikidata", "song:Q1", "Hey Ya", "Outkast", 2003, null))).isTrue();
        assertThat(ShelfCatalogs.sameWork(song, new ShelfCatalogs.Found("song", "wikidata", "song:Q2", "Hey Ya!", "A Tribute", 2003, null))).isFalse();
        assertThat(ShelfCatalogs.sameWork(song, new ShelfCatalogs.Found("song", "wikidata", "song:Q3", "Hey Ya!", "OutKast", 2004, null))).isFalse();
        assertThat(ShelfCatalogs.sameWork(song, new ShelfCatalogs.Found("song", "wikidata", "song:Q4", "Hey Ya!", null, 2003, null))).isFalse();
        // IGDB's byline was the developer; "FromSoftware" and "FromSoftware, Inc." agree.
        ShelfCatalogs.Old game = new ShelfCatalogs.Old("igdb", "119133", "game", "Elden Ring", "FromSoftware, Inc.", 2022);
        assertThat(ShelfCatalogs.sameWork(game, new ShelfCatalogs.Found("game", "wikidata", "game:Q5", "Elden Ring", "FromSoftware", null, null))).isTrue();
        assertThat(ShelfCatalogs.sameWork(new ShelfCatalogs.Old("igdb", "1", "game", "Elden Ring", null, null),
                new ShelfCatalogs.Found("game", "wikidata", "game:Q6", "Elden Ring: Nightreign", "FromSoftware", 2025, null))).isFalse();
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
                ]}}"""), "film");
        // The latest rating given (IE); the cinema certificate over the home one; a description made short; what isn't
        // an age left out.
        assertThat(s.ratings()).isEqualTo(Map.of("US", "PG-13", "GB", "12A", "DE", "FSK 12", "ES", "12+", "IE", "15A"));
        // IMDb's latest score, then Rotten Tomatoes' Tomatometer (not its average rating); Metacritic only for games.
        assertThat(s.scores()).containsExactly(new ShelfCatalogs.Score(8.8, 10, 2_800_000, "imdb"),
                new ShelfCatalogs.Score(87, 100, 364, "rottentomatoes"));
        // Mine when there is one, else the US one, saying whose it is.
        assertThat(ShelfCatalogs.ratingFor(s.ratings(), "gb")).containsExactly("12A", "GB");
        assertThat(ShelfCatalogs.ratingFor(s.ratings(), "PK")).containsExactly("PG-13", "US");
        assertThat(ShelfCatalogs.ratingFor(s.ratings(), null)).containsExactly("PG-13", "US");
        assertThat(ShelfCatalogs.ratingFor(Map.of("GB", "15"), "FR")).containsExactly(null, null);
    }

    @Test
    void readsAGamesAgeRatingsAndMetacriticScore() {
        ShelfCatalogs.Screen s = ShelfCatalogs.wikidataScreen(json("""
                {"results": {"bindings": [
                  {"country": {"value": "US"}, "rating": {"value": "Mature 17+", "xml:lang": "en"}},
                  {"country": {"value": "GB"}, "rating": {"value": "PEGI 16", "xml:lang": "en"}},
                  {"country": {"value": "DE"}, "rating": {"value": "USK 16", "xml:lang": "en"}},
                  {"score": {"value": "96/100"}, "by": {"value": "http://www.wikidata.org/entity/Q150248"}, "n": {"value": "93"}},
                  {"score": {"value": "94/100"}, "by": {"value": "http://www.wikidata.org/entity/Q150248"}, "n": {"value": "21"}},
                  {"score": {"value": "9.1/10"}, "by": {"value": "http://www.wikidata.org/entity/Q37312"}, "n": {"value": "500"}}
                ]}}"""), "game");
        assertThat(s.ratings()).isEqualTo(Map.of("US", "Mature 17+", "GB", "PEGI 16", "DE", "USK 16"));
        // Taken the same day: the platform with most reviews. A game shows only Metacritic's.
        assertThat(s.scores()).containsExactly(new ShelfCatalogs.Score(96, 100, 93, "metacritic"));
        assertThat(ShelfCatalogs.score("metacritic", "96%", null)).isNull();
        assertThat(ShelfCatalogs.score("metacritic", "12/100", "3")).isNull();
        // PEGI's countries share one property; Germany asks USK's.
        String query = ShelfCatalogs.screenQuery("Q64826862", null, "game");
        assertThat(query).contains("(p:P908 ps:P908 \"IE\")").contains("(p:P914 ps:P914 \"DE\")").contains("wd:Q150248")
                .doesNotContain("P1657").doesNotContain("wd:Q37312");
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
        assertThat(ShelfCatalogs.screenQuery("Q25188", null, "film")).contains("VALUES ?item { wd:Q25188 }").contains("(p:P1657 ps:P1657 \"US\")")
                .contains("wd:Q37312, wd:Q105584");
        assertThat(ShelfCatalogs.screenQuery(null, "tt0944947", "series")).contains("?item wdt:P345 \"tt0944947\" .");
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
    void readsATmdbFilmsRatingsScoreAndImdbId() {
        ShelfCatalogs.TmdbFilm f = ShelfCatalogs.tmdbFilm(json("""
                {"id": 1, "imdb_id": "tt3464902", "vote_average": 7.04, "vote_count": 6000, "release_dates": {"results": [
                  {"iso_3166_1": "GB", "release_dates": [{"certification": "18", "type": 5}, {"certification": "15", "type": 3}]},
                  {"iso_3166_1": "US", "release_dates": [{"certification": "", "type": 3}, {"certification": "R", "type": 4}]},
                  {"iso_3166_1": "FR", "release_dates": [{"certification": "", "type": 3}]}]}}"""));
        assertThat(f.ratings()).isEqualTo(java.util.Map.of("GB", "15", "US", "R"));
        assertThat(f.score()).isEqualTo(new ShelfCatalogs.Score(7.0, 10, 6000, "tmdb"));
        assertThat(f.imdb()).isEqualTo("tt3464902");
        // Too few votes say little, and an odd IMDb id is never put in a query.
        ShelfCatalogs.TmdbFilm odd = ShelfCatalogs.tmdbFilm(json("""
                {"id": 2, "imdb_id": "tt1\\" }", "vote_average": 9, "vote_count": 3}"""));
        assertThat(odd.score()).isNull();
        assertThat(odd.imdb()).isNull();
    }

    @Test
    void takesOnlyPlainPosterAndCoverAddresses() {
        assertThat(ShelfCatalogs.tmdbFound(json("""
                {"id": 603, "title": "The Matrix", "release_date": "1999-03-31", "poster_path": "/a_b.jpg"}""")))
                .isEqualTo(new ShelfCatalogs.Found("film", "tmdb", "movie:603", "The Matrix", null, 1999, "https://image.tmdb.org/t/p/w342/a_b.jpg"));
        assertThat(ShelfCatalogs.tmdbFound(json("""
                {"id": 603, "title": "The Matrix", "poster_path": "//evil.example/x?y"}""")).cover()).isNull();
        assertThat(ShelfCatalogs.igdb(json("""
                [{"id": 1331, "name": "Limbo", "first_release_date": 1279670400, "cover": {"image_id": "../x"}}]""")).get(0))
                .isEqualTo(new ShelfCatalogs.Found("game", "igdb", "1331", "Limbo", null, 2010, null));
        assertThat(ShelfCatalogs.igdbBody("a\"; fields *; where \\ x")).startsWith("search \"a; fields *; where  x\"; fields name,");
    }

    @Test
    void sourcesBelongToOneKind() {
        assertThat(ShelfCatalogs.kindOf("openlibrary", "OL1W")).isEqualTo("book");
        assertThat(ShelfCatalogs.kindOf("wikidata", "film:Q25188")).isEqualTo("film");
        assertThat(ShelfCatalogs.kindOf("wikidata", "Q25188")).isEqualTo("thing");
        assertThat(ShelfCatalogs.kindOf("wikidata", "film:25188")).isNull();
        assertThat(ShelfCatalogs.kindOf("tvmaze", "82")).isEqualTo("series");
        assertThat(ShelfCatalogs.kindOf("tvmaze", "tv:82")).isNull();
        assertThat(ShelfCatalogs.kindOf("wikidata", "game:Q64826862")).isEqualTo("game");
        assertThat(ShelfCatalogs.kindOf("wikidata", "album:Q173643")).isEqualTo("album");
        assertThat(ShelfCatalogs.kindOf("wikidata", "song:Q1")).isEqualTo("song");
        assertThat(ShelfCatalogs.kindOf("wikidata", "thing:Q1")).isNull();
        // TMDB for films and IGDB for games, back since 2026-12-26; TMDB's series and MusicBrainz's entries stay moved off.
        assertThat(ShelfCatalogs.kindOf("tmdb", "movie:1")).isEqualTo("film");
        assertThat(ShelfCatalogs.kindOf("tmdb", "tv:1")).isNull();
        assertThat(ShelfCatalogs.kindOf("tmdb", "movie:x")).isNull();
        assertThat(ShelfCatalogs.kindOf("igdb", "1")).isEqualTo("game");
        assertThat(ShelfCatalogs.kindOf("igdb", "limbo")).isNull();
        assertThat(ShelfCatalogs.kindOf("musicbrainz", "9162580e-5df4-32de-80cc-f45a8d8a9b1d")).isNull();
        assertThat(ShelfCatalogs.kindOf("musicbrainz", "recording:x")).isNull();
        assertThat(ShelfCatalogs.kindOf("steam", "1")).isNull();
    }
}
