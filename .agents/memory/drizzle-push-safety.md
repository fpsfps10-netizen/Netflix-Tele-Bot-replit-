---
name: Drizzle push safety
description: Avoid destructive schema pushes when legacy subscribers constraints differ from the Drizzle model.
---

When `drizzle-kit push` proposes truncating the existing subscribers table to apply a pre-existing unique constraint, do not accept truncation or use a force option just to ship an unrelated additive table. Inspect whether the constraint can be applied safely, and keep the change limited to the new schema object unless the broader constraint change is explicitly intended.

**Why:** the development database can lack a constraint present in the Drizzle model, and a push may pause at a truncation prompt even when the requested feature only needs an additional table.

**How to apply:** before schema pushes, compare the development and production data/schema state; never truncate subscribers to unblock an unrelated feature.
