package com.circlo.server.notify;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import org.junit.jupiter.api.Test;

class DailyDigestsTest {

    @Test
    void saysWhatKindsOfThingsAreWaitingButNeverHowMany() {
        assertThat(DailyDigests.summary(1, 0, 0, 0)).isEqualTo("a new reply");
        assertThat(DailyDigests.summary(3, 0, 0, 0)).isEqualTo("new replies");
        assertThat(DailyDigests.summary(2, 0, 1, 0)).isEqualTo("new replies and a friend request");
        assertThat(DailyDigests.summary(2, 1, 4, 0)).isEqualTo("new replies, a new message and friend requests");
        assertThat(DailyDigests.summary(0, 0, 0, 1)).isEqualTo("a new friend");
        assertThat(DailyDigests.summary(1, 0, 0, 3)).isEqualTo("a new reply and new friends");
        assertThat(DailyDigests.summary(0, 0, 0, 0)).isEmpty();
        // New posts from my circles come first.
        assertThat(DailyDigests.summary(1, 0, 0, 0, 0)).isEqualTo("a new post from your circles");
        assertThat(DailyDigests.summary(5, 1, 0, 0, 0)).isEqualTo("new posts from your circles and a new reply");
    }

    @Test
    void comesOnSundayEveningOnTheirClock() {
        // 13 December 2026 is a Sunday; whoever's digest hour it is now has 6pm then.
        assertThat(DailyDigests.sundayEvening(Instant.parse("2026-12-13T18:30:00Z"))).isTrue(); // London in winter
        assertThat(DailyDigests.sundayEvening(Instant.parse("2026-12-13T13:30:00Z"))).isTrue(); // Karachi
        assertThat(DailyDigests.sundayEvening(Instant.parse("2026-12-13T07:30:00Z"))).isTrue(); // Sydney in summer
        assertThat(DailyDigests.sundayEvening(Instant.parse("2026-12-14T02:30:00Z"))).isTrue(); // Los Angeles: Monday in UTC
        assertThat(DailyDigests.sundayEvening(Instant.parse("2026-12-13T02:30:00Z"))).isFalse(); // Los Angeles: still Saturday
        assertThat(DailyDigests.sundayEvening(Instant.parse("2026-12-12T18:30:00Z"))).isFalse(); // Saturday
        assertThat(DailyDigests.sundayEvening(Instant.parse("2026-12-14T18:30:00Z"))).isFalse(); // Monday
    }

    @Test
    void addressesHaveNoTrailingSlashAndDefaults() {
        NotifyProperties p = new NotifyProperties(null, "https://web.example.test/", " ");
        assertThat(p.webBase()).isEqualTo("https://web.example.test");
        assertThat(p.apiBase()).isEqualTo("https://api.hellocirclo.com");
        assertThat(p.dailyScheduled()).isTrue();
    }
}
