# Backyard Events shared test copy

This branch is for isolated testing only. Do not merge it into main or deploy it to an official project.

- Test database: backyardeventssg-test. Test image bucket: backyardeventssg-test-images.
- Only TEST_DB and TEST_BUCKET bindings are used. A database marker and exact approved hostnames are required before access.
- TEST_ACCESS_PASSWORD, TEST_SESSION_KEY and TEST_ADMIN_PASSWORD must be configured as deployment secrets. They are not in this repository.
- Optional encrypted HITPAY_SANDBOX_API_KEY and HITPAY_SANDBOX_WEBHOOK_SALT enable new links through the HitPay sandbox only. Both test projects need both secrets. A partial setup blocks new links.
- Register payment_request.completed in the sandbox dashboard at the public test site's /_test/hitpay endpoint. Use that endpoint's signing salt.
- The callback requires a valid signature and a matching provider lookup; it cannot settle simulator payments.
- Guide buttons remain simulated. All email is captured locally; WhatsApp links display a prepared message without sending.
- Test guide: /_test/guide. Use made-up details only. Resetting sample data affects every tester.
- The admin test password is supplied through an encrypted setting and shown only in the unlocked guide.
- Existing vendor account and quantity behaviour is unchanged.
- Public source revision: eea3c882004d6bd88012f3c9e458b91a557187d2
- Admin source revision: 6671fc6c0bc5faa26b8a6ae6627020fa8c0f22b0

Production credentials, data and domain settings are not copied.
