package board

import (
	"fmt"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var examples = []struct{ title, content, language string }{
	{"작은 시작", "오늘의 생각을 한 문장씩 기록합니다.\n작은 시작이 새로운 이야기가 됩니다.", "ko-KR"},
	{"산책의 기록", "익숙한 길에서 새로운 풍경을 만났습니다.\n당신의 하루는 어땠나요?", "ko-KR"},
	{"A small beginning", "A place to collect everyday thoughts.\nEvery story begins with a single sentence.", "en-US"},
	{"An afternoon walk", "The familiar street looked different today.\nWhat did you notice on your way home?", "en-US"},
	{"小さな始まり", "日々の思いを少しずつ書き留めます。\n一つの言葉から、新しい物語が始まります。", "ja-JP"},
	{"散歩の記録", "いつもの道で、新しい景色に出会いました。\nあなたは今日、何を見つけましたか。", "ja-JP"},
}

func Seed(db *gorm.DB) error {
	now := time.Now()
	hash := passwordHash("DemoPass123!")
	return db.Transaction(func(tx *gorm.DB) error {
		var ids []string
		for i, nickname := range []string{"Alex", "Hana"} {
			email := fmt.Sprintf("demo%d@example.com", i+1)
			user := User{PublicUser: PublicUser{fmt.Sprintf("demo-user-%d", i+1), nickname},
				Email: email, PasswordHash: hash, CreatedAt: timestamp(now)}
			if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&user).Error; err != nil {
				return err
			}
			user = User{}
			if err := tx.Where("email = ?", email).Take(&user).Error; err != nil {
				return err
			}
			ids = append(ids, user.ID)
		}
		posts := make([]Post, 0, len(examples)+200)
		for i := range cap(posts) {
			sample := examples[i%len(examples)]
			if i >= len(examples) {
				sample.title = fmt.Sprintf("%s · %03d", sample.title, i-len(examples)+1)
			}
			created := timestamp(now.Add(-time.Duration(i) * time.Hour))
			posts = append(posts, Post{
				ID: fmt.Sprintf("demo-post-%d", i+1), AuthorID: ids[i%len(ids)],
				Title: sample.title, Content: &sample.content, Language: sample.language,
				CreatedAt: created, UpdatedAt: created,
			})
		}
		return tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(posts, 100).Error
	})
}
