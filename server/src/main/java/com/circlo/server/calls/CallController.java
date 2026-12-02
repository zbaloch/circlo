package com.circlo.server.calls;

import com.circlo.server.auth.TokenService;
import com.circlo.server.social.People;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.Ids;
import com.circlo.server.web.RateLimiter;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.List;
import java.util.Map;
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
 * 1:1 audio and video calls (owner request 2026-12-01), peer-to-peer WebRTC: this only rings, passes signals between
 * the two apps and hands out short-lived TURN credentials. Only the two people in a call see it (anyone else: 404, as
 * for an ended call). Nothing about calls is logged.
 */
@RestController
public class CallController {

    /** A call as I see it: `person` is the other one; `direction` in (they called me) or out. */
    public record CallView(UUID callId, UUID chatId, People.Person person, String direction, boolean video, String state, Instant since) {}

    public record CallResponse(CallView call, List<IceServers.IceServer> iceServers) {}

    public record StartCall(@NotNull UUID chatId, boolean video) {}

    public record NewSignal(String type, String data) {}

    public record SignalsView(List<LiveCalls.Signal> signals) {}

    private final LiveCalls calls;
    private final IceServers ice;
    private final CallsProperties props;
    private final People people;
    private final JdbcTemplate jdbc;
    private final RateLimiter limiter;

    public CallController(LiveCalls calls, IceServers ice, CallsProperties props, People people, JdbcTemplate jdbc, RateLimiter limiter) {
        this.calls = calls;
        this.ice = ice;
        this.props = props;
        this.people = people;
        this.jdbc = jdbc;
        this.limiter = limiter;
    }

    private static UUID me(Jwt jwt) {
        return TokenService.userOf(jwt);
    }

    private CallResponse response(LiveCalls.Snapshot s) {
        CallView view = new CallView(s.callId(), s.chatId(), people.person(s.other()), s.incoming() ? "in" : "out", s.video(),
                s.connected() ? "connected" : "ringing", s.since());
        return new CallResponse(view, ice.at(calls.now()));
    }

    @GetMapping("/v1/calls/config")
    public Map<String, Object> config() {
        return Map.of("enabled", props.enabled());
    }

    /**
     * Calls the other person in a 1:1 chat of mine. 503 `calls_off`; 404 for an unknown chat, one I'm not in, or when
     * either of us blocked the other; 400 `group_call`; 429; 409 `in_call` / `busy`.
     */
    @PostMapping("/v1/calls")
    @ResponseStatus(HttpStatus.CREATED)
    public CallResponse start(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody StartCall r) {
        if (!props.enabled()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "calls_off");
        }
        UUID me = me(jwt);
        byte[] chat = Ids.bytes(r.chatId());
        List<UUID> members = jdbc.query("SELECT user_id FROM chat_members WHERE chat_id = ?", (rs, i) -> Ids.uuid(rs.getBytes(1)), (Object) chat);
        if (!members.contains(me)) {
            throw ApiException.notFound();
        }
        if (members.size() != 2) {
            throw ApiException.badRequest("group_call");
        }
        UUID other = members.get(0).equals(me) ? members.get(1) : members.get(0);
        if (people.blockedEitherWay(Ids.bytes(me), Ids.bytes(other)) || !people.isActive(Ids.bytes(other))) {
            throw ApiException.notFound();
        }
        if (!limiter.tryAcquire("calls", Ids.bytes(me), 20, 600_000)) {
            throw ApiException.rateLimited();
        }
        return response(calls.start(r.chatId(), me, other, r.video()));
    }

    /** The call I'm in or that rings for me (on every device of mine), or 204. */
    @GetMapping("/v1/calls/current")
    public ResponseEntity<CallResponse> current(@AuthenticationPrincipal Jwt jwt) {
        LiveCalls.Snapshot s = calls.current(me(jwt));
        return s == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(response(s));
    }

    @PostMapping("/v1/calls/{id}/answer")
    public CallResponse answer(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id) {
        UUID me = me(jwt);
        LiveCalls.Snapshot s = calls.find(id, me);
        if (people.blockedEitherWay(Ids.bytes(me), Ids.bytes(s.other()))) {
            throw ApiException.notFound();
        }
        return response(calls.answer(id, me, TokenService.deviceOf(jwt)));
    }

    @PostMapping("/v1/calls/{id}/decline")
    public Map<String, String> decline(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id) {
        calls.decline(id, me(jwt), TokenService.deviceOf(jwt));
        return Map.of("status", "declined");
    }

    @PostMapping("/v1/calls/{id}/end")
    public Map<String, String> end(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id) {
        calls.end(id, me(jwt), TokenService.deviceOf(jwt));
        return Map.of("status", "ended");
    }

    @PostMapping("/v1/calls/{id}/signals")
    public Map<String, String> signal(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id, @RequestBody NewSignal r) {
        calls.signal(id, me(jwt), r.type(), r.data());
        return Map.of("status", "sent");
    }

    @GetMapping("/v1/calls/{id}/signals")
    public SignalsView signals(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id,
            @RequestParam(value = "after", defaultValue = "0") long after) {
        return new SignalsView(calls.signals(id, me(jwt), after));
    }

    @PostMapping("/v1/calls/{id}/alive")
    public Map<String, String> alive(@AuthenticationPrincipal Jwt jwt, @PathVariable("id") UUID id) {
        calls.alive(id, me(jwt));
        return Map.of("status", "alive");
    }
}
