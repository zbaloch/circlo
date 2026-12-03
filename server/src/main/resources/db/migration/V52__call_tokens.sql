-- Calls ring with the app closed (owner 2026-12-02): each phone's call token, apart from its activity push token. An
-- iPhone's is a PushKit (VoIP) token, which differs from its alert token; an Android phone's is its FCM token. Kept
-- apart so calls ring even with activity notifications turned off. Sealed like push_token_enc (PushTokens, bound to
-- the device row); signing out or revoking the device forgets it.
ALTER TABLE devices ADD COLUMN call_token_enc VARBINARY(512) NULL, ADD COLUMN call_service VARCHAR(20) NULL;
