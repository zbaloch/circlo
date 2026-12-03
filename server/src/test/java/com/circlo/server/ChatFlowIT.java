package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** 1:1 and group chats between friends, read state, membership, blocking. */
class ChatFlowIT extends IntegrationTest {

    @Test
    void friendsChatAndReadStateFollowsTheMember() {
        TestUser a = user("chat_ana");
        TestUser b = user("chat_ben");
        TestUser stranger = user("chat_stranger");
        a.befriend(b);

        assertThat(a.call("POST", "/v1/chats", Map.of("userIds", List.of(stranger.userId.toString()))).getBody())
                .containsEntry("error", "not_a_friend");
        var chat = a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString())));
        assertThat(chat.getStatusCode().value()).isEqualTo(201);
        String chatId = (String) chat.getBody().get("chatId");
        // A second "new chat" with the same person opens the same one.
        assertThat(a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody()).containsEntry("chatId", chatId);

        var sent = a.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "hey ben"));
        assertThat(sent.getStatusCode().value()).isEqualTo(201);
        a.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "you there?"));

        Map<String, Object> inbox = b.get("/v1/chats").get(0);
        assertThat(inbox).containsEntry("chatId", chatId).containsEntry("unread", 2);
        assertThat(inbox.get("lastMessage")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP).containsEntry("text", "you there?");
        List<Map<String, Object>> messages = b.get("/v1/chats/" + chatId + "/messages");
        assertThat(messages).extracting(m -> m.get("text")).containsExactly("hey ben", "you there?");
        long last = ((Number) messages.get(1).get("seq")).longValue();
        assertThat(b.get("/v1/chats/" + chatId + "/messages?after=" + messages.get(0).get("seq"))).hasSize(1);

        b.call("POST", "/v1/chats/" + chatId + "/read", Map.of("seq", last));
        assertThat(b.get("/v1/chats").get(0)).containsEntry("unread", 0);
        assertThat(a.get("/v1/chats").get(0)).containsEntry("unread", 0); // my own messages aren't unread

        assertThat(stranger.status("GET", "/v1/chats/" + chatId + "/messages", null)).isEqualTo(404);
        assertThat(stranger.status("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "let me in"))).isEqualTo(404);

        // Only the sender can delete a message.
        String messageId = (String) sent.getBody().get("messageId");
        assertThat(b.status("DELETE", "/v1/chats/" + chatId + "/messages/" + messageId, null)).isEqualTo(404);
        assertThat(a.status("DELETE", "/v1/chats/" + chatId + "/messages/" + messageId, null)).isEqualTo(200);
        assertThat(b.get("/v1/chats/" + chatId + "/messages")).extracting(m -> m.get("text")).containsExactly("you there?");
    }

    @Test
    void groupsAddAndRemovePeople() {
        TestUser a = user("grp_ana");
        TestUser b = user("grp_ben");
        TestUser c = user("grp_cy");
        a.befriend(b);
        a.befriend(c);
        a.inMyCircle(1, b, c);
        String chatId = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()), "name", "Trip")).getBody().get("chatId");
        a.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "before cy"));
        assertThat(b.status("POST", "/v1/chats/" + chatId + "/members", Map.of("userIds", List.of(c.userId.toString())))).isEqualTo(400);
        assertThat(a.call("POST", "/v1/chats/" + chatId + "/members", Map.of("userIds", List.of(c.userId.toString()))).getBody())
                .containsEntry("name", "Trip");
        assertThat(c.get("/v1/chats").get(0)).containsEntry("unread", 0);
        a.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "welcome cy"));
        assertThat(c.get("/v1/chats").get(0)).containsEntry("unread", 1);
        // Someone added sees messages from then on, never what was said before (security audit 2026-12-03).
        assertThat(c.get("/v1/chats/" + chatId + "/messages")).extracting(m -> m.get("text")).containsExactly("welcome cy");

        assertThat(a.status("DELETE", "/v1/chats/" + chatId + "/members/" + c.userId, null)).isEqualTo(200);
        assertThat(c.get("/v1/chats")).isEmpty();
        assertThat(c.status("GET", "/v1/chats/" + chatId + "/messages", null)).isEqualTo(404);
        // Added again, they don't see what was said while they were out either.
        a.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "while cy was out"));
        a.call("POST", "/v1/chats/" + chatId + "/members", Map.of("userIds", List.of(c.userId.toString())));
        assertThat(c.get("/v1/chats/" + chatId + "/messages")).isEmpty();
        assertThat(a.status("DELETE", "/v1/chats/" + chatId + "/members/" + c.userId, null)).isEqualTo(200);
        assertThat(b.status("DELETE", "/v1/chats/" + chatId + "/members/" + b.userId, null)).isEqualTo(200); // leave
        assertThat(a.get("/v1/chats").get(0).get("members")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.LIST).isEmpty();
    }

    // Owner 2026-12-03: "I can add people from the same circle (one, two or three and leave some out), but I can't add
    // two people from different circles in one group chat." A 1:1 chat is with any friend.
    @Test
    void aGroupIsPeopleFromOneOfMyCircles() {
        TestUser a = user("one_ana");
        TestUser bilal = user("one_bilal");
        TestUser imran = user("one_imran");
        TestUser cy = user("one_cy");
        TestUser dee = user("one_dee");
        for (TestUser f : List.of(bilal, imran, cy, dee)) {
            a.befriend(f);
        }
        a.inMyCircle(1, bilal, cy); // Family
        a.inMyCircle(4, imran); // Work
        // Dee is in none of my circles.

        assertThat(a.call("POST", "/v1/chats", Map.of("userIds", List.of(bilal.userId.toString(), imran.userId.toString()))).getBody())
                .containsEntry("error", "not_one_circle");
        assertThat(a.call("POST", "/v1/chats", Map.of("userIds", List.of(bilal.userId.toString(), dee.userId.toString()))).getBody())
                .containsEntry("error", "not_one_circle");
        // Some of a circle, leaving others out.
        var family = a.call("POST", "/v1/chats", Map.of("userIds", List.of(bilal.userId.toString(), cy.userId.toString())));
        assertThat(family.getStatusCode().value()).isEqualTo(201);
        String familyId = (String) family.getBody().get("chatId");
        // Someone in two of my circles can be with either circle's people.
        assertThat(a.status("PUT", "/v1/friends/" + cy.userId + "/circles", Map.of("circles", List.of(1, 4)))).isEqualTo(200);
        assertThat(a.status("POST", "/v1/chats", Map.of("userIds", List.of(cy.userId.toString(), imran.userId.toString())))).isEqualTo(201);
        // 1:1 chats (and a named chat with one person) are with any friend.
        assertThat(a.status("POST", "/v1/chats", Map.of("userIds", List.of(dee.userId.toString())))).isEqualTo(201);
        String named = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(dee.userId.toString()), "name", "Dee")).getBody().get("chatId");

        // Adding people keeps everyone else in it in one of my circles.
        assertThat(a.call("POST", "/v1/chats/" + familyId + "/members", Map.of("userIds", List.of(imran.userId.toString()))).getBody())
                .containsEntry("error", "not_one_circle");
        assertThat(a.call("POST", "/v1/chats/" + named + "/members", Map.of("userIds", List.of(bilal.userId.toString()))).getBody())
                .containsEntry("error", "not_one_circle");
        String withBilal = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(bilal.userId.toString()))).getBody().get("chatId");
        assertThat(a.status("POST", "/v1/chats/" + withBilal + "/members", Map.of("userIds", List.of(cy.userId.toString())))).isEqualTo(200);

        // Nothing about circle groups is left in a chat's view.
        assertThat(a.get("/v1/chats").get(0)).doesNotContainKeys("circleGroup", "circleId");
    }

    @Test
    void messagesFromSomeoneIBlockedAreHidden() {
        TestUser a = user("blk_ana");
        TestUser b = user("blk_ben");
        a.befriend(b);
        String chatId = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody().get("chatId");
        b.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "spam"));
        a.call("POST", "/v1/blocks/" + b.userId, null);
        assertThat(a.get("/v1/chats/" + chatId + "/messages")).isEmpty();
        assertThat(a.get("/v1/chats").get(0)).containsEntry("unread", 0);
    }

    /**
     * Owner 2026-12-03: unfriending someone closes our chat. It stays, with what was said, but neither of us can write in
     * it or call there until we're connected again; the chat says it's `closed`.
     */
    @Test
    void unfriendingClosesOurChatUntilWeConnectAgain() {
        TestUser a = user("close_ana");
        TestUser b = user("close_ben");
        a.befriend(b);
        String chatId = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody().get("chatId");
        assertThat(a.get("/v1/chats").get(0)).containsEntry("closed", false);
        b.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "see you"));

        assertThat(a.status("DELETE", "/v1/friends/" + b.userId, null)).isEqualTo(200);
        for (TestUser u : List.of(a, b)) {
            assertThat(u.get("/v1/chats").get(0)).containsEntry("chatId", chatId).containsEntry("closed", true);
            assertThat(u.call("GET", "/v1/chats/" + chatId, null).getBody()).containsEntry("closed", true);
            var refused = u.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "still there?"));
            assertThat(refused.getStatusCode().value()).isEqualTo(403);
            assertThat(refused.getBody()).containsEntry("error", "not_connected");
            assertThat(u.get("/v1/chats/" + chatId + "/messages")).extracting(m -> m.get("text")).containsExactly("see you");
        }

        a.befriend(b);
        assertThat(a.get("/v1/chats").get(0)).containsEntry("closed", false);
        assertThat(b.status("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "back again"))).isEqualTo(201);
    }

    /**
     * Owner 2026-12-03: blocking closes our chat too, and in a group neither of us sees the other's messages (either way,
     * like posts); the group itself stays open for everyone.
     */
    @Test
    void blockingClosesOurChatAndHidesUsFromEachOtherInGroups() {
        TestUser a = user("blk2_ana");
        TestUser b = user("blk2_ben");
        TestUser c = user("blk2_cy");
        a.befriend(b);
        a.befriend(c);
        a.inMyCircle(1, b, c);
        String direct = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody().get("chatId");
        String group = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString(), c.userId.toString())))
                .getBody().get("chatId");

        assertThat(b.status("POST", "/v1/blocks/" + a.userId, null)).isEqualTo(200);
        for (TestUser u : List.of(a, b)) {
            assertThat(u.call("GET", "/v1/chats/" + direct, null).getBody()).containsEntry("closed", true);
            assertThat(u.call("POST", "/v1/chats/" + direct + "/messages", Map.of("text", "hello?")).getBody())
                    .containsEntry("error", "not_connected");
            assertThat(u.call("GET", "/v1/chats/" + group, null).getBody()).containsEntry("closed", false);
        }

        // Ana (who was blocked) writes in the group: Cy sees it, Ben doesn't; and Ana doesn't see Ben's.
        assertThat(a.status("POST", "/v1/chats/" + group + "/messages", Map.of("text", "from ana"))).isEqualTo(201);
        assertThat(b.status("POST", "/v1/chats/" + group + "/messages", Map.of("text", "from ben"))).isEqualTo(201);
        assertThat(c.get("/v1/chats/" + group + "/messages")).extracting(m -> m.get("text")).containsExactly("from ana", "from ben");
        assertThat(a.get("/v1/chats/" + group + "/messages")).extracting(m -> m.get("text")).containsExactly("from ana");
        assertThat(b.get("/v1/chats/" + group + "/messages")).extracting(m -> m.get("text")).containsExactly("from ben");
        assertThat(a.call("GET", "/v1/chats/" + group, null).getBody()).containsEntry("unread", 0);
        assertThat(b.call("GET", "/v1/chats/" + group, null).getBody()).containsEntry("unread", 0);
    }
}
