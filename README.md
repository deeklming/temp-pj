# temppj

React Router SSR로 만든 한, 영, 일 게시판과 회원 전용 실시간 채팅입니다. 공통 HTTP, WebSocket 계약을 구현해 Elysia, FastAPI, Go, NestJS 백엔드를 같은 프런트엔드에 연결할 수 있습니다.

[화면 미리보기](#화면) , [로컬 실행](#로컬-실행) , [분리 배포](#분리-배포) , [테스트](#테스트)

## 핵심 구현

- **프런트엔드와 백엔드 분리** — React Router의 loader와 action이 인증 쿠키를 중계하고, `API_URL`로 연결할 백엔드를 선택합니다. 한, 영, 일 게시글 CRUD와 인증을 공통 API로 처리합니다.
- **실시간 채팅** — WebSocket과 백엔드별 Valkey Pub/Sub 채널을 사용합니다. 송수신 시 세션을 확인하고, 발행 확인 전까지 입력을 유지합니다.
- **캐시와 장애 처리** — 언어, 페이지별 목록을 120초 캐시하고, 게시글 변경이나 외부 SQLite 쓰기를 감지하면 새 결과를 조회합니다. Valkey 장애 시 목록은 SQLite로 조회하고, API 연결 실패 시 글 작성, 수정 초안을 보존합니다.
- **인증과 권한** — Argon2id로 비밀번호를 해시하고 세션 토큰의 SHA-256 해시를 저장합니다. 7일 만료 HttpOnly 쿠키, 변경 요청의 Origin 검사, 게시글 작성자 권한 검사를 적용합니다.

## 기술 스택

| 구성 | 기술 |
| --- | --- |
| 프런트엔드 | TypeScript, React Router SSR |
| 백엔드 | (Bun / Elysia / Drizzle) ,  (Python / FastAPI / SQLModel / Alembic) ,  (Go / `net/http` / GORM), (Node.js / NestJS 12 / Express / Drizzle) |
| 데이터 및 실시간 통신 | SQLite, Valkey, WebSocket |

## ERD

### SQLite

각 백엔드는 별도의 SQLite DB에 아래 구조로 데이터를 저장합니다. 사용자 한 명은 여러 세션과 게시글을 가질 수 있으며, 각 세션과 게시글은 한 사용자에 속합니다.

```mermaid
erDiagram
    users ||--o{ sessions : "세션 발급"
    users ||--o{ posts : "게시글 작성"

    users {
        text id PK
        text email UK
        text nickname
        text password_hash "Argon2id 해시"
        text created_at "UTC ISO 8601"
    }

    sessions {
        text token_hash PK "SHA-256 세션 토큰 해시"
        text user_id FK
        int64 expires_at "Unix 밀리초"
    }

    posts {
        text id PK
        text author_id FK
        text title
        text content
        text language "ko-KR, en-US, ja-JP"
        text created_at "UTC ISO 8601"
        text updated_at "UTC ISO 8601"
    }
```

- 모든 컬럼은 `NOT NULL`입니다. `PK`는 기본키, `FK`는 외래키, `UK`는 고유키를 뜻합니다. 이메일은 고유 인덱스로 중복을 방지합니다.
- `sessions.user_id`와 `posts.author_id`는 `users.id`를 참조합니다. 사용자 삭제 시 연결된 세션과 게시글도 `ON DELETE CASCADE`로 삭제됩니다.
- 게시글 언어는 `CHECK` 제약조건으로 제한합니다. 세션의 사용자별 조회, 게시글의 최신순, 언어별 조회에 인덱스를 사용합니다.
- 세션 만료 시각은 밀리초 단위 정수로 저장합니다. 선언 타입은 Elysia, Go, NestJS에서 `INTEGER`, FastAPI에서 `BIGINT`입니다.

스키마 정의는 각 백엔드 소스에서 확인할 수 있습니다. [Elysia 모델](elysia/src/schema.ts) ,  [FastAPI 모델](fastapi/src/temppj_api/models.py) ,  [Go 초기 마이그레이션](golang/internal/board/0001.sql), [NestJS 모델](nestjs/src/database/schema.ts)

### Valkey

```mermaid
flowchart LR
    DB["SQLite 게시글"] -->|목록 조회| API["백엔드 API"]
    API <-->|GET / SET EX 120| CACHE["Valkey String ,  게시글 목록 JSON"]
    SENDER["사용자 A"] -->|WebSocket| API
    API -->|PUBLISH| CHAT["Valkey Pub/Sub ,  백엔드별 채널"]
    CHAT -->|SUBSCRIBE| API
    API -->|WebSocket| RECEIVER["사용자 B"]
```

| 구조 | 키 또는 채널 | 데이터와 수명 |
| --- | --- | --- |
| 게시글 목록 캐시 | `temppj:posts:{프로세스 UUID}:{변경 세대}:{SQLite data_version}:{언어}:{페이지}` | `items`, `page`, `pageSize`, `total`을 담은 JSON String. TTL 120초 |
| 공용 채팅 | `temppj:chat:elysia:v1`, `temppj:chat:fastapi:v1`, `temppj:chat:go:v1`, `temppj:chat:nestjs:v1` | `id`, `content`, `author`, `createdAt`을 담은 JSON 메시지를 접속 중인 구독자에게 전달. 채팅 이력은 저장하지 않음 |

글을 쓰거나 수정, 삭제하면 변경 세대를 올립니다. 외부 SQLite 연결에서 쓰기가 일어나면 `data_version`이 바뀝니다. 새 목록 키로 조회하며 이전 키는 TTL이 지나면 만료됩니다. NestJS는 UUID 앞에 `nestjs:`를 붙입니다. 언어 필터가 없을 때 Elysia, FastAPI, NestJS는 `all`, Go는 빈 문자열을 키에 사용합니다.

## 로컬 실행

프런트엔드는 `http://localhost:3000`, 기본 백엔드 상태 확인 주소는 `http://127.0.0.1:3001/api/health`입니다. 기본 포트 3001에서는 백엔드 하나만 실행합니다.

### React Router

Node.js 22 이상과 Bun 1.3.14 이상이 필요합니다. 프런트엔드는 별도 터미널에서 실행합니다.

```sh
bun install --cwd react_router --frozen-lockfile
bun run --cwd react_router dev
```

### Elysia 선택 실행

Bun 1.3.14 이상이 필요합니다. `setup`은 데모 데이터가 필요할 때 실행합니다.

```sh
cd elysia
bun install --frozen-lockfile
bun run setup
bun run dev
```

### FastAPI 선택 실행

Python 3.13과 `uv`가 필요합니다. 루트에서 다음 명령을 실행합니다.

```sh
cd fastapi
uv sync --locked
uv run --locked python -m temppj_api.setup
uv run --locked python -m temppj_api --reload
```

### Go 선택 실행

Go 1.25 이상이 필요합니다. 기본 포트에서 실행 중인 다른 백엔드를 종료한 뒤 루트에서 다음 명령을 실행합니다. `setup`은 데모 데이터가 필요할 때 실행합니다.

```sh
cd golang
go run ./cmd/setup
go run ./cmd/server
```

### NestJS 선택 실행

Node.js 24와 pnpm이 필요합니다. `setup`은 데모 데이터가 필요할 때 실행합니다.

```sh
cd nestjs
pnpm install --frozen-lockfile
pnpm run setup
pnpm run start:dev
```

서버 시작 시 SQLite 마이그레이션이 적용됩니다. 프로덕션 실행은 `nestjs/`에서 `pnpm run build` 후 `pnpm run start:prod`를 사용합니다. 가입, 로그인, 게시글 작성·수정 요청의 본문 제한은 256 KiB입니다.

인증, 게시판, 채팅 코드는 각각 `auth/`, `posts/`, `chat/`에 있고, `database/`에 SQLite 스키마와 시드가 있으며 DB 연결은 `@nestjs/drizzle`이 관리합니다. NestJS에서는 프로세스 환경변수가 루트 `.env`보다 우선합니다.

포트가 같은 백엔드로 교체하면 실행 중인 프런트엔드가 같은 주소로 요청을 보냅니다. 백엔드 주소가 바뀌면 `API_URL`을 변경하고 프런트엔드를 재시작합니다.

### 데모 데이터

각 백엔드의 setup은 데모 계정 2개와 게시글 206개를 준비합니다. 다시 실행해도 기존 데이터를 덮어쓰지 않으며, 삭제한 샘플 글은 다시 생성됩니다.

| 이메일 | 비밀번호 | 닉네임 |
| --- | --- | --- |
| demo1@example.com | `DemoPass123!` | Alex |
| demo2@example.com | `DemoPass123!` | Hana |

기본 DB는 각각 `elysia/db/board.sqlite`, `fastapi/db/board.sqlite`, `golang/db/board.sqlite`, `nestjs/db/board.sqlite`입니다. 각 DB는 계정, 글, 세션을 별도로 관리하므로 백엔드를 전환하면 해당 백엔드의 계정으로 다시 로그인합니다.

## 설정과 공통 API

각 백엔드는 루트 `.env` 또는 프로세스 환경변수로 설정할 수 있습니다. React Router는 프로세스 환경변수를 사용합니다. 예시 설정은 루트에서 확인할 수 있습니다. [.env.example](.env.example)

| 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `APP_ORIGIN` | `http://localhost:3000` | 프런트엔드 출처 |
| `API_URL` | `http://127.0.0.1:3001` | 프런트엔드에서 연결할 백엔드 주소 |
| `API_HOST` | `127.0.0.1` | 백엔드가 수신하는 인터페이스 |
| `API_PORT` | `3001` | 백엔드 포트 |
| `API_DOCS` | `0` | `1`이면 Swagger UI와 OpenAPI 명세를 제공 |
| `CHAT_SAME_ORIGIN` | `0` | `1`이면 브라우저가 프런트엔드 공개 주소의 `/api/chat`으로 접속 |
| `DATABASE_PATH` | `db/board.sqlite` | 각 백엔드 디렉터리 기준 SQLite 경로 |
| `VALKEY_URL` | 미설정 | 목록 캐시와 실시간 채팅에 사용할 Valkey 주소 |

| 메서드 | 경로 | 기능 |
| --- | --- | --- |
| GET | `/api/health` | 서버와 DB 상태 확인 |
| POST | `/api/auth/signup`, `/api/auth/signin`, `/api/auth/signout` | 가입, 로그인, 로그아웃 |
| GET | `/api/auth/me` | 현재 사용자 조회 |
| GET, POST | `/api/posts` | 목록 조회와 작성. 목록은 `language`와 `page`를 지원 |
| GET, PATCH, DELETE | `/api/posts/:id` | 상세 조회, 수정, 삭제 |
| WebSocket | `/api/chat` | 회원 전용 공용 채팅 |

변경 API를 직접 호출할 때는 `APP_ORIGIN`과 일치하는 `Origin` 헤더를 전달합니다. 기본 로컬 모드에서 브라우저의 채팅 소켓은 `API_URL`을 바탕으로 백엔드에 직접 연결합니다.

### 개발용 API 문서

Elysia, FastAPI, Go, NestJS 모두 루트 `.env`에서 `API_DOCS=1`로 설정하고 백엔드를 다시 시작하면 [Swagger UI](http://127.0.0.1:3001/docs)와 [OpenAPI JSON](http://127.0.0.1:3001/openapi.json)을 제공합니다. FastAPI에서는 [ReDoc](http://127.0.0.1:3001/redoc)도 열립니다. UI의 외부 리소스에 접속할 수 없는 환경에서도 JSON 명세를 받을 수 있습니다.

Swagger UI에서 로그인이나 게시글 변경을 직접 시험할 때는 백엔드만 실행하는 로컬 세션에서 `APP_ORIGIN=http://127.0.0.1:3001`로 설정하고 같은 주소로 문서를 엽니다. 로그인 성공 후 브라우저가 받은 `temppj_session` 쿠키로 `GET /api/auth/me`를 호출할 수 있습니다. 프런트엔드와 다시 연동할 때는 프런트엔드 주소로 `APP_ORIGIN`을 되돌립니다.

WebSocket 채팅은 별도 인터페이스입니다. 브라우저의 WebSocket 클라이언트에서 `/api/chat`에 연결하며, 채팅 인증과 출처 검사는 위의 공통 API 설명을 따릅니다. `CHAT_SAME_ORIGIN=1`로 설정하면 공개 프록시가 이 경로의 WebSocket 업그레이드 요청을 백엔드로 전달해야 합니다.

채팅을 사용하려면 `VALKEY_URL`에 실행 중인 Valkey 주소를 설정합니다. 채팅 메시지는 같은 백엔드에 접속한 사용자에게 전달됩니다. Valkey가 없거나 연결이 끊기면 게시판 목록은 SQLite에서 조회할 수 있습니다. 화면에는 최근 100개 채팅 메시지까지 표시합니다.

## 백엔드 서버 로그

Elysia, FastAPI, Go, NestJS는 로그를 UTF-8 JSON 한 줄씩 표준 출력(`stdout`)으로 내보냅니다. 컨테이너에서는 런타임 로그를 읽고 각 애플리케이션 로그 줄을 JSON으로 파싱하면 수집기를 바꿔도 같은 필드를 사용할 수 있습니다.

공통 필드는 `time`(UTC RFC 3339), `level`, `service`, `event`, `msg`입니다. `event`가 `http.request`인 로그에는 `method`, `path`, 정수 `status`, 정수 `duration_ms`가 포함됩니다. `path`에는 쿼리 문자열이 포함되지 않습니다. 일별 파일 복사본이 필요하면 서버 환경 변수에 `LOG_TO_FILE=1`을 설정합니다.

## 테스트

각 디렉터리에서 의존성을 설치한 뒤 테스트를 실행합니다.

| 위치 | 실행 |
| --- | --- |
| `react_router/` | `bun run test` |
| `elysia/` | `bun run test` |
| `fastapi/` | `uv run --locked pytest` |
| `golang/` | `go test ./...` |
| `nestjs/` | `pnpm run test`, `pnpm run test:e2e` |

React Router를 실제 백엔드에 연결해 검사하려면 임시 SQLite로 백엔드 하나를 실행한 뒤 `TEST_API_URL`을 해당 주소로 설정합니다. 테스트가 계정을 만들고 게시글을 작성, 수정, 삭제합니다. 백엔드에서 기본값과 다른 `APP_ORIGIN`을 쓰면 테스트 프로세스에도 동일하게 지정합니다.

Valkey가 포함된 백엔드 테스트에는 테스트용 Valkey 주소를 지정합니다. Elysia와 FastAPI는 `VALKEY_URL`, Go와 NestJS는 `TEST_VALKEY_URL`을 읽습니다.

## 화면

![한국어 랜딩 페이지](preview1.png)
![한국어 게시판 화면](preview2.png)
![영어 다크모드 게시판 화면](preview3.png)
![영어 다크모드 게시글 상세](preview4.png)
![일본어 로그인 화면](preview5.png)
![일본어 채팅 화면](preview6.png)
