# Code signing policy

StudyHub는 Windows 설치 파일의 서명에 [SignPath.io](https://about.signpath.io/)와 [SignPath Foundation](https://signpath.org/)의 무료 오픈소스 프로그램을 사용할 예정입니다. 프로그램 승인을 기다리는 동안 배포한 Windows 시험판은 미서명으로 표시합니다.

- 소스 변경·검토와 배포 승인은 [StudyHub 저장소 관리자](https://github.com/skyb85993)가 담당합니다. 외부 기여는 배포 브랜치에 반영하기 전에 검토합니다.
- 승인된 GitHub Actions 빌드의 설치 파일을 서명 대상으로 삼습니다. SignPath 연동 후에는 배포마다 권한 있는 관리자의 수동 서명 승인을 받습니다.
- 업데이트 피드는 서명이 완료된 설치 파일을 기준으로 생성합니다. Windows에서 설치 파일의 서명과 게시자를 검증합니다.
- [개인정보 처리 안내](PRIVACY_KO.md)
