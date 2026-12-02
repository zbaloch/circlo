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
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Group calls (owner 2026-12-02: "group calls can be made too"; chose peer-to-peer, up to 6), in memory only like
 * {@link LiveCalls}. A call in a group chat rings everyone in it who isn't busy; up to {@link #MAX_PEOPLE} are in it at
 * once, each sending sound and pictures straight to each of the others (a mesh: the server never sees them). Whoever
 * joins later sends the offer to each person already in, so two never offer to each other. The server keeps who's in
 * it and who it rings, and passes each signal only to the person it's addressed to.
 *
 * It ends when nobody's left, or one is left and nobody is being rung; ringing stops after {@link LiveCalls#RING}. One
 * message from whoever started it records it ("Group voice call · 12:04", or "Missed group voice call" if nobody
 * joined), timed from when two were first in it to when fewer than two were. Nothing about it is logged.
 */
@Component
public class GroupCalls {

    private static final Logger log = LoggerFactory.getLogger(GroupCalls.class);

    public static final int MAX_PEOPLE = 6;
    /** A mesh of six has 15 pairs, each a few dozen signals. */
    static final int MAX_SIGNALS = 3000;
    static final int MAX_CALL_BYTES = 6 * 1024 * 1024;

    /** A group call that's on in a chat, as anyone in the chat may see it (to join it). */
    public record InChat(UUID callId, boolean video, List<UUID> people, Instant since) {}

    private static final class Call {
        final UUID id = Ids.newId();
        final UUID chatId;
        final UUID starter;
        final boolean video;
        final Instant startedAt;
        final String title;
        /** Everyone in the chat when it started: woken by every change, so their chat shows it. */
        final List<UUID> members;
        /** Who's in it now, and when their app last said so. */
        final Map<UUID, Instant> in = new LinkedHashMap<>();
        final Set<UUID> ringing = new LinkedHashSet<>();
        final Set<UUID> joinedEver = new LinkedHashSet<>();
        final Map<UUID, List<LiveCalls.Signal>> inbox = new HashMap<>();
        /** When two were first in it, and when fewer than two last were (null while two or more are). */
        Instant connectedAt;
        Instant apartAt;
        int signals;
        int bytes;

        Call(UUID chatId, UUID starter, boolean video, Instant now, String title, List<UUID> members) {
            this.chatId = chatId;
            this.starter = starter;
            this.video = video;
            this.startedAt = now;
            this.title = title;
            this.members = List.copyOf(members);
        }

        LiveCalls.Snapshot view(UUID me) {
            boolean joined = in.containsKey(me);
            boolean connected = joined && connectedAt != null;
            List<UUID> others = in.keySet().stream().filter(u -> !u.equals(me)).toList();
            return new LiveCalls.Snapshot(id, chatId, starter, !me.equals(starter), video, connected, connected ? connectedAt : startedAt, true,
                    title, others);
        }

        /** Seconds two or more were in it, up to `end`, at most {@link LiveCalls#LONGEST}. */
        int seconds(Instant end) {
            if (connectedAt == null) {
                return 0;
            }
            long s = Duration.between(connectedAt, apartAt != null ? apartAt : end).getSeconds();
            return (int) Math.max(0, Math.min(s, LiveCalls.LONGEST.getSeconds()));
        }
    }

    private record Finished(UUID chatId, UUID starter, List<UUID> joined, boolean video, String outcome, int seconds) {}

    /** Phones to stop ringing once the lock is let go. */
    private record StopRing(UUID callId, UUID person, CallRinger.Stop why, UUID exceptDevice) {}

    private final LiveCalls live;
    private final ChatController chats;
    private final Signals signals;
    private final CallsProperties props;
    private final CallRinger ringer;
    private final Map<UUID, Call> calls = new HashMap<>();
    private final Map<UUID, Call> byChat = new HashMap<>();
    /** Who's in a group call or rung for one. */
    private final Map<UUID, Call> byPerson = new HashMap<>();
    private volatile Clock clock = Clock.systemUTC();

