package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.mail.EmailSender;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

/** Captures emails in tests instead of sending (or printing) them. */
@TestConfiguration
public class TestMail {

    public record Sent(String to, String subject, String body, Map<String, String> headers) {}

    private final List<Sent> sent = new ArrayList<>();

    @Bean
    @Primary
    EmailSender capturingEmailSender() {
        return (to, subject, body, headers) -> {
            if (to.startsWith("bounce")) {
                // As a mail server refusing a recipient does: the address is in the exception's message.
                throw new org.springframework.mail.MailSendException("550 Invalid recipient " + to);
            }
            synchronized (sent) {
                sent.add(new Sent(to, subject, body, headers));
            }
        };
    }

    public List<Sent> to(String email) {
        synchronized (sent) {
            return sent.stream().filter(s -> s.to().equals(email)).toList();
        }
    }

    /** The 6-digit code in the latest email with a code to this address (security emails may come after it). */
    public String lastCode(String email) {
        List<Sent> mine = to(email).stream().filter(s -> s.subject().matches(".*\\b\\d{6}$")).toList();
        assertThat(mine).as("an email with a code to " + email).isNotEmpty();
        Matcher m = Pattern.compile("\\b(\\d{6})\\b").matcher(mine.get(mine.size() - 1).body());
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
