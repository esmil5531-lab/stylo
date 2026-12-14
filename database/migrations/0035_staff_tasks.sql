-- «تكليف المهام» (owner request Dec 2026): the general manager can give any staff member a task on top
-- of their role. The first task is «products» = add, edit and publish products (products.read +
-- products.write), opened in a focused screen in the back office. A store employee's task stays
-- inside their own store. Only the list of known tasks is accepted.
BEGIN;

ALTER TABLE staff_members
  ADD COLUMN tasks TEXT[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT staff_members_tasks_known CHECK (tasks <@ ARRAY['products']::text[]);

COMMIT;