    public GroupCalls(LiveCalls live, ChatController chats, Signals signals, CallsProperties props, CallRinger ringer) {
        this.live = live;
        this.chats = chats;
        this.signals = signals;
        this.props = props;
        this.ringer = ringer;
        live.alsoBusy(this::busy);
    }

    /** For tests: the clock every timer runs on. */
    public void setClock(Clock clock) {
        this.clock = clock;
    }

    private Instant now() {
        return clock.instant();
    }

    /** In a group call or rung for one. */
    public synchronized boolean busy(UUID person) {
        return byPerson.containsKey(person);
    }

    public synchronized boolean has(UUID callId) {
        return calls.containsKey(callId);
    }

    /**
     * Starts the chat's group call, ringing `ring` (whoever's busy is skipped), or joins the one that's on. `members`:
     * everyone in the chat. Joining while it rings for me, my other phones stop (not `device`, the one joining). 409
     * `in_call` (on another call, or in this one already), 409 `call_full`.
     */
    public LiveCalls.Snapshot startOrJoin(UUID chatId, UUID me, UUID device, List<UUID> members, List<UUID> ring, boolean video,
            String title) {
        Call c;
        LiveCalls.Snapshot view;
        List<UUID> rung = List.of();
        boolean wasRinging = false;
        synchronized (this) {
            // Lock order: this, then LiveCalls (it never asks here while holding its own).
            if (live.busy(me)) {
                throw ApiException.conflict("in_call");
            }
            Call mine = byPerson.get(me);
            c = byChat.get(chatId);
            if (mine != null && (mine != c || mine.in.containsKey(me))) {
                throw ApiException.conflict("in_call");
            }
            if (c == null) {
                c = new Call(chatId, me, video, now(), title, members);
                calls.put(c.id, c);
                byChat.put(chatId, c);
                join(c, me);
                for (UUID u : ring) {
                    if (!u.equals(me) && !byPerson.containsKey(u) && !live.busy(u)) {
                        c.ringing.add(u);
                        byPerson.put(u, c);
                    }
                }
                rung = List.copyOf(c.ringing);
            } else {
                wasRinging = c.ringing.contains(me);
                join(c, me);
            }
            view = c.view(me);
        }
        for (UUID u : rung) {
            ringer.ring(c.id, chatId, me, u, video, c.startedAt, title);
        }
        if (wasRinging) {
            ringer.stopRinging(c.id, me, CallRinger.Stop.ANSWERED_ELSEWHERE, device);
        }
        wake(c);
        return view;
    }

    /** Me in `c` (holding the lock). 409 `call_full`. */
    private void join(Call c, UUID me) {
        if (c.in.size() >= MAX_PEOPLE) {
            throw ApiException.conflict("call_full");
        }
        Instant now = now();
        c.ringing.remove(me);
        c.in.put(me, now);
        c.joinedEver.add(me);
        c.inbox.put(me, new ArrayList<>());
        byPerson.put(me, c);
        if (c.in.size() >= 2) {
            if (c.connectedAt == null) {
                c.connectedAt = now;
            }
            c.apartAt = null;
        }
    }

    /** Leaving `c` (holding the lock). */
    private void out(Call c, UUID me) {
        c.in.remove(me);
        c.inbox.remove(me);
        byPerson.remove(me, c);
        if (c.in.size() < 2 && c.connectedAt != null && c.apartAt == null) {
            c.apartAt = now();
        }
    }

    /** Mine: I'm in it or rung for it; 404 for anyone else. */
    private Call mine(UUID callId, UUID me) {
        Call c = calls.get(callId);
        if (c == null || !(c.in.containsKey(me) || c.ringing.contains(me))) {
            throw ApiException.notFound();
        }
        return c;
    }

    public synchronized LiveCalls.Snapshot current(UUID me) {
        Call c = byPerson.get(me);
        return c == null ? null : c.view(me);
    }

    /** The group call on in this chat, or null. */
    public synchronized InChat inChat(UUID chatId) {
        Call c = byChat.get(chatId);
        return c == null ? null : new InChat(c.id, c.video, List.copyOf(c.in.keySet()), c.connectedAt != null ? c.connectedAt : c.startedAt);
    }

