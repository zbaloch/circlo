package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * Editing what I wrote (owner 2026-12-08: "Users should be able to update their posts including chat messages"): the
 * words of my posts, replies and chat messages, and a group chat's name. Only the author; the old words aren't kept;
 * everyone who may see it sees the new words with `editedAt`.
 */
class EditIT extends IntegrationTest {

    @Test
    void iEditTheWordsOfMyPostAndEveryoneWhoMaySeeItSeesThem() {
        TestUser a = user("edit_ana");
        TestUser b = user("edit_ben");
        TestUser stranger = user("edit_stranger");
        a.befriend(b);
        String postId = a.post("helo everyone", "everyone", List.of());
        assertThat(a.get("/v1/feed").get(0).get("editedAt")).isNull();

        var edited = a.call("PUT", "/v1/posts/" + postId + "/text", Map.of("text", "hello everyone"));
        assertThat(edited.getStatusCode().value()).isEqualTo(200);
        assertThat(edited.getBody()).containsEntry("text", "hello everyone");
        assertThat(edited.getBody().get("editedAt")).isNotNull();
        assertThat(b.feedTexts()).containsExactly("hello everyone");
        assertThat(b.get("/v1/feed").get(0).get("editedAt")).isNotNull();
        // Its audience is still only mine to see.
        assertThat(b.get("/v1/feed").get(0).get("audience")).isNull();

        // Only the author: a friend who sees it, a stranger and a post that isn't there all get 404.
        assertThat(b.status("PUT", "/v1/posts/" + postId + "/text", Map.of("text", "hacked"))).isEqualTo(404);
        assertThat(stranger.status("PUT", "/v1/posts/" + postId + "/text", Map.of("text", "hacked"))).isEqualTo(404);
        assertThat(a.status("PUT", "/v1/posts/" + java.util.UUID.randomUUID() + "/text", Map.of("text", "x"))).isEqualTo(404);
        // The same rules as a new post: not empty without photos, not over 1,500 characters.
        assertThat(a.call("PUT", "/v1/posts/" + postId + "/text", Map.of("text", "  ")).getBody()).containsEntry("error", "invalid_text");
        assertThat(a.call("PUT", "/v1/posts/" + postId + "/text", Map.of("text", "x".repeat(1501))).getBody()).containsEntry("error", "invalid_text");
        assertThat(b.feedTexts()).containsExactly("hello everyone");
    }

    @Test
    void anImportedPostKeepsItsLongerLimit() {
        TestUser a = user("edit_importer");
        Map<String, Object> body = new HashMap<>();
        body.put("text", "From 2019");
        body.put("audience", Map.of("kind", "onlyMe", "circles", List.of()));
        body.put("at", "2019-05-01T18:30:00Z");
        body.put("key", "b".repeat(64));
        body.put("media", List.of());
        String postId = (String) a.call("POST", "/v1/imports/instagram/posts", body).getBody().get("postId");
        var edited = a.call("PUT", "/v1/posts/" + postId + "/text", Map.of("text", "y".repeat(3000)));
        assertThat(edited.getStatusCode().value()).isEqualTo(200);
        // It keeps its original date and where it came from.
        assertThat(edited.getBody()).containsEntry("importedFrom", "instagram");
        assertThat((String) edited.getBody().get("createdAt")).startsWith("2019-05-01");
    }

    @Test
    void iEditMyReplyAndOnlyMine() {
        TestUser a = user("redit_ana");
        TestUser b = user("redit_ben");
        a.befriend(b);
        String postId = a.post("what's for dinner?", "everyone", List.of());
        String replyId = (String) b.call("POST", "/v1/posts/" + postId + "/replies", Map.of("text", "piza")).getBody().get("replyId");

        // Not even the post's author, who may delete it, may change someone else's words.
        assertThat(a.status("PUT", "/v1/posts/" + postId + "/replies/" + replyId + "/text", Map.of("text", "nothing"))).isEqualTo(404);
        var edited = b.call("PUT", "/v1/posts/" + postId + "/replies/" + replyId + "/text", Map.of("text", "pizza"));
        assertThat(edited.getStatusCode().value()).isEqualTo(200);
        assertThat(edited.getBody()).containsEntry("text", "pizza");
        Map<String, Object> seen = a.get("/v1/posts/" + postId + "/replies").get(0);
        assertThat(seen).containsEntry("text", "pizza");
        assertThat(seen.get("editedAt")).isNotNull();
        assertThat(b.call("PUT", "/v1/posts/" + postId + "/replies/" + replyId + "/text", Map.of("text", "")).getBody())
                .containsEntry("error", "invalid_text");
        // A reply on a post I can no longer see can't be edited.
        assertThat(b.status("PUT", "/v1/posts/" + a.post("mine", "onlyMe", List.of()) + "/replies/" + replyId + "/text", Map.of("text", "x")))
                .isEqualTo(404);
    }

