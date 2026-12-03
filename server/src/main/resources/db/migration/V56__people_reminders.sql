-- The Rolodex's reminders, pushed by the server (owner 2026-12-03), at 9am the person's time. No time zone is kept:
-- people_hour is the UTC hour that is 9am for them (the app sends it, like digest_hour); people_sent_on the local day
-- they were last told, so it's once a day. push_people is their switch. devices.people_push marks phones whose app
-- leaves these reminders to the server (older apps set them on the phone, and so get no push: never two of each).
ALTER TABLE users
    ADD COLUMN people_hour TINYINT NULL,
    ADD COLUMN push_people BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN people_sent_on DATE NULL;
ALTER TABLE devices ADD COLUMN people_push BOOLEAN NOT NULL DEFAULT FALSE;
