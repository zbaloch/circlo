package com.circlo.server.calls;

import com.circlo.server.auth.TokenService;
import com.circlo.server.notify.PushNames;
import com.circlo.server.social.People;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.ClientFeatures;
import com.circlo.server.web.Ids;
import com.circlo.server.web.RateLimiter;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Audio and video calls (owner request 2026-12-01), peer-to-peer WebRTC: this only rings, passes signals between the
 * apps and hands out short-lived TURN credentials. A 1:1 chat's call is {@link LiveCalls}; a group chat's is a
 * {@link GroupCalls} group call (owner 2026-12-02), on the same endpoints. Only the people in a call, or rung for it,
 * see it (anyone else: 404, as for an ended call); anyone in a group chat sees that its call is on, to join it. Nothing
 * about calls is logged.
 */
@RestController
public class CallController {

    /**
     * A call as I see it: `person` is the other one (a group call: who started it); `direction` in (they called me) or
     * out. A group call has its `title` and who else is in it now (`people`, minus anyone blocked either way with me).
     */
    public record CallView(UUID callId, UUID chatId, People.Person person, String direction, boolean video, String state, Instant since,
            boolean group, String title, List<People.Person> people) {}

    public record CallResponse(CallView call, List<IceServers.IceServer> iceServers) {}

    /** A group chat's call that's on: who's in it. */
    public record ChatCallView(UUID callId, boolean video, List<People.Person> people, Instant since) {}

    public record StartCall(@NotNull UUID chatId, boolean video) {}

    /** `to`: whom it's for (group calls only). */
    public record NewSignal(String type, String data, UUID to) {}

    public record SignalsView(List<LiveCalls.Signal> signals) {}

    private final LiveCalls calls;
    private final GroupCalls groups;
    private final IceServers ice;
    private final CallsProperties props;
    private final People people;
    private final JdbcTemplate jdbc;
    private final RateLimiter limiter;

    public CallController(LiveCalls calls, GroupCalls groups, IceServers ice, CallsProperties props, People people, JdbcTemplate jdbc,
            RateLimiter limiter) {
        this.calls = calls;
        this.groups = groups;
        this.ice = ice;
        this.props = props;
        this.people = people;
        this.jdbc = jdbc;
        this.limiter = limiter;
    }

    private static UUID me(Jwt jwt) {
        return TokenService.userOf(jwt);
    }

    /**
     * Whether the calling app knows group calls ("groupcalls" in X-Circlo-Features). Apps from before them (1.2) never
     * see one ring and can't start one: they'd treat it as a 1:1 call that never connects.
     */
    static boolean knowsGroupCalls() {
        return ClientFeatures.has(GROUP_CALLS);
    }

    public static final String GROUP_CALLS = "groupcalls";

    private CallResponse response(LiveCalls.Snapshot s, UUID me) {
        CallView view = new CallView(s.callId(), s.chatId(), people.person(s.other()), s.incoming() ? "in" : "out", s.video(),
                s.connected() ? "connected" : "ringing", s.since(), s.group(), s.title(), visible(s.people(), me));
        return new CallResponse(view, ice.at(calls.now()));
    }

    /** These people, as I may see them: not anyone blocked either way with me. */
    private List<People.Person> visible(List<UUID> ids, UUID me) {
        Map<UUID, People.Person> found = people.persons(ids);
        return ids.stream().filter(u -> !people.blockedEitherWay(Ids.bytes(me), Ids.bytes(u))).map(found::get).filter(Objects::nonNull).toList();
    }

    private List<UUID> members(byte[] chat) {
        return jdbc.query("SELECT user_id FROM chat_members WHERE chat_id = ?", (rs, i) -> Ids.uuid(rs.getBytes(1)), (Object) chat);
    }

    private boolean member(UUID chatId, UUID me) {
        return !jdbc.queryForList("SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?", Ids.bytes(chatId), Ids.bytes(me)).isEmpty();
    }

    /** A group call's title: the group's name, or "Ana and 2 others" (a first name: it's what the phones ring with). */
    private String title(byte[] chat, UUID starter, int memberCount) {
        String name = jdbc.queryForObject("SELECT name FROM chats WHERE id = ?", String.class, (Object) chat);
        if (name != null && !name.isBlank()) {
            return name;
        }
        People.Person who = people.person(starter);
        int others = memberCount - 2;
        return PushNames.first(who == null ? null : who.name()) + " and " + others + (others == 1 ? " other" : " others");
    }

    @GetMapping("/v1/calls/config")
    public Map<String, Object> config() {
        return Map.of("enabled", props.enabled());
    }