    @Test
    void iEditMyChatMessageAndTheOthersCatchUp() {
        TestUser a = user("medit_ana");
        TestUser b = user("medit_ben");
        a.befriend(b);
        String chatId = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody().get("chatId");
        String first = (String) a.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "see you at 7")).getBody().get("messageId");
        a.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "at the cafe"));
        assertThat(b.get("/v1/chats").get(0)).containsEntry("editSeq", 0);

        assertThat(b.status("PUT", "/v1/chats/" + chatId + "/messages/" + first + "/text", Map.of("text", "never"))).isEqualTo(404);
        var edited = a.call("PUT", "/v1/chats/" + chatId + "/messages/" + first + "/text", Map.of("text", "see you at 8"));
        assertThat(edited.getStatusCode().value()).isEqualTo(200);
        assertThat(edited.getBody()).containsEntry("text", "see you at 8");
        assertThat(edited.getBody().get("editedAt")).isNotNull();

        // The chat says something was edited; asking for edits since what I've seen gives just that message.
        Map<String, Object> inbox = b.get("/v1/chats").get(0);
        assertThat(inbox).containsEntry("editSeq", 1);
        List<Map<String, Object>> edits = b.get("/v1/chats/" + chatId + "/messages?edited=0");
        assertThat(edits).extracting(m -> m.get("text")).containsExactly("see you at 8");
        assertThat(edits.get(0)).containsEntry("editSeq", 1);
        assertThat(b.get("/v1/chats/" + chatId + "/messages?edited=1")).isEmpty();
        assertThat(b.get("/v1/chats/" + chatId + "/messages")).extracting(m -> m.get("text")).containsExactly("see you at 8", "at the cafe");

        assertThat(a.call("PUT", "/v1/chats/" + chatId + "/messages/" + first + "/text", Map.of("text", " ")).getBody())
                .containsEntry("error", "invalid_text");
        // Once we're no longer connected, the chat is closed to edits as to new messages.
        a.call("DELETE", "/v1/friends/" + b.userId, null);
        assertThat(a.call("PUT", "/v1/chats/" + chatId + "/messages/" + first + "/text", Map.of("text", "later")).getBody())
                .containsEntry("error", "not_connected");
    }

    @Test
    void theOwnerRenamesAGroup() {
        TestUser a = user("gname_ana");
        TestUser b = user("gname_ben");
        TestUser c = user("gname_cy");
        a.befriend(b);
        a.befriend(c);
        a.inMyCircle(3, b, c);
        String chatId = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString(), c.userId.toString()), "name", "Trip"))
                .getBody().get("chatId");
        assertThat(b.status("PUT", "/v1/chats/" + chatId + "/name", Map.of("name", "Mine now"))).isEqualTo(403);
        assertThat(a.status("PUT", "/v1/chats/" + chatId + "/name", Map.of("name", "Trip to Lahore"))).isEqualTo(200);
        assertThat(b.get("/v1/chats").get(0)).containsEntry("name", "Trip to Lahore");
        assertThat(a.status("PUT", "/v1/chats/" + chatId + "/name", Map.of("name", "x".repeat(51)))).isEqualTo(400);
        // An empty name goes back to the people's names.
        assertThat(a.status("PUT", "/v1/chats/" + chatId + "/name", Map.of("name", ""))).isEqualTo(200);
        assertThat(b.get("/v1/chats").get(0).get("name")).isNull();

        // A 1:1 chat has no name to change.
        String oneToOne = (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody().get("chatId");
        assertThat(a.call("PUT", "/v1/chats/" + oneToOne + "/name", Map.of("name", "Ben")).getBody()).containsEntry("error", "not_a_group");
    }
}
