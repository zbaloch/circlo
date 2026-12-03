package com.circlo.server.notify;

import com.circlo.server.social.People;
import com.circlo.server.web.Ids;
import com.circlo.server.web.RateLimiter;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Tells people something happened for them, once the change is committed: their open apps wake up at once (live
 * signal), and replies, messages, friend requests and new friends are counted towards their calm daily note
 * (DailyDigests). Each is also pushed to my phones at once (owner decision 2026-11-18): who did it and what kind of thing
 * ("Sara replied to you"; owner 2026-12-02: "show the name… do the same for other push notifications", accepting that
 * Apple and Google see names), never what they wrote; and random ids so a tap opens the right screen. At most once a
 * minute per chat, post or kind, unless I turned that kind off (Settings, Notifications). New posts I can see only count towards the evening reminder. Someone I blocked is
 * never counted or pushed for me.
 */
@Component
public class Notifier {

    private static final Logger log = LoggerFactory.getLogger(Notifier.class);
    /** Each push kind's setting (users columns, from fixed values only). */
    private static final Map<String, String> SETTING = Map.of("message", "push_messages", "reply", "push_replies", "request", "push_friends",
            "friend", "push_friends", "call", "push_messages");

    private final JdbcTemplate jdbc;
    private final Signals signals;
    private final DailyDigests daily;
    private final PhonePush phones;
    private final RateLimiter limiter;
    private final People people;
    private final ExecutorService pool = Executors.newVirtualThreadPerTaskExecutor();

    public Notifier(JdbcTemplate jdbc, Signals signals, DailyDigests daily, PhonePush phones, RateLimiter limiter, People people) {
        this.jdbc = jdbc;
        this.signals = signals;
        this.daily = daily;
        this.phones = phones;
        this.limiter = limiter;
        this.people = people;
    }

    /** The name people know someone by (their username without one); "Someone" for an account that's gone. */
    private String nameOf(byte[] user) {
        People.Person p = people.person(Ids.uuid(user));
        return p == null || p.name() == null || p.name().isBlank() ? "Someone" : p.name();
    }

    /** A chat as a push names it: null for a chat of two, else the group's name (all its people see it), "" for none. */
    private String groupName(UUID chatId) {
        List<Map<String, Object>> chat = jdbc.queryForList(
                "SELECT c.name AS name, (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id = c.id) AS members FROM chats c WHERE c.id = ?",
                (Object) Ids.bytes(chatId));
        if (chat.isEmpty() || ((Number) chat.get(0).get("members")).intValue() <= 2 && chat.get(0).get("name") == null) {
            return null;
        }
        Object name = chat.get(0).get("name");
        return name == null ? "" : name.toString();
    }

    /** "Ana sent you a message", or in a group, "Ana sent a message in Picnic" (its name, which all its people see). */
    private String messageLine(byte[] sender, UUID chatId) {
        String who = nameOf(sender);
        String group = groupName(chatId);
        if (group == null) {
            return who + " sent you a message";
        }
        return who + " sent a message in " + (group.isEmpty() ? "a group" : group);
    }

    /**
     * "Missed voice call from Ana" (owner 2026-12-03), from the call's own fixed text (calls.CallTexts); a named group's
     * is "Missed group voice call in Picnic".
     */
    private String missedCallLine(byte[] caller, UUID chatId, String callText) {
        String group = groupName(chatId);
        return callText + (group == null || group.isEmpty() ? " from " + nameOf(caller) : " in " + group);
    }

    /** Wakes these people's open apps (and my own other devices when I'm one of them). */
    public void changed(Collection<UUID> users) {
        List<UUID> copy = List.copyOf(users);
        afterCommit(() -> copy.forEach(signals::bump));
    }

    public void changed(byte[]... users) {
        changed(Arrays.stream(users).map(Ids::uuid).toList());
    }

