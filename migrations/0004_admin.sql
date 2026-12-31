-- An HMAC of the member's id keyed with ADMIN_CODE, so changing the code ends everyone's admin access.
ALTER TABLE members ADD COLUMN admin_hash TEXT;
