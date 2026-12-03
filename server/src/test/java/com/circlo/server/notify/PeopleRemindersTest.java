package com.circlo.server.notify;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;

/** The Rolodex's reminders, sent by the server at 9am the person's time (owner 2026-12-03). */
class PeopleRemindersTest {

    @Test
    void theLocalDayComesFromTheHourWhenItIsNineThere() {
        // Riyadh (UTC+3): 9am is 06:00 UTC, the same day.
        assertThat(PeopleReminders.localDay(Instant.parse("2026-12-03T06:10:00Z"), 6)).isEqualTo(LocalDate.of(2026, 12, 3));
        // New York (UTC-5): 9am is 14:00 UTC, the same day.
        assertThat(PeopleReminders.localDay(Instant.parse("2026-12-03T14:10:00Z"), 14)).isEqualTo(LocalDate.of(2026, 12, 3));
        // Auckland in summer (UTC+13): 9am is 20:00 UTC the day before.
        assertThat(PeopleReminders.localDay(Instant.parse("2026-12-02T20:10:00Z"), 20)).isEqualTo(LocalDate.of(2026, 12, 3));
        // Honolulu (UTC-10): 9am is 19:00 UTC, the same day.
        assertThat(PeopleReminders.localDay(Instant.parse("2026-12-03T19:10:00Z"), 19)).isEqualTo(LocalDate.of(2026, 12, 3));
    }

    @Test
    void aDateFallsOnItsDayAnd29FebruaryOnThe28thInOtherYears() {
        assertThat(PeopleReminders.fallsOn(12, 3, LocalDate.of(2026, 12, 3))).isTrue();
        assertThat(PeopleReminders.fallsOn(12, 4, LocalDate.of(2026, 12, 3))).isFalse();
        assertThat(PeopleReminders.fallsOn(2, 29, LocalDate.of(2027, 2, 28))).isTrue();
        assertThat(PeopleReminders.fallsOn(2, 29, LocalDate.of(2028, 2, 28))).isFalse();
        assertThat(PeopleReminders.fallsOn(2, 29, LocalDate.of(2028, 2, 29))).isTrue();
    }

    @Test
    void saysItTheWayThePhoneDid() {
        LocalDate today = LocalDate.of(2026, 12, 3);
        assertThat(PeopleReminders.dateLine("Bilal", "Birthday", 1986, today)).isEqualTo("Bilal’s birthday · Turns 40 today");
        assertThat(PeopleReminders.dateLine("Bilal", " birthday ", null, today)).isEqualTo("Bilal’s birthday · Today");
        assertThat(PeopleReminders.dateLine("Imran", "Anniversary", 2025, today)).isEqualTo("Imran: Anniversary · 1 year today");
        assertThat(PeopleReminders.dateLine("Imran", "Anniversary", 2016, today)).isEqualTo("Imran: Anniversary · 10 years today");
        assertThat(PeopleReminders.dateLine("Imran", "Anniversary", null, today)).isEqualTo("Imran: Anniversary · Today");
        assertThat(PeopleReminders.catchUpLine("Maira", 30)).isEqualTo("Catch up with Maira · It’s been a month");
        assertThat(PeopleReminders.catchUpLine("Maira", 7)).isEqualTo("Catch up with Maira · It’s been a week");
        assertThat(PeopleReminders.catchUpLine("Maira", 45)).isEqualTo("Catch up with Maira · It’s been 45 days");
    }
}
