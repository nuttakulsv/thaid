package io.github.nuttakulsv.thaid;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.github.nuttakulsv.thaid.ThaIDException.Code;
import java.io.IOException;
import java.io.Serializable;
import java.math.BigInteger;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.time.Duration;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

/** Log in with ThaID. Safe to share between threads; make one and keep it. */
public final class ThaID {
    public static final String PRODUCTION = "https://imauth.bora.dopa.go.th";
    public static final String SANDBOX = "https://imauthsbx.bora.dopa.go.th";

    /**
     * @param redirectUri must match the one registered with DOPA character for character
     * @param scopes only those DOPA approved; "openid" is added, unless you turn it off
     * @param issuer PRODUCTION, SANDBOX or the address of the mock server
     * @param pkce leave false unless DOPA tells you it is supported
     * @param openid false if DOPA did not approve the openid scope for you. There is no ID token to verify then, so the
     *     person comes from the token answer that ThaID sends straight to your server, and sub() is null: find people by pid()
     */
    public record Config(String clientId, String clientSecret, String redirectUri, List<String> scopes, String issuer, boolean pkce, boolean openid) {
        public Config {
            for (String s : new String[] {clientId, clientSecret, redirectUri, issuer}) {
                if (s == null || s.isBlank()) throw new IllegalArgumentException("clientId, clientSecret, redirectUri and issuer are required");
            }
            scopes = List.copyOf(scopes);
            issuer = issuer.replaceAll("/$", "");
            URI u = URI.create(issuer);
            if (!"https".equals(u.getScheme()) && !List.of("localhost", "127.0.0.1").contains(Objects.toString(u.getHost()))) {
                throw new IllegalArgumentException("issuer must use https");
            }
        }

        public Config(String clientId, String clientSecret, String redirectUri, List<String> scopes, String issuer, boolean pkce) {
            this(clientId, clientSecret, redirectUri, scopes, issuer, pkce, true);
        }

        public Config(String clientId, String clientSecret, String redirectUri, List<String> scopes, String issuer) {
            this(clientId, clientSecret, redirectUri, scopes, issuer, false);
        }
    }

    /** Keep this in the visitor's HTTP session between login() and callback(). */
    public record Session(String state, String nonce, String verifier) implements Serializable {}

    public record Login(String url, Session session) {}

    /** expiresIn is exactly what ThaID sent, unconverted. Fields may be null. */
    public record Tokens(String accessToken, String refreshToken, String idToken, String scope, String expiresIn) {}

    /** About the person. Methods return null for anything you have no scope for. */
    public record User(JsonNode claims) {
        public String get(String claim) {
            return text(claims, claim);
        }

        public String sub() {
            return get("sub");
        }

        public String pid() {
            return get("pid");
        }

        public String name() {
            return get("name");
        }
    }

    public record Result(User user, Tokens tokens) {}

    private record Keys(Map<String, PublicKey> byId, long fetched) {}

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    /** ThaID puts these next to the access token, and not always in the ID token. */
    private static final List<String> PERSON = List.of("pid", "title", "given_name", "middle_name", "family_name", "name", "title_en", "given_name_en", "middle_name_en",
            "family_name_en", "name_en", "gender", "birthdate", "address", "house_address", "smartcard_code", "date_of_issuance", "date_of_expiry", "ial");
    private static final long SKEW_SECONDS = 60;

    private final Config config;
    private final HttpClient http;
    private volatile Keys keys = new Keys(Map.of(), 0);

    public ThaID(Config config) {
        this(config, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build());
    }

    public ThaID(Config config, HttpClient http) {
        this.config = Objects.requireNonNull(config);
        this.http = Objects.requireNonNull(http);
    }

    /** Redirect the visitor to url() and keep session() until the callback. */
    public Login login() {
        var session = new Session(random(), random(), config.pkce() ? random() : null);
        var scopes = new LinkedHashSet<>(config.openid() ? List.of("openid") : List.<String>of());
        scopes.addAll(config.scopes());
        if (!config.openid()) scopes.remove("openid");
        var q = new LinkedHashMap<String, String>();
        q.put("response_type", "code");
        q.put("client_id", config.clientId());
        q.put("redirect_uri", config.redirectUri());
        q.put("scope", String.join(" ", scopes));
        q.put("state", session.state());
        q.put("nonce", session.nonce());
        if (config.pkce()) {
            try {
                var hash = MessageDigest.getInstance("SHA-256").digest(session.verifier().getBytes(StandardCharsets.US_ASCII));
                q.put("code_challenge", B64.encodeToString(hash));
                q.put("code_challenge_method", "S256");
            } catch (GeneralSecurityException e) {
                throw new IllegalStateException(e);
            }
        }
        return new Login(endpoint("auth") + "?" + form(q), session);
    }

