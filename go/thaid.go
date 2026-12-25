// Package thaid adds "log in with ThaID" (Thailand's digital ID, run by DOPA) to a Go server.
// It uses only the standard library.
package thaid

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"math/big"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	Production = "https://imauth.bora.dopa.go.th"
	Sandbox    = "https://imauthsbx.bora.dopa.go.th"
)

// Compare with errors.Is.
var (
	ErrDenied = errors.New("thaid: user cancelled or request refused")
	ErrState  = errors.New("thaid: callback does not belong to this login")
	ErrToken  = errors.New("thaid: ID token failed verification")
	ErrHTTP   = errors.New("thaid: request to ThaID failed")
)

type Config struct {
	ClientID     string
	ClientSecret string
	// RedirectURI must match the one registered with DOPA character for character.
	RedirectURI string
	// Scopes approved by DOPA. "openid" is added, unless NoOpenID is set.
	Scopes []string
	// NoOpenID is for when DOPA did not approve the openid scope for you. There is no ID token to verify then, so the
	// person comes from the token answer that ThaID sends straight to your server, and User.Sub is empty: find people by PID.
	NoOpenID bool
	// Issuer is Production when empty. Use Sandbox or the mock server for testing.
	Issuer string
	// PKCE is off by default because ThaID does not advertise support for it.
	PKCE bool
	// HTTPClient defaults to one with a 15 second timeout.
	HTTPClient *http.Client
}

// Session must be kept for this visitor between Login and Callback.
type Session struct {
	State    string `json:"state"`
	Nonce    string `json:"nonce"`
	Verifier string `json:"verifier,omitempty"`
}

// User holds verified ID token claims. Fields you have no scope for stay empty.
type User struct {
	Sub            string `json:"sub"`
	PID            string `json:"pid"`
	Title          string `json:"title"`
	GivenName      string `json:"given_name"`
	MiddleName     string `json:"middle_name"`
	FamilyName     string `json:"family_name"`
	Name           string `json:"name"`
	TitleEN        string `json:"title_en"`
	GivenNameEN    string `json:"given_name_en"`
	MiddleNameEN   string `json:"middle_name_en"`
	FamilyNameEN   string `json:"family_name_en"`
	NameEN         string `json:"name_en"`
	Gender         string `json:"gender"`
	Birthdate      string `json:"birthdate"`
	SmartcardCode  string `json:"smartcard_code"`
	DateOfIssuance string `json:"date_of_issuance"`
	DateOfExpiry   string `json:"date_of_expiry"`

	// Claims has every claim, including address, house_address and ial.
	Claims map[string]any `json:"-"`
}

type Tokens struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	IDToken      string `json:"id_token"`
	Scope        string `json:"scope"`
	// ExpiresIn is exactly what ThaID sent, unconverted.
	ExpiresIn json.Number `json:"expires_in"`
}

type Client struct {
	cfg     Config
	mu      sync.Mutex
	keys    map[string]*ecdsa.PublicKey
	fetched time.Time
}

func New(cfg Config) (*Client, error) {
	if cfg.ClientID == "" || cfg.ClientSecret == "" || cfg.RedirectURI == "" {
		return nil, errors.New("thaid: ClientID, ClientSecret and RedirectURI are required")
	}
	if cfg.Issuer == "" {
		cfg.Issuer = Production
	}
	cfg.Issuer = strings.TrimSuffix(cfg.Issuer, "/")
	u, err := url.Parse(cfg.Issuer)
	if err != nil {
		return nil, fmt.Errorf("thaid: issuer: %w", err)
	}
	if u.Scheme != "https" && u.Hostname() != "localhost" && u.Hostname() != "127.0.0.1" {
		return nil, errors.New("thaid: issuer must use https")
	}
	hc := http.Client{Timeout: 15 * time.Second}
	if cfg.HTTPClient != nil {
		hc = *cfg.HTTPClient
	}
	hc.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	cfg.HTTPClient = &hc
	return &Client{cfg: cfg}, nil
}

// Login returns the URL to redirect the visitor to, and the session to keep until the callback.
func (c *Client) Login() (string, Session) {
	s := Session{State: random(), Nonce: random()}
	var scopes []string
	if !c.cfg.NoOpenID {
		scopes = append(scopes, "openid")
	}
	for _, x := range c.cfg.Scopes {
		if !slices.Contains(scopes, x) && !(c.cfg.NoOpenID && x == "openid") {
			scopes = append(scopes, x)
		}
	}
	q := url.Values{
		"response_type": {"code"},
		"client_id":     {c.cfg.ClientID},
		"redirect_uri":  {c.cfg.RedirectURI},
		"scope":         {strings.Join(scopes, " ")},
		"state":         {s.State},
		"nonce":         {s.Nonce},
	}
	if c.cfg.PKCE {
		s.Verifier = random()
		sum := sha256.Sum256([]byte(s.Verifier))
		q.Set("code_challenge", base64.RawURLEncoding.EncodeToString(sum[:]))
		q.Set("code_challenge_method", "S256")
	}
	return c.endpoint("auth") + "?" + q.Encode(), s
}

