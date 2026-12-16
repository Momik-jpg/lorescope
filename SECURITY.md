# Security policy

## Supported versions

Security fixes go into the latest release.

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's [private vulnerability reporting](https://github.com/Momik-jpg/lorescope/security/advisories/new) instead, with steps to reproduce. You will get an answer within a week.

## Deployment notes

- Lorescope has no accounts of its own. Run it on a trusted network, or behind an authenticating reverse proxy and set `authHeader` (see the README).
- With `authHeader`, only the proxy may reach Lorescope's port. Bind it to `127.0.0.1` (the Docker Compose file does) or a network only the proxy is on; whoever connects directly can send the header and act as anyone.
- Lorescope answers only requests addressed to `localhost`, IP addresses, the host of `publicUrl` and the names in `allowedHosts`, which protects it against DNS rebinding.
- The Lore server in `docker-compose.yml` is published on `127.0.0.1` only. Do not expose it before it has authentication set up.
- Lorescope reads repositories with the permissions of the `lore` CLI it runs. Give it a read-only identity on the Lore server where possible.
- Uploaded files are never executed. The app is served with a Content Security Policy, SVG files with a stricter one, and all files are sent with `X-Content-Type-Options: nosniff`.
- Arguments for the `lore` CLI are checked: revisions, branches and paths that could be read as options are refused. Files over 256 MiB are not loaded.
