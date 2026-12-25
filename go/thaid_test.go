package thaid

import (
	"bufio"
	"context"
	"errors"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"testing"
)

var issuer string

// The same mock server is used by the TypeScript, Go and Java tests. It needs Node 24.
func TestMain(m *testing.M) {
	cmd := exec.Command("node", "../src/mock.ts", "0")
	cmd.Stderr = os.Stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		panic(err)
	}
	if err := cmd.Start(); err != nil {
		panic(err)
	}
	line, err := bufio.NewReader(out).ReadString('\n')
	url, ok := strings.CutPrefix(strings.TrimSpace(line), "Mock ThaID: ")
	if err != nil || !ok {
		panic("mock server did not start: " + line)
	}
	issuer = url
	code := m.Run()
	_ = cmd.Process.Kill()
	os.Exit(code)
}

func client(t *testing.T, id, secret string, pkce bool) *Client {
	t.Helper()
	c, err := New(Config{ClientID: id, ClientSecret: secret, RedirectURI: "http://localhost:3000/callback", Scopes: []string{"pid", "name"}, Issuer: issuer, PKCE: pkce})
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func visit(t *testing.T, to, person string) url.Values {
	t.Helper()
	hc := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := hc.Get(to + "&mock_person=" + person)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	back, err := res.Location()
	if err != nil {
		t.Fatal(err)
	}
	return back.Query()
}

func TestLogin(t *testing.T) {
	ctx := context.Background()
	for _, pkce := range []bool{false, true} {
		c := client(t, "demo", "s:e+c/r=t", pkce)
		to, s := c.Login()
		if strings.Contains(to, "code_challenge_method=S256") != pkce {
			t.Fatal(to)
		}
		if pkce {
			guess := s
			guess.Verifier = "guess"
			if _, _, err := c.Callback(ctx, visit(t, to, "0"), guess); !errors.Is(err, ErrHTTP) {
				t.Fatalf("wrong verifier: got %v", err)
			}
		}
		back := visit(t, to, "0")
		u, tok, err := c.Callback(ctx, back, s)
		if err != nil {
			t.Fatal(err)
		}
		if u.PID != "0000000000019" || u.Name != "นายสมชาย ทดสอบ" || u.Gender != "" || u.Claims["pid"] != u.PID {
			t.Fatalf("unexpected user %+v", u)
		}
		if _, _, err := c.Callback(ctx, back, s); !errors.Is(err, ErrHTTP) {
			t.Fatalf("a code works once, got %v", err)
		}
		next, err := c.Refresh(ctx, tok.RefreshToken)
		if err != nil {
			t.Fatal(err)
		}
		if in, err := c.Introspect(ctx, next.AccessToken); err != nil || in["active"] != true {
			t.Fatal(in, err)
		}
		if err := c.Revoke(ctx, next.AccessToken); err != nil {
			t.Fatal(err)
		}
		if in, err := c.Introspect(ctx, next.AccessToken); err != nil || in["active"] != false {
			t.Fatal(in, err)
		}
	}
}

func TestPersonInTokenAnswer(t *testing.T) {
	for _, noOpenID := range []bool{false, true} {
		c, err := New(Config{ClientID: "thin-id-token", ClientSecret: "s", RedirectURI: "http://localhost/callback", Scopes: []string{"openid", "pid", "name"}, Issuer: issuer, NoOpenID: noOpenID})
		if err != nil {
			t.Fatal(err)
		}
		to, s := c.Login()
		u, tok, err := c.Callback(context.Background(), visit(t, to, "0"), s)
		if err != nil {
			t.Fatal(err)
		}
		if u.PID != "0000000000019" || u.Name != "นายสมชาย ทดสอบ" || (u.Sub == "") != noOpenID || (tok.IDToken == "") != noOpenID || u.SmartcardCode != "12345" || strings.Contains(to, "openid") == noOpenID || u.Claims["access_token"] != nil {
			t.Fatalf("%+v", u)
		}
	}
}

func TestRefusals(t *testing.T) {
	ctx := context.Background()
	for id, want := range map[string]string{
		"bad-signature": "signature is not valid", "bad-alg": "ES256", "bad-kid": "unknown key", "bad-issuer": "issuer", "bad-audience": "audience",
		"extra-audience": "audience", "not-yet": "start time", "bad-azp": "authorized party", "bad-nonce": "nonce", "no-nonce": "nonce", "expired": "expired", "future": "issue time", "no-id-token": "did not return",
	} {
		c := client(t, id, "secret", false)
		to, s := c.Login()
		_, _, err := c.Callback(ctx, visit(t, to, "0"), s)
		if !errors.Is(err, ErrToken) || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: got %v", id, err)
		}
	}

	c := client(t, "demo", "secret", false)
	to, mine := c.Login()
	_, theirs := c.Login()
	back := visit(t, to, "0")
	for _, s := range []Session{theirs, {}} {
		if _, _, err := c.Callback(ctx, back, s); !errors.Is(err, ErrState) {
			t.Errorf("state: got %v", err)
		}
	}
	if _, _, err := c.Callback(ctx, url.Values{}, Session{}); !errors.Is(err, ErrState) {
		t.Errorf("empty session: got %v", err)
	}
	if _, _, err := c.Callback(ctx, visit(t, to, "deny"), mine); !errors.Is(err, ErrDenied) {
		t.Errorf("deny: got %v", err)
	}
	for id, secret := range map[string]string{"demo": "wrong", "not-json": "secret"} {
		c := client(t, id, secret, false)
		to, s := c.Login()
		if _, _, err := c.Callback(ctx, visit(t, to, "0"), s); !errors.Is(err, ErrHTTP) {
			t.Errorf("%s: got %v", id, err)
		}
	}
	if _, err := client(t, "bad-introspect", "secret", false).Introspect(ctx, "x"); !errors.Is(err, ErrHTTP) {
		t.Errorf("introspect: got %v", err)
	}
	for _, junk := range []string{"", "a.b", "...", "é.é.é"} {
		if _, err := c.Verify(ctx, junk); !errors.Is(err, ErrToken) {
			t.Errorf("%q: got %v", junk, err)
		}
	}
	if _, err := New(Config{ClientID: "a", ClientSecret: "b", RedirectURI: "c", Issuer: "http://example.com"}); err == nil {
		t.Error("plain http issuer accepted")
	}
	if MaskPID("0000000000019") != "x-xxxx-xxxxx-01-9" || strings.Contains(MaskPID("12"), "2") {
		t.Error("mask")
	}
}
