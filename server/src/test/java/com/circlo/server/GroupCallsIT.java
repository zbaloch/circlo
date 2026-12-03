package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.calls.GroupCalls;
import com.circlo.server.calls.LiveCalls;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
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
 * Group calls (owner 2026-12-02: "group calls can be made too"; chose peer-to-peer, up to 6): a call in a group chat
 * rings everyone in it; up to six are in it at once, each sending pictures and sound straight to each of the others. The
 * server rings, keeps who's in it, and passes each signal to the one person it's addressed to.
 */
@ExtendWith(OutputCaptureExtension.class)
class GroupCallsIT extends IntegrationTest {

    /** Everyone here is on today's app, which knows group calls (CallsIT has what 1.2 apps get). */
    @Override
    protected TestUser user(String username) {
        return super.user(username).app("groupcalls");
    }

    @DynamicPropertySource
    static void calls(DynamicPropertyRegistry registry) {
        registry.add("circlo.calls.enabled", () -> "true");
        registry.add("circlo.calls.turn-urls", () -> "stun:turn.example.test:3478");
        registry.add("circlo.calls.turn-secret", () -> "turn-test-only-not-a-secret");
        registry.add("circlo.calls.scheduled", () -> "false");
    }

    @Autowired
    private LiveCalls calls;

    @Autowired
    private GroupCalls groups;

    private Instant now = Instant.now();

    @BeforeAll
    void fixedClock() {
        calls.setClock(Clock.fixed(now, ZoneOffset.UTC));
        groups.setClock(Clock.fixed(now, ZoneOffset.UTC));
    }

    private void advance(Duration d) {
        now = now.plus(d);
        calls.setClock(Clock.fixed(now, ZoneOffset.UTC));
        groups.setClock(Clock.fixed(now, ZoneOffset.UTC));
    }

