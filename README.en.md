# ThaID (ThaiD) login for TypeScript, JavaScript, Go and Java

[ภาษาไทย](README.md)

[![ci](https://github.com/nuttakulsv/thaid/actions/workflows/ci.yml/badge.svg)](https://github.com/nuttakulsv/thaid/actions/workflows/ci.yml)

ThaID is Thailand's national digital ID, run by the Department of Provincial Administration (DOPA). This repo gives you a small client for three languages and a mock ThaID that runs on your machine, so you can build before your client ID is approved.

![Your site, the QR page of the mock, consent on a phone, and a form that knows who the visitor is](docs/login.webp)

```ts
const { url, session } = await thaid.login();              // send the visitor to ThaID
const { user } = await thaid.callback(req.url, session);   // who they are
```

| | Install | Needs | Dependencies |
|---|---|---|---|
| TypeScript / JavaScript | `npm i github:nuttakulsv/thaid` | Node 20+ | none |
| Go | `go get github.com/nuttakulsv/thaid/go` | Go 1.22+ | none |
| Java | JitPack, `com.github.nuttakulsv:thaid:v1.1.0` | Java 17+ | Jackson |

## Try it without credentials

With Node 24:

```bash
git clone https://github.com/nuttakulsv/thaid && cd thaid
npm run demo               # opens a site and a mock ThaID on free ports
npm run demo -- --phone    # scan the QR code with a phone on the same Wi-Fi
```

Any language can use the mock: run `npm run mock` and set the issuer to `http://localhost:9700`. Set the client ID to `bad-signature`, `bad-nonce`, `expired` or [another bad client](src/mock.ts) to get a broken token and check that your code refuses it.

## Put it in your site

If your API and your site are separate, start from the **[NestJS + Next.js template](templates/nest-next)**: visitors prove who they are before a form, and the citizen ID stays in the API. Otherwise take the closest example: [Next.js](examples/nextjs), [Node](examples/node.ts), [Go](examples/go/main.go) or [Spring Boot](examples/spring-boot). The Next.js and Node ones are whole logins, with your own session, a page for members, and logging out.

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

The `openid` scope is added for you, so that there is a signed ID token. If DOPA did not approve it, set `openid: false` (`NoOpenID: true` in Go) and the person comes from the token answer that ThaID sends to your server.

`address` can be a text or an object with `formatted`. The code expires quickly, so exchange it on the server right away. On a phone the ThaID app may return in a new tab, so keep `session` in a cookie and not in `sessionStorage`.

There is also `refresh`, `introspect`, `revoke`, `verify` and `maskPid`.

## What has been tested

- All three clients run against the same mock, including every broken token.
- The template is [walked through](test/template-flow.ts) in CI: QR page, consent, the form, and a forged citizen ID.
- The Node and Next.js examples are [walked through](test/login-flow.ts) in CI: login, logout, a repeated callback, and a callback in another browser.
- Each Monday CI compares the endpoints and keys with the real production and sandbox servers.
- **Nobody has logged in with a real account yet.** That needs a client ID from DOPA. If you have one, please [report how it went](https://github.com/nuttakulsv/thaid/issues).
- PKCE is off by default because ThaID does not advertise it.

Not affiliated with DOPA. MIT licence.
