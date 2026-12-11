/**
 * 기기 간 동기화 설정 (Supabase).
 *
 * url과 anonKey를 채우면 화면 위쪽에 동기화 버튼이 동작한다. 비워 두면 이 기기에만 저장한다.
 *   url     — Supabase 프로젝트 주소 (예: https://abcdefgh.supabase.co)
 *   anonKey — 프로젝트의 공개용 키(anon / publishable). 웹페이지에 들어가도 되는 키이며,
 *             데이터는 DB 규칙(RLS)으로 로그인한 본인 것만 읽고 쓸 수 있다.
 * 비밀 키(service_role / secret)는 절대 여기에 넣지 않는다.
 * 설정 방법은 docs/sync-setup.md 참고.
 */
window.SYNC_CONFIG = {
  url: '(https://phortlwnwrojrpapqvdk.supabase.co)',
  anonKey: 'sb_publishable_80o49GIEBWubAsOxC-LRBg_eEb-6EZ4'
};