// Callback finishes the login. Pass r.URL.Query() and the session from Login.
func (c *Client) Callback(ctx context.Context, q url.Values, s Session) (*User, *Tokens, error) {
	if s.State == "" || s.Nonce == "" || q.Get("state") != s.State {
		return nil, nil, ErrState
	}
	if e := q.Get("error"); e != "" {
		return nil, nil, fmt.Errorf("%w: %s %s", ErrDenied, e, q.Get("error_description"))
	}
	if q.Get("code") == "" {
		return nil, nil, fmt.Errorf("%w: no code", ErrState)
	}
	form := url.Values{"grant_type": {"authorization_code"}, "code": {q.Get("code")}, "redirect_uri": {c.cfg.RedirectURI}}
	if s.Verifier != "" {
		form.Set("code_verifier", s.Verifier)
	}
	t, person, err := c.token(ctx, form)
	if err != nil {
		return nil, nil, err
	}
	if c.cfg.NoOpenID {
		maps.DeleteFunc(person, func(_ string, v any) bool { return v == "" })
		if len(person) == 0 {
			return nil, nil, fmt.Errorf("%w: ThaID did not return anything about the person", ErrToken)
		}
		u, err := userFrom(person)
		return u, t, err
	}
	if t.IDToken == "" {
		return nil, nil, fmt.Errorf("%w: ThaID did not return one", ErrToken)
	}
	u, err := c.verify(ctx, t.IDToken, &s.Nonce)
	if err != nil {
		return nil, nil, err
	}
	maps.Copy(person, u.Claims) // what is signed wins
	u, err = userFrom(person)
	return u, t, err
}

// Numbers become text, so that they fit in User.
func userFrom(claims map[string]any) (*User, error) {
	for _, k := range personal {
		if n, ok := claims[k].(float64); ok && k != "ial" {
			claims[k] = strconv.FormatFloat(n, 'f', -1, 64)
		}
	}
	u := User{Claims: claims}
	b, err := json.Marshal(claims)
	if err == nil {
		err = json.Unmarshal(b, &u)
	}
	if err != nil {
		return nil, fmt.Errorf("%w: unexpected personal data", ErrToken)
	}
	return &u, nil
}

func (c *Client) Refresh(ctx context.Context, refreshToken string) (*Tokens, error) {
	t, _, err := c.token(ctx, url.Values{"grant_type": {"refresh_token"}, "refresh_token": {refreshToken}})
	return t, err
}

// Introspect asks ThaID about a token. The "active" field is always a bool.
func (c *Client) Introspect(ctx context.Context, token string) (map[string]any, error) {
	var out map[string]any
	if err := c.post(ctx, "introspect", url.Values{"token": {token}}, &out); err != nil {
		return nil, err
	}
	if _, ok := out["active"].(bool); !ok {
		return nil, fmt.Errorf("%w: no answer on whether the token is active", ErrHTTP)
	}
	return out, nil
}

func (c *Client) Revoke(ctx context.Context, token string) error {
	return c.post(ctx, "revoke", url.Values{"token": {token}}, nil)
}

// Verify checks signature, issuer, audience and expiry of an ID token you already have.
// Callback does this for you, and checks the nonce as well.
func (c *Client) Verify(ctx context.Context, idToken string) (*User, error) {
	return c.verify(ctx, idToken, nil)
}