    /** A reply on my post, or to my reply. */
    public void reply(byte[] postAuthor, byte[] replier, UUID postId, UUID replyId) {
        count(postAuthor, replier, "reply", () -> push(postAuthor, "reply", postId, () ->
                new PushSender.Message(nameOf(replier) + " replied to you", Map.of("type", "reply", "postId", postId.toString(), "replyId", replyId.toString()))));
    }

    /** A message in one of my chats. */
    public void message(byte[] recipient, byte[] sender, UUID chatId) {
        count(recipient, sender, "message", () -> push(recipient, "message", chatId, () ->
                new PushSender.Message(messageLine(sender, chatId), Map.of("type", "message", "chatId", chatId.toString()))));
    }

    /** A call to me that nobody answered: said as what it was and who from, and opens its chat (it's a message there). */
    public void missedCall(byte[] recipient, byte[] caller, UUID chatId, String callText) {
        count(recipient, caller, "message", () -> push(recipient, "call", chatId, () ->
                new PushSender.Message(missedCallLine(caller, chatId, callText), Map.of("type", "message", "chatId", chatId.toString()))));
    }

    /** Someone asked to connect. */
    public void request(byte[] recipient, byte[] requester) {
        count(recipient, requester, "request", () -> push(recipient, "request", null, () ->
                new PushSender.Message(nameOf(requester) + " sent you a friend request", Map.of("type", "request"))));
    }

    /** Someone accepted my friend request: a new friend. */
    public void accepted(byte[] requester, byte[] accepter) {
        count(requester, accepter, "joined", () -> push(requester, "friend", null, () ->
                new PushSender.Message(nameOf(accepter) + " accepted your friend request", Map.of("type", "friend"))));
    }

    /** Someone joined with my invite link (we're connected; I may want to choose their circles). */
    public void joined(byte[] owner, byte[] joiner) {
        count(owner, joiner, "joined", () -> push(owner, "friend", null, () ->
                new PushSender.Message(nameOf(joiner) + " joined with your invite link", Map.of("type", "friend"))));
    }

    /** A new post: counted towards the evening reminder of everyone who may see it (`readers`, never the author). */
    public void posted(byte[] author, Collection<UUID> readers) {
        List<UUID> copy = List.copyOf(readers);
        for (UUID r : copy) {
            count(Ids.bytes(r), author, "post", () -> { });
        }
    }

    /** Pushes to my phones unless I turned this kind off, at most once a minute per kind and chat or post (a burst is one push; the app shows the rest). */
    private void push(byte[] recipient, String kind, UUID about, java.util.function.Supplier<PushSender.Message> message) {
        ByteBuffer key = ByteBuffer.allocate(32).put(recipient);
        if (about != null) {
            key.putLong(about.getMostSignificantBits()).putLong(about.getLeastSignificantBits());
        }
        List<Boolean> on = jdbc.queryForList("SELECT " + SETTING.get(kind) + " FROM users WHERE id = ?", Boolean.class, (Object) recipient);
        if (on.isEmpty() || !on.get(0)) {
            return;
        }
        if (limiter.tryAcquire(kind + "-push", key.array(), 1, 60_000)) {
            phones.send(recipient, message.get());
        }
    }

    /** Counts towards the daily note, then runs `then` (both skipped for someone the recipient blocked). */
    private void count(byte[] recipient, byte[] actor, String type, Runnable then) {
        if (Arrays.equals(recipient, actor)) {
            return;
        }
        afterCommit(() -> pool.execute(() -> {
            try {
                if (jdbc.queryForList("SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?", recipient, actor).isEmpty()) {
                    daily.add(recipient, type);
                    then.run();
                }
            } catch (RuntimeException e) {
                log.warn("counting a notification failed ({})", e.getClass().getSimpleName());
            }
        }));
    }

    /** Runs `task` once the current transaction commits (at once if there's none). */
    static void afterCommit(Runnable task) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    task.run();
                }
            });
        } else {
            task.run();
        }
    }
}
