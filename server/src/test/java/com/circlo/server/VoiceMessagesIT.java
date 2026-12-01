package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.media.MediaSweeper;
import com.circlo.server.storage.MediaStore;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.assertj.core.api.InstanceOfAssertFactories;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/** Voice messages in chats: one audio file (audio/mp4) with no words, chats only, and a placeholder for older apps. */
class VoiceMessagesIT extends IntegrationTest {

    static final String PLACEHOLDER = "Voice message. Update Circlo to play it.";

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private MediaSweeper sweeper;

    @Autowired
    private MediaStore store;

    private final HttpClient client = HttpClient.newHttpClient();

    /** Uploads `bytes` as `mime` through a slot; returns the object key. */
    private String upload(TestUser u, byte[] bytes, String mime) throws Exception {
        var slots = u.list("POST", "/v1/media/uploads", Map.of("files", List.of(Map.of("size", bytes.length, "mime", mime))));
        assertThat(slots.getStatusCode().value()).isEqualTo(200);
        Map<String, Object> slot = slots.getBody().get(0);
        var put = client.send(HttpRequest.newBuilder(URI.create((String) slot.get("putUrl"))).header("Content-Type", mime)
                .PUT(HttpRequest.BodyPublishers.ofByteArray(bytes)).build(), HttpResponse.BodyHandlers.discarding());
        assertThat(put.statusCode()).isEqualTo(200);
        return (String) slot.get("objectKey");
    }

    private String uploadVoice(TestUser u, byte[] bytes) throws Exception {
        return upload(u, bytes, "audio/mp4");
    }

    /** The attachment a voice message sends: no preview, no width or height. */
    private static Map<String, Object> voice(String key, int durationMs) {
        return Map.of("type", "audio", "objectKey", key, "width", 0, "height", 0, "durationMs", durationMs);
    }

    private static Map<String, Object> message(String text, List<Map<String, Object>> media) {
        Map<String, Object> m = new HashMap<>();
        m.put("text", text);
        m.put("media", media);
        return m;
    }

    private String chatWith(TestUser a, TestUser b) {
        return (String) a.call("POST", "/v1/chats", Map.of("userIds", List.of(b.userId.toString()))).getBody().get("chatId");
    }

