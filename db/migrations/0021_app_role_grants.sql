-- +goose Up
-- Identity columns need USAGE on their sequence. The service roles are NOLOGIN
-- by default; deployment sets a password and switches each service to its own role.
GRANT USAGE ON ALL SEQUENCES IN SCHEMA app TO hm_web, hm_gateway, hm_alerter;

-- +goose Down
REVOKE USAGE ON ALL SEQUENCES IN SCHEMA app FROM hm_web, hm_gateway, hm_alerter;
