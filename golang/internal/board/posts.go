package board

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

const pageSize = 12

var pagePattern = regexp.MustCompile(`^[1-9][0-9]*$`)

type postList struct {
	Items    []Post `json:"items"`
	Page     int64  `json:"page"`
	PageSize int    `json:"pageSize"`
	Total    int64  `json:"total"`
}
type postRow struct {
	Post     `gorm:"embedded"`
	Nickname string
}

func (row postRow) public() Post {
	row.Author = PublicUser{row.AuthorID, row.Nickname}
	return row.Post
}
func postQuery(db *gorm.DB, columns string) *gorm.DB {
	return db.Table("posts").Select(columns + ", users.nickname").Joins("JOIN users ON users.id = posts.author_id")
}
func getPost(db *gorm.DB, id string) (Post, error) {
	var row postRow
	err := postQuery(db, "posts.*").Where("posts.id = ?", id).Take(&row).Error
	return row.public(), err
}
func postResponse(status int, post Post, err error) (response, error) {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return failure(404, "POST_NOT_FOUND"), nil
	}
	return response{status, post}, err
}
func (s *server) detail(_ http.ResponseWriter, r *http.Request) (response, error) {
	post, err := getPost(s.db.WithContext(r.Context()), r.PathValue("id"))
	return postResponse(200, post, err)
}
func (s *server) list(w http.ResponseWriter, r *http.Request) (response, error) {
	query := r.URL.Query()
	language := query.Get("language")
	if language != "" && !isLanguage(language) {
		return validation(map[string]string{"language": "LANGUAGE_INVALID"}), nil
	}
	page := int64(1)
	if query.Has("page") {
		raw := query.Get("page")
		value, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || !pagePattern.MatchString(raw) || value > 9007199254740991/pageSize {
			return validation(map[string]string{"page": "PAGE_INVALID"}), nil
		}
		page = value
	}
	db := s.db.WithContext(r.Context())
	result := postList{Items: []Post{}, Page: page, PageSize: pageSize}
	w.Header().Set("X-Cache", "BYPASS")
	var key string
	if s.valkey != nil {
		generation := s.generation.Load()
		var version uint64
		if err := db.Raw("PRAGMA data_version").Scan(&version).Error; err != nil {
			return response{}, err
		}
		cacheKey := fmt.Sprintf("%s:%d:%d:%s:%d", s.cachePrefix, generation, version, language, page)
		raw, err := s.valkey.Get(r.Context(), cacheKey).Bytes()
		switch {
		case err == nil:
			var cached postList
			if json.Unmarshal(raw, &cached) == nil && cached.Items != nil {
				w.Header().Set("X-Cache", "HIT")
				return response{200, cached}, nil
			}
			key = cacheKey
			w.Header().Set("X-Cache", "MISS")
		case errors.Is(err, redis.Nil):
			key = cacheKey
			w.Header().Set("X-Cache", "MISS")
		default:
			s.log.Warn("Valkey read failed; reading list from SQLite", "event", "app.log")
		}
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		count := tx.Model(&Post{})
		rows := postQuery(tx, "posts.id, posts.author_id, posts.title, posts.language, posts.created_at, posts.updated_at")
		if language != "" {
			count = count.Where("language = ?", language)
			rows = rows.Where("posts.language = ?", language)
		}
		if err := count.Count(&result.Total).Error; err != nil {
			return err
		}
		offset := (page - 1) * pageSize
		if offset >= result.Total {
			return nil
		}
		var data []postRow
		if err := rows.Order("posts.created_at DESC, posts.id DESC").Limit(pageSize).Offset(int(offset)).Scan(&data).Error; err != nil {
			return err
		}
		for _, row := range data {
			result.Items = append(result.Items, row.public())
		}
		return nil
	})
	if err != nil {
		return response{}, err
	}
	if key != "" {
		raw, err := json.Marshal(result)
		if err != nil {
			return response{}, err
		}
		if err := s.valkey.Set(r.Context(), key, raw, 120*time.Second).Err(); err != nil {
			s.log.Warn("Valkey write failed; list served from SQLite", "event", "app.log")
		}
	}
	return response{200, result}, nil
}

func (s *server) createPost(_ http.ResponseWriter, r *http.Request) (response, error) {
	return s.mutatePost(r, http.MethodPost)
}
func (s *server) updatePost(_ http.ResponseWriter, r *http.Request) (response, error) {
	return s.mutatePost(r, http.MethodPatch)
}
func (s *server) deletePost(_ http.ResponseWriter, r *http.Request) (response, error) {
	return s.mutatePost(r, http.MethodDelete)
}
func (s *server) mutatePost(r *http.Request, method string) (response, error) {
	fields := bodyFields(r)
	user, err := s.currentUser(r)
	if err != nil {
		return response{}, err
	}
	if user.ID == "" {
		return failure(401, "UNAUTHENTICATED"), nil
	}
	db := s.db.WithContext(r.Context())
	var result response
	var changed bool
	err = db.Transaction(func(tx *gorm.DB) error {
		now := timestamp(time.Now())
		post := Post{ID: newID(), AuthorID: user.ID, Author: user, CreatedAt: now, UpdatedAt: now}
		status := 201
		if method != http.MethodPost {
			existing, err := getPost(tx, r.PathValue("id"))
			if err != nil {
				result, err = postResponse(200, existing, err)
				return err
			}
			if existing.AuthorID != user.ID {
				result = failure(403, "FORBIDDEN")
				return nil
			}
			post = existing
			post.UpdatedAt = now
			status = 200
		}
		if method == http.MethodDelete {
			result = response{status: 204}
			changed = true
			return tx.Delete(&post).Error
		}
		if errs := validatePost(fields); len(errs) > 0 {
			result = validation(errs)
			return nil
		}
		content := field(fields, "content")
		post.Title = trim(field(fields, "title"))
		post.Content = &content
		post.Language = field(fields, "language")
		result = response{status, post}
		changed = true
		if method == http.MethodPost {
			return tx.Create(&post).Error
		}
		return tx.Model(&post).Select("title", "content", "language", "updated_at").Updates(&post).Error
	})
	if err == nil && changed {
		s.generation.Add(1)
	}
	return result, err
}
