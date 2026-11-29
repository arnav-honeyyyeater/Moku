-- Account deletion cascades from Auth with a different database role. Keep the
-- trigger's table write narrow and the trigger functions in the private schema.
alter function moku_private.rotate_table_presence() security definer;
alter function moku_private.rotate_blocked_table_presence() security definer;