func (c *Client) verify(ctx context.Context, idToken string, nonce *string) (*User, error) {
	bad := func(why string) (*User, error) { return nil, fmt.Errorf("%w: %s", ErrToken, why) }

	parts := strings.Split(idToken, ".")
	if len(parts) != 3 {
		return bad("malformed")
	}
	var header struct{ Alg, Kid string }
	if decode(parts[0], &header) != nil {
		return bad("malformed header")
	}
	if header.Alg != "ES256" {
		return bad("not signed with ES256")
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(sig) != 64 {
		return bad("malformed signature")
	}
	key, err := c.key(ctx, header.Kid)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if !ecdsa.Verify(key, sum[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		return bad("signature is not valid")
	}

	var std struct {
		Iss   string
		Aud   audience
		Azp   *string
		Nbf   float64
		Exp   float64
		Iat   float64
		Nonce string
	}
	var claims map[string]any
	if decode(parts[1], &std) != nil || decode(parts[1], &claims) != nil {
		return bad("malformed claims")
	}
	u, err := userFrom(claims)
	if err != nil {
		return nil, err
	}
	now := float64(time.Now().Unix())
	const skew = 60
	switch {
	case std.Iss != c.cfg.Issuer:
		return bad("wrong issuer")
	case len(std.Aud) == 0 || slices.ContainsFunc(std.Aud, func(a string) bool { return a != c.cfg.ClientID }):
		return bad("wrong audience")
	case std.Azp != nil && *std.Azp != c.cfg.ClientID:
		return bad("wrong authorized party")
	case std.Exp < now-skew:
		return bad("expired")
	case std.Iat == 0 || std.Iat > now+skew:
		return bad("wrong issue time")
	case std.Nbf > now+skew:
		return bad("wrong start time")
	case nonce != nil && std.Nonce != *nonce:
		return bad("wrong nonce")
	case u.Sub == "":
		return bad("no subject")
	}
	return u, nil
}

func (c *Client) key(ctx context.Context, kid string) (*ecdsa.PublicKey, error) {
	c.mu.Lock()
	keys, age := c.keys, time.Since(c.fetched)
	c.mu.Unlock() // never held during a request, so a slow answer does not block other logins

	// Hourly, so that a key ThaID withdraws stops being trusted. Unknown key IDs
	// also trigger a refresh, at most once a minute.
	if age > time.Hour || (keys[kid] == nil && age > time.Minute) {
		var set struct {
			Keys []struct{ Kid, Kty, Crv, X, Y string }
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.cfg.Issuer+"/jwks/", nil)
		if err != nil {
			return nil, err
		}
		if err := c.do(req, &set); err != nil {
			return nil, err
		}
		keys = map[string]*ecdsa.PublicKey{}
		for _, k := range set.Keys {
			x, errX := base64.RawURLEncoding.DecodeString(k.X)
			y, errY := base64.RawURLEncoding.DecodeString(k.Y)
			if k.Kty != "EC" || k.Crv != "P-256" || errX != nil || errY != nil {
				continue
			}
			pub := &ecdsa.PublicKey{Curve: elliptic.P256(), X: new(big.Int).SetBytes(x), Y: new(big.Int).SetBytes(y)}
			if _, err := pub.ECDH(); err == nil { // rejects points that are not on the curve
				keys[k.Kid] = pub
			}
		}
		c.mu.Lock()
		c.keys, c.fetched = keys, time.Now()
		c.mu.Unlock()
	}
	if k := keys[kid]; k != nil {
		return k, nil
	}
	return nil, fmt.Errorf("%w: signed with an unknown key", ErrToken)
}

// ThaID puts these next to the access token, and not always in the ID token.
var personal = []string{
	"pid", "title", "given_name", "middle_name", "family_name", "name", "title_en", "given_name_en", "middle_name_en", "family_name_en", "name_en",
	"gender", "birthdate", "address", "house_address", "smartcard_code", "date_of_issuance", "date_of_expiry", "ial",
}

func (c *Client) token(ctx context.Context, form url.Values) (*Tokens, map[string]any, error) {
	var raw json.RawMessage
	if err := c.post(ctx, "token", form, &raw); err != nil {
		return nil, nil, err
	}
	var t Tokens
	var person map[string]any
	if json.Unmarshal(raw, &t) != nil || json.Unmarshal(raw, &person) != nil {
		return nil, nil, fmt.Errorf("%w: answer is not the expected JSON", ErrHTTP)
	}
	if t.AccessToken == "" {
		return nil, nil, fmt.Errorf("%w: no access token in the answer", ErrHTTP)
	}
	maps.DeleteFunc(person, func(k string, v any) bool { return v == nil || !slices.Contains(personal, k) })
	return &t, person, nil
}

func (c *Client) endpoint(name string) string { return c.cfg.Issuer + "/api/v2/oauth2/" + name + "/" }

func (c *Client) post(ctx context.Context, name string, form url.Values, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint(name), strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	// RFC 6749 wants both halves form-encoded first. The official ThaID samples send them raw, so this does too.
	req.SetBasicAuth(c.cfg.ClientID, c.cfg.ClientSecret)
	return c.do(req, out)
}

func (c *Client) do(req *http.Request, out any) error {
	res, err := c.cfg.HTTPClient.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %w", ErrHTTP, err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return fmt.Errorf("%w: %w", ErrHTTP, err)
	}
	if res.StatusCode != http.StatusOK {
		var e struct {
			Error       string
			Description string `json:"error_description"`
		}
		_ = json.Unmarshal(body, &e)
		return fmt.Errorf("%w: status %d %s %s", ErrHTTP, res.StatusCode, e.Error, e.Description)
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("%w: answer is not the expected JSON", ErrHTTP)
	}
	return nil
}

// MaskPID hides all but the last three digits, for logs and screens.
func MaskPID(pid string) string {
	if len(pid) != 13 || strings.Trim(pid, "0123456789") != "" {
		return "x-xxxx-xxxxx-xx-x"
	}
	return "x-xxxx-xxxxx-" + pid[10:12] + "-" + pid[12:]
}

type audience []string

func (a *audience) UnmarshalJSON(b []byte) error {
	var one string
	if json.Unmarshal(b, &one) == nil {
		*a = audience{one}
		return nil
	}
	return json.Unmarshal(b, (*[]string)(a))
}

func decode(part string, out any) error {
	b, err := base64.RawURLEncoding.DecodeString(part)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, out)
}

func random() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}
