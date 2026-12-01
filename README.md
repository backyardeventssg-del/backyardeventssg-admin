# Backyard Events shared test copy

This branch is for isolated testing only. Do not merge it into main or deploy it to an official project.

- Test database: backyardeventssg-test. Test image bucket: backyardeventssg-test-images.
- Only TEST_DB and TEST_BUCKET bindings are used. A database marker and exact approved hostnames are required before access.
- TEST_ACCESS_PASSWORD and TEST_SESSION_KEY must be configured as deployment secrets. They are not in this repository.
- All server payment and email calls are replaced with simulated providers. Browser WhatsApp links display the prepared message without sending it.
- Test guide: /_test/guide. Use made-up details only. Resetting sample data affects every tester.
- The admin test password is backyard-test, behind the separate private test-access gate.
- Existing vendor account and quantity behaviour is unchanged.
- Public source revision: 9d0421e50eda7980a0d62879111060941c617ecb
- Admin source revision: afea27d6759829a84b8663b7d684c4d94befa50c

Production credentials, data and domain settings are not copied.