    /**
     * Calls the other person in a 1:1 chat of mine, or starts my group chat's call (ringing everyone in it but anyone
     * blocked either way with me), or joins the one that's on. 503 `calls_off`; 404 for an unknown chat, one I'm not
     * in, or (1:1) when either of us blocked the other; 429; 409 `in_call` / `busy` / `call_full`; 400 `group_call` for a
     * group chat from an app that doesn't know group calls.
     */
    @PostMapping("/v1/calls")
    @ResponseStatus(HttpStatus.CREATED)
    public CallResponse start(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody StartCall r) {
        if (!props.enabled()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "calls_off");
        }
        UUID me = me(jwt);
        byte[] chat = Ids.bytes(r.chatId());
        List<UUID> members = members(chat);
        if (!members.contains(me) || members.size() < 2) {
            throw ApiException.notFound();
        }
        if (!limiter.tryAcquire("calls", Ids.bytes(me), 20, 600_000)) {
            throw ApiException.rateLimited();
        }
        if (members.size() > 2 && !knowsGroupCalls()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "group_call");
        }
        if (members.size() > 2) {
            List<UUID> ring = members.stream()
                    .filter(u -> !u.equals(me) && people.isActive(Ids.bytes(u)) && !people.blockedEitherWay(Ids.bytes(me), Ids.bytes(u)))
                    .toList();
            String title = title(chat, me, members.size());
            return response(groups.startOrJoin(r.chatId(), me, TokenService.deviceOf(jwt), members, ring, r.video(), title), me);
        }
        UUID other = members.get(0).equals(me) ? members.get(1) : members.get(0);
        // A chat of two people no longer connected is closed (owner 2026-12-03): no calls either.
        if (!people.friends(Ids.bytes(me), Ids.bytes(other)) || people.blockedEitherWay(Ids.bytes(me), Ids.bytes(other))
                || !people.isActive(Ids.bytes(other))) {
            throw ApiException.notFound();
        }
        return response(calls.start(r.chatId(), me, other, r.video()), me);
    }

    /** The call I'm in or that rings for me (on every device of mine), or 204. A group call only to apps that know them. */
    @GetMapping("/v1/calls/current")
    public ResponseEntity<CallResponse> current(@AuthenticationPrincipal Jwt jwt) {
        UUID me = me(jwt);
        LiveCalls.Snapshot s = calls.current(me);
        if (s == null && knowsGroupCalls()) {
            s = groups.current(me);
        }
        return s == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(response(s, me));
    }

    /** My group chat's call, if one is on (to join it), or 204. 404 for a chat I'm not in. */
    @GetMapping("/v1/chats/{chatId}/call")
    public ResponseEntity<ChatCallView> inChat(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId) {
        UUID me = me(jwt);
        if (!member(chatId, me)) {
            throw ApiException.notFound();
        }
        GroupCalls.InChat on = groups.inChat(chatId);
        return on == null ? ResponseEntity.noContent().build()
                : ResponseEntity.ok(new ChatCallView(on.callId(), on.video(), visible(on.people(), me), on.since()));
    }

    @PostMapping("/v1/calls/{id}/answer")
    public CallResponse answer(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id) {
        UUID me = me(jwt);
        if (groups.has(id)) {
            LiveCalls.Snapshot g = groups.current(me);
            if (g == null || !g.callId().equals(id) || !member(g.chatId(), me)) {
                throw ApiException.notFound();
            }
            return response(groups.answer(id, me, TokenService.deviceOf(jwt)), me);
        }
        LiveCalls.Snapshot s = calls.find(id, me);
        if (people.blockedEitherWay(Ids.bytes(me), Ids.bytes(s.other()))) {
            throw ApiException.notFound();
        }
        return response(calls.answer(id, me, TokenService.deviceOf(jwt)), me);
    }

    @PostMapping("/v1/calls/{id}/decline")
    public Map<String, String> decline(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id) {
        if (groups.has(id)) {
            groups.decline(id, me(jwt), TokenService.deviceOf(jwt));
        } else {
            calls.decline(id, me(jwt), TokenService.deviceOf(jwt));
        }
        return Map.of("status", "declined");
    }

    /** I hang up (a group call: I leave it, and it goes on for the others). */
    @PostMapping("/v1/calls/{id}/end")
    public Map<String, String> end(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id) {
        if (groups.has(id)) {
            groups.leave(id, me(jwt), TokenService.deviceOf(jwt));
        } else {
            calls.end(id, me(jwt), TokenService.deviceOf(jwt));
        }
        return Map.of("status", "ended");
    }

    /** A signal for the other person (a group call: for `to`, who's in it and not blocked either way with me). */
    @PostMapping("/v1/calls/{id}/signals")
    public Map<String, String> signal(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id, @RequestBody NewSignal r) {
        UUID me = me(jwt);
        if (groups.has(id)) {
            stillInChat(id, me);
            if (r.to() != null && people.blockedEitherWay(Ids.bytes(me), Ids.bytes(r.to()))) {
                throw ApiException.notFound();
            }
            groups.signal(id, me, r.to(), r.type(), r.data());
        } else {
            calls.signal(id, me, r.type(), r.data());
        }
        return Map.of("status", "sent");
    }

    @GetMapping("/v1/calls/{id}/signals")
    public SignalsView signals(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id,
            @RequestParam(value = "after", defaultValue = "0") long after) {
        UUID me = me(jwt);
        if (groups.has(id)) {
            stillInChat(id, me);
            return new SignalsView(groups.signals(id, me, after));
        }
        return new SignalsView(calls.signals(id, me, after));
    }

    /**
     * Someone taken out of a group chat is out of its call at once (404), for signals as well as `alive` (security audit
     * 2026-12-03: signals used to go on until the next `alive`).
     */
    private void stillInChat(UUID id, UUID me) {
        LiveCalls.Snapshot g = groups.current(me);
        if (g != null && g.callId().equals(id) && !member(g.chatId(), me)) {
            groups.removed(id, me);
            throw ApiException.notFound();
        }
    }

    /** My app is still in the call. In a group call, someone taken out of the chat is out of its call too (404). */
    @PostMapping("/v1/calls/{id}/alive")
    public Map<String, String> alive(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id) {
        UUID me = me(jwt);
        if (groups.has(id)) {
            stillInChat(id, me);
            groups.alive(id, me);
        } else {
            calls.alive(id, me);
        }
        return Map.of("status", "alive");
    }
}
