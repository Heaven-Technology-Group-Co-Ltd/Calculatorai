# Calculatorai public web repository

This repository contains the Calculatorai web application and the files needed
to build, test, and deploy it. Do not commit local notes, secrets, generated
evidence, or the standalone Desktop and Discord bot projects.

- See [RULE.md](RULE.md) for web coding standards. Keep change history in the local `Log.md`; do not commit it.
- Build and test the web app before proposing changes. Do not deploy from a review branch.
- Keep server-side routes and integration contracts compatible with their clients.
  If the external Discord bot contract changes, validate both sides in their own projects.
- Keep credentials and local archives out of Git. Never copy them into examples or logs.
