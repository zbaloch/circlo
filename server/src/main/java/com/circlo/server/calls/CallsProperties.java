package com.circlo.server.calls;

import java.util.Arrays;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Calls, under {@code circlo.calls.*} (CIRCLO_CALLS_*). Off unless enabled.
 *
 * @param enabled    whether people may start calls (POST /v1/calls answers 503 `calls_off` otherwise)
 * @param turnUrls   comma-separated `stun:`/`turn:`/`turns:` URLs of the TURN server (coturn); optional, on a LAN calls
 *                   connect without them
 * @param turnSecret coturn's `static-auth-secret`; without it only the `stun:` URLs are offered
 * @param scheduled  whether calls end on their own timers (tests sweep themselves)
 */
@ConfigurationProperties("circlo.calls")
public record CallsProperties(boolean enabled, String turnUrls, String turnSecret, Boolean scheduled) {

    public CallsProperties {
        turnUrls = turnUrls == null ? "" : turnUrls.strip();
        turnSecret = turnSecret == null ? "" : turnSecret.strip();
        scheduled = scheduled == null || scheduled;
    }

    public List<String> urls() {
        return Arrays.stream(turnUrls.split(",")).map(String::strip).filter(u -> !u.isEmpty()).toList();
    }

    @Override
    public String toString() {
        return "CallsProperties[redacted]";
    }
}
