-- +goose Up
-- The factor-tracking agent template. Re-runnable: db:migrate replays every file.
ALTER TABLE app.agents
    DROP CONSTRAINT IF EXISTS agents_template_check,
    ADD CONSTRAINT agents_template_check
        CHECK (template IN ('fin', 'peer', 'news', 'thesis', 'flow', 'brief', 'factor'));

-- +goose Down
DELETE FROM app.agents WHERE template = 'factor';
ALTER TABLE app.agents
    DROP CONSTRAINT IF EXISTS agents_template_check,
    ADD CONSTRAINT agents_template_check
        CHECK (template IN ('fin', 'peer', 'news', 'thesis', 'flow', 'brief'));
