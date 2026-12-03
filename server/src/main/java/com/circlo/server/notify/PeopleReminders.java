package com.circlo.server.notify;

import com.circlo.server.web.Ids;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * The Rolodex's reminders, pushed by the server (owner 2026-12-03: "send push notifications for reminders of catch-up
 * and dates (birthdays, anniversaries)", with names, accepting that Apple and Google see them). At 9am the person's
 * time, each birthday or other date that falls that day and each catch-up that comes due that day is pushed to their
 * phones, worded as the phone used to: "Bilal’s birthday · Turns 40 today", "Catch up with Maira · It’s been a month".
 *
 * <p>No time zone is kept (SchemaIT): `users.people_hour` is the UTC hour that is 9am for them, which the app sends on
 * every launch, and their day is worked out from it. Only phones whose app leaves these reminders to the server
 * (`devices.people_push`) are pushed, so an older app that still sets its own never doubles up. Once a day
 * (`people_sent_on`), unless they turned it off (`push_people`). Nothing about who or what is logged.
 */
@Component
public class PeopleReminders {

    private static final Logger log = LoggerFactory.getLogger(PeopleReminders.class);
    /** The local hour they come at. */
    static final int HOUR = 9;
    /** At most this many reminders a day (the rest are on the Rolodex's Coming up). */
    static final int MAX_A_DAY = 10;

    private final JdbcTemplate jdbc;
    private final PhonePush phones;
    private final NotifyProperties props;

    public PeopleReminders(JdbcTemplate jdbc, PhonePush phones, NotifyProperties props) {
        this.jdbc = jdbc;
        this.phones = phones;
        this.props = props;
    }

    /**
     * Their day, when it's `now` and 9am for them is `peopleHour` UTC. Offsets are taken as UTC-10 to UTC+13 (Hawaii to
     * New Zealand in summer and Tonga), since an hour alone can't tell UTC-11 from UTC+13. Pure.
     */
    static LocalDate localDay(Instant now, int peopleHour) {
        int offset = Math.floorMod(HOUR - peopleHour + 10, 24) - 10;
        return now.plus(Duration.ofHours(offset)).atZone(ZoneOffset.UTC).toLocalDate();
    }

    /** Whether a date (month and day) falls on `day`; 29 February is the 28th in other years. Pure. */
    static boolean fallsOn(int month, int dayOfMonth, LocalDate day) {
        if (month == 2 && dayOfMonth == 29 && !day.isLeapYear()) {
            return day.getMonthValue() == 2 && day.getDayOfMonth() == 28;
        }
        return day.getMonthValue() == month && day.getDayOfMonth() == dayOfMonth;
    }

    private static boolean birthday(String label) {
        return label.strip().equalsIgnoreCase("birthday");
    }

    /** "Bilal’s birthday · Turns 40 today", "Imran: Anniversary · 10 years today", "… · Today". Pure. */
    static String dateLine(String name, String label, Integer year, LocalDate day) {
        int years = year == null || year <= 0 ? 0 : day.getYear() - year;
        String title = birthday(label) ? name + "’s birthday" : name + ": " + label.strip();
        String body = years > 0 && birthday(label) ? "Turns " + years + " today"
                : years > 0 ? years + (years == 1 ? " year" : " years") + " today" : "Today";
        return title + " · " + body;
    }

    /** "Catch up with Maira · It’s been a month". Pure. */
    static String catchUpLine(String name, int days) {
        String span = switch (days) {
            case 7 -> "a week";
            case 14 -> "2 weeks";
            case 30 -> "a month";
            case 90 -> "3 months";
            case 180 -> "6 months";
            case 365 -> "a year";
            default -> days + " days";
        };
        return "Catch up with " + name + " · It’s been " + span;
    }

    @Scheduled(fixedDelay = 300_000, initialDelay = 90_000)
    void sendScheduled() {
        if (props.dailyScheduled()) {
            sendDue(Instant.now());
        }
    }

    /** Tells everyone for whom it's 9am at `now` (and not yet today); returns how many people were sent anything. */
    public int sendDue(Instant now) {
        int hour = now.atZone(ZoneOffset.UTC).getHour();
        LocalDate day = localDay(now, hour);
        List<byte[]> due = jdbc.query("""
                SELECT id FROM users WHERE status = 'active' AND push_people AND people_hour = ?
                AND (people_sent_on IS NULL OR people_sent_on <> ?)""", (rs, i) -> rs.getBytes(1), hour, Date.valueOf(day));
        int told = 0;
        for (byte[] user : due) {
            // Claimed first, so two servers or a slow run never send the same day twice.
            if (jdbc.update("UPDATE users SET people_sent_on = ? WHERE id = ? AND (people_sent_on IS NULL OR people_sent_on <> ?)",
                    Date.valueOf(day), user, Date.valueOf(day)) != 1) {
                continue;
            }
            try {
                List<PushSender.Message> today = remindersOn(user, day, HOUR - hour);
                for (PushSender.Message m : today) {
                    phones.send(user, m, true);
                }
                if (!today.isEmpty()) {
                    told++;
                }
            } catch (RuntimeException e) {
                log.warn("people reminders failed ({})", e.getClass().getSimpleName());
            }
        }
        return told;
    }

    /** This person's reminders for `day`: dates that fall on it, then catch-ups that come due on it. */
    private List<PushSender.Message> remindersOn(byte[] user, LocalDate day, int offsetHours) {
        int offset = Math.floorMod(offsetHours + 10, 24) - 10;
        List<PushSender.Message> out = new ArrayList<>();
        jdbc.query("""
                SELECT c.id, c.name, d.label, d.month_num, d.day_num, d.year_num FROM contact_dates d
                JOIN contacts c ON c.id = d.contact_id WHERE d.user_id = ? ORDER BY c.name, d.position""", rs -> {
            if (fallsOn(rs.getInt(4), rs.getInt(5), day)) {
                int year = rs.getInt(6);
                out.add(message(rs.getBytes(1), dateLine(PushNames.first(rs.getString(2)), rs.getString(3), rs.wasNull() ? null : year, day)));
            }
        }, (Object) user);
        jdbc.query("""
                SELECT c.id, c.name, c.keep_days, COALESCE(
                    (SELECT MAX(n.noted_at) FROM contact_notes n WHERE n.contact_id = c.id AND n.caught_up), c.keep_since)
                FROM contacts c WHERE c.user_id = ? AND c.keep_days IS NOT NULL ORDER BY c.name""", rs -> {
            Timestamp base = rs.getTimestamp(4);
            if (base == null) {
                return;
            }
            LocalDate from = base.toInstant().plus(Duration.ofHours(offset)).atZone(ZoneOffset.UTC).toLocalDate();
            if (from.plusDays(rs.getInt(3)).equals(day)) {
                out.add(message(rs.getBytes(1), catchUpLine(PushNames.first(rs.getString(2)), rs.getInt(3))));
            }
        }, (Object) user);
        return out.size() > MAX_A_DAY ? out.subList(0, MAX_A_DAY) : out;
    }

    private static PushSender.Message message(byte[] contact, String line) {
        return new PushSender.Message(line, Map.of("type", "people", "contactId", Ids.uuid(contact).toString()));
    }
}
