package com.circlo.server.calls;

import com.circlo.server.notify.PushNames;
import com.circlo.server.notify.PushSender;
import com.circlo.server.notify.PushTokens;
import com.circlo.server.social.People;
import com.circlo.server.web.Ids;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Rings phones with Circlo closed (owner 2026-12-02): a call push to every phone of the person being called that has a
 * call token (devices.call_token_enc), whether or not activity notifications are on. iPhones get a VoIP push and show
 * CallKit's incoming-call screen; Android phones get a data message and show their own. The push carries the caller's
 * name (owner 2026-12-02: "show the name of the user who is calling"), their user id and the call and chat ids; never a
 * photo link or anything else; a group call shows the group's name, or who started it "and 2 others". When a call
 * stops ringing, Android phones are told (iPhones learn it from the app, which
 * the VoIP push woke). Sent off the request thread; nothing about it is logged.
 */
@Component
public class CallRinger {

    private static final Logger log = LoggerFactory.getLogger(CallRinger.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** Why a call stopped ringing, in expo-callkit-telecom's words. */
    public enum Stop {
        ANSWERED_ELSEWHERE("answeredElsewhere"),
        DECLINED_ELSEWHERE("declinedElsewhere"),
        CANCELLED("remoteEnded"),
        UNANSWERED("unanswered");

        final String reason;

        Stop(String reason) {
            this.reason = reason;
        }
    }

    private record Phone(byte[] id, byte[] sealed, String service) {}

    private final JdbcTemplate jdbc;
    private final PushTokens tokens;
    private final PushSender sender;
    private final People people;
    private final ExecutorService pool = Executors.newVirtualThreadPerTaskExecutor();

    public CallRinger(JdbcTemplate jdbc, PushTokens tokens, PushSender sender, People people) {
        this.jdbc = jdbc;
        this.tokens = tokens;
        this.sender = sender;
        this.people = people;
    }

    /** `callee`'s phones ring for a call from `caller`. */
    public void ring(UUID callId, UUID chatId, UUID caller, UUID callee, boolean video, Instant startedAt) {
        People.Person who = people.person(caller);
        ring(callId, chatId, caller, callee, video, startedAt, PushNames.first(who == null ? null : who.name()));
    }

    /** `callee`'s phones ring for a call from `caller`, shown as `title` (a group call: the group's name). */
    public void ring(UUID callId, UUID chatId, UUID caller, UUID callee, boolean video, Instant startedAt, String title) {
        ObjectNode event = JSON.createObjectNode();
        // The call id doubles as the event id, so the push and the open app reporting the same call ring only once.
        event.put("eventId", callId.toString());
        event.put("serverCallId", callId.toString());
        event.put("hasVideo", video);
        event.put("startedAt", startedAt.toString());
        ObjectNode from = event.putObject("caller");
        from.put("id", caller.toString());
        from.put("displayName", title);
        event.putObject("metadata").put("chatId", chatId.toString());
        PushSender.CallMessage message = new PushSender.CallMessage("incomingCall", JSON.writeValueAsString(event));
        pool.execute(() -> send(callee, null, false, message));
    }

    /** `callee`'s Android phones stop ringing, except `exceptDevice` (the one that answered or declined). */
    public void stopRinging(UUID callId, UUID callee, Stop why, UUID exceptDevice) {
        ObjectNode event = JSON.createObjectNode();
        event.put("eventId", Ids.newId().toString());
        event.put("serverCallId", callId.toString());
        event.put("reason", why.reason);
        PushSender.CallMessage message = new PushSender.CallMessage("callEnded", JSON.writeValueAsString(event));
        pool.execute(() -> send(callee, exceptDevice, true, message));
    }

    private void send(UUID user, UUID exceptDevice, boolean androidOnly, PushSender.CallMessage message) {
        try {
            List<Phone> phones = jdbc.query("""
                    SELECT id, call_token_enc, call_service FROM devices
                    WHERE user_id = ? AND revoked_at IS NULL AND call_token_enc IS NOT NULL AND call_service IS NOT NULL""",
                    (rs, i) -> new Phone(rs.getBytes(1), rs.getBytes(2), rs.getString(3)), (Object) Ids.bytes(user));
            for (Phone p : phones) {
                if (exceptDevice != null && exceptDevice.equals(Ids.uuid(p.id()))) {
                    continue;
                }
                if (androidOnly && !"fcm".equals(p.service())) {
                    continue;
                }
                String token = tokens.open(p.id(), p.sealed());
                PushSender.Result result = token == null ? PushSender.Result.UNREGISTERED : sender.sendCall(p.service(), token, message);
                if (result == PushSender.Result.UNREGISTERED) {
                    jdbc.update("UPDATE devices SET call_token_enc = NULL, call_service = NULL WHERE id = ?", (Object) p.id());
                }
            }
        } catch (RuntimeException e) {
            log.warn("call push failed ({})", e.getClass().getSimpleName());
        }
    }
}
