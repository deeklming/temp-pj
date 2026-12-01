package main

import (
	"fmt"
	"log"

	"temppj/golang/internal/board"
)

func run() error {
	cfg, err := board.LoadConfig()
	if err != nil {
		return err
	}
	db, err := board.Open(cfg.Database)
	if err != nil {
		return err
	}
	defer board.CloseDB(db)
	if err := board.Seed(db); err != nil {
		return err
	}
	fmt.Println("Demo database ready")
	return nil
}
func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
