package com.circlo.server.calls;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import org.junit.jupiter.api.Test;

class IceServersTest {

    private static final Instant NOW = Instant.parse("2026-12-01T12:00:00Z");

    @Test
    void withoutASecretOnlyStunIsOffered() {
        IceServers ice = new IceServers(new CallsProperties(true, " stun:turn.example.test:3478 , turn:turn.example.test:3478 ,", null, null));
        assertThat(ice.at(NOW)).hasSize(1);
        IceServers.IceServer s = ice.at(NOW).get(0);
        assertThat(s.urls()).containsExactly("stun:turn.example.test:3478");
        assertThat(s.username()).isNull();
        assertThat(s.credential()).isNull();
    }

    @Test
    void withoutUrlsThereAreNone() {
        assertThat(new IceServers(new CallsProperties(true, "", "secret", null)).at(NOW)).isEmpty();
        assertThat(new IceServers(new CallsProperties(true, "turn:turn.example.test:3478", "", null)).at(NOW)).isEmpty();
    }

    @Test
    void credentialsFollowCoturnsRestFormat() {
        IceServers ice = new IceServers(new CallsProperties(true, "turn:turn.example.test:3478", "s3cret", null));
        IceServers.IceServer s = ice.at(NOW).get(0);
        assertThat(s.username()).startsWith(NOW.plusSeconds(5 * 3600).getEpochSecond() + ":").matches("\\d+:[0-9a-f]{16}");
        assertThat(s.credential()).isEqualTo(IceServers.credential("s3cret", s.username()));
        assertThat(ice.at(NOW).get(0).username()).isNotEqualTo(s.username());
        // The well-known HMAC-SHA1 test vector (hex de7c9b85...9db4d9), base64-encoded.
        assertThat(IceServers.credential("key", "The quick brown fox jumps over the lazy dog")).isEqualTo("3nybhbi3iqa8ino29wqQcBydtNk=");
    }

    @Test
    void callTexts() {
        assertThat(CallTexts.text("missed", 0, false)).isEqualTo("Missed voice call");
        assertThat(CallTexts.text("missed", 0, true)).isEqualTo("Missed video call");
        assertThat(CallTexts.text("declined", 0, false)).isEqualTo("Declined voice call");
        assertThat(CallTexts.text("declined", 0, true)).isEqualTo("Declined video call");
        assertThat(CallTexts.text("answered", 252, false)).isEqualTo("Voice call · 4:12");
        assertThat(CallTexts.text("answered", 5, true)).isEqualTo("Video call · 0:05");
        assertThat(CallTexts.text("answered", 3723, true)).isEqualTo("Video call · 1:02:03");
    }
}
