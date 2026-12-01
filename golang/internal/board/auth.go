package board

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"golang.org/x/crypto/argon2"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"
	"gorm.io/gorm"
)

const cookieName = "temppj_session"
const sessionSeconds = 604800

var tokenPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)
var duplicateEmail = response{409, apiError{Code: "EMAIL_EXISTS", Fields: map[string]string{"email": "EMAIL_EXISTS"}}}

func newID() string { return uuid.NewString() }

func passwordHash(password string) string {
	salt := make([]byte, 16)
	rand.Read(salt)
	digest := argon2.IDKey([]byte(password), salt, 2, 65536, 1, 32)
	return fmt.Sprintf("$argon2id$v=19$m=65536,t=2,p=1$%s$%s",
		base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(digest))
}

func verifyPassword(password, hash string) bool {
	params, rest := strings.CutPrefix(hash, "$argon2id$v=19$m=65536,t=2,p=1$")
	if !rest {
		return false
	}
	saltPart, digestPart, ok := strings.Cut(params, "$")
	if !ok {
		return false
	}
	salt, e1 := base64.RawStdEncoding.DecodeString(saltPart)
	digest, e2 := base64.RawStdEncoding.DecodeString(digestPart)
	if e1 != nil || e2 != nil || len(salt) != 16 || len(digest) != 32 {
		return false
	}
	return subtle.ConstantTimeCompare(digest, argon2.IDKey([]byte(password), salt, 2, 65536, 1, 32)) == 1
}

func hashToken(s string) string {
	digest := sha256.Sum256([]byte(s))
	return hex.EncodeToString(digest[:])
}
func sessionToken(r *http.Request) string {
	for _, part := range strings.Split(strings.Join(r.Header.Values("Cookie"), ";"), ";") {
		if token, ok := strings.CutPrefix(trim(part), cookieName+"="); ok {
			if tokenPattern.MatchString(token) {
				return token
			}
			return ""
		}
	}
	return ""
}
func createSession(db *gorm.DB, userID string) (string, error) {
	raw := make([]byte, 32)
	rand.Read(raw)
	token := hex.EncodeToString(raw)
	row := Session{TokenHash: hashToken(token), UserID: userID, ExpiresAt: time.Now().UnixMilli() + sessionSeconds*1000}
	return token, db.Create(&row).Error
}
func (s *server) setCookie(w http.ResponseWriter, token string, age int) {
	value := fmt.Sprintf("%s=%s; Path=/; HttpOnly; SameSite=Lax; Max-Age=%d", cookieName, token, age)
	if s.secure {
		value += "; Secure"
	}
	w.Header().Set("Set-Cookie", value)
}
func (s *server) currentUser(r *http.Request) (PublicUser, error) {
	token := sessionToken(r)
	if token == "" {
		return PublicUser{}, nil
	}
	db := s.db.WithContext(r.Context())
	var row struct {
		PublicUser
		ExpiresAt int64
	}
	hash := hashToken(token)
	err := db.Table("sessions").Select("users.id, users.nickname, sessions.expires_at").
		Joins("JOIN users ON users.id = sessions.user_id").Where("token_hash = ?", hash).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return PublicUser{}, nil
	}
	if err != nil {
		return PublicUser{}, err
	}
	now := time.Now().UnixMilli()
	if row.ExpiresAt <= now {
		return PublicUser{}, db.Where("token_hash = ? AND expires_at <= ?", hash, now).Delete(&Session{}).Error
	}
	return row.PublicUser, nil
}
func userResponse(status int, user PublicUser) response {
	return response{status, map[string]PublicUser{"user": user}}
}
func (s *server) me(_ http.ResponseWriter, r *http.Request) (response, error) {
	user, err := s.currentUser(r)
	if user.ID == "" {
		return failure(401, "UNAUTHENTICATED"), err
	}
	return userResponse(200, user), err
}
func normalizedEmail(fields map[string]any) string {
	return cases.Lower(language.Und).String(trim(field(fields, "email")))
}
func (s *server) signup(w http.ResponseWriter, r *http.Request) (response, error) {
	fields := bodyFields(r)
	if errs := validateAuth(fields, true); len(errs) > 0 {
		return validation(errs), nil
	}
	db := s.db.WithContext(r.Context())
	email := normalizedEmail(fields)
	var count int64
	if err := db.Model(&User{}).Where("email = ?", email).Count(&count).Error; err != nil {
		return response{}, err
	}
	if count != 0 {
		return duplicateEmail, nil
	}
	user := User{PublicUser: PublicUser{newID(), trim(field(fields, "nickname"))}, Email: email,
		PasswordHash: passwordHash(field(fields, "password")), CreatedAt: timestamp(time.Now())}
	var token string
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&user).Error; err != nil {
			return err
		}
		var err error
		token, err = createSession(tx, user.ID)
		return err
	})
	if errors.Is(err, gorm.ErrDuplicatedKey) {
		return duplicateEmail, nil
	}
	if err != nil {
		return response{}, err
	}
	s.setCookie(w, token, sessionSeconds)
	return userResponse(201, user.PublicUser), nil
}
func (s *server) signin(w http.ResponseWriter, r *http.Request) (response, error) {
	fields := bodyFields(r)
	if errs := validateAuth(fields, false); len(errs) > 0 {
		return validation(errs), nil
	}
	db := s.db.WithContext(r.Context())
	var user User
	err := db.Where("email = ?", normalizedEmail(fields)).Take(&user).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return response{}, err
	}
	if user.ID == "" || !verifyPassword(field(fields, "password"), user.PasswordHash) {
		return failure(401, "INVALID_CREDENTIALS"), nil
	}
	token, err := createSession(db, user.ID)
	if err != nil {
		return response{}, err
	}
	s.setCookie(w, token, sessionSeconds)
	return userResponse(200, user.PublicUser), nil
}
func (s *server) signout(w http.ResponseWriter, r *http.Request) (response, error) {
	if token := sessionToken(r); token != "" {
		if err := s.db.WithContext(r.Context()).Where("token_hash = ?", hashToken(token)).Delete(&Session{}).Error; err != nil {
			return response{}, err
		}
	}
	s.setCookie(w, "", 0)
	return response{status: 204}, nil
}
