package com.circlo.server.calls;

import com.circlo.server.web.Ids;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.stereotype.Component;

/**
 * The STUN/TURN servers a call's apps use, with short-lived TURN credentials in coturn's `use-auth-secret` (TURN REST)
 * format: username `<expiry unix seconds>:<16 random hex>`, credential base64(HMAC-SHA1(secret, username)). The username
 * never says who it is for. Without a secret only the `stun:` URLs are offered.
 */
@Component
public class IceServers {

    static final Duration VALID = Duration.ofHours(5);

    /** One entry of RTCConfiguration.iceServers. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record IceServer(List<String> urls, String username, String credential) {}

    private final CallsProperties props;

    public IceServers(CallsProperties props) {
        this.props = props;
    }

    public List<IceServer> at(Instant now) {
        List<String> urls = props.urls();
        if (props.turnSecret().isEmpty()) {
            List<String> stun = urls.stream().filter(u -> u.startsWith("stun:")).toList();
            return stun.isEmpty() ? List.of() : List.of(new IceServer(stun, null, null));
        }
        if (urls.isEmpty()) {
            return List.of();
        }
        String username = now.plus(VALID).getEpochSecond() + ":" + HexFormat.of().formatHex(Ids.random(8));
        return List.of(new IceServer(urls, username, credential(props.turnSecret(), username)));
    }

    static String credential(String secret, String username) {
        try {
            Mac mac = Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA1"));
            return Base64.getEncoder().encodeToString(mac.doFinal(username.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
