# POKÉDEX 포켓몬고

Cloudflare Pages로 제공하는 한국어 포켓몬 도감입니다. 포켓몬 폼과 이미지, 포켓몬 GO 능력치와 기술, 본가 기술 및 기타 폼 데이터를 관리자 센터에서 관리합니다.

## 데이터 저장

- `POKEDEX_ADMIN` KV에 공유 관리자 데이터와 공개 도감 데이터를 저장합니다.
- Cloudflare D1은 기존 데이터와 마이그레이션 호환을 위해 설정에 남아 있습니다.
- 관리자 저장소 데이터 내보내기는 `.wrangler/` 아래에만 두며, 이 디렉터리는 Git에서 제외됩니다.
- 무료 KV에도 일일 읽기·쓰기 한도가 있습니다. 한도를 넘으면 초기화될 때까지 쓰기가 제한될 수 있습니다.
- 포켓몬별 `/share/pokemon/{id}` 주소는 Open Graph 미리보기와 도감 스타일 공유 페이지를 제공합니다.
- 상세창에서 링크를 공유하거나, 기본색/이로치 이미지와 도감 정보를 담은 PNG 공유 카드를 만들어 SNS로 보낼 수 있습니다.

## 비밀값

관리자 로그인용 `ADMIN_PASSWORD`, 세션 서명용 `AUTH_SECRET`은 Cloudflare Worker Secret으로 저장합니다. 소스 코드, `wrangler.toml`, HTML/JavaScript 또는 GitHub 공개 파일에 넣지 마세요.

```bash
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put AUTH_SECRET
```

GitHub 계정 아이디와 비밀번호도 저장소에 올리지 않습니다. GitHub 계정은 계정 설정에서 패스키 또는 2단계 인증으로 보호하세요.

## GitHub Actions 배포 설정

GitHub 저장소의 **Settings → Secrets and variables → Actions → New repository secret**에서 아래 두 항목을 추가해야 합니다. GitHub는 Actions Secret을 암호화해 저장합니다.

- `CLOUDFLARE_API_TOKEN`: 해당 Cloudflare 계정의 Worker와 Pages 배포에 필요한 최소 권한으로 만든 토큰
- `CLOUDFLARE_ACCOUNT_ID`: 배포 대상 Cloudflare 계정 ID

값을 코드나 채팅에 붙여넣지 마세요. Pages는 연결된 GitHub 브랜치에서 배포됩니다. Worker 배포는 두 Secret을 등록한 뒤 Actions의 **Deploy Pokedex → Run workflow**를 실행하세요. 관리자 비밀번호와 세션 키는 GitHub Actions에 전달하지 않고 Cloudflare Worker Secret에만 둡니다.

## 로컬 개발

```bash
npm install
npx wrangler dev
```

사이트 정적 파일은 `public/`, Worker API는 `worker/`, Cloudflare 설정은 `wrangler.toml`에 있습니다.
