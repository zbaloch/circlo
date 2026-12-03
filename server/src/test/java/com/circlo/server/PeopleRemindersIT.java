package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.notify.PeopleReminders;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * The Rolodex's birthdays, other dates and catch-ups, pushed by the server at 9am the person's time (owner 2026-12-03:
 * "send push notifications for reminders of catch-up and dates", with names). The server keeps only the UTC hour that
 * is 9am for them (no time zone); only phones whose app leaves these reminders to the server get them, so a store app
 * that still sets its own never doubles up.
 */
class PeopleRemindersIT extends IntegrationTest {

    @Autowired
    PeopleReminders reminders;

    /** Signs `u` in on a phone; `peoplePush`: its app leaves the Rolodex's reminders to the server. */
    private void phone(TestUser u, String token, boolean peoplePush) {
        String access = (String) u.loginAgain().get("accessToken");
        Map<String, Object> kind = peoplePush ? Map.of("kind", "ios", "peoplePush", true) : Map.of("kind", "ios");
        assertThat(call("PUT", "/v1/devices/current", kind, access).getStatusCode().value()).isEqualTo(200);
        assertThat(call("PUT", "/v1/devices/current/push-token", Map.of("token", token, "service", "apns"), access).getStatusCode().value())
                .isEqualTo(200);
    }

    private List<TestPush.Sent> people(String token) {
        return push.to(token).stream().filter(s -> "people".equals(s.data().get("type"))).toList();
    }

    private static String contact(TestUser u, String name, Integer keepDays, List<Map<String, Object>> dates) {
        String id = (String) u.call("POST", "/v1/contacts", Map.of("name", name)).getBody().get("contactId");
        Map<String, Object> body = new java.util.HashMap<>(Map.of("name", name, "dates", dates));
        body.put("keepInTouchDays", keepDays);
        assertThat(u.status("PUT", "/v1/contacts/" + id, body)).isEqualTo(200);
        return id;
    }

    private static Map<String, Object> date(String label, LocalDate on, Integer year) {
        Map<String, Object> d = new java.util.HashMap<>(Map.of("label", label, "month", on.getMonthValue(), "day", on.getDayOfMonth()));
        d.put("year", year);
        return d;
    }

    @Test
    void birthdaysDatesAndCatchUpsArePushedAtNineTheirTime() {
        TestUser ana = user("kit_ana");
        phone(ana, "kit-tok-new", true);
        phone(ana, "kit-tok-old", false);
        // 9am in Riyadh (UTC+3) is 06:00 UTC.
        assertThat(ana.status("PUT", "/v1/me/notifications", Map.of("peopleHour", 6))).isEqualTo(200);
        assertThat(ana.call("GET", "/v1/me", null).getBody()).containsEntry("pushPeople", true);

        LocalDate day = LocalDate.now(ZoneOffset.UTC).plusDays(10);
        // First names only (owner 2026-12-03).
        String bilal = contact(ana, "Bilal Ahmed", null, List.of(date("Birthday", day, day.getYear() - 40)));
        contact(ana, "Imran", null, List.of(date("Anniversary", day, null), date("Birthday", day.plusDays(1), null)));
        // A rhythm starts now: a week on, it's time to catch up.
        String maira = contact(ana, "Maira Khan", 7, List.of());

        // An hour that isn't 9am there: nothing.
        reminders.sendDue(day.atTime(7, 10).toInstant(ZoneOffset.UTC));
        assertThat(people("kit-tok-new")).isEmpty();

        assertThat(reminders.sendDue(day.atTime(6, 10).toInstant(ZoneOffset.UTC))).isEqualTo(1);
        assertThat(people("kit-tok-new")).extracting(TestPush.Sent::alert)
                .containsExactlyInAnyOrder("Bilal’s birthday · Turns 40 today", "Imran: Anniversary · Today");
        assertThat(people("kit-tok-new")).filteredOn(s -> s.alert().startsWith("Bilal")).singleElement()
                .satisfies(s -> assertThat(s.data()).isEqualTo(Map.of("type", "people", "contactId", bilal)));
        // The phone whose app still sets its own reminders isn't pushed.
        assertThat(people("kit-tok-old")).isEmpty();
        // Once a day.
        assertThat(reminders.sendDue(day.atTime(6, 40).toInstant(ZoneOffset.UTC))).isZero();
        assertThat(people("kit-tok-new")).hasSize(2);

        LocalDate due = LocalDate.now(ZoneOffset.UTC).plusDays(7);
        Instant nineThere = due.atTime(6, 10).toInstant(ZoneOffset.UTC);
        // (The rhythm started just now in UTC; 3 hours ahead it may already be tomorrow there.)
        if (Instant.now().plus(Duration.ofHours(3)).atZone(ZoneOffset.UTC).toLocalDate().isAfter(LocalDate.now(ZoneOffset.UTC))) {
            nineThere = nineThere.plus(Duration.ofDays(1));
        }
        reminders.sendDue(nineThere);
        assertThat(people("kit-tok-new")).filteredOn(s -> s.alert().startsWith("Catch up")).singleElement()
                .satisfies(s -> {
                    assertThat(s.alert()).isEqualTo("Catch up with Maira · It’s been a week");
                    assertThat(s.data()).containsEntry("contactId", maira);
                });
    }

    @Test
    void turnedOffOrNeverToldTheHourNothingComes() {
        TestUser bo = user("kit_bo");
        phone(bo, "kit-tok-bo", true);
        LocalDate day = LocalDate.now(ZoneOffset.UTC).plusDays(20);
        contact(bo, "Cy", null, List.of(date("Birthday", day, null)));
        // No hour yet (an app from before this never sends one).
        reminders.sendDue(day.atTime(6, 10).toInstant(ZoneOffset.UTC));
        assertThat(people("kit-tok-bo")).isEmpty();

        assertThat(bo.status("PUT", "/v1/me/notifications", Map.of("peopleHour", 6, "pushPeople", false))).isEqualTo(200);
        assertThat(bo.call("GET", "/v1/me", null).getBody()).containsEntry("pushPeople", false);
        reminders.sendDue(day.atTime(6, 20).toInstant(ZoneOffset.UTC));
        assertThat(people("kit-tok-bo")).isEmpty();

        assertThat(bo.status("PUT", "/v1/me/notifications", Map.of("pushPeople", true))).isEqualTo(200);
        reminders.sendDue(day.atTime(6, 30).toInstant(ZoneOffset.UTC));
        assertThat(people("kit-tok-bo")).extracting(TestPush.Sent::alert).containsExactly("Cy’s birthday · Today");
    }
}
