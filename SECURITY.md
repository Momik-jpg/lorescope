# Security policy

## Supported versions

Security fixes go into the latest release.

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's [private vulnerability reporting](https://github.com/Momik-jpg/lorescope/security/advisories/new) instead, with steps to reproduce. You will get an answer within a week.

## Deployment notes

- Lorescope has no accounts of its own. Run it on a trusted network, or behind an authenticating reverse proxy and set `authHeader` (see the README).
- Lorescope reads repositories with the permissions of the `lore` CLI it runs. Give it a read-only identity on the Lore server where possible.
- Uploaded files are never executed. SVG files are served with a restrictive Content Security Policy, and all files are sent with `X-Content-Type-Options: nosniff`.
