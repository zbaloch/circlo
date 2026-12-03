package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.calls.LiveCalls;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 1:1 audio and video calls (owner request 2026-12-01): peer-to-peer WebRTC with the server only passing signals between
 * the two, short-lived TURN credentials, timers, and a chat message recording how each call ended.
 */
@ExtendWith(OutputCaptureExtension.class)
class CallsIT extends IntegrationTest {

    static final String SECRET = "turn-test-only-not-a-secret";

    @DynamicPropertySource
    static void calls(DynamicPropertyRegistry registry) {
        registry.add("circlo.calls.enabled", () -> "true");
        registry.add("circlo.calls.turn-urls", () -> "stun:turn.example.test:3478,turn:turn.example.test:3478?transport=udp");
        registry.add("circlo.calls.turn-secret", () -> SECRET);
        // The test sweeps itself (calls.sweep()) after moving the clock.
        registry.add("circlo.calls.scheduled", () -> "false");
    }

    @Autowired
    private LiveCalls calls;

    @Autowired
    private org.springframework.jdbc.core.JdbcTemplate jdbc;

    /** The calls' clock stands still unless a test moves it. */
    private Instant now = Instant.now();

    @BeforeAll
    void fixedClock() {
        calls.setClock(Clock.fixed(now, ZoneOffset.UTC));
    }

    /** Moves the calls' clock forward. */
    private void advance(Duration d) {
        now = now.plus(d);
        calls.setClock(Clock.fixed(now, ZoneOffset.UTC));
    }

    @AfterAll
    void realClock() {
        calls.setClock(Clock.systemUTC());
    }