    /** I answer on `device` while it rings for me (my other phones stop); 409 `not_ringing`, `call_full`. */
    public LiveCalls.Snapshot answer(UUID callId, UUID me, UUID device) {
        Call c;
        LiveCalls.Snapshot view;
        synchronized (this) {
            c = mine(callId, me);
            if (!c.ringing.contains(me)) {
                throw ApiException.conflict("not_ringing");
            }
            join(c, me);
            view = c.view(me);
        }
        ringer.stopRinging(c.id, me, CallRinger.Stop.ANSWERED_ELSEWHERE, device);
        wake(c);
        return view;
    }

    /** I decline on `device` while it rings for me; 409 `not_ringing`. */
    public void decline(UUID callId, UUID me, UUID device) {
        Call c;
        Finished f;
        synchronized (this) {
            c = mine(callId, me);
            if (!c.ringing.contains(me)) {
                throw ApiException.conflict("not_ringing");
            }
            c.ringing.remove(me);
            byPerson.remove(me, c);
            f = endIfDone(c);
        }
        ringer.stopRinging(c.id, me, CallRinger.Stop.DECLINED_ELSEWHERE, device);
        done(c, f, List.of());
    }

    /** I hang up (while it rings for me: I decline). The last one out ends it; while it still rings, the phones stop. */
    public void leave(UUID callId, UUID me, UUID device) {
        Call c;
        Finished f;
        List<StopRing> stops = new ArrayList<>();
        synchronized (this) {
            c = mine(callId, me);
            if (c.ringing.remove(me)) {
                byPerson.remove(me, c);
                stops.add(new StopRing(c.id, me, CallRinger.Stop.DECLINED_ELSEWHERE, device));
            } else {
                out(c, me);
            }
            f = endIfDone(c);
            if (f != null) {
                for (UUID u : c.ringing) {
                    stops.add(new StopRing(c.id, u, CallRinger.Stop.CANCELLED, null));
                }
                c.ringing.clear();
            }
        }
        done(c, f, stops);
    }

    /** Taken out of the chat mid-call: out of the call too. */
    public void removed(UUID callId, UUID me) {
        try {
            leave(callId, me, null);
        } catch (ApiException e) {
            // Not in it (any more).
        }
    }

    /**
     * Over (holding the lock), when nobody's in it, or one is and nobody's rung: everyone's let go and how it went is
     * returned, to record. Otherwise null.
     */
    private Finished endIfDone(Call c) {
        if (!(c.in.isEmpty() || (c.in.size() < 2 && c.ringing.isEmpty()))) {
            return null;
        }
        Instant now = now();
        calls.remove(c.id);
        byChat.remove(c.chatId, c);
        for (UUID u : List.copyOf(c.in.keySet())) {
            out(c, u);
        }
        for (UUID u : c.ringing) {
            byPerson.remove(u, c);
        }
        List<UUID> joined = c.joinedEver.stream().filter(u -> !u.equals(c.starter)).toList();
        boolean answered = c.connectedAt != null;
        return new Finished(c.chatId, c.starter, joined, c.video, answered ? "answered" : "missed", answered ? c.seconds(now) : 0);
    }

    /**
     * Queues a signal for `to`, who must be in the call too, and wakes their app. 400 `invalid_signal` (type, or no
     * `to`), 400 `signal_too_large`, 404 (either of us not in it), 409 `too_many_signals`.
     */
    public void signal(UUID callId, UUID me, UUID to, String type, String data) {
        if (type == null || !LiveCalls.SIGNAL_TYPES.contains(type) || to == null) {
            throw ApiException.badRequest("invalid_signal");
        }
        String body = data == null ? "" : data;
        int size = body.getBytes(StandardCharsets.UTF_8).length;
        if (size > LiveCalls.MAX_SIGNAL_BYTES) {
            throw ApiException.badRequest("signal_too_large");
        }
        synchronized (this) {
            Call c = mine(callId, me);
            List<LiveCalls.Signal> queue = c.inbox.get(to);
            if (!c.in.containsKey(me) || to.equals(me) || queue == null) {
                throw ApiException.notFound();
            }
            if (c.signals >= MAX_SIGNALS || c.bytes + size > MAX_CALL_BYTES) {
                throw ApiException.conflict("too_many_signals");
            }
            queue.add(new LiveCalls.Signal(queue.size() + 1, type, body, me));
            c.signals++;
            c.bytes += size;
        }
        signals.bump(to);
    }

