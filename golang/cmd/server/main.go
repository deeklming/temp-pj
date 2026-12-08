package main

import (
	"context"
	"errors"
	"log"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"

	"temppj/golang/internal/board"
)

type dailyLog struct {
	mu        sync.Mutex
	dir, date string
	file      *os.File
}

func (l *dailyLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	date := time.Now().Format(time.DateOnly)
	if l.date != date {
		if err := os.MkdirAll(l.dir, 0755); err != nil {
			return 0, err
		}
		file, err := os.OpenFile(filepath.Join(l.dir, date+".log"), os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0600)
		if err != nil {
			return 0, err
		}
		if l.file != nil {
			l.file.Close()
		}
		l.file, l.date = file, date
	}
	return l.file.Write(p)
}
func (l *dailyLog) close() {
	if l.file != nil {
		l.file.Close()
	}
}

func run(cfg board.Config, logger *slog.Logger) (started bool, err error) {
	db, err := board.Open(cfg.Database)
	if err != nil {
		return false, err
	}
	defer board.CloseDB(db)
	valkey, err := board.OpenValkey(cfg.ValkeyURL)
	if err != nil {
		return false, err
	}
	if valkey != nil {
		defer valkey.Close()
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	handler, err := board.NewHandler(ctx, db, valkey, cfg.Origin, logger, cfg.APIDocs)
	if err != nil {
		return false, err
	}
	var active sync.WaitGroup
	srv := &http.Server{ReadHeaderTimeout: 5 * time.Second, ErrorLog: log.New(frameworkOutput{logger}, "", 0), Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		active.Add(1)
		defer active.Done()
		handler.ServeHTTP(w, r)
	})}
	listener, err := net.Listen("tcp", net.JoinHostPort(cfg.Host, strconv.Itoa(cfg.Port)))
	if err != nil {
		return false, err
	}
	logger.Info("Server listening", "event", "server.started", "address", listener.Addr().String())
	stopped := make(chan error, 1)
	go func() { stopped <- srv.Serve(listener) }()
	var serveErr error
	select {
	case <-ctx.Done():
	case err := <-stopped:
		if !errors.Is(err, http.ErrServerClosed) {
			serveErr = err
		}
	}
	cancel()
	timeout, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	if err := srv.Shutdown(timeout); err != nil {
		srv.Close()
		active.Wait()
		return true, errors.Join(serveErr, err)
	}
	active.Wait()
	if serveErr == nil {
		logger.Info("Server stopped", "event", "server.stopped")
	}
	return true, serveErr
}

type frameworkOutput struct{ logger *slog.Logger }

func (o frameworkOutput) Write(p []byte) (int, error) {
	o.logger.Error("HTTP server diagnostic", "event", "framework.log")
	return len(p), nil
}

func (o frameworkOutput) Printf(ctx context.Context, _ string, _ ...any) {
	o.logger.WarnContext(ctx, "Valkey diagnostic", "event", "framework.log")
}

type logOutput struct {
	daily   *dailyLog
	console *slog.Logger
	failed  bool
}

func (l *logOutput) Write(p []byte) (int, error) {
	n, err := os.Stdout.Write(p)
	if l.daily != nil && !l.failed {
		if _, fileErr := l.daily.Write(p); fileErr != nil {
			l.failed = true
			l.console.Warn("Daily log file write failed", "event", "app.log")
		}
	}
	return n, err
}

func loggingOptions() *slog.HandlerOptions {
	return &slog.HandlerOptions{ReplaceAttr: func(_ []string, a slog.Attr) slog.Attr {
		if a.Key == slog.TimeKey && a.Value.Kind() == slog.KindTime {
			a.Value = slog.TimeValue(a.Value.Time().UTC())
		}
		return a
	}}
}

func runServer() int {
	cfg, err := board.LoadConfig()
	output := &logOutput{console: slog.New(slog.NewJSONHandler(os.Stdout, loggingOptions())).With("service", "go")}
	if os.Getenv("LOG_TO_FILE") == "1" {
		output.daily = &dailyLog{dir: "logs"}
		defer output.daily.close()
	}
	logger := slog.New(slog.NewJSONHandler(output, loggingOptions())).With("service", "go")
	redis.SetLogger(frameworkOutput{logger})
	if err != nil {
		logger.Error("Server failed to start", "event", "server.start_failed")
		return 1
	}
	if started, err := run(cfg, logger); err != nil {
		if started {
			logger.Error("Server failed", "event", "framework.log")
		} else {
			logger.Error("Server failed to start", "event", "server.start_failed")
		}
		return 1
	}
	return 0
}

func main() { os.Exit(runServer()) }