    private String chatWith(TestUser a, TestUser b) {
        var r = a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString())));
        assertThat(r.getStatusCode().value()).isEqualTo(201);
        return (String) r.getBody().get("chatId");
    }

    private TestUser[] friends(String a, String b) {
        TestUser x = user(a);
        TestUser y = user(b);
        x.befriend(y);
        return new TestUser[] {x, y};
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> callOf(ResponseEntity<Map<String, Object>> r) {
        return (Map<String, Object>) r.getBody().get("call");
    }

    /** Starts a call from a in chat; returns its id. */
    private String start(TestUser a, String chat, boolean video) {
        var r = a.call("POST", "/v1/calls", Map.of("chatId", chat, "video", video));
        assertThat(r.getStatusCode().value()).as("start call").isEqualTo(201);
        return (String) callOf(r).get("callId");
    }

    private List<Map<String, Object>> messages(TestUser u, String chat) {
        return u.get("/v1/chats/" + chat + "/messages?voice=1");
    }

    private Map<String, Object> last(TestUser u, String chat) {
        List<Map<String, Object>> m = messages(u, chat);
        assertThat(m).isNotEmpty();
        return m.get(m.size() - 1);
    }

    private Map<String, Object> chat(TestUser u, String chat) {
        return u.call("GET", "/v1/chats/" + chat, null).getBody();
    }

    private static String hmac(String username) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA1");
        mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA1"));
        return Base64.getEncoder().encodeToString(mac.doFinal(username.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void configSaysCallsAreOn() {
        TestUser u = user("call_cfg");
        var r = u.call("GET", "/v1/calls/config", null);
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        assertThat(r.getBody()).containsEntry("enabled", true);
    }

    @Test
    @SuppressWarnings("unchecked")
    void aCallRingsSignalsConnectsAndEndsWithARecord(CapturedOutput output) throws Exception {
        TestUser[] p = friends("call_ana", "call_ben");
        TestUser ana = p[0], ben = p[1];
        TestUser cy = user("call_cy");
        String chat = chatWith(ana, ben);

        var started = ana.call("POST", "/v1/calls", Map.of("chatId", chat, "video", false));
        assertThat(started.getStatusCode().value()).isEqualTo(201);
        Map<String, Object> call = callOf(started);
        String id = (String) call.get("callId");
        assertThat(call).containsEntry("chatId", chat).containsEntry("direction", "out").containsEntry("video", false)
                .containsEntry("state", "ringing").containsKey("since");
        assertThat((Map<String, Object>) call.get("person")).containsEntry("userId", ben.userId.toString())
                .containsEntry("username", "call_ben").doesNotContainKey("email");

        List<Map<String, Object>> ice = (List<Map<String, Object>>) started.getBody().get("iceServers");
        assertThat(ice).hasSize(1);
        assertThat((List<String>) ice.get(0).get("urls")).containsExactly("stun:turn.example.test:3478",
                "turn:turn.example.test:3478?transport=udp");
        String username = (String) ice.get(0).get("username");
        assertThat(username).matches("\\d+:[0-9a-f]{16}").doesNotContain(ana.userId.toString()).doesNotContain(ben.userId.toString());
        long expiry = Long.parseLong(username.substring(0, username.indexOf(':')));
        assertThat(expiry).isEqualTo(now.plus(Duration.ofHours(5)).getEpochSecond());
        assertThat(ice.get(0).get("credential")).isEqualTo(hmac(username));

        // Ben's devices see it ringing; a stranger sees nothing.
        var current = ben.call("GET", "/v1/calls/current", null);
        assertThat(current.getStatusCode().value()).isEqualTo(200);
        Map<String, Object> incoming = callOf(current);
        assertThat(incoming).containsEntry("callId", id).containsEntry("direction", "in").containsEntry("state", "ringing");
        assertThat((Map<String, Object>) incoming.get("person")).containsEntry("userId", ana.userId.toString());
        assertThat((List<?>) current.getBody().get("iceServers")).hasSize(1);
        assertThat(cy.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
        assertThat(ana.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(200);

        // A stranger can't touch it.
        for (String path : List.of("/answer", "/decline", "/end", "/alive")) {
            assertThat(cy.status("POST", "/v1/calls/" + id + path, null)).as(path).isEqualTo(404);
        }
        assertThat(cy.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "offer", "data", "x"))).isEqualTo(404);
        assertThat(cy.status("GET", "/v1/calls/" + id + "/signals?after=0", null)).isEqualTo(404);
        // Ana can't answer her own call.
        assertThat(ana.status("POST", "/v1/calls/" + id + "/answer", null)).isEqualTo(409);

        // Signals both ways, each side reading what the other sent.
        assertThat(ana.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "offer", "data", "v=0 offer"))).isEqualTo(200);
        assertThat(ana.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "candidate", "data", "{\"c\":1}"))).isEqualTo(200);
        List<Map<String, Object>> toBen = (List<Map<String, Object>>) ben.call("GET", "/v1/calls/" + id + "/signals?after=0", null).getBody()
                .get("signals");
        assertThat(toBen).extracting(s -> s.get("type")).containsExactly("offer", "candidate");
        assertThat(toBen).extracting(s -> s.get("data")).containsExactly("v=0 offer", "{\"c\":1}");
        assertThat(toBen).extracting(s -> ((Number) s.get("seq")).intValue()).containsExactly(1, 2);
        List<Map<String, Object>> after1 = (List<Map<String, Object>>) ben.call("GET", "/v1/calls/" + id + "/signals?after=1", null).getBody()
                .get("signals");
        assertThat(after1).extracting(s -> s.get("type")).containsExactly("candidate");
        assertThat((List<?>) ana.call("GET", "/v1/calls/" + id + "/signals?after=0", null).getBody().get("signals")).isEmpty();
        assertThat(ben.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "answer", "data", "v=0 answer"))).isEqualTo(200);
        assertThat((List<Map<String, Object>>) ana.call("GET", "/v1/calls/" + id + "/signals", null).getBody().get("signals"))
                .extracting(s -> s.get("type")).containsExactly("answer");
        assertThat(ben.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "shout", "data", "x"))).isEqualTo(400);
        assertThat(ben.call("POST", "/v1/calls/" + id + "/signals", Map.of("type", "candidate", "data", "x".repeat(64 * 1024 + 1))).getBody())
                .containsEntry("error", "signal_too_large");
        assertThat(ben.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "candidate", "data", "x".repeat(64 * 1024)))).isEqualTo(200);

        // Ben answers: connected for both; a second answer is refused.
        var answered = ben.call("POST", "/v1/calls/" + id + "/answer", null);
        assertThat(answered.getStatusCode().value()).isEqualTo(200);
        assertThat(callOf(answered)).containsEntry("state", "connected").containsEntry("direction", "in");
        assertThat((List<?>) answered.getBody().get("iceServers")).hasSize(1);
        assertThat(callOf(ana.call("GET", "/v1/calls/current", null))).containsEntry("state", "connected");
        var again = ben.call("POST", "/v1/calls/" + id + "/answer", null);
        assertThat(again.getStatusCode().value()).isEqualTo(409);
        assertThat(again.getBody()).containsEntry("error", "not_ringing");
        assertThat(ben.call("POST", "/v1/calls/" + id + "/decline", null).getBody()).containsEntry("error", "not_ringing");

        // 4 minutes 12 seconds, both apps alive throughout.
        for (int i = 0; i < 12; i++) {
            advance(Duration.ofSeconds(21));
            assertThat(ana.status("POST", "/v1/calls/" + id + "/alive", null)).isEqualTo(200);
            assertThat(ben.status("POST", "/v1/calls/" + id + "/alive", null)).isEqualTo(200);
            calls.sweep();
        }
        assertThat(ana.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);

        assertThat(ana.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
        assertThat(ben.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
        // An ended call is gone: everything on its id is 404.
        assertThat(ben.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(404);
        assertThat(ben.status("GET", "/v1/calls/" + id + "/signals?after=0", null)).isEqualTo(404);

        Map<String, Object> record = last(ben, chat);
        assertThat(record).containsEntry("text", "Voice call · 4:12").containsEntry("senderId", ana.userId.toString());
        assertThat((Map<String, Object>) record.get("call")).containsEntry("outcome", "answered").containsEntry("seconds", 252)
                .containsEntry("video", false);
        // Answered calls are read for both.
        assertThat(chat(ben, chat)).containsEntry("unread", 0);
        assertThat(chat(ana, chat)).containsEntry("unread", 0);
        assertThat(((Number) chat(ben, chat).get("readSeq")).longValue()).isEqualTo(((Number) record.get("seq")).longValue());
        // Older apps (no voice=1) see the same text; ordinary messages carry no call.
        Map<String, Object> plain = ben.get("/v1/chats/" + chat + "/messages").getLast();
        assertThat(plain).containsEntry("text", "Voice call · 4:12");
        assertThat(ana.status("POST", "/v1/chats/" + chat + "/messages", Map.of("text", "hi"))).isEqualTo(201);
        assertThat(last(ben, chat)).containsEntry("call", null);
        // The chat list's last message carries it too, and the export has the text.
        assertThat(ana.status("POST", "/v1/chats/" + chat + "/messages", Map.of("text", "again", "replyTo", record.get("messageId")))).isEqualTo(201);
        Map<String, Object> reply = last(ben, chat);
        assertThat((Map<String, Object>) reply.get("replyTo")).containsEntry("text", "Voice call · 4:12");
        assertThat(ana.call("GET", "/v1/me/export", null).getBody().toString()).contains("Voice call · 4:12");

        // Nothing about the call reaches the logs.
        assertThat(output.getAll()).doesNotContain(id).doesNotContain("v=0 offer").doesNotContain(ana.userId.toString())
                .doesNotContain(ben.userId.toString()).doesNotContain(chat).doesNotContain(username);
    }

    @Test
    @SuppressWarnings("unchecked")
    void declineIsUnreadForTheCallee() throws Exception {
        TestUser[] p = friends("call_dee", "call_eve");
        TestUser dee = p[0], eve = p[1];
        String chat = chatWith(dee, eve);
        assertThat(eve.status("PUT", "/v1/devices/current/push-token", Map.of("token", "call-tok-eve", "service", "apns"))).isEqualTo(200);
        String id = start(dee, chat, false);
        assertThat(eve.status("POST", "/v1/calls/" + id + "/decline", null)).isEqualTo(200);
        // She turned it down herself: no push about it.
        Thread.sleep(300);
        assertThat(push.to("call-tok-eve", "message")).isEmpty();
        assertThat(dee.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
        Map<String, Object> record = last(eve, chat);
        assertThat(record).containsEntry("text", "Declined voice call").containsEntry("senderId", dee.userId.toString());
        assertThat((Map<String, Object>) record.get("call")).containsEntry("outcome", "declined").containsEntry("seconds", 0);
        assertThat(chat(eve, chat)).containsEntry("unread", 1);
        assertThat(chat(dee, chat)).containsEntry("unread", 0);
    }

    @Test
    @SuppressWarnings("unchecked")
    void theCallerCancellingIsAMissedCall() {
        TestUser[] p = friends("call_fay", "call_gus");
        TestUser fay = p[0], gus = p[1];
        String chat = chatWith(fay, gus);
        String id = start(fay, chat, true);
        assertThat(fay.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);
        assertThat(gus.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
        Map<String, Object> record = last(gus, chat);
        assertThat(record).containsEntry("text", "Missed video call");
        assertThat((Map<String, Object>) record.get("call")).containsEntry("outcome", "missed").containsEntry("video", true);
        assertThat(chat(gus, chat)).containsEntry("unread", 1);
    }

    @Test
    void theCalleeEndingWhileItRingsDeclines() {
        TestUser[] p = friends("call_hal", "call_ida");
        String chat = chatWith(p[0], p[1]);
        String id = start(p[0], chat, false);
        assertThat(p[1].status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);
        assertThat(last(p[1], chat)).containsEntry("text", "Declined voice call");
    }

    @Test
    @SuppressWarnings("unchecked")
    void unansweredFor45SecondsIsMissed() {
        TestUser[] p = friends("call_jo", "call_kim");
        TestUser jo = p[0], kim = p[1];
        String chat = chatWith(jo, kim);
        String id = start(jo, chat, false);
        advance(Duration.ofSeconds(44));
        calls.sweep();
        assertThat(callOf(kim.call("GET", "/v1/calls/current", null))).containsEntry("callId", id);
        advance(Duration.ofSeconds(2));
        calls.sweep();
        assertThat(kim.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
        assertThat(jo.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
        Map<String, Object> record = last(kim, chat);
        assertThat(record).containsEntry("text", "Missed voice call");
        assertThat((Map<String, Object>) record.get("call")).containsEntry("outcome", "missed");
        assertThat(chat(kim, chat)).containsEntry("unread", 1);
        assertThat(kim.status("POST", "/v1/calls/" + id + "/answer", null)).isEqualTo(404);
    }

    @Test
    @SuppressWarnings("unchecked")
    void losingOneSidesHeartbeatEndsTheCall() {
        TestUser[] p = friends("call_lu", "call_max");
        TestUser lu = p[0], max = p[1];
        String chat = chatWith(lu, max);
        String id = start(lu, chat, true);
        assertThat(max.status("POST", "/v1/calls/" + id + "/answer", null)).isEqualTo(200);
        advance(Duration.ofSeconds(30));
        lu.status("POST", "/v1/calls/" + id + "/alive", null);
        max.status("POST", "/v1/calls/" + id + "/alive", null);
        // Then only Lu's app keeps going. Max's app may be in the background with its timers held back for a while (owner
        // 2026-12-02: calls carry on in the background), so the server waits 90 s before calling it gone.
        for (int i = 0; i < 9; i++) {
            advance(Duration.ofSeconds(10));
            assertThat(lu.status("POST", "/v1/calls/" + id + "/alive", null)).isEqualTo(200);
            calls.sweep();
        }
        assertThat(callOf(lu.call("GET", "/v1/calls/current", null))).containsEntry("state", "connected");
        advance(Duration.ofSeconds(1));
        calls.sweep();
        assertThat(lu.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
        Map<String, Object> record = last(lu, chat);
        // Counted to Max's last sign of life: 30 s.
        assertThat(record).containsEntry("text", "Video call · 0:30");
        assertThat((Map<String, Object>) record.get("call")).containsEntry("outcome", "answered").containsEntry("seconds", 30)
                .containsEntry("video", true);
    }

    @Test
    void callsLastAtMostFourHours() {
        TestUser[] p = friends("call_ned", "call_ola");
        TestUser ned = p[0], ola = p[1];
        String chat = chatWith(ned, ola);
        String id = start(ned, chat, false);
        assertThat(ola.status("POST", "/v1/calls/" + id + "/answer", null)).isEqualTo(200);
        for (int i = 0; i < 4 * 60 * 2 + 1; i++) {
            advance(Duration.ofSeconds(30));
            ned.status("POST", "/v1/calls/" + id + "/alive", null);
            ola.status("POST", "/v1/calls/" + id + "/alive", null);
            calls.sweep();
            if (ned.call("GET", "/v1/calls/current", null).getStatusCode().value() == 204) {
                break;
            }
        }
        assertThat(ned.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
        assertThat(last(ned, chat)).containsEntry("text", "Voice call · 4:00:00");
    }

    @Test
    @SuppressWarnings("unchecked")
    void busyAndInCall() throws Exception {
        TestUser pia = user("call_pia");
        TestUser quinn = user("call_quinn");
        TestUser rex = user("call_rex");
        pia.befriend(quinn);
        rex.befriend(quinn);
        rex.befriend(pia);
        assertThat(quinn.status("PUT", "/v1/devices/current/push-token", Map.of("token", "call-tok-quinn", "service", "apns"))).isEqualTo(200);
        String pq = chatWith(pia, quinn);
        String rq = chatWith(rex, quinn);
        String rp = chatWith(rex, pia);
        String id = start(pia, pq, false);

        // Pia is already in a call.
        var inCall = pia.call("POST", "/v1/calls", Map.of("chatId", pq, "video", false));
        assertThat(inCall.getStatusCode().value()).isEqualTo(409);
        assertThat(inCall.getBody()).containsEntry("error", "in_call");
        // Quinn is busy: Rex gets 409 busy and Quinn a missed call from Rex.
        var busy = rex.call("POST", "/v1/calls", Map.of("chatId", rq, "video", true));
        assertThat(busy.getStatusCode().value()).isEqualTo(409);
        assertThat(busy.getBody()).containsEntry("error", "busy");
        Map<String, Object> missed = last(quinn, rq);
        assertThat(missed).containsEntry("text", "Missed video call").containsEntry("senderId", rex.userId.toString());
        assertThat((Map<String, Object>) missed.get("call")).containsEntry("outcome", "missed");
        assertThat(chat(quinn, rq)).containsEntry("unread", 1);
        // The push says what it was and who from (owner 2026-12-03), here his username as he has no name.
        assertThat(push.await("call-tok-quinn", "message", 1)).extracting(TestPush.Sent::alert)
                .containsExactly("Missed video call from call_rex");
        // Rex isn't in a call after that: calling Pia (the caller, also busy) is busy too.
        assertThat(rex.call("POST", "/v1/calls", Map.of("chatId", rp, "video", false)).getBody()).containsEntry("error", "busy");
        assertThat(rex.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);
        assertThat(pia.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);
    }

    @Test
    void groupsBlocksAndNonMembers() {
        TestUser sam = user("call_sam");
        TestUser tia = user("call_tia");
        TestUser uma = user("call_uma");
        sam.befriend(tia);
        sam.befriend(uma);
        sam.inMyCircle(1, tia, uma);
        var group = sam.call("POST", "/v1/chats", Map.of("userIds", List.of(tia.userId.toString(), uma.userId.toString())));
        String groupId = (String) group.getBody().get("chatId");
        // An app that doesn't say "groupcalls" (1.2 in the stores) can't start a group's call, as before.
        assertThat(sam.call("POST", "/v1/calls", Map.of("chatId", groupId, "video", false)).getBody()).containsEntry("error", "group_call");
        // Today's app: a group chat's call is a group call (GroupCallsIT). Older apps never see it ring.
        var g = sam.callWith("groupcalls", "POST", "/v1/calls", Map.of("chatId", groupId, "video", false));
        assertThat(g.getStatusCode().value()).isEqualTo(201);
        assertThat(callOf(g)).containsEntry("group", true);
        assertThat(tia.callWith("groupcalls", "GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(200);
        assertThat(tia.status("GET", "/v1/calls/current", null)).isEqualTo(204);
        assertThat(sam.callWith("groupcalls", "POST", "/v1/calls/" + callOf(g).get("callId") + "/end", null).getStatusCode().value())
                .isEqualTo(200);
        // How it ended reaches older apps as words only, so they offer no "Call back" into a group.
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> old = (List<Map<String, Object>>) (List<?>) sam.list("GET", "/v1/chats/" + groupId + "/messages", null).getBody();
        assertThat(old.getLast()).containsEntry("text", "Missed group voice call").containsEntry("call", null);
        List<Map<String, Object>> now = (List<Map<String, Object>>) (List<?>) sam.listWith("groupcalls", "GET", "/v1/chats/" + groupId + "/messages", null)
                .getBody();
        assertThat(now.getLast().get("call")).isNotNull();

        String st = chatWith(sam, tia);
        String su = chatWith(sam, uma);
        // Uma isn't in Sam and Tia's chat.
        assertThat(uma.status("POST", "/v1/calls", Map.of("chatId", st, "video", false))).isEqualTo(404);
        assertThat(uma.status("POST", "/v1/calls", Map.of("chatId", java.util.UUID.randomUUID().toString(), "video", false))).isEqualTo(404);

        // A live call between Sam and Uma: Tia (no part of it) gets 404 everywhere.
        String id = start(sam, su, false);
        for (String path : List.of("/answer", "/decline", "/end", "/alive")) {
            assertThat(tia.status("POST", "/v1/calls/" + id + path, null)).as(path).isEqualTo(404);
        }
        assertThat(tia.status("GET", "/v1/calls/" + id + "/signals?after=0", null)).isEqualTo(404);
        assertThat(tia.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "offer", "data", "x"))).isEqualTo(404);
        assertThat(sam.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);

        // Blocked either way: 404.
        assertThat(tia.status("POST", "/v1/blocks/" + sam.userId, null)).isEqualTo(200);
        assertThat(sam.status("POST", "/v1/calls", Map.of("chatId", st, "video", false))).isEqualTo(404);
        assertThat(tia.status("POST", "/v1/calls", Map.of("chatId", st, "video", false))).isEqualTo(404);
        assertThat(tia.call("GET", "/v1/calls/current", null).getStatusCode().value()).isEqualTo(204);

        // No longer friends (owner 2026-12-03: their chat is closed): 404 too.
        assertThat(sam.status("DELETE", "/v1/friends/" + uma.userId, null)).isEqualTo(200);
        assertThat(sam.status("POST", "/v1/calls", Map.of("chatId", su, "video", false))).isEqualTo(404);
        assertThat(uma.status("POST", "/v1/calls", Map.of("chatId", su, "video", false))).isEqualTo(404);

        // Unknown call ids are 404 too; signed out is 401.
        String nobody = java.util.UUID.randomUUID().toString();
        assertThat(sam.status("POST", "/v1/calls/" + nobody + "/answer", null)).isEqualTo(404);
        assertThat(call("GET", "/v1/calls/current", null, null).getStatusCode().value()).isEqualTo(401);
        assertThat(call("GET", "/v1/calls/config", null, null).getStatusCode().value()).isEqualTo(401);
    }

    @Test
    void theCalleeIsWokenAndPushedForAMissedCallOnly() throws Exception {
        TestUser[] p = friends("call_vic", "call_wes");
        TestUser vic = p[0], wes = p[1];
        assertThat(wes.status("PUT", "/v1/devices/current/push-token", Map.of("token", "call-tok-wes", "service", "apns"))).isEqualTo(200);
        String chat = chatWith(vic, wes);
        long before = ((Number) wes.call("GET", "/v1/events?since=0", null).getBody().get("version")).longValue();
        String id = start(vic, chat, false);
        long ringing = ((Number) wes.call("GET", "/v1/events?since=" + before, null).getBody().get("version")).longValue();
        assertThat(ringing).isGreaterThan(before);
        assertThat(wes.status("POST", "/v1/calls/" + id + "/answer", null)).isEqualTo(200);
        assertThat(vic.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);
        Thread.sleep(300);
        assertThat(push.to("call-tok-wes", "message")).isEmpty();
        assertThat(last(wes, chat)).containsEntry("text", "Voice call · 0:00");

        String id2 = start(vic, chat, false);
        assertThat(vic.status("POST", "/v1/calls/" + id2 + "/end", null)).isEqualTo(200);
        assertThat(push.await("call-tok-wes", "message", 1)).singleElement().satisfies(s -> {
            assertThat(s.alert()).isEqualTo("Missed voice call from call_vic");
            assertThat(s.data()).isEqualTo(Map.of("type", "message", "chatId", chat));
        });
    }

    // ---------- ringing with the app closed (owner 2026-12-02) ----------

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String IPHONE = "ab".repeat(32);
    private static final String ANDROID = "fcm-android-call-token-0123456789";

    private static JsonNode payload(TestPush.Sent s) {
        return JSON.readTree(s.data().get("payload"));
    }

    @Test
    void theCalleesPhonesRingWithTheCallersNameEvenWithNotificationsOff() throws Exception {
        TestUser[] p = friends("ring_ana", "ring_ben");
        TestUser ana = p[0], ben = p[1];
        // Ben's iPhone (a PushKit token) and his Android phone; activity notifications are off on both (no push token).
        assertThat(ben.status("PUT", "/v1/devices/current/call-token", Map.of("token", IPHONE, "service", "apns_voip"))).isEqualTo(200);
        String android = (String) ben.loginAgain().get("accessToken");
        assertThat(call("PUT", "/v1/devices/current/call-token", Map.of("token", ANDROID, "service", "fcm"), android).getStatusCode().value())
                .isEqualTo(200);
        assertThat(ana.status("PUT", "/v1/me/profile", Map.of("name", "Ana Khan", "bio", ""))).isEqualTo(200);
        String chat = chatWith(ana, ben);

        String id = start(ana, chat, true);
        // The app gets her whole name; the push only her first name (owner 2026-12-03).
        assertThat(((Map<?, ?>) callOf(ben.call("GET", "/v1/calls/current", null)).get("person")).get("name")).isEqualTo("Ana Khan");
        List<TestPush.Sent> ios = push.await(IPHONE, "call:incomingCall", 1);
        assertThat(ios).hasSize(1);
        assertThat(ios.get(0).service()).isEqualTo("apns_voip");
        JsonNode ring = payload(ios.get(0));
        assertThat(ring.get("eventId").asString()).isEqualTo(id);
        assertThat(ring.get("serverCallId").asString()).isEqualTo(id);
        assertThat(ring.get("hasVideo").asBoolean()).isTrue();
        assertThat(ring.get("caller").get("id").asString()).isEqualTo(ana.userId.toString());
        // The caller's name (owner 2026-12-02: "show the name of the user who is calling"), never an email or photo link.
        assertThat(ring.get("caller").get("displayName").asString()).isEqualTo("Ana");
        assertThat(ios.get(0).toString()).doesNotContain("Khan");
        assertThat(ring.get("caller").has("email")).isFalse();
        assertThat(ring.get("caller").has("avatarUrl")).isFalse();
        assertThat(ring.get("metadata").get("chatId").asString()).isEqualTo(chat);
        assertThat(push.await(ANDROID, "call:incomingCall", 1)).hasSize(1).allSatisfy(s -> assertThat(s.service()).isEqualTo("fcm"));

        // Answered on the iPhone: the Android phone stops ringing; the iPhone (in the call) isn't told to.
        assertThat(ben.status("POST", "/v1/calls/" + id + "/answer", null)).isEqualTo(200);
        List<TestPush.Sent> ended = push.await(ANDROID, "call:callEnded", 1);
        assertThat(ended).hasSize(1);
        assertThat(payload(ended.get(0)).get("serverCallId").asString()).isEqualTo(id);
        assertThat(payload(ended.get(0)).get("reason").asString()).isEqualTo("answeredElsewhere");
        assertThat(payload(ended.get(0)).get("eventId").asString()).isNotEqualTo(id);
        assertThat(push.to(IPHONE, "call:callEnded")).isEmpty();
        assertThat(ana.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);
        Thread.sleep(200);
        assertThat(push.to(ANDROID, "call:callEnded")).hasSize(1);

        // Cancelled by the caller while it rings: every Android phone stops ringing.
        String cancelled = start(ana, chat, false);
        assertThat(push.await(ANDROID, "call:incomingCall", 2)).hasSize(2);
        assertThat(ana.status("POST", "/v1/calls/" + cancelled + "/end", null)).isEqualTo(200);
        assertThat(payload(push.await(ANDROID, "call:callEnded", 2).get(1)).get("reason").asString()).isEqualTo("remoteEnded");

        // Not answered in 45 s: "unanswered".
        String missed = start(ana, chat, false);
        advance(LiveCalls.RING);
        calls.sweep();
        assertThat(payload(push.await(ANDROID, "call:callEnded", 3).get(2)).get("reason").asString()).isEqualTo("unanswered");
        assertThat(payload(push.to(ANDROID, "call:callEnded").get(2)).get("serverCallId").asString()).isEqualTo(missed);

        // Declined on the iPhone: the Android phone hears it was declined elsewhere.
        String declined = start(ana, chat, false);
        assertThat(ben.status("POST", "/v1/calls/" + declined + "/decline", null)).isEqualTo(200);
        assertThat(payload(push.await(ANDROID, "call:callEnded", 4).get(3)).get("reason").asString()).isEqualTo("declinedElsewhere");

        // The caller's own phones never ring, and a dead token is forgotten.
        assertThat(push.to(IPHONE, "call:incomingCall")).hasSize(4);
        assertThat(ana.status("PUT", "/v1/devices/current/call-token", Map.of("token", "bad-call-token-0123456789", "service", "fcm"))).isEqualTo(200);
        String back = start(ben, chat, false);
        assertThat(push.await("bad-call-token-0123456789", "call:incomingCall", 1)).hasSize(1);
        assertThat(ben.status("POST", "/v1/calls/" + back + "/end", null)).isEqualTo(200);
        Thread.sleep(200);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM devices WHERE user_id = ? AND call_token_enc IS NOT NULL", Integer.class,
                com.circlo.server.web.Ids.bytes(ana.userId))).isZero();
    }

    @Test
    void callTokensAreCheckedAndCanBeRemoved() {
        TestUser u = user("ring_tok");
        assertThat(u.status("PUT", "/v1/devices/current/call-token", Map.of("token", IPHONE, "service", "apns"))).isEqualTo(400);
        assertThat(u.status("PUT", "/v1/devices/current/call-token", Map.of("token", "not a token!", "service", "fcm"))).isEqualTo(400);
        assertThat(u.status("PUT", "/v1/devices/current/call-token", Map.of("token", IPHONE, "service", "apns_voip_sandbox"))).isEqualTo(200);
        assertThat(u.status("DELETE", "/v1/devices/current/call-token", null)).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM devices WHERE user_id = ? AND call_token_enc IS NOT NULL", Integer.class,
                com.circlo.server.web.Ids.bytes(u.userId))).isZero();
    }
}
