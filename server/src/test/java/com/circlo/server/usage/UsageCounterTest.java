package com.circlo.server.usage;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class UsageCounterTest {

    static final UsageProperties ON = new UsageProperties("key", "usage.example.test", "http://127.0.0.1:9");

    @Test
    void offUnlessKeyAndSiteAreSet() {
        assertThat(new UsageCounter(new UsageProperties(null, null, null), ids -> Map.of()).enabled()).isFalse();
        assertThat(new UsageCounter(new UsageProperties("key", " ", null), ids -> Map.of()).enabled()).isFalse();
        UsageCounter off = new UsageCounter(new UsageProperties("", "usage.example.test", null), ids -> Map.of());
        off.record("posts/created", UUID.randomUUID());
        assertThat(off.queued()).isZero();
        assertThat(new UsageCounter(ON, ids -> Map.of()).enabled()).isTrue();
    }

    @Test
    void neverHoldsMoreThanACapWhileNeatStatsIsUnreachable() {
        UsageCounter c = new UsageCounter(ON, ids -> Map.of());
        for (int i = 0; i < UsageCounter.MAX_QUEUED + 50; i++) {
            c.record("posts/created", null);
        }
        assertThat(c.queued()).isEqualTo(UsageCounter.MAX_QUEUED);
        c.flush(); // nothing listens on port 9: dropped, not retried forever
        assertThat(c.queued()).isZero();
    }

    @Test
    void fixedUserAgentSaysThePlatformOnlyForSignedInActions() {
        UUID ios = UUID.randomUUID();
        UUID android = UUID.randomUUID();
        UUID web = UUID.randomUUID();
        UUID old = UUID.randomUUID();
        Map<UUID, String> kinds = Map.of(ios, "ios", android, "android", web, "web");
        assertThat(UsageCounter.userAgent("posts/created", ios, kinds)).contains("iPhone").satisfies(UsageCounterTest::noVersions);
        assertThat(UsageCounter.userAgent("posts/created", android, kinds)).contains("Android").satisfies(UsageCounterTest::noVersions);
        assertThat(UsageCounter.userAgent("posts/created", web, kinds)).contains("web").satisfies(UsageCounterTest::noVersions);
        assertThat(UsageCounter.userAgent("posts/created", old, kinds)).isNull();
        assertThat(UsageCounter.userAgent("account/deleted", ios, kinds)).isNull();
        assertThat(UsageCounter.userAgent("account/created", null, kinds)).isNull();
        assertThat(UsageCounter.path("posts/created", ios, kinds)).isEqualTo("/ios/posts/created");
        assertThat(UsageCounter.path("posts/created", web, kinds)).isEqualTo("/web/posts/created");
        assertThat(UsageCounter.path("posts/created", old, kinds)).isEqualTo("/unknown/posts/created");
        assertThat(UsageCounter.path("account/deleted", ios, kinds)).isEqualTo("/account/deleted");
        assertThat(UsageCounter.path("account/created", null, kinds)).isEqualTo("/account/created");
        // Hand-written JSON: nothing in them may need escaping.
        assertThat(UsageCounter.USER_AGENTS.values()).allSatisfy(ua -> assertThat(ua).doesNotContain("\"", "\\"));
    }

    /** Nothing about the device: no OS, browser or app versions (the "Mozilla/5.0" token every user agent starts with aside). */
    static void noVersions(String ua) {
        assertThat(ua).startsWith("Mozilla/5.0 (");
        assertThat(ua.substring("Mozilla/5.0".length())).doesNotContainPattern("\\d");
    }

    @Test
    void keyNeverPrinted() {
        assertThat(ON.toString()).doesNotContain("key=key").contains("redacted");
    }
}
