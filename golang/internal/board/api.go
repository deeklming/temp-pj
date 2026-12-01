package board

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

type server struct {
	db          *gorm.DB
	valkey      *redis.Client
	origin      string
	chatOrigins map[string]bool
	secure      bool
	log         *slog.Logger
	shutdown    context.Context
	cachePrefix string
	generation  atomic.Uint64
}

type response struct {
	status int
	body   any
}
type apiError struct {
	Code   string            `json:"code"`
	Fields map[string]string `json:"fieldErrors,omitempty"`
}

func failure(status int, code string) response {
	return response{status, apiError{Code: code}}
}
func validation(fields map[string]string) response {
	return response{422, apiError{Code: "VALIDATION", Fields: fields}}
}

type endpoint func(http.ResponseWriter, *http.Request) (response, error)

func NewHandler(shutdown context.Context, db *gorm.DB, valkey *redis.Client, origin string, log *slog.Logger) (http.Handler, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, errors.New("APP_ORIGIN must be an HTTP(S) origin")
	}
	s := &server{db: db, valkey: valkey, origin: origin, secure: u.Scheme == "https", log: log, shutdown: shutdown,
		chatOrigins: map[string]bool{origin: true}, cachePrefix: "temppj:posts:" + newID()}
	alias := map[string]string{"localhost": "127.0.0.1", "127.0.0.1": "localhost"}[u.Hostname()]
	if alias != "" {
		if p := u.Port(); p != "" {
			alias += ":" + p
		}
		s.chatOrigins[u.Scheme+"://"+alias] = true
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.wrap(func(_ http.ResponseWriter, r *http.Request) (response, error) {
		return response{200, map[string]string{"status": "ok"}}, pingDB(r.Context(), db)
	}))
	mux.HandleFunc("POST /api/auth/signup", s.wrap(s.signup, true))
	mux.HandleFunc("POST /api/auth/signin", s.wrap(s.signin, true))
	mux.HandleFunc("POST /api/auth/signout", s.wrap(s.signout))
	mux.HandleFunc("GET /api/auth/me", s.wrap(s.me))
	mux.HandleFunc("GET /api/posts", s.wrap(s.list))
	mux.HandleFunc("POST /api/posts", s.wrap(s.createPost, true))
	mux.HandleFunc("GET /api/posts/{id}", s.wrap(s.detail))
	mux.HandleFunc("PATCH /api/posts/{id}", s.wrap(s.updatePost, true))
	mux.HandleFunc("DELETE /api/posts/{id}", s.wrap(s.deletePost))
	mux.HandleFunc("GET /api/chat", s.wrap(s.chat))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/") && !strings.HasSuffix(r.URL.Path, "//") {
			r.URL.Path = strings.TrimSuffix(r.URL.Path, "/")
			r.URL.RawPath = strings.TrimSuffix(r.URL.RawPath, "/")
		}
		_, pattern := mux.Handler(r)
		if pattern == "" || r.Method == http.MethodHead {
			s.respond(w, r, time.Now(), failure(404, "NOT_FOUND"))
			return
		}
		mux.ServeHTTP(w, r)
	}), nil
}

func (s *server) wrap(fn endpoint, parseJSON ...bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		if len(parseJSON) > 0 && parseJSON[0] {
			fields, ok := readBody(r)
			if !ok {
				s.respond(w, r, start, validation(nil))
				return
			}
			r = r.WithContext(context.WithValue(r.Context(), bodyKey{}, fields))
		}
		w.Header().Set("Cache-Control", "no-store")
		var result response
		switch {
		case r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions && r.Header.Get("Origin") != s.origin:
			result = failure(403, "ORIGIN_FORBIDDEN")
		default:
			var err error
			result, err = fn(w, r)
			if err != nil {
				s.log.Error("API request failed", "method", r.Method, "path", r.URL.Path, "error", err)
				result = failure(500, "INTERNAL_ERROR")
			}
		}
		if result.status != 101 {
			s.respond(w, r, start, result)
		}
	}
}

func (s *server) respond(w http.ResponseWriter, r *http.Request, start time.Time, result response) {
	if result.status == 401 {
		s.setCookie(w, "", 0)
	}
	if result.body != nil {
		w.Header().Set("Content-Type", "application/json")
	}
	w.WriteHeader(result.status)
	if result.body != nil {
		_ = json.NewEncoder(w).Encode(result.body)
	}
	s.logRequest(r, start, result.status)
}

func (s *server) logRequest(r *http.Request, start time.Time, status int) {
	s.log.Info("HTTP request", "method", r.Method, "path", r.URL.Path, "status", status, "duration_ms", time.Since(start).Milliseconds())
}

type bodyKey struct{}

func bodyFields(r *http.Request) map[string]any {
	fields, _ := r.Context().Value(bodyKey{}).(map[string]any)
	return fields
}

func readBody(r *http.Request) (map[string]any, bool) {
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if mediaType != "application/json" {
		return nil, true
	}
	var value any
	decoder := json.NewDecoder(r.Body)
	if err := decoder.Decode(&value); err != nil {
		return nil, false
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		return nil, false
	}
	fields, _ := value.(map[string]any)
	return fields, true
}
