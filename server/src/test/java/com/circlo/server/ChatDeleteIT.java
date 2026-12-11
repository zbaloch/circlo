package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * Deleting a chat in one go (owner 2026-12-03): a 1:1 chat is deleted for me only; a group's owner (who started it, or
 * whoever has been in it longest once they leave) deletes it for everyone and is the only one who removes people;
 * anyone can clear a chat for themselves.
 */
class ChatDeleteIT extends IntegrationTest {

    private static String chatId(TestUser a, Map<String, Object> body) {
        return (String) a.call("POST", "/v1/chats", body).getBody().get("chatId");
    }

    private static String send(TestUser u, String chat, String text) {
        return (String) u.call("POST", "/v1/chats/" + chat + "/messages", Map.of("text", text)).getBody().get("messageId");
    }

    private static List<Object> texts(TestUser u, String chat) {
        return u.get("/v1/chats/" + chat + "/messages").stream().map(m -> m.get("text")).toList();
    }

    @Test
    void deletingA1to1ChatIsForMeOnly() {
        TestUser a = user("del_ana");
        TestUser b = user("del_ben");
        a.befriend(b);
        String chat = chatId(a, Map.of("userIds", List.of(b.userId.toString())));
        String hello = send(a, chat, "hello");
        send(b, chat, "hi ana");

        assertThat(a.call("DELETE", "/v1/chats/" + chat, null).getBody()).containsEntry("status", "deleted");
        assertThat(a.get("/v1/chats")).isEmpty();
        assertThat(texts(a, chat)).isEmpty();
        // Ben keeps his copy.
        assertThat(texts(b, chat)).containsExactly("hello", "hi ana");
        assertThat(b.get("/v1/chats")).hasSize(1);

        // "New message" to Ben opens the same chat, empty for me, and back in my inbox.
        assertThat(chatId(a, Map.of("userIds", List.of(b.userId.toString())))).isEqualTo(chat);
        assertThat(a.get("/v1/chats")).singleElement().satisfies(c -> assertThat(c.get("lastMessage")).isNull());
        a.call("DELETE", "/v1/chats/" + chat, null);

        // When Ben writes again it comes back, with only what's new; a reply to an old message doesn't show it.
        Map<String, Object> reply = b.call("POST", "/v1/chats/" + chat + "/messages", Map.of("text", "you there?", "replyTo", hello)).getBody();
        assertThat(reply).isNotNull();
        Map<String, Object> inbox = a.get("/v1/chats").get(0);
        assertThat(inbox).containsEntry("chatId", chat).containsEntry("unread", 1);
        List<Map<String, Object>> mine = a.get("/v1/chats/" + chat + "/messages");
        assertThat(mine).extracting(m -> m.get("text")).containsExactly("you there?");
        assertThat(mine.get(0).get("replyTo")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP).containsEntry("available", false);
        assertThat(b.get("/v1/chats/" + chat + "/messages").get(2).get("replyTo"))
                .asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP).containsEntry("available", true);

