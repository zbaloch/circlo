package com.circlo.server.shelf;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Shelf's catalogues, under {@code circlo.shelf.*}: all free for any use and none needs a key (owner 2026-12-12). The
 * addresses are only changed by tests (which serve the catalogues locally).
 *
 * @param openLibraryUrl    Open Library (books)
 * @param tvmazeUrl         TVmaze's API (series; CC BY-SA)
 * @param wikidataUrl       Wikidata's API (searching films, games, albums, songs and things; CC0)
 * @param wikidataQueryUrl  the Wikidata Query Service (SPARQL): details, age ratings and review scores
 * @param commonsUrl        Wikimedia Commons (photos' and posters' credits)
 */
@ConfigurationProperties("circlo.shelf")
public record ShelfProperties(String openLibraryUrl, String tvmazeUrl, String wikidataUrl, String wikidataQueryUrl, String commonsUrl) {

    public ShelfProperties {
        openLibraryUrl = or(openLibraryUrl, "https://openlibrary.org");
        tvmazeUrl = or(tvmazeUrl, "https://api.tvmaze.com");
        wikidataUrl = or(wikidataUrl, "https://www.wikidata.org");
        wikidataQueryUrl = or(wikidataQueryUrl, "https://query.wikidata.org");
        commonsUrl = or(commonsUrl, "https://commons.wikimedia.org");
    }

    private static String or(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value.strip().replaceAll("/+$", "");
    }
}
