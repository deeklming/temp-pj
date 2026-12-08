package board

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"

	"github.com/joho/godotenv"
)

type Config struct {
	Root, Origin, Database, ValkeyURL string
	Port                              int
	Host                              string
	APIDocs                           bool
}

func LoadConfig() (Config, error) {
	root, err := os.Getwd()
	if err != nil {
		return Config{}, err
	}
	env, err := godotenv.Read(filepath.Join(root, "..", ".env"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return Config{}, err
	}
	get := func(key, def string) string {
		if value, ok := os.LookupEnv(key); ok {
			return value
		}
		if value, ok := env[key]; ok {
			return value
		}
		return def
	}
	port, err := strconv.Atoi(get("API_PORT", "3001"))
	if err != nil || port < 0 || port > 65535 {
		return Config{}, fmt.Errorf("invalid API_PORT")
	}
	database := get("DATABASE_PATH", "db/board.sqlite")
	if database == "" {
		return Config{}, errors.New("DATABASE_PATH cannot be empty")
	}
	if database != ":memory:" && !filepath.IsAbs(database) {
		database = filepath.Join(root, database)
	}
	return Config{
		Root: root, Origin: get("APP_ORIGIN", "http://localhost:3000"), Database: database,
		ValkeyURL: get("VALKEY_URL", ""), Port: port, Host: get("API_HOST", "127.0.0.1"),
		APIDocs: get("API_DOCS", "0") == "1",
	}, nil
}
