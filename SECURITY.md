# Security policy

## Supported versions

xREA is pre-release. Security fixes are applied to the latest commit on `main`;
there are no maintained release branches yet.

## Reporting a vulnerability

Please report vulnerabilities in xREA privately.

1. Open the repository's **Security** tab and choose **Report a vulnerability**
   (GitHub private vulnerability reporting).
2. If that is unavailable, contact a maintainer to arrange a private channel.
   Do not publish details in an issue, discussion, or pull request.

Include:

- the affected package, version, or commit;
- a minimal reproduction or proof of concept;
- the impact you believe it has;
- any suggested fix or mitigation.

## Scope

In scope:

- bypasses or weaknesses in xREA's own build-time transforms, runtime shield,
  configuration validation, CLI, or verification server;
- secret leakage or unsafe defaults in xREA code;
- denial-of-service or injection issues in the verification server.

Out of scope:

- reports that client-side code can be reverse engineered — this is a documented
  limitation, not a vulnerability;
- bypasses that require the attacker to already control the client runtime;
- issues in third-party dependencies (report them upstream, but tell us if xREA
  is affected);
- testing against systems you do not own or have permission to test.

## What to expect

This is a volunteer-run project. We aim to acknowledge reports within 7 days and
will keep you updated on remediation. Please allow up to 90 days for coordinated
disclosure; we will credit reporters who want credit.

No bug bounty is offered.