    @AfterAll
    void realClock() {
        calls.setClock(Clock.systemUTC());
        groups.setClock(Clock.systemUTC());
    }

    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** `owner` and these new friends of theirs, and a group chat of them all (named, if `name`). */
    private String group(TestUser owner, String name, TestUser... others) {
        List<String> ids = new ArrayList<>();
        for (TestUser o : others) {
            owner.befriend(o);
            ids.add(o.userId.toString());
        }
        owner.inMyCircle(1, others); // a group's people are in one of my circles
        Map<String, Object> body = name == null ? Map.of("userIds", ids) : Map.of("userIds", ids, "name", name);
        var r = owner.call("POST", "/v1/chats", body);
        assertThat(r.getStatusCode().value()).isEqualTo(201);
        return (String) r.getBody().get("chatId");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> callOf(ResponseEntity<Map<String, Object>> r) {
        return (Map<String, Object>) r.getBody().get("call");
    }

    @SuppressWarnings("unchecked")
    private static List<String> people(Map<String, Object> call) {
        return ((List<Map<String, Object>>) call.get("people")).stream().map(p -> (String) p.get("userId")).toList();
    }

    private Map<String, Object> current(TestUser u) {
        var r = u.call("GET", "/v1/calls/current", null);
        return r.getStatusCode().value() == 204 ? null : callOf(r);
    }

    private ResponseEntity<Map<String, Object>> startOrJoin(TestUser u, String chat, boolean video) {
        return u.call("POST", "/v1/calls", Map.of("chatId", chat, "video", video));
    }

    private void alive(TestUser... us) {
        for (TestUser u : us) {
            Map<String, Object> c = current(u);
            assertThat(u.status("POST", "/v1/calls/" + c.get("callId") + "/alive", null)).isEqualTo(200);
        }
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> signals(TestUser u, String id) {
        return (List<Map<String, Object>>) u.call("GET", "/v1/calls/" + id + "/signals?after=0", null).getBody().get("signals");
    }

    private Map<String, Object> last(TestUser u, String chat) {
        return u.get("/v1/chats/" + chat + "/messages?voice=1").getLast();
    }

    @Test
    @SuppressWarnings("unchecked")
    void aGroupCallRingsEveryoneAndPeopleComeAndGo(CapturedOutput output) throws Exception {
        TestUser ana = user("gc_ana"), ben = user("gc_ben"), cy = user("gc_cy"), dee = user("gc_dee"), eve = user("gc_eve");
        assertThat(ana.status("PUT", "/v1/me/profile", Map.of("name", "Ana Khan", "bio", ""))).isEqualTo(200);
        String chat = group(ana, null, ben, cy, dee);
        assertThat(ben.status("PUT", "/v1/devices/current/call-token", Map.of("token", "cd".repeat(32), "service", "apns_voip"))).isEqualTo(200);

        var started = startOrJoin(ana, chat, true);
        assertThat(started.getStatusCode().value()).isEqualTo(201);
        Map<String, Object> call = callOf(started);
        String id = (String) call.get("callId");
        assertThat((Map<String, Object>) call.get("person")).containsEntry("name", "Ana Khan");
        // An unnamed group is called after who started it, by her first name (it's the phones' ringing title too).
        String title = "Ana and 2 others";
        assertThat(call).containsEntry("group", true).containsEntry("title", title).containsEntry("chatId", chat)
                .containsEntry("direction", "out").containsEntry("state", "ringing").containsEntry("video", true);
        assertThat(people(call)).isEmpty();
        assertThat((List<?>) started.getBody().get("iceServers")).hasSize(1);

        // Everyone else rings, their phones too, with the group's title.
        for (TestUser u : List.of(ben, cy, dee)) {
            Map<String, Object> ringing = current(u);
            assertThat(ringing).as(u.username).containsEntry("callId", id).containsEntry("direction", "in").containsEntry("state", "ringing")
                    .containsEntry("group", true).containsEntry("title", title);
            assertThat((Map<String, Object>) ringing.get("person")).containsEntry("userId", ana.userId.toString());
        }
        JsonNode ring = JSON.readTree(push.await("cd".repeat(32), "call:incomingCall", 1).get(0).data().get("payload"));
        assertThat(ring.get("serverCallId").asString()).isEqualTo(id);
        assertThat(ring.get("caller").get("displayName").asString()).isEqualTo(title);
        assertThat(ring.get("metadata").get("chatId").asString()).isEqualTo(chat);
        assertThat(current(eve)).isNull();

        // Anyone in the chat can see it's on (to join it); nobody else can.
        var on = cy.call("GET", "/v1/chats/" + chat + "/call", null);
        assertThat(on.getBody()).containsEntry("callId", id).containsEntry("video", true);
        assertThat(people(on.getBody())).containsExactly(ana.userId.toString());
        assertThat(eve.status("GET", "/v1/chats/" + chat + "/call", null)).isEqualTo(404);
        for (String path : List.of("/answer", "/decline", "/end", "/alive")) {
            assertThat(eve.status("POST", "/v1/calls/" + id + path, null)).as(path).isEqualTo(404);
        }
        assertThat(eve.status("GET", "/v1/calls/" + id + "/signals?after=0", null)).isEqualTo(404);

        // Ben answers: he's in with Ana, and sends his offer to her (the one who joins later offers).
        var answered = ben.call("POST", "/v1/calls/" + id + "/answer", null);
        assertThat(answered.getStatusCode().value()).isEqualTo(200);
        assertThat(callOf(answered)).containsEntry("state", "connected");
        assertThat(people(callOf(answered))).containsExactly(ana.userId.toString());
        assertThat(people(current(ana))).containsExactly(ben.userId.toString());
        assertThat(current(ana)).containsEntry("state", "connected");
        // Still ringing for the others.
        assertThat(current(cy)).containsEntry("state", "ringing");
        // A signal in a group call says whom it's for.
        assertThat(ben.call("POST", "/v1/calls/" + id + "/signals", Map.of("type", "offer", "data", "v=0 ben")).getBody())
                .containsEntry("error", "invalid_signal");
        assertThat(ben.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "offer", "data", "v=0 ben", "to", ana.userId.toString())))
                .isEqualTo(200);
        // Not to someone who isn't in it (yet).
        assertThat(ben.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "offer", "data", "x", "to", cy.userId.toString())))
                .isEqualTo(404);
        assertThat(signals(ana, id)).singleElement().satisfies(s -> assertThat(s).containsEntry("type", "offer").containsEntry("data", "v=0 ben")
                .containsEntry("from", ben.userId.toString()).containsEntry("seq", 1));
        assertThat(signals(ben, id)).isEmpty();

        // Cy joins from the chat (the same call), and offers to both.
        var joined = startOrJoin(cy, chat, false);
        assertThat(joined.getStatusCode().value()).isEqualTo(201);
        assertThat(callOf(joined)).containsEntry("callId", id).containsEntry("state", "connected");
        assertThat(people(callOf(joined))).containsExactlyInAnyOrder(ana.userId.toString(), ben.userId.toString());
        for (TestUser to : List.of(ana, ben)) {
            assertThat(cy.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "offer", "data", "v=0 cy", "to", to.userId.toString())))
                    .isEqualTo(200);
        }
        assertThat(signals(ben, id)).extracting(s -> s.get("from")).containsExactly(cy.userId.toString());
        assertThat(signals(ana, id)).extracting(s -> s.get("from")).containsExactly(ben.userId.toString(), cy.userId.toString());
        // Starting again while in it: already on a call.
        assertThat(startOrJoin(cy, chat, false).getBody()).containsEntry("error", "in_call");

        // Dee declines; it goes on for the rest.
        assertThat(dee.status("POST", "/v1/calls/" + id + "/decline", null)).isEqualTo(200);
        assertThat(current(dee)).isNull();
        // Once declined, it's none of hers (she can still join from the chat).
        assertThat(dee.status("POST", "/v1/calls/" + id + "/decline", null)).isEqualTo(404);

        // A minute together; Ben leaves, then Ana: Cy is alone and nobody rings, so it's over.
        advance(Duration.ofSeconds(60));
        alive(ana, ben, cy);
        groups.sweep();
        assertThat(ben.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);
        assertThat(people(current(ana))).containsExactly(cy.userId.toString());
        assertThat(ana.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);
        assertThat(current(cy)).isNull();
        assertThat(cy.status("GET", "/v1/chats/" + chat + "/call", null)).isEqualTo(204);
        assertThat(cy.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(404);

        // One message records it, from whoever started it.
        Map<String, Object> record = last(dee, chat);
        assertThat(record).containsEntry("text", "Group video call · 1:00").containsEntry("senderId", ana.userId.toString());
        assertThat((Map<String, Object>) record.get("call")).containsEntry("outcome", "answered").containsEntry("seconds", 60)
                .containsEntry("video", true);

        assertThat(output.getAll()).doesNotContain(id).doesNotContain("v=0 ben").doesNotContain(ana.userId.toString()).doesNotContain(chat);
    }

    @Test
    void sixAtMost() {
        TestUser host = user("gc_six0");
        List<TestUser> others = new ArrayList<>();
        for (int i = 1; i <= 6; i++) {
            others.add(user("gc_six" + i));
        }
        String chat = group(host, "Six", others.toArray(TestUser[]::new));
        var started = startOrJoin(host, chat, false);
        assertThat(callOf(started)).containsEntry("title", "Six");
        String id = (String) callOf(started).get("callId");
        for (int i = 0; i < 5; i++) {
            assertThat(others.get(i).status("POST", "/v1/calls/" + id + "/answer", null)).isEqualTo(200);
        }
        var full = others.get(5).call("POST", "/v1/calls/" + id + "/answer", null);
        assertThat(full.getStatusCode().value()).isEqualTo(409);
        assertThat(full.getBody()).containsEntry("error", "call_full");
        assertThat(startOrJoin(others.get(5), chat, false).getBody()).containsEntry("error", "call_full");
        // Once someone leaves there's room.
        assertThat(others.get(0).status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);
        assertThat(others.get(5).status("POST", "/v1/calls/" + id + "/answer", null)).isEqualTo(200);
    }

    @Test
    @SuppressWarnings("unchecked")
    void nobodyJoiningIsAMissedCall() throws Exception {
        TestUser fay = user("gc_fay"), gus = user("gc_gus"), hal = user("gc_hal");
        String chat = group(fay, "Lunch", gus, hal);
        assertThat(gus.status("PUT", "/v1/devices/current/call-token", Map.of("token", "fcm-gus-call-token-0123456789", "service", "fcm")))
                .isEqualTo(200);
        assertThat(gus.status("PUT", "/v1/devices/current/push-token", Map.of("token", "gc-tok-gus", "service", "fcm"))).isEqualTo(200);

        // Not answered in 45 s.
        startOrJoin(fay, chat, false);
        advance(LiveCalls.RING);
        groups.sweep();
        assertThat(current(fay)).isNull();
        assertThat(current(gus)).isNull();
        assertThat(last(gus, chat)).containsEntry("text", "Missed group voice call").containsEntry("senderId", fay.userId.toString());
        assertThat((Map<String, Object>) last(gus, chat).get("call")).containsEntry("outcome", "missed");
        // The push names the group (its name, which all its people see), never who else was rung.
        assertThat(push.await("gc-tok-gus", "message", 1)).extracting(TestPush.Sent::alert).containsExactly("Missed group voice call in Lunch");
        assertThat(JSON.readTree(push.await("fcm-gus-call-token-0123456789", "call:callEnded", 1).get(0).data().get("payload"))
                .get("reason").asString()).isEqualTo("unanswered");

        // Everyone declines: over at once.
        String id = (String) callOf(startOrJoin(fay, chat, true)).get("callId");
        assertThat(gus.status("POST", "/v1/calls/" + id + "/decline", null)).isEqualTo(200);
        assertThat(current(fay)).isNotNull();
        assertThat(hal.status("POST", "/v1/calls/" + id + "/decline", null)).isEqualTo(200);
        assertThat(current(fay)).isNull();
        assertThat(last(gus, chat)).containsEntry("text", "Missed group video call");

        // The one who started it hangs up while it rings: the phones stop ringing (Gus declined on this phone above, so
        // it wasn't told then).
        String cancelled = (String) callOf(startOrJoin(fay, chat, false)).get("callId");
        assertThat(fay.status("POST", "/v1/calls/" + cancelled + "/end", null)).isEqualTo(200);
        assertThat(current(hal)).isNull();
        List<TestPush.Sent> ended = push.await("fcm-gus-call-token-0123456789", "call:callEnded", 2);
        assertThat(JSON.readTree(ended.get(1).data().get("payload")).get("reason").asString()).isEqualTo("remoteEnded");
    }

    @Test
    void silenceDropsSomeoneAndTheLastTwoEndIt() {
        TestUser ivy = user("gc_ivy"), jon = user("gc_jon"), kim = user("gc_kim");
        String chat = group(ivy, null, jon, kim);
        String id = (String) callOf(startOrJoin(ivy, chat, false)).get("callId");
        assertThat(jon.status("POST", "/v1/calls/" + id + "/answer", null)).isEqualTo(200);
        assertThat(kim.status("POST", "/v1/calls/" + id + "/answer", null)).isEqualTo(200);
        // Kim's app goes quiet; the others carry on.
        for (int i = 0; i < 5; i++) {
            advance(Duration.ofSeconds(20));
            alive(ivy, jon);
            groups.sweep();
        }
        assertThat(current(kim)).isNull();
        assertThat(people(current(ivy))).containsExactly(jon.userId.toString());
        // Then Jon leaves: Ivy is alone, so it ends.
        assertThat(jon.status("POST", "/v1/calls/" + id + "/end", null)).isEqualTo(200);
        assertThat(current(ivy)).isNull();
        assertThat(last(kim, chat)).containsEntry("text", "Group voice call · 1:40");
    }

    @Test
    void oneCallAtATimeBlocksAndLeavingTheChat() {
        TestUser lea = user("gc_lea"), max = user("gc_max"), ned = user("gc_ned"), ola = user("gc_ola");
        String chat = group(lea, null, max, ned, ola);
        // Max is on a 1:1 call with Lea's friend Ned: he isn't rung.
        max.befriend(ned);
        String pair = (String) max.call("POST", "/v1/chats", Map.of("userIds", List.of(ned.userId.toString()))).getBody().get("chatId");
        String one = (String) callOf(max.call("POST", "/v1/calls", Map.of("chatId", pair, "video", false))).get("callId");
        assertThat(ned.status("POST", "/v1/calls/" + one + "/answer", null)).isEqualTo(200);
        // Ola blocked Lea: she isn't rung either.
        assertThat(ola.status("POST", "/v1/blocks/" + lea.userId, null)).isEqualTo(200);

        String id = (String) callOf(startOrJoin(lea, chat, false)).get("callId");
        assertThat(current(max)).containsEntry("callId", one);
        assertThat(current(ola)).isNull();
        // On a group call: no other call, either way.
        assertThat(lea.call("POST", "/v1/calls", Map.of("chatId", pair, "video", false)).getStatusCode().value()).isEqualTo(404);
        assertThat(max.status("POST", "/v1/calls/" + one + "/end", null)).isEqualTo(200);
        String leaMax = (String) lea.call("POST", "/v1/chats", Map.of("userIds", List.of(max.userId.toString()))).getBody().get("chatId");
        assertThat(max.call("POST", "/v1/calls", Map.of("chatId", leaMax, "video", false)).getBody()).containsEntry("error", "busy");
        assertThat(lea.call("POST", "/v1/calls", Map.of("chatId", leaMax, "video", false)).getBody()).containsEntry("error", "in_call");

        // Ola joins by herself: she and Lea don't see or reach each other.
        assertThat(startOrJoin(ola, chat, false).getStatusCode().value()).isEqualTo(201);
        assertThat(people(current(ola))).isEmpty();
        assertThat(people(current(lea))).isEmpty();
        assertThat(ola.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "offer", "data", "x", "to", lea.userId.toString())))
                .isEqualTo(404);

        // Max joins; then Lea takes him out of the chat: at once he can't signal or hear signals (security audit
        // 2026-12-03), and he's out of the call.
        assertThat(startOrJoin(max, chat, false).getStatusCode().value()).isEqualTo(201);
        assertThat(people(current(lea))).containsExactly(max.userId.toString());
        assertThat(lea.status("DELETE", "/v1/chats/" + chat + "/members/" + max.userId, null)).isEqualTo(200);
        assertThat(max.status("POST", "/v1/calls/" + id + "/signals", Map.of("type", "offer", "data", "x", "to", lea.userId.toString())))
                .isEqualTo(404);
        assertThat(current(max)).isNull();
        assertThat(max.status("GET", "/v1/calls/" + id + "/signals?after=0", null)).isEqualTo(404);
        assertThat(max.status("POST", "/v1/calls/" + id + "/alive", null)).isEqualTo(404);
    }
}
