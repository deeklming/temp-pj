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

func run() error {
	cfg, err := board.LoadConfig()
	if err != nil {
		return err
	}
	dir := filepath.Join(cfg.Root, "logs")
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	daily := &dailyLog{dir: dir}
	defer daily.close()
	logger := slog.New(slog.NewJSONHandler(logOutput{daily}, nil))
	db, err := board.Open(cfg.Database)
	if err != nil {
		return err
	}
	defer board.CloseDB(db)
	valkey, err := board.OpenValkey(cfg.ValkeyURL)
	if err != nil {
		return err
	}
	if valkey != nil {
		defer valkey.Close()
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	handler, err := board.NewHandler(ctx, db, valkey, cfg.Origin, logger)
	if err != nil {
		return err
	}
	var active sync.WaitGroup
	srv := &http.Server{ReadHeaderTimeout: 5 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		active.Add(1)
		defer active.Done()
		handler.ServeHTTP(w, r)
	})}
	listener, err := net.Listen("tcp", net.JoinHostPort(cfg.Host, strconv.Itoa(cfg.Port)))
	if err != nil {
		return err
	}
	logger.Info("Server listening", "address", listener.Addr().String())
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
		return errors.Join(serveErr, err)
	}
	active.Wait()
	return serveErr
}

type logOutput struct{ daily *dailyLog }

func (l logOutput) Write(p []byte) (int, error) {
	n, err := os.Stdout.Write(p)
	if _, fileErr := l.daily.Write(p); fileErr != nil {
		log.Print(fileErr)
	}
	return n, err
}
func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
