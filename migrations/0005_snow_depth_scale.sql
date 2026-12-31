-- Snow amounts became about 1.7 times larger. Without this, saved alerts would look like growing storms.
UPDATE alert_state SET last_amount_in = last_amount_in * 1.7;
