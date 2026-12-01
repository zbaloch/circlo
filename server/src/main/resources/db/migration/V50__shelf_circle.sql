-- Who sees a Shelf item (owner 2026-12-01): my connections, the people in ONE of my circles (as it is now), or only me
-- (only_me). circle_id is one of the owner's circles (circles.id for owner user_id); deleting the circle makes its
-- items Only me (CircleController.delete). Never returned to anyone but the owner.
ALTER TABLE shelf_items ADD COLUMN circle_id TINYINT UNSIGNED NULL AFTER only_me;
