# 배포 및 보안 경계

## 공개 저장소: `macapro/pokedex-pokemon-go`

이 저장소는 공개 도감 프런트엔드와 Cloudflare Pages 배포만 담당합니다.

- `public/`: 사용자에게 제공되는 도감 화면과 정적 자산
- `functions/api/[[path]].js`: 브라우저 API 요청을 비공개 Worker로 전달하는 Pages Function
- `.github/workflows/deploy.yml`: Pages 사이트만 배포
- `.github/workflows/validate-frontend.yml`: 프런트엔드 검사

이 저장소에는 관리자 API 실행 코드, 회원 계정 API 실행 코드, D1 마이그레이션 또는 Worker 배포 설정을 두지 않습니다.

## 비공개 저장소: `macapro/-pokedex-pokemon-go-private`

비공개 저장소가 API 서버를 담당합니다.

- 관리자 로그인 및 관리자 API
- 회원 가입, 로그인, 계정 삭제 및 보유 포켓몬 동기화
- D1 데이터베이스 접근과 마이그레이션
- 관리자 KV 데이터 접근
- Worker 배포

## 비밀값 관리

다음 값은 소스 코드, 문서, 커밋에 넣지 않습니다.

- `ADMIN_PASSWORD`
- `AUTH_SECRET`
- `CLOUDFLARE_API_TOKEN`

Worker 비밀값은 Cloudflare Worker Secrets에, 배포 인증값은 해당 저장소의 GitHub Actions Secrets에 보관합니다. 설정 파일에는 비밀값 대신 바인딩 이름과 공개적으로 필요한 비밀이 아닌 설정만 둡니다.

## 변경 시 확인사항

1. 공개 Pages Function의 API 중계 주소는 비공개 Worker 주소를 가리켜야 합니다.
2. 공개 배포 workflow는 `wrangler pages deploy`만 실행해야 합니다.
3. Worker 코드, D1 스키마 및 마이그레이션 변경은 비공개 저장소에서 수행합니다.
4. 공개 저장소에서 구형 Worker 파일을 복구하거나 Worker 배포를 추가하지 않습니다.
5. 비밀값이 과거 커밋에 노출된 경우 현재 파일 삭제만으로는 충분하지 않으므로 해당 비밀값을 교체하고 Git 이력도 별도로 점검합니다.
