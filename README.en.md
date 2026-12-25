# ThaID (ThaiD) login for TypeScript, JavaScript, Go and Java

[ภาษาไทย](README.md)

[![ci](https://github.com/nuttakulsv/thaid/actions/workflows/ci.yml/badge.svg)](https://github.com/nuttakulsv/thaid/actions/workflows/ci.yml)

ThaID is Thailand's national digital ID, run by the Department of Provincial Administration (DOPA). This repo gives you a small client for three languages and a mock ThaID that runs on your machine, so you can build before your client ID is approved.

![Login page, mock ThaID, and the page for members](docs/login.webp)

```ts
const { url, session } = await thaid.login();              // send the visitor to ThaID
const { user } = await thaid.callback(req.url, session);   // verified claims
```

| | Install | Needs | Dependencies |
|---|---|---|---|
| TypeScript / JavaScript | `npm i github:nuttakulsv/thaid` | Node 20+ | none |
| Go | `go get github.com/nuttakulsv/thaid/go` | Go 1.22+ | none |
| Java | JitPack, `com.github.nuttakulsv:thaid:v1.0.0` | Java 17+ | Jackson |

## Try it without credentials

With Node 24:

```bash
git clone https://github.com/nuttakulsv/thaid && cd thaid
node src/mock.ts          # mock ThaID on http://localhost:9000
node examples/node.ts     # in another terminal, then open http://localhost:3000
```

Any language can use the mock: set the issuer to `http://localhost:9000`. Set the client ID to `bad-signature`, `bad-nonce`, `expired` or [another bad client](src/mock.ts) to get a broken token and check that your code refuses it.

## Put it in your site

Start from the closest example: [Next.js](examples/nextjs), [Node](examples/node.ts), [Go](examples/go/main.go) or [Spring Boot](examples/spring-boot). The first two are whole logins, with your own session, a page for members, and logging out.

Send the visitor to ThaID with a full page redirect, not an iframe. ThaID shows its own QR code for the app to scan. In Next.js use `<a href="/login">` and not `<Link>`, which would start logins in advance.

## Getting a client ID

Government agencies and registered companies can apply, individuals cannot. You write to DOPA with your purpose, wait for written permission, and may use the data only for that purpose and that system. This is a summary of the [notice of 19 June 2024](https://www.bora.dopa.go.th/bora/ntk/42566/) (in Thai). Then change the issuer from the mock to `https://imauthsbx.bora.dopa.go.th` (sandbox) or `https://imauth.bora.dopa.go.th` (production).

## Spring Boot

Spring Security can do this without the library, but two things get in the way:

- Every login ends in `invalid_id_token`, because Spring expects RS256 and ThaID signs with ES256.
- With `issuer-uri` set to the sandbox the app does not start. The sandbox discovery document misspells the required field `subject_types_supported`, so the endpoints have to be written out.

The [example](examples/spring-boot) handles both.

## What is checked

State, nonce, ES256 signature against ThaID's published keys (reloaded hourly), issuer, audience, issue time and expiry. You keep `session` for the visitor until the callback, and create your own login session afterwards.

There is also `refresh`, `introspect`, `revoke`, `verify` and `maskPid`.

## What has been tested

- All three clients run against the same mock, including every broken token.
- The Node and Next.js examples are [walked through](test/login-flow.ts) in CI: login, logout, a repeated callback, and a callback in another browser.
- Each Monday CI compares the endpoints and keys with the real production and sandbox servers.
- **Nobody has logged in with a real account yet.** That needs a client ID from DOPA. If you have one, please [report how it went](https://github.com/nuttakulsv/thaid/issues).
- PKCE is off by default because ThaID does not advertise it.

Not affiliated with DOPA. MIT licence.
