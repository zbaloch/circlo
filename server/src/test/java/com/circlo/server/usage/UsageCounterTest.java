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
    void pathsSayThePlatformOnlyForSignedInActions() {
        UUID ios = UUID.randomUUID();
        UUID old = UUID.randomUUID();
        Map<UUID, String> kinds = Map.of(ios, "ios");
        assertThat(UsageCounter.path("posts/created", ios, kinds)).isEqualTo("/ios/posts/created");
        assertThat(UsageCounter.path("posts/created", old, kinds)).isEqualTo("/unknown/posts/created");
        assertThat(UsageCounter.path("account/created", null, kinds)).isEqualTo("/account/created");
    }

    @Test
    void keyNeverPrinted() {
        assertThat(ON.toString()).doesNotContain("key=key").contains("redacted");
    }
}