        // My data export leaves out what I deleted.
        String export = a.call("GET", "/v1/me/export", null).getBody().toString();
        assertThat(export).doesNotContain("hi ana").contains("you there?");
    }

    /**
     * "Delete for me" (owner 2026-12-11, replacing "Hide here", which lasted only while the chat was open): any message,
     * mine or theirs, gone for me in every read on every device, in quotes, my inbox's last message, unread counts and my
     * export; everyone else keeps it.
     */
    @Test
    void deleteForMeIsForMeOnlyAndStays() {
        TestUser a = user("dfm_ana");
        TestUser b = user("dfm_ben");
        a.befriend(b);
        String chat = chatId(a, Map.of("userIds", List.of(b.userId.toString())));
        String hello = send(a, chat, "hello");
        String rude = send(b, chat, "something rude");
        String path = "/v1/chats/" + chat + "/messages/";

        assertThat(a.call("POST", path + rude + "/delete-for-me", null).getBody()).containsEntry("status", "deleted");
        assertThat(texts(a, chat)).containsExactly("hello");
        assertThat(texts(b, chat)).containsExactly("hello", "something rude");
        // Again is fine; my own message too, leaving Ben's copy.
        assertThat(a.status("POST", path + rude + "/delete-for-me", null)).isEqualTo(200);
        assertThat(a.status("POST", path + hello + "/delete-for-me", null)).isEqualTo(200);
        assertThat(texts(a, chat)).isEmpty();
        assertThat(texts(b, chat)).containsExactly("hello", "something rude");
        assertThat(a.get("/v1/chats").get(0).get("lastMessage")).isNull();

        // A reply to it doesn't show it to me; Ben still sees what he answered.
        b.call("POST", "/v1/chats/" + chat + "/messages", Map.of("text", "sorry", "replyTo", rude));
        List<Map<String, Object>> mine = a.get("/v1/chats/" + chat + "/messages");
        assertThat(mine).extracting(m -> m.get("text")).containsExactly("sorry");
        assertThat(mine.get(0).get("replyTo")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP).containsEntry("available", false);
        assertThat(b.get("/v1/chats/" + chat + "/messages").get(2).get("replyTo"))
                .asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP).containsEntry("available", true);
        assertThat(a.get("/v1/chats").get(0)).containsEntry("unread", 1);
        assertThat(a.get("/v1/chats").get(0).get("lastMessage")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP)
                .containsEntry("text", "sorry");

        // My data export leaves it out; Ben's keeps it.
        assertThat(a.call("GET", "/v1/me/export", null).getBody().toString()).doesNotContain("something rude").contains("sorry");
        assertThat(b.call("GET", "/v1/me/export", null).getBody().toString()).contains("something rude");

        // Not in the chat, or a message that isn't in it: 404.
        TestUser c = user("dfm_cy");
        assertThat(c.status("POST", path + hello + "/delete-for-me", null)).isEqualTo(404);
        String other = chatId(b, Map.of("userIds", List.of(a.userId.toString())));
        assertThat(other).isEqualTo(chat);
        assertThat(a.status("POST", path + java.util.UUID.randomUUID() + "/delete-for-me", null)).isEqualTo(404);
    }

    @Test
    void aGroupsOwnerDeletesItForEveryone() {
        TestUser a = user("own_ana");
        TestUser b = user("own_ben");
        TestUser c = user("own_cy");
        a.befriend(b);
        a.befriend(c);
        a.inMyCircle(1, b, c);
        String group = chatId(a, Map.of("userIds", List.of(b.userId.toString(), c.userId.toString()), "name", "Trip"));
        assertThat(b.get("/v1/chats").get(0)).containsEntry("ownerId", a.userId.toString());
        send(b, group, "who's driving?");

        assertThat(b.call("DELETE", "/v1/chats/" + group, null).getBody()).containsEntry("error", "not_owner");
        assertThat(texts(c, group)).containsExactly("who's driving?");

        assertThat(a.call("DELETE", "/v1/chats/" + group, null).getBody()).containsEntry("status", "deleted");
        for (TestUser u : List.of(a, b, c)) {
            assertThat(u.get("/v1/chats")).isEmpty();
            assertThat(u.status("GET", "/v1/chats/" + group + "/messages", null)).isEqualTo(404);
        }
    }

    @Test
    void onlyTheOwnerRemovesPeopleAndOwnershipPassesOn() {
        TestUser a = user("rm_ana");
        TestUser b = user("rm_ben");
        TestUser c = user("rm_cy");
        TestUser d = user("rm_dee");
        for (TestUser f : List.of(b, c, d)) {
            a.befriend(f);
        }
        a.inMyCircle(1, b, c, d);
        String group = chatId(a, Map.of("userIds", List.of(b.userId.toString(), c.userId.toString())));
        a.call("POST", "/v1/chats/" + group + "/members", Map.of("userIds", List.of(d.userId.toString())));

        assertThat(b.call("DELETE", "/v1/chats/" + group + "/members/" + c.userId, null).getBody()).containsEntry("error", "not_owner");
        assertThat(a.get("/v1/chats").get(0)).containsEntry("ownerId", a.userId.toString());

        // The owner leaves: whoever has been in it longest (Ben, there from the start) is the owner now.
        assertThat(a.status("DELETE", "/v1/chats/" + group + "/members/" + a.userId, null)).isEqualTo(200);
        assertThat(c.get("/v1/chats").get(0)).containsEntry("ownerId", b.userId.toString());
        assertThat(c.call("DELETE", "/v1/chats/" + group, null).getBody()).containsEntry("error", "not_owner");
        assertThat(b.status("DELETE", "/v1/chats/" + group + "/members/" + d.userId, null)).isEqualTo(200);

        // With two left it's a 1:1 chat: deleting it is for me only.
        assertThat(c.call("DELETE", "/v1/chats/" + group, null).getBody()).containsEntry("status", "deleted");
        assertThat(c.get("/v1/chats")).isEmpty();
        assertThat(b.get("/v1/chats")).hasSize(1);
    }

    @Test
    void anyoneClearsAChatForThemselvesAndKeepsIt() {
        TestUser a = user("clr_ana");
        TestUser b = user("clr_ben");
        TestUser c = user("clr_cy");
        a.befriend(b);
        a.befriend(c);
        a.inMyCircle(1, b, c);
        String group = chatId(a, Map.of("userIds", List.of(b.userId.toString(), c.userId.toString()), "name", "Trip"));
        send(a, group, "one");
        send(c, group, "two");

        assertThat(b.call("POST", "/v1/chats/" + group + "/clear", null).getBody()).containsEntry("status", "cleared");
        Map<String, Object> inbox = b.get("/v1/chats").get(0);
        assertThat(inbox).containsEntry("chatId", group).containsEntry("unread", 0).containsEntry("name", "Trip");
        assertThat(inbox.get("lastMessage")).isNull();
        assertThat(texts(b, group)).isEmpty();
        assertThat(texts(a, group)).containsExactly("one", "two");

        send(c, group, "three");
        assertThat(texts(b, group)).containsExactly("three");
        assertThat(b.get("/v1/chats").get(0)).containsEntry("unread", 1);
        assertThat(user("clr_stranger").status("POST", "/v1/chats/" + group + "/clear", null)).isEqualTo(404);
    }
}
