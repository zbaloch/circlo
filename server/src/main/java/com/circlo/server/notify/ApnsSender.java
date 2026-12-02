package com.circlo.server.notify;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.interfaces.ECPrivateKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Sends pushes straight to Apple (HTTP/2, token auth with the .p8 key); no third-party push service in between.
 * TestFlight and App Store builds use the production service (apns), development builds the sandbox (apns_sandbox).
 */
@Component
public class ApnsSender implements PushService {

    private static final Logger log = LoggerFactory.getLogger(ApnsSender.class);
    static final Pattern TOKEN = Pattern.compile("[0-9a-fA-F]{32,200}");
    private static final Pattern REASON = Pattern.compile("\"reason\"\\s*:\\s*\"([A-Za-z]{1,60})\"");
    private static final Duration JWT_TTL = Duration.ofMinutes(40);

    private final ApnsProperties props;
    private final ECPrivateKey key;
    private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_2).connectTimeout(Duration.ofSeconds(10)).build();
    private String jwt;
    private Instant jwtAt = Instant.EPOCH;

    public ApnsSender(ApnsProperties props) {
        this.props = props;
        this.key = props.configured() ? parseKey(props.key()) : null;
    }

    static ECPrivateKey parseKey(String text) {
        try {
            String pem = text.contains("BEGIN") ? text : new String(Base64.getDecoder().decode(text.trim()), StandardCharsets.UTF_8);
            String body = pem.replaceAll("-----[A-Z ]+-----", "").replaceAll("\\s", "");
            return (ECPrivateKey) KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(body)));
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            throw new IllegalStateException("CIRCLO_APNS_KEY is not a valid .p8 key");
        }
    }

    @Override
    public boolean handles(String service) {
        return "apns".equals(service) || "apns_sandbox".equals(service) || "apns_voip".equals(service) || "apns_voip_sandbox".equals(service);
    }

    /** How long Apple holds a call push for a phone that's offline: past that, the call has stopped ringing. */
    static final Duration CALL_TTL = Duration.ofSeconds(45);

    @Override
    public boolean enabled() {
        return key != null;
    }

    /** The provider token, renewed every 40 minutes (Apple accepts up to 60 and refuses renewals more often than 20). */
    synchronized String jwt() {
        if (jwt == null || Instant.now().isAfter(jwtAt.plus(JWT_TTL))) {
            try {
                SignedJWT signed = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.ES256).keyID(props.keyId()).build(),
                        new JWTClaimsSet.Builder().issuer(props.teamId()).issueTime(new Date()).build());
                signed.sign(new ECDSASigner(key));
                jwt = signed.serialize();
                jwtAt = Instant.now();
            } catch (JOSEException e) {
                throw new IllegalStateException("couldn't sign the APNs token");
            }
        }
        return jwt;
    }

    /**
     * The JSON body: a fixed alert, the default sound, and the routing ids under "body" (where expo-notifications hands
     * a remote push's data to the app on both platforms).
     */
    static String payload(PushSender.Message m) {
        return "{\"aps\":{\"alert\":{\"title\":\"Circlo\",\"body\":" + quote(m.alert()) + "},\"sound\":\"default\",\"thread-id\":"
                + quote(m.data().getOrDefault("type", "circlo")) + "},\"body\":" + object(m.data()) + "}";
    }

    /** A flat JSON object of strings, keys sorted. */
    static String object(Map<String, String> data) {
        StringBuilder b = new StringBuilder("{");
        for (Map.Entry<String, String> e : new TreeMap<>(data).entrySet()) {
            if (b.length() > 1) {
                b.append(',');
            }
            b.append(quote(e.getKey())).append(':').append(quote(e.getValue()));
        }
        return b.append('}').toString();
    }

    static String quote(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') {
                b.append('\\').append(c);
            } else if (c < 0x20) {
                b.append(String.format("\\u%04x", (int) c));
            } else {
                b.append(c);
            }
        }
        return b.append('"').toString();
    }

    @Override
    public PushSender.Result send(String service, String token, PushSender.Message m) {
        if (!enabled() || !TOKEN.matcher(token).matches()) {
            return PushSender.Result.UNREGISTERED;
        }
        return post(service.endsWith("sandbox"), token, props.topic(), "alert", null, payload(m));
    }

    /**
     * A VoIP push (PushKit) for a call: `{"incomingCall": {...}}` on the app's `.voip` topic, held by Apple only while it
     * could still ring. iPhones only get incomingCall this way (iOS requires every VoIP push to show a call).
     */
    @Override
    public PushSender.Result sendCall(String service, String token, PushSender.CallMessage m) {
        if (!enabled() || !TOKEN.matcher(token).matches()) {
            return PushSender.Result.UNREGISTERED;
        }
        if (!"incomingCall".equals(m.messageType())) {
            return PushSender.Result.FAILED;
        }
        String expires = String.valueOf(Instant.now().plus(CALL_TTL).getEpochSecond());
        return post(service.endsWith("sandbox"), token, props.topic() + ".voip", "voip", expires, "{\"incomingCall\":" + m.payload() + "}");
    }

    private PushSender.Result post(boolean sandbox, String token, String topic, String type, String expires, String body) {
        String host = sandbox ? "api.sandbox.push.apple.com" : "api.push.apple.com";
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("https://" + host + "/3/device/" + token))
                .timeout(Duration.ofSeconds(15))
                .header("authorization", "bearer " + jwt())
                .header("apns-topic", topic)
                .header("apns-push-type", type)
                .header("apns-priority", "10");
        if (expires != null) {
            b.header("apns-expiration", expires);
        }
        HttpRequest req = b.POST(HttpRequest.BodyPublishers.ofString(body)).build();
        try {
            HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() == 200) {
                return PushSender.Result.SENT;
            }
            if (res.statusCode() == 410 || res.body().contains("BadDeviceToken") || res.body().contains("DeviceTokenNotForTopic")) {
                return PushSender.Result.UNREGISTERED;
            }
            // Only the status and Apple's reason: never the token.
            Matcher reason = REASON.matcher(res.body());
            String why = reason.find() ? reason.group(1) : "";
            log.warn("APNs {} push failed: HTTP {} {}{}", type, res.statusCode(), why, "InvalidProviderToken".equals(why)
                    ? " (Apple refused the key: CIRCLO_APNS_KEY, CIRCLO_APNS_KEY_ID and CIRCLO_APNS_TEAM_ID must be the same key's)" : "");
            return PushSender.Result.FAILED;
        } catch (IOException e) {
            log.warn("APNs push failed ({})", e.getClass().getSimpleName());
            return PushSender.Result.FAILED;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return PushSender.Result.FAILED;
        }
    }
}
