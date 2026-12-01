package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Calls are off unless CIRCLO_CALLS_ENABLED is true: starting one is 503 `calls_off`. */
class CallsOffIT extends IntegrationTest {

    @Test
    void callsAreOffByDefault() {
        TestUser a = user("calloff_ana");
        TestUser b = user("calloff_ben");
        a.befriend(b);
        String chat = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody().get("chatId");
        assertThat(a.call("GET", "/v1/calls/config", null).getBody()).containsEntry("enabled", false);
        var r = a.call("POST", "/v1/calls", Map.of("chatId", chat, "video", false));
        assertThat(r.getStatusCode().value()).isEqualTo(503);
        assertThat(r.getBody()).containsEntry("error", "calls_off");
        assertThat(a.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
    }
}
