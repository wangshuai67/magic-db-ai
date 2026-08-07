# Security Policy

## Supported versions

Security fixes are applied to the current development branch and the latest
published release when a release is available. Older builds may not receive
backported fixes.

## Reporting a vulnerability

Please do not publish suspected vulnerabilities, credentials, private database
addresses, or reproduction data in a public issue.

Use the repository's private security-advisory channel when it is enabled. If
that channel is unavailable, contact a maintainer privately through the
maintainer contact method shown on the repository hosting page before sharing
sensitive details.

Include only the information needed to reproduce and assess the issue:

- affected version and platform;
- impact and required preconditions;
- minimal reproduction steps;
- relevant logs after removing credentials, tokens, connection strings, private
  addresses, local file paths, and customer data;
- any proposed mitigation.

Do not test against systems or data you do not own or have explicit permission
to assess. Allow maintainers reasonable time to investigate and prepare a fix
before public disclosure.

## Secret handling

The repository must not contain real API keys, passwords, bearer tokens, private
remote URLs, local authentication state, runtime databases, or diagnostic
archives. Use clear placeholders such as `your-api-key`, `${API_KEY}`,
`example.invalid`, and documentation IP ranges in examples and tests.
