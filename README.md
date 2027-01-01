# Browser
Electron으로 만든 개인용 브라우저. [Releases](https://github.com/NayentX/browser/releases/latest)에서 `Browser-Setup.exe`를 받아 한 번 설치하면 이후엔 자동으로 업데이트된다.
(직접 넣으려면 `.upd` 파일을 명령 팔레트 > 업데이트 파일 열기로 선택)

구조: boot.js(버전 선택·복귀) → main.js(탭·명령·오버레이) / history.js / omnibox.js / panes.js(분할) / profiles.js(프로필·시크릿) / extstore.js(스토어 설치) / extapi.js + ext-preload.js(빠진 chrome API) / ui/(index·pages=창, menu=메뉴·팔레트·알림)
개발: `npm install`, `npm start`
배포: package.json 버전을 올려 main에 푸시하면 Windows에서 테스트한 뒤 릴리스가 만들어진다
설치 파일을 새로 낼 때만 `node tools/make-update.js --base` 실행 (Electron 교체, boot.js/updater.js 변경 시)

토탐정: https://github.com/wzrabbit/boj-totamjung (MIT, 요술토끼) 1.3.4에 BOJ 새 주소(acmicpc.net)를 추가해 빌드하고 manifest에 key를 넣음. 글꼴: Pretendard (OFL)