    /** Pass the query parameters of the callback (null when absent) and the session from login(). */
    public Result callback(String code, String state, String error, Session session) {
        if (session == null || session.state() == null || session.nonce() == null || !session.state().equals(state)) {
            throw new ThaIDException(Code.STATE, "login session is missing or does not match this callback");
        }
        if (error != null) throw new ThaIDException(Code.DENIED, error);
        if (code == null || code.isEmpty()) throw new ThaIDException(Code.STATE, "callback has no code");

        var q = new LinkedHashMap<String, String>();
        q.put("grant_type", "authorization_code");
        q.put("code", code);
        q.put("redirect_uri", config.redirectUri());
        if (session.verifier() != null) q.put("code_verifier", session.verifier());
        var answer = json(post("token", q));
        var tokens = tokens(answer);
        ObjectNode person = JSON.createObjectNode();
        for (String field : PERSON) if (answer.hasNonNull(field)) person.set(field, answer.get(field));
        if (!config.openid()) {
            boolean blank = true;
            for (JsonNode v : person) blank &= v.isTextual() && v.asText().isEmpty();
            if (blank) throw new ThaIDException(Code.TOKEN, "ThaID did not return anything about the person");
            return new Result(new User(person), tokens);
        }
        if (tokens.idToken() == null) throw new ThaIDException(Code.TOKEN, "ThaID did not return an ID token");
        // What is signed wins.
        verify(tokens.idToken(), session.nonce(), true).claims().fields().forEachRemaining(e -> person.set(e.getKey(), e.getValue()));
        return new Result(new User(person), tokens);
    }

    public Tokens refresh(String refreshToken) {
        return tokens(json(post("token", Map.of("grant_type", "refresh_token", "refresh_token", refreshToken))));
    }

    /** Asks ThaID about a token. The "active" field is always a boolean. */
    public JsonNode introspect(String token) {
        var r = json(post("introspect", Map.of("token", token)));
        if (!r.path("active").isBoolean()) throw new ThaIDException(Code.HTTP, "ThaID did not say whether the token is active");
        return r;
    }

    public void revoke(String token) {
        post("revoke", Map.of("token", token));
    }

    /** Check signature, issuer, audience and expiry. callback() does this for you, and checks the nonce as well. */
    public User verify(String idToken) {
        return verify(idToken, null, false);
    }

    private User verify(String idToken, String nonce, boolean checkNonce) {
        String[] parts = idToken.split("\\.", -1);
        JsonNode header;
        JsonNode c;
        byte[] signature;
        try {
            if (parts.length != 3) throw new IllegalArgumentException("expected three parts");
            header = JSON.readTree(Base64.getUrlDecoder().decode(parts[0]));
            c = JSON.readTree(Base64.getUrlDecoder().decode(parts[1]));
            signature = Base64.getUrlDecoder().decode(parts[2]);
        } catch (IOException | IllegalArgumentException e) {
            throw new ThaIDException(Code.TOKEN, "malformed ID token", e);
        }
        if (!"ES256".equals(text(header, "alg"))) throw new ThaIDException(Code.TOKEN, "ID token is not signed with ES256");

        PublicKey key = key(Objects.toString(text(header, "kid")));
        boolean ok;
        try {
            var s = Signature.getInstance("SHA256withECDSAinP1363Format");
            s.initVerify(key);
            s.update((parts[0] + "." + parts[1]).getBytes(StandardCharsets.US_ASCII));
            ok = s.verify(signature);
        } catch (GeneralSecurityException e) {
            throw new ThaIDException(Code.TOKEN, "ID token signature is not valid", e);
        }
        if (!ok) throw new ThaIDException(Code.TOKEN, "ID token signature is not valid");

        long now = System.currentTimeMillis() / 1000;
        JsonNode aud = c.path("aud");
        boolean forUs = aud.isTextual() ? config.clientId().equals(aud.asText()) : aud.isArray() && !aud.isEmpty();
        if (aud.isArray()) for (JsonNode a : aud) forUs &= a.isTextual() && config.clientId().equals(a.asText());
        String problem =
                !config.issuer().equals(text(c, "iss")) ? "issuer"
                : !forUs ? "audience"
                : c.has("azp") && !config.clientId().equals(text(c, "azp")) ? "authorized party"
                : !c.path("exp").isNumber() || c.path("exp").asLong() < now - SKEW_SECONDS ? "expiry"
                : !c.path("iat").isNumber() || c.path("iat").asLong() > now + SKEW_SECONDS ? "issue time"
                : c.has("nbf") && (!c.path("nbf").isNumber() || c.path("nbf").asLong() > now + SKEW_SECONDS) ? "start time"
                : checkNonce && !nonce.equals(text(c, "nonce")) ? "nonce"
                : text(c, "sub") == null || text(c, "sub").isEmpty() ? "subject"
                : null;
        if (problem != null) throw new ThaIDException(Code.TOKEN, "ID token has a wrong " + problem);
        return new User(c);
    }

