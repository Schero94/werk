# Security Policy

n8n Werk runs local tools, connects to model providers and MCP servers, and acts on your workspace. We take security reports seriously and thank everyone who reports responsibly.

## Reporting a Vulnerability

Please **do not** open a public issue, discussion, or pull request for a security vulnerability.

Report vulnerabilities privately using either:

1. **GitHub private vulnerability reporting:** [n8n-io/werk/security/advisories/new](https://github.com/n8n-io/werk/security/advisories/new) (visible only to you and the maintainers).
2. **n8n Vulnerability Disclosure Program:** [n8n.io/report-a-vulnerability](https://n8n.io/report-a-vulnerability/) (mention **n8n Werk** in the report).

Please include:

- The affected component (desktop app, CLI, cloud server, or sandbox) and version (desktop: **About** in the app menu; source: `git rev-parse --short HEAD`).
- Steps to reproduce, observed impact, and what an attacker needs.
- A proof of concept using synthetic data and accounts you own.

Never send real API keys, passwords, tokens, private conversations, or other people's data — describe them instead.

## What to Expect

- We aim to acknowledge reports within 3 business days and share an initial assessment within 10 business days.
- We will keep you updated while we work on a fix and notify you when it ships.

## Supported Versions

n8n Werk is an early research preview. Security fixes are shipped on the latest release only; installed desktop apps check for updates every 30 minutes and prompt to restart.
