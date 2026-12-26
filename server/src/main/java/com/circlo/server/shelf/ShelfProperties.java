package com.circlo.server.shelf;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Shelf's catalogues, under {@code circlo.shelf.*}. The addresses are only changed by tests (which serve the catalogues
 * locally). TMDB and IGDB are free only while Circlo takes no money (owner 2026-12-26): without their keys films and
 * games come from Wikidata, which needs none, and entries already on Shelves move there ({@link ShelfCatalogMove}).
 *
 * @param openLibraryUrl    Open Library (books)
 * @param tvmazeUrl         TVmaze's API (series; CC BY-SA)
 * @param wikidataUrl       Wikidata's API (searching albums, songs, things, and films and games without keys; CC0)
 * @param wikidataQueryUrl  the Wikidata Query Service (SPARQL): details, age ratings and review scores
 * @param commonsUrl        Wikimedia Commons (photos' and posters' credits)
 * @param tmdbToken         TMDB API read access token (films)
 * @param igdbClientId      a Twitch developer app's client id (IGDB, games)
 * @param igdbClientSecret  its client secret
 */
@ConfigurationProperties("circlo.shelf")
public record ShelfProperties(String openLibraryUrl, String tvmazeUrl, String wikidataUrl, String wikidataQueryUrl, String commonsUrl,
        String tmdbUrl, String tmdbToken, String igdbUrl, String twitchUrl, String igdbClientId, String igdbClientSecret) {

    public ShelfProperties {
        openLibraryUrl = or(openLibraryUrl, "https://openlibrary.org");
        tvmazeUrl = or(tvmazeUrl, "https://api.tvmaze.com");
        wikidataUrl = or(wikidataUrl, "https://www.wikidata.org");
        wikidataQueryUrl = or(wikidataQueryUrl, "https://query.wikidata.org");
        commonsUrl = or(commonsUrl, "https://commons.wikimedia.org");
        tmdbUrl = or(tmdbUrl, "https://api.themoviedb.org");
        igdbUrl = or(igdbUrl, "https://api.igdb.com");
        twitchUrl = or(twitchUrl, "https://id.twitch.tv");
        tmdbToken = tmdbToken == null ? "" : tmdbToken.strip();
        igdbClientId = igdbClientId == null ? "" : igdbClientId.strip();
        igdbClientSecret = igdbClientSecret == null ? "" : igdbClientSecret.strip();
    }

    /** Whether films come from TMDB. */
    public boolean tmdb() {
        return !tmdbToken.isEmpty();
    }

    /** Whether games come from IGDB. */
    public boolean igdb() {
        return !igdbClientId.isEmpty() && !igdbClientSecret.isEmpty();
    }

    /** Never the keys (a record would print them). */
    @Override
    public String toString() {
        return "ShelfProperties[tmdb=" + tmdb() + ", igdb=" + igdb() + "]";
    }

    private static String or(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value.strip().replaceAll("/+$", "");
    }
}
