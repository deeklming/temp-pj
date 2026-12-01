package board

import (
	"regexp"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

func trim(s string) string {
	return strings.Trim(s, "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
}
func field(m map[string]any, key string) string {
	s, _ := m[key].(string)
	return s
}
func isLanguage(s string) bool { return s == "ko-KR" || s == "en-US" || s == "ja-JP" }
func length(s string) int      { return utf8.RuneCountInString(s) }

var emailPattern = regexp.MustCompile(`^[^@]+@[^@]+\.[^@]+$`)

func validateAuth(m map[string]any, signup bool) map[string]string {
	errs := map[string]string{}
	email := trim(field(m, "email"))
	if len(utf16.Encode([]rune(email))) > 254 || !emailPattern.MatchString(email) ||
		strings.IndexFunc(email, func(r rune) bool { return trim(string(r)) == "" }) >= 0 {
		errs["email"] = "EMAIL_INVALID"
	}
	if n := length(field(m, "password")); n < 8 || n > 128 {
		errs["password"] = "PASSWORD_LENGTH"
	}
	if n := length(trim(field(m, "nickname"))); signup && (n < 2 || n > 30) {
		errs["nickname"] = "NICKNAME_LENGTH"
	}
	return errs
}

func validatePost(m map[string]any) map[string]string {
	errs := map[string]string{}
	if n := length(trim(field(m, "title"))); n == 0 || n > 100 {
		errs["title"] = "TITLE_LENGTH"
	}
	if content := field(m, "content"); trim(content) == "" || length(content) > 10000 {
		errs["content"] = "CONTENT_LENGTH"
	}
	if !isLanguage(field(m, "language")) {
		errs["language"] = "LANGUAGE_INVALID"
	}
	return errs
}
