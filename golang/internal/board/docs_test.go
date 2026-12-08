package board

import (
	"encoding/json"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAPIDocs(t *testing.T) {
	db := testDB(t, ":memory:")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	for _, value := range []string{"", "0", "true", "1"} {
		t.Setenv("API_DOCS", value)
		t.Setenv("API_PORT", "3001")
		t.Setenv("DATABASE_PATH", ":memory:")
		cfg, err := LoadConfig()
		if err != nil {
			t.Fatal(err)
		}
		handler, err := NewHandler(t.Context(), db, nil, testOrigin, logger, cfg.APIDocs)
		if err != nil {
			t.Fatal(err)
		}
		if value != "1" {
			for _, path := range []string{"/docs", "/openapi.json"} {
				call(t, handler, http.MethodGet, path, "", "", "", http.StatusNotFound)
			}
			continue
		}

		ui := call(t, handler, http.MethodGet, "/docs", "", "", "", http.StatusOK)
		for _, marker := range []string{"SwaggerUIBundle", "/openapi.json", "swagger-ui-dist@"} {
			if !strings.Contains(ui.Body.String(), marker) {
				t.Errorf("Swagger UI is missing %q", marker)
			}
		}
		response := call(t, handler, http.MethodGet, "/openapi.json", "", "", "", http.StatusOK)
		if response.Header().Get("Content-Type") != "application/json" {
			t.Errorf("OpenAPI has unexpected content type %q", response.Header().Get("Content-Type"))
		}
		var spec struct {
			OpenAPI string                                `json:"openapi"`
			Paths   map[string]map[string]json.RawMessage `json:"paths"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &spec); err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(spec.OpenAPI, "3.") {
			t.Errorf("expected OpenAPI 3, got %q", spec.OpenAPI)
		}
		documented := map[string]bool{}
		for path, item := range spec.Paths {
			for method := range item {
				if method != "parameters" {
					documented[strings.ToUpper(method)+" "+path] = true
				}
			}
		}
		registered := map[string]bool{}
		for _, path := range []string{
			"/api/health", "/api/auth/signup", "/api/auth/signin", "/api/auth/signout",
			"/api/auth/me", "/api/posts", "/api/posts/example",
		} {
			for _, method := range []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE"} {
				request := httptest.NewRequest(method, path, nil)
				handler.ServeHTTP(httptest.NewRecorder(), request)
				if request.Pattern != "" {
					registered[request.Pattern] = true
				}
			}
		}
		if len(registered) != 10 || !maps.Equal(documented, registered) {
			t.Errorf("documented operations %v differ from actual routes %v", documented, registered)
		}
	}
}
