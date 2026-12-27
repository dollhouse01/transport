-- Writes one row to "changes" for every insert, update and delete on the tables below.
-- Arguments: record type, id column, columns to leave out, columns whose values stay secret.
-- Who did it comes from the settings app.actor_type and app.actor_id, which Db.tx sets.
CREATE FUNCTION record_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  before_row jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  after_row jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  record_id text := coalesce(after_row, before_row) ->> TG_ARGV[1];
  left_out text[] := string_to_array(TG_ARGV[2], ',');
  secret text[] := string_to_array(TG_ARGV[3], ',');
  diff jsonb := '{}';
BEGIN
  IF TG_ARGV[0] = 'settings' THEN
    before_row := coalesce(before_row -> 'values', '{}');
    after_row := coalesce(after_row -> 'values', '{}');
  END IF;
  IF TG_OP = 'UPDATE' OR TG_ARGV[0] = 'settings' THEN
    SELECT coalesce(jsonb_object_agg(key, CASE
        WHEN key = ANY (secret) THEN '["•••", "•••"]'::jsonb
        ELSE jsonb_build_array(before_row -> key, after_row -> key) END), '{}')
      INTO diff
      FROM jsonb_object_keys(before_row || after_row) AS key
      WHERE before_row -> key IS DISTINCT FROM after_row -> key AND NOT key = ANY (left_out);
    IF diff = '{}' THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO changes (record_type, record_id, kind, actor_type, actor_id, fields)
  VALUES (
    TG_ARGV[0],
    record_id,
    CASE WHEN TG_OP = 'UPDATE' OR TG_ARGV[0] = 'settings' THEN 'updated' WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'deleted' END,
    coalesce(nullif(current_setting('app.actor_type', true), ''), 'system'),
    nullif(current_setting('app.actor_id', true), '')::uuid,
    diff
  );
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION record_change('user', 'id', 'rating_sum,rating_count', 'password_hash');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON driver_profiles FOR EACH ROW EXECUTE FUNCTION record_change('driver', 'user_id', 'identity_hash', 'identity_number_encrypted,identity_last4,date_of_birth');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON customer_kyc FOR EACH ROW EXECUTE FUNCTION record_change('customer_kyc', 'user_id', 'identity_hash', 'identity_number_encrypted,identity_last4,date_of_birth');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON vehicles FOR EACH ROW EXECUTE FUNCTION record_change('vehicle', 'id', '', '');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON trips FOR EACH ROW EXECUTE FUNCTION record_change('trip', 'id', 'seats_taken', '');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON bookings FOR EACH ROW EXECUTE FUNCTION record_change('booking', 'id', 'boarding_attempts,boarding_locked_until', 'boarding_code');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON settlements FOR EACH ROW EXECUTE FUNCTION record_change('settlement', 'id', 'checked_at', '');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON companies FOR EACH ROW EXECUTE FUNCTION record_change('company', 'id', '', '');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON buses FOR EACH ROW EXECUTE FUNCTION record_change('bus', 'id', '', '');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON terminals FOR EACH ROW EXECUTE FUNCTION record_change('terminal', 'id', '', '');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON schedules FOR EACH ROW EXECUTE FUNCTION record_change('schedule', 'id', '', '');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON promotions FOR EACH ROW EXECUTE FUNCTION record_change('promotion', 'id', 'used', '');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON admins FOR EACH ROW EXECUTE FUNCTION record_change('admin', 'id', 'last_login_at,totp_last_step', 'password_hash,totp_secret_encrypted');
--> statement-breakpoint
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON settings FOR EACH ROW EXECUTE FUNCTION record_change('settings', 'id', '', '');
