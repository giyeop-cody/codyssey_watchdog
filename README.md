# codyssey_watchdog

GitHub Actions **스케줄러 정전**을 외부에서 감시하고, 멈춘 트래커 수집을 강제 점화하는
Cloudflare Workers Cron 스크립트.

## 왜 필요한가

| 날짜 | 사건 |
|---|---|
| 2026-07-18 | GitHub 스케줄러 약 3시간 공백 (다중 스트림 도입 계기) |
| 2026-07-22 | 스케줄러 약 2시간15분 정전 — 4스트림 크론에도 전 레포 run 0건 |

크론을 아무리 촘촘히 박아도 **GitHub 플랫폼이 스케줄링 자체를 안 돌리면** 내부에서
대응할 방법이 없다. 그래서 GitHub 밖(Cloudflare)에서:

1. **워치독(감시)** — 대상 레포 collect 워크플로의 최근 run 시각을 15분마다 조회
2. **트리거(점화)** — 마지막 run이 `staleMin`보다 오래됐으면
   `repository_dispatch`(event_type: `external-collect`)를 POST해 수집 워크플로 실행

점화로 run이 생기면 다음 체크에서 신선해 보이므로 과잉 점화 없이 자기조절된다.

## 대상 (worker.js 기본값)

| 레포 | 워크플로 | 정상 수집 주기 | staleMin |
|---|---|---|---|
| codyssey_EV_Tracker | collect.yml | 30분 | 90분 |
| codyssey_Jail_Tracker | collect.yml | 30분 | 90분 |
| codyssey_Quest_Tracker | collect.yml | 30분 | 90분 |
| codyssey_roster_hub | collect.yml | 4시간 | 330분 |

각 collect 워크플로에는 `repository_dispatch: types: [external-collect]` 트리거가
심어져 있어야 한다 (2026-07-22 4개 레포 모두 적용 완료).

## 설치 (최초 1회, 약 10분)

```bash
# 1. wrangler 설치 + Cloudflare 로그인 (무료 계정으로 충분)
npm install -g wrangler
wrangler login

# 2. 이 레포에서
wrangler secret put GH_TOKEN   # fine-grained PAT 입력 (아래 권한 참고)
wrangler deploy

# 3. 동작 확인 (dry-run — 상태 JSON만)
curl https://codyssey-watchdog.<계정>.workers.dev/
# 실제 점화 포함 수동 실행
curl "https://codyssey-watchdog.<계정>.workers.dev/?fire=1"
```

`GH_TOKEN` 권한 요건: 대상 4개 레포에 **Actions: Read and write** (디스패치 + run 조회),
**Contents: Read**. (운영 중인 fine-grained PAT를 그대로 쓰면 된다.)

## 한계

- 워치독 자체(Cloudflare)가 죽는 경우는 감시 불가 — 별도 발생 빈도가 매우 낮다고 간주
- 점화만 할 뿐 **알림은 없다**. 정전이 잦아지면 발사 시점에 메일/훅 알림을 추가할 것
- 세션 만료 등으로 run이 즉시 실패해도 run 자체는 신선해 보임 — 수집 실패 감시는 별개 문제

## 구성요소

- `worker.js` — 워치독 본체 (scheduled 핸들러 + 수동 확인용 fetch 핸들러)
- `wrangler.toml` — 배포 설정 (15분 크론)
