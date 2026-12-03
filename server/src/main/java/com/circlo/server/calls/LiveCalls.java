package com.circlo.server.calls;

import com.circlo.server.chats.ChatController;
import com.circlo.server.notify.Signals;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.Ids;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Predicate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Calls going on now, in memory only (one server instance, like {@link Signals}; a restart ends them, unrecorded). One
 * call per person at a time. The server only passes each side's WebRTC signals to the other; audio and video go
 * directly between the two phones. Nothing about a call is logged or stored, except the chat message that records
 * how it ended ({@link ChatController#recordCall}). Every change wakes both people's apps. Calls in group chats are
 * {@link GroupCalls}; someone in or rung for one of those is busy here too.
 */
@Component
public class LiveCalls {

    private static final Logger log = LoggerFactory.getLogger(LiveCalls.class);

    /** Unanswered for this long: missed. */
    public static final Duration RING = Duration.ofSeconds(45);
    /**
     * Connected, and nothing from one side (POST alive) for longer than this: ended. Generous because a phone in the
     * background may hold the app's timers back for a while; a phone that's really gone is noticed sooner by the other
     * phone, whose connection drops.
     */
    public static final Duration SILENCE = Duration.ofSeconds(90);
    /** The longest a call lasts. */
    public static final Duration LONGEST = Duration.ofHours(4);
    public static final int MAX_SIGNALS = 500;
    public static final int MAX_SIGNAL_BYTES = 64 * 1024;
    /** All of one call's signals together (an offer is a few KB; this stops one call filling the server's memory). */
    static final int MAX_CALL_BYTES = 2 * 1024 * 1024;
    public static final Set<String> SIGNAL_TYPES = Set.of("offer", "answer", "candidate", "camera", "bye");

    /** A signal from someone in the call (`from`): `seq` counts from 1 for each recipient. */
    public record Signal(long seq, String type, String data, UUID from) {}

    /**
     * A call as one of its people sees it. `other`: the other person (in a group call, who started it). `since`: when it
     * started ringing, or when it connected. `group`: a group call, with its `title` and who else is in it (`people`).
     */
    public record Snapshot(UUID callId, UUID chatId, UUID other, boolean incoming, boolean video, boolean connected, Instant since,
            boolean group, String title, List<UUID> people) {

        Snapshot(UUID callId, UUID chatId, UUID other, boolean incoming, boolean video, boolean connected, Instant since) {
            this(callId, chatId, other, incoming, video, connected, since, false, null, List.of());
        }
    }

    private static final class Call {
        final UUID id = Ids.newId();
        final UUID chatId;
        final UUID caller;
        final UUID callee;
        final boolean video;
        final Instant startedAt;
        boolean connected;
        Instant connectedAt;
        Instant callerAlive;
        Instant calleeAlive;
        final List<Signal> toCaller = new ArrayList<>();
        final List<Signal> toCallee = new ArrayList<>();
        int bytes;

        Call(UUID chatId, UUID caller, UUID callee, boolean video, Instant now) {
            this.chatId = chatId;
            this.caller = caller;
            this.callee = callee;
            this.video = video;
            this.startedAt = now;
        }

        UUID other(UUID me) {
            return me.equals(caller) ? callee : caller;
        }

        Snapshot view(UUID me) {
            return new Snapshot(id, chatId, other(me), me.equals(callee), video, connected, connected ? connectedAt : startedAt);
        }

        /** Seconds between connecting and `end`, at most {@link #LONGEST}. */
        int seconds(Instant end) {
            long s = Duration.between(connectedAt, end).getSeconds();
            return (int) Math.max(0, Math.min(s, LONGEST.getSeconds()));
        }
    }

    private record Finished(UUID chatId, UUID caller, UUID callee, boolean video, String outcome, int seconds) {}

    private final ChatController chats;
    private final Signals signals;
    private final CallsProperties props;
    private final CallRinger ringer;
    private final Map<UUID, Call> calls = new HashMap<>();
    private final Map<UUID, Call> byPerson = new HashMap<>();
    private volatile Clock clock = Clock.systemUTC();
    /** Busy on a group call (or rung for one); set by {@link GroupCalls}. */
    private volatile Predicate<UUID> busyElsewhere = u -> false;

    public LiveCalls(ChatController chats, Signals signals, CallsProperties props, CallRinger ringer) {
        this.chats = chats;
        this.signals = signals;
        this.props = props;
        this.ringer = ringer;
    }

    /** For tests: the clock every timer runs on. */
    public void setClock(Clock clock) {
        this.clock = clock;
    }

    public Instant now() {
        return clock.instant();
    }

    void alsoBusy(Predicate<UUID> elsewhere) {
        this.busyElsewhere = elsewhere;
    }

    /** On a 1:1 call, or rung for one. */
    public synchronized boolean busy(UUID person) {
        return byPerson.containsKey(person);
    }

    /** A live 1:1 call. */
    public synchronized boolean has(UUID callId) {
        return calls.containsKey(callId);
    }

    /**
     * Rings `callee`. 409 `in_call` if the caller is in a call; 409 `busy` if the callee is, which is recorded as a
     * missed call for them.
     */
    public Snapshot start(UUID chatId, UUID caller, UUID callee, boolean video) {
        Snapshot view;
        Call started = null;
        // Asked before taking this lock (GroupCalls asks here from inside its own).
        boolean callerElsewhere = busyElsewhere.test(caller);
        boolean calleeElsewhere = busyElsewhere.test(callee);
        synchronized (this) {
            if (callerElsewhere || byPerson.containsKey(caller)) {
                throw ApiException.conflict("in_call");
            }
            if (calleeElsewhere || byPerson.containsKey(callee)) {
                view = null;
            } else {
                Call c = new Call(chatId, caller, callee, video, now());
                calls.put(c.id, c);
                byPerson.put(caller, c);
                byPerson.put(callee, c);
                view = c.view(caller);
                started = c;
            }
        }
        if (view == null) {
            finish(new Finished(chatId, caller, callee, video, "missed", 0));
            throw ApiException.conflict("busy");
        }
        wake(caller, callee);
        ringer.ring(started.id, chatId, caller, callee, video, started.startedAt);
        return view;
    }

    /** My call, or null. */
    public synchronized Snapshot current(UUID me) {
        Call c = byPerson.get(me);
        return c == null ? null : c.view(me);
    }

    /** One of my calls; 404 for anyone else. */
    public synchronized Snapshot find(UUID callId, UUID me) {
        return mine(callId, me).view(me);
    }

    private Call mine(UUID callId, UUID me) {
        Call c = calls.get(callId);
        if (c == null || !(c.caller.equals(me) || c.callee.equals(me))) {
            throw ApiException.notFound();
        }
        return c;
    }

    /** The callee answers on `device` while it rings (their other phones stop); otherwise 409 `not_ringing`. */
    public Snapshot answer(UUID callId, UUID me, UUID device) {
        Call c;
        Snapshot view;
        synchronized (this) {
            c = mine(callId, me);
            if (!c.callee.equals(me) || c.connected) {
                throw ApiException.conflict("not_ringing");
            }
            Instant now = now();
            c.connected = true;
            c.connectedAt = now;
            c.callerAlive = now;
            c.calleeAlive = now;
            view = c.view(me);
        }
        wake(c.caller, c.callee);
        ringer.stopRinging(c.id, c.callee, CallRinger.Stop.ANSWERED_ELSEWHERE, device);
        return view;
    }

    /** The callee declines on `device` while it rings; otherwise 409 `not_ringing`. */
    public void decline(UUID callId, UUID me, UUID device) {
        Call c;
        synchronized (this) {
            c = mine(callId, me);
            if (!c.callee.equals(me) || c.connected) {
                throw ApiException.conflict("not_ringing");
            }
            remove(c);
        }
        ringer.stopRinging(c.id, c.callee, CallRinger.Stop.DECLINED_ELSEWHERE, device);
        finish(new Finished(c.chatId, c.caller, c.callee, c.video, "declined", 0));
    }

    /** Either side hangs up: answered once connected; while it rings, the caller cancels (missed) or the callee declines. */
    public void end(UUID callId, UUID me, UUID device) {
        Finished f;
        Call c;
        synchronized (this) {
            c = mine(callId, me);
            remove(c);
            String outcome = c.connected ? "answered" : c.caller.equals(me) ? "missed" : "declined";
            f = new Finished(c.chatId, c.caller, c.callee, c.video, outcome, c.connected ? c.seconds(now()) : 0);
        }
        if (!c.connected) {
            boolean cancelled = c.caller.equals(me);
            ringer.stopRinging(c.id, c.callee, cancelled ? CallRinger.Stop.CANCELLED : CallRinger.Stop.DECLINED_ELSEWHERE, cancelled ? null : device);
        }
        finish(f);
    }

    /**
     * Queues a signal for the other person and wakes their app. 400 `invalid_signal` (type), 400 `signal_too_large`
     * (data over 64 KB), 409 `too_many_signals` (500 per call, or 2 MB in all).
     */
    public void signal(UUID callId, UUID me, String type, String data) {
        if (type == null || !SIGNAL_TYPES.contains(type)) {
            throw ApiException.badRequest("invalid_signal");
        }
        String body = data == null ? "" : data;
        int size = body.getBytes(StandardCharsets.UTF_8).length;
        if (size > MAX_SIGNAL_BYTES) {
            throw ApiException.badRequest("signal_too_large");
        }
        UUID other;
        synchronized (this) {
            Call c = mine(callId, me);
            if (c.toCaller.size() + c.toCallee.size() >= MAX_SIGNALS || c.bytes + size > MAX_CALL_BYTES) {
                throw ApiException.conflict("too_many_signals");
            }
            List<Signal> queue = me.equals(c.caller) ? c.toCallee : c.toCaller;
            queue.add(new Signal(queue.size() + 1, type, body, me));
            c.bytes += size;
            other = c.other(me);
        }
        signals.bump(other);
    }

    /** What the other person sent after `after`. */
    public synchronized List<Signal> signals(UUID callId, UUID me, long after) {
        Call c = mine(callId, me);
        List<Signal> queue = me.equals(c.caller) ? c.toCaller : c.toCallee;
        return queue.stream().filter(s -> s.seq() > after).toList();
    }

    /** My app is still in the call (every 10 s while connected). */
    public synchronized void alive(UUID callId, UUID me) {
        Call c = mine(callId, me);
        if (c.connected) {
            if (me.equals(c.caller)) {
                c.callerAlive = now();
            } else {
                c.calleeAlive = now();
            }
        }
    }

    /**
     * Ends calls whose time is up: ringing for 45 s (missed), connected with nothing from one side for over 90 s
     * (answered, counted to that side's last sign of life), or connected for 4 hours.
     */
    public void sweep() {
        List<Finished> done = new ArrayList<>();
        List<Call> unanswered = new ArrayList<>();
        synchronized (this) {
            Instant now = now();
            for (Iterator<Call> it = calls.values().iterator(); it.hasNext();) {
                Call c = it.next();
                Finished f = null;
                if (!c.connected) {
                    if (Duration.between(c.startedAt, now).compareTo(RING) >= 0) {
                        f = new Finished(c.chatId, c.caller, c.callee, c.video, "missed", 0);
                        unanswered.add(c);
                    }
                } else {
                    Instant lastSign = c.callerAlive.isBefore(c.calleeAlive) ? c.callerAlive : c.calleeAlive;
                    if (Duration.between(lastSign, now).compareTo(SILENCE) > 0) {
                        f = new Finished(c.chatId, c.caller, c.callee, c.video, "answered", c.seconds(lastSign));
                    } else if (Duration.between(c.connectedAt, now).compareTo(LONGEST) >= 0) {
                        f = new Finished(c.chatId, c.caller, c.callee, c.video, "answered", (int) LONGEST.getSeconds());
                    }
                }
                if (f != null) {
                    it.remove();
                    byPerson.remove(c.caller, c);
                    byPerson.remove(c.callee, c);
                    done.add(f);
                }
            }
        }
        unanswered.forEach(c -> ringer.stopRinging(c.id, c.callee, CallRinger.Stop.UNANSWERED, null));
        done.forEach(this::finish);
    }

    @Scheduled(fixedDelay = 2_000, initialDelay = 2_000)
    void scheduled() {
        if (props.scheduled()) {
            sweep();
        }
    }

    private void remove(Call c) {
        calls.remove(c.id);
        byPerson.remove(c.caller, c);
        byPerson.remove(c.callee, c);
    }

    /** Records how a call ended in its chat and wakes both apps. */
    private void finish(Finished f) {
        try {
            chats.recordCall(f.chatId(), f.caller(), List.of(f.callee()), f.outcome(), f.seconds(), f.video(),
                    CallTexts.text(f.outcome(), f.seconds(), f.video()));
        } catch (RuntimeException e) {
            log.warn("recording a call failed ({})", e.getClass().getSimpleName());
        }
        wake(f.caller(), f.callee());
    }

    private void wake(UUID a, UUID b) {
        signals.bump(a);
        signals.bump(b);
    }
}
