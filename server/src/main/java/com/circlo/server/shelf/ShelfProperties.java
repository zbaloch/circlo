package com.circlo.server.shelf;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Shelf's catalogues, under {@code circlo.shelf.*}. The addresses are only changed by tests (which serve the catalogues
 * locally). A catalogue that needs a key and has none is add-by-name only.
 *
 * @param tmdbToken        TMDB API read access token (films and series)
 * @param igdbClientId     a Twitch developer app's client id (IGDB, games)
 * @param igdbClientSecret its client secret
 * @param deezerUrl        Deezer's public API (no key), asked only whether an album or song is explicit
 */
@ConfigurationProperties("circlo.shelf")
public record ShelfProperties(String openLibraryUrl, String tmdbUrl, String tmdbToken, String musicBrainzUrl, String igdbUrl,
        String twitchUrl, String igdbClientId, String igdbClientSecret, String wikidataUrl, String commonsUrl, String deezerUrl) {

    public ShelfProperties {
        openLibraryUrl = or(openLibraryUrl, "https://openlibrary.org");
        tmdbUrl = or(tmdbUrl, "https://api.themoviedb.org");
        musicBrainzUrl = or(musicBrainzUrl, "https://musicbrainz.org");
        igdbUrl = or(igdbUrl, "https://api.igdb.com");
        twitchUrl = or(twitchUrl, "https://id.twitch.tv");
        wikidataUrl = or(wikidataUrl, "https://www.wikidata.org");
        commonsUrl = or(commonsUrl, "https://commons.wikimedia.org");
        deezerUrl = or(deezerUrl, "https://api.deezer.com");
        tmdbToken = tmdbToken == null ? "" : tmdbToken.strip();
        igdbClientId = igdbClientId == null ? "" : igdbClientId.strip();
        igdbClientSecret = igdbClientSecret == null ? "" : igdbClientSecret.strip();
    }

    private static String or(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value.strip().replaceAll("/+$", "");
    }
}
