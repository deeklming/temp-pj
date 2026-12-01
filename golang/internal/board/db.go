package board

import (
	"context"
	_ "embed"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

//go:embed 0001.sql
var initialSchema string

type PublicUser struct {
	ID       string `json:"id" gorm:"primaryKey"`
	Nickname string `json:"nickname"`
}

type User struct {
	PublicUser   `gorm:"embedded"`
	Email        string
	PasswordHash string
	CreatedAt    string
}

type Session struct {
	TokenHash string `gorm:"primaryKey"`
	UserID    string
	ExpiresAt int64
}

type Post struct {
	ID        string     `gorm:"primaryKey" json:"id"`
	AuthorID  string     `json:"-"`
	Author    PublicUser `gorm:"-" json:"author"`
	Title     string     `json:"title"`
	Content   *string    `json:"content,omitempty"`
	Language  string     `json:"language"`
	CreatedAt string     `json:"createdAt"`
	UpdatedAt string     `json:"updatedAt"`
}

func timestamp(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000Z") }

func Open(path string) (*gorm.DB, error) {
	dsn := ":memory:"
	if path != ":memory:" {
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			return nil, err
		}
		u := url.URL{Scheme: "file", Path: filepath.ToSlash(path)}
		if volume := filepath.VolumeName(path); volume != "" {
			u.Path = "/" + u.Path
		}
		dsn = u.String()
	}
	dsn += "?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent), TranslateError: true})
	if err != nil {
		return nil, err
	}
	pool, err := db.DB()
	if err != nil {
		return nil, err
	}
	// PRAGMA data_version is connection-local. Keep the same SQLite connection
	// for all requests and use the cache generation for this process's writes.
	pool.SetMaxOpenConns(1)
	if err := db.Transaction(func(tx *gorm.DB) error {
		var version int
		if err := tx.Raw("PRAGMA user_version").Scan(&version).Error; err != nil {
			return err
		}
		switch version {
		case 0:
			if err := tx.Exec(initialSchema).Error; err != nil {
				return err
			}
			return tx.Exec("PRAGMA user_version = 1").Error
		case 1:
			return nil
		default:
			return fmt.Errorf("unsupported database schema version %d", version)
		}
	}); err != nil {
		pool.Close()
		return nil, err
	}
	return db, nil
}

func CloseDB(db *gorm.DB) error {
	pool, err := db.DB()
	if err != nil {
		return err
	}
	return pool.Close()
}

func pingDB(ctx context.Context, db *gorm.DB) error {
	var one int
	return db.WithContext(ctx).Raw("SELECT 1").Scan(&one).Error
}
