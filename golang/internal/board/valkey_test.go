package board

import (
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"
)

func valkeyTestURL(t *testing.T) string {
	t.Helper()
	url := os.Getenv("TEST_VALKEY_URL")
	if url == "" {
		t.Skip("set TEST_VALKEY_URL to run Valkey integration tests")
	}
	return url
}

func TestValkeyCache(t *testing.T) {
	valkeyURL := valkeyTestURL(t)
	path := filepath.Join(t.TempDir(), "board.sqlite")
	db := testDB(t, path)
	h := testHandler(t, db, valkeyURL)
	list := func(want string) *httptest.ResponseRecorder {
		t.Helper()
		w := call(t, h, "GET", "/api/posts?language=en-US", "", "", "", 200)
		if got := w.Header().Get("X-Cache"); got != want {
			t.Fatalf("cache=%s want %s", got, want)
		}
		return w
	}
	list("MISS")
	list("HIT")
	alice := signup(t, h, "Alice")
	call(t, h, "POST", "/api/posts", `{"title":"First","content":"body","language":"en-US"}`, testOrigin, alice, 201)
	list("MISS")
	list("HIT")
	external := testDB(t, path)
	marker := "external-" + newID()
	if err := external.Exec("UPDATE posts SET title = ?", marker).Error; err != nil {
		t.Fatal(err)
	}
	if w := list("MISS"); !strings.Contains(w.Body.String(), marker) {
		t.Fatal(w.Body)
	}
	client, err := OpenValkey(valkeyURL)
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	ctx := t.Context()
	keys, _, err := client.Scan(ctx, 0, "temppj:posts:*", 1000).Result()
	if err != nil {
		t.Fatal(err)
	}
	// Find this test's entry by payload, since the cache namespace is per process.
	for _, key := range keys {
		value, err := client.Get(ctx, key).Result()
		if err != nil || !strings.Contains(value, marker) {
			continue
		}
		ttl, err := client.TTL(ctx, key).Result()
		if err != nil || ttl <= 0 || ttl > 120*time.Second {
			t.Fatalf("TTL=%s: %v", ttl, err)
		}
		return
	}
	t.Fatal("cache entry missing")
}

func TestValkeyChat(t *testing.T) {
	valkeyURL := valkeyTestURL(t)
	h := testHandler(t, testDB(t, ":memory:"), valkeyURL)
	server := httptest.NewServer(h)
	defer server.Close()
	dial := func(cookie, origin string) (*websocket.Conn, *http.Response, error) {
		return websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/api/chat", http.Header{"Origin": {origin}, "Cookie": {cookie}})
	}
	auth := signup(t, h, "Alice")
	for _, tc := range []struct {
		cookie, origin string
		status         int
	}{{"", testOrigin, 401}, {auth, "https://other.example", 403}} {
		conn, res, err := dial(tc.cookie, tc.origin)
		if conn != nil {
			conn.Close()
		}
		if res != nil {
			res.Body.Close()
		}
		if err == nil || res == nil || res.StatusCode != tc.status {
			t.Fatalf("handshake: %v %v", res, err)
		}
	}
	conn, _, err := dial(auth, "http://127.0.0.1:3000")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	event := func(want string) chatEvent {
		t.Helper()
		var msg chatEvent
		if err := conn.ReadJSON(&msg); err != nil || msg.Type != want {
			t.Fatalf("%+v, want %s: %v", msg, want, err)
		}
		return msg
	}
	event("ready")
	if err := conn.WriteJSON(map[string]string{"content": " "}); err != nil {
		t.Fatal(err)
	}
	if msg := event("error"); msg.Code != "CHAT_LENGTH" {
		t.Fatal(msg)
	}
	if err := conn.WriteJSON(map[string]string{"content": "안녕"}); err != nil {
		t.Fatal(err)
	}
	event("sent")
	if msg := event("message").Message; msg == nil || msg.Author.Nickname != "Alice" || msg.Content != "안녕" {
		t.Fatal(msg)
	}
	call(t, h, "POST", "/api/auth/signout", "", testOrigin, auth, 204)
	if err := conn.WriteJSON(map[string]string{"content": "revoked"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := conn.ReadMessage(); !websocket.IsCloseError(err, 1008) {
		t.Fatalf("expected 1008: %v", err)
	}
}

func TestValkeyUnavailable(t *testing.T) {
	// Use a cancelled client so this test neither depends on another process
	// nor uses a port that could happen to be occupied.
	v, err := OpenValkey("redis://127.0.0.1:6379")
	if err != nil {
		t.Fatal(err)
	}
	v.Close()
	db := testDB(t, ":memory:")
	h, err := NewHandler(context.Background(), db, v, testOrigin, slog.New(slog.NewTextHandler(io.Discard, nil)), false)
	if err != nil {
		t.Fatal(err)
	}
	auth := signup(t, h, "Alice")
	if w := call(t, h, "GET", "/api/posts", "", "", "", 200); w.Header().Get("X-Cache") != "BYPASS" {
		t.Fatal(w.Header())
	}
	r := httptest.NewRequest("GET", "/api/chat", nil)
	r.Header.Set("Origin", testOrigin)
	r.Header.Set("Cookie", auth)
	r.Header.Set("Connection", "Upgrade")
	r.Header.Set("Upgrade", "websocket")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 503 {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
}

func TestValkeyConnectionLossAndRecovery(t *testing.T) {
	v, err := OpenValkey(valkeyTestURL(t))
	if err != nil {
		t.Fatal(err)
	}
	opts := *v.Options()
	v.Close()
	baseDial := redis.NewDialer(&opts)
	var mu sync.Mutex
	var offline bool
	var connections []net.Conn
	opts.Dialer = func(ctx context.Context, network, addr string) (net.Conn, error) {
		mu.Lock()
		defer mu.Unlock()
		if offline {
			return nil, net.ErrClosed
		}
		conn, err := baseDial(ctx, network, addr)
		if err == nil {
			connections = append(connections, conn)
		}
		return conn, err
	}
	client := redis.NewClient(&opts)
	defer client.Close()
	h, err := NewHandler(t.Context(), testDB(t, ":memory:"), client, testOrigin, slog.New(slog.NewTextHandler(io.Discard, nil)), false)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	defer srv.Close()
	cookie := signup(t, h, "Alice")
	dial := func() (*websocket.Conn, *http.Response, error) {
		return websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http")+"/api/chat",
			http.Header{"Origin": {testOrigin}, "Cookie": {cookie}})
	}
	requireReady := func() *websocket.Conn {
		t.Helper()
		ws, _, err := dial()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { ws.Close() })
		ws.SetReadDeadline(time.Now().Add(5 * time.Second))
		var event chatEvent
		if err := ws.ReadJSON(&event); err != nil || event.Type != "ready" {
			t.Fatalf("ready: %+v %v", event, err)
		}
		return ws
	}
	first := requireReady()
	mu.Lock()
	offline = true
	for _, conn := range connections {
		conn.Close()
	}
	mu.Unlock()
	if _, _, err := first.ReadMessage(); !websocket.IsCloseError(err, 1013) {
		t.Fatalf("expected 1013: %v", err)
	}
	if w := call(t, h, "GET", "/api/posts", "", "", "", 200); w.Header().Get("X-Cache") != "BYPASS" {
		t.Fatal(w.Header())
	}
	_, res, err := dial()
	if res != nil {
		res.Body.Close()
	}
	if err == nil || res == nil || res.StatusCode != 503 {
		t.Fatalf("expected 503: %v %v", res, err)
	}
	mu.Lock()
	offline = false
	mu.Unlock()
	requireReady().Close()
}
