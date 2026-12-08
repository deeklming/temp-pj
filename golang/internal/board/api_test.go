package board

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

const testOrigin = "http://localhost:3000"

func TestRequestLogging(t *testing.T) {
	db := testDB(t, ":memory:")
	var logs bytes.Buffer
	h, err := NewHandler(t.Context(), db, nil, testOrigin, slog.New(slog.NewJSONHandler(&logs, nil)), false)
	if err != nil {
		t.Fatal(err)
	}
	check := func(path, wantPath string, wantStatus int) {
		t.Helper()
		logs.Reset()
		call(t, h, "GET", path+"?token=query-secret", "", "", "session=cookie-secret", wantStatus)
		line := strings.TrimSpace(logs.String())
		if strings.ContainsAny(line, "\r\n") || strings.Contains(line, "secret") {
			t.Fatalf("expected one safe request log, got %q", line)
		}
		var entry struct {
			Event      string `json:"event"`
			Method     string `json:"method"`
			Path       string `json:"path"`
			Status     int    `json:"status"`
			DurationMS *int   `json:"duration_ms"`
		}
		if err := json.Unmarshal([]byte(line), &entry); err != nil {
			t.Fatal(err)
		}
		if entry.Event != "http.request" || entry.Method != "GET" || entry.Path != wantPath ||
			entry.Status != wantStatus || entry.DurationMS == nil || *entry.DurationMS < 0 {
			t.Fatalf("unexpected request log %s", line)
		}
	}
	check("/api/health", "/api/health", 200)
	check("/missing", "/missing", 404)
	check("/api/./health", "/api/./health", http.StatusTemporaryRedirect)
	if err := CloseDB(db); err != nil {
		t.Fatal(err)
	}
	check("/api/health", "/api/health", 500)
}

func testDB(t *testing.T, path string) *gorm.DB {
	t.Helper()
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { CloseDB(db) })
	return db
}

func call(t *testing.T, h http.Handler, method, path, body, origin, cookie string, status int) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Origin", origin)
	r.Header.Set("Cookie", cookie)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != status {
		t.Fatalf("%s %s: got %d want %d: %s", method, path, w.Code, status, w.Body)
	}
	return w
}

func signup(t *testing.T, h http.Handler, name string) string {
	t.Helper()
	w := call(t, h, "POST", "/api/auth/signup", fmt.Sprintf(`{"email":%q,"nickname":%q,"password":"testpass"}`, name+"@example.com", name),
		testOrigin, "", 201)
	return strings.SplitN(w.Header().Get("Set-Cookie"), ";", 2)[0]
}

func TestAPI(t *testing.T) {
	db := testDB(t, ":memory:")
	h, err := NewHandler(t.Context(), db, nil, testOrigin, slog.New(slog.NewTextHandler(io.Discard, nil)), false)
	if err != nil {
		t.Fatal(err)
	}
	call(t, h, "POST", "/api/auth/signup", "{}", "https://other.example", "", 403)
	alice := signup(t, h, "Alice")
	bob := signup(t, h, "Bob")
	call(t, h, "POST", "/api/auth/signup", `{"email":" ALICE@example.com ","nickname":"Duplicate","password":"testpass"}`, testOrigin, "", 409)
	call(t, h, "GET", "/api/auth/me", "", "", alice, 200)
	const body = `{"title":" Example ","content":" body ","language":"ko-KR"}`
	created := call(t, h, "POST", "/api/posts", body, testOrigin, alice, 201)
	var post Post
	if err := json.Unmarshal(created.Body.Bytes(), &post); err != nil || post.ID == "" || post.Author.Nickname != "Alice" || post.Title != "Example" {
		t.Fatalf("%+v %v", post, err)
	}
	path := "/api/posts/" + post.ID
	call(t, h, "PATCH", path, body, testOrigin, bob, 403)
	call(t, h, "DELETE", path, "", testOrigin, bob, 403)
	call(t, h, "GET", path, "", "", "", 200)
	call(t, h, "PATCH", path, body, testOrigin, alice, 200)
	list := call(t, h, "GET", "/api/posts?language=ko-KR", "", "", "", 200)
	if list.Header().Get("X-Cache") != "BYPASS" || strings.Contains(list.Body.String(), `"content"`) {
		t.Fatal(list)
	}
	call(t, h, "GET", "/api/posts?page=0", "", "", "", 422)
	call(t, h, "DELETE", path, "", testOrigin, alice, 204)
	call(t, h, "GET", path, "", "", "", 404)
	call(t, h, "POST", "/api/auth/signout", "", testOrigin, bob, 204)
	call(t, h, "GET", "/api/auth/me", "", "", bob, 401)
	if err := db.Model(&Session{}).Where("token_hash = ?", hashToken(strings.TrimPrefix(alice, cookieName+"="))).Update("expires_at", time.Now().UnixMilli()-1).Error; err != nil {
		t.Fatal(err)
	}
	expired := call(t, h, "GET", "/api/auth/me", "", "", alice, 401)
	if !strings.Contains(expired.Header().Get("Set-Cookie"), "Max-Age=0") {
		t.Fatal("missing expired cookie")
	}
	var sessions int64
	if err := db.Model(&Session{}).Count(&sessions).Error; err != nil || sessions != 0 {
		t.Fatalf("sessions: %d %v", sessions, err)
	}
}

func TestSeedAndReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "db folder", "board.sqlite")
	db := testDB(t, path)
	if err := Seed(db); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&Post{}).Where("id = ?", "demo-post-1").Update("title", "Edited").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Delete(&Post{ID: "demo-post-2"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := CloseDB(db); err != nil {
		t.Fatal(err)
	}
	db = testDB(t, path)
	if err := Seed(db); err != nil {
		t.Fatal(err)
	}
	for model, want := range map[any]int64{&Post{}: 206, &User{}: 2} {
		var count int64
		if err := db.Model(model).Count(&count).Error; err != nil || count != want {
			t.Fatalf("count=%d want %d: %v", count, want, err)
		}
	}
	row, err := getPost(db, "demo-post-1")
	if err != nil || row.Title != "Edited" {
		t.Fatalf("%+v %v", row, err)
	}
	if err := db.Delete(&User{PublicUser: PublicUser{ID: "demo-user-1"}}).Error; err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := db.Model(&Post{}).Where("author_id = ?", "demo-user-1").Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("cascade: %d %v", count, err)
	}
}

func testHandler(t *testing.T, db *gorm.DB, valkeyURL string) http.Handler {
	t.Helper()
	valkey, err := OpenValkey(valkeyURL)
	if err != nil {
		t.Fatal(err)
	}
	if valkey != nil {
		t.Cleanup(func() { valkey.Close() })
	}
	h, err := NewHandler(context.Background(), db, valkey, testOrigin, slog.New(slog.NewTextHandler(io.Discard, nil)), false)
	if err != nil {
		t.Fatal(err)
	}
	return h
}
