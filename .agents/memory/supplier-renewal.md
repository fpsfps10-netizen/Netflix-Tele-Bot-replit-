---
name: Supplier renewal permission
description: Owner-defined prerequisite for allowing suppliers to renew subscriptions.
---

The user specified: «المورد يجدد اذا جددت له انا الاشتراك الخاص ب ذلك الحساب».

**Why:** The owner requires renewal of the relevant account before supplier renewal is allowed.

**How to apply:** Gate supplier renewal on the owner's renewal of that specific account. The user approved limiting subscriber expiry to the account expiry set by the owner, and requested the expired subscription's profile name and email in the bot. Apply the same ceiling to manual supplier date entry so it cannot bypass renewal restrictions.

The user also requires both supplier and customer renewal requests to offer two channels: an owner notification in the bot, or a WhatsApp message.
**Why:** The user explicitly requested both options together.
**How to apply:** Keep requests separate from actual renewal permission; WhatsApp opens a prefilled message for the requester to send, not an automatic outbound message.

Netflix email and profile name are optional for customer renewal requests; direct WhatsApp contact is the priority.
**Why:** The user explicitly corrected the earlier mandatory-input requirement.
**How to apply:** Show WhatsApp immediately without requiring either field. Allow optional entry and skipping each field; never overwrite stored subscription records from a request.