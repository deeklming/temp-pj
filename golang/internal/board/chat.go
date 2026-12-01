package board

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"
)

const chatChannel = "temppj:chat:public:v1"

type chatMessage struct {
	ID        string     `json:"id"`
	Content   string     `json:"content"`
	Author    PublicUser `json:"author"`
	CreatedAt string     `json:"createdAt"`
}
type chatEvent struct {
	Type    string       `json:"type"`
	Message *chatMessage `json:"message,omitempty"`
	Code    string       `json:"code,omitempty"`
}

func validChat(content string) bool { return length(content) <= 1000 && trim(content) != "" }
func (m chatMessage) valid() bool {
	_, err := time.Parse(time.RFC3339Nano, m.CreatedAt)
	return err == nil && validChat(m.Content) && m.ID != "" && length(m.ID) <= 128 &&
		m.Author.ID != "" && length(m.Author.ID) <= 128 && length(m.Author.Nickname) >= 2 && length(m.Author.Nickname) <= 30
}

func (s *server) chat(w http.ResponseWriter, r *http.Request) (response, error) {
	start := time.Now()
	if !websocket.IsWebSocketUpgrade(r) {
		return failure(404, "NOT_FOUND"), nil
	}
	if !s.chatOrigins[r.Header.Get("Origin")] {
		return failure(403, "ORIGIN_FORBIDDEN"), nil
	}
	user, err := s.currentUser(r)
	if err != nil {
		return response{}, err
	}
	if user.ID == "" {
		return failure(401, "UNAUTHENTICATED"), nil
	}
	if s.valkey == nil {
		return failure(503, "CHAT_UNAVAILABLE"), nil
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	stop := context.AfterFunc(s.shutdown, cancel)
	defer stop()
	sub := s.valkey.Subscribe(ctx, chatChannel)
	defer sub.Close()
	if _, err := sub.ReceiveTimeout(ctx, 500*time.Millisecond); err != nil {
		return failure(503, "CHAT_UNAVAILABLE"), nil
	}

	failStatus := 400
	upgrader := websocket.Upgrader{
		CheckOrigin: func(*http.Request) bool { return true }, // Origin was checked before subscribing.
		Error:       func(_ http.ResponseWriter, _ *http.Request, status int, _ error) { failStatus = status },
	}
	conn, err := upgrader.Upgrade(w, r, http.Header{"Cache-Control": []string{"no-store"}})
	if err != nil {
		return failure(failStatus, "VALIDATION"), nil
	}
	s.logRequest(r, start, http.StatusSwitchingProtocols)
	defer conn.Close()
	conn.SetReadLimit(16384)
	write := func(event chatEvent) error {
		conn.SetWriteDeadline(time.Now().Add(time.Second))
		return conn.WriteJSON(event)
	}
	closeSocket := func(code int, reason string) {
		_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(code, reason), time.Now().Add(time.Second))
	}
	upgraded := response{status: 101}
	if write(chatEvent{Type: "ready"}) != nil {
		return upgraded, nil
	}
	inputs := make(chan []byte)
	clientDone := make(chan struct{})
	go func() {
		defer close(clientDone)
		for {
			frame, input, err := conn.ReadMessage()
			if err != nil {
				return
			}
			if frame != websocket.TextMessage {
				input = nil
			}
			select {
			case inputs <- input:
			case <-ctx.Done():
				return
			}
		}
	}()
	messages := make(chan string, 16)
	pubsubDone := make(chan struct{})
	go func() {
		defer close(pubsubDone)
		for {
			msg, err := sub.ReceiveMessage(ctx)
			if err != nil {
				return
			}
			select {
			case messages <- msg.Payload:
			case <-ctx.Done():
				return
			}
		}
	}()
	defer func() {
		cancel()
		conn.Close()
		sub.Close()
		<-clientDone
		<-pubsubDone
	}()
	for {
		var event chatEvent
		select {
		case <-ctx.Done():
			closeSocket(websocket.CloseGoingAway, "")
			return upgraded, nil
		case <-clientDone:
			return upgraded, nil
		case <-pubsubDone:
			closeSocket(websocket.CloseTryAgainLater, "CHAT_UNAVAILABLE")
			return upgraded, nil
		case payload := <-messages:
			var message chatMessage
			if json.Unmarshal([]byte(payload), &message) != nil || !message.valid() {
				continue
			}
			user, err := s.currentUser(r)
			if err != nil || user.ID == "" {
				closeSocket(websocket.ClosePolicyViolation, "UNAUTHENTICATED")
				return upgraded, nil
			}
			event = chatEvent{Type: "message", Message: &message}
		case input := <-inputs:
			user, err := s.currentUser(r)
			if err != nil || user.ID == "" {
				closeSocket(websocket.ClosePolicyViolation, "UNAUTHENTICATED")
				return upgraded, nil
			}
			var fields map[string]any
			if json.Unmarshal(input, &fields) != nil || !validChat(field(fields, "content")) {
				event = chatEvent{Type: "error", Code: "CHAT_LENGTH"}
				break
			}
			payload, err := json.Marshal(chatMessage{newID(), field(fields, "content"), user, timestamp(time.Now())})
			if err != nil || s.valkey.Publish(ctx, chatChannel, payload).Err() != nil {
				closeSocket(websocket.CloseTryAgainLater, "CHAT_UNAVAILABLE")
				return upgraded, nil
			}
			event = chatEvent{Type: "sent"}
		}
		if write(event) != nil {
			return upgraded, nil
		}
	}
}

func OpenValkey(raw string) (*redis.Client, error) {
	if raw == "" {
		return nil, nil
	}
	opts, err := redis.ParseURL(raw)
	if err != nil {
		return nil, err
	}
	opts.DialTimeout = 500 * time.Millisecond
	opts.ReadTimeout = 500 * time.Millisecond
	opts.WriteTimeout = 500 * time.Millisecond
	opts.MaxRetries = -1
	return redis.NewClient(opts), nil
}
