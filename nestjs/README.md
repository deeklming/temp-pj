# temppj NestJS

React Router SSR 게시판의 독립 백엔드입니다. NestJS 12, Express, Drizzle ORM, SQLite를 사용합니다. 목록 캐시와 공용 채팅에는 Valkey가 필요합니다.

`src/`는 인증(`auth/`), 게시판(`posts/`), 채팅(`chat/`)으로 나뉩니다. `database/`에는 SQLite 스키마와 시드가 있고, 서버 연결은 `@nestjs/drizzle`이 관리합니다.

## 실행

Node.js 24와 pnpm이 필요합니다. 아래 명령은 `nestjs/`에서 실행합니다.

```sh
pnpm install --frozen-lockfile
pnpm run setup
pnpm run start:dev
```

`setup`은 선택 사항입니다. 데모 계정 2개와 게시글 206개를 추가합니다. 서버 시작 시에도 마이그레이션을 적용합니다. 프로덕션에서는 `pnpm run build` 후 `pnpm run start:prod`를 사용합니다.

기본 주소는 `http://127.0.0.1:3001`, 상태 확인 경로는 `/api/health`입니다. React Router의 기본 백엔드 주소이므로 포트가 비어 있으면 NestJS를 실행하는 것만으로 연결됩니다. 다른 주소에서는 프런트엔드의 `API_URL`을 설정한 다음 재시작합니다.

| 환경변수 | 기본값 |
| --- | --- |
| `API_HOST` | `127.0.0.1` |
| `API_PORT` | `3001` |
| `APP_ORIGIN` | `http://localhost:3000` |
| `DATABASE_PATH` | `db/board.sqlite` |
| `VALKEY_URL` | 미설정 |

프로세스 환경변수는 루트 `.env`보다 우선합니다. SQLite 상대 경로는 `nestjs/` 기준입니다. 로그는 콘솔과 `nestjs/logs/`에 기록합니다. 게시판은 Valkey 없이도 동작합니다.

HTTP 요청 본문은 최대 256 KiB입니다. `CHAT_SAME_ORIGIN=1`을 사용하는 경우 기존 공개 프록시에서 `/api/chat`의 WebSocket 업그레이드를 NestJS로 전달합니다.

백엔드를 교체하면 NestJS 쪽 계정으로 다시 로그인합니다. 기존 데모 계정 `demo1@example.com`, `demo2@example.com`의 비밀번호는 `DemoPass123!`입니다.

## 테스트

```sh
pnpm run test
pnpm run test:e2e
```

캐시와 채팅 테스트를 포함하려면 `TEST_VALKEY_URL`을 테스트 전용 Valkey 주소로 지정합니다. React Router의 실제 연동 테스트는 임시 SQLite로 NestJS를 실행하고 `react_router/`에서 `TEST_API_URL`을 서버 주소로 설정한 뒤 `bun run test`로 실행합니다.
