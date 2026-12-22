---
name: verify
description: How to prove a change to Noodle works. Use before saying a fix or a feature is done.
---
1. A bug: first write the test that fails because of it, in `test/`.
2. Make the smallest change that fixes it. No comment in the code: a rule worth keeping goes in `test/invariants.test.ts`, with a message that says how to fix it.
3. `npm run verify` is green. A test that fails only once has a cause: find it.
4. A change people can see: open the page (`npm run dev`), in light, dark and phone width.
5. After `sh deploy.sh`: its checks on the live site are green.
