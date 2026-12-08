package main

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestServerStartupFailure(t *testing.T) {
	if os.Getenv("TEST_GO_SERVER_STARTUP") == "1" {
		main()
		return
	}
	for _, mode := range []string{"stdout", "daily file", "unavailable file"} {
		t.Run(mode, func(t *testing.T) {
			root := t.TempDir()
			logPath := filepath.Join(root, "logs")
			fileFlag := "1"
			if mode == "stdout" {
				fileFlag = "0"
			}
			if mode == "unavailable file" {
				if err := os.WriteFile(logPath, nil, 0600); err != nil {
					t.Fatal(err)
				}
			}
			executable, err := os.Executable()
			if err != nil {
				t.Fatal(err)
			}
			cmd := exec.Command(executable, "-test.run=^TestServerStartupFailure$")
			cmd.Dir = root
			cmd.Env = append(os.Environ(), "TEST_GO_SERVER_STARTUP=1", "LOG_TO_FILE="+fileFlag,
				"DATABASE_PATH=:memory:", "API_PORT=0", "VALKEY_URL=example://username:credential-secret@[")
			var stderr strings.Builder
			cmd.Stderr = &stderr
			output, err := cmd.Output()
			var exitErr *exec.ExitError
			if !errors.As(err, &exitErr) || exitErr.ExitCode() != 1 || stderr.Len() != 0 {
				t.Fatalf("exit error %v, stderr %q", err, stderr.String())
			}
			lines := strings.Split(strings.TrimSuffix(string(output), "\n"), "\n")
			wantLines := 1
			if mode == "unavailable file" {
				wantLines++
			}
			if len(lines) != wantLines || strings.Contains(string(output), "credential-secret") {
				t.Fatalf("unexpected output %q", output)
			}
			for i, line := range lines {
				var entry map[string]string
				if err := json.Unmarshal([]byte(line), &entry); err != nil {
					t.Fatal(err)
				}
				_, timeErr := time.Parse(time.RFC3339, entry["time"])
				if timeErr != nil || !strings.HasSuffix(entry["time"], "Z") || entry["service"] != "go" || entry["msg"] == "" {
					t.Fatalf("unexpected log record %s", line)
				}
				if i == 0 && (entry["event"] != "server.start_failed" || entry["level"] != "ERROR") ||
					i == 1 && (entry["event"] != "app.log" || entry["level"] != "WARN") {
					t.Fatalf("unexpected log record %s", line)
				}
			}
			switch mode {
			case "stdout":
				if _, err := os.Stat(logPath); !os.IsNotExist(err) {
					t.Fatalf("expected no log directory, got %v", err)
				}
			case "daily file":
				entries, err := os.ReadDir(logPath)
				if err != nil || len(entries) != 1 {
					t.Fatalf("expected one daily log file, got %v, %v", entries, err)
				}
				fileLog, err := os.ReadFile(filepath.Join(logPath, entries[0].Name()))
				if err != nil || string(fileLog) != string(output) {
					t.Fatalf("file log %q differs from stdout %q, %v", fileLog, output, err)
				}
			}
		})
	}
}