    private PublicKey key(String kid) {
        // Hourly, so that a key ThaID withdraws stops being trusted. Unknown key IDs also
        // trigger a refresh, at most once a minute. No lock: fetching twice does no harm.
        var current = keys;
        long age = System.currentTimeMillis() - current.fetched();
        if (age > 3_600_000 || (!current.byId().containsKey(kid) && age > 60_000)) {
            var found = new HashMap<String, PublicKey>();
            for (JsonNode k : json(send(HttpRequest.newBuilder(URI.create(config.issuer() + "/jwks/")))).path("keys")) {
                if (!"EC".equals(text(k, "kty")) || !"P-256".equals(text(k, "crv"))) continue;
                try {
                    var params = AlgorithmParameters.getInstance("EC");
                    params.init(new ECGenParameterSpec("secp256r1"));
                    var d = Base64.getUrlDecoder();
                    var point = new ECPoint(new BigInteger(1, d.decode(text(k, "x"))), new BigInteger(1, d.decode(text(k, "y"))));
                    found.put(text(k, "kid"), KeyFactory.getInstance("EC")
                            .generatePublic(new ECPublicKeySpec(point, params.getParameterSpec(ECParameterSpec.class))));
                } catch (GeneralSecurityException | RuntimeException e) {
                    throw new ThaIDException(Code.HTTP, "ThaID returned a signing key that cannot be read", e);
                }
            }
            current = new Keys(found, System.currentTimeMillis());
            keys = current;
        }
        var key = current.byId().get(kid);
        if (key == null) throw new ThaIDException(Code.TOKEN, "ID token is signed with an unknown key");
        return key;
    }

    private static Tokens tokens(JsonNode r) {
        if (text(r, "access_token") == null) throw new ThaIDException(Code.HTTP, "ThaID returned no access token");
        return new Tokens(text(r, "access_token"), text(r, "refresh_token"), text(r, "id_token"), text(r, "scope"), text(r, "expires_in"));
    }

    private String post(String name, Map<String, String> q) {
        // RFC 6749 wants both halves form-encoded first. The official ThaID samples send them raw, so this does too.
        var basic = (config.clientId() + ":" + config.clientSecret()).getBytes(StandardCharsets.UTF_8);
        return send(HttpRequest.newBuilder(URI.create(endpoint(name)))
                .header("Authorization", "Basic " + Base64.getEncoder().encodeToString(basic))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(form(q))));
    }

    private String send(HttpRequest.Builder request) {
        HttpResponse<String> res;
        try {
            res = http.send(request.timeout(Duration.ofSeconds(15)).build(), HttpResponse.BodyHandlers.ofString());
        } catch (IOException e) {
            throw new ThaIDException(Code.HTTP, "could not reach ThaID", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ThaIDException(Code.HTTP, "interrupted while waiting for ThaID", e);
        }
        if (res.statusCode() != 200) {
            var body = res.body();
            throw new ThaIDException(Code.HTTP, "ThaID answered " + res.statusCode() + ": " + body.substring(0, Math.min(300, body.length())));
        }
        return res.body();
    }

    private static JsonNode json(String body) {
        try {
            var v = JSON.readTree(body);
            if (v.isObject()) return v;
        } catch (IOException e) {
            throw new ThaIDException(Code.HTTP, "ThaID did not answer with a JSON object", e);
        }
        throw new ThaIDException(Code.HTTP, "ThaID did not answer with a JSON object");
    }

    private String endpoint(String name) {
        return config.issuer() + "/api/v2/oauth2/" + name + "/";
    }

    private static String form(Map<String, String> q) {
        return q.entrySet().stream()
                .map(e -> e.getKey() + "=" + URLEncoder.encode(e.getValue(), StandardCharsets.UTF_8))
                .collect(Collectors.joining("&"));
    }

    private static String text(JsonNode n, String field) {
        return n.hasNonNull(field) ? n.get(field).isValueNode() ? n.get(field).asText() : n.get(field).toString() : null;
    }

    private static String random() {
        byte[] b = new byte[32];
        RANDOM.nextBytes(b);
        return B64.encodeToString(b);
    }

    /** Hides all but the last three digits, for logs and screens. */
    public static String maskPid(String pid) {
        return pid != null && pid.matches("[0-9]{13}") ? "x-xxxx-xxxxx-" + pid.substring(10, 12) + "-" + pid.charAt(12) : "x-xxxx-xxxxx-xx-x";
    }
}
