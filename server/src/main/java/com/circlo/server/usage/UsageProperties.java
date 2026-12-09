package com.circlo.server.usage;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Anonymous usage counts sent to NeatStats, under {@code circlo.usage.*} (CIRCLO_NEATSTATS_*). Off unless the key and
 * site are both set.
 *
 * @param neatstatsKey  an API key from the NeatStats account page
 * @param neatstatsSite the NeatStats site the counts go to (its domain, as added in NeatStats)
 * @param neatstatsUrl  where NeatStats is (default https://neatstats.net; tests point it at localhost)
 */
@ConfigurationProperties("circlo.usage")
public record UsageProperties(String neatstatsKey, String neatstatsSite, String neatstatsUrl) {

    public UsageProperties {
        neatstatsUrl = neatstatsUrl == null || neatstatsUrl.isBlank() ? "https://neatstats.net" : neatstatsUrl.strip();
        neatstatsSite = neatstatsSite == null ? null : neatstatsSite.strip();
    }

    public boolean configured() {
        return neatstatsKey != null && !neatstatsKey.isBlank() && neatstatsSite != null && !neatstatsSite.isBlank();
    }

    @Override
    public String toString() {
        return "UsageProperties[site=" + neatstatsSite + ", key redacted]";
    }
}
