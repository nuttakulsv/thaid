package io.github.nuttakulsv.thaid;

import static org.junit.jupiter.api.Assertions.*;

import io.github.nuttakulsv.thaid.ThaIDException.Code;
import java.net.URI;
import java.net.URLDecoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** Runs against the same mock server as the TypeScript and Go tests. It needs Node 24. */
class ThaIDTest {
    static Process mock;
    static String issuer;

    @BeforeAll
    static void start() throws Exception {
        mock = new ProcessBuilder("node", "../src/mock.ts", "0").redirectError(ProcessBuilder.Redirect.INHERIT).start();
        issuer = mock.inputReader(StandardCharsets.UTF_8).readLine().replace("Mock ThaID: ", "").trim();
    }

    @AfterAll
    static void stop() {
        mock.destroy();
    }

    static ThaID client(String id, String secret, boolean pkce) {
        return new ThaID(new ThaID.Config(id, secret, "http://localhost:3000/callback", List.of("pid", "name"), issuer, pkce));
    }

    static Map<String, String> visit(String url, String person) throws Exception {
        var res = HttpClient.newHttpClient().send(HttpRequest.newBuilder(URI.create(url + "&mock_person=" + person)).build(), HttpResponse.BodyHandlers.discarding());
        var q = new HashMap<String, String>();
        for (String pair : URI.create(res.headers().firstValue("location").orElseThrow()).getRawQuery().split("&")) {
            var kv = pair.split("=", 2);
            q.put(kv[0], URLDecoder.decode(kv[1], StandardCharsets.UTF_8));
        }
        return q;
    }

    static ThaID.Result finish(ThaID thaid, Map<String, String> q, ThaID.Session s) {
        return thaid.callback(q.get("code"), q.get("state"), q.get("error"), s);
    }

    static void refused(Code code, String text, org.junit.jupiter.api.function.Executable run) {
        var e = assertThrows(ThaIDException.class, run);
        assertEquals(code, e.code(), e.getMessage());
        assertTrue(e.getMessage().contains(text), e.getMessage());
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void loginRefreshIntrospectRevoke(boolean pkce) throws Exception {
        var thaid = client("demo", "s:e+c/r=t", pkce);
        var login = thaid.login();
        assertEquals(pkce, login.url().contains("code_challenge_method=S256"));
        if (pkce) {
            var guess = new ThaID.Session(login.session().state(), login.session().nonce(), "guess");
            var other = visit(login.url(), "0");
            refused(Code.HTTP, "400", () -> finish(thaid, other, guess));
        }
        var back = visit(login.url(), "0");
        var r = finish(thaid, back, login.session());
        assertEquals("0000000000019", r.user().pid());
        assertEquals("นายสมชาย ทดสอบ", r.user().name());
        assertNull(r.user().get("gender"));

        refused(Code.HTTP, "400", () -> finish(thaid, back, login.session()));
        var next = thaid.refresh(r.tokens().refreshToken());
        assertTrue(thaid.introspect(next.accessToken()).path("active").asBoolean());
        thaid.revoke(next.accessToken());
        assertFalse(thaid.introspect(next.accessToken()).path("active").asBoolean(true));
    }

    @ParameterizedTest
    @CsvSource({
        "bad-signature,signature", "bad-alg,ES256", "bad-kid,unknown key", "bad-issuer,issuer", "bad-audience,audience", "extra-audience,audience", "not-yet,start time", "bad-azp,authorized party",
        "bad-nonce,nonce", "no-nonce,nonce", "expired,expiry", "future,issue time", "no-id-token,did not return"
    })
    void refusesBadTokens(String client, String why) throws Exception {
        var thaid = client(client, "secret", false);
        var login = thaid.login();
        var back = visit(login.url(), "0");
        refused(Code.TOKEN, why, () -> finish(thaid, back, login.session()));
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void personInTokenAnswer(boolean openid) throws Exception {
        var thaid = new ThaID(new ThaID.Config("thin-id-token", "s", "http://localhost/callback", List.of("openid", "pid", "name"), issuer, false, openid));
        var login = thaid.login();
        var r = finish(thaid, visit(login.url(), "0"), login.session());
        assertEquals("0000000000019", r.user().pid());
        assertEquals("นายสมชาย ทดสอบ", r.user().name());
        assertEquals(openid ? "mock-0" : null, r.user().sub());
        assertEquals("12345", r.user().get("smartcard_code"));
        assertEquals(openid, login.url().contains("openid"));
        assertNull(r.user().get("access_token"));
    }

    @Test
    void refusesBadCallbacks() throws Exception {
        var thaid = client("demo", "secret", false);
        var login = thaid.login();
        var back = visit(login.url(), "0");
        refused(Code.STATE, "session", () -> finish(thaid, back, thaid.login().session()));
        refused(Code.STATE, "session", () -> finish(thaid, back, null));
        refused(Code.STATE, "session", () -> thaid.callback("x", null, null, new ThaID.Session(null, null, null)));
        var denied = visit(login.url(), "deny");
        refused(Code.DENIED, "access_denied", () -> finish(thaid, denied, login.session()));
        refused(Code.HTTP, "active", () -> client("bad-introspect", "secret", false).introspect("x"));
        for (String junk : List.of("", "a.b", "...", "é.é.é")) assertThrows(ThaIDException.class, () -> thaid.verify(junk));
    }

    @ParameterizedTest
    @CsvSource({"demo,wrong,401", "not-json,secret,JSON"})
    void reportsServerErrors(String id, String secret, String why) throws Exception {
        var thaid = client(id, secret, false);
        var login = thaid.login();
        var back = visit(login.url(), "0");
        refused(Code.HTTP, why, () -> finish(thaid, back, login.session()));
    }

    @Test
    void options() {
        assertThrows(IllegalArgumentException.class, () -> new ThaID.Config("a", "b", "c", List.of(), "http://example.com"));
        assertThrows(IllegalArgumentException.class, () -> new ThaID.Config("a", "", "c", List.of(), ThaID.PRODUCTION));
        assertEquals("x-xxxx-xxxxx-01-9", ThaID.maskPid("0000000000019"));
        assertEquals("x-xxxx-xxxxx-xx-x", ThaID.maskPid("12"));
    }
}
