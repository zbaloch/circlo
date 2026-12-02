package com.circlo.server.notify;

import java.util.Map;

/**
 * Delivers one push to one device. A push says who and what kind of thing ("Sara replied to you"; owner 2026-12-02) and
 * carries random ids so the app can open the right screen. Never what anyone wrote, and no counts.
 */
public interface PushSender {

    enum Result { SENT, UNREGISTERED, FAILED }

    record Message(String alert, Map<String, String> data) {}

    /** False when no credentials are configured; nothing is sent then. */
    boolean enabled();

    /** False when the provider for this service (apns, apns_sandbox, fcm) has no credentials. */
    default boolean enabled(String service) {
        return enabled();
    }

    /** `service`: apns, apns_sandbox (iPhone) or fcm (Android). */
    Result send(String service, String token, Message message);

    /**
     * A call push (owner 2026-12-02: calls ring with the app closed), in expo-callkit-telecom's format: `messageType`
     * incomingCall (the phone shows its own incoming-call screen with the caller's name) or callEnded (Android stops
     * ringing), `payload` its JSON. iPhones get it as a VoIP push, Android phones as a high-priority data message.
     */
    record CallMessage(String messageType, String payload) {}

    /** `service`: apns_voip, apns_voip_sandbox (iPhone, PushKit) or fcm (Android). */
    default Result sendCall(String service, String token, CallMessage message) {
        return Result.FAILED;
    }
}
