package com.circlo.server.notify;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** Pushes name people by their first name only (owner 2026-12-03: "a bit better for privacy from Apple and Google"). */
class PushNamesTest {

    @Test
    void aPushSaysTheFirstNameOnly() {
        assertThat(PushNames.first("Zaheer Baloch")).isEqualTo("Zaheer");
        assertThat(PushNames.first("  Ana   Maria Khan ")).isEqualTo("Ana");
        assertThat(PushNames.first("Mary-Jane Smith")).isEqualTo("Mary-Jane");
        assertThat(PushNames.first("Ana")).isEqualTo("Ana");
        assertThat(PushNames.first("Ana\tKhan")).isEqualTo("Ana");
        assertThat(PushNames.first("Ana Khan")).isEqualTo("Ana");
        // A username (no spaces) stays as it is.
        assertThat(PushNames.first("push_ben")).isEqualTo("push_ben");
    }

    @Test
    void noNameIsSomeone() {
        assertThat(PushNames.first(null)).isEqualTo("Someone");
        assertThat(PushNames.first("   ")).isEqualTo("Someone");
    }
}