    /** What the others sent me after `after` (counting from when I joined). */
    public synchronized List<LiveCalls.Signal> signals(UUID callId, UUID me, long after) {
        Call c = mine(callId, me);
        return c.inbox.getOrDefault(me, List.of()).stream().filter(s -> s.seq() > after).toList();
    }

    /** My app is still in the call (every 10 s). */
    public synchronized void alive(UUID callId, UUID me) {
        Call c = mine(callId, me);
        if (c.in.containsKey(me)) {
            c.in.put(me, now());
        }
    }

    /**
     * Stops ringing after 45 s, lets go of anyone whose app said nothing for over 90 s, ends calls that are done, and any
     * that has gone on for 4 hours.
     */
    public void sweep() {
        List<StopRing> stops = new ArrayList<>();
        List<Call> changed = new ArrayList<>();
        List<Finished> finished = new ArrayList<>();
        synchronized (this) {
            Instant now = now();
            for (Iterator<Call> it = List.copyOf(calls.values()).iterator(); it.hasNext();) {
                Call c = it.next();
                boolean change = false;
                if (!c.ringing.isEmpty() && Duration.between(c.startedAt, now).compareTo(LiveCalls.RING) >= 0) {
                    for (UUID u : c.ringing) {
                        byPerson.remove(u, c);
                        stops.add(new StopRing(c.id, u, CallRinger.Stop.UNANSWERED, null));
                    }
                    c.ringing.clear();
                    change = true;
                }
                for (Map.Entry<UUID, Instant> e : List.copyOf(c.in.entrySet())) {
                    if (Duration.between(e.getValue(), now).compareTo(LiveCalls.SILENCE) > 0) {
                        out(c, e.getKey());
                        change = true;
                    }
                }
                if (c.connectedAt != null && Duration.between(c.connectedAt, now).compareTo(LiveCalls.LONGEST) >= 0) {
                    c.ringing.forEach(u -> stops.add(new StopRing(c.id, u, CallRinger.Stop.CANCELLED, null)));
                    c.ringing.forEach(u -> byPerson.remove(u, c));
                    c.ringing.clear();
                    c.apartAt = c.connectedAt.plus(LiveCalls.LONGEST);
                    for (UUID u : List.copyOf(c.in.keySet())) {
                        out(c, u);
                    }
                }
                Finished f = endIfDone(c);
                if (f != null) {
                    finished.add(f);
                }
                if (change || f != null) {
                    changed.add(c);
                }
            }
        }
        stops.forEach(s -> ringer.stopRinging(s.callId(), s.person(), s.why(), s.exceptDevice()));
        finished.forEach(this::record);
        changed.forEach(this::wake);
    }

    @Scheduled(fixedDelay = 2_000, initialDelay = 3_000)
    void scheduled() {
        if (props.scheduled()) {
            sweep();
        }
    }

    /** After a change (outside the lock): phones stop ringing, an ended call is recorded, and everyone's app looks again. */
    private void done(Call c, Finished f, List<StopRing> stops) {
        stops.forEach(s -> ringer.stopRinging(s.callId(), s.person(), s.why(), s.exceptDevice()));
        if (f != null) {
            record(f);
        }
        wake(c);
    }

    private void record(Finished f) {
        try {
            chats.recordCall(f.chatId(), f.starter(), f.joined(), f.outcome(), f.seconds(), f.video(),
                    CallTexts.text(f.outcome(), f.seconds(), f.video(), true));
        } catch (RuntimeException e) {
            log.warn("recording a group call failed ({})", e.getClass().getSimpleName());
        }
    }

    /** Everyone in the chat looks again (their chat shows the call, and who's in it). */
    private void wake(Call c) {
        c.members.forEach(signals::bump);
    }
}
