// codyssey_watchdog — GitHub 스케줄러 정전 감시 + 외부 점화 (Cloudflare Workers Cron)
//
// 배경: 2026-07-18, 2026-07-22 GitHub Actions 스케줄러 정전 관측.
// 내부 크론(4스트림)으로는 플랫폼 정전을 막을 수 없어 외부에서 감시·점화한다.
//
// 동작 (15분마다):
//   1) 대상 레포 collect 워크플로의 최근 run(이벤트 무관) 시각 조회
//   2) 마지막 run이 staleMin보다 오래됐으면 repository_dispatch(external-collect) 발사
//      → run이 생기면 다음 체크에서 신선해 보이므로 과잉 점화 없이 자기조절됨
//
// 수동 확인: GET /        → 대상별 상태 JSON (dry-run)
//            GET /?fire=1 → 실제 점화 포함 실행

const DEFAULT_TARGETS = [
  { repo: "codyssey_EV_Tracker", workflow: "collect.yml", staleMin: 90 },
  { repo: "codyssey_Jail_Tracker", workflow: "collect.yml", staleMin: 90 },
  { repo: "codyssey_Quest_Tracker", workflow: "collect.yml", staleMin: 90 },
  { repo: "codyssey_roster_hub", workflow: "collect.yml", staleMin: 330 }, // 4시간 주기
];

function ghHeaders(env) {
  return {
    Authorization: `Bearer ${env.GH_TOKEN}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "codyssey-watchdog",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

async function latestRun(env, owner, t) {
  const url = `https://api.github.com/repos/${owner}/${t.repo}/actions/workflows/${t.workflow}/runs?per_page=1`;
  const r = await fetch(url, { headers: ghHeaders(env) });
  if (!r.ok) return { error: `runs HTTP ${r.status}` };
  const j = await r.json();
  return { run: (j.workflow_runs && j.workflow_runs[0]) || null };
}

async function fire(env, owner, t) {
  const r = await fetch(`https://api.github.com/repos/${owner}/${t.repo}/dispatches`, {
    method: "POST",
    headers: { ...ghHeaders(env), "Content-Type": "application/json" },
    body: JSON.stringify({ event_type: "external-collect" }),
  });
  return r.status; // 204 정상
}

async function watch(env, { dryRun = false } = {}) {
  const owner = env.OWNER || "giyeop-cody";
  const targets = env.TARGETS ? JSON.parse(env.TARGETS) : DEFAULT_TARGETS;
  const now = Date.now();
  const report = [];
  for (const t of targets) {
    const { run, error } = await latestRun(env, owner, t);
    if (error) { report.push({ repo: t.repo, error }); continue; }
    const ageMin = run ? (now - Date.parse(run.created_at)) / 60000 : Infinity;
    const stale = !run || ageMin > t.staleMin;
    const entry = {
      repo: t.repo,
      lastRunAt: run ? run.created_at : null,
      lastRunEvent: run ? run.event : null,
      lastRunStatus: run ? `${run.status}/${run.conclusion}` : null,
      ageMin: run ? Math.round(ageMin) : null,
      staleMin: t.staleMin,
      stale,
    };
    if (stale) entry.fired = dryRun ? "dry-run" : await fire(env, owner, t);
    report.push(entry);
  }
  return { checkedAt: new Date(now).toISOString(), report };
}

function jsonRes(obj) {
  return new Response(JSON.stringify(obj, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(watch(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    const dryRun = url.searchParams.get("fire") !== "1";
    return jsonRes(await watch(env, { dryRun }));
  },
};
