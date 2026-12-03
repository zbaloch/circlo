package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * Circle groups (owner request 2026-12-02, "groups where people from the same circle can be added"; chose "groups only
 * within one circle"): a group chat tied to one of my circles. Its people are the circle's people (my friends in it),
 * joining and leaving as I change the circle; nobody else can be added. Its people never see the circle's name or id.
 * Someone who leaves, or whom I take out, stays out. Deleting the circle, or my leaving, leaves an ordinary group.
 */
class CircleGroupsIT extends IntegrationTest {

    private static final int FAMILY = 1;
    private static final int WORK = 4;

    @SuppressWarnings("unchecked")
    private static List<String> memberNames(TestUser u, String chatId) {
        Map<String, Object> chat = u.call("GET", "/v1/chats/" + chatId, null).getBody();
        return ((List<Map<String, Object>>) chat.get("members")).stream().map(m -> (String) m.get("username")).sorted().toList();
    }

    private static String familyGroup(TestUser owner) {
        var res = owner.call("POST", "/v1/chats", Map.of("circleId", FAMILY, "name", "Sunday lunch"));
        assertThat(res.getStatusCode().value()).isEqualTo(201);
        return (String) res.getBody().get("chatId");
    }

    private static void circles(TestUser owner, TestUser friend, List<Integer> ids) {
        assertThat(owner.status("PUT", "/v1/friends/" + friend.userId + "/circles", Map.of("circles", ids))).isEqualTo(200);
    }

    @Test
    void aCircleGroupHasTheCirclesPeopleAndFollowsIt() {
        TestUser me = user("cg_me");
        TestUser mum = user("cg_mum");
        TestUser dad = user("cg_dad");
        TestUser boss = user("cg_boss");
        me.befriend(mum, List.of(FAMILY), List.of());
        me.befriend(dad, List.of(FAMILY), List.of());
        me.befriend(boss, List.of(WORK), List.of());

        String chat = familyGroup(me);
        assertThat(memberNames(me, chat)).containsExactly("cg_dad", "cg_mum");
        // Its people see the group and its name, never the circle.
        Map<String, Object> asMum = mum.call("GET", "/v1/chats/" + chat, null).getBody();
        assertThat(asMum).containsEntry("name", "Sunday lunch").containsEntry("circleGroup", true).containsEntry("circleId", null);
        assertThat(asMum.toString()).doesNotContain("Family");
        assertThat(me.call("GET", "/v1/chats/" + chat, null).getBody()).containsEntry("circleId", FAMILY);
        // Asking again for the same circle opens the same group.
        assertThat(familyGroup(me)).isEqualTo(chat);

        // Someone I put in the circle joins; someone I take out leaves (and can't read it any more).
        circles(me, boss, List.of(FAMILY, WORK));
        assertThat(memberNames(me, chat)).containsExactly("cg_boss", "cg_dad", "cg_mum");
        circles(me, dad, List.of());
        assertThat(memberNames(me, chat)).containsExactly("cg_boss", "cg_mum");
        assertThat(dad.status("GET", "/v1/chats/" + chat, null)).isEqualTo(404);

        // Only the circle's people: nobody can be added by hand.
        TestUser pal = user("cg_pal");
        me.befriend(pal);
        assertThat(me.call("POST", "/v1/chats/" + chat + "/members", Map.of("userIds", List.of(pal.userId.toString()))).getBody())
                .containsEntry("error", "circle_group");
        assertThat(memberNames(me, chat)).doesNotContain("cg_pal");
    }

    @Test
    void someoneWhoLeavesOrIsTakenOutStaysOut() {
        TestUser me = user("cg2_me");
        TestUser sis = user("cg2_sis");
        TestUser bro = user("cg2_bro");
        me.befriend(sis, List.of(FAMILY), List.of());
        me.befriend(bro, List.of(FAMILY), List.of());
        String chat = familyGroup(me);

        // My sister leaves; changing her circles again doesn't bring her back.
        assertThat(sis.status("DELETE", "/v1/chats/" + chat + "/members/" + sis.userId, null)).isEqualTo(200);
        circles(me, sis, List.of(FAMILY, WORK));
        assertThat(memberNames(me, chat)).containsExactly("cg2_bro");
        // Others can't take people out; I can, and they stay out too.
        assertThat(bro.status("DELETE", "/v1/chats/" + chat + "/members/" + me.userId, null)).isEqualTo(400);
        assertThat(me.status("DELETE", "/v1/chats/" + chat + "/members/" + bro.userId, null)).isEqualTo(200);
        circles(me, bro, List.of(FAMILY));
        assertThat(me.status("GET", "/v1/chats/" + chat, null)).isEqualTo(200);
        assertThat(memberNames(me, chat)).isEmpty();
    }

    @Test
    void unfriendingOrBlockingTakesPeopleOutAndANewFriendInTheCircleJoins() {
        TestUser me = user("cg3_me");
        TestUser aunt = user("cg3_aunt");
        TestUser cousin = user("cg3_cousin");
        TestUser uncle = user("cg3_uncle");
        me.befriend(aunt, List.of(FAMILY), List.of());
        me.befriend(cousin, List.of(FAMILY), List.of());
        String chat = familyGroup(me);

        assertThat(me.status("DELETE", "/v1/friends/" + cousin.userId, null)).isEqualTo(200);
        assertThat(memberNames(me, chat)).containsExactly("cg3_aunt");
        assertThat(me.status("POST", "/v1/blocks/" + aunt.userId, Map.of())).isIn(200, 201);
        assertThat(memberNames(me, chat)).isEmpty();

        // A request I sent (through their invite) with Family chosen: they join once they accept.
        String token = (String) uncle.call("POST", "/v1/invites", null).getBody().get("token");
        assertThat(me.status("POST", "/v1/invites/redeem", Map.of("token", token))).isEqualTo(200);
        assertThat(me.status("POST", "/v1/friends/requests", Map.of("toUserId", uncle.userId.toString(), "circles", List.of(FAMILY)))).isEqualTo(201);
        assertThat(memberNames(me, chat)).isEmpty();
        assertThat(uncle.status("POST", "/v1/friends/" + me.userId + "/accept", Map.of())).isEqualTo(200);
        assertThat(memberNames(me, chat)).containsExactly("cg3_uncle");
    }

    @Test
    void deletingTheCircleOrLeavingItMyselfLeavesAnOrdinaryGroup() {
        TestUser me = user("cg4_me");
        TestUser a = user("cg4_a");
        TestUser b = user("cg4_b");
        me.befriend(a, List.of(WORK), List.of());
        me.befriend(b, List.of(WORK), List.of());
        var res = me.call("POST", "/v1/chats", Map.of("circleId", WORK));
        String chat = (String) res.getBody().get("chatId");
        assertThat(me.status("DELETE", "/v1/circles/" + WORK, null)).isEqualTo(200);
        assertThat(me.call("GET", "/v1/chats/" + chat, null).getBody()).containsEntry("circleGroup", false);
        assertThat(memberNames(me, chat)).containsExactly("cg4_a", "cg4_b");

        // A new circle with the same id doesn't take it over.
        assertThat(me.status("POST", "/v1/circles", Map.of("name", "Running club"))).isEqualTo(201);
        me.call("PUT", "/v1/friends/" + a.userId + "/circles", Map.of("circles", List.of()));
        assertThat(memberNames(me, chat)).containsExactly("cg4_a", "cg4_b");

        // When I leave my own circle group, the others carry on in an ordinary group.
        TestUser c = user("cg4_c");
        me.befriend(c, List.of(FAMILY), List.of());
        String family = familyGroup(me);
        assertThat(me.status("DELETE", "/v1/chats/" + family + "/members/" + me.userId, null)).isEqualTo(200);
        assertThat(c.call("GET", "/v1/chats/" + family, null).getBody()).containsEntry("circleGroup", false);
    }

    @Test
    void onlyMyOwnCircleWithSomeoneInIt() {
        TestUser me = user("cg5_me");
        assertThat(me.call("POST", "/v1/chats", Map.of("circleId", 7)).getBody()).containsEntry("error", "not_found");
        assertThat(me.call("POST", "/v1/chats", Map.of("circleId", FAMILY)).getBody()).containsEntry("error", "no_members");
        // Neither a circle nor people.
        assertThat(me.status("POST", "/v1/chats", Map.of("name", "x"))).isEqualTo(400);
    }
}