    private byte[] fetch(Object url) throws Exception {
        return client.send(HttpRequest.newBuilder(URI.create((String) url)).GET().build(), HttpResponse.BodyHandlers.ofByteArray()).body();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> media(Map<String, Object> message) {
        return (List<Map<String, Object>>) message.get("media");
    }

    @Test
    void aVoiceMessageReachesTheChatOnly() throws Exception {
        TestUser a = user("voice_ana");
        TestUser b = user("voice_ben");
        TestUser c = user("voice_cy");
        a.befriend(b);
        String chatId = chatWith(a, b);
        byte[] audio = "pretend this is an m4a".getBytes();
        String key = uploadVoice(a, audio);

        // Someone else can't send my recording.
        assertThat(c.call("POST", "/v1/chats/" + chatId + "/messages?voice=1", message("", List.of(voice(key, 4200)))).getStatusCode().value())
                .isEqualTo(404);

        var sent = a.call("POST", "/v1/chats/" + chatId + "/messages?voice=1", message("", List.of(voice(key, 4200))));
        assertThat(sent.getStatusCode().value()).isEqualTo(201);
        assertThat(sent.getBody()).containsEntry("text", "");
        assertThat(media(sent.getBody())).singleElement().satisfies(m -> assertThat(m).containsEntry("type", "audio")
                .containsEntry("mime", "audio/mp4").containsEntry("durationMs", 4200).containsEntry("objectKey", key)
                .containsEntry("previewKey", null).containsEntry("previewUrl", null));

        Map<String, Object> seen = b.get("/v1/chats/" + chatId + "/messages?voice=1").get(0);
        assertThat(seen).containsEntry("text", "");
        Map<String, Object> file = media(seen).get(0);
        assertThat(file).containsEntry("type", "audio").containsEntry("durationMs", 4200).containsEntry("width", 0).containsEntry("height", 0)
                .containsEntry("previewUrl", null);
        assertThat(fetch(file.get("url"))).isEqualTo(audio);

        Map<String, Object> inbox = b.get("/v1/chats?voice=1").get(0);
        assertThat(inbox).containsEntry("unread", 1);
        assertThat(media((Map<String, Object>) inbox.get("lastMessage"))).extracting(m -> m.get("type")).containsExactly("audio");
        Map<String, Object> one = b.call("GET", "/v1/chats/" + chatId + "?voice=1", null).getBody();
        assertThat(media((Map<String, Object>) one.get("lastMessage"))).extracting(m -> m.get("type")).containsExactly("audio");

        assertThat(c.status("GET", "/v1/chats/" + chatId + "/messages?voice=1", null)).isEqualTo(404);
        assertThat(c.status("GET", "/v1/chats/" + chatId + "?voice=1", null)).isEqualTo(404);

        // It counts towards my storage as a voice message, not as a photo.
        Map<String, Object> storage = a.call("GET", "/v1/me/storage", null).getBody();
        assertThat(storage).containsEntry("voiceBytes", audio.length).containsEntry("voiceMessages", 1).containsEntry("photoBytes", 0)
                .containsEntry("photos", 0);
    }

    @Test
    @SuppressWarnings("unchecked")
    void olderAppsGetAPlaceholderInstead() throws Exception {
        TestUser a = user("old_ana");
        TestUser b = user("old_ben");
        a.befriend(b);
        String chatId = chatWith(a, b);
        String voiceId = (String) a.call("POST", "/v1/chats/" + chatId + "/messages?voice=1",
                message("", List.of(voice(uploadVoice(a, "m4a".getBytes()), 61_000)))).getBody().get("messageId");

        Map<String, Object> seen = b.get("/v1/chats/" + chatId + "/messages").get(0);
        assertThat(seen).containsEntry("messageId", voiceId).containsEntry("text", PLACEHOLDER);
        assertThat(media(seen)).isEmpty();
        Map<String, Object> last = (Map<String, Object>) b.get("/v1/chats").get(0).get("lastMessage");
        assertThat(last).containsEntry("text", PLACEHOLDER);
        assertThat(media(last)).isEmpty();
        last = (Map<String, Object>) b.call("GET", "/v1/chats/" + chatId, null).getBody().get("lastMessage");
        assertThat(last).containsEntry("text", PLACEHOLDER);
        assertThat(media(last)).isEmpty();

        // A reply to it quotes it as audio for new apps, and with the placeholder for older ones.
        var reply = b.call("POST", "/v1/chats/" + chatId + "/messages", Map.of("text", "lovely", "replyTo", voiceId));
        assertThat(reply.getStatusCode().value()).isEqualTo(201);
        assertThat((Map<String, Object>) reply.getBody().get("replyTo")).containsEntry("text", PLACEHOLDER).containsEntry("mediaType", null);
        assertThat((Map<String, Object>) a.get("/v1/chats/" + chatId + "/messages?voice=1").get(1).get("replyTo")).containsEntry("text", "")
                .containsEntry("mediaType", "audio");
        assertThat((Map<String, Object>) a.get("/v1/chats/" + chatId + "/messages").get(1).get("replyTo")).containsEntry("text", PLACEHOLDER)
                .containsEntry("mediaType", null);

        // Ordinary messages are the same either way.
        assertThat(b.get("/v1/chats").get(0).get("lastMessage")).asInstanceOf(InstanceOfAssertFactories.MAP).containsEntry("text", "lovely");
    }

    @Test
    void onlyOneRecordingWithoutWordsInAChat() throws Exception {
        TestUser a = user("bad_ana");
        TestUser b = user("bad_ben");
        a.befriend(b);
        String chatId = chatWith(a, b);
        String path = "/v1/chats/" + chatId + "/messages?voice=1";
        String key = uploadVoice(a, "first".getBytes());
        String other = uploadVoice(a, "second".getBytes());
        String photo = upload(a, "jpeg".getBytes(), "image/jpeg");
        String thumb = upload(a, "thumb".getBytes(), "image/jpeg");
        Map<String, Object> image = Map.of("type", "image", "objectKey", photo, "previewKey", thumb, "width", 800, "height", 600, "durationMs", 0);

        assertThat(a.call("POST", path, message("listen", List.of(voice(key, 5000)))).getBody()).containsEntry("error", "invalid_voice_message");
        assertThat(a.call("POST", path, message("", List.of(voice(key, 5000), voice(other, 5000)))).getBody())
                .containsEntry("error", "invalid_voice_message");
        assertThat(a.call("POST", path, message("", List.of(voice(key, 5000), image))).getBody()).containsEntry("error", "invalid_voice_message");
        assertThat(a.call("POST", path, message("", List.of(image, voice(key, 5000)))).getBody()).containsEntry("error", "invalid_voice_message");
        Map<String, Object> withPreview = new HashMap<>(voice(key, 5000));
        withPreview.put("previewKey", thumb);
        assertThat(a.call("POST", path, message("", List.of(withPreview))).getBody()).containsEntry("error", "invalid_voice_message");

        // Between 1 second and 5 minutes.
        assertThat(a.call("POST", path, message("", List.of(voice(key, 0)))).getBody()).containsEntry("error", "invalid_duration");
        assertThat(a.call("POST", path, message("", List.of(voice(key, 999)))).getBody()).containsEntry("error", "invalid_duration");
        assertThat(a.call("POST", path, message("", List.of(voice(key, 300_001)))).getBody()).containsEntry("error", "invalid_duration");

        // The file must really be audio, and a recording isn't a photo.
        assertThat(a.call("POST", path, message("", List.of(voice(photo, 5000)))).getBody()).containsEntry("error", "wrong_media_type");
        Map<String, Object> audioAsPhoto = Map.of("type", "image", "objectKey", key, "previewKey", thumb, "width", 800, "height", 600, "durationMs", 0);
        assertThat(a.call("POST", path, message("", List.of(audioAsPhoto))).getBody()).containsEntry("error", "wrong_media_type");

        // Chats only.
        assertThat(a.call("POST", "/v1/posts", Map.of("text", "", "audience", Map.of("kind", "onlyMe"), "media", List.of(voice(key, 5000))))
                .getBody()).containsEntry("error", "wrong_media_type");
        assertThat(a.call("POST", "/v1/posts", Map.of("text", "hear this", "audience", Map.of("kind", "onlyMe"), "media", List.of(voice(key, 5000))))
                .getBody()).containsEntry("error", "wrong_media_type");

        // Only AAC in MP4, up to 10 MB.
        assertThat(a.call("POST", "/v1/media/uploads", Map.of("files", List.of(Map.of("size", 100, "mime", "audio/mpeg")))).getBody())
                .containsEntry("error", "invalid_request");
        assertThat(a.call("POST", "/v1/media/uploads", Map.of("files", List.of(Map.of("size", 10L * 1024 * 1024 + 1, "mime", "audio/mp4"))))
                .getBody()).containsEntry("error", "file_too_large");

        // Nothing above used up the recording: exactly 1 s and exactly 5 minutes are fine.
        assertThat(a.status("POST", path, message("", List.of(voice(key, 1000))))).isEqualTo(201);
        // ... and the sizes may be left out.
        assertThat(a.status("POST", path, message("", List.of(Map.of("type", "audio", "objectKey", other, "durationMs", 300_000)))))
                .isEqualTo(201);
        assertThat(b.get("/v1/chats/" + chatId + "/messages?voice=1")).hasSize(2);
    }

    @Test
    void someoneIBlockedCantBeHeard() throws Exception {
        TestUser a = user("vblk_ana");
        TestUser b = user("vblk_ben");
        a.befriend(b);
        String chatId = chatWith(a, b);
        String messageId = (String) b.call("POST", "/v1/chats/" + chatId + "/messages?voice=1",
                message("", List.of(voice(uploadVoice(b, "rant".getBytes()), 12_000)))).getBody().get("messageId");
        assertThat(a.get("/v1/chats/" + chatId + "/messages?voice=1")).hasSize(1);

        // It can be reported like any message.
        assertThat(a.status("POST", "/v1/reports", Map.of("kind", "message", "targetId", messageId, "reason", "harassment"))).isEqualTo(201);

        a.call("POST", "/v1/blocks/" + b.userId, null);
        assertThat(a.get("/v1/chats/" + chatId + "/messages?voice=1")).isEmpty();
        assertThat(a.get("/v1/chats?voice=1").get(0)).containsEntry("unread", 0).containsEntry("lastMessage", null);
    }

    @Test
    void deletingItLetsTheFileGo() throws Exception {
        TestUser a = user("vdel_ana");
        TestUser b = user("vdel_ben");
        a.befriend(b);
        String chatId = chatWith(a, b);
        String key = uploadVoice(a, "goodbye".getBytes());
        String messageId = (String) a.call("POST", "/v1/chats/" + chatId + "/messages?voice=1", message("", List.of(voice(key, 2000)))).getBody()
                .get("messageId");

        // Kept while it's in the chat; the export and account deletion cope with it.
        sweeper.sweep();
        assertThat(store.size(key)).isPresent();
        assertThat(a.call("GET", "/v1/me/export", null).getStatusCode().value()).isEqualTo(200);

        assertThat(a.status("DELETE", "/v1/chats/" + chatId + "/messages/" + messageId, null)).isEqualTo(200);
        assertThat(b.get("/v1/chats/" + chatId + "/messages?voice=1")).isEmpty();
        sweeper.sweep();
        assertThat(store.size(key)).isEmpty();
        assertThat(jdbc.queryForList("SELECT 1 FROM media_uploads WHERE object_key = ?", key)).isEmpty();

        String kept = uploadVoice(b, "still here".getBytes());
        b.call("POST", "/v1/chats/" + chatId + "/messages?voice=1", message("", List.of(voice(kept, 2000))));
        assertThat(b.status("DELETE", "/v1/account", Map.of("password", TestUser.PASSWORD))).isEqualTo(200);
        assertThat(store.size(kept)).isEmpty();
    }
}
